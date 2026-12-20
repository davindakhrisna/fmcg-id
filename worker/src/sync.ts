import { and, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { oauthTokens, series, skuWatchlist, syncMeta, syncSessions } from "./db/schema";
import {
	clientIp,
	randomToken,
	rateLimitHit,
	readLimitedBody,
	verifyBearerSecret,
} from "./security";
import {
	CHUNK_LIMITS,
	chunked,
	MAX_CHUNK_BODY_BYTES,
	parseChunkPayload,
	parseStartPayload,
	type SyncChunkInput,
	type SyncStartInput,
} from "./snapshot";
import type { Env } from "./types";

type SqliteBatch = [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];

const MAX_START_BODY_BYTES = 512 * 1024;
const SESSION_TTL_SECONDS = 30 * 60;
const MAX_CHUNK_OBSERVATION_ROWS = 24;
const MAX_CHUNK_FORECAST_ROWS = 6;

export const syncRoutes = new Hono<{ Bindings: Env }>();

async function readJson(
	c: import("hono").Context<{ Bindings: Env }>,
	maxBytes: number,
): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 }> {
	const body = await readLimitedBody(c.req.raw, maxBytes);
	if (!body.ok) return { ok: false, status: body.status };
	try {
		return { ok: true, value: JSON.parse(body.text) as unknown };
	} catch {
		return { ok: false, status: 400 };
	}
}

async function requireSyncAuth(
	c: import("hono").Context<{ Bindings: Env }>,
): Promise<boolean> {
	if (!c.env.SYNC_TOKEN) return false;
	return verifyBearerSecret(c.env.SYNC_TOKEN, c.req.raw);
}

syncRoutes.get("/status", async (c) => {
	const db = drizzle(c.env.DB);
	const [meta] = await db
		.select()
		.from(syncMeta)
		.where(eq(syncMeta.id, 1))
		.limit(1);
	if (!meta) return c.json({ synced: false });
	return c.json({
		synced: true,
		synced_at: meta.syncedAt,
		snapshot_generated_at: meta.snapshotGeneratedAt,
		series_count: meta.seriesCount,
		observation_count: meta.observationCount,
		forecast_count: meta.forecastCount,
		forecasted_series_count: meta.forecastedSeriesCount,
		model: meta.model,
	});
});

syncRoutes.post("/sync/start", async (c) => {
	if (!c.env.SYNC_TOKEN) {
		return c.json({ error: "server_misconfigured" }, 500);
	}
	if (!(await requireSyncAuth(c))) {
		return c.json({ error: "unauthorized" }, 401);
	}
	const limited = await readJson(c, MAX_START_BODY_BYTES);
	if (!limited.ok) {
		return c.json(
			{ error: limited.status === 413 ? "payload_too_large" : "invalid_json" },
			limited.status,
		);
	}
	let input: SyncStartInput;
	try {
		input = parseStartPayload(limited.value);
	} catch (error) {
		return c.json(
			{
				error: "invalid_snapshot",
				error_description:
					error instanceof Error ? error.message : "Invalid snapshot",
			},
			400,
		);
	}

	const db = drizzle(c.env.DB);
	const now = Math.floor(Date.now() / 1000);
	const uploadId = `up_${randomToken(24)}`;
	const generation = `gen_${Date.now().toString(36)}_${randomToken(12)}`;
	const startedAt = new Date().toISOString();
	const expiresAt = now + SESSION_TTL_SECONDS;

	try {
		const statements: BatchItem<"sqlite">[] = [
			db
				.update(syncSessions)
				.set({ status: "aborted" })
				.where(
					and(
						eq(syncSessions.desktopId, input.desktop_id),
						eq(syncSessions.status, "uploading"),
					),
				),
			db.insert(syncSessions).values({
				uploadId,
				generation,
				desktopId: input.desktop_id,
				snapshotGeneratedAt: input.generated_at,
				expectedSeries: input.series.length,
				expectedObservations: input.counts.observations,
				expectedForecasts: input.counts.forecasts,
				startedAt,
				expiresAt,
				status: "uploading",
			}),
		];
		for (const chunk of chunked(input.sku_watchlist ?? [], 10)) {
			statements.push(
				db.insert(skuWatchlist).values(
					chunk.map((item) => ({
						generation,
						seriesId: item.series_id,
						title: item.title,
						unit: item.unit,
						url: item.url,
						category: item.category,
					})),
				),
			);
		}
		for (const chunk of chunked(input.series, 10)) {
			statements.push(
				db.insert(series).values(
					chunk.map((item) => ({
						generation,
						id: item.id,
						lens: item.lens,
						frequency: item.frequency,
						title: item.title,
						unit: item.unit,
						source: item.source,
						category: item.category,
						updatedAt: item.updated_at,
					})),
				),
			);
		}
		await db.batch(statements as unknown as SqliteBatch);
	} catch (error) {
		console.error("sync start failed", error);
		return c.json({ error: "sync_start_failed" }, 500);
	}

	return c.json(
		{
			upload_id: uploadId,
			expires_at: expiresAt,
			chunk_limits: CHUNK_LIMITS,
		},
		201,
	);
});

