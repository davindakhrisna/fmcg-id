import type { Env } from "./types";

const KEEP_GENERATIONS_SQL =
	"SELECT active_generation FROM sync_meta UNION SELECT generation FROM sync_sessions WHERE status = 'uploading' AND expires_at > ?";

export async function runScheduledCleanup(env: Pick<Env, "DB">): Promise<void> {
	const now = Math.floor(Date.now() / 1000);
	const unusedClientCutoff = new Date(
		Date.now() - 60 * 60 * 1000,
	).toISOString();
	await env.DB.batch([
		env.DB.prepare(
			"DELETE FROM oauth_tokens WHERE expires_at <= ? OR (revoked = 1 AND created_at <= ?)",
		).bind(now, now - 7 * 86_400),
		env.DB.prepare("DELETE FROM oauth_codes WHERE expires_at <= ?").bind(
			now - 3600,
		),
		env.DB.prepare("DELETE FROM rate_limits WHERE window_start <= ?").bind(
			now - 86_400,
		),
		env.DB.prepare("DELETE FROM sync_sessions WHERE expires_at <= ?").bind(now),
		env.DB.prepare(
			"DELETE FROM oauth_clients WHERE created_at <= ? " +
				"AND client_id NOT IN (SELECT DISTINCT client_id FROM oauth_tokens) " +
				"AND client_id NOT IN (SELECT DISTINCT client_id FROM oauth_codes)",
		).bind(unusedClientCutoff),
		env.DB.prepare(
			`DELETE FROM observations WHERE generation NOT IN (${KEEP_GENERATIONS_SQL})`,
		).bind(now),
		env.DB.prepare(
			`DELETE FROM forecasts WHERE generation NOT IN (${KEEP_GENERATIONS_SQL})`,
		).bind(now),
		env.DB.prepare(
			`DELETE FROM series WHERE generation NOT IN (${KEEP_GENERATIONS_SQL})`,
		).bind(now),
		env.DB.prepare(
			`DELETE FROM sku_watchlist WHERE generation NOT IN (${KEEP_GENERATIONS_SQL})`,
		).bind(now),
	]);
}
