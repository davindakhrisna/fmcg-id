use chrono::Utc;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use ureq::Agent;

use super::{
    config_path, db_path, errors, load_config, model_path, repo_root, run_with_timeout,
    sidecar_command, sync_token, sync_url, utc_now_iso,
};

const UPDATE_RELEASES_URL: &str =
    "https://api.github.com/repos/davindakhrisna/open-fmcg/releases?per_page=10";
const UPDATE_TIMEOUT: Duration = Duration::from_secs(20);
const SKU_INGEST_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_WATCHLIST_ITEMS: usize = 100;
const DEFAULT_WATCHLIST: &str = include_str!("../../../data/sku-watchlist.default.json");
const SKU_UNITS: [&str; 6] = [
    "IDR/pcs",
    "IDR/botol",
    "IDR/pack",
    "IDR/karton",
    "IDR/kg",
    "IDR/liter",
];
const SKU_CATEGORIES: [&str; 4] = ["makanan & minuman", "kecantikan", "kesehatan", "ibu & bayi"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct SkuWatchlistItem {
    pub series_id: String,
    pub title: String,
    pub unit: String,
    pub url: String,
    pub category: String,
}

fn parse_semver(value: &str) -> Option<(u64, u64, u64)> {
    let cleaned = value
        .trim()
        .trim_start_matches("snapshot-")
        .trim_start_matches('v');
    let core = cleaned.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

fn release_version(release: &Value) -> Option<String> {
    let tag = release.get("tag_name")?.as_str()?.trim();
    let version = tag
        .strip_prefix("snapshot-v")
        .or_else(|| tag.strip_prefix('v'))
        .unwrap_or(tag);
    parse_semver(version)?;
    Some(version.to_string())
}

fn asset_matches_platform(name: &str, platform: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    match platform {
        "windows" => {
            lower.contains("windows") && (lower.ends_with(".exe") || lower.ends_with(".msi"))
        }
        "macos" => {
            lower.contains("macos") && (lower.ends_with(".dmg") || lower.ends_with(".app.tar.gz"))
        }
        "linux" => {
            lower.contains("linux") && (lower.ends_with(".appimage") || lower.ends_with(".deb"))
        }
        _ => false,
    }
}

fn current_platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn select_update(
    releases: &[Value],
    current_version: &str,
    platform: &str,
) -> Result<Value, String> {
    let current = parse_semver(current_version).ok_or_else(|| {
        errors::error_with(
            "update.invalidVersion",
            json!({ "version": current_version }),
        )
    })?;
    let mut latest: Option<(String, (u64, u64, u64), &Value)> = None;
    for release in releases {
        if release.get("draft").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let Some(version) = release_version(release) else {
            continue;
        };
        let Some(parsed) = parse_semver(&version) else {
            continue;
        };
        let replace = match &latest {
            Some((_, best, _)) => parsed > *best,
            None => true,
        };
        if replace {
            latest = Some((version, parsed, release));
        }
    }
    let Some((version, parsed, release)) = latest else {
        return Err(errors::error("update.none"));
    };
    let mut download_url = None;
    let mut download_name = None;
    if let Some(assets) = release.get("assets").and_then(Value::as_array) {
        for asset in assets {
            let Some(name) = asset.get("name").and_then(Value::as_str) else {
                continue;
            };
            if !asset_matches_platform(name, platform) {
                continue;
            }
            if let Some(url) = asset.get("browser_download_url").and_then(Value::as_str) {
                download_url = Some(url.to_string());
                download_name = Some(name.to_string());
                break;
            }
        }
    }
    let notes = release
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(2500)
        .collect::<String>();
    Ok(json!({
        "current_version": current_version,
        "latest_version": version,
        "update_available": parsed > current,
        "tag": release.get("tag_name").and_then(Value::as_str).unwrap_or(""),
        "release_name": release.get("name").and_then(Value::as_str).unwrap_or(""),
        "release_url": release.get("html_url").and_then(Value::as_str).unwrap_or(""),
        "published_at": release.get("published_at").and_then(Value::as_str).unwrap_or(""),
        "notes": notes,
        "download_url": download_url,
        "download_name": download_name,
    }))
}

#[tauri::command]
pub(crate) fn check_app_update(app: tauri::AppHandle) -> Result<Value, String> {
    let current = app.package_info().version.to_string();
    let agent: Agent = ureq::builder().timeout(UPDATE_TIMEOUT).build();
    let response = agent
        .get(UPDATE_RELEASES_URL)
        .set("User-Agent", "open-fmcg-update-check")
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|error| {
            errors::error_with("update.fetchFailed", json!({ "error": error.to_string() }))
        })?;
    let releases = response.into_json::<Value>().map_err(|error| {
        errors::error_with(
            "update.invalidResponse",
            json!({ "error": error.to_string() }),
        )
    })?;
    let Some(items) = releases.as_array() else {
        return Err(errors::error("update.notArray"));
    };
    select_update(items, &current, current_platform())
}

fn sku_watchlist_path() -> PathBuf {
    config_path()
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .map(|parent| parent.join("sku-watchlist.json"))
        .unwrap_or_else(|| repo_root().join(".cache").join("sku-watchlist.json"))
}

fn sku_watchlist_sync_path() -> PathBuf {
    sku_watchlist_path().with_file_name("sku-watchlist.synced.json")
}

fn read_sku_sync_ids(path: &Path) -> Option<HashSet<String>> {
    let text = fs::read_to_string(path).ok()?;
    let ids: Vec<String> = serde_json::from_str(&text).ok()?;
    Some(ids.into_iter().collect())
}

fn write_sku_sync_ids(path: &Path, ids: &[String]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            errors::error_with(
                "watchlist.syncDirFailed",
                json!({ "error": error.to_string() }),
            )
        })?;
    }
    let text = serde_json::to_string(ids).map_err(|error| {
        errors::error_with(
            "watchlist.syncSerializeFailed",
            json!({ "error": error.to_string() }),
        )
    })?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, text).map_err(|error| {
        errors::error_with(
            "watchlist.syncWriteFailed",
            json!({ "error": error.to_string() }),
        )
    })?;
    fs::rename(&temp, path).map_err(|error| {
        errors::error_with(
            "watchlist.syncSaveFailed",
            json!({ "error": error.to_string() }),
        )
    })
}

