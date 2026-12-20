import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { type Context, Hono } from "hono";
import { forecasts, observations, series, skuWatchlist, syncMeta } from "./db/schema";
import { type AuthInfo, authenticateAccessToken } from "./oauth";
import { readLimitedBody } from "./security";
import type { Env } from "./types";
import { FREQUENCIES, type Frequency, LENSES, type Lens } from "./types";

const SERVER_NAME = "open-fmcg";
const SERVER_VERSION = "0.2.0";
const LATEST_PROTOCOL_VERSION = "2025-11-25";
const SUPPORTED_PROTOCOL_VERSIONS = [
	"2025-11-25",
	"2025-06-18",
	"2025-03-26",
	"2024-11-05",
];
const MAX_BATCH_ITEMS = 10;
const MAX_MCP_BODY_BYTES = 64 * 1024;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface JsonRpcError {
	code: number;
	message: string;
}

interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: unknown;
	result?: unknown;
	error?: JsonRpcError;
}

interface ToolPayload {
	[key: string]: unknown;
}

class ToolError extends Error {}

type McpContext = Context<{ Bindings: Env }>;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rpcError(id: unknown, code: number, message: string): JsonRpcResponse {
	return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function toolResult(payload: ToolPayload, isError = false) {
	return {
		content: [{ type: "text", text: JSON.stringify(payload) }],
		structuredContent: payload,
		isError,
	};
}

function toolError(message: string) {
	return toolResult({ error: message }, true);
}

function isValidDate(value: string): boolean {
	if (!DATE_RE.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return (
		!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
	);
}

function optionalDate(value: unknown, name: string): string | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	if (typeof value !== "string" || !isValidDate(value)) {
		throw new ToolError(`${name} must be a valid YYYY-MM-DD date`);
	}
	return value;
}

const TOOL_DEFINITIONS = [
	{
		name: "list_series",
		description:
			"List series available in the synced FMCG Indonesia snapshot with latest value, latest date, unit, source, updated_at and forecast point count. Lenses: A = food prices, macro, commodities & FX; B = IDX FMCG equities & quarterly financials; C = retail/marketplace SKU watchlist. Frequencies (daily, monthly, quarterly) are stored as separate series and must not be mixed in one analysis.",
		inputSchema: {
			type: "object",
			properties: {
				lens: { type: "string", enum: ["A", "B", "C"] },
				frequency: {
					type: "string",
					enum: ["daily", "monthly", "quarterly"],
				},
				query: {
					type: "string",
					description:
						"Case-insensitive substring filter on id, title, category or source",
				},
			},
			additionalProperties: false,
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			openWorldHint: false,
		},
	},
	{
		name: "get_series",
		description:
			"Read historical observations for one series in chronological order. Returns the series metadata and frequency; never mixes frequencies. Each element of points is a [ts, value] tuple where ts is YYYY-MM-DD (period start for monthly/quarterly series). When limit truncates the range, the most recent N points are returned in ascending order. In the cloud mirror, daily series retain the latest 365 observations per series, while monthly/quarterly history is complete.",
		inputSchema: {
			type: "object",
			properties: {
				series_id: { type: "string" },
				from: {
					type: "string",
					description: "Inclusive start date, YYYY-MM-DD",
				},
				to: { type: "string", description: "Inclusive end date, YYYY-MM-DD" },
				limit: {
					type: "integer",
					minimum: 1,
					maximum: 1000,
					description: "Most recent N points in the range (default 120)",
				},
			},
			required: ["series_id"],
			additionalProperties: false,
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			openWorldHint: false,
		},
	},
	{
		name: "get_forecast",
		description:
			"Get the latest TimesFM 3.0 ONNX quantile forecast for one series. Each point contains ts, horizon, and q10-q90 (median is q50). Also returns the series metadata, model, generated_at timestamp, and last_observation.",
		inputSchema: {
			type: "object",
			properties: {
				series_id: { type: "string" },
			},
			required: ["series_id"],
			additionalProperties: false,
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			openWorldHint: false,
		},
	},
	{
		name: "get_sync_status",
		description:
			"Get freshness metadata for the serverless snapshot: last desktop sync time, active generation, counts, forecast model, forecast coverage, and known model/mirror limitations.",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			openWorldHint: false,
		},
	},
	{
		name: "get_sku_watchlist",
		description: "List the synced SKU watchlist for lens C, including series id, title, unit, URL, and category.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
	},
	{
		name: "remove_sku_watchlist_item",
		description: "Remove an item from the synced SKU watchlist by series_id. The desktop app applies the removal on next startup or sync.",
		inputSchema: {
			type: "object",
			properties: { series_id: { type: "string" } },
			required: ["series_id"],
			additionalProperties: false,
		},
		annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
	},
	{
		name: "reset_sku_watchlist",
		description: "Remove all items from the synced SKU watchlist. The desktop app applies the clearing on next startup or sync.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
	},
	{
		name: "add_sku_watchlist_item",
		description: "Add a product URL to the synced SKU watchlist. The desktop app applies it on next startup or sync. Categories: makanan & minuman, kecantikan, kesehatan, ibu & bayi. Units: IDR/pcs, IDR/botol, IDR/pack, IDR/karton, IDR/kg, IDR/liter.",
		inputSchema: {
			type: "object",
			properties: {
				title: { type: "string", description: "Product name" },
				url: { type: "string", description: "Public product page URL" },
				unit: { type: "string" },
				category: { type: "string" },
			},
			required: ["title", "url", "unit", "category"],
			additionalProperties: false,
		},
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
	},
] as const;

