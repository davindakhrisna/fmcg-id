import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv[2] ?? "tauri";

if (mode === "-h" || mode === "--help") {
	console.log("Usage: node scripts/dev.mjs [tauri|web]");
	process.exit(0);
}
if (mode !== "tauri" && mode !== "web") {
	console.error("Usage: node scripts/dev.mjs [tauri|web]");
	process.exit(2);
}

const isWindows = process.platform === "win32";

function run(command, args, options = {}) {
	const result = spawnSync(command, args, {
		stdio: "inherit",
		cwd: root,
		...options,
	});
	if (result.error) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}

function hasTool(command) {
	const result = spawnSync(command, ["--version"], {
		stdio: "ignore",
		shell: isWindows,
	});
	return !result.error && result.status === 0;
}

for (const tool of ["uv", "node", "npx"]) {
	if (!hasTool(tool)) {
		console.error(
			`Tool '${tool}' tidak ada di PATH. Pasang ${tool} lalu jalankan ulang.`,
		);
		process.exit(1);
	}
}

function readDevVars(path) {
	const values = {};
	for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
		const index = line.indexOf("=");
		if (index <= 0) continue;
		values[line.slice(0, index)] = line.slice(index + 1);
	}
	return values;
}

mkdirSync(join(root, ".cache"), { recursive: true });
const syncUrl = (
	process.env.OPEN_FMCG_SYNC_URL ?? "http://127.0.0.1:8787"
).replace(/\/+$/, "");
const workerVars = join(root, "worker", ".dev.vars");
let createdVars = false;
if (!existsSync(workerVars)) {
	const content = [
		`SYNC_TOKEN=${randomBytes(24).toString("hex")}`,
		`OWNER_PASSWORD=${randomBytes(15).toString("base64url")}`,
		"ALLOWED_ORIGINS=http://localhost:1420,http://127.0.0.1:1420",
		"",
	].join("\n");
	writeFileSync(workerVars, content, { mode: 0o600 });
	createdVars = true;
}
const vars = readDevVars(workerVars);
const syncToken = process.env.OPEN_FMCG_SYNC_TOKEN || vars.SYNC_TOKEN;
const ownerPassword = vars.OWNER_PASSWORD;
if (!syncToken || !ownerPassword) {
	console.error("worker/.dev.vars harus berisi SYNC_TOKEN dan OWNER_PASSWORD.");
	process.exit(1);
}

const localMatch = /^http:\/\/(?:localhost|127\.0\.0\.1):(\d+)$/.exec(syncUrl);
const localWorker = Boolean(localMatch);
const localPort = localMatch ? localMatch[1] : "8787";

for (const dir of ["worker", "desktop"]) {
	if (!existsSync(join(root, dir, "node_modules"))) {
		console.log(`Menginstal dependensi ${dir}...`);
		run("npm", ["install", "--no-audit", "--no-fund"], {
			cwd: join(root, dir),
			shell: isWindows,
		});
	}
}

const dbPath = join(root, "desktop", "data", "open-fmcg.duckdb");
console.log("Menyiapkan schema DuckDB tanpa data sampel...");
run(
	"uv",
	[
		"run",
		"--project",
		"sidecar",
		"open-fmcg-init",
		"--db",
		dbPath,
		"--purge-sample",
	],
	{ shell: isWindows },
);

const modelPath = join(
	root,
	".cache",
	"models",
	"timesfm3-mixed_int8_16of20-c128-h64.onnx",
);
if (!existsSync(modelPath) && process.env.OPEN_FMCG_SKIP_MODEL !== "1") {
	console.log(
		"Mengunduh model TimesFM 3.0 ONNX (mixed INT8, sekitar 509 MB)...",
	);
	run("uv", ["run", "--project", "sidecar", "open-fmcg-fetch-model"], {
		shell: isWindows,
	});
}

if (existsSync(modelPath) && process.env.OPEN_FMCG_SKIP_FORECAST !== "1") {
	console.log("Menjalankan forecast TimesFM lokal...");
	const forecast = spawnSync(
		"uv",
		["run", "--project", "sidecar", "open-fmcg-forecast"],
		{ cwd: root, encoding: "utf8", shell: isWindows },
	);
	if (forecast.status !== 0) {
		console.warn(
			`  peringatan: forecast dilewati (${(forecast.stderr ?? "").trim()})`,
		);
	}
}

