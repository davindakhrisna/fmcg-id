#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cloudflare;
mod errors;
mod maintenance;
mod secrets;

use std::fs;
use std::io::{BufWriter, Read, Write};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use chrono::Utc;
use duckdb::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::Manager;

const DEFAULT_MODEL_FILENAME: &str = "timesfm3-mixed_int8_16of20-c128-h64.onnx";
const SEED_DASHBOARD: &str = include_str!("../../../data/seed-dashboard.json");
const EXPECTED_MODEL_SIZE: u64 = 533_522_942;
const EXPECTED_MODEL_SHA256: &str =
    "5e928550a1782478ab5af575a247c18a3444dc9d71743f91f9fb3ff27d59353e";
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;
const FORECAST_TIMEOUT: Duration = Duration::from_secs(300);
const MODEL_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(1800);
const SETUP_TIMEOUT: Duration = Duration::from_secs(300);
const PUSH_TIMEOUT: Duration = Duration::from_secs(90);
const SYNC_OBSERVATION_CHUNK: usize = 500;
const SYNC_FORECAST_CHUNK: usize = 200;
const STATUS_TIMEOUT: Duration = Duration::from_secs(5);
static FORECAST_RUNNING: AtomicBool = AtomicBool::new(false);
static PUSH_RUNNING: AtomicBool = AtomicBool::new(false);
static SETUP_RUNNING: AtomicBool = AtomicBool::new(false);
struct ModelCheckCache {
    path: PathBuf,
    size: u64,
    modified: Option<SystemTime>,
    valid: bool,
}
static MODEL_CHECK_CACHE: Mutex<Option<ModelCheckCache>> = Mutex::new(None);
static SESSION_API_TOKEN: Mutex<Option<String>> = Mutex::new(None);
static MODEL_DOWNLOADING: AtomicBool = AtomicBool::new(false);
static ACTIVE_CHILDREN: Mutex<Vec<u32>> = Mutex::new(Vec::new());

struct BusyGuard(&'static AtomicBool);

impl BusyGuard {
    fn acquire(flag: &'static AtomicBool, label: &str) -> Result<BusyGuard, String> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| BusyGuard(flag))
            .map_err(|_| errors::error_with("busy", json!({ "task": label })))
    }
}

impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}
const CLOUD_DAILY_OBSERVATION_LIMIT: usize = 365;

#[derive(Serialize)]
struct SeriesRow {
    id: String,
    lens: String,
    frequency: String,
    title: String,
    unit: String,
    source: String,
    category: String,
    updated_at: String,
    calendar: String,
}

#[derive(Serialize)]
struct ObservationRow {
    series_id: String,
    ts: String,
    value: f64,
}

#[derive(Serialize)]
struct ForecastRow {
    series_id: String,
    ts: String,
    horizon: i32,
    q10: f64,
    q20: f64,
    q30: f64,
    q40: f64,
    q50: f64,
    q60: f64,
    q70: f64,
    q80: f64,
    q90: f64,
    model: String,
    generated_at: String,
}

#[derive(Serialize)]
struct EventRow {
    ts: String,
    kind: String,
    label: String,
}

#[derive(Serialize)]
struct Dashboard {
    snapshot_version: u8,
    generated_at: String,
    desktop_id: String,
    series: Vec<SeriesRow>,
    observations: Vec<ObservationRow>,
    forecasts: Vec<ForecastRow>,
    events: Vec<EventRow>,
}

struct DataBundle {
    series: Vec<SeriesRow>,
    observations: Vec<ObservationRow>,
    forecasts: Vec<ForecastRow>,
}

fn repo_root() -> PathBuf {
    if let Ok(root) = std::env::var("OPEN_FMCG_ROOT") {
        return PathBuf::from(root);
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|path| path.parent())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct RuntimeConfig {
    #[serde(default)]
    sync_url: Option<String>,
    #[serde(default, skip_serializing)]
    sync_token: Option<String>,
    #[serde(default, skip_serializing)]
    owner_password: Option<String>,
    #[serde(default)]
    account_id: Option<String>,
    #[serde(default)]
    database_id: Option<String>,
    #[serde(default)]
    script_name: Option<String>,
    #[serde(default)]
    subdomain: Option<String>,
    #[serde(default)]
    desktop_id: Option<String>,
    #[serde(default, skip_serializing)]
    bps_api_key: Option<String>,
    #[serde(default)]
    last_app_version: Option<String>,
    #[serde(default, skip_serializing)]
    cloudflare_api_token: Option<String>,
}

fn data_dir() -> Option<PathBuf> {
    std::env::var_os("OPEN_FMCG_DATA_DIR").map(PathBuf::from)
}

fn config_path() -> PathBuf {
    if let Ok(path) = std::env::var("OPEN_FMCG_CONFIG_PATH") {
        return PathBuf::from(path);
    }
    if let Some(root) = data_dir() {
        return root.join("config.json");
    }
    repo_root().join(".cache").join("config.json")
}

fn load_config() -> RuntimeConfig {
    let path = config_path();
    let raw_text = fs::read_to_string(&path).ok();
    let mut raw = raw_text
        .as_deref()
        .and_then(|text| serde_json::from_str::<Value>(text).ok());
    let mut config = raw
        .as_ref()
        .and_then(|value| serde_json::from_value::<RuntimeConfig>(value.clone()).ok())
        .unwrap_or_default();
    let mut dirty = false;
    if let Some(token) = config.cloudflare_api_token.take() {
        if let Ok(mut guard) = SESSION_API_TOKEN.lock() {
            if guard.is_none() {
                *guard = Some(token);
            }
        }
        if let Some(Value::Object(map)) = raw.as_mut() {
            if map.remove("cloudflare_api_token").is_some() {
                dirty = true;
            }
        }
    }
    let legacy_sync = config.sync_token.take().filter(|value| !value.is_empty());
    let legacy_owner = config
        .owner_password
        .take()
        .filter(|value| !value.is_empty());
    let legacy_bps = config.bps_api_key.take().filter(|value| !value.is_empty());
    for (name, value) in [
        (secrets::SYNC_TOKEN, legacy_sync.as_deref()),
        (secrets::OWNER_PASSWORD, legacy_owner.as_deref()),
        (secrets::BPS_API_KEY, legacy_bps.as_deref()),
    ] {
        let Some(value) = value else { continue };
        if secrets::set_secret(name, value).is_ok() {
            if let Some(Value::Object(map)) = raw.as_mut() {
                if map.remove(name).is_some() {
                    dirty = true;
                }
            }
        }
    }
    if dirty {
        if let Some(value) = raw.as_ref() {
            if let Ok(text) = serde_json::to_string_pretty(value) {
                let _ = write_config_text(&path, &text);
            }
        }
    }
    config.sync_token = secrets::get_secret(secrets::SYNC_TOKEN).or(legacy_sync);
    config.owner_password = secrets::get_secret(secrets::OWNER_PASSWORD).or(legacy_owner);
    config.bps_api_key = secrets::get_secret(secrets::BPS_API_KEY).or(legacy_bps);
    config
}

fn write_config_text(path: &Path, text: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            errors::error_with("config.dirFailed", json!({ "error": error.to_string() }))
        })?;
    }
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, text).map_err(|error| {
        errors::error_with("config.writeFailed", json!({ "error": error.to_string() }))
    })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let permissions = fs::Permissions::from_mode(0o600);
        let _ = fs::set_permissions(&temp, permissions);
    }
    fs::rename(&temp, path).map_err(|error| {
        errors::error_with("config.saveFailed", json!({ "error": error.to_string() }))
    })
}

fn save_config(config: &RuntimeConfig) -> Result<(), String> {
    let text = serde_json::to_string_pretty(config).map_err(|error| {
        errors::error_with(
            "config.serializeFailed",
            json!({ "error": error.to_string() }),
        )
    })?;
    write_config_text(&config_path(), &text)
}

fn needs_data_migration(
    db_present: bool,
    last_app_version: Option<&str>,
    current_version: &str,
) -> bool {
    db_present && last_app_version != Some(current_version)
}

fn should_use_linux_x11_backend(
    wayland_display: Option<&str>,
    x11_display: Option<&str>,
    gdk_backend: Option<&str>,
) -> bool {
    let has_wayland = wayland_display.is_some_and(|value| !value.trim().is_empty());
    let has_x11 = x11_display.is_some_and(|value| !value.trim().is_empty());
    let already_x11 = gdk_backend
        .map(str::trim)
        .is_some_and(|value| value.eq_ignore_ascii_case("x11"));
    has_wayland && has_x11 && !already_x11
}

fn configure_linux_display_backend() {
    #[cfg(target_os = "linux")]
    {
        let wayland = std::env::var("WAYLAND_DISPLAY").ok();
        let x11 = std::env::var("DISPLAY").ok();
        let gdk = std::env::var("GDK_BACKEND").ok();
        if should_use_linux_x11_backend(wayland.as_deref(), x11.as_deref(), gdk.as_deref()) {
            // WebKitGTK on native Wayland can report a negative device scale factor
            // on compositors such as Hyprland, collapsing the layout to zero width.
            // Sessions often export GDK_BACKEND=wayland,x11,* which selects Wayland first,
            // so prefer XWayland whenever an X11 display is available.
            std::env::set_var("GDK_BACKEND", "x11");
        }
    }
}

fn db_path() -> PathBuf {
    if let Ok(path) = std::env::var("OPEN_FMCG_DB_PATH") {
        return PathBuf::from(path);
    }
    if let Some(root) = data_dir() {
        return root.join("open-fmcg.duckdb");
    }
    repo_root()
        .join("desktop")
        .join("data")
        .join("open-fmcg.duckdb")
}

fn desktop_id() -> String {
    if let Ok(value) = std::env::var("OPEN_FMCG_DESKTOP_ID") {
        if !value.trim().is_empty() {
            return value;
        }
    }
    let mut config = load_config();
    if let Some(value) = config
        .desktop_id
        .clone()
        .filter(|value| !value.trim().is_empty())
    {
        return value;
    }
    let generated = format!(
        "desktop-{}",
        cloudflare::random_hex(8).unwrap_or_else(|_| "lokal".to_string())
    );
    config.desktop_id = Some(generated.clone());
    let _ = save_config(&config);
    generated
}