type ToolName = (typeof TOOL_DEFINITIONS)[number]["name"];

async function activeGeneration(env: {
	DB: D1Database;
}): Promise<string | null> {
	const db = drizzle(env.DB);
	const [meta] = await db
		.select({ activeGeneration: syncMeta.activeGeneration })
		.from(syncMeta)
		.where(eq(syncMeta.id, 1))
		.limit(1);
	return meta?.activeGeneration ?? null;
}

async function runTool(
	env: { DB: D1Database },
	name: string,
	args: Record<string, unknown>,
): Promise<ReturnType<typeof toolResult>> {
	const db = drizzle(env.DB);
	const generation = await activeGeneration(env);

	switch (name as ToolName) {
		case "list_series": {
			const lens = args.lens;
			if (lens !== undefined && !LENSES.includes(lens as Lens)) {
				return toolError("lens must be one of A, B or C");
			}
			const frequency = args.frequency;
			if (
				frequency !== undefined &&
				!FREQUENCIES.includes(frequency as Frequency)
			) {
				return toolError("frequency must be daily, monthly or quarterly");
			}
			const query = args.query;
			if (query !== undefined && typeof query !== "string") {
				return toolError("query must be a string");
			}
			if (!generation) return toolResult({ count: 0, series: [] });

			const rows = await db
				.select({
					id: series.id,
					lens: series.lens,
					frequency: series.frequency,
					title: series.title,
					unit: series.unit,
					source: series.source,
					category: series.category,
					updated_at: series.updatedAt,
					latest_ts: sql<
						string | null
					>`(SELECT o.ts FROM observations o WHERE o.generation = ${series.generation} AND o.series_id = ${series.id} ORDER BY o.ts DESC LIMIT 1)`,
					latest_value: sql<
						number | null
					>`(SELECT o.value FROM observations o WHERE o.generation = ${series.generation} AND o.series_id = ${series.id} ORDER BY o.ts DESC LIMIT 1)`,
					forecast_points: sql<number>`(SELECT COUNT(*) FROM forecasts f WHERE f.generation = ${series.generation} AND f.series_id = ${series.id})`,
				})
				.from(series)
				.where(eq(series.generation, generation))
				.orderBy(series.lens, series.frequency, series.id);

			const needle =
				typeof query === "string" ? query.trim().toLowerCase() : "";
			const filtered = rows.filter((row) => {
				if (lens !== undefined && row.lens !== lens) return false;
				if (frequency !== undefined && row.frequency !== frequency) {
					return false;
				}
				if (!needle) return true;
				return [row.id, row.title, row.category, row.source]
					.join(" ")
					.toLowerCase()
					.includes(needle);
			});
			return toolResult({ count: filtered.length, series: filtered });
		}

		case "get_series": {
			const seriesId = args.series_id;
			if (typeof seriesId !== "string" || !seriesId) {
				return toolError("series_id is required");
			}
			let from: string | undefined;
			let to: string | undefined;
			try {
				from = optionalDate(args.from, "from");
				to = optionalDate(args.to, "to");
			} catch (error) {
				return toolError(
					error instanceof Error ? error.message : "Invalid date",
				);
			}
			const rawLimit = args.limit;
			let limit = 120;
			if (rawLimit !== undefined) {
				if (
					typeof rawLimit !== "number" ||
					!Number.isInteger(rawLimit) ||
					rawLimit < 1 ||
					rawLimit > 1000
				) {
					return toolError("limit must be an integer between 1 and 1000");
				}
				limit = rawLimit;
			}
			if (!generation) return toolError(`Unknown series_id: ${seriesId}`);

			const [meta] = await db
				.select({
					id: series.id,
					lens: series.lens,
					frequency: series.frequency,
					title: series.title,
					unit: series.unit,
					source: series.source,
					category: series.category,
					updated_at: series.updatedAt,
				})
				.from(series)
				.where(and(eq(series.generation, generation), eq(series.id, seriesId)))
				.limit(1);
			if (!meta) return toolError(`Unknown series_id: ${seriesId}`);

			const conditions = [
				eq(observations.generation, generation),
				eq(observations.seriesId, seriesId),
			];
			if (from) conditions.push(gte(observations.ts, from));
			if (to) conditions.push(lte(observations.ts, to));
			const points = await db
				.select({ ts: observations.ts, value: observations.value })
				.from(observations)
				.where(and(...conditions))
				.orderBy(desc(observations.ts))
				.limit(limit);
			points.reverse();
			return toolResult({
				series: meta,
				count: points.length,
				order: "ascending",
				points: points.map((point) => [point.ts, point.value]),
			});
		}

		case "get_forecast": {
			const seriesId = args.series_id;
			if (typeof seriesId !== "string" || !seriesId) {
				return toolError("series_id is required");
			}
			if (!generation) return toolError(`Unknown series_id: ${seriesId}`);
			const [meta] = await db
				.select({
					id: series.id,
					lens: series.lens,
					frequency: series.frequency,
					title: series.title,
					unit: series.unit,
					source: series.source,
					category: series.category,
					updated_at: series.updatedAt,
				})
				.from(series)
				.where(and(eq(series.generation, generation), eq(series.id, seriesId)))
				.limit(1);
			if (!meta) return toolError(`Unknown series_id: ${seriesId}`);

			const rows = await db
				.select()
				.from(forecasts)
				.where(
					and(
						eq(forecasts.generation, generation),
						eq(forecasts.seriesId, seriesId),
					),
				)
				.orderBy(forecasts.ts)
				.limit(1000);
			if (rows.length === 0) {
				return toolError(
					`No forecast stored for ${seriesId}. On the desktop run the local TimesFM sidecar (series need at least 128 observations) and push a new snapshot.`,
				);
			}
			const models = new Set(rows.map((row) => row.model));
			const generated = new Set(rows.map((row) => row.generatedAt));
			if (models.size !== 1 || generated.size !== 1) {
				return toolError(`Forecast metadata for ${seriesId} is inconsistent`);
			}
			const [lastObs] = await db
				.select({ ts: observations.ts, value: observations.value })
				.from(observations)
				.where(
					and(
						eq(observations.generation, generation),
						eq(observations.seriesId, seriesId),
					),
				)
				.orderBy(desc(observations.ts))
				.limit(1);
			const firstRow = rows[0];
			return toolResult({
				series: meta,
				model: firstRow.model,
				generated_at: firstRow.generatedAt,
				last_observation: lastObs ?? null,
				points: rows.map((row) => ({
					ts: row.ts,
					horizon: row.horizon,
					q10: row.q10,
					q20: row.q20,
					q30: row.q30,
					q40: row.q40,
					q50: row.q50,
					q60: row.q60,
					q70: row.q70,
					q80: row.q80,
					q90: row.q90,
				})),
			});
		}

		case "get_sync_status": {
			const [meta] = await db
				.select()
				.from(syncMeta)
				.where(eq(syncMeta.id, 1))
				.limit(1);
			return toolResult({
				synced: Boolean(meta),
				server_time: new Date().toISOString(),
				active_generation: meta?.activeGeneration ?? null,
				last_sync: meta
					? {
							desktop_id: meta.desktopId,
							synced_at: meta.syncedAt,
							snapshot_generated_at: meta.snapshotGeneratedAt,
							series_count: meta.seriesCount,
							observation_count: meta.observationCount,
							forecast_count: meta.forecastCount,
							forecasted_series_count: meta.forecastedSeriesCount,
							model: meta.model,
						}
					: null,
				tables: meta
					? {
							series: meta.seriesCount,
							observations: meta.observationCount,
							forecasts: meta.forecastCount,
						}
					: { series: 0, observations: 0, forecasts: 0 },
				forecast_coverage: meta
					? {
							series_total: meta.seriesCount,
							series_with_forecast: meta.forecastedSeriesCount,
							min_observations_required: 128,
						}
					: null,
				limitations: [
					"TimesFM 3.0 ONNX export accepts only the target series (no covariates); Indonesian calendar events are desktop annotations only.",
					"Forecasts require at least 128 observations per series; shorter series are historical-only.",
				],
				cloud_mirror:
					"Desktop pushes a compact mirror: latest 365 daily observations per series, full monthly/quarterly observations, and latest forecasts (limits: 300 series, 15000 observations, 4000 forecast points).",
			});
		}

		case "get_sku_watchlist": {
			if (!generation) return toolResult({ items: [] });
			const rows = await db
				.select()
				.from(skuWatchlist)
				.where(eq(skuWatchlist.generation, generation));
			return toolResult({
				items: rows.map((row) => ({
					series_id: row.seriesId,
					title: row.title,
					unit: row.unit,
					url: row.url,
					category: row.category,
				})),
			});
		}
		case "add_sku_watchlist_item": {
			if (!generation) return toolError("No synced snapshot yet. Push a snapshot from the desktop app first.");
			const title = typeof args.title === "string" ? args.title.trim() : "";
			const url = typeof args.url === "string" ? args.url.trim() : "";
			const unit = typeof args.unit === "string" ? args.unit.trim() : "";
			const category = typeof args.category === "string" ? args.category.trim() : "";
			if (!title || title.length > 160) return toolError("title is required and must be at most 160 characters");
			if (!/^https?:\/\/\S+$/i.test(url) || url.length > 1000) return toolError("url must start with http:// or https://");
			const units = ["IDR/pcs", "IDR/botol", "IDR/pack", "IDR/karton", "IDR/kg", "IDR/liter"];
			if (!units.includes(unit)) return toolError("unsupported unit");
			const categories = ["makanan & minuman", "kecantikan", "kesehatan", "ibu & bayi"];
			if (!categories.includes(category)) return toolError("unsupported category");
			const existing = await db
				.select()
				.from(skuWatchlist)
				.where(eq(skuWatchlist.generation, generation));
			if (existing.length >= 100) return toolError("SKU watchlist allows at most 100 items");
			if (existing.some((row) => row.url === url)) return toolError("product URL already exists in watchlist");
			const base = "c:sku:" + (title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "sku").slice(0, 48);
			let seriesId = base;
			let suffix = 2;
			while (existing.some((row) => row.seriesId === seriesId)) {
				seriesId = `${base}-${suffix}`;
				suffix += 1;
			}
			const item = { seriesId, title, unit, url, category };
			await db.insert(skuWatchlist).values({ generation, ...item });
			return toolResult({
				series_id: item.seriesId,
				title: item.title,
				unit: item.unit,
				url: item.url,
				category: item.category,
				count: existing.length + 1,
			});
		}
		case "remove_sku_watchlist_item": {
			if (!generation) return toolError("No synced snapshot yet.");
			const seriesId = typeof args.series_id === "string" ? args.series_id.trim() : "";
			if (!seriesId) return toolError("series_id is required");
			const existing = await db.select().from(skuWatchlist).where(eq(skuWatchlist.generation, generation));
			if (!existing.some((row) => row.seriesId === seriesId)) return toolError("SKU not found in watchlist");
			await db.delete(skuWatchlist).where(and(eq(skuWatchlist.generation, generation), eq(skuWatchlist.seriesId, seriesId)));
			return toolResult({ removed: seriesId, remaining: existing.length - 1 });
		}
		case "reset_sku_watchlist": {
			if (!generation) return toolError("No synced snapshot yet.");
			const existing = await db.select().from(skuWatchlist).where(eq(skuWatchlist.generation, generation));
			await db.delete(skuWatchlist).where(eq(skuWatchlist.generation, generation));
			return toolResult({ removed: existing.length, remaining: 0 });
		}
		default:
			throw new Error(`Unhandled tool: ${name}`);
	}
}