function observationStatement(
	env: Env,
	generation: string,
	uploadId: string,
	now: number,
	rows: SyncChunkInput["observations"],
): D1PreparedStatement {
	const values = rows.map(() => "(?, ?, ?, ?)").join(", ");
	const binds: unknown[] = [];
	for (const row of rows) {
		binds.push(generation, row.series_id, row.ts, row.value);
	}
	binds.push(uploadId, now);
	const sql =
		"WITH batch(generation, series_id, ts, value) AS (VALUES " +
		values +
		") INSERT INTO observations (generation, series_id, ts, value) " +
		"SELECT generation, series_id, ts, value FROM batch " +
		"WHERE EXISTS (SELECT 1 FROM sync_sessions WHERE upload_id = ? AND status = 'uploading' AND expires_at > ?) " +
		"ON CONFLICT(generation, series_id, ts) DO UPDATE SET value = excluded.value";
	return env.DB.prepare(sql).bind(...binds);
}

function forecastStatement(
	env: Env,
	generation: string,
	uploadId: string,
	now: number,
	rows: SyncChunkInput["forecasts"],
): D1PreparedStatement {
	const values = rows
		.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
		.join(", ");
	const binds: unknown[] = [];
	for (const row of rows) {
		binds.push(
			generation,
			row.series_id,
			row.ts,
			row.horizon,
			row.q10,
			row.q20,
			row.q30,
			row.q40,
			row.q50,
			row.q60,
			row.q70,
			row.q80,
			row.q90,
			row.model,
			row.generated_at,
		);
	}
	binds.push(uploadId, now);
	const sql =
		"WITH batch(generation, series_id, ts, horizon, q10, q20, q30, q40, q50, q60, q70, q80, q90, model, generated_at) AS (VALUES " +
		values +
		") INSERT INTO forecasts (generation, series_id, ts, horizon, q10, q20, q30, q40, q50, q60, q70, q80, q90, model, generated_at) " +
		"SELECT generation, series_id, ts, horizon, q10, q20, q30, q40, q50, q60, q70, q80, q90, model, generated_at FROM batch " +
		"WHERE EXISTS (SELECT 1 FROM sync_sessions WHERE upload_id = ? AND status = 'uploading' AND expires_at > ?) " +
		"ON CONFLICT(generation, series_id, ts) DO UPDATE SET " +
		"horizon = excluded.horizon, q10 = excluded.q10, q20 = excluded.q20, q30 = excluded.q30, q40 = excluded.q40, " +
		"q50 = excluded.q50, q60 = excluded.q60, q70 = excluded.q70, q80 = excluded.q80, q90 = excluded.q90, " +
		"model = excluded.model, generated_at = excluded.generated_at";
	return env.DB.prepare(sql).bind(...binds);
}

syncRoutes.post("/sync/chunk", async (c) => {
	if (!c.env.SYNC_TOKEN) {
		return c.json({ error: "server_misconfigured" }, 500);
	}
	if (!(await requireSyncAuth(c))) {
		return c.json({ error: "unauthorized" }, 401);
	}
	const limit = await rateLimitHit(
		c.env,
		`sync-chunk:${clientIp(c.req.raw)}`,
		600,
		60,
	);
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfter));
		return c.json({ error: "rate_limited" }, 429);
	}
	const limited = await readJson(c, MAX_CHUNK_BODY_BYTES);
	if (!limited.ok) {
		return c.json(
			{ error: limited.status === 413 ? "payload_too_large" : "invalid_json" },
			limited.status,
		);
	}
	if (
		typeof (limited.value as { upload_id?: unknown } | null)?.upload_id !==
		"string"
	) {
		return c.json(
			{ error: "invalid_chunk", error_description: "upload_id required" },
			400,
		);
	}
	const uploadId = (limited.value as { upload_id: string }).upload_id;

	const db = drizzle(c.env.DB);
	const [session] = await db
		.select()
		.from(syncSessions)
		.where(eq(syncSessions.uploadId, uploadId))
		.limit(1);
	if (session?.status !== "uploading") {
		return c.json({ error: "invalid_session" }, 409);
	}
	const now = Math.floor(Date.now() / 1000);
	if (session.expiresAt <= now) {
		return c.json({ error: "session_expired" }, 410);
	}

	const seriesRows = await db
		.select({ id: series.id })
		.from(series)
		.where(eq(series.generation, session.generation));
	const knownSeries = new Set(seriesRows.map((row) => row.id));
	let chunk: SyncChunkInput;
	try {
		chunk = parseChunkPayload(limited.value, knownSeries);
	} catch (error) {
		return c.json(
			{
				error: "invalid_chunk",
				error_description:
					error instanceof Error ? error.message : "Invalid chunk",
			},
			400,
		);
	}

	const statements: D1PreparedStatement[] = [];
	for (const part of chunked(chunk.observations, MAX_CHUNK_OBSERVATION_ROWS)) {
		statements.push(
			observationStatement(c.env, session.generation, uploadId, now, part),
		);
	}
	for (const part of chunked(chunk.forecasts, MAX_CHUNK_FORECAST_ROWS)) {
		statements.push(
			forecastStatement(c.env, session.generation, uploadId, now, part),
		);
	}

	try {
		const results = await c.env.DB.batch(statements);
		const changes = results.reduce(
			(total, result) => total + (result.meta.changes ?? 0),
			0,
		);
		if (changes === 0) {
			return c.json({ error: "invalid_session" }, 409);
		}
	} catch (error) {
		console.error("sync chunk failed", error);
		return c.json({ error: "sync_chunk_failed" }, 500);
	}

	return c.json({
		ok: true,
		accepted: {
			observations: chunk.observations.length,
			forecasts: chunk.forecasts.length,
		},
	});
});