fn sync_url() -> String {
    if let Ok(url) = std::env::var("OPEN_FMCG_SYNC_URL") {
        return url.trim_end_matches('/').to_string();
    }
    load_config()
        .sync_url
        .filter(|url| !url.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8787".to_string())
        .trim_end_matches('/')
        .to_string()
}

fn sync_url_host(sync_base: &str) -> Option<String> {
    let rest = sync_base
        .strip_prefix("https://")
        .or_else(|| sync_base.strip_prefix("http://"))
        .unwrap_or(sync_base);
    let host = rest.split('/').next().unwrap_or_default().trim();
    (!host.is_empty()).then(|| host.to_string())
}

fn worker_metadata_from_sync_url(sync_base: &str) -> (Option<String>, Option<String>) {
    let Some(host) = sync_url_host(sync_base) else {
        return (None, None);
    };
    let Some(prefix) = host.strip_suffix(".workers.dev") else {
        return (None, None);
    };
    let labels: Vec<&str> = prefix.split('.').collect();
    if labels.len() == 2 && !labels[0].is_empty() && !labels[1].is_empty() {
        (Some(labels[0].to_string()), Some(labels[1].to_string()))
    } else {
        (None, None)
    }
}

fn is_local_sync_url(sync_base: &str) -> bool {
    let Some(host) = sync_url_host(sync_base) else {
        return false;
    };
    host.starts_with("127.0.0.1:") || host.starts_with("localhost:") || host.starts_with("[::1]:")
}

fn sync_token() -> Result<String, String> {
    if let Ok(token) = std::env::var("OPEN_FMCG_SYNC_TOKEN") {
        if !token.is_empty() {
            return Ok(token);
        }
    }
    load_config()
        .sync_token
        .filter(|token| !token.is_empty())
        .ok_or_else(|| errors::error("cloud.notConfigured"))
}

fn model_path() -> PathBuf {
    if let Ok(path) = std::env::var("OPEN_FMCG_ONNX_MODEL") {
        return PathBuf::from(path);
    }
    if let Some(root) = data_dir() {
        return root.join("models").join(DEFAULT_MODEL_FILENAME);
    }
    repo_root()
        .join(".cache")
        .join("models")
        .join(DEFAULT_MODEL_FILENAME)
}

fn uv_binary() -> String {
    std::env::var("OPEN_FMCG_UV").unwrap_or_else(|_| "uv".to_string())
}

fn bundled_sidecar() -> Option<PathBuf> {
    if let Ok(path) = std::env::var("OPEN_FMCG_SIDECAR_BIN") {
        let candidate = PathBuf::from(path);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    let exe = std::env::current_exe().ok()?;
    let name = if cfg!(windows) {
        "open-fmcg-sidecar.exe"
    } else {
        "open-fmcg-sidecar"
    };
    let candidate = exe.parent()?.join(name);
    if candidate.is_file() {
        Some(candidate)
    } else {
        None
    }
}

fn sidecar_command(subcommand: &str) -> Command {
    let mut command = if let Some(binary) = bundled_sidecar() {
        let mut command = Command::new(binary);
        command.arg(subcommand);
        command
    } else {
        let root = repo_root();
        let mut command = Command::new(uv_binary());
        command
            .arg("run")
            .arg("--project")
            .arg(root.join("sidecar"))
            .arg(format!("open-fmcg-{subcommand}"))
            .current_dir(&root);
        command
    };
    command.env("OPEN_FMCG_ERROR_PROTOCOL", "1");
    command
}

fn utc_now_iso() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

fn query_bundle(conn: &Connection) -> Result<DataBundle, String> {
    let mut series_stmt = conn
        .prepare(
            "SELECT id, lens, frequency, title, unit, source, category, updated_at, calendar \
             FROM series ORDER BY lens, category, id",
        )
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "series", "error": error.to_string() }),
            )
        })?;
    let series = series_stmt
        .query_map([], |row| {
            Ok(SeriesRow {
                id: row.get(0)?,
                lens: row.get(1)?,
                frequency: row.get(2)?,
                title: row.get(3)?,
                unit: row.get(4)?,
                source: row.get(5)?,
                category: row.get(6)?,
                updated_at: row.get(7)?,
                calendar: row.get(8)?,
            })
        })
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "series", "error": error.to_string() }),
            )
        })?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "series", "error": error.to_string() }),
            )
        })?;

    let mut obs_stmt = conn
        .prepare(
            "SELECT series_id, CAST(ts AS VARCHAR), value \
             FROM observations ORDER BY series_id, ts",
        )
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "observations", "error": error.to_string() }),
            )
        })?;
    let observations = obs_stmt
        .query_map([], |row| {
            Ok(ObservationRow {
                series_id: row.get(0)?,
                ts: row.get(1)?,
                value: row.get(2)?,
            })
        })
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "observations", "error": error.to_string() }),
            )
        })?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "observations", "error": error.to_string() }),
            )
        })?;

    let mut forecast_stmt = conn
        .prepare(
            "SELECT series_id, CAST(ts AS VARCHAR), horizon, \
                    q10, q20, q30, q40, q50, q60, q70, q80, q90, model, generated_at \
             FROM forecasts ORDER BY series_id, ts",
        )
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "forecasts", "error": error.to_string() }),
            )
        })?;
    let forecasts = forecast_stmt
        .query_map([], |row| {
            Ok(ForecastRow {
                series_id: row.get(0)?,
                ts: row.get(1)?,
                horizon: row.get(2)?,
                q10: row.get(3)?,
                q20: row.get(4)?,
                q30: row.get(5)?,
                q40: row.get(6)?,
                q50: row.get(7)?,
                q60: row.get(8)?,
                q70: row.get(9)?,
                q80: row.get(10)?,
                q90: row.get(11)?,
                model: row.get(12)?,
                generated_at: row.get(13)?,
            })
        })
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "forecasts", "error": error.to_string() }),
            )
        })?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "forecasts", "error": error.to_string() }),
            )
        })?;

    Ok(DataBundle {
        series,
        observations,
        forecasts,
    })
}

fn query_events(conn: &Connection) -> Result<Vec<EventRow>, String> {
    let mut stmt = conn
        .prepare("SELECT CAST(ts AS VARCHAR), kind, label FROM calendar_events ORDER BY ts, kind")
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "calendar", "error": error.to_string() }),
            )
        })?;
    let events = stmt
        .query_map([], |row| {
            Ok(EventRow {
                ts: row.get(0)?,
                kind: row.get(1)?,
                label: row.get(2)?,
            })
        })
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "calendar", "error": error.to_string() }),
            )
        })?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| {
            errors::error_with(
                "db.queryFailed",
                json!({ "target": "calendar", "error": error.to_string() }),
            )
        })?;
    Ok(events)
}

fn open_db() -> Result<Connection, String> {
    let path = db_path();
    if !path.is_file() {
        return Err(errors::error_with(
            "db.missing",
            json!({ "path": path.display().to_string() }),
        ));
    }
    let config = duckdb::Config::default()
        .access_mode(duckdb::AccessMode::ReadOnly)
        .map_err(|error| {
            errors::error_with("db.readModeFailed", json!({ "error": error.to_string() }))
        })?;
    Connection::open_with_flags(&path, config)
        .map_err(|error| errors::error_with("db.openFailed", json!({ "error": error.to_string() })))
}

fn compact_bundle_for_cloud(bundle: DataBundle) -> DataBundle {
    use std::collections::{HashMap, HashSet};

    let daily_ids: HashSet<String> = bundle
        .series
        .iter()
        .filter(|item| item.frequency == "daily")
        .map(|item| item.id.clone())
        .collect();
    let mut totals: HashMap<String, usize> = HashMap::new();
    for observation in &bundle.observations {
        if daily_ids.contains(&observation.series_id) {
            *totals.entry(observation.series_id.clone()).or_insert(0) += 1;
        }
    }
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut observations = Vec::with_capacity(bundle.observations.len());
    for observation in bundle.observations {
        if daily_ids.contains(&observation.series_id) {
            let total = totals.get(&observation.series_id).copied().unwrap_or(0);
            let skip = total.saturating_sub(CLOUD_DAILY_OBSERVATION_LIMIT);
            let index = seen.entry(observation.series_id.clone()).or_insert(0);
            if *index < skip {
                *index += 1;
                continue;
            }
            *index += 1;
        }
        observations.push(observation);
    }
    DataBundle {
        series: bundle.series,
        observations,
        forecasts: bundle.forecasts,
    }
}

fn build_start_payload(
    bundle: &DataBundle,
    desktop_id: &str,
    generated_at: &str,
    sku_watchlist: &[maintenance::SkuWatchlistItem],
) -> Value {
    json!({
        "snapshot_version": 1,
        "generated_at": generated_at,
        "desktop_id": desktop_id,
        "series": bundle.series,
        "sku_watchlist": sku_watchlist,
        "counts": {
            "observations": bundle.observations.len(),
            "forecasts": bundle.forecasts.len(),
        },
    })
}

fn build_chunk_payload(
    upload_id: &str,
    observations: &[ObservationRow],
    forecasts: &[ForecastRow],
) -> Value {
    json!({
        "upload_id": upload_id,
        "observations": observations,
        "forecasts": forecasts,
    })
}

fn post_json(
    agent: &ureq::Agent,
    url: &str,
    token: &str,
    payload: &Value,
) -> Result<Value, String> {
    match agent
        .post(url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Type", "application/json")
        .send_json(payload)
    {
        Ok(response) => response.into_json::<Value>().map_err(|error| {
            errors::error_with(
                "sync.invalidResponse",
                json!({ "error": error.to_string() }),
            )
        }),
        Err(ureq::Error::Status(code, response)) => {
            let body = response.into_string().unwrap_or_default();
            Err(errors::error_with(
                "sync.rejected",
                json!({ "status": code, "detail": body }),
            ))
        }
        Err(error) => Err(errors::error_with(
            "sync.unreachable",
            json!({ "url": url, "error": error.to_string() }),
        )),
    }
}

#[cfg(windows)]
fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console(_command: &mut Command) {}

fn file_sha256_hex(path: &Path) -> Option<String> {
    let mut file = fs::File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 1024 * 1024];
    loop {
        match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => hasher.update(&buffer[..count]),
            Err(_) => return None,
        }
    }
    let digest = hasher.finalize();
    Some(
        digest
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>(),
    )
}

