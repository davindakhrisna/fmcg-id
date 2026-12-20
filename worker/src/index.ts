import { Hono } from "hono";
import { runScheduledCleanup } from "./cleanup";
import { mcpRoutes } from "./mcp";
import { oauthRoutes } from "./oauth";
import { syncRoutes } from "./sync";
import type { Env } from "./types";

const STATUS_ALLOWED_ORIGINS = new Set([
	"http://localhost:1420",
	"http://127.0.0.1:1420",
	"tauri://localhost",
	"http://tauri.localhost",
	"https://tauri.localhost",
]);

const app = new Hono<{ Bindings: Env }>();

app.use("/api/status", async (c, next) => {
	const origin = c.req.header("origin");
	const allowed = Boolean(origin && STATUS_ALLOWED_ORIGINS.has(origin));
	if (allowed && origin) {
		c.header("Access-Control-Allow-Origin", origin);
		c.header("Vary", "Origin");
	}
	if (c.req.method === "OPTIONS") {
		if (allowed) {
			c.header("Access-Control-Allow-Methods", "GET, OPTIONS");
			c.header("Access-Control-Allow-Headers", "Accept, Content-Type");
			c.header("Access-Control-Max-Age", "600");
			return c.body(null, 204);
		}
		return c.body(null, 403);
	}
	await next();
});

app.get("/", (c) =>
	c.json({
		name: "open-fmcg",
		status: "ok",
		version: "0.2.0",
		mcp_endpoint: "/mcp",
		sync_endpoint: "/api/sync/start",
	}),
);

app.route("/api", syncRoutes);
app.route("/", oauthRoutes);
app.route("/", mcpRoutes);

app.notFound((c) => c.json({ error: "not_found" }, 404));

app.onError((error, c) => {
	console.error("Unhandled worker error", error);
	if (c.req.path === "/mcp") {
		return c.json(
			{
				jsonrpc: "2.0",
				id: null,
				error: { code: -32603, message: "Internal error" },
			},
			500,
		);
	}
	return c.json({ error: "internal_error" }, 500);
});

export default {
	fetch: app.fetch,
	async scheduled(
		_controller: ScheduledController,
		env: Env,
		ctx: ExecutionContext,
	): Promise<void> {
		ctx.waitUntil(
			runScheduledCleanup(env).catch((error: unknown) => {
				console.error("Scheduled cleanup failed", error);
			}),
		);
	},
} satisfies ExportedHandler<Env>;