fn reconcile_sku_items(
    local: &[SkuWatchlistItem],
    remote: &[SkuWatchlistItem],
    baseline: Option<&HashSet<String>>,
) -> Vec<SkuWatchlistItem> {
    let remote_ids: HashSet<&str> = remote.iter().map(|item| item.series_id.as_str()).collect();
    let mut merged: Vec<SkuWatchlistItem> = local
        .iter()
        .filter(|item| {
            !baseline.is_some_and(|known| {
                known.contains(item.series_id.as_str())
                    && !remote_ids.contains(item.series_id.as_str())
            })
        })
        .cloned()
        .collect();
    for item in remote {
        let is_remote_addition =
            baseline.is_none_or(|known| !known.contains(item.series_id.as_str()));
        if !is_remote_addition {
            continue;
        }
        if merged.len() >= MAX_WATCHLIST_ITEMS {
            break;
        }
        if merged
            .iter()
            .any(|existing| existing.series_id == item.series_id || existing.url == item.url)
        {
            continue;
        }
        merged.push(item.clone());
    }
    merged
}

fn slugify_sku_title(title: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in title.chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let trimmed = slug.trim_matches('-');
    if trimmed.is_empty() {
        "sku".to_string()
    } else {
        trimmed.chars().take(48).collect::<String>()
    }
}

fn validate_sku_item(item: &SkuWatchlistItem) -> Result<(), String> {
    if !item.series_id.starts_with("c:sku:")
        || item.series_id.len() > 81
        || item
            .series_id
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '/')
    {
        return Err(errors::error_with(
            "sku.invalidId",
            json!({ "id": item.series_id }),
        ));
    }
    let title = item.title.trim();
    if title.is_empty() || title.len() > 160 || title.chars().any(char::is_control) {
        return Err(errors::error("sku.nameInvalid"));
    }
    let url = item.url.trim();
    let parsed = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or_else(|| errors::error("sku.urlScheme"))?;
    if parsed.is_empty()
        || url.len() > 1000
        || url.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(errors::error("sku.urlInvalid"));
    }
    if !SKU_UNITS.contains(&item.unit.as_str()) {
        return Err(errors::error_with(
            "sku.unitUnsupported",
            json!({ "unit": item.unit }),
        ));
    }
    if !SKU_CATEGORIES.contains(&item.category.as_str()) {
        return Err(errors::error_with(
            "sku.categoryUnsupported",
            json!({ "category": item.category }),
        ));
    }
    Ok(())
}