fn model_is_valid(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() || metadata.len() != EXPECTED_MODEL_SIZE {
        return false;
    }
    let modified = metadata.modified().ok();
    if let Ok(cache) = MODEL_CHECK_CACHE.lock() {
        if let Some(entry) = cache.as_ref() {
            if entry.path == path && entry.size == metadata.len() && entry.modified == modified {
                return entry.valid;
            }
        }
    }
    let valid = file_sha256_hex(path).is_some_and(|digest| digest == EXPECTED_MODEL_SHA256);
    if let Ok(mut cache) = MODEL_CHECK_CACHE.lock() {
        *cache = Some(ModelCheckCache {
            path: path.to_path_buf(),
            size: metadata.len(),
            modified,
            valid,
        });
    }
    valid
}

fn model_present() -> bool {
    let path = model_path();
    if path.file_name().and_then(|name| name.to_str()) == Some(DEFAULT_MODEL_FILENAME) {
        model_is_valid(&path)
    } else {
        path.is_file()
    }
}

#[derive(Debug, PartialEq, Eq)]
enum DatabaseHealth {
    Healthy,
    Missing,
    Corrupt(String),
    Unavailable(String),
}

fn classify_database_error(message: &str) -> DatabaseHealth {
    let lower = message.to_lowercase();
    if lower.contains("lock")
        || lower.contains("permission")
        || lower.contains("access denied")
        || lower.contains("busy")
        || lower.contains("temporarily")
        || lower.contains("simultaneously")
        || lower.contains("no such file")
    {
        return DatabaseHealth::Unavailable(message.to_string());
    }
    if lower.contains("not a valid duckdb")
        || lower.contains("corrupt")
        || lower.contains("invalid")
        || lower.contains("checksum")
        || lower.contains("malformed")
        || lower.contains("serialization")
        || lower.contains("failed to read")
    {
        return DatabaseHealth::Corrupt(message.to_string());
    }
    DatabaseHealth::Unavailable(message.to_string())
}

fn database_health(path: &Path) -> DatabaseHealth {
    if !path.is_file() {
        return DatabaseHealth::Missing;
    }
    let config = match duckdb::Config::default().access_mode(duckdb::AccessMode::ReadOnly) {
        Ok(config) => config,
        Err(error) => return DatabaseHealth::Unavailable(error.to_string()),
    };
    let conn = match Connection::open_with_flags(path, config) {
        Ok(conn) => conn,
        Err(error) => return classify_database_error(&error.to_string()),
    };
    let schema_queries = [
        "SELECT id, lens, frequency, title, unit, source, category, updated_at FROM series LIMIT 0",
        "SELECT series_id, CAST(ts AS VARCHAR), value FROM observations LIMIT 0",
        "SELECT series_id, CAST(ts AS VARCHAR), horizon, q10, q20, q30, q40, q50, q60, q70, q80, q90, model, generated_at FROM forecasts LIMIT 0",
        "SELECT CAST(ts AS VARCHAR), kind, label FROM calendar_events LIMIT 0",
    ];
    for query in schema_queries {
        if let Err(error) = conn.prepare(query) {
            return DatabaseHealth::Corrupt(error.to_string());
        }
    }
    DatabaseHealth::Healthy
}

#[cfg(unix)]
fn terminate_child(child: &mut Child) {
    let pid = child.id() as i32;
    if pid > 0 {
        // The child is its own process group leader; negative pid kills descendants too.
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
    let _ = child.kill();
}

#[cfg(windows)]
fn terminate_child(child: &mut Child) {
    let pid = child.id().to_string();
    let mut taskkill = Command::new("taskkill");
    taskkill.args(["/PID", &pid, "/T", "/F"]);
    hide_console(&mut taskkill);
    let _ = taskkill.output();
    let _ = child.kill();
}

#[cfg(not(any(unix, windows)))]
fn terminate_child(child: &mut Child) {
    let _ = child.kill();
}

enum WaitOutcome {
    Exited(ExitStatus),
    TimedOut,
    Failed(String),
}

fn register_child(pid: u32) {
    if let Ok(mut children) = ACTIVE_CHILDREN.lock() {
        children.push(pid);
    }
}

fn unregister_child(pid: u32) {
    if let Ok(mut children) = ACTIVE_CHILDREN.lock() {
        children.retain(|item| *item != pid);
    }
}

fn kill_pid_tree(pid: u32) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
        libc::kill(pid as i32, libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        let mut taskkill = Command::new("taskkill");
        taskkill.args(["/PID", &pid.to_string(), "/T", "/F"]);
        hide_console(&mut taskkill);
        let _ = taskkill.status();
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = pid;
    }
}

fn kill_active_children() {
    let pids = ACTIVE_CHILDREN
        .lock()
        .map(|children| children.clone())
        .unwrap_or_default();
    for pid in pids {
        kill_pid_tree(pid);
    }
    if let Ok(mut children) = ACTIVE_CHILDREN.lock() {
        children.clear();
    }
}

fn run_with_timeout(mut command: Command, timeout: Duration) -> Result<Output, String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    hide_console(&mut command);
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command.spawn().map_err(|error| {
        errors::error_with("sidecar.spawnFailed", json!({ "error": error.to_string() }))
    })?;
    let child_pid = child.id();
    register_child(child_pid);
    let stdout_handle = child.stdout.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = pipe.read_to_end(&mut buffer);
            buffer
        })
    });
    let stderr_handle = child.stderr.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = pipe.read_to_end(&mut buffer);
            buffer
        })
    });

    let started = Instant::now();
    let outcome = loop {
        match child.try_wait() {
            Ok(Some(status)) => break WaitOutcome::Exited(status),
            Ok(None) => {
                if started.elapsed() > timeout {
                    terminate_child(&mut child);
                    let _ = child.wait();
                    break WaitOutcome::TimedOut;
                }
                std::thread::sleep(Duration::from_millis(60));
            }
            Err(error) => {
                terminate_child(&mut child);
                let _ = child.wait();
                break WaitOutcome::Failed(errors::error_with(
                    "sidecar.monitorFailed",
                    json!({ "error": error.to_string() }),
                ));
            }
        }
    };

    unregister_child(child_pid);

    let stdout = stdout_handle
        .and_then(|handle| handle.join().ok())
        .unwrap_or_default();
    let stderr = stderr_handle
        .and_then(|handle| handle.join().ok())
        .unwrap_or_default();
    match outcome {
        WaitOutcome::Exited(status) => Ok(Output {
            status,
            stdout,
            stderr,
        }),
        WaitOutcome::TimedOut => Err(errors::error_with(
            "sidecar.timeout",
            json!({ "seconds": timeout.as_secs() }),
        )),
        WaitOutcome::Failed(message) => Err(message),
    }
}

#[tauri::command]
fn get_dashboard() -> Result<Dashboard, String> {
    let conn = open_db()?;
    let bundle = query_bundle(&conn)?;
    let events = query_events(&conn)?;
    Ok(Dashboard {
        snapshot_version: 1,
        generated_at: utc_now_iso(),
        desktop_id: desktop_id(),
        series: bundle.series,
        observations: bundle.observations,
        forecasts: bundle.forecasts,
        events,
    })
}

#[tauri::command]
fn get_app_info(app: tauri::AppHandle) -> Value {
    let config = load_config();
    let cloud_configured = std::env::var("OPEN_FMCG_SYNC_TOKEN")
        .ok()
        .filter(|value| !value.is_empty())
        .or_else(|| config.sync_token.clone().filter(|value| !value.is_empty()))
        .is_some();
    let sync_base = sync_url();
    let local_sync = is_local_sync_url(&sync_base);
    let (url_script_name, url_subdomain) = worker_metadata_from_sync_url(&sync_base);
    let script_name = config.script_name.clone().or_else(|| {
        if local_sync {
            Some("open-fmcg".to_string())
        } else {
            url_script_name
        }
    });
    let subdomain = config.subdomain.clone().or_else(|| {
        if local_sync {
            sync_url_host(&sync_base)
        } else {
            url_subdomain
        }
    });
    let owner_password = config.owner_password.clone().or_else(|| {
        std::env::var("OPEN_FMCG_OWNER_PASSWORD")
            .ok()
            .filter(|value| !value.trim().is_empty())
    });
    let api_token_saved = SESSION_API_TOKEN
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .is_some_and(|value| !value.is_empty());
    let version = app.package_info().version.to_string();
    let db_health = database_health(&db_path());
    let db_present = matches!(
        db_health,
        DatabaseHealth::Healthy | DatabaseHealth::Unavailable(_)
    );
    let migrated = needs_data_migration(
        db_present,
        config.last_app_version.as_deref(),
        version.as_str(),
    );
    json!({
        "version": version,
        "db_path": db_path().display().to_string(),
        "db_present": db_present,
        "needs_migration": migrated,
        "sync_url": sync_base,
        "cloud_configured": cloud_configured,
        "mcp_url": format!("{sync_base}/mcp"),
        "oauth_url": format!("{sync_base}/oauth/authorize"),
        "owner_password": owner_password,
        "account_id": config.account_id,
        "database_id": config.database_id,
        "script_name": script_name,
        "subdomain": subdomain,
        "api_token_saved": api_token_saved,
        "bps_key_saved": config
            .bps_api_key
            .as_ref()
            .is_some_and(|value| !value.trim().is_empty()),
        "model_path": model_path().display().to_string(),
        "model_present": model_present(),
        "desktop_id": desktop_id(),
        "sidecar_bundled": bundled_sidecar().is_some(),
    })
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err(errors::error("url.invalidScheme"));
    }
    if url.chars().any(char::is_control) {
        return Err(errors::error("url.controlChars"));
    }
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", trimmed]);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg(trimmed);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(trimmed);
        command
    };
    hide_console(&mut command);
    command.spawn().map(|_| ()).map_err(|error| {
        errors::error_with("browser.openFailed", json!({ "error": error.to_string() }))
    })
}