async function handleRpc(
	env: { DB: D1Database },
	raw: unknown,
	_auth: AuthInfo,
): Promise<JsonRpcResponse | null> {
	if (!isRecord(raw)) return rpcError(null, -32600, "Invalid Request");
	const id = raw.id;
	const hasId = "id" in raw;
	if (raw.jsonrpc !== "2.0" || typeof raw.method !== "string") {
		return rpcError(hasId ? id : null, -32600, "Invalid Request");
	}
	if (raw.method.startsWith("notifications/")) {
		return hasId
			? rpcError(id, -32600, "Notifications must not include an id")
			: null;
	}
	if (!hasId) return null;

	const params = isRecord(raw.params) ? raw.params : {};
	const method = raw.method;

	try {
		if (method === "initialize") {
			const requested = params.protocolVersion;
			const protocolVersion =
				typeof requested === "string" &&
				SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
					? requested
					: LATEST_PROTOCOL_VERSION;
			return {
				jsonrpc: "2.0",
				id: id ?? null,
				result: {
					protocolVersion,
					capabilities: { tools: { listChanged: false } },
					serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
					instructions:
						"Read-only access to the owner's FMCG Indonesia snapshot (3 lenses, separate daily/monthly/quarterly series). Start with list_series, then get_series or get_forecast, and check get_sync_status for freshness and coverage. Notes: the cloud mirror keeps the latest 365 daily observations per series plus full monthly/quarterly observations and latest forecasts; TimesFM ONNX forecasts require at least 128 observations and accept no covariates (Indonesian calendar events are annotation-only).",
				},
			};
		}

		if (method === "ping") {
			return { jsonrpc: "2.0", id: id ?? null, result: {} };
		}

		if (method === "tools/list") {
			return {
				jsonrpc: "2.0",
				id: id ?? null,
				result: { tools: TOOL_DEFINITIONS },
			};
		}

		if (method === "tools/call") {
			const name = params.name;
			if (typeof name !== "string" || !name) {
				return rpcError(id, -32602, "Invalid params: tool name is required");
			}
			if (!TOOL_DEFINITIONS.some((tool) => tool.name === name)) {
				return rpcError(id, -32602, `Unknown tool: ${name}`);
			}
			const args = isRecord(params.arguments) ? params.arguments : {};
			const result = await runTool(env, name, args);
			return { jsonrpc: "2.0", id: id ?? null, result };
		}

		return rpcError(id, -32601, `Method not found: ${method}`);
	} catch (error) {
		if (error instanceof ToolError) {
			return {
				jsonrpc: "2.0",
				id: id ?? null,
				result: toolError(error.message),
			};
		}
		console.error("MCP handler error", error);
		return rpcError(id, -32603, "Internal error");
	}
}