fn parse_watchlist_text(text: &str) -> Result<Vec<SkuWatchlistItem>, String> {
    let items: Vec<SkuWatchlistItem> = serde_json::from_str(text).map_err(|error| {
        errors::error_with("sku.invalidFormat", json!({ "error": error.to_string() }))
    })?;
    if items.len() > MAX_WATCHLIST_ITEMS {
        return Err(errors::error_with(
            "sku.tooMany",
            json!({ "max": MAX_WATCHLIST_ITEMS }),
        ));
    }
    let mut seen = HashSet::new();
    for item in &items {
        validate_sku_item(item)?;
        if !seen.insert(item.series_id.clone()) {
            return Err(errors::error_with(
                "sku.duplicateId",
                json!({ "id": item.series_id }),
            ));
        }
    }
    Ok(items)
}

fn write_sku_watchlist(path: &Path, items: &[SkuWatchlistItem]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            errors::error_with("sku.dirFailed", json!({ "error": error.to_string() }))
        })?;
    }
    let text = serde_json::to_string_pretty(items).map_err(|error| {
        errors::error_with("sku.serializeFailed", json!({ "error": error.to_string() }))
    })?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, text).map_err(|error| {
        errors::error_with("sku.writeFailed", json!({ "error": error.to_string() }))
    })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&temp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&temp, path).map_err(|error| {
        errors::error_with("sku.saveFailed", json!({ "error": error.to_string() }))
    })
}

fn ensure_sku_watchlist() -> Result<(PathBuf, Vec<SkuWatchlistItem>), String> {
    let path = sku_watchlist_path();
    if !path.is_file() {
        let defaults = parse_watchlist_text(DEFAULT_WATCHLIST)?;
        write_sku_watchlist(&path, &defaults)?;
        return Ok((path, defaults));
    }
    let text = fs::read_to_string(&path).map_err(|error| {
        errors::error_with(
            "sku.readFailed",
            json!({ "path": path.display().to_string(), "error": error.to_string() }),
        )
    })?;
    let items = parse_watchlist_text(&text)?;
    Ok((path, items))
}

fn watchlist_payload(path: &Path, items: &[SkuWatchlistItem]) -> Value {
    json!({
        "path": path.display().to_string(),
        "items": items,
    })
}

#[tauri::command]
pub(crate) fn get_sku_watchlist() -> Result<Value, String> {
    let (path, items) = ensure_sku_watchlist()?;
    Ok(watchlist_payload(&path, &items))
}

#[tauri::command]
pub(crate) fn add_sku_watchlist_item(
    title: String,
    url: String,
    unit: String,
    category: String,
) -> Result<Value, String> {
    let (path, mut items) = ensure_sku_watchlist()?;
    if items.len() >= MAX_WATCHLIST_ITEMS {
        return Err(errors::error_with(
            "sku.tooMany",
            json!({ "max": MAX_WATCHLIST_ITEMS }),
        ));
    }
    let title = title.trim().to_string();
    let url = url.trim().to_string();
    let base = format!("c:sku:{}", slugify_sku_title(&title));
    let mut series_id = base.clone();
    let mut suffix = 2;
    while items.iter().any(|item| item.series_id == series_id) {
        series_id = format!("{base}-{suffix}");
        suffix += 1;
    }
    let item = SkuWatchlistItem {
        series_id,
        title,
        unit,
        url,
        category,
    };
    validate_sku_item(&item)?;
    if items.iter().any(|existing| existing.url == item.url) {
        return Err(errors::error("sku.duplicateUrl"));
    }
    items.push(item.clone());
    write_sku_watchlist(&path, &items)?;
    Ok(json!({
        "path": path.display().to_string(),
        "items": items,
        "added": item,
    }))
}

#[tauri::command]
pub(crate) fn remove_sku_watchlist_item(series_id: String) -> Result<Value, String> {
    let (path, mut items) = ensure_sku_watchlist()?;
    let before = items.len();
    items.retain(|item| item.series_id != series_id);
    if items.len() == before {
        return Err(errors::error("sku.notFound"));
    }
    write_sku_watchlist(&path, &items)?;
    Ok(watchlist_payload(&path, &items))
}

