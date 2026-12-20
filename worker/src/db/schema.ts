import {
	index,
	integer,
	primaryKey,
	real,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";

export const syncMeta = sqliteTable("sync_meta", {
	id: integer("id").primaryKey(),
	activeGeneration: text("active_generation").notNull(),
	desktopId: text("desktop_id").notNull(),
	syncedAt: text("synced_at").notNull(),
	snapshotGeneratedAt: text("snapshot_generated_at").notNull(),
	seriesCount: integer("series_count").notNull(),
	observationCount: integer("observation_count").notNull(),
	forecastCount: integer("forecast_count").notNull(),
	forecastedSeriesCount: integer("forecasted_series_count")
		.notNull()
		.default(0),
	model: text("model"),
});

export const syncSessions = sqliteTable(
	"sync_sessions",
	{
		uploadId: text("upload_id").primaryKey(),
		generation: text("generation").notNull().unique(),
		desktopId: text("desktop_id").notNull(),
		snapshotGeneratedAt: text("snapshot_generated_at").notNull(),
		expectedSeries: integer("expected_series").notNull(),
		expectedObservations: integer("expected_observations").notNull(),
		expectedForecasts: integer("expected_forecasts").notNull(),
		startedAt: text("started_at").notNull(),
		expiresAt: integer("expires_at").notNull(),
		status: text("status").notNull(),
	},
	(table) => [index("sync_sessions_expires_idx").on(table.expiresAt)],
);

export const series = sqliteTable(
	"series",
	{
		generation: text("generation").notNull(),
		id: text("id").notNull(),
		lens: text("lens").notNull(),
		frequency: text("frequency").notNull(),
		title: text("title").notNull(),
		unit: text("unit").notNull(),
		source: text("source").notNull(),
		category: text("category").notNull().default(""),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.generation, table.id] })],
);

export const observations = sqliteTable(
	"observations",
	{
		generation: text("generation").notNull(),
		seriesId: text("series_id").notNull(),
		ts: text("ts").notNull(),
		value: real("value").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.generation, table.seriesId, table.ts] }),
	],
);

export const forecasts = sqliteTable(
	"forecasts",
	{
		generation: text("generation").notNull(),
		seriesId: text("series_id").notNull(),
		ts: text("ts").notNull(),
		horizon: integer("horizon").notNull(),
		q10: real("q10").notNull(),
		q20: real("q20").notNull(),
		q30: real("q30").notNull(),
		q40: real("q40").notNull(),
		q50: real("q50").notNull(),
		q60: real("q60").notNull(),
		q70: real("q70").notNull(),
		q80: real("q80").notNull(),
		q90: real("q90").notNull(),
		model: text("model").notNull(),
		generatedAt: text("generated_at").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.generation, table.seriesId, table.ts] }),
	],
);

export const oauthClients = sqliteTable("oauth_clients", {
	clientId: text("client_id").primaryKey(),
	clientSecretHash: text("client_secret_hash"),
	clientName: text("client_name").notNull(),
	redirectUris: text("redirect_uris").notNull(),
	createdAt: text("created_at").notNull(),
});

export const oauthCodes = sqliteTable(
	"oauth_codes",
	{
		codeHash: text("code_hash").primaryKey(),
		clientId: text("client_id").notNull(),
		redirectUri: text("redirect_uri").notNull(),
		codeChallenge: text("code_challenge").notNull(),
		scope: text("scope").notNull(),
		resource: text("resource").notNull(),
		familyId: text("family_id").notNull(),
		sessionExpiresAt: integer("session_expires_at").notNull(),
		expiresAt: integer("expires_at").notNull(),
		used: integer("used").notNull().default(0),
	},
	(table) => [index("oauth_codes_expires_idx").on(table.expiresAt)],
);

export const oauthTokens = sqliteTable(
	"oauth_tokens",
	{
		tokenHash: text("token_hash").primaryKey(),
		kind: text("kind").notNull(),
		familyId: text("family_id").notNull(),
		clientId: text("client_id").notNull(),
		scope: text("scope").notNull(),
		resource: text("resource").notNull(),
		expiresAt: integer("expires_at").notNull(),
		sessionExpiresAt: integer("session_expires_at").notNull(),
		revoked: integer("revoked").notNull().default(0),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		index("oauth_tokens_family_idx").on(table.familyId),
		index("oauth_tokens_expires_idx").on(table.expiresAt),
	],
);

export const rateLimits = sqliteTable("rate_limits", {
	key: text("key").primaryKey(),
	windowStart: integer("window_start").notNull(),
	hits: integer("hits").notNull(),
});

export const skuWatchlist = sqliteTable(
	"sku_watchlist",
	{
		generation: text("generation").notNull(),
		seriesId: text("series_id").notNull(),
		title: text("title").notNull(),
		unit: text("unit").notNull(),
		url: text("url").notNull(),
		category: text("category").notNull(),
	},
	(table) => [primaryKey({ columns: [table.generation, table.seriesId] })],
);
