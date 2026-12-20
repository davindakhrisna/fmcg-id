import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = 8791;
const base = `http://127.0.0.1:${port}`;
const stateDir = path.join(root, ".wrangler", "e2e-state");
const syncToken = "e2e-sync-token";
const ownerPassword = "e2e-owner-password";
const redirectUri = "https://example.com/callback";
const resource = `${base}/mcp`;
const env = {
	...process.env,
	CI: "1",
	WRANGLER_SEND_METRICS: "false",
};

function base64url(buffer) {
	return buffer
		.toString("base64")
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
}

function pkce() {
	const verifier = base64url(randomBytes(48));
	const challenge = base64url(createHash("sha256").update(verifier).digest());
	return { verifier, challenge };
}

function snapshotFixture() {
	const now = "2026-12-19T16:00:00Z";
	const observations = [];
	for (let day = 1; day <= 10; day += 1) {
		observations.push({
			series_id: "a:pangan:beras",
			ts: `2026-12-${String(day).padStart(2, "0")}`,
			value: 14000 + day * 10,
		});
	}
	observations.push(
		{ series_id: "a:makro:inflasi", ts: "2026-09-01", value: 2.1 },
		{ series_id: "a:makro:inflasi", ts: "2026-10-01", value: 2.3 },
		{ series_id: "a:makro:inflasi", ts: "2026-11-01", value: 2.4 },
	);
	const forecasts = [0, 1].map((step) => ({
		series_id: "a:pangan:beras",
		ts: step === 0 ? "2026-12-11" : "2026-12-12",
		horizon: step + 1,
		q10: 14000 + step * 10,
		q20: 14100 + step * 10,
		q30: 14200 + step * 10,
		q40: 14300 + step * 10,
		q50: 14400 + step * 10,
		q60: 14500 + step * 10,
		q70: 14600 + step * 10,
		q80: 14700 + step * 10,
		q90: 14800 + step * 10,
		model: "timesfm-3.0-onnx:test-model",
		generated_at: now,
	}));
	return {
		snapshot_version: 1,
		generated_at: now,
		desktop_id: "e2e-desktop",
		series: [
			{
				id: "a:pangan:beras",
				lens: "A",
				frequency: "daily",
				title: "Beras medium",
				unit: "IDR/kg",
				source: "E2E fixture",
				category: "harga pangan",
				updated_at: "2026-12-19T00:00:00Z",
			},
			{
				id: "a:makro:inflasi",
				lens: "A",
				frequency: "monthly",
				title: "Inflasi IHK YoY",
				unit: "%",
				source: "E2E fixture",
				category: "makro",
				updated_at: "2026-12-19T00:00:00Z",
			},
		],
		observations,
		forecasts,
		sku_watchlist: [
			{
				series_id: "c:sku:indomie-goreng-85g",
				title: "Indomie Goreng 85g",
				unit: "IDR/pcs",
				url: "https://example.test/indomie",
				category: "makanan & minuman",
			},
		],
	};
}

function authHeaders(token = syncToken, extra = {}) {
	return {
		Authorization: `Bearer ${token}`,
		"Content-Type": "application/json",
		...extra,
	};
}

async function startSync(snapshot) {
	return fetch(`${base}/api/sync/start`, {
		method: "POST",
		headers: authHeaders(),
		body: JSON.stringify({
			snapshot_version: 1,
			generated_at: snapshot.generated_at,
			desktop_id: snapshot.desktop_id,
			series: snapshot.series,
			sku_watchlist: snapshot.sku_watchlist ?? [],
			counts: {
				observations: snapshot.observations.length,
				forecasts: snapshot.forecasts.length,
			},
		}),
	});
}

async function sendChunk(uploadId, observations = [], forecasts = []) {
	return fetch(`${base}/api/sync/chunk`, {
		method: "POST",
		headers: authHeaders(),
		body: JSON.stringify({ upload_id: uploadId, observations, forecasts }),
	});
}

async function commitSync(uploadId) {
	return fetch(`${base}/api/sync/commit`, {
		method: "POST",
		headers: authHeaders(),
		body: JSON.stringify({ upload_id: uploadId }),
	});
}

async function abortSync(uploadId) {
	return fetch(`${base}/api/sync/abort`, {
		method: "POST",
		headers: authHeaders(),
		body: JSON.stringify({ upload_id: uploadId }),
	});
}

async function syncSnapshot(snapshot) {
	const startResponse = await startSync(snapshot);
	assert.equal(startResponse.status, 201, await startResponse.clone().text());
	const { upload_id: uploadId } = await startResponse.json();
	for (let i = 0; i < snapshot.observations.length; i += 500) {
		const response = await sendChunk(
			uploadId,
			snapshot.observations.slice(i, i + 500),
		);
		assert.equal(response.status, 200, await response.clone().text());
	}
	for (let i = 0; i < snapshot.forecasts.length; i += 200) {
		const response = await sendChunk(
			uploadId,
			[],
			snapshot.forecasts.slice(i, i + 200),
		);
		assert.equal(response.status, 200, await response.clone().text());
	}
	const commitResponse = await commitSync(uploadId);
	assert.equal(commitResponse.status, 200, await commitResponse.clone().text());
	return commitResponse.json();
}