#[tauri::command]
pub(crate) fn reset_sku_watchlist() -> Result<Value, String> {
    let path = sku_watchlist_path();
    let defaults = parse_watchlist_text(DEFAULT_WATCHLIST)?;
    write_sku_watchlist(&path, &defaults)?;
    Ok(watchlist_payload(&path, &defaults))
}

#[tauri::command]
pub(crate) async fn ingest_sku_watchlist() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (path, _) = ensure_sku_watchlist()?;
        let mut command = sidecar_command("ingest");
        command
            .arg("sku")
            .arg("--watchlist")
            .arg(&path)
            .arg("--db")
            .arg(db_path());
        let output = run_with_timeout(command, SKU_INGEST_TIMEOUT)?;
        if let Ok(summary) = serde_json::from_slice::<Value>(&output.stdout) {
            if output.status.success() || summary.get("failed").and_then(Value::as_u64).is_some() {
                return Ok(summary);
            }
        }
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(errors::sidecar_failure("ingest sku", &stderr));
        }
        serde_json::from_slice::<Value>(&output.stdout).map_err(|error| {
            errors::error_with(
                "sku.ingestInvalidOutput",
                json!({ "error": error.to_string() }),
            )
        })
    })
    .await
    .map_err(|error| errors::error_with("task.skuIngest", json!({ "error": error.to_string() })))?
}

fn collect_files(dir: &Path, predicate: &dyn Fn(&Path) -> bool) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.is_dir() {
            files.extend(collect_files(&path, predicate));
        } else if meta.is_file() && predicate(&path) {
            files.push(path);
        }
    }
    files
}

fn total_bytes(files: &[PathBuf]) -> u64 {
    files
        .iter()
        .filter_map(|path| fs::symlink_metadata(path).ok())
        .filter(|meta| meta.is_file())
        .map(|meta| meta.len())
        .sum()
}

fn cache_dir() -> PathBuf {
    config_path()
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| repo_root().join(".cache"))
}

fn snapshot_files() -> Vec<PathBuf> {
    let mut files = Vec::new();
    for path in [
        cache_dir().join("cloud-snapshot.json"),
        repo_root()
            .join("desktop")
            .join("public")
            .join("dashboard.json"),
    ] {
        if path.is_file() {
            files.push(path);
        }
    }
    files
}

fn log_files() -> Vec<PathBuf> {
    collect_files(&cache_dir(), &|path| {
        path.extension().is_some_and(|ext| ext == "log")
    })
}

fn temp_files() -> Vec<PathBuf> {
    collect_files(&cache_dir(), &|path| {
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        let extension = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        name.ends_with(".tmp")
            || extension == "part"
            || extension == "download"
            || name.contains(".partial")
    })
}

fn corrupt_database_files() -> Vec<PathBuf> {
    let db = db_path();
    let Some(parent) = db.parent() else {
        return Vec::new();
    };
    let Some(stem) = db.file_stem().and_then(|value| value.to_str()) else {
        return Vec::new();
    };
    let prefix = format!("{stem}.corrupt-");
    let Ok(entries) = fs::read_dir(parent) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            let name = path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("");
            path.is_file()
                && name.starts_with(&prefix)
                && path.extension().is_some_and(|ext| ext == "duckdb")
        })
        .collect()
}

fn model_files() -> Vec<PathBuf> {
    let model = model_path();
    if model.is_file() {
        vec![model]
    } else {
        Vec::new()
    }
}

fn item_summary(id: &str, files: Vec<PathBuf>) -> Value {
    json!({
        "id": id,
        "bytes": total_bytes(&files),
        "files": files.len(),
    })
}

#[tauri::command]
pub(crate) fn get_storage_usage(_app: tauri::AppHandle) -> Result<Value, String> {
    let db = db_path();
    let db_files: Vec<PathBuf> = if db.is_file() {
        vec![db.clone()]
    } else {
        Vec::new()
    };
    let items = vec![
        item_summary("database", db_files),
        item_summary("model", model_files()),
        item_summary("logs", log_files()),
        item_summary("snapshots", snapshot_files()),
        item_summary("temp", temp_files()),
        item_summary("corrupt_databases", corrupt_database_files()),
    ];
    let total: u64 = items
        .iter()
        .filter_map(|item| item.get("bytes").and_then(Value::as_u64))
        .sum();
    Ok(json!({
        "paths": {
            "data_dir": cache_dir().display().to_string(),
            "database": db_path().display().to_string(),
            "model": model_path().display().to_string(),
        },
        "items": items,
        "total_bytes": total,
    }))
}