#[tauri::command]
async fn bootstrap_data(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&SETUP_RUNNING, "data_setup")?;
        let path = db_path();
        let mut backup_path = None;
        let mut created = true;
        match database_health(&path) {
            DatabaseHealth::Healthy => {
                created = false;
            }
            DatabaseHealth::Unavailable(message) => {
                return Err(errors::error_with("db.unavailable", json!({ "path": path.display().to_string(), "message": message })));
            }
            DatabaseHealth::Corrupt(message) => {
                let backup = path.with_extension(format!("corrupt-{}.duckdb", Utc::now().timestamp()));
                fs::rename(&path, &backup).map_err(|error| {
                    errors::error_with("db.corruptBackupFailed", json!({ "path": path.display().to_string(), "message": message, "backup": backup.display().to_string(), "error": error.to_string() }))
                })?;
                backup_path = Some(backup.display().to_string());
            }
            DatabaseHealth::Missing => {}
        }
        let seed_path = path.with_extension(format!("seed-{}.json", std::process::id()));
        let output_result = (|| -> Result<Output, String> {
            let mut command = sidecar_command("init");
            command.arg("--db").arg(&path).arg("--purge-sample");
            if created {
                fs::write(&seed_path, SEED_DASHBOARD)
                    .map_err(|error| errors::error_with("seed.writeFailed", json!({ "error": error.to_string() })))?;
                command.arg("--seed-json").arg(&seed_path);
            }
            run_with_timeout(command, SETUP_TIMEOUT)
        })();
        let _ = fs::remove_file(&seed_path);
        let output = output_result?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(errors::sidecar_failure("init", &stderr));
        }
        let version = app.package_info().version.to_string();
        let mut config = load_config();
        if config.last_app_version.as_deref() != Some(version.as_str()) {
            config.last_app_version = Some(version.clone());
            save_config(&config)?;
        }
        Ok(json!({
            "created": created,
            "seeded": created,
            "migrated_version": version,
            "db_path": path.display().to_string(),
            "backup_path": backup_path,
        }))
    })
    .await
    .map_err(|error| errors::error_with("task.bootstrap", json!({ "error": error.to_string() })))?
}

#[derive(Serialize)]
struct ModelDownloadStatus {
    downloading: bool,
    bytes: u64,
    total: u64,
    model_path: String,
}

fn incomplete_download_bytes(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut total = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            total += incomplete_download_bytes(&path);
        } else if let Some(name) = path.file_name().and_then(|value| value.to_str()) {
            if name.ends_with(".incomplete") || name.ends_with(".part") {
                total += fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
            }
        }
    }
    total
}

fn model_download_status() -> ModelDownloadStatus {
    let target = model_path();
    let bytes = if target.is_file() {
        fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0)
    } else {
        target
            .parent()
            .map(|parent| incomplete_download_bytes(&parent.join(".cache").join("huggingface")))
            .unwrap_or(0)
    };
    ModelDownloadStatus {
        downloading: MODEL_DOWNLOADING.load(Ordering::SeqCst),
        bytes,
        total: EXPECTED_MODEL_SIZE,
        model_path: target.display().to_string(),
    }
}

#[tauri::command]
fn get_model_download_status() -> ModelDownloadStatus {
    model_download_status()
}

#[tauri::command]
async fn fetch_model() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&SETUP_RUNNING, "model_download")?;
        MODEL_DOWNLOADING.store(true, Ordering::SeqCst);
        let outcome = (|| -> Result<Value, String> {
            let target = model_path();
            if model_present() {
                return Ok(json!({ "downloaded": false, "model_path": target.display().to_string() }));
            }
            if target.is_file() {
                let backup =
                    target.with_extension(format!("corrupt-{}.onnx", Utc::now().timestamp()));
                fs::rename(&target, &backup).map_err(|error| {
                    errors::error_with("model.backupFailed", json!({ "path": target.display().to_string(), "backup": backup.display().to_string(), "error": error.to_string() }))
                })?;
            }
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|error| errors::error_with("model.dirFailed", json!({ "error": error.to_string() })))?;
            }
            let mut command = sidecar_command("fetch-model");
            command.arg("--out").arg(&target);
            let output = run_with_timeout(command, MODEL_DOWNLOAD_TIMEOUT)?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(errors::sidecar_failure("fetch-model", &stderr));
            }
            if !model_present() {
                return Err(errors::error("model.verifyFailed"));
            }
            Ok(json!({ "downloaded": true, "model_path": target.display().to_string() }))
        })();
        MODEL_DOWNLOADING.store(false, Ordering::SeqCst);
        outcome
    })
    .await
    .map_err(|error| errors::error_with("task.fetchModel", json!({ "error": error.to_string() })))?
}

fn provision_cloud(
    api_token: &str,
    account_id: Option<&str>,
    subdomain: Option<&str>,
    reuse_saved_account: bool,
) -> Result<Value, String> {
    let existing = load_config();
    let env_sync_token = std::env::var("OPEN_FMCG_SYNC_TOKEN")
        .ok()
        .filter(|value| !value.is_empty());
    let sync_token = match env_sync_token.or_else(|| {
        existing
            .sync_token
            .clone()
            .filter(|value| !value.is_empty())
    }) {
        Some(value) => value,
        None => cloudflare::random_hex(24)?,
    };
    let owner_password = match existing
        .owner_password
        .clone()
        .filter(|value| !value.is_empty())
    {
        Some(value) => value,
        None => cloudflare::random_hex(12)?,
    };
    let script_name = existing
        .script_name
        .clone()
        .unwrap_or_else(|| "open-fmcg".to_string());
    let explicit_account = account_id.map(str::trim).filter(|value| !value.is_empty());
    let saved_account = if reuse_saved_account {
        existing
            .account_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
    } else {
        None
    };
    let result = cloudflare::provision_worker(&cloudflare::ProvisionRequest {
        api_token,
        account_id: explicit_account.or(saved_account),
        subdomain,
        script_name: &script_name,
        desktop_id: &desktop_id(),
        sync_token: &sync_token,
        owner_password: &owner_password,
    })?;
    if let Ok(mut guard) = SESSION_API_TOKEN.lock() {
        *guard = Some(api_token.trim().to_string());
    }
    secrets::set_secret(secrets::SYNC_TOKEN, &sync_token)?;
    secrets::set_secret(secrets::OWNER_PASSWORD, &owner_password)?;
    let config = RuntimeConfig {
        sync_url: Some(result.sync_url.clone()),
        sync_token: Some(sync_token),
        owner_password: Some(owner_password.clone()),
        account_id: Some(result.account_id.clone()),
        database_id: Some(result.database_id.clone()),
        script_name: Some(result.script_name.clone()),
        subdomain: Some(result.subdomain.clone()),
        desktop_id: Some(desktop_id()),
        bps_api_key: existing.bps_api_key.clone(),
        last_app_version: existing.last_app_version.clone(),
        cloudflare_api_token: None,
    };
    save_config(&config)?;
    std::env::remove_var("OPEN_FMCG_SYNC_URL");
    std::env::remove_var("OPEN_FMCG_SYNC_TOKEN");
    Ok(json!({
        "ok": true,
        "sync_url": result.sync_url,
        "mcp_url": format!("{}/mcp", result.sync_url),
        "oauth_url": format!("{}/oauth/authorize", result.sync_url),
        "owner_password": owner_password,
        "account_id": result.account_id,
        "database_id": result.database_id,
        "script_name": result.script_name,
        "subdomain": result.subdomain,
    }))
}

#[tauri::command]
async fn save_bps_api_key(api_key: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = api_key.trim();
        if trimmed.is_empty() {
            return Err(errors::error("bps.keyEmpty"));
        }
        if trimmed.len() > 256 || trimmed.chars().any(char::is_control) {
            return Err(errors::error("bps.keyInvalid"));
        }
        secrets::set_secret(secrets::BPS_API_KEY, trimmed)?;
        Ok(json!({ "saved": true }))
    })
    .await
    .map_err(|error| errors::error_with("task.saveBpsKey", json!({ "error": error.to_string() })))?
}

#[tauri::command]
async fn clear_bps_api_key() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || secrets::delete_secret(secrets::BPS_API_KEY))
        .await
        .map_err(|error| {
            errors::error_with("task.clearBpsKey", json!({ "error": error.to_string() }))
        })?
}

#[tauri::command]
async fn cloud_setup(
    api_token: String,
    account_id: Option<String>,
    subdomain: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&SETUP_RUNNING, "cloud_setup")?;
        provision_cloud(
            api_token.trim(),
            account_id.as_deref(),
            subdomain.as_deref(),
            false,
        )
    })
    .await
    .map_err(|error| errors::error_with("task.cloudSetup", json!({ "error": error.to_string() })))?
}

#[tauri::command]
async fn cloud_redeploy() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&SETUP_RUNNING, "cloud_setup")?;
        let _ = load_config();
        let token = std::env::var("OPEN_FMCG_CLOUDFLARE_API_TOKEN")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| {
                SESSION_API_TOKEN
                    .lock()
                    .ok()
                    .and_then(|guard| guard.clone())
                    .filter(|value| !value.trim().is_empty())
            })
            .ok_or_else(|| errors::error("cloud.apiTokenRequired"))?;
        provision_cloud(&token, None, None, true)
    })
    .await
    .map_err(|error| {
        errors::error_with("task.cloudRedeploy", json!({ "error": error.to_string() }))
    })?
}

