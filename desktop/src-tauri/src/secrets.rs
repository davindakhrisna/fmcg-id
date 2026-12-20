use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde_json::{json, Map, Value};

use crate::errors;

const SERVICE: &str = "id.openfmcg.desktop";
pub(crate) const SYNC_TOKEN: &str = "sync_token";
pub(crate) const OWNER_PASSWORD: &str = "owner_password";
pub(crate) const BPS_API_KEY: &str = "bps_api_key";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Backend {
    Keyring,
    File,
    Unavailable,
}

static BACKEND: OnceLock<Backend> = OnceLock::new();

#[cfg(test)]
static FORCE_FILE_BACKEND: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[cfg(test)]
pub(crate) fn force_file_backend_for_tests() {
    FORCE_FILE_BACKEND.store(true, std::sync::atomic::Ordering::SeqCst);
}

fn backend() -> Backend {
    *BACKEND.get_or_init(|| {
        #[cfg(test)]
        if FORCE_FILE_BACKEND.load(std::sync::atomic::Ordering::SeqCst) {
            return Backend::File;
        }
        if keyring::Entry::store_status().is_ok() {
            return Backend::Keyring;
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            return Backend::File;
        }
        #[allow(unreachable_code)]
        Backend::Unavailable
    })
}

fn vault_error(error: impl fmt::Display) -> String {
    errors::error_with("secrets.vaultFailed", json!({ "error": error.to_string() }))
}

fn secrets_file_path() -> PathBuf {
    crate::config_path().with_file_name("secrets.json")
}

fn read_secrets_map(path: &Path) -> Map<String, Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default()
}

fn write_secrets_map(path: &Path, map: &Map<String, Value>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("failed to create secrets directory: {error}"))?;
    }
    let text = serde_json::to_string_pretty(&Value::Object(map.clone()))
        .map_err(|error| format!("failed to serialize secrets: {error}"))?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, text).map_err(|error| format!("failed to write secrets: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let permissions = fs::Permissions::from_mode(0o600);
        let _ = fs::set_permissions(&temp, permissions);
    }
    fs::rename(&temp, path).map_err(|error| format!("failed to save secrets: {error}"))
}

fn file_get(name: &str) -> Option<String> {
    let map = read_secrets_map(&secrets_file_path());
    map.get(name)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn file_set(name: &str, value: &str) -> Result<(), String> {
    let path = secrets_file_path();
    let mut map = read_secrets_map(&path);
    map.insert(name.to_string(), Value::String(value.to_string()));
    write_secrets_map(&path, &map)
}

fn file_delete(name: &str) -> Result<(), String> {
    let path = secrets_file_path();
    if !path.exists() {
        return Ok(());
    }
    let mut map = read_secrets_map(&path);
    if map.remove(name).is_none() {
        return Ok(());
    }
    write_secrets_map(&path, &map)
}

pub(crate) fn get_secret(name: &str) -> Option<String> {
    match backend() {
        Backend::Keyring => keyring::Entry::new(SERVICE, name)
            .ok()
            .and_then(|entry| entry.get_password().ok())
            .filter(|value| !value.is_empty()),
        Backend::File => file_get(name),
        Backend::Unavailable => None,
    }
}

pub(crate) fn set_secret(name: &str, value: &str) -> Result<(), String> {
    if value.is_empty() {
        return delete_secret(name);
    }
    match backend() {
        Backend::Keyring => {
            let entry = keyring::Entry::new(SERVICE, name).map_err(vault_error)?;
            entry.set_password(value).map_err(vault_error)
        }
        Backend::File => file_set(name, value).map_err(vault_error),
        Backend::Unavailable => Err(errors::error("secrets.unavailable")),
    }
}

pub(crate) fn delete_secret(name: &str) -> Result<(), String> {
    match backend() {
        Backend::Keyring => {
            let entry = keyring::Entry::new(SERVICE, name).map_err(vault_error)?;
            match entry.delete_credential() {
                Ok(()) => Ok(()),
                Err(keyring::Error::NoEntry) => Ok(()),
                Err(error) => Err(vault_error(error)),
            }
        }
        Backend::File => file_delete(name).map_err(vault_error),
        Backend::Unavailable => Err(errors::error("secrets.unavailable")),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn file_secret_store_round_trips_and_sets_private_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let dir =
            std::env::temp_dir().join(format!("open-fmcg-secrets-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("secrets.json");
        let mut map = read_secrets_map(&path);
        map.insert(
            SYNC_TOKEN.to_string(),
            Value::String("secret-1".to_string()),
        );
        write_secrets_map(&path, &map).expect("write secrets");
        let mode = fs::metadata(&path).expect("metadata").permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let loaded = read_secrets_map(&path);
        assert_eq!(
            loaded.get(SYNC_TOKEN).and_then(Value::as_str),
            Some("secret-1")
        );
        map.remove(SYNC_TOKEN);
        write_secrets_map(&path, &map).expect("rewrite secrets");
        assert!(read_secrets_map(&path).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