fn remove_files(files: &[PathBuf]) -> (u64, usize) {
    let mut freed = 0;
    let mut removed = 0;
    for path in files {
        let size = fs::symlink_metadata(path)
            .map(|meta| meta.len())
            .unwrap_or(0);
        if fs::remove_file(path).is_ok() {
            freed += size;
            removed += 1;
        }
    }
    (freed, removed)
}

#[tauri::command]
pub(crate) fn clean_storage(targets: Vec<String>) -> Result<Value, String> {
    if targets.is_empty() {
        return Err(errors::error("storage.selectTarget"));
    }
    let allowed = [
        "logs",
        "snapshots",
        "temp",
        "corrupt_databases",
        "model",
        "vacuum",
    ];
    let unique: HashSet<&str> = targets.iter().map(String::as_str).collect();
    if let Some(invalid) = unique.iter().find(|target| !allowed.contains(target)) {
        return Err(errors::error_with(
            "storage.unknownTarget",
            json!({ "target": invalid }),
        ));
    }
    let mut freed_bytes = 0u64;
    let mut removed_files = 0usize;
    for target in &targets {
        let files = match target.as_str() {
            "logs" => log_files(),
            "snapshots" => snapshot_files(),
            "temp" => temp_files(),
            "corrupt_databases" => corrupt_database_files(),
            "model" => model_files(),
            _ => Vec::new(),
        };
        if !files.is_empty() {
            let (freed, removed) = remove_files(&files);
            freed_bytes += freed;
            removed_files += removed;
        }
    }
    let mut vacuum_freed = 0u64;
    if targets.iter().any(|target| target == "vacuum") {
        let path = db_path();
        if path.is_file() {
            let before = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
            let conn = duckdb::Connection::open(&path).map_err(|error| {
                errors::error_with(
                    "storage.vacuumOpenFailed",
                    json!({ "error": error.to_string() }),
                )
            })?;
            conn.execute_batch("VACUUM;").map_err(|error| {
                errors::error_with(
                    "storage.vacuumFailed",
                    json!({ "error": error.to_string() }),
                )
            })?;
            let after = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(before);
            vacuum_freed = before.saturating_sub(after);
            freed_bytes += vacuum_freed;
        }
    }
    Ok(json!({
        "freed_bytes": freed_bytes,
        "removed_files": removed_files,
        "vacuum_freed_bytes": vacuum_freed,
        "cleaned_at": utc_now_iso(),
    }))
}

const DATA_INGEST_TIMEOUT: Duration = Duration::from_secs(600);
const CSV_IMPORT_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_CSV_BYTES: usize = 25 * 1024 * 1024;
const PULL_TIMEOUT: Duration = Duration::from_secs(30);

fn data_ingest_args(task: &str) -> Result<Vec<&'static str>, String> {
    match task {
        "pihps" => Ok(vec!["pihps"]),
        "trends" => Ok(vec!["trends"]),
        "yahoo" => Ok(vec!["yahoo", "--range", "10y"]),
        "financials" => Ok(vec!["financials"]),
        "bps" => Ok(vec!["bps"]),
        _ => Err(errors::error_with(
            "ingest.unknownTask",
            json!({ "task": task }),
        )),
    }
}

fn parse_ingest_output(output: std::process::Output, label: &str) -> Result<Value, String> {
    if let Ok(summary) = serde_json::from_slice::<Value>(&output.stdout) {
        if output.status.success() || summary.get("failed").is_some() {
            return Ok(summary);
        }
    }
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(errors::sidecar_failure(label, &stderr));
    }
    serde_json::from_slice::<Value>(&output.stdout).map_err(|error| {
        errors::error_with(
            "ingest.invalidOutput",
            json!({ "label": label, "error": error.to_string() }),
        )
    })
}

#[tauri::command]
pub(crate) async fn run_data_ingest(task: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let args = data_ingest_args(&task)?;
        let mut command = sidecar_command("ingest");
        for arg in args {
            command.arg(arg);
        }
        if task == "bps" {
            let key = load_config()
                .bps_api_key
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| errors::error("bps.keyMissing"))?;
            command.env("BPS_API_KEY", key);
        }
        command.arg("--db").arg(db_path());
        let output = run_with_timeout(command, DATA_INGEST_TIMEOUT)?;
        parse_ingest_output(output, &format!("ingest {task}"))
    })
    .await
    .map_err(|error| errors::error_with("task.dataIngest", json!({ "error": error.to_string() })))?
}