#[tauri::command]
async fn cloud_disconnect() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&SETUP_RUNNING, "cloud_setup")?;
        if let Ok(mut guard) = SESSION_API_TOKEN.lock() {
            *guard = None;
        }
        maintenance::clear_sku_sync_baseline();
        let existing = load_config();
        secrets::delete_secret(secrets::SYNC_TOKEN)?;
        secrets::delete_secret(secrets::OWNER_PASSWORD)?;
        let config = RuntimeConfig {
            desktop_id: Some(desktop_id()),
            bps_api_key: existing.bps_api_key,
            last_app_version: existing.last_app_version,
            ..RuntimeConfig::default()
        };
        save_config(&config)
    })
    .await
    .map_err(|error| {
        errors::error_with(
            "task.cloudDisconnect",
            json!({ "error": error.to_string() }),
        )
    })?
}

#[tauri::command]
async fn get_cloud_status() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("{}/api/status", sync_url());
        let agent = ureq::builder().timeout(STATUS_TIMEOUT).build();
        match agent.get(&url).call() {
            Ok(response) => response.into_json::<Value>().map_err(|error| {
                errors::error_with(
                    "sync.invalidResponse",
                    json!({ "error": error.to_string() }),
                )
            }),
            Err(ureq::Error::Status(code, _)) => Err(errors::error_with(
                "sync.statusRejected",
                json!({ "status": code }),
            )),
            Err(error) => Err(errors::error_with(
                "sync.unreachable",
                json!({ "url": url, "error": error.to_string() }),
            )),
        }
    })
    .await
    .map_err(|error| {
        errors::error_with("task.cloudStatus", json!({ "error": error.to_string() }))
    })?
}

#[tauri::command]
async fn run_forecast(series_ids: Option<Vec<String>>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&FORECAST_RUNNING, "forecast")?;
        let mut command = sidecar_command("forecast");
        command
            .arg("--db")
            .arg(db_path())
            .arg("--model")
            .arg(model_path());
        if let Some(ids) = series_ids {
            for id in ids {
                command.arg("--series").arg(id);
            }
        }
        let output = run_with_timeout(command, FORECAST_TIMEOUT)?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(errors::sidecar_failure("forecast", &stderr));
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str::<Value>(stdout.trim()).map_err(|error| {
            errors::error_with(
                "forecast.invalidOutput",
                json!({ "error": error.to_string() }),
            )
        })
    })
    .await
    .map_err(|error| errors::error_with("task.forecast", json!({ "error": error.to_string() })))?
}

#[tauri::command]
async fn push_snapshot() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&PUSH_RUNNING, "push_snapshot")?;
        let token = sync_token()?;
        let base_url = sync_url();
        let bundle = compact_bundle_for_cloud({
            let conn = open_db()?;
            query_bundle(&conn)?
        });
        let agent = ureq::builder().timeout(PUSH_TIMEOUT).build();
        let sku_watchlist = maintenance::sku_watchlist_snapshot_items();
        let start_payload =
            build_start_payload(&bundle, &desktop_id(), &utc_now_iso(), &sku_watchlist);
        let started = post_json(
            &agent,
            &format!("{base_url}/api/sync/start"),
            &token,
            &start_payload,
        )?;
        let upload_id = started
            .get("upload_id")
            .and_then(Value::as_str)
            .ok_or_else(|| errors::error("sync.missingUploadId"))?
            .to_string();

        let upload_result = (|| -> Result<Value, String> {
            for chunk in bundle.observations.chunks(SYNC_OBSERVATION_CHUNK) {
                let payload = build_chunk_payload(&upload_id, chunk, &[]);
                post_json(
                    &agent,
                    &format!("{base_url}/api/sync/chunk"),
                    &token,
                    &payload,
                )?;
            }
            for chunk in bundle.forecasts.chunks(SYNC_FORECAST_CHUNK) {
                let payload = build_chunk_payload(&upload_id, &[], chunk);
                post_json(
                    &agent,
                    &format!("{base_url}/api/sync/chunk"),
                    &token,
                    &payload,
                )?;
            }
            let commit_payload = json!({ "upload_id": upload_id });
            post_json(
                &agent,
                &format!("{base_url}/api/sync/commit"),
                &token,
                &commit_payload,
            )
        })();

        if upload_result.is_err() {
            let abort_payload = json!({ "upload_id": upload_id });
            let _ = post_json(
                &agent,
                &format!("{base_url}/api/sync/abort"),
                &token,
                &abort_payload,
            );
        }
        if upload_result.is_ok() {
            maintenance::mark_sku_watchlist_synced(&sku_watchlist);
        }
        upload_result
    })
    .await
    .map_err(|error| errors::error_with("task.push", json!({ "error": error.to_string() })))?
}

fn sanitize_export_filename(filename: &str) -> Result<String, String> {
    let trimmed = filename.trim();
    if trimmed.is_empty() || trimmed.len() > 160 {
        return Err(errors::error("export.filenameInvalid"));
    }
    if trimmed.starts_with('.')
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.chars().any(|character| character.is_control())
    {
        return Err(errors::error("export.filenameForbidden"));
    }
    let allowed = trimmed
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.'));
    if !allowed {
        return Err(errors::error("export.filenameChars"));
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.ends_with(".csv") || lower.ends_with(".json")) {
        return Err(errors::error("export.filenameExtension"));
    }
    Ok(trimmed.to_string())
}

fn unique_export_path(dir: &Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("export");
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("csv");
    for index in 1..=9_999 {
        let next = dir.join(format!("{stem}-{index}.{extension}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-{}.{extension}", std::process::id()))
}

fn export_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|error| {
            errors::error_with("export.dirFailed", json!({ "error": error.to_string() }))
        })
}

fn csv_escape(value: &str, delimiter: char) -> String {
    let mut text = value.to_string();
    if text.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        text = format!("'{text}");
    }
    let needs_quote = text.contains('"')
        || text.contains(delimiter)
        || text.contains('\n')
        || text.contains('\r');
    if needs_quote {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text
    }
}

fn csv_number(value: f64) -> String {
    if value.is_finite() {
        format!("{value}")
    } else {
        String::new()
    }
}

fn write_csv_row(
    writer: &mut impl Write,
    fields: &[String],
    delimiter: char,
) -> Result<(), String> {
    let delimiter = delimiter.to_string();
    let line = fields.join(&delimiter);
    writer
        .write_all(line.as_bytes())
        .and_then(|_| writer.write_all(b"\r\n"))
        .map_err(|error| {
            errors::error_with("export.writeFailed", json!({ "error": error.to_string() }))
        })
}

fn write_dashboard_csv(
    conn: &Connection,
    kind: &str,
    delimiter: char,
    writer: &mut impl Write,
) -> Result<u64, String> {
    writer.write_all("\u{FEFF}".as_bytes()).map_err(|error| {
        errors::error_with("export.writeFailed", json!({ "error": error.to_string() }))
    })?;
    let header: Vec<&str> = match kind {
        "observations" => vec![
            "series_id",
            "lens",
            "category",
            "frequency",
            "title",
            "unit",
            "source",
            "ts",
            "value",
        ],
        "forecasts" => vec![
            "series_id",
            "lens",
            "category",
            "frequency",
            "title",
            "unit",
            "source",
            "ts",
            "horizon",
            "q10",
            "q20",
            "q30",
            "q40",
            "q50",
            "q60",
            "q70",
            "q80",
            "q90",
            "model",
            "generated_at",
        ],
        _ => {
            return Err(errors::error_with(
                "export.unknownKind",
                json!({ "kind": kind }),
            ))
        }
    };
    write_csv_row(
        writer,
        &header
            .iter()
            .map(|item| item.to_string())
            .collect::<Vec<_>>(),
        delimiter,
    )?;
    let mut rows = 0u64;
    match kind {
        "observations" => {
            let mut stmt = conn
                .prepare(
                    "SELECT s.id, s.lens, s.category, s.frequency, s.title, s.unit, s.source, \
                     CAST(o.ts AS VARCHAR), o.value FROM observations o \
                     JOIN series s ON s.id = o.series_id \
                     ORDER BY s.lens, s.category, s.id, o.ts",
                )
                .map_err(|error| {
                    errors::error_with(
                        "export.readFailed",
                        json!({ "target": "observations", "error": error.to_string() }),
                    )
                })?;
            let mut result = stmt.query([]).map_err(|error| {
                errors::error_with(
                    "export.readFailed",
                    json!({ "target": "observations", "error": error.to_string() }),
                )
            })?;
            while let Some(row) = result.next().map_err(|error| {
                errors::error_with(
                    "export.readFailed",
                    json!({ "target": "observations", "error": error.to_string() }),
                )
            })? {
                let text = |index: usize| -> Result<String, String> {
                    row.get::<_, Option<String>>(index)
                        .map(|value| value.unwrap_or_default())
                        .map_err(|error| {
                            errors::error_with(
                                "export.readFailed",
                                json!({ "target": "column", "error": error.to_string() }),
                            )
                        })
                };
                let fields = vec![
                    csv_escape(&text(0)?, delimiter),
                    csv_escape(&text(1)?, delimiter),
                    csv_escape(&text(2)?, delimiter),
                    csv_escape(&text(3)?, delimiter),
                    csv_escape(&text(4)?, delimiter),
                    csv_escape(&text(5)?, delimiter),
                    csv_escape(&text(6)?, delimiter),
                    csv_escape(&text(7)?, delimiter),
                    csv_number(row.get::<_, f64>(8).unwrap_or(f64::NAN)),
                ];
                write_csv_row(writer, &fields, delimiter)?;
                rows += 1;
            }
        }
        "forecasts" => {
            let mut stmt = conn
                .prepare(
                    "SELECT s.id, s.lens, s.category, s.frequency, s.title, s.unit, s.source, \
                     CAST(f.ts AS VARCHAR), f.horizon, f.q10, f.q20, f.q30, f.q40, f.q50, \
                     f.q60, f.q70, f.q80, f.q90, f.model, f.generated_at \
                     FROM forecasts f JOIN series s ON s.id = f.series_id \
                     ORDER BY s.lens, s.category, s.id, f.ts",
                )
                .map_err(|error| {
                    errors::error_with(
                        "export.readFailed",
                        json!({ "target": "forecasts", "error": error.to_string() }),
                    )
                })?;
            let mut result = stmt.query([]).map_err(|error| {
                errors::error_with(
                    "export.readFailed",
                    json!({ "target": "forecasts", "error": error.to_string() }),
                )
            })?;
            while let Some(row) = result.next().map_err(|error| {
                errors::error_with(
                    "export.readFailed",
                    json!({ "target": "forecasts", "error": error.to_string() }),
                )
            })? {
                let text = |index: usize| -> Result<String, String> {
                    row.get::<_, Option<String>>(index)
                        .map(|value| value.unwrap_or_default())
                        .map_err(|error| {
                            errors::error_with(
                                "export.readFailed",
                                json!({ "target": "column", "error": error.to_string() }),
                            )
                        })
                };
                let mut fields = vec![
                    csv_escape(&text(0)?, delimiter),
                    csv_escape(&text(1)?, delimiter),
                    csv_escape(&text(2)?, delimiter),
                    csv_escape(&text(3)?, delimiter),
                    csv_escape(&text(4)?, delimiter),
                    csv_escape(&text(5)?, delimiter),
                    csv_escape(&text(6)?, delimiter),
                    csv_escape(&text(7)?, delimiter),
                    row.get::<_, i32>(8)
                        .map(|value| value.to_string())
                        .unwrap_or_default(),
                ];
                for index in 9..18 {
                    fields.push(csv_number(row.get::<_, f64>(index).unwrap_or(f64::NAN)));
                }
                fields.push(csv_escape(&text(18)?, delimiter));
                fields.push(csv_escape(&text(19)?, delimiter));
                write_csv_row(writer, &fields, delimiter)?;
                rows += 1;
            }
        }
        _ => unreachable!(),
    }
    Ok(rows)
}

