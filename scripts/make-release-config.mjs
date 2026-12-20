import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let version = "";
let out = join(root, "desktop", "src-tauri", ".release-config.json");
for (let i = 0; i < args.length; i += 1) {
	if (args[i] === "--version") version = args[++i] ?? "";
	else if (args[i] === "--out") out = args[++i] ?? "";
	else throw new Error(`Unknown argument: ${args[i]}`);
}
if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
	throw new Error(`Invalid semver version: ${version}`);
}
const base = JSON.parse(
	readFileSync(join(root, "desktop", "src-tauri", "tauri.conf.json"), "utf8"),
);
const release = JSON.parse(
	readFileSync(
		join(root, "desktop", "src-tauri", "tauri.release.conf.json"),
		"utf8",
	),
);
const merged = {
	...base,
	...release,
	version,
	bundle: { ...base.bundle, ...release.bundle },
};
const windowsThumbprint = process.env.WINDOWS_CERTIFICATE_THUMBPRINT?.trim();
if (windowsThumbprint) {
	merged.bundle = {
		...merged.bundle,
		windows: {
			...(merged.bundle.windows ?? {}),
			certificateThumbprint: windowsThumbprint,
			digestAlgorithm: process.env.WINDOWS_CERTIFICATE_DIGEST?.trim() || "sha256",
			timestampUrl:
				process.env.WINDOWS_TIMESTAMP_URL?.trim() ||
				"http://timestamp.digicert.com",
		},
	};
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(merged, null, "\t")}\n`);
console.log(`release config -> ${out} (version ${version})`);