export const mcpRoutes = new Hono<{ Bindings: Env }>();

const BUILTIN_ALLOWED_ORIGINS = new Set([
	"https://chatgpt.com",
	"https://www.chatgpt.com",
	"https://chat.openai.com",
	"https://platform.openai.com",
]);

function isAllowedOrigin(c: McpContext, origin: string): boolean {
	const own = new URL(c.req.url);
	const selfOrigin = `${own.protocol}//${own.host}`;
	if (origin === selfOrigin || BUILTIN_ALLOWED_ORIGINS.has(origin)) return true;
	const configured = (c.env.ALLOWED_ORIGINS ?? "")
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);
	return configured.includes(origin);
}

function applyCors(c: McpContext, origin: string): void {
	c.header("Access-Control-Allow-Origin", origin);
	c.header("Vary", "Origin");
	c.header(
		"Access-Control-Allow-Headers",
		"Authorization, Content-Type, Accept, MCP-Protocol-Version",
	);
	c.header("Access-Control-Allow-Methods", "POST, OPTIONS");
	c.header(
		"Access-Control-Expose-Headers",
		"WWW-Authenticate, MCP-Protocol-Version",
	);
}

mcpRoutes.options("/mcp", (c) => {
	const origin = c.req.header("origin");
	if (!origin) {
		c.header("Allow", "POST, OPTIONS");
		return c.body(null, 204);
	}
	if (!isAllowedOrigin(c, origin)) {
		return c.json({ error: "forbidden_origin" }, 403);
	}
	applyCors(c, origin);
	c.header("Access-Control-Max-Age", "600");
	return c.body(null, 204);
});

