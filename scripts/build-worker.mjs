import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workerDir = join(root, "worker");
const wranglerEntry = join(
	workerDir,
	"node_modules",
	"wrangler",
	"bin",
	"wrangler.js",
);

const result = spawnSync(
	process.execPath,
	[wranglerEntry, "deploy", "--dry-run", "--outdir", ".wrangler/dry-run"],
	{
		cwd: workerDir,
		env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
		stdio: "inherit",
	},
);
if (result.status !== 0) {
	process.exit(result.status ?? 1);
}

const source = join(workerDir, ".wrangler", "dry-run", "index.js");
const destination = join(
	root,
	"desktop",
	"src-tauri",
	"resources",
	"open-fmcg-worker.js",
);
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(source, destination);
const bytes = statSync(destination).size;
console.log(`worker bundle -> ${destination} (${bytes} bytes)`);