#[derive(Debug, Deserialize)]
pub(crate) struct CsvImportInput {
    pub series_id: String,
    pub lens: String,
    pub frequency: String,
    pub title: String,
    pub unit: String,
    pub source: String,
    pub category: String,
    pub calendar: String,
    pub content: String,
}

fn validate_csv_import(input: &CsvImportInput) -> Result<(), String> {
    let series_id = input.series_id.trim();
    if series_id.is_empty()
        || series_id.len() > 81
        || !series_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '_' | '.' | '-'))
    {
        return Err(errors::error("csv.seriesIdInvalid"));
    }
    if !["A", "B", "C"].contains(&input.lens.as_str()) {
        return Err(errors::error("csv.lensInvalid"));
    }
    if !series_id.starts_with(&format!("{}:", input.lens.to_ascii_lowercase())) {
        return Err(errors::error("csv.prefixMismatch"));
    }
    if !["daily", "monthly", "quarterly"].contains(&input.frequency.as_str()) {
        return Err(errors::error("csv.frequencyInvalid"));
    }
    if !["calendar", "trading"].contains(&input.calendar.as_str()) {
        return Err(errors::error("csv.calendarInvalid"));
    }
    for (label, value, max) in [
        ("title", input.title.as_str(), 200usize),
        ("unit", input.unit.as_str(), 80),
        ("source", input.source.as_str(), 200),
        ("category", input.category.as_str(), 200),
    ] {
        if value.trim().is_empty() || value.len() > max || value.chars().any(char::is_control) {
            return Err(errors::error_with(
                "csv.fieldInvalid",
                json!({ "field": label }),
            ));
        }
    }
    if input.content.trim().is_empty() {
        return Err(errors::error("csv.empty"));
    }
    if input.content.len() > MAX_CSV_BYTES {
        return Err(errors::error("csv.tooLarge"));
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn import_csv_data(request: CsvImportInput) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_csv_import(&request)?;
        let dir = cache_dir();
        fs::create_dir_all(&dir).map_err(|error| {
            errors::error_with("csv.prepareFailed", json!({ "error": error.to_string() }))
        })?;
        let path = dir.join(format!(
            "csv-import-{}-{}.csv",
            std::process::id(),
            Utc::now().timestamp_millis()
        ));
        fs::write(&path, request.content.as_bytes()).map_err(|error| {
            errors::error_with("csv.writeFailed", json!({ "error": error.to_string() }))
        })?;
        let mut command = sidecar_command("ingest");
        command
            .arg("csv")
            .arg("--db")
            .arg(db_path())
            .arg("--file")
            .arg(&path)
            .arg("--series-id")
            .arg(request.series_id.trim())
            .arg("--lens")
            .arg(&request.lens)
            .arg("--frequency")
            .arg(&request.frequency)
            .arg("--title")
            .arg(request.title.trim())
            .arg("--unit")
            .arg(request.unit.trim())
            .arg("--source")
            .arg(request.source.trim())
            .arg("--category")
            .arg(request.category.trim())
            .arg("--calendar")
            .arg(&request.calendar);
        let output = run_with_timeout(command, CSV_IMPORT_TIMEOUT);
        let _ = fs::remove_file(&path);
        let output = output?;
        parse_ingest_output(output, "CSV import")
    })
    .await
    .map_err(|error| errors::error_with("task.csvImport", json!({ "error": error.to_string() })))?
}

pub(crate) fn sku_watchlist_snapshot_items() -> Vec<SkuWatchlistItem> {
    ensure_sku_watchlist()
        .map(|(_, items)| items)
        .unwrap_or_default()
}

pub(crate) fn mark_sku_watchlist_synced(items: &[SkuWatchlistItem]) {
    let ids: Vec<String> = items.iter().map(|item| item.series_id.clone()).collect();
    if let Err(error) = write_sku_sync_ids(&sku_watchlist_sync_path(), &ids) {
        eprintln!("failed to record synced SKU watchlist baseline: {error}");
    }
}