syncRoutes.post("/sync/commit", async (c) => {
	if (!c.env.SYNC_TOKEN) {
		return c.json({ error: "server_misconfigured" }, 500);
	}
	if (!(await requireSyncAuth(c))) {
		return c.json({ error: "unauthorized" }, 401);
	}
	const limited = await readJson(c, 4096);
	if (!limited.ok) {
		return c.json({ error: "invalid_json" }, 400);
	}
	const uploadId =
		typeof (limited.value as { upload_id?: unknown } | null)?.upload_id ===
		"string"
			? (limited.value as { upload_id: string }).upload_id
			: "";
	if (!uploadId) return c.json({ error: "upload_id_required" }, 400);

	const db = drizzle(c.env.DB);
	const [session] = await db
		.select()
		.from(syncSessions)
		.where(eq(syncSessions.uploadId, uploadId))
		.limit(1);
	if (session?.status !== "uploading") {
		return c.json({ error: "invalid_session" }, 409);
	}
	const now = Math.floor(Date.now() / 1000);
	if (session.expiresAt <= now) {
		return c.json({ error: "session_expired" }, 410);
	}

	const counts = await c.env.DB.prepare(
		"SELECT (SELECT COUNT(*) FROM series WHERE generation = ?) AS series, " +
			"(SELECT COUNT(*) FROM observations WHERE generation = ?) AS observations, " +
			"(SELECT COUNT(*) FROM forecasts WHERE generation = ?) AS forecasts",
	)
		.bind(session.generation, session.generation, session.generation)
		.first<{ series: number; observations: number; forecasts: number }>();
	const received = {
		series: counts?.series ?? 0,
		observations: counts?.observations ?? 0,
		forecasts: counts?.forecasts ?? 0,
	};
	if (
		received.series !== session.expectedSeries ||
		received.observations !== session.expectedObservations ||
		received.forecasts !== session.expectedForecasts
	) {
		return c.json(
			{
				error: "incomplete_upload",
				received,
				expected: {
					series: session.expectedSeries,
					observations: session.expectedObservations,
					forecasts: session.expectedForecasts,
				},
			},
			409,
		);
	}

	const inconsistent = await c.env.DB.prepare(
		"SELECT series_id FROM forecasts WHERE generation = ? " +
			"GROUP BY series_id HAVING COUNT(DISTINCT model) > 1 OR COUNT(DISTINCT generated_at) > 1 LIMIT 1",
	)
		.bind(session.generation)
		.first<{ series_id: string }>();
	if (inconsistent) {
		return c.json(
			{
				error: "inconsistent_forecast_metadata",
				error_description: `Forecast model/generated_at berbeda untuk seri ${inconsistent.series_id}`,
			},
			409,
		);
	}

	const modelRows = await c.env.DB.prepare(
		"SELECT DISTINCT model FROM forecasts WHERE generation = ? ORDER BY model",
	)
		.bind(session.generation)
		.all<{ model: string }>();
	const models = (modelRows.results ?? []).map((row) => row.model);
	const model = models.length > 0 ? models.join(", ").slice(0, 500) : null;
	const forecastedRow = await c.env.DB.prepare(
		"SELECT COUNT(DISTINCT series_id) AS count FROM forecasts WHERE generation = ?",
	)
		.bind(session.generation)
		.first<{ count: number }>();
	const forecastedSeriesCount = forecastedRow?.count ?? 0;
	const syncedAt = new Date().toISOString();

	let results: D1Result[];
	try {
		results = await c.env.DB.batch([
			c.env.DB.prepare(
				"INSERT INTO sync_meta (id, active_generation, desktop_id, synced_at, snapshot_generated_at, series_count, observation_count, forecast_count, forecasted_series_count, model) " +
					"SELECT 1, ?, ?, ?, ?, ?, ?, ?, ?, ? " +
					"WHERE EXISTS (SELECT 1 FROM sync_sessions s WHERE s.upload_id = ? AND s.status = 'uploading' AND s.expires_at > ? " +
					"AND s.expected_series = (SELECT COUNT(*) FROM series WHERE generation = s.generation) " +
					"AND s.expected_observations = (SELECT COUNT(*) FROM observations WHERE generation = s.generation) " +
					"AND s.expected_forecasts = (SELECT COUNT(*) FROM forecasts WHERE generation = s.generation)) " +
					"ON CONFLICT(id) DO UPDATE SET " +
					"active_generation = excluded.active_generation, desktop_id = excluded.desktop_id, synced_at = excluded.synced_at, " +
					"snapshot_generated_at = excluded.snapshot_generated_at, series_count = excluded.series_count, " +
					"observation_count = excluded.observation_count, forecast_count = excluded.forecast_count, " +
					"forecasted_series_count = excluded.forecasted_series_count, model = excluded.model",
			).bind(
				session.generation,
				session.desktopId,
				syncedAt,
				session.snapshotGeneratedAt,
				received.series,
				received.observations,
				received.forecasts,
				forecastedSeriesCount,
				model,
				uploadId,
				now,
			),
			c.env.DB.prepare(
				"UPDATE sync_sessions SET status = 'committed' WHERE upload_id = ? AND status = 'uploading' " +
					"AND EXISTS (SELECT 1 FROM sync_meta WHERE id = 1 AND active_generation = ?)",
			).bind(uploadId, session.generation),
		]);
	} catch (error) {
		console.error("sync commit failed", error);
		return c.json({ error: "sync_commit_failed" }, 500);
	}
	if (
		(results[0]?.meta.changes ?? 0) !== 1 ||
		(results[1]?.meta.changes ?? 0) !== 1
	) {
		return c.json({ error: "invalid_session" }, 409);
	}

	return c.json({
		ok: true,
		synced_at: syncedAt,
		series: received.series,
		observations: received.observations,
		forecasts: received.forecasts,
		model,
	});
});