#[tauri::command]
async fn export_dashboard_csv(
    app: tauri::AppHandle,
    kind: String,
    filename: String,
    delimiter: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let delimiter = match delimiter.as_deref() {
            Some(";") => ';',
            _ => ',',
        };
        let safe_name = sanitize_export_filename(&filename)?;
        let directory = export_directory(&app)?;
        fs::create_dir_all(&directory).map_err(|error| {
            errors::error_with(
                "export.folderFailed",
                json!({ "path": directory.display().to_string(), "error": error.to_string() }),
            )
        })?;
        let path = unique_export_path(&directory, &safe_name);
        let conn = open_db()?;
        let file = fs::File::create(&path).map_err(|error| {
            errors::error_with(
                "export.createFailed",
                json!({ "path": path.display().to_string(), "error": error.to_string() }),
            )
        })?;
        let mut writer = BufWriter::new(file);
        let rows = write_dashboard_csv(&conn, &kind, delimiter, &mut writer)?;
        writer.flush().map_err(|error| {
            errors::error_with(
                "export.writeFileFailed",
                json!({ "path": path.display().to_string(), "error": error.to_string() }),
            )
        })?;
        Ok(json!({ "path": path.display().to_string(), "rows": rows }))
    })
    .await
    .map_err(|error| errors::error_with("task.export", json!({ "error": error.to_string() })))?
}

#[tauri::command]
fn save_export(app: tauri::AppHandle, filename: String, content: String) -> Result<String, String> {
    let safe_name = sanitize_export_filename(&filename)?;
    let directory = export_directory(&app)?;
    fs::create_dir_all(&directory).map_err(|error| {
        errors::error_with(
            "export.folderFailed",
            json!({ "path": directory.display().to_string(), "error": error.to_string() }),
        )
    })?;
    let path = unique_export_path(&directory, &safe_name);
    fs::write(&path, content.as_bytes()).map_err(|error| {
        errors::error_with(
            "export.writeFileFailed",
            json!({ "path": path.display().to_string(), "error": error.to_string() }),
        )
    })?;
    Ok(path.display().to_string())
}