pub(crate) fn clear_sku_sync_baseline() {
    let path = sku_watchlist_sync_path();
    if path.is_file() {
        let _ = fs::remove_file(path);
    }
}

fn merge_remote_sku_items(remote: Vec<SkuWatchlistItem>) -> Result<(usize, usize, usize), String> {
    for item in &remote {
        validate_sku_item(item)?;
    }
    let (path, items) = ensure_sku_watchlist()?;
    let baseline_path = sku_watchlist_sync_path();
    let baseline = read_sku_sync_ids(&baseline_path);
    let merged = reconcile_sku_items(&items, &remote, baseline.as_ref());
    let added = merged
        .iter()
        .filter(|item| {
            !items
                .iter()
                .any(|existing| existing.series_id == item.series_id)
        })
        .count();
    let removed = items
        .iter()
        .filter(|item| {
            !merged
                .iter()
                .any(|existing| existing.series_id == item.series_id)
        })
        .count();
    if added > 0 || removed > 0 {
        write_sku_watchlist(&path, &merged)?;
    }
    let remote_ids: Vec<String> = remote.into_iter().map(|item| item.series_id).collect();
    write_sku_sync_ids(&baseline_path, &remote_ids)?;
    Ok((added, removed, merged.len()))
}

#[tauri::command]
pub(crate) fn pull_remote_sku_watchlist() -> Result<Value, String> {
    let token = sync_token()?;
    let url = format!("{}/api/sku-watchlist", sync_url());
    let agent = ureq::builder().timeout(PULL_TIMEOUT).build();
    let response = agent
        .get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Accept", "application/json")
        .call()
        .map_err(|error| {
            errors::error_with(
                "sku.remoteFetchFailed",
                json!({ "error": error.to_string() }),
            )
        })?;
    let payload = response.into_json::<Value>().map_err(|error| {
        errors::error_with(
            "sku.remoteInvalidResponse",
            json!({ "error": error.to_string() }),
        )
    })?;
    let raw_items = payload
        .get("items")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut remote = Vec::new();
    for value in raw_items {
        if let Ok(item) = serde_json::from_value::<SkuWatchlistItem>(value) {
            remote.push(item);
        }
    }
    let (added, removed, total) = merge_remote_sku_items(remote)?;
    Ok(json!({ "added": added, "removed": removed, "total": total }))
}

