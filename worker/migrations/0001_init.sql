CREATE TABLE IF NOT EXISTS sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active_generation TEXT NOT NULL,
  desktop_id TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  snapshot_generated_at TEXT NOT NULL,
  series_count INTEGER NOT NULL,
  observation_count INTEGER NOT NULL,
  forecast_count INTEGER NOT NULL,
  forecasted_series_count INTEGER NOT NULL DEFAULT 0,
  model TEXT
);

CREATE TABLE IF NOT EXISTS sync_sessions (
  upload_id TEXT PRIMARY KEY,
  generation TEXT NOT NULL UNIQUE,
  desktop_id TEXT NOT NULL,
  snapshot_generated_at TEXT NOT NULL,
  expected_series INTEGER NOT NULL,
  expected_observations INTEGER NOT NULL,
  expected_forecasts INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('uploading', 'committed', 'aborted'))
);

CREATE INDEX IF NOT EXISTS sync_sessions_expires_idx ON sync_sessions (expires_at);

CREATE TABLE IF NOT EXISTS series (
  generation TEXT NOT NULL,
  id TEXT NOT NULL,
  lens TEXT NOT NULL CHECK (lens IN ('A', 'B', 'C')),
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'monthly', 'quarterly')),
  title TEXT NOT NULL,
  unit TEXT NOT NULL,
  source TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (generation, id)
);

CREATE TABLE IF NOT EXISTS observations (
  generation TEXT NOT NULL,
  series_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  value REAL NOT NULL,
  PRIMARY KEY (generation, series_id, ts),
  FOREIGN KEY (generation, series_id) REFERENCES series (generation, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS forecasts (
  generation TEXT NOT NULL,
  series_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  horizon INTEGER NOT NULL,
  q10 REAL NOT NULL,
  q20 REAL NOT NULL,
  q30 REAL NOT NULL,
  q40 REAL NOT NULL,
  q50 REAL NOT NULL,
  q60 REAL NOT NULL,
  q70 REAL NOT NULL,
  q80 REAL NOT NULL,
  q90 REAL NOT NULL,
  model TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  PRIMARY KEY (generation, series_id, ts),
  FOREIGN KEY (generation, series_id) REFERENCES series (generation, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_secret_hash TEXT,
  client_name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  family_id TEXT NOT NULL,
  session_expires_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS oauth_codes_expires_idx ON oauth_codes (expires_at);

CREATE TABLE IF NOT EXISTS oauth_tokens (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  family_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  session_expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS oauth_tokens_family_idx ON oauth_tokens (family_id);
CREATE INDEX IF NOT EXISTS oauth_tokens_expires_idx ON oauth_tokens (expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL
);


CREATE TABLE IF NOT EXISTS sku_watchlist (
  generation TEXT NOT NULL,
  series_id TEXT NOT NULL,
  title TEXT NOT NULL,
  unit TEXT NOT NULL,
  url TEXT NOT NULL,
  category TEXT NOT NULL,
  PRIMARY KEY (generation, series_id)
);