let workerProcess = null;
function stopWorker() {
	if (!workerProcess) return;
	workerProcess.kill();
	workerProcess = null;
}
for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => {
		stopWorker();
		process.exit(0);
	});
}

async function workerReady() {
	try {
		const response = await fetch(`${syncUrl}/`, {
			signal: AbortSignal.timeout(1500),
		});
		return response.ok;
	} catch {
		return false;
	}
}

if (localWorker) {
	console.log("Menerapkan migrasi D1 lokal...");
	run(
		"npx",
		["wrangler", "d1", "migrations", "apply", "open-fmcg", "--local"],
		{ cwd: join(root, "worker"), shell: isWindows },
	);
	if (!(await workerReady())) {
		console.log(`Menjalankan Cloudflare Worker lokal di ${syncUrl}...`);
		const log = join(root, ".cache", "worker.log");
		const out = await import("node:fs").then((fs) => fs.openSync(log, "w"));
		workerProcess = spawn(
			"npx",
			["wrangler", "dev", "--ip", "127.0.0.1", "--port", localPort, "--local"],
			{
				cwd: join(root, "worker"),
				stdio: ["ignore", out, out],
				shell: isWindows,
			},
		);
		let ready = false;
		for (let attempt = 0; attempt < 80; attempt += 1) {
			if (await workerReady()) {
				ready = true;
				break;
			}
			await new Promise((resolve) => setTimeout(resolve, 250));
		}
		if (!ready) {
			console.error("Worker gagal start; cek .cache/worker.log");
			stopWorker();
			process.exit(1);
		}
	}
} else if (!(await workerReady())) {
	console.error(
		`Worker remote di ${syncUrl} tidak merespons. Cek koneksi dan URL deploy.`,
	);
	process.exit(1);
}

if (
	process.env.OPEN_FMCG_SKIP_PUSH !== "1" &&
	(localWorker || process.env.OPEN_FMCG_AUTO_PUSH === "1")
) {
	console.log("Mengirim snapshot ringkas ke Worker...");
	const snapshot = join(root, ".cache", "cloud-snapshot.json");
	const snapshotResult = spawnSync(
		"uv",
		["run", "--project", "sidecar", "open-fmcg-snapshot", "--out", snapshot],
		{ cwd: root, encoding: "utf8", shell: isWindows },
	);
	if (snapshotResult.status === 0) {
		const push = spawnSync(
			"node",
			[
				join(root, "scripts", "push-snapshot.mjs"),
				syncUrl,
				syncToken,
				snapshot,
			],
			{ cwd: root, encoding: "utf8", shell: isWindows },
		);
		if (push.status !== 0) {
			console.warn(
				"  peringatan: push awal gagal; aplikasi tetap jalan. Gunakan Push snapshot di aplikasi.",
			);
		}
	}
}

console.log("");
console.log("Open FMCG siap:");
console.log(`  Worker MCP : ${syncUrl}/mcp`);
console.log(`  OAuth login: ${syncUrl}/oauth/authorize`);
if (localWorker) {
	console.log(
		createdVars
			? `  Owner pass : ${ownerPassword} (tersimpan di worker/.dev.vars)`
			: "  Owner pass : lihat worker/.dev.vars",
	);
}

if (mode === "web") {
	console.log("Menyiapkan dashboard.json untuk pratinjau web...");
	run(
		"uv",
		[
			"run",
			"--project",
			"sidecar",
			"open-fmcg-snapshot",
			"--dashboard",
			"--out",
			join(root, "desktop", "public", "dashboard.json"),
		],
		{ shell: isWindows },
	);
	const dev = spawn("npm", ["run", "dev", "--", "--host", "127.0.0.1"], {
		cwd: join(root, "desktop"),
		stdio: "inherit",
		shell: isWindows,
	});
	dev.on("exit", (code) => {
		stopWorker();
		process.exit(code ?? 0);
	});
} else {
	const tauri = spawn("npm", ["run", "tauri", "dev"], {
		cwd: join(root, "desktop"),
		stdio: "inherit",
		shell: isWindows,
		env: {
			...process.env,
			OPEN_FMCG_SYNC_URL: syncUrl,
			OPEN_FMCG_SYNC_TOKEN: syncToken,
			OPEN_FMCG_ROOT: root,
		},
	});
	tauri.on("exit", (code) => {
		stopWorker();
		process.exit(code ?? 0);
	});
}
