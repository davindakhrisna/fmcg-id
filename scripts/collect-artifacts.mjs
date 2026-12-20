import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	statSync,
} from "node:fs";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
let source = "";
let fallback = "";
let out = "";
let prefix = "";
for (let i = 0; i < args.length; i += 1) {
	const arg = args[i];
	if (arg === "--source") source = args[++i] ?? "";
	else if (arg === "--fallback") fallback = args[++i] ?? "";
	else if (arg === "--out") out = args[++i] ?? "";
	else if (arg === "--prefix") prefix = args[++i] ?? "";
	else throw new Error(`Unknown argument: ${arg}`);
}
if (!out || !prefix) throw new Error("--out and --prefix are required");
const root = resolve(source);
const fallbackRoot = fallback ? resolve(fallback) : "";
const input = existsSync(root)
	? root
	: existsSync(fallbackRoot)
		? fallbackRoot
		: "";
if (!input) throw new Error(`Bundle directory not found: ${source}`);

function walk(directory) {
	const files = [];
	for (const entry of readdirSync(directory)) {
		const path = join(directory, entry);
		const stat = statSync(path);
		if (stat.isDirectory()) files.push(...walk(path));
		else files.push(path);
	}
	return files;
}

const extensions = [
	".deb",
	".rpm",
	".appimage",
	".exe",
	".msi",
	".dmg",
	".pkg",
];
mkdirSync(out, { recursive: true });
let count = 0;
for (const file of walk(input)) {
	const lower = file.toLowerCase();
	if (!extensions.some((extension) => lower.endsWith(extension))) continue;
	const name = file.split(/[\\/]/).pop() ?? `artifact-${count}`;
	const destination = join(out, `${prefix}-${name}`);
	copyFileSync(file, destination);
	count += 1;
	console.log(destination);
}
if (count === 0) throw new Error(`No installer files found in ${input}`);
