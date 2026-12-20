use serde_json::{json, Value};

pub(crate) const ERROR_PREFIX: &str = "openfmcg-error-v1:";

pub(crate) fn error(code: &str) -> String {
    encode(code, json!({}))
}

pub(crate) fn error_with(code: &str, params: Value) -> String {
    encode(code, params)
}

fn encode(code: &str, params: Value) -> String {
    let payload = json!({ "code": code, "params": params });
    format!("{ERROR_PREFIX}{payload}")
}

pub(crate) fn sidecar_failure(command: &str, stderr: &str) -> String {
    for line in stderr.lines().rev() {
        let trimmed = line.trim();
        if let Some(raw) = trimmed.strip_prefix(ERROR_PREFIX) {
            if serde_json::from_str::<Value>(raw).is_ok() {
                return trimmed.to_string();
            }
        }
    }
    error_with(
        "sidecar.failed",
        json!({ "command": command, "detail": stderr.trim() }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_structured_error_and_extracts_sidecar_token() {
        let token = error_with("sync.rejected", json!({ "status": 401 }));
        assert!(token.starts_with(ERROR_PREFIX));
        let payload: Value =
            serde_json::from_str(token.strip_prefix(ERROR_PREFIX).unwrap()).unwrap();
        assert_eq!(payload["code"], "sync.rejected");
        assert_eq!(payload["params"]["status"], 401);

        let stderr = format!("Traceback...\n{token}\n");
        assert_eq!(sidecar_failure("ingest", &stderr), token);
        let fallback = sidecar_failure("ingest", "plain failure");
        assert!(fallback.contains("\"code\":\"sidecar.failed\""));
        assert!(fallback.contains("plain failure"));
    }
}
