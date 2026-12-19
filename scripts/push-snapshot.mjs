import { readFile } from "node:fs/promises";

const [baseUrlArg, token, filePath] = process.argv.slice(2);
if (!baseUrlArg || !token || !filePath) {
	console.error(
		"usage: node scripts/push-snapshot.mjs <worker-url> <sync-token> <snapshot.json>",
	);
	process.exit(2);
}
const baseUrl = baseUrlArg.replace(/\/+$/, "");
const snapshot = JSON.parse(await readFile(filePath, "utf8"));
const headers = {
	Authorization: `Bearer ${token}`,
	"Content-Type": "application/json",
};

async function post(pathname, body) {
	const response = await fetch(`${baseUrl}${pathname}`, {
		method: "POST",
		headers,
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(60_000),
	});
	const text = await response.text();
	if (!response.ok) {
		throw new Error(
			`${pathname} HTTP ${response.status}: ${text.slice(0, 500)}`,
		);
	}
	return text ? JSON.parse(text) : null;
}

let uploadId = null;
try {
	const started = await post("/api/sync/start", {
		snapshot_version: 1,
		generated_at: snapshot.generated_at,
		desktop_id: snapshot.desktop_id,
		series: snapshot.series,
		counts: {
			observations: snapshot.observations.length,
			forecasts: snapshot.forecasts.length,
		},
	});
	uploadId = started.upload_id;
	for (let index = 0; index < snapshot.observations.length; index += 500) {
		await post("/api/sync/chunk", {
			upload_id: uploadId,
			observations: snapshot.observations.slice(index, index + 500),
		});
	}
	for (let index = 0; index < snapshot.forecasts.length; index += 200) {
		await post("/api/sync/chunk", {
			upload_id: uploadId,
			forecasts: snapshot.forecasts.slice(index, index + 200),
		});
	}
	const result = await post("/api/sync/commit", { upload_id: uploadId });
	console.log(JSON.stringify(result));
} catch (error) {
	if (uploadId) {
		try {
			await post("/api/sync/abort", { upload_id: uploadId });
		} catch (abortError) {
			console.error(
				`abort failed: ${abortError instanceof Error ? abortError.message : String(abortError)}`,
			);
		}
	}
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
