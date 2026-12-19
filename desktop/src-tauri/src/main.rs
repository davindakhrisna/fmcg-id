#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Read;
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, ExitStatus, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use chrono::Utc;
use duckdb::Connection;
use serde::Serialize;
use serde_json::{json, Value};

const FORECAST_TIMEOUT: Duration = Duration::from_secs(300);
const PUSH_TIMEOUT: Duration = Duration::from_secs(90);
const SYNC_OBSERVATION_CHUNK: usize = 500;
const SYNC_FORECAST_CHUNK: usize = 200;
const STATUS_TIMEOUT: Duration = Duration::from_secs(5);
static FORECAST_RUNNING: AtomicBool = AtomicBool::new(false);
static PUSH_RUNNING: AtomicBool = AtomicBool::new(false);

struct BusyGuard(&'static AtomicBool);

impl BusyGuard {
    fn acquire(flag: &'static AtomicBool, label: &str) -> Result<BusyGuard, String> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| BusyGuard(flag))
            .map_err(|_| format!("{label} masih berjalan"))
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
    if let Ok(root) = std::env::var("FMCG_ROOT") {
        return PathBuf::from(root);
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|path| path.parent())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn db_path() -> PathBuf {
    std::env::var("FMCG_DB_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| repo_root().join("desktop").join("data").join("fmcg.duckdb"))
}

fn desktop_id() -> String {
    std::env::var("FMCG_DESKTOP_ID").unwrap_or_else(|_| "desktop-lokal".to_string())
}

fn sync_url() -> String {
    std::env::var("FMCG_SYNC_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8787".to_string())
        .trim_end_matches('/')
        .to_string()
}

fn model_path() -> PathBuf {
    if let Ok(path) = std::env::var("FMCG_ONNX_MODEL") {
        return PathBuf::from(path);
    }
    repo_root()
        .join(".cache")
        .join("models")
        .join("timesfm3-mixed_int8_16of20-c128-h64.onnx")
}

fn uv_binary() -> String {
    std::env::var("FMCG_UV").unwrap_or_else(|_| "uv".to_string())
}

fn utc_now_iso() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

fn query_bundle(conn: &Connection) -> Result<DataBundle, String> {
    let mut series_stmt = conn
        .prepare(
            "SELECT id, lens, frequency, title, unit, source, category, updated_at \
             FROM series ORDER BY lens, category, id",
        )
        .map_err(|error| format!("query series failed: {error}"))?;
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
            })
        })
        .map_err(|error| format!("read series failed: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("decode series failed: {error}"))?;

    let mut obs_stmt = conn
        .prepare(
            "SELECT series_id, CAST(ts AS VARCHAR), value \
             FROM observations ORDER BY series_id, ts",
        )
        .map_err(|error| format!("query observations failed: {error}"))?;
    let observations = obs_stmt
        .query_map([], |row| {
            Ok(ObservationRow {
                series_id: row.get(0)?,
                ts: row.get(1)?,
                value: row.get(2)?,
            })
        })
        .map_err(|error| format!("read observations failed: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("decode observations failed: {error}"))?;

    let mut forecast_stmt = conn
        .prepare(
            "SELECT series_id, CAST(ts AS VARCHAR), horizon, \
                    q10, q20, q30, q40, q50, q60, q70, q80, q90, model, generated_at \
             FROM forecasts ORDER BY series_id, ts",
        )
        .map_err(|error| format!("query forecasts failed: {error}"))?;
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
        .map_err(|error| format!("read forecasts failed: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("decode forecasts failed: {error}"))?;

    Ok(DataBundle {
        series,
        observations,
        forecasts,
    })
}

fn query_events(conn: &Connection) -> Result<Vec<EventRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT CAST(ts AS VARCHAR), kind, label FROM calendar_events ORDER BY ts, kind",
        )
        .map_err(|error| format!("query calendar_events failed: {error}"))?;
    let events = stmt
        .query_map([], |row| {
            Ok(EventRow {
                ts: row.get(0)?,
                kind: row.get(1)?,
                label: row.get(2)?,
            })
        })
        .map_err(|error| format!("read calendar_events failed: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("decode calendar_events failed: {error}"))?;
    Ok(events)
}

fn open_db() -> Result<Connection, String> {
    let path = db_path();
    if !path.is_file() {
        return Err(format!(
            "DuckDB belum ada di {}. Jalankan `uv run --project sidecar fmcg-seed` dulu.",
            path.display()
        ));
    }
    let config = duckdb::Config::default()
        .access_mode(duckdb::AccessMode::ReadOnly)
        .map_err(|error| format!("gagal menyiapkan mode baca DuckDB: {error}"))?;
    Connection::open_with_flags(&path, config)
        .map_err(|error| format!("gagal membuka DuckDB: {error}"))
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
) -> Value {
    json!({
        "snapshot_version": 1,
        "generated_at": generated_at,
        "desktop_id": desktop_id,
        "series": bundle.series,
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
        Ok(response) => response
            .into_json::<Value>()
            .map_err(|error| format!("respons sync tidak valid: {error}")),
        Err(ureq::Error::Status(code, response)) => {
            let body = response.into_string().unwrap_or_default();
            Err(format!("sync ditolak (HTTP {code}): {body}"))
        }
        Err(error) => Err(format!("gagal menghubungi Worker di {url}: {error}")),
    }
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

#[cfg(not(unix))]
fn terminate_child(child: &mut Child) {
    let _ = child.kill();
}

enum WaitOutcome {
    Exited(ExitStatus),
    TimedOut,
    Failed(String),
}

fn run_with_timeout(mut command: Command, timeout: Duration) -> Result<Output, String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .spawn()
        .map_err(|error| format!("gagal menjalankan sidecar: {error}"))?;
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
                break WaitOutcome::Failed(format!(
                    "gagal memantau proses sidecar: {error}"
                ));
            }
        }
    };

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
        WaitOutcome::TimedOut => Err(format!(
            "sidecar melewati batas waktu {} detik dan dihentikan",
            timeout.as_secs()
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
fn get_app_info() -> Value {
    json!({
        "db_path": db_path().display().to_string(),
        "sync_url": sync_url(),
        "model_path": model_path().display().to_string(),
        "model_present": model_path().is_file(),
        "desktop_id": desktop_id(),
    })
}

#[tauri::command]
async fn get_cloud_status() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("{}/api/status", sync_url());
        let agent = ureq::builder().timeout(STATUS_TIMEOUT).build();
        match agent.get(&url).call() {
            Ok(response) => response
                .into_json::<Value>()
                .map_err(|error| format!("respons status tidak valid: {error}")),
            Err(ureq::Error::Status(code, _)) => Err(format!("status ditolak (HTTP {code})")),
            Err(error) => Err(format!("gagal menghubungi Worker di {url}: {error}")),
        }
    })
    .await
    .map_err(|error| format!("task status gagal: {error}"))?
}

#[tauri::command]
async fn run_forecast(series_ids: Option<Vec<String>>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&FORECAST_RUNNING, "Forecast")?;
        let root = repo_root();
        let mut command = Command::new(uv_binary());
        command
            .arg("run")
            .arg("--project")
            .arg(root.join("sidecar"))
            .arg("fmcg-forecast")
            .arg("--db")
            .arg(db_path())
            .arg("--model")
            .arg(model_path())
            .current_dir(&root);
        if let Some(ids) = series_ids {
            for id in ids {
                command.arg("--series").arg(id);
            }
        }
        let output = run_with_timeout(command, FORECAST_TIMEOUT)?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("forecast gagal: {}", stderr.trim()));
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str::<Value>(stdout.trim())
            .map_err(|error| format!("output sidecar bukan JSON valid: {error}"))
    })
    .await
    .map_err(|error| format!("task forecast gagal: {error}"))?
}