syncRoutes.post("/sync/abort", async (c) => {
	if (!c.env.SYNC_TOKEN) {
		return c.json({ error: "server_misconfigured" }, 500);
	}
	if (!(await requireSyncAuth(c))) {
		return c.json({ error: "unauthorized" }, 401);
	}
	const limited = await readJson(c, 4096);
	if (!limited.ok) return c.json({ error: "invalid_json" }, 400);
	const uploadId =
		typeof (limited.value as { upload_id?: unknown } | null)?.upload_id ===
		"string"
			? (limited.value as { upload_id: string }).upload_id
			: "";
	if (!uploadId) return c.json({ error: "upload_id_required" }, 400);
	const db = drizzle(c.env.DB);
	await db
		.update(syncSessions)
		.set({ status: "aborted" })
		.where(
			and(
				eq(syncSessions.uploadId, uploadId),
				eq(syncSessions.status, "uploading"),
			),
		);
	return c.json({ ok: true });
});

syncRoutes.get("/sku-watchlist", async (c) => {
	if (!c.env.SYNC_TOKEN) return c.json({ error: "server_misconfigured" }, 500);
	if (!(await requireSyncAuth(c))) return c.json({ error: "unauthorized" }, 401);
	const db = drizzle(c.env.DB);
	const [meta] = await db.select().from(syncMeta).where(eq(syncMeta.id, 1)).limit(1);
	if (!meta) return c.json({ items: [] });
	const rows = await db
		.select()
		.from(skuWatchlist)
		.where(eq(skuWatchlist.generation, meta.activeGeneration));
	return c.json({
		items: rows.map((row) => ({
			series_id: row.seriesId,
			title: row.title,
			unit: row.unit,
			url: row.url,
			category: row.category,
		})),
	});
});

syncRoutes.post("/tokens/revoke-all", async (c) => {
	if (!c.env.SYNC_TOKEN) {
		return c.json({ error: "server_misconfigured" }, 500);
	}
	if (!(await requireSyncAuth(c))) {
		return c.json({ error: "unauthorized" }, 401);
	}
	const results = await c.env.DB.batch([
		c.env.DB.prepare("UPDATE oauth_tokens SET revoked = 1 WHERE revoked = 0"),
		c.env.DB.prepare("UPDATE oauth_codes SET used = 1 WHERE used = 0"),
	]);
	return c.json({ ok: true, revoked: results[0]?.meta.changes ?? 0 });
});
