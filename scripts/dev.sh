#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MODE="${1:-tauri}"
if [[ "$MODE" != "tauri" && "$MODE" != "web" ]]; then
	echo "Usage: bash scripts/dev.sh [tauri|web]" >&2
	exit 2
fi

for tool in uv node npx curl; do
	if ! command -v "$tool" >/dev/null 2>&1; then
		echo "Tool '$tool' belum ada di PATH. Jalankan lewat: nix develop -c bash scripts/dev.sh $MODE" >&2
		exit 1
	fi
done

mkdir -p "$ROOT/.cache"
SYNC_URL="${OPEN_FMCG_SYNC_URL:-http://127.0.0.1:8787}"
SYNC_URL="${SYNC_URL%/}"
WORKER_VARS="$ROOT/worker/.dev.vars"
CREATED_VARS=0
LOCAL_WORKER=0
LOCAL_PORT=""
if [[ "$SYNC_URL" =~ ^http://(localhost|127\.0\.0\.1):([0-9]+)$ ]]; then
	LOCAL_WORKER=1
	LOCAL_PORT="${BASH_REMATCH[2]}"
fi

if [[ ! -f "$WORKER_VARS" ]]; then
	umask 077
	TOKEN="$(node -e 'console.log(require("node:crypto").randomBytes(24).toString("hex"))')"
	PASSWORD="$(node -e 'console.log(require("node:crypto").randomBytes(15).toString("base64url"))')"
	cat >"$WORKER_VARS" <<EOF
SYNC_TOKEN=$TOKEN
OWNER_PASSWORD=$PASSWORD
ALLOWED_ORIGINS=http://localhost:1420,http://127.0.0.1:1420
EOF
	CREATED_VARS=1
fi

read_var() {
	awk -v key="$1" 'index($0, key "=") == 1 { sub(/^[^=]*=/, ""); value = $0 } END { print value }' "$WORKER_VARS"
}
SYNC_TOKEN="${OPEN_FMCG_SYNC_TOKEN:-$(read_var SYNC_TOKEN)}"
OWNER_PASSWORD="$(read_var OWNER_PASSWORD)"
if [[ -z "$SYNC_TOKEN" || -z "$OWNER_PASSWORD" ]]; then
	echo "worker/.dev.vars harus berisi SYNC_TOKEN dan OWNER_PASSWORD." >&2
	exit 1
fi

if [[ ! -d "$ROOT/worker/node_modules" ]]; then
	echo "→ install dependensi worker"
	(cd "$ROOT/worker" && npm install --no-audit --no-fund)
fi
if [[ ! -d "$ROOT/desktop/node_modules" ]]; then
	echo "→ install dependensi desktop"
	(cd "$ROOT/desktop" && npm install --no-audit --no-fund)
fi

DB="$ROOT/desktop/data/open-fmcg.duckdb"
echo "→ menyiapkan schema DuckDB tanpa data sampel"
(cd "$ROOT/sidecar" && uv run open-fmcg-init --db "$DB" --purge-sample)

MODEL="$ROOT/.cache/models/timesfm3-mixed_int8_16of20-c128-h64.onnx"
if [[ ! -f "$MODEL" ]]; then
	echo "→ mengunduh model TimesFM 3.0 ONNX (mixed INT8, ±509 MB)"
	(cd "$ROOT/sidecar" && uv run open-fmcg-fetch-model)
fi

if [[ "${OPEN_FMCG_SKIP_FORECAST:-0}" != "1" ]]; then
	echo "→ menjalankan forecast TimesFM lokal"
	if ! (cd "$ROOT/sidecar" && uv run open-fmcg-forecast >"$ROOT/.cache/forecast.log" 2>&1); then
		echo "  peringatan: forecast gagal (lihat .cache/forecast.log); memakai forecast tersimpan bila ada." >&2
	fi
fi

if [[ "$LOCAL_WORKER" == "1" ]]; then
	echo "→ migrasi D1 lokal"
	(cd "$ROOT/worker" && npx wrangler d1 migrations apply open-fmcg --local >/dev/null)
fi

WORKER_PID=""
cleanup() {
	if [[ -n "$WORKER_PID" ]]; then
		pkill -TERM -P "$WORKER_PID" 2>/dev/null || true
		kill "$WORKER_PID" 2>/dev/null || true
		wait "$WORKER_PID" 2>/dev/null || true
	fi
}
trap cleanup EXIT INT TERM

if curl -sf "$SYNC_URL/" 2>/dev/null | grep -q '"name":"open-fmcg"'; then
	echo "→ Worker open-fmcg sudah aktif di $SYNC_URL"
elif [[ "$LOCAL_WORKER" == "0" ]]; then
	echo "Worker remote di $SYNC_URL tidak merespons sebagai open-fmcg. Cek koneksi, URL, dan status deploy." >&2
	exit 1
elif curl -sf "$SYNC_URL/" >/dev/null 2>&1; then
	echo "Port di $SYNC_URL dipakai layanan lain (bukan open-fmcg). Hentikan dulu atau set OPEN_FMCG_SYNC_URL." >&2
	exit 1
else
	echo "→ menjalankan Cloudflare Worker lokal di $SYNC_URL"
	(cd "$ROOT/worker" && exec npx wrangler dev --ip 127.0.0.1 --port "$LOCAL_PORT" --local >"$ROOT/.cache/worker.log" 2>&1) &
	WORKER_PID=$!
	READY=0
	for _ in $(seq 1 80); do
		if curl -sf "$SYNC_URL/" >/dev/null 2>&1; then
			READY=1
			break
		fi
		sleep 0.25
	done
	if [[ "$READY" != "1" ]]; then
		echo "Worker gagal start; cek .cache/worker.log" >&2
		tail -n 30 "$ROOT/.cache/worker.log" >&2 || true
		exit 1
	fi
fi

if [[ "${OPEN_FMCG_SKIP_PUSH:-0}" != "1" && ("$LOCAL_WORKER" == "1" || "${OPEN_FMCG_AUTO_PUSH:-0}" == "1") ]]; then
	echo "→ push snapshot ringkas ke Worker"
	if (cd "$ROOT/sidecar" && uv run open-fmcg-snapshot --out "$ROOT/.cache/cloud-snapshot.json") >/dev/null; then
		if ! node "$ROOT/scripts/push-snapshot.mjs" "$SYNC_URL" "$SYNC_TOKEN" "$ROOT/.cache/cloud-snapshot.json" >"$ROOT/.cache/push.log" 2>&1; then
			echo "  peringatan: push awal gagal (lihat .cache/push.log); aplikasi tetap jalan." >&2
		fi
	else
		echo "  peringatan: snapshot cloud gagal dibuat; aplikasi tetap jalan." >&2
	fi
elif [[ "${OPEN_FMCG_SKIP_PUSH:-0}" != "1" ]]; then
	echo "→ auto-push dilewati untuk Worker remote (set OPEN_FMCG_AUTO_PUSH=1 atau pakai tombol Push snapshot)"
fi

echo ""
echo "Open FMCG siap:"
echo "  Worker MCP   : $SYNC_URL/mcp"
echo "  OAuth login  : $SYNC_URL/oauth/authorize"
if [[ "$LOCAL_WORKER" == "1" ]]; then
	if [[ "$CREATED_VARS" == "1" ]]; then
		echo "  Owner pass   : $OWNER_PASSWORD (tersimpan di worker/.dev.vars)"
	else
		echo "  Owner pass   : lihat worker/.dev.vars"
	fi
else
	echo "  Owner pass   : gunakan secret OWNER_PASSWORD milik Worker remote"
fi
echo ""

if [[ "$MODE" == "web" ]]; then
	echo "→ menyiapkan dashboard.json untuk pratinjau web"
	(cd "$ROOT/sidecar" && uv run open-fmcg-snapshot --dashboard --out "$ROOT/desktop/public/dashboard.json") >/dev/null
	cd "$ROOT/desktop"
	npm run dev -- --host 127.0.0.1
	exit $?
fi

export OPEN_FMCG_SYNC_URL="$SYNC_URL"
export OPEN_FMCG_SYNC_TOKEN="$SYNC_TOKEN"
export OPEN_FMCG_ROOT="$ROOT"
cd "$ROOT/desktop"
npm run tauri dev
