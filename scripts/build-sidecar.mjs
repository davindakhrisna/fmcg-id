import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sidecarDir = join(root, "sidecar");

function parseArgs(argv) {
	let target = "";
	let out = "";
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--target") target = argv[++i] ?? "";
		else if (arg === "--out") out = argv[++i] ?? "";
		else throw new Error(`Unknown argument: ${arg}`);
	}
	return { target, out };
}

function hostTriple() {
	const result = spawnSync("rustc", ["-vV"], { encoding: "utf8" });
	if (result.status !== 0)
		throw new Error("rustc is required to detect the host target triple");
	const match = /^host:\s*(.+)$/m.exec(result.stdout);
	if (!match)
		throw new Error("Could not read host target triple from rustc -vV");
	return match[1].trim();
}

function run(command, args, options = {}) {
	const result = spawnSync(command, args, { stdio: "inherit", ...options });
	if (result.status !== 0) process.exit(result.status ?? 1);
}

const { target: requestedTarget, out: requestedOut } = parseArgs(
	process.argv.slice(2),
);
const triple = requestedTarget || hostTriple();
const tempDir = join(root, ".tmp", "sidecar-build", triple);
const distDir = join(tempDir, "dist");
const workDir = join(tempDir, "build");
const specDir = join(tempDir, "spec");
mkdirSync(distDir, { recursive: true });
mkdirSync(workDir, { recursive: true });
mkdirSync(specDir, { recursive: true });

const collectAll = [
	"certifi",
	"duckdb",
	"huggingface_hub",
	"numpy",
	"onnxruntime",
	"polars",
];
const pyinstallerArgs = [
	"run",
	"--project",
	join(root, "sidecar"),
	"pyinstaller",
	"--noconfirm",
	"--clean",
	"--onefile",
	"--name",
	"open-fmcg-sidecar",
	"--distpath",
	distDir,
	"--workpath",
	workDir,
	"--specpath",
	specDir,
	...collectAll.flatMap((name) => ["--collect-all", name]),
	join(sidecarDir, "open_fmcg_sidecar_entry.py"),
];
run("uv", pyinstallerArgs, { cwd: sidecarDir });

const extension = triple.includes("windows") ? ".exe" : "";
const built = join(distDir, `open-fmcg-sidecar${extension}`);
if (!existsSync(built)) throw new Error(`PyInstaller output missing: ${built}`);
const destination =
	requestedOut ||
	join(
		root,
		"desktop",
		"src-tauri",
		"binaries",
		`open-fmcg-sidecar-${triple}${extension}`,
	);
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(built, destination);
console.log(`sidecar binary -> ${destination}`);