#[cfg(test)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_and_release_selection_are_numeric() {
        assert_eq!(parse_semver("v0.0.10"), Some((0, 0, 10)));
        assert_eq!(parse_semver("snapshot-v0.1.2"), Some((0, 1, 2)));
        assert_eq!(parse_semver("0.2.0-beta.1"), Some((0, 2, 0)));
        assert_eq!(parse_semver("not-a-version"), None);

        let releases = vec![
            json!({
                "tag_name": "snapshot-v0.0.10",
                "name": "snapshot v0.0.10",
                "draft": false,
                "html_url": "https://example.test/r/10",
                "body": "notes",
                "published_at": "2026-12-20T00:00:00Z",
                "assets": [{"name": "open-fmcg-0.0.10-linux-x86_64.AppImage", "browser_download_url": "https://example.test/app"}]
            }),
            json!({
                "tag_name": "v0.0.9",
                "name": "snapshot v0.0.9",
                "draft": false,
                "html_url": "https://example.test/r/9",
                "body": "",
                "published_at": "2026-12-19T00:00:00Z",
                "assets": []
            }),
        ];
        let info = select_update(&releases, "0.0.9", "linux").expect("update info");
        assert_eq!(info["latest_version"], "0.0.10");
        assert_eq!(info["update_available"], true);
        assert_eq!(info["download_url"], "https://example.test/app");
        let same = select_update(&releases, "0.0.10", "linux").expect("same version");
        assert_eq!(same["update_available"], false);
    }

    #[test]
    fn asset_selection_matches_platform_extensions() {
        assert!(asset_matches_platform(
            "open-fmcg-0.0.7-windows-x86_64-setup.exe",
            "windows"
        ));
        assert!(asset_matches_platform(
            "open-fmcg-0.0.7-macos-aarch64.dmg",
            "macos"
        ));
        assert!(asset_matches_platform(
            "open-fmcg-0.0.7-linux-x86_64.AppImage",
            "linux"
        ));
        assert!(!asset_matches_platform(
            "open-fmcg-0.0.7-windows-x86_64.exe",
            "linux"
        ));
    }

    #[test]
    fn sku_slug_and_validation_enforce_watchlist_rules() {
        assert_eq!(
            slugify_sku_title("Indomie Goreng 85g!"),
            "indomie-goreng-85g"
        );
        assert_eq!(slugify_sku_title("!!!"), "sku");
        let valid = SkuWatchlistItem {
            series_id: "c:sku:indomie-goreng-85g".to_string(),
            title: "Indomie Goreng 85g".to_string(),
            unit: "IDR/pcs".to_string(),
            url: "https://example.test/product".to_string(),
            category: "makanan & minuman".to_string(),
        };
        assert!(validate_sku_item(&valid).is_ok());
        let mut bad = valid.clone();
        bad.url = "javascript:alert(1)".to_string();
        assert!(validate_sku_item(&bad).is_err());
        bad = valid.clone();
        bad.unit = "IDR/gram".to_string();
        assert!(validate_sku_item(&bad).is_err());
        bad = valid;
        bad.category = "lainnya".to_string();
        assert!(validate_sku_item(&bad).is_err());
    }

    #[test]
    fn reconcile_applies_remote_additions_and_removals() {
        let item = |id: &str| SkuWatchlistItem {
            series_id: format!("c:sku:{id}"),
            title: id.to_string(),
            unit: "IDR/pcs".to_string(),
            url: format!("https://example.test/{id}"),
            category: "makanan & minuman".to_string(),
        };
        let a = item("a");
        let b = item("b");
        let c = item("c");
        let local = vec![a.clone(), b.clone()];
        let baseline: HashSet<String> = [a.series_id.clone(), b.series_id.clone()]
            .into_iter()
            .collect();
        let remote = vec![a.clone(), c.clone()];
        let merged = reconcile_sku_items(&local, &remote, Some(&baseline));
        let ids: Vec<&str> = merged
            .iter()
            .map(|entry| entry.series_id.as_str())
            .collect();
        assert_eq!(ids, vec!["c:sku:a", "c:sku:c"]);
        let union = reconcile_sku_items(&local, &remote, None);
        assert_eq!(union.len(), 3);
    }

    #[test]
    fn default_watchlist_covers_four_categories() {
        let items = parse_watchlist_text(DEFAULT_WATCHLIST).expect("default watchlist");
        assert_eq!(items.len(), 12);
        let categories: HashSet<&str> = items.iter().map(|item| item.category.as_str()).collect();
        for category in SKU_CATEGORIES {
            assert!(categories.contains(category), "missing category {category}");
        }
    }

    #[test]
    fn remove_files_only_deletes_given_targets() {
        let base = std::env::temp_dir().join(format!("open-fmcg-clean-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).expect("temp dir");
        let target = base.join("one.log");
        let keep = base.join("keep.json");
        fs::write(&target, b"12345").expect("write target");
        fs::write(&keep, b"{}").expect("write keep");
        let (freed, removed) = remove_files(std::slice::from_ref(&target));
        assert_eq!(freed, 5);
        assert_eq!(removed, 1);
        assert!(!target.exists());
        assert!(keep.exists());
        let _ = fs::remove_dir_all(&base);
    }
    #[test]
    fn data_ingest_task_args_and_csv_validation_are_checked() {
        assert_eq!(data_ingest_args("pihps").unwrap(), vec!["pihps"]);
        assert_eq!(
            data_ingest_args("yahoo").unwrap(),
            vec!["yahoo", "--range", "10y"]
        );
        assert_eq!(data_ingest_args("bps").unwrap(), vec!["bps"]);
        assert!(data_ingest_args("unknown").is_err());
        let mut input = CsvImportInput {
            series_id: "a:test:series".to_string(),
            lens: "A".to_string(),
            frequency: "daily".to_string(),
            title: "Test".to_string(),
            unit: "IDR/kg".to_string(),
            source: "Official CSV".to_string(),
            category: "test".to_string(),
            calendar: "calendar".to_string(),
            content: "ts,value\n2026-01-01,10\n".to_string(),
        };
        assert!(validate_csv_import(&input).is_ok());
        input.lens = "C".to_string();
        assert!(validate_csv_import(&input).is_err());
        input.lens = "A".to_string();
        input.content = String::new();
        assert!(validate_csv_import(&input).is_err());
    }
}