mcpRoutes.post("/mcp", async (c) => {
	const origin = c.req.header("origin");
	if (origin) {
		if (!isAllowedOrigin(c, origin)) {
			return c.json({ error: "forbidden_origin" }, 403);
		}
		applyCors(c, origin);
	}
	const protocolHeader = c.req.header("mcp-protocol-version");
	if (protocolHeader && !SUPPORTED_PROTOCOL_VERSIONS.includes(protocolHeader)) {
		return c.json(
			{
				error: "unsupported_protocol_version",
				error_description: `Supported MCP-Protocol-Version values: ${SUPPORTED_PROTOCOL_VERSIONS.join(", ")}`,
			},
			400,
		);
	}
	if (protocolHeader) c.header("MCP-Protocol-Version", protocolHeader);

	const expectedResource = `${requestOrigin(c)}/mcp`;
	const auth = await authenticateAccessToken(
		c.env,
		c.req.raw,
		expectedResource,
	);
	if (!auth) {
		const hasBearer = Boolean(c.req.header("authorization"));
		c.header(
			"WWW-Authenticate",
			`Bearer${hasBearer ? ' error="invalid_token", error_description="Invalid or expired access token",' : ""} resource_metadata="${requestOrigin(c)}/.well-known/oauth-protected-resource/mcp"`,
		);
		return c.json(
			{
				error: "unauthorized",
				error_description: "A valid Bearer access token is required",
			},
			401,
		);
	}

	const limitedBody = await readLimitedBody(c.req.raw, MAX_MCP_BODY_BYTES);
	if (!limitedBody.ok) {
		return c.json(rpcError(null, -32600, "Request body too large"), 413);
	}
	let body: unknown;
	try {
		body = JSON.parse(limitedBody.text);
	} catch {
		return c.json(rpcError(null, -32700, "Parse error"), 400);
	}

	if (Array.isArray(body)) {
		if (body.length === 0) {
			return c.json(rpcError(null, -32600, "Invalid Request"), 400);
		}
		if (body.length > MAX_BATCH_ITEMS) {
			return c.json(
				rpcError(null, -32600, `Batch too large (max ${MAX_BATCH_ITEMS})`),
				400,
			);
		}
		const responses: JsonRpcResponse[] = [];
		for (const item of body as unknown[]) {
			const response = await handleRpc(c.env, item, auth);
			if (response) responses.push(response);
		}
		if (responses.length === 0) return c.body(null, 202);
		return c.json(responses);
	}

	const response = await handleRpc(c.env, body, auth);
	if (!response) return c.body(null, 202);
	return c.json(response);
});

mcpRoutes.on(["GET", "DELETE"], "/mcp", (c) => {
	const origin = c.req.header("origin");
	if (origin) {
		if (!isAllowedOrigin(c, origin)) {
			return c.json({ error: "forbidden_origin" }, 403);
		}
		applyCors(c, origin);
	}
	c.header("Allow", "POST, OPTIONS");
	return c.json(
		{
			error: "method_not_allowed",
			error_description: "Use POST for Streamable HTTP MCP",
		},
		405,
	);
});

function requestOrigin(c: McpContext): string {
	return (c.env.PUBLIC_BASE_URL ?? new URL(c.req.url).origin).replace(
		/\/+$/,
		"",
	);
}