#[tauri::command]
async fn push_snapshot() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = BusyGuard::acquire(&PUSH_RUNNING, "Push snapshot")?;
        let token = std::env::var("FMCG_SYNC_TOKEN")
            .map_err(|_| "FMCG_SYNC_TOKEN belum diset di environment".to_string())?;
        let base_url = sync_url();
        let bundle = compact_bundle_for_cloud({
            let conn = open_db()?;
            query_bundle(&conn)?
        });
        let agent = ureq::builder().timeout(PUSH_TIMEOUT).build();
        let start_payload = build_start_payload(&bundle, &desktop_id(), &utc_now_iso());
        let started = post_json(
            &agent,
            &format!("{base_url}/api/sync/start"),
            &token,
            &start_payload,
        )?;
        let upload_id = started
            .get("upload_id")
            .and_then(Value::as_str)
            .ok_or_else(|| "respons sync/start tidak berisi upload_id".to_string())?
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
        upload_result
    })
    .await
    .map_err(|error| format!("task push gagal: {error}"))?
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_dashboard,
            get_app_info,
            get_cloud_status,
            run_forecast,
            push_snapshot
        ])
        .run(tauri::generate_context!())
        .expect("error while running FMCG ID desktop");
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
            }
        }
    }

    fn sample_connection() -> Connection {
        let conn = Connection::open_in_memory().expect("open in-memory duckdb");
        conn.execute_batch(
            "CREATE TABLE series (
                id VARCHAR PRIMARY KEY, lens VARCHAR, frequency VARCHAR, title VARCHAR,
                unit VARCHAR, source VARCHAR, category VARCHAR, updated_at VARCHAR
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
                 'PIHPS BI (sample)', 'harga pangan', '2026-12-19T00:00:00Z');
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
    fn start_payload_matches_worker_contract() {
        let conn = sample_connection();
        let bundle = query_bundle(&conn).expect("query bundle");
        let payload = build_start_payload(&bundle, "desktop-test", "2026-12-19T17:00:00Z");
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
        assert_eq!(obs_payload["observations"].as_array().map(Vec::len), Some(1));
        assert_eq!(obs_payload["observations"][0]["series_id"], "a:pangan:beras");
        assert_eq!(obs_payload["observations"][0]["ts"], "2026-12-19");
        assert!(obs_payload["forecasts"].as_array().is_some_and(Vec::is_empty));

        let fc_payload = build_chunk_payload("up_test", &[], &bundle.forecasts);
        assert_eq!(fc_payload["forecasts"][0]["horizon"], 1);
        assert_eq!(fc_payload["forecasts"][0]["q10"], 15800.0);
        assert_eq!(fc_payload["forecasts"][0]["q90"], 16100.0);
        assert_eq!(fc_payload["forecasts"][0]["generated_at"], "2026-12-19T16:00:00Z");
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
    fn busy_guard_rejects_concurrent_runs_and_releases_on_drop() {
        static FLAG: AtomicBool = AtomicBool::new(false);
        let guard = BusyGuard::acquire(&FLAG, "Job").expect("first acquire");
        let error = BusyGuard::acquire(&FLAG, "Job")
            .err()
            .expect("second must fail");
        assert!(error.contains("masih berjalan"));
        drop(guard);
        let again = BusyGuard::acquire(&FLAG, "Job").expect("reacquire after drop");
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
        assert!(error.contains("batas waktu"));
    }

    #[cfg(unix)]
    #[test]
    fn run_with_timeout_kills_descendant_processes() {
        let pid_file = std::env::temp_dir().join(format!(
            "fmcg-timeout-descendant-{}.pid",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&pid_file);
        let script = format!(
            "sleep 30 & echo $! > {}; wait",
            pid_file.display()
        );
        let mut slow = Command::new("sh");
        slow.arg("-c").arg(script);
        let error = run_with_timeout(slow, Duration::from_millis(300))
            .expect_err("slow command with descendant must time out");
        assert!(error.contains("batas waktu"));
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
    }
}