fn main() {
    configure_linux_display_backend();
    let app = tauri::Builder::default()
        .setup(|app| {
            let app_data = app.path().app_data_dir().map_err(|error| {
                std::io::Error::other(errors::error_with(
                    "app.dataDirFailed",
                    json!({ "error": error.to_string() }),
                ))
            })?;
            fs::create_dir_all(&app_data)?;
            if std::env::var_os("OPEN_FMCG_ROOT").is_none() {
                let base_dir = std::env::var_os("OPEN_FMCG_DATA_DIR")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| app_data.clone());
                fs::create_dir_all(&base_dir)?;
                if std::env::var_os("OPEN_FMCG_DATA_DIR").is_none() {
                    std::env::set_var("OPEN_FMCG_DATA_DIR", &base_dir);
                }
                if std::env::var_os("OPEN_FMCG_DB_PATH").is_none() {
                    std::env::set_var("OPEN_FMCG_DB_PATH", base_dir.join("open-fmcg.duckdb"));
                }
                if std::env::var_os("OPEN_FMCG_ONNX_MODEL").is_none() {
                    std::env::set_var(
                        "OPEN_FMCG_ONNX_MODEL",
                        base_dir.join("models").join(DEFAULT_MODEL_FILENAME),
                    );
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_dashboard,
            get_app_info,
            get_cloud_status,
            open_url,
            bootstrap_data,
            fetch_model,
            get_model_download_status,
            save_bps_api_key,
            clear_bps_api_key,
            cloud_setup,
            cloud_redeploy,
            cloud_disconnect,
            run_forecast,
            push_snapshot,
            export_dashboard_csv,
            save_export,
            maintenance::check_app_update,
            maintenance::get_storage_usage,
            maintenance::clean_storage,
            maintenance::get_sku_watchlist,
            maintenance::add_sku_watchlist_item,
            maintenance::remove_sku_watchlist_item,
            maintenance::reset_sku_watchlist,
            maintenance::ingest_sku_watchlist,
            maintenance::run_data_ingest,
            maintenance::import_csv_data,
            maintenance::pull_remote_sku_watchlist
        ])
        .build(tauri::generate_context!())
        .expect("error while building Open FMCG desktop");
    app.run(|_app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            kill_active_children();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    impl SeriesRow {
        fn clone_for_test(&self) -> SeriesRow {
            SeriesRow {
                id: self.id.clone(),
                lens: self.lens.clone(),
                frequency: self.frequency.clone(),
                title: self.title.clone(),
                unit: self.unit.clone(),
                source: self.source.clone(),
                category: self.category.clone(),
                updated_at: self.updated_at.clone(),
                calendar: self.calendar.clone(),
            }
        }
    }

    fn sample_connection() -> Connection {
        let conn = Connection::open_in_memory().expect("open in-memory duckdb");
        conn.execute_batch(
            "CREATE TABLE series (
                id VARCHAR PRIMARY KEY, lens VARCHAR, frequency VARCHAR, title VARCHAR,
                unit VARCHAR, source VARCHAR, category VARCHAR, updated_at VARCHAR,
                calendar VARCHAR DEFAULT ''
            );
            CREATE TABLE observations (series_id VARCHAR, ts DATE, value DOUBLE);
            CREATE TABLE forecasts (
                series_id VARCHAR, ts DATE, horizon INTEGER,
                q10 DOUBLE, q20 DOUBLE, q30 DOUBLE, q40 DOUBLE, q50 DOUBLE,
                q60 DOUBLE, q70 DOUBLE, q80 DOUBLE, q90 DOUBLE,
                model VARCHAR, generated_at VARCHAR
            );
            CREATE TABLE calendar_events (ts DATE, kind VARCHAR, label VARCHAR);
            INSERT INTO series VALUES
                ('a:pangan:beras', 'A', 'daily', 'Beras medium', 'IDR/kg',
                 'PIHPS BI (sample)', 'harga pangan', '2026-12-19T00:00:00Z',
                 'trading');
            INSERT INTO observations VALUES
                ('a:pangan:beras', DATE '2026-12-18', 15900),
                ('a:pangan:beras', DATE '2026-12-19', 15950);
            INSERT INTO forecasts VALUES
                ('a:pangan:beras', DATE '2026-12-20', 1,
                 15800, 15850, 15900, 15920, 15950, 15980, 16000, 16040, 16100,
                 'timesfm-3.0-onnx:test', '2026-12-19T16:00:00Z');
            INSERT INTO calendar_events VALUES
                (DATE '2026-12-25', 'nataru', 'Natal'),
                (DATE '2026-12-25', 'payday', 'Tanggal gajian');",
        )
        .expect("seed in-memory schema");
        conn
    }

    #[test]
    fn query_bundle_reads_series_observations_and_forecasts() {
        let conn = sample_connection();
        let bundle = query_bundle(&conn).expect("query bundle");
        assert_eq!(bundle.series.len(), 1);
        assert_eq!(bundle.series[0].id, "a:pangan:beras");
        assert_eq!(bundle.observations.len(), 2);
        assert_eq!(bundle.observations[0].ts, "2026-12-18");
        assert_eq!(bundle.observations[1].value, 15950.0);
        assert_eq!(bundle.forecasts.len(), 1);
        assert_eq!(bundle.forecasts[0].horizon, 1);
        assert_eq!(bundle.forecasts[0].q50, 15950.0);
        assert_eq!(bundle.forecasts[0].model, "timesfm-3.0-onnx:test");
    }

    #[test]
    fn query_events_sorted_by_date_and_kind() {
        let conn = sample_connection();
        let events = query_events(&conn).expect("query events");
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].kind, "nataru");
        assert_eq!(events[1].kind, "payday");
    }

    #[test]
    fn database_health_check_rejects_missing_corrupt_and_incomplete_files() {
        let base = std::env::temp_dir().join(format!("open-fmcg-db-health-{}", std::process::id()));
        let missing = base.join("missing.duckdb");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).expect("create temp dir");
        assert_eq!(database_health(&missing), DatabaseHealth::Missing);

        let corrupt = base.join("corrupt.duckdb");
        fs::write(&corrupt, b"not a duckdb file").expect("write corrupt file");
        assert!(matches!(
            database_health(&corrupt),
            DatabaseHealth::Corrupt(_)
        ));

        let incomplete = base.join("incomplete.duckdb");
        let conn = Connection::open(&incomplete).expect("open temp duckdb");
        conn.execute_batch("CREATE TABLE series (id VARCHAR PRIMARY KEY);")
            .expect("create partial schema");
        drop(conn);
        assert!(matches!(
            database_health(&incomplete),
            DatabaseHealth::Corrupt(_)
        ));

        let wrong_columns = base.join("wrong-columns.duckdb");
        let conn = Connection::open(&wrong_columns).expect("open temp duckdb");
        conn.execute_batch(
            "CREATE TABLE series (id VARCHAR); CREATE TABLE observations (id VARCHAR);
             CREATE TABLE forecasts (id VARCHAR); CREATE TABLE calendar_events (id VARCHAR);",
        )
        .expect("create wrong schema");
        drop(conn);
        assert!(matches!(
            database_health(&wrong_columns),
            DatabaseHealth::Corrupt(_)
        ));

        let complete = base.join("complete.duckdb");
        let conn = Connection::open(&complete).expect("open temp duckdb");
        conn.execute_batch(
            "CREATE TABLE series (
                id VARCHAR, lens VARCHAR, frequency VARCHAR, title VARCHAR,
                unit VARCHAR, source VARCHAR, category VARCHAR, updated_at VARCHAR
             );
             CREATE TABLE observations (series_id VARCHAR, ts DATE, value DOUBLE);
             CREATE TABLE forecasts (
                series_id VARCHAR, ts DATE, horizon INTEGER,
                q10 DOUBLE, q20 DOUBLE, q30 DOUBLE, q40 DOUBLE, q50 DOUBLE,
                q60 DOUBLE, q70 DOUBLE, q80 DOUBLE, q90 DOUBLE,
                model VARCHAR, generated_at VARCHAR
             );
             CREATE TABLE calendar_events (ts DATE, kind VARCHAR, label VARCHAR);",
        )
        .expect("create full schema");
        drop(conn);
        assert_eq!(database_health(&complete), DatabaseHealth::Healthy);
        assert!(matches!(
            classify_database_error(
                "IO Error: Could not set lock on file: Conflicting lock is held"
            ),
            DatabaseHealth::Unavailable(_)
        ));
        assert!(matches!(
            classify_database_error("IO Error: The file is not a valid DuckDB database file"),
            DatabaseHealth::Corrupt(_)
        ));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn model_validation_rejects_missing_and_wrong_size_files() {
        let base =
            std::env::temp_dir().join(format!("open-fmcg-model-check-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).expect("create temp dir");
        assert!(!model_is_valid(&base.join("missing.onnx")));
        let fake = base.join(DEFAULT_MODEL_FILENAME);
        fs::write(&fake, b"tiny").expect("write fake model");
        assert!(!model_is_valid(&fake));

        let sample = base.join("sample.txt");
        fs::write(&sample, b"hello").expect("write hash sample");
        assert_eq!(
            file_sha256_hex(&sample).expect("hash sample"),
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
        assert!(file_sha256_hex(&base.join("missing.txt")).is_none());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn open_url_rejects_invalid_scheme_and_control_characters() {
        assert!(open_url("file:///etc/passwd".to_string()).is_err());
        assert!(open_url("https://example.com/\n".to_string()).is_err());
        assert!(open_url("https://example.com/a\u{0000}b".to_string()).is_err());
    }

    #[test]
    fn sync_url_metadata_handles_workers_dev_and_local_dev() {
        assert_eq!(
            worker_metadata_from_sync_url("https://open-fmcg.arpeggio-gns.workers.dev"),
            (
                Some("open-fmcg".to_string()),
                Some("arpeggio-gns".to_string())
            )
        );
        assert_eq!(
            worker_metadata_from_sync_url("http://127.0.0.1:8787"),
            (None, None)
        );
        assert_eq!(
            sync_url_host("http://127.0.0.1:8787/"),
            Some("127.0.0.1:8787".to_string())
        );
        assert!(is_local_sync_url("http://127.0.0.1:8787"));
        assert!(is_local_sync_url("http://localhost:8787"));
        assert!(!is_local_sync_url(
            "https://open-fmcg.arpeggio-gns.workers.dev"
        ));
    }

    #[test]
    fn bundled_seed_dashboard_is_real_and_complete() {
        let payload: Value = serde_json::from_str(SEED_DASHBOARD).expect("seed dashboard JSON");
        assert_eq!(payload["snapshot_version"], 1);
        let series = payload["series"].as_array().expect("seed series");
        assert!(series.len() >= 60);
        let lens: std::collections::HashSet<&str> = series
            .iter()
            .filter_map(|item| item["lens"].as_str())
            .collect();
        assert!(lens.contains("A") && lens.contains("B") && lens.contains("C"));
        for item in series {
            let source = item["source"].as_str().unwrap_or_default();
            assert!(!source.contains("(sample)"));
            assert!(!source.contains("(seed demo)"));
        }
        assert!(series
            .iter()
            .any(|item| item["id"] == "a:makro:inflasi-ihk"));
        let observations = payload["observations"]
            .as_array()
            .expect("seed observations");
        let forecasts = payload["forecasts"].as_array().expect("seed forecasts");
        assert!(observations.len() > 40_000);
        assert!(forecasts.len() > 500);
    }

    #[test]
    fn start_payload_matches_worker_contract() {
        let conn = sample_connection();
        let bundle = query_bundle(&conn).expect("query bundle");
        let payload = build_start_payload(&bundle, "desktop-test", "2026-12-19T17:00:00Z", &[]);
        assert_eq!(payload["snapshot_version"], 1);
        assert_eq!(payload["desktop_id"], "desktop-test");
        assert_eq!(payload["generated_at"], "2026-12-19T17:00:00Z");
        assert!(payload.get("events").is_none());
        assert!(payload.get("observations").is_none());
        assert!(payload.get("forecasts").is_none());
        assert_eq!(payload["counts"]["observations"], 2);
        assert_eq!(payload["counts"]["forecasts"], 1);
        assert_eq!(payload["series"][0]["updated_at"], "2026-12-19T00:00:00Z");
        assert_eq!(payload["series"][0]["lens"], "A");
        let series_json = serde_json::to_string(&payload).expect("serialize start payload");
        assert!(series_json.len() < 4096);
    }

    #[test]
    fn chunk_payload_serializes_observations_and_forecasts() {
        let conn = sample_connection();
        let bundle = query_bundle(&conn).expect("query bundle");
        let obs_payload = build_chunk_payload("up_test", &bundle.observations[1..], &[]);
        assert_eq!(obs_payload["upload_id"], "up_test");
        assert_eq!(
            obs_payload["observations"].as_array().map(Vec::len),
            Some(1)
        );
        assert_eq!(
            obs_payload["observations"][0]["series_id"],
            "a:pangan:beras"
        );
        assert_eq!(obs_payload["observations"][0]["ts"], "2026-12-19");
        assert!(obs_payload["forecasts"]
            .as_array()
            .is_some_and(Vec::is_empty));

        let fc_payload = build_chunk_payload("up_test", &[], &bundle.forecasts);
        assert_eq!(fc_payload["forecasts"][0]["horizon"], 1);
        assert_eq!(fc_payload["forecasts"][0]["q10"], 15800.0);
        assert_eq!(fc_payload["forecasts"][0]["q90"], 16100.0);
        assert_eq!(
            fc_payload["forecasts"][0]["generated_at"],
            "2026-12-19T16:00:00Z"
        );
    }

    #[test]
    fn compact_bundle_keeps_latest_365_daily_rows_and_full_lower_frequencies() {
        let daily_series = SeriesRow {
            id: "a:daily".to_string(),
            lens: "A".to_string(),
            frequency: "daily".to_string(),
            title: "Daily".to_string(),
            unit: "IDR".to_string(),
            source: "test".to_string(),
            category: "test".to_string(),
            updated_at: "2026-12-19T00:00:00Z".to_string(),
            calendar: "trading".to_string(),
        };
        let monthly_series = SeriesRow {
            id: "a:monthly".to_string(),
            frequency: "monthly".to_string(),
            ..daily_series.clone_for_test()
        };
        let mut observations: Vec<ObservationRow> = (0..400)
            .map(|index| ObservationRow {
                series_id: "a:daily".to_string(),
                ts: format!("2026-{:03}", index),
                value: index as f64,
            })
            .collect();
        observations.extend((0..10).map(|index| ObservationRow {
            series_id: "a:monthly".to_string(),
            ts: format!("2026-{:03}", index),
            value: index as f64,
        }));
        let forecast = ForecastRow {
            series_id: "a:daily".to_string(),
            ts: "2026-401".to_string(),
            horizon: 1,
            q10: 1.0,
            q20: 2.0,
            q30: 3.0,
            q40: 4.0,
            q50: 5.0,
            q60: 6.0,
            q70: 7.0,
            q80: 8.0,
            q90: 9.0,
            model: "test".to_string(),
            generated_at: "2026-12-19T00:00:00Z".to_string(),
        };
        let bundle = DataBundle {
            series: vec![daily_series, monthly_series],
            observations,
            forecasts: vec![forecast],
        };
        let compact = compact_bundle_for_cloud(bundle);
        let daily: Vec<&ObservationRow> = compact
            .observations
            .iter()
            .filter(|item| item.series_id == "a:daily")
            .collect();
        let monthly: Vec<&ObservationRow> = compact
            .observations
            .iter()
            .filter(|item| item.series_id == "a:monthly")
            .collect();
        assert_eq!(daily.len(), 365);
        assert_eq!(daily.first().map(|item| item.ts.as_str()), Some("2026-035"));
        assert_eq!(daily.last().map(|item| item.ts.as_str()), Some("2026-399"));
        assert_eq!(monthly.len(), 10);
        assert_eq!(compact.series.len(), 2);
        assert_eq!(compact.forecasts.len(), 1);
    }

    #[test]
    fn compact_bundle_keeps_short_daily_series_untouched() {
        let bundle = DataBundle {
            series: vec![SeriesRow {
                id: "c:sku:new".to_string(),
                lens: "C".to_string(),
                frequency: "daily".to_string(),
                title: "New".to_string(),
                unit: "IDR/pcs".to_string(),
                source: "test".to_string(),
                category: "SKU".to_string(),
                updated_at: "2026-12-19T00:00:00Z".to_string(),
                calendar: "calendar".to_string(),
            }],
            observations: (0..30)
                .map(|index| ObservationRow {
                    series_id: "c:sku:new".to_string(),
                    ts: format!("2026-{:03}", index),
                    value: index as f64,
                })
                .collect(),
            forecasts: Vec::new(),
        };
        let compact = compact_bundle_for_cloud(bundle);
        assert_eq!(compact.observations.len(), 30);
    }

    #[test]
    fn runtime_config_never_serializes_secret_fields() {
        let config = RuntimeConfig {
            cloudflare_api_token: Some("cf-secret-token".to_string()),
            sync_token: Some("sync-secret".to_string()),
            owner_password: Some("owner-secret".to_string()),
            bps_api_key: Some("bps-test-key".to_string()),
            desktop_id: Some("desktop-test".to_string()),
            ..RuntimeConfig::default()
        };
        let text = serde_json::to_string(&config).expect("serialize config");
        for forbidden in [
            "cloudflare_api_token",
            "cf-secret-token",
            "sync_token",
            "sync-secret",
            "owner_password",
            "owner-secret",
            "bps_api_key",
            "bps-test-key",
        ] {
            assert!(!text.contains(forbidden), "unexpected {forbidden}");
        }
        assert!(text.contains("desktop-test"));
    }

    #[test]
    fn legacy_config_secrets_migrate_to_secret_store() {
        secrets::force_file_backend_for_tests();
        let dir =
            std::env::temp_dir().join(format!("open-fmcg-config-migration-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        let config_path = dir.join("config.json");
        let legacy = json!({
            "sync_url": "https://example.test",
            "sync_token": "legacy-sync-token",
            "owner_password": "legacy-owner-password",
            "bps_api_key": "legacy-bps-key",
            "desktop_id": "desktop-test",
            "last_app_version": "0.1.1"
        });
        fs::write(
            &config_path,
            serde_json::to_string_pretty(&legacy).expect("serialize legacy"),
        )
        .expect("write legacy config");
        std::env::set_var("OPEN_FMCG_CONFIG_PATH", &config_path);
        let loaded = load_config();
        std::env::remove_var("OPEN_FMCG_CONFIG_PATH");

        assert_eq!(loaded.sync_token.as_deref(), Some("legacy-sync-token"));
        assert_eq!(
            loaded.owner_password.as_deref(),
            Some("legacy-owner-password")
        );
        assert_eq!(loaded.bps_api_key.as_deref(), Some("legacy-bps-key"));
        assert_eq!(loaded.desktop_id.as_deref(), Some("desktop-test"));

        let rewritten = fs::read_to_string(&config_path).expect("read rewritten config");
        for forbidden in [
            "legacy-sync-token",
            "legacy-owner-password",
            "legacy-bps-key",
            "sync_token",
            "owner_password",
            "bps_api_key",
        ] {
            assert!(!rewritten.contains(forbidden), "unexpected {forbidden}");
        }
        assert!(rewritten.contains("https://example.test"));
        let secrets = fs::read_to_string(dir.join("secrets.json")).expect("secrets file");
        assert!(secrets.contains("legacy-sync-token"));
        assert!(secrets.contains("legacy-owner-password"));
        assert!(secrets.contains("legacy-bps-key"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn incomplete_download_bytes_sums_partial_files() {
        let dir =
            std::env::temp_dir().join(format!("open-fmcg-model-progress-{}", std::process::id()));
        let nested = dir.join("nested");
        fs::create_dir_all(&nested).expect("create temp dir");
        fs::write(dir.join("a.incomplete"), b"12345").expect("write partial");
        fs::write(nested.join("b.part"), b"123").expect("write part");
        fs::write(nested.join("ignore.txt"), b"ignored").expect("write other");
        assert_eq!(incomplete_download_bytes(&dir), 8);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dashboard_csv_writer_streams_observations_and_forecasts() {
        let conn = sample_connection();
        let mut observations = Vec::new();
        let rows = write_dashboard_csv(&conn, "observations", ',', &mut observations)
            .expect("stream observations");
        assert_eq!(rows, 2);
        let text = String::from_utf8(observations).expect("utf8 csv");
        assert!(text.starts_with('\u{FEFF}'));
        assert!(text.contains("series_id,lens,category,frequency,title,unit,source,ts,value\r\n"));
        assert!(text.contains("a:pangan:beras,A,harga pangan,daily,Beras medium,IDR/kg,PIHPS BI (sample),2026-12-18,15900\r\n"));
        let mut forecasts = Vec::new();
        let rows =
            write_dashboard_csv(&conn, "forecasts", ';', &mut forecasts).expect("stream forecasts");
        assert_eq!(rows, 1);
        let text = String::from_utf8(forecasts).expect("utf8 csv");
        assert!(
            text.contains("series_id;lens;category;frequency;title;unit;source;ts;horizon;q10;")
        );
        assert!(text.contains("2026-12-20;1;15800;"));
        assert_eq!(csv_escape("=SUM(A1)", ','), "'=SUM(A1)");
        assert_eq!(csv_escape("a,b", ','), "\"a,b\"");
    }

    #[test]
    fn export_filename_validation_rejects_traversal_and_unknown_extensions() {
        assert!(sanitize_export_filename("../secret.csv").is_err());
        assert!(sanitize_export_filename("sub/dir.csv").is_err());
        assert!(sanitize_export_filename("notes.txt").is_err());
        assert!(sanitize_export_filename(".hidden.csv").is_err());
        assert!(sanitize_export_filename("").is_err());
        assert_eq!(
            sanitize_export_filename("open-fmcg-summary-all-2026-12-20.csv").unwrap(),
            "open-fmcg-summary-all-2026-12-20.csv"
        );
        assert_eq!(
            sanitize_export_filename("bundle.json").unwrap(),
            "bundle.json"
        );
    }

    #[test]
    fn unique_export_path_uses_first_free_counter() {
        let dir =
            std::env::temp_dir().join(format!("open-fmcg-export-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp export dir");
        fs::write(dir.join("summary.csv"), "existing").expect("write existing");
        let next = unique_export_path(&dir, "summary.csv");
        assert_eq!(
            next.file_name().and_then(|name| name.to_str()),
            Some("summary-1.csv")
        );
        fs::write(&next, "second").expect("write second");
        let third = unique_export_path(&dir, "summary.csv");
        assert_eq!(
            third.file_name().and_then(|name| name.to_str()),
            Some("summary-2.csv")
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn busy_guard_rejects_concurrent_runs_and_releases_on_drop() {
        static FLAG: AtomicBool = AtomicBool::new(false);
        let guard = BusyGuard::acquire(&FLAG, "job").expect("first acquire");
        let error = BusyGuard::acquire(&FLAG, "job")
            .err()
            .expect("second must fail");
        assert!(error.contains("\"code\":\"busy\""));
        drop(guard);
        let again = BusyGuard::acquire(&FLAG, "job").expect("reacquire after drop");
        drop(again);
    }

    #[test]
    fn run_with_timeout_reports_success_and_timeout() {
        let mut ok = Command::new("sh");
        ok.arg("-c").arg("printf ok");
        let output = run_with_timeout(ok, Duration::from_secs(5)).expect("command runs");
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stdout), "ok");

        let mut slow = Command::new("sh");
        slow.arg("-c").arg("sleep 5");
        let error = run_with_timeout(slow, Duration::from_millis(120))
            .expect_err("slow command must time out");
        assert!(error.contains("\"code\":\"sidecar.timeout\""));
    }

    #[cfg(unix)]
    #[test]
    fn run_with_timeout_kills_descendant_processes() {
        let pid_file = std::env::temp_dir().join(format!(
            "open-fmcg-timeout-descendant-{}.pid",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&pid_file);
        let script = format!("sleep 30 & echo $! > {}; wait", pid_file.display());
        let mut slow = Command::new("sh");
        slow.arg("-c").arg(script);
        let error = run_with_timeout(slow, Duration::from_millis(300))
            .expect_err("slow command with descendant must time out");
        assert!(error.contains("\"code\":\"sidecar.timeout\""));
        let pid: i32 = std::fs::read_to_string(&pid_file)
            .expect("pid file from shell")
            .trim()
            .parse()
            .expect("numeric pid");
        let _ = std::fs::remove_file(&pid_file);
        let mut alive = true;
        for _ in 0..30 {
            if !std::path::Path::new(&format!("/proc/{pid}")).exists() {
                alive = false;
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(!alive, "descendant process {pid} should have been killed");
        assert!(ACTIVE_CHILDREN
            .lock()
            .expect("active children lock")
            .is_empty());
    }

    #[test]
    fn data_migration_runs_when_version_changes_for_existing_database() {
        assert!(needs_data_migration(true, None, "0.2.0"));
        assert!(needs_data_migration(true, Some("0.1.0"), "0.2.0"));
        assert!(!needs_data_migration(true, Some("0.2.0"), "0.2.0"));
        assert!(!needs_data_migration(false, None, "0.2.0"));
    }

    #[test]
    fn linux_wayland_prefers_x11_when_available() {
        assert!(should_use_linux_x11_backend(
            Some("wayland-1"),
            Some(":0"),
            None
        ));
        assert!(!should_use_linux_x11_backend(Some("wayland-1"), None, None));
        assert!(!should_use_linux_x11_backend(None, Some(":0"), None));
        assert!(should_use_linux_x11_backend(
            Some("wayland-1"),
            Some(":0"),
            Some("wayland")
        ));
        assert!(should_use_linux_x11_backend(
            Some("wayland-1"),
            Some(":0"),
            Some("wayland,x11,*")
        ));
        assert!(!should_use_linux_x11_backend(
            Some("wayland-1"),
            Some(":0"),
            Some("x11")
        ));
    }
}