async function waitForServer(timeoutMs = 60_000) {
	const started = Date.now();
	while (Date.now() - started < timeoutMs) {
		try {
			const response = await fetch(`${base}/`);
			if (response.ok) return;
		} catch {
			// server still booting
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error("wrangler dev did not become ready in time");
}

async function mcp(token, method, params, options = {}) {
	const headers = {
		Authorization: `Bearer ${token}`,
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		...(options.headers ?? {}),
	};
	const payload = options.rawBody
		? options.rawBody
		: JSON.stringify({
				jsonrpc: "2.0",
				id: 1,
				method,
				params,
				...(options.id === null ? {} : { id: options.id ?? 1 }),
			});
	const response = await fetch(`${base}/mcp`, {
		method: "POST",
		headers,
		body: payload,
	});
	const text = await response.text();
	return {
		status: response.status,
		headers: response.headers,
		body: text ? JSON.parse(text) : null,
	};
}

async function toolCall(token, name, args = {}) {
	return mcp(token, "tools/call", { name, arguments: args });
}

async function main() {
	rmSync(stateDir, { recursive: true, force: true });
	execFileSync(
		"npx",
		[
			"wrangler",
			"d1",
			"migrations",
			"apply",
			"open-fmcg",
			"--local",
			"--persist-to",
			stateDir,
		],
		{ cwd: root, env, stdio: "pipe" },
	);

	const server = spawn(
		"npx",
		[
			"wrangler",
			"dev",
			"--ip",
			"127.0.0.1",
			"--port",
			String(port),
			"--local",
			"--persist-to",
			stateDir,
			"--var",
			`SYNC_TOKEN:${syncToken}`,
			"--var",
			`OWNER_PASSWORD:${ownerPassword}`,
			"--var",
			"ALLOWED_ORIGINS:http://localhost:1420",
		],
		{
			cwd: root,
			env,
			stdio: ["ignore", "pipe", "pipe"],
			detached: process.platform !== "win32",
		},
	);
	let logs = "";
	server.stdout.on("data", (chunk) => {
		logs += chunk.toString();
	});
	server.stderr.on("data", (chunk) => {
		logs += chunk.toString();
	});

	async function stopServer() {
		if (server.exitCode !== null) return;
		const exited = new Promise((resolve) => server.once("exit", resolve));
		const killGroup = (signal) => {
			if (!server.pid) return;
			if (process.platform === "win32") {
				server.kill(signal);
				return;
			}
			try {
				process.kill(-server.pid, signal);
			} catch (error) {
				if (error?.code !== "ESRCH") throw error;
			}
		};
		killGroup("SIGTERM");
		await Promise.race([
			exited,
			new Promise((resolve) => setTimeout(resolve, 3000)),
		]);
		killGroup("SIGKILL");
		server.stdout.destroy();
		server.stderr.destroy();
	}

	try {
		await waitForServer();
		console.log("worker is up");

		const rootResponse = await fetch(`${base}/`);
		assert.equal(rootResponse.status, 200);
		assert.equal((await rootResponse.json()).name, "open-fmcg");

		const asMetadata = await (
			await fetch(`${base}/.well-known/oauth-authorization-server`)
		).json();
		assert.equal(asMetadata.authorization_endpoint, `${base}/oauth/authorize`);
		assert.equal(asMetadata.registration_endpoint, `${base}/oauth/register`);
		assert.equal(asMetadata.revocation_endpoint, `${base}/oauth/revoke`);
		assert.deepEqual(asMetadata.code_challenge_methods_supported, ["S256"]);

		const rootResource = await (
			await fetch(`${base}/.well-known/oauth-protected-resource`)
		).json();
		assert.equal(rootResource.resource, resource);
		const pathResource = await (
			await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)
		).json();
		assert.equal(pathResource.resource, resource);
		assert.deepEqual(pathResource.authorization_servers, [base]);

		assert.equal(
			(await fetch(`${base}/api/status`).then((r) => r.json())).synced,
			false,
		);

		// --- sync auth and validation ---
		const snapshot = snapshotFixture();
		const startPayload = {
			snapshot_version: 1,
			generated_at: snapshot.generated_at,
			desktop_id: snapshot.desktop_id,
			series: snapshot.series,
			sku_watchlist: snapshot.sku_watchlist ?? [],
			counts: {
				observations: snapshot.observations.length,
				forecasts: snapshot.forecasts.length,
			},
		};
		assert.equal(
			(
				await fetch(`${base}/api/sync/start`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(startPayload),
				})
			).status,
			401,
		);
		assert.equal(
			(
				await fetch(`${base}/api/sync/start`, {
					method: "POST",
					headers: authHeaders("wrong"),
					body: JSON.stringify(startPayload),
				})
			).status,
			401,
		);
		const badStart = structuredClone(startPayload);
		badStart.series[0].updated_at = "2026-12-19";
		assert.equal(
			(
				await fetch(`${base}/api/sync/start`, {
					method: "POST",
					headers: authHeaders(),
					body: JSON.stringify(badStart),
				})
			).status,
			400,
		);
		const badTimestamp = structuredClone(startPayload);
		badTimestamp.series[0].updated_at = "2026-02-30T00:00:00Z";
		assert.equal(
			(
				await fetch(`${base}/api/sync/start`, {
					method: "POST",
					headers: authHeaders(),
					body: JSON.stringify(badTimestamp),
				})
			).status,
			400,
		);
		const badDate = structuredClone(startPayload);
		badDate.counts.observations = 999999;
		assert.equal(
			(
				await fetch(`${base}/api/sync/start`, {
					method: "POST",
					headers: authHeaders(),
					body: JSON.stringify(badDate),
				})
			).status,
			400,
		);
		assert.equal(
			(
				await fetch(`${base}/api/sync/chunk`, {
					method: "POST",
					headers: authHeaders(),
					body: JSON.stringify({ observations: [] }),
				})
			).status,
			400,
		);

		// --- chunked upload + validation + idempotent retry ---
		const startResponse = await startSync(snapshot);
		assert.equal(startResponse.status, 201);
		const started = await startResponse.json();
		assert.match(started.upload_id, /^up_/);
		assert.deepEqual(started.chunk_limits, {
			observations: 500,
			forecasts: 200,
		});
		assert.equal(
			(await fetch(`${base}/api/status`).then((r) => r.json())).synced,
			false,
		);

		const knownSeriesOnly = snapshot.observations.slice(0, 5);
		assert.equal(
			(await sendChunk(started.upload_id, knownSeriesOnly)).status,
			200,
		);
		assert.equal(
			(await sendChunk(started.upload_id, knownSeriesOnly)).status,
			200,
		);

		const badChunkCases = [
			{
				upload_id: started.upload_id,
				observations: [{ series_id: "nope", ts: "2026-12-01", value: 1 }],
			},
			{
				upload_id: started.upload_id,
				observations: [
					{ series_id: "a:pangan:beras", ts: "2026-02-31", value: 1 },
				],
			},
			{
				upload_id: started.upload_id,
				observations: [
					{ series_id: "a:pangan:beras", ts: "2026-12-01", value: 1 },
					{ series_id: "a:pangan:beras", ts: "2026-12-01", value: 2 },
				],
			},
			{
				upload_id: started.upload_id,
				forecasts: [
					{
						...snapshot.forecasts[0],
						q20: 1,
					},
				],
			},
			{
				upload_id: started.upload_id,
				observations: Array.from({ length: 1001 }, (_, i) => ({
					series_id: "a:pangan:beras",
					ts: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
					value: i,
				})),
			},
		];
		for (const badChunk of badChunkCases) {
			const response = await fetch(`${base}/api/sync/chunk`, {
				method: "POST",
				headers: authHeaders(),
				body: JSON.stringify(badChunk),
			});
			assert.equal(
				response.status,
				400,
				JSON.stringify(badChunk).slice(0, 120),
			);
		}

		const incomplete = await commitSync(started.upload_id);
		assert.equal(incomplete.status, 409);
		assert.equal((await incomplete.json()).error, "incomplete_upload");

		assert.equal(
			(await sendChunk(started.upload_id, snapshot.observations.slice(5)))
				.status,
			200,
		);
		assert.equal(
			(await sendChunk(started.upload_id, [], snapshot.forecasts)).status,
			200,
		);
		const commitResponse = await commitSync(started.upload_id);
		assert.equal(commitResponse.status, 200);
		const committed = await commitResponse.json();
		assert.equal(committed.series, 2);
		assert.equal(committed.observations, 13);
		assert.equal(committed.forecasts, 2);

		const status = await fetch(`${base}/api/status`).then((r) => r.json());
		assert.equal(status.synced, true);
		assert.equal(status.observation_count, 13);
		assert.equal(status.forecast_count, 2);
		assert.equal(status.desktop_id, undefined);
		assert.equal((await commitSync(started.upload_id)).status, 409);
		const syncedWatchlist = await fetch(`${base}/api/sku-watchlist`, {
			headers: { Authorization: `Bearer ${syncToken}` },
		}).then((response) => response.json());
		assert.equal(syncedWatchlist.items.length, 1);
		assert.equal(syncedWatchlist.items[0].series_id, "c:sku:indomie-goreng-85g");
		console.log("chunked sync + validation ok");

		// --- in-progress upload must not disturb the active snapshot ---
		const secondSnapshot = snapshotFixture();
		secondSnapshot.observations = secondSnapshot.observations.map((item) => ({
			...item,
			value:
				item.series_id === "a:pangan:beras" ? item.value + 500 : item.value,
		}));
		const secondStart = await (await startSync(secondSnapshot)).json();
		assert.equal(
			(
				await sendChunk(
					secondStart.upload_id,
					secondSnapshot.observations.slice(0, 5),
				)
			).status,
			200,
		);
		assert.equal(
			(await fetch(`${base}/api/status`).then((r) => r.json()))
				.observation_count,
			13,
		);
		assert.equal((await abortSync(secondStart.upload_id)).status, 200);
		assert.equal((await commitSync(secondStart.upload_id)).status, 409);
		console.log("in-progress upload isolation ok");

		// --- OAuth registration ---
		const oversizedRegistration = await fetch(`${base}/oauth/register`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				client_name: "x".repeat(40 * 1024),
				redirect_uris: [redirectUri],
			}),
		});
		assert.equal(oversizedRegistration.status, 413);

		const badRegistration = await fetch(`${base}/oauth/register`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				client_name: "bad",
				redirect_uris: ["http://evil.example.com/cb"],
			}),
		});
		assert.equal(badRegistration.status, 400);

		async function registerClient(name, authMethod = "none") {
			const response = await fetch(`${base}/oauth/register`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					client_name: name,
					redirect_uris: [redirectUri],
					token_endpoint_auth_method: authMethod,
					grant_types: ["authorization_code", "refresh_token"],
					response_types: ["code"],
				}),
			});
			assert.equal(response.status, 201, await response.clone().text());
			return response.json();
		}
		const publicClient = await registerClient("E2E Public Client");
		assert.match(publicClient.client_id, /^mcp_/);
		const confidentialClient = await registerClient(
			"E2E Confidential Client",
			"client_secret_post",
		);
		assert.ok(confidentialClient.client_secret);

		const localePair = pkce();
		const localeParams = new URLSearchParams({
			response_type: "code",
			client_id: publicClient.client_id,
			redirect_uri: redirectUri,
			code_challenge: localePair.challenge,
			code_challenge_method: "S256",
			state: "locale-state",
			scope: "mcp:read",
			resource,
		});
		const indonesianPage = await fetch(
			`${base}/oauth/authorize?${localeParams}`,
			{ headers: { "Accept-Language": "id-ID,id;q=0.9,en;q=0.8" } },
		);
		assert.equal(indonesianPage.status, 200);
		const indonesianHtml = await indonesianPage.text();
		assert.match(indonesianHtml, /<html lang="id">/);
		assert.match(indonesianHtml, /Izinkan akses/);
		assert.match(indonesianHtml, /Setujui akses/);
		assert.match(indonesianHtml, /name="lang" value="id"/);

		const englishPage = await fetch(
			`${base}/oauth/authorize?${localeParams}`,
			{ headers: { "Accept-Language": "en-US,en;q=0.9,id;q=0.8" } },
		);
		assert.equal(englishPage.status, 200);
		const englishHtml = await englishPage.text();
		assert.match(englishHtml, /<html lang="en">/);
		assert.match(englishHtml, /Authorize access/);
		assert.match(englishHtml, /Approve access/);
		assert.match(englishHtml, /name="lang" value="en"/);
		assert.doesNotMatch(englishHtml, /Izinkan akses/);

		localeParams.set("lang", "id");
		const overridePage = await fetch(
			`${base}/oauth/authorize?${localeParams}`,
			{ headers: { "Accept-Language": "en-US,en;q=0.9" } },
		);
		const overrideHtml = await overridePage.text();
		assert.match(overrideHtml, /<html lang="id">/);
		assert.match(overrideHtml, /Izinkan akses/);
		localeParams.delete("lang");

		const unauthorizedMcp = await fetch(`${base}/mcp`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
		});
		assert.equal(unauthorizedMcp.status, 401);
		assert.match(
			unauthorizedMcp.headers.get("www-authenticate") ?? "",
			/resource_metadata=".+\/\.well-known\/oauth-protected-resource\/mcp"/,
		);
		assert.doesNotMatch(
			unauthorizedMcp.headers.get("www-authenticate") ?? "",
			/error="invalid_token"/,
		);
		const invalidTokenMcp = await mcp("not-a-token", "ping", {});
		assert.equal(invalidTokenMcp.status, 401);
		assert.match(
			invalidTokenMcp.headers.get("www-authenticate") ?? "",
			/error="invalid_token"/,
		);

		async function getAuthorizationCode(
			client,
			{
				password = ownerPassword,
				state = "state-123",
				scope = "mcp:read",
				pkceOverride,
				extraHeaders = {},
			} = {},
		) {
			const pair = pkceOverride ?? pkce();
			const params = new URLSearchParams({
				response_type: "code",
				client_id: client.client_id,
				redirect_uri: redirectUri,
				code_challenge: pair.challenge,
				code_challenge_method: "S256",
				state,
				scope,
				resource,
			});
			const page = await fetch(`${base}/oauth/authorize?${params}`);
			assert.equal(page.status, 200);
			const html = await page.text();
			assert.match(html, /Owner password/);
			assert.match(html, /example\.com\/callback/);
			assert.match(
				page.headers.get("content-security-policy") ?? "",
				/frame-ancestors 'none'/,
			);
			assert.equal(page.headers.get("x-frame-options"), "DENY");
			assert.doesNotMatch(
				page.headers.get("content-security-policy") ?? "",
				/form-action/,
			);
			assert.match(
				page.headers.get("content-security-policy") ?? "",
				/default-src 'none'/,
			);
			assert.match(page.headers.get("cache-control") ?? "", /no-store/);

			const postParams = new URLSearchParams(params);
			postParams.set("password", password);
			const response = await fetch(`${base}/oauth/authorize`, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
					...extraHeaders,
				},
				body: postParams,
				redirect: "manual",
			});
			return { response, verifier: pair.verifier, params };
		}

		function locationCode(response) {
			assert.equal(response.status, 302);
			const location = new URL(response.headers.get("location"));
			assert.equal(location.origin + location.pathname, redirectUri);
			return location;
		}

		const wrongPassword = await getAuthorizationCode(publicClient, {
			password: "wrong-password",
		});
		assert.equal(wrongPassword.response.status, 401);
		assert.match(
			wrongPassword.response.headers.get("x-frame-options") ?? "",
			/DENY/,
		);

		const errorScope = new URLSearchParams({
			response_type: "code",
			client_id: publicClient.client_id,
			redirect_uri: redirectUri,
			code_challenge: pkce().challenge,
			code_challenge_method: "S256",
			state: "scope-state",
			scope: "admin",
			resource,
		});
		const scopeErrorResponse = await fetch(
			`${base}/oauth/authorize?${errorScope}`,
			{ redirect: "manual" },
		);
		assert.equal(scopeErrorResponse.status, 302);
		const scopeErrorLocation = new URL(
			scopeErrorResponse.headers.get("location"),
		);
		assert.equal(scopeErrorLocation.searchParams.get("error"), "invalid_scope");
		assert.equal(scopeErrorLocation.searchParams.get("state"), "scope-state");

		const missingPkce = new URLSearchParams({
			response_type: "code",
			client_id: publicClient.client_id,
			redirect_uri: redirectUri,
			state: "pkce-state",
			resource,
		});
		const pkceErrorResponse = await fetch(
			`${base}/oauth/authorize?${missingPkce}`,
			{
				redirect: "manual",
			},
		);
		assert.equal(pkceErrorResponse.status, 302);
		assert.equal(
			new URL(pkceErrorResponse.headers.get("location")).searchParams.get(
				"error",
			),
			"invalid_request",
		);

		const badClientResponse = await fetch(
			`${base}/oauth/authorize?client_id=missing&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code`,
		);
		assert.equal(badClientResponse.status, 400);

		const originGuard = await getAuthorizationCode(publicClient);
		assert.equal(originGuard.response.status, 302);
		const chatgptOriginFlow = await getAuthorizationCode(publicClient, {
			extraHeaders: {
				Origin: "https://chatgpt.com",
				"Sec-Fetch-Site": "cross-site",
			},
		});
		assert.equal(chatgptOriginFlow.response.status, 302);
		const nullOriginFlow = await getAuthorizationCode(publicClient, {
			extraHeaders: { Origin: "null" },
		});
		assert.equal(nullOriginFlow.response.status, 302);

		// --- PKCE, resource validation, code replay family revoke ---
		const flow = await getAuthorizationCode(publicClient);
		const authLocation = locationCode(flow.response);
		assert.equal(authLocation.searchParams.get("state"), "state-123");
		const code = authLocation.searchParams.get("code");
		assert.ok(code);

		async function exchangeToken(extra = {}) {
			return fetch(`${base}/oauth/token`, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					grant_type: "authorization_code",
					code,
					redirect_uri: redirectUri,
					client_id: publicClient.client_id,
					code_verifier: flow.verifier,
					...extra,
				}),
			});
		}
		const wrongVerifier = await exchangeToken({
			code_verifier: pkce().verifier,
		});
		assert.equal(wrongVerifier.status, 400);
		assert.equal((await wrongVerifier.json()).error, "invalid_grant");

		const wrongResource = await exchangeToken({
			resource: "https://evil.example/other",
		});
		assert.equal(wrongResource.status, 400);
		assert.equal((await wrongResource.json()).error, "invalid_target");

		const exchange = await exchangeToken({ resource });
		assert.equal(exchange.status, 200);
		const tokens = await exchange.json();
		assert.equal(tokens.token_type, "Bearer");
		assert.equal(tokens.expires_in, 3600);
		assert.ok(tokens.access_token && tokens.refresh_token);

		const pingBeforeReplay = await mcp(tokens.access_token, "ping", {});
		assert.deepEqual(pingBeforeReplay.body.result, {});

		const replay = await exchangeToken({ resource });
		assert.equal(replay.status, 400);
		assert.equal((await replay.json()).error, "invalid_grant");
		assert.equal((await mcp(tokens.access_token, "ping", {})).status, 401);
		const revokedRefresh = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "refresh_token",
				refresh_token: tokens.refresh_token,
				client_id: publicClient.client_id,
			}),
		});
		assert.equal(revokedRefresh.status, 400);
		console.log("oauth code + pkce + resource + family revoke ok");

		// --- confidential client auth ---
		const confFlow = await getAuthorizationCode(confidentialClient);
		const confLocation = locationCode(confFlow.response);
		const confCode = confLocation.searchParams.get("code");
		const confBody = {
			grant_type: "authorization_code",
			code: confCode,
			redirect_uri: redirectUri,
			client_id: confidentialClient.client_id,
			code_verifier: confFlow.verifier,
		};
		const noSecret = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams(confBody),
		});
		assert.equal(noSecret.status, 401);
		const withSecret = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				...confBody,
				client_secret: confidentialClient.client_secret,
			}),
		});
		assert.equal(withSecret.status, 200);
		const confTokens = await withSecret.json();
		console.log("confidential client auth ok");

		// --- MCP protocol, origin, tools ---
		const oversizedMcp = await fetch(`${base}/mcp`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${confTokens.access_token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 1,
				method: "ping",
				params: { padding: "x".repeat(70 * 1024) },
			}),
		});
		assert.equal(oversizedMcp.status, 413);

		const preflightNoOrigin = await fetch(`${base}/mcp`, { method: "OPTIONS" });
		assert.equal(preflightNoOrigin.status, 204);
		const preflightAllowed = await fetch(`${base}/mcp`, {
			method: "OPTIONS",
			headers: {
				Origin: "http://localhost:1420",
				"Access-Control-Request-Method": "POST",
				"Access-Control-Request-Headers": "authorization, content-type",
			},
		});
		const chatgptPreflight = await fetch(`${base}/mcp`, {
			method: "OPTIONS",
			headers: { Origin: "https://chatgpt.com" },
		});
		assert.equal(chatgptPreflight.status, 204);
		assert.equal(
			chatgptPreflight.headers.get("access-control-allow-origin"),
			"https://chatgpt.com",
		);
		assert.equal(preflightAllowed.status, 204);
		assert.equal(
			preflightAllowed.headers.get("access-control-allow-origin"),
			"http://localhost:1420",
		);
		const preflightDenied = await fetch(`${base}/mcp`, {
			method: "OPTIONS",
			headers: { Origin: "https://evil.example" },
		});
		assert.equal(preflightDenied.status, 403);
		const evilOrigin = await mcp(
			confTokens.access_token,
			"ping",
			{},
			{
				headers: { Origin: "https://evil.example" },
			},
		);
		assert.equal(evilOrigin.status, 403);
		const badVersion = await mcp(
			confTokens.access_token,
			"ping",
			{},
			{
				headers: { "MCP-Protocol-Version": "1999-01-01" },
			},
		);
		assert.equal(badVersion.status, 400);
		assert.equal(badVersion.body.error, "unsupported_protocol_version");

		const init = await mcp(
			confTokens.access_token,
			"initialize",
			{
				protocolVersion: "2025-06-18",
				capabilities: {},
				clientInfo: { name: "e2e", version: "1.0.0" },
			},
			{ headers: { "MCP-Protocol-Version": "2025-06-18" } },
		);
		assert.equal(init.status, 200);
		assert.equal(init.body.result.serverInfo.name, "open-fmcg");
		assert.equal(init.body.result.protocolVersion, "2025-06-18");
		assert.equal(init.headers.get("mcp-protocol-version"), "2025-06-18");

		const notification = await fetch(`${base}/mcp`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${confTokens.access_token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				method: "notifications/initialized",
			}),
		});
		assert.equal(notification.status, 202);
		assert.equal(await notification.text(), "");

		const badNotification = await mcp(
			confTokens.access_token,
			"notifications/initialized",
			{},
			{ id: 7 },
		);
		assert.equal(badNotification.status, 200);
		assert.equal(badNotification.body.error.code, -32600);

		const list = await mcp(confTokens.access_token, "tools/list", {});
		assert.deepEqual(list.body.result.tools.map((tool) => tool.name).sort(), [
			"add_sku_watchlist_item",
			"get_forecast",
			"get_series",
			"get_sku_watchlist",
			"get_sync_status",
			"list_series",
			"remove_sku_watchlist_item",
			"reset_sku_watchlist",
		]);

		const seriesList = await toolCall(confTokens.access_token, "list_series", {
			lens: "A",
			frequency: "daily",
		});
		assert.equal(seriesList.body.result.isError, false);
		assert.equal(seriesList.body.result.structuredContent.count, 1);
		const berasRow = seriesList.body.result.structuredContent.series[0];
		assert.equal(berasRow.id, "a:pangan:beras");
		assert.equal(berasRow.latest_value, 14100);
		assert.equal(berasRow.updated_at, "2026-12-19T00:00:00Z");
		assert.equal(berasRow.forecast_points, 2);

		const monthlyOnly = await toolCall(confTokens.access_token, "list_series", {
			frequency: "monthly",
		});
		assert.equal(
			monthlyOnly.body.result.structuredContent.series[0].id,
			"a:makro:inflasi",
		);

		const points = await toolCall(confTokens.access_token, "get_series", {
			series_id: "a:pangan:beras",
			limit: 5,
		});
		assert.equal(points.body.result.structuredContent.count, 5);
		assert.deepEqual(points.body.result.structuredContent.points[0], [
			"2026-12-06",
			14060,
		]);
		assert.deepEqual(points.body.result.structuredContent.points[4], [
			"2026-12-10",
			14100,
		]);

		const secondValue = await toolCall(confTokens.access_token, "get_series", {
			series_id: "a:pangan:beras",
			limit: 5,
		});
		assert.equal(secondValue.body.result.structuredContent.points[4][1], 14100);

		const range = await toolCall(confTokens.access_token, "get_series", {
			series_id: "a:pangan:beras",
			from: "2026-12-02",
			to: "2026-12-03",
		});
		assert.deepEqual(range.body.result.structuredContent.points, [
			["2026-12-02", 14020],
			["2026-12-03", 14030],
		]);
		const invalidDate = await toolCall(confTokens.access_token, "get_series", {
			series_id: "a:pangan:beras",
			from: "2026-02-31",
		});
		assert.equal(invalidDate.body.result.isError, true);

		const forecastResult = await toolCall(
			confTokens.access_token,
			"get_forecast",
			{
				series_id: "a:pangan:beras",
			},
		);
		assert.equal(forecastResult.body.result.isError, false);
		assert.equal(forecastResult.body.result.structuredContent.points.length, 2);
		assert.equal(
			forecastResult.body.result.structuredContent.points[0].q50,
			14400,
		);
		assert.equal(
			forecastResult.body.result.structuredContent.last_observation.value,
			14100,
		);
		const missingForecast = await toolCall(
			confTokens.access_token,
			"get_forecast",
			{
				series_id: "a:makro:inflasi",
			},
		);
		assert.equal(missingForecast.body.result.isError, true);

		const unknownSeries = await toolCall(
			confTokens.access_token,
			"get_series",
			{
				series_id: "nope",
			},
		);
		assert.equal(unknownSeries.body.result.isError, true);
		const unknownTool = await toolCall(
			confTokens.access_token,
			"delete_everything",
		);
		assert.equal(unknownTool.body.error.code, -32602);
		const unknownMethod = await mcp(
			confTokens.access_token,
			"resources/list",
			{},
		);
		assert.equal(unknownMethod.body.error.code, -32601);
		const newerProtocol = await mcp(
			confTokens.access_token,
			"ping",
			{},
			{
				headers: { "MCP-Protocol-Version": "2025-11-25" },
			},
		);
		assert.equal(newerProtocol.status, 200);
		assert.equal(
			newerProtocol.headers.get("mcp-protocol-version"),
			"2025-11-25",
		);
		const newerInit = await mcp(confTokens.access_token, "initialize", {
			protocolVersion: "2025-11-25",
			capabilities: {},
			clientInfo: { name: "e2e", version: "1.0.0" },
		});
		assert.equal(newerInit.body.result.protocolVersion, "2025-11-25");
		const malformedRpc = await mcp(confTokens.access_token, "", null, {
			rawBody: JSON.stringify({}),
		});
		assert.equal(malformedRpc.status, 200);
		assert.equal(malformedRpc.body.error.code, -32600);

		const skuList = await toolCall(
			confTokens.access_token,
			"get_sku_watchlist",
		);
		assert.equal(skuList.body.result.isError, false);
		assert.equal(skuList.body.result.structuredContent.items.length, 1);
		assert.equal(
			skuList.body.result.structuredContent.items[0].series_id,
			"c:sku:indomie-goreng-85g",
		);

		const addedSku = await toolCall(
			confTokens.access_token,
			"add_sku_watchlist_item",
			{
				title: "Wardah Micellar Water 100ml",
				url: "https://example.test/wardah-micellar-100ml",
				unit: "IDR/botol",
				category: "kecantikan",
			},
		);
		assert.equal(addedSku.body.result.isError, false);
		assert.equal(addedSku.body.result.structuredContent.count, 2);
		const addedSkuId = addedSku.body.result.structuredContent.series_id;
		assert.match(addedSkuId, /^c:sku:wardah-micellar-water-100ml/);

		const duplicateSku = await toolCall(
			confTokens.access_token,
			"add_sku_watchlist_item",
			{
				title: "Duplicate URL",
				url: "https://example.test/wardah-micellar-100ml",
				unit: "IDR/botol",
				category: "kecantikan",
			},
		);
		assert.equal(duplicateSku.body.result.isError, true);

		const invalidCategorySku = await toolCall(
			confTokens.access_token,
			"add_sku_watchlist_item",
			{
				title: "Bad category",
				url: "https://example.test/bad-category",
				unit: "IDR/pcs",
				category: "lainnya",
			},
		);
		assert.equal(invalidCategorySku.body.result.isError, true);

		const afterAdd = await toolCall(
			confTokens.access_token,
			"get_sku_watchlist",
		);
		assert.equal(afterAdd.body.result.structuredContent.items.length, 2);

		const removedSku = await toolCall(
			confTokens.access_token,
			"remove_sku_watchlist_item",
			{ series_id: addedSkuId },
		);
		assert.equal(removedSku.body.result.isError, false);
		assert.equal(removedSku.body.result.structuredContent.remaining, 1);

		const missingSku = await toolCall(
			confTokens.access_token,
			"remove_sku_watchlist_item",
			{ series_id: "c:sku:missing" },
		);
		assert.equal(missingSku.body.result.isError, true);

		const resetSku = await toolCall(
			confTokens.access_token,
			"reset_sku_watchlist",
		);
		assert.equal(resetSku.body.result.isError, false);
		assert.equal(resetSku.body.result.structuredContent.remaining, 0);
		const afterReset = await toolCall(
			confTokens.access_token,
			"get_sku_watchlist",
		);
		assert.equal(afterReset.body.result.structuredContent.items.length, 0);

		const syncStatus = await toolCall(
			confTokens.access_token,
			"get_sync_status",
		);
		assert.equal(syncStatus.body.result.structuredContent.synced, true);
		assert.equal(
			syncStatus.body.result.structuredContent.tables.observations,
			13,
		);
		assert.equal(syncStatus.body.result.structuredContent.tables.forecasts, 2);
		assert.equal(syncStatus.body.result.structuredContent.tables.series, 2);
		assert.ok(syncStatus.body.result.structuredContent.active_generation);
		assert.equal(
			syncStatus.body.result.structuredContent.forecast_coverage
				.series_with_forecast,
			1,
		);
		assert.equal(
			syncStatus.body.result.structuredContent.forecast_coverage
				.min_observations_required,
			128,
		);
		assert.ok(syncStatus.body.result.structuredContent.limitations.length > 0);
		assert.match(
			syncStatus.body.result.structuredContent.cloud_mirror,
			/365 daily/,
		);

		const batchResponse = await mcp(confTokens.access_token, "", null, {
			rawBody: JSON.stringify([
				{ jsonrpc: "2.0", id: 1, method: "ping" },
				{ jsonrpc: "2.0", method: "notifications/initialized" },
				{ jsonrpc: "2.0", id: 2, method: "ping" },
			]),
		});
		assert.equal(batchResponse.status, 200);
		assert.equal(Array.isArray(batchResponse.body), true);
		assert.equal(batchResponse.body.length, 2);
		const tooLargeBatch = await mcp(confTokens.access_token, "", null, {
			rawBody: JSON.stringify(
				Array.from({ length: 11 }, (_, i) => ({
					jsonrpc: "2.0",
					id: i,
					method: "ping",
				})),
			),
		});
		assert.equal(tooLargeBatch.status, 400);
		console.log("mcp tools + protocol checks ok");

		// --- duplicate scope canonicalized ---
		const dupScope = await getAuthorizationCode(publicClient, {
			scope: "mcp:read mcp:read",
		});
		const dupLocation = locationCode(dupScope.response);
		const dupExchange = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code: dupLocation.searchParams.get("code"),
				redirect_uri: redirectUri,
				client_id: publicClient.client_id,
				code_verifier: dupScope.verifier,
				resource,
			}),
		});
		assert.equal(dupExchange.status, 200);
		const dupTokens = await dupExchange.json();
		assert.equal(dupTokens.scope, "mcp:read");
		assert.deepEqual(
			await mcp(dupTokens.access_token, "ping", {}).then((r) => r.body.result),
			{},
		);
		console.log("scope canonicalization ok");

		// --- newer start supersedes older upload for same desktop ---
		const supersedeA = await startSync(snapshot);
		assert.equal(supersedeA.status, 201);
		const supersedeAId = (await supersedeA.json()).upload_id;
		const supersedeB = await startSync(snapshot);
		assert.equal(supersedeB.status, 201);
		const supersedeBId = (await supersedeB.json()).upload_id;
		assert.equal(
			(await sendChunk(supersedeAId, snapshot.observations.slice(0, 2))).status,
			409,
		);
		assert.equal((await commitSync(supersedeAId)).status, 409);
		assert.equal((await abortSync(supersedeBId)).status, 200);
		console.log("sync supersede ok");

		// --- inconsistent forecast metadata rejected at commit ---
		const inconsistent = snapshotFixture();
		inconsistent.forecasts[1].model = "different-model";
		const inconsistentStart = await startSync(inconsistent);
		assert.equal(inconsistentStart.status, 201);
		const inconsistentId = (await inconsistentStart.json()).upload_id;
		assert.equal(
			(await sendChunk(inconsistentId, inconsistent.observations)).status,
			200,
		);
		assert.equal(
			(await sendChunk(inconsistentId, [], inconsistent.forecasts)).status,
			200,
		);
		const inconsistentCommit = await commitSync(inconsistentId);
		assert.equal(inconsistentCommit.status, 409);
		assert.equal(
			(await inconsistentCommit.json()).error,
			"inconsistent_forecast_metadata",
		);
		assert.equal((await abortSync(inconsistentId)).status, 200);
		console.log("inconsistent forecast metadata rejected ok");

		// --- refresh rotation and reuse detection ---
		const freshFlow = await getAuthorizationCode(publicClient);
		const freshLocation = locationCode(freshFlow.response);
		const freshExchange = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code: freshLocation.searchParams.get("code"),
				redirect_uri: redirectUri,
				client_id: publicClient.client_id,
				code_verifier: freshFlow.verifier,
				resource,
			}),
		});
		assert.equal(freshExchange.status, 200);
		const freshTokens = await freshExchange.json();

		const refreshWrongResource = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "refresh_token",
				refresh_token: freshTokens.refresh_token,
				client_id: publicClient.client_id,
				resource: "https://evil.example/other",
			}),
		});
		assert.equal(refreshWrongResource.status, 400);
		assert.equal((await refreshWrongResource.json()).error, "invalid_target");

		const refreshed = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "refresh_token",
				refresh_token: freshTokens.refresh_token,
				client_id: publicClient.client_id,
				resource,
			}),
		});
		assert.equal(refreshed.status, 200);
		const newTokens = await refreshed.json();
		assert.notEqual(newTokens.access_token, freshTokens.access_token);
		assert.deepEqual(
			await mcp(newTokens.access_token, "ping", {}).then((r) => r.body.result),
			{},
		);

		const reusedRefresh = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "refresh_token",
				refresh_token: freshTokens.refresh_token,
				client_id: publicClient.client_id,
			}),
		});
		assert.equal(reusedRefresh.status, 400);
		assert.match((await reusedRefresh.json()).error_description, /reuse/i);
		assert.equal((await mcp(newTokens.access_token, "ping", {})).status, 401);
		const familyRefresh = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "refresh_token",
				refresh_token: newTokens.refresh_token,
				client_id: publicClient.client_id,
			}),
		});
		assert.equal(familyRefresh.status, 400);
		console.log("refresh rotation + reuse family revocation ok");

		// --- revocation endpoints ---
		const revokeFlow = await getAuthorizationCode(publicClient);
		const revokeLocation = locationCode(revokeFlow.response);
		const revokeTokens = await (
			await fetch(`${base}/oauth/token`, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					grant_type: "authorization_code",
					code: revokeLocation.searchParams.get("code"),
					redirect_uri: redirectUri,
					client_id: publicClient.client_id,
					code_verifier: revokeFlow.verifier,
					resource,
				}),
			})
		).json();
		const revokeResponse = await fetch(`${base}/oauth/revoke`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ token: revokeTokens.refresh_token }),
		});
		assert.equal(revokeResponse.status, 200);
		assert.equal(
			(await mcp(revokeTokens.access_token, "ping", {})).status,
			401,
		);

		const revokeAllFlow = await getAuthorizationCode(publicClient);
		const revokeAllLocation = locationCode(revokeAllFlow.response);
		const revokeAllTokens = await (
			await fetch(`${base}/oauth/token`, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					grant_type: "authorization_code",
					code: revokeAllLocation.searchParams.get("code"),
					redirect_uri: redirectUri,
					client_id: publicClient.client_id,
					code_verifier: revokeAllFlow.verifier,
					resource,
				}),
			})
		).json();
		const revokeAllResponse = await fetch(`${base}/api/tokens/revoke-all`, {
			method: "POST",
			headers: authHeaders(),
		});
		assert.equal(revokeAllResponse.status, 200);
		assert.ok((await revokeAllResponse.json()).revoked >= 2);
		assert.equal(
			(await mcp(revokeAllTokens.access_token, "ping", {})).status,
			401,
		);
		assert.equal(
			(
				await fetch(`${base}/api/tokens/revoke-all`, {
					method: "POST",
					headers: authHeaders("wrong"),
				})
			).status,
			401,
		);
		const pendingCode = await getAuthorizationCode(publicClient);
		const pendingLocation = locationCode(pendingCode.response);
		const secondRevokeAll = await fetch(`${base}/api/tokens/revoke-all`, {
			method: "POST",
			headers: authHeaders(),
		});
		assert.equal(secondRevokeAll.status, 200);
		const pendingExchange = await fetch(`${base}/oauth/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code: pendingLocation.searchParams.get("code"),
				redirect_uri: redirectUri,
				client_id: publicClient.client_id,
				code_verifier: pendingCode.verifier,
				resource,
			}),
		});
		assert.equal(pendingExchange.status, 400);
		assert.equal((await pendingExchange.json()).error, "invalid_grant");
		console.log("token revocation ok");

		// --- CORS scoping on /api/status ---
		const statusAllowed = await fetch(`${base}/api/status`, {
			headers: { Origin: "http://localhost:1420" },
		});
		assert.equal(
			statusAllowed.headers.get("access-control-allow-origin"),
			"http://localhost:1420",
		);
		const statusEvil = await fetch(`${base}/api/status`, {
			headers: { Origin: "https://evil.example" },
		});
		assert.equal(statusEvil.headers.get("access-control-allow-origin"), null);
		const statusPreflight = await fetch(`${base}/api/status`, {
			method: "OPTIONS",
			headers: { Origin: "http://localhost:1420" },
		});
		assert.equal(statusPreflight.status, 204);
		const syncEvil = await fetch(`${base}/api/sync/start`, {
			method: "POST",
			headers: authHeaders(syncToken, { Origin: "https://evil.example" }),
			body: "{}",
		});
		assert.equal(syncEvil.headers.get("access-control-allow-origin"), null);
		console.log("cors scoping ok");

		// --- login brute-force lockout (kept last because it locks the local IP) ---
		for (let attempt = 0; attempt < 8; attempt += 1) {
			const result = await getAuthorizationCode(publicClient, {
				password: `wrong-${attempt}`,
			});
			assert.equal(result.response.status, 401, `wrong attempt ${attempt + 1}`);
		}
		const locked = await getAuthorizationCode(publicClient);
		assert.equal(locked.response.status, 429);
		assert.ok(Number(locked.response.headers.get("retry-after")) > 0);
		console.log("login rate limiting ok");

		console.log("ALL WORKER E2E TESTS PASSED");
	} catch (error) {
		console.error("E2E FAILED");
		console.error(logs.slice(-6000));
		throw error;
	} finally {
		await stopServer();
	}
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
