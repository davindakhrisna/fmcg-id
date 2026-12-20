import { eq } from "drizzle-orm";
import { type DrizzleD1Database, drizzle } from "drizzle-orm/d1";
import { type Context, Hono } from "hono";
import { oauthClients, oauthCodes, oauthTokens } from "./db/schema";
import {
	asString,
	clientIp,
	isRecord,
	randomToken,
	rateLimitHit,
	rateLimitReset,
	readLimitedBody,
	sha256Base64url,
	sha256Hex,
	timingSafeEqual,
} from "./security";
import type { Env } from "./types";

const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const AUTH_CODE_TTL_SECONDS = 5 * 60;
const SCOPE = "mcp:read";
const LOGIN_LIMIT = 8;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const REGISTER_LIMIT = 20;
const REGISTER_WINDOW_SECONDS = 60 * 60;
const TOKEN_LIMIT = 300;
const TOKEN_WINDOW_SECONDS = 15 * 60;
const MAX_CLIENTS = 100;
const MAX_OAUTH_BODY_BYTES = 32 * 1024;

type Db = DrizzleD1Database;
type AppContext = Context<{ Bindings: Env }>;
type HtmlStatus = 200 | 400 | 401 | 403 | 413 | 429 | 500;
type Client = typeof oauthClients.$inferSelect;

interface AuthorizeParams {
	response_type: string;
	client_id: string;
	redirect_uri: string;
	code_challenge: string;
	code_challenge_method: string;
	state: string;
	scope: string;
	resource: string;
}

interface AuthorizeContext {
	clientName: string;
	clientId: string;
	clientCreatedAt: string;
	redirectUri: string;
	scope: string;
	resource: string;
	codeChallenge: string;
	state: string;
}

export interface AuthInfo {
	clientId: string;
	familyId: string;
	scope: string;
	resource: string;
}

interface TokenPair {
	access_token: string;
	token_type: "Bearer";
	expires_in: number;
	refresh_token: string;
	scope: string;
}

const HTML_SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
	[
		"Content-Security-Policy",
		"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
	],
	["X-Frame-Options", "DENY"],
	["X-Content-Type-Options", "nosniff"],
	["Referrer-Policy", "no-referrer"],
	["Cache-Control", "no-store"],
	["Pragma", "no-cache"],
];

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function requestOrigin(c: AppContext): string {
	return (c.env.PUBLIC_BASE_URL ?? new URL(c.req.url).origin).replace(
		/\/+$/,
		"",
	);
}

function canonicalResource(origin: string): string {
	return `${origin}/mcp`;
}

function normalizeResource(origin: string, value: string): string | null {
	if (!value) return canonicalResource(origin);
	const trimmed = value.replace(/\/+$/, "");
	if (trimmed === origin || trimmed === canonicalResource(origin)) {
		return canonicalResource(origin);
	}
	return null;
}

function readAuthorizeParams(input: Record<string, unknown>): AuthorizeParams {
	return {
		response_type: asString(input.response_type),
		client_id: asString(input.client_id),
		redirect_uri: asString(input.redirect_uri),
		code_challenge: asString(input.code_challenge),
		code_challenge_method: asString(input.code_challenge_method),
		state: asString(input.state),
		scope: asString(input.scope),
		resource: asString(input.resource),
	};
}

function htmlResponse(
	c: AppContext,
	body: string,
	status: HtmlStatus = 200,
): Response {
	for (const [name, value] of HTML_SECURITY_HEADERS) c.header(name, value);
	return c.html(body, status);
}

type OAuthLocale = "id" | "en";

const OAUTH_COPY = {
	id: {
		authorizeTitle: "Open FMCG: Otorisasi",
		heading: "Izinkan akses",
		access: (client: string, scope: string) =>
			`<strong>${escapeHtml(client)}</strong> meminta akses ke snapshot data FMCG Indonesia dan pengelolaan SKU Watchlist (scope <code>${scope}</code>).`,
		redirectLabel: "Kode otorisasi akan dikirim ke:",
		newClientWarning:
			"Aplikasi ini baru terdaftar. Pastikan kamu memang sedang menghubungkan klien MCP milikmu sendiri.",
		passwordLabel: "Owner password",
		approve: "Setujui akses",
		clientLabel: "Klien",
		errorHeading: "Permintaan tidak valid",
		errorBack:
			"Kembali ke aplikasi yang meminta otorisasi lalu ulangi proses koneksi.",
		rateLimitedAuthorize:
			"Terlalu banyak permintaan otorisasi. Coba lagi nanti.",
		originMismatch: "Origin tidak cocok dengan server",
		crossSite: "Permintaan lintas-situs ditolak",
		invalidBody: "Body permintaan tidak valid atau terlalu besar",
		tooManyAttempts:
			"Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.",
		wrongPassword: "Password salah. Coba lagi.",
	},
	en: {
		authorizeTitle: "Open FMCG: Authorize",
		heading: "Authorize access",
		access: (client: string, scope: string) =>
			`<strong>${escapeHtml(client)}</strong> requests access to the Indonesian FMCG data snapshot and SKU Watchlist management (scope <code>${scope}</code>).`,
		redirectLabel: "Authorization code will be sent to:",
		newClientWarning:
			"This app is newly registered. Make sure you are connecting your own MCP client.",
		passwordLabel: "Owner password",
		approve: "Approve access",
		clientLabel: "Client",
		errorHeading: "Invalid request",
		errorBack:
			"Go back to the app requesting authorization and try connecting again.",
		rateLimitedAuthorize:
			"Too many authorization requests. Try again later.",
		originMismatch: "Origin does not match the server",
		crossSite: "Cross-site request rejected",
		invalidBody: "Request body is invalid or too large",
		tooManyAttempts: "Too many attempts. Wait a few minutes and try again.",
		wrongPassword: "Wrong password. Try again.",
	},
} as const;

function parseExplicitLocale(value: unknown): OAuthLocale | null {
	if (typeof value !== "string") return null;
	const normalized = value.trim().toLowerCase();
	return normalized === "id" || normalized === "en" ? normalized : null;
}

function localeFromAcceptLanguage(header: string | undefined): OAuthLocale {
	if (!header) return "en";
	const entries = header
		.split(",")
		.map((part, index) => {
			const [rawLanguage, ...params] = part.trim().split(";");
			let quality = 1;
			for (const param of params) {
				const match = /^q=([0-9.]+)$/i.exec(param.trim());
				if (match) quality = Number(match[1]);
			}
			return {
				language: (rawLanguage ?? "").trim().toLowerCase(),
				quality: Number.isFinite(quality) ? quality : 0,
				index,
			};
		})
		.filter((entry) => entry.language && entry.quality > 0)
		.sort((a, b) => b.quality - a.quality || a.index - b.index);
	for (const entry of entries) {
		if (entry.language === "id" || entry.language.startsWith("id-")) {
			return "id";
		}
		if (entry.language === "en" || entry.language.startsWith("en-")) {
			return "en";
		}
	}
	return "en";
}

function resolveOAuthLocale(
	c: AppContext,
	body?: Record<string, unknown> | null,
): OAuthLocale {
	const explicit =
		parseExplicitLocale(c.req.query("lang")) ??
		parseExplicitLocale(body?.lang);
	if (explicit) return explicit;
	return localeFromAcceptLanguage(c.req.header("accept-language"));
}

function page(title: string, body: string, locale: OAuthLocale): string {
	return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: dark; --ink: #000000; --surface: #0a0a0a; --line: #262626; --line-soft: rgba(255, 255, 255, 0.1); --line-strong: #3d3d3d; --text: #ffffff; --text-2: #d4d4d4; --muted: #a3a3a3; --amber: #ffb000; --orange: #ff6b00; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--ink); color: var(--text); font: 13.5px/1.45 ui-sans-serif, system-ui, sans-serif; padding: 24px; }
main { width: 100%; max-width: 420px; padding: 28px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.topline { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.brand { font-size: 11px; letter-spacing: 0.01em; color: var(--amber); font-weight: 500; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.lang { display: flex; gap: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
.lang a { color: var(--muted); text-decoration: none; border-bottom: 1px solid transparent; padding-bottom: 2px; }
.lang a.active { color: var(--amber); border-bottom-color: var(--amber); }
.lang a:hover { color: var(--text); }
h1 { margin: 10px 0 8px; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 26px; font-weight: 600; line-height: 1.12; letter-spacing: -0.02em; color: var(--text); }
p { margin: 0 0 14px; color: var(--text-2); font-size: 13.5px; line-height: 1.45; }
strong { color: var(--text); }
.redirect { background: var(--surface); border: 1px solid var(--line); border-radius: 2px; padding: 10px 12px; margin-bottom: 14px; font-size: 11.5px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.redirect code { display: block; margin-top: 4px; color: var(--text); word-break: break-all; }
.warn { background: var(--surface); border-left: 2px solid var(--amber); color: var(--amber); padding: 8px 12px; margin-bottom: 14px; font-size: 12px; line-height: 1.45; }
label { display: block; font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); margin-bottom: 6px; }
input[type=password] { width: 100%; height: 34px; padding: 0 10px; border-radius: 2px; border: 1px solid var(--line-strong); background: var(--surface); color: var(--text); font: 12px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace; outline: none; }
input[type=password]:focus { border-color: var(--amber); outline: 2px solid var(--amber); outline-offset: 1px; }
button { margin-top: 14px; width: 100%; min-height: 34px; padding: 0 14px; border: 1px solid var(--amber); border-radius: 2px; background: var(--amber); color: #000000; font: 600 12.5px/1.2 ui-sans-serif, system-ui, sans-serif; cursor: pointer; }
button:hover { background: #ffc233; border-color: #ffc233; }
button:focus-visible { outline: 2px solid var(--amber); outline-offset: 2px; }
.error { background: var(--surface); border-left: 2px solid var(--orange); color: var(--orange); padding: 8px 12px; margin-bottom: 14px; font-size: 12.5px; line-height: 1.45; }
.meta { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--line-soft); font-size: 11px; line-height: 1.5; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
code { color: var(--text); word-break: break-all; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

function renderLoginPage(
	params: AuthorizeParams,
	ctx: AuthorizeContext,
	locale: OAuthLocale,
	error?: string,
): string {
	const copy = OAUTH_COPY[locale];
	const hidden = (
		[
			"response_type",
			"client_id",
			"redirect_uri",
			"code_challenge",
			"code_challenge_method",
			"state",
			"scope",
			"resource",
		] as const
	)
		.map(
			(name) =>
				`<input type="hidden" name="${name}" value="${escapeHtml(params[name])}">`,
		)
		.join("");
	const languageQuery = (value: OAuthLocale) => {
		const query = new URLSearchParams({
			response_type: params.response_type,
			client_id: params.client_id,
			redirect_uri: params.redirect_uri,
			code_challenge: params.code_challenge,
			code_challenge_method: params.code_challenge_method,
			state: params.state,
			scope: params.scope,
			resource: params.resource,
			lang: value,
		});
		return `/oauth/authorize?${query.toString()}`;
	};
	const createdMs = Date.parse(ctx.clientCreatedAt);
	const isNew =
		Number.isFinite(createdMs) && Date.now() - createdMs < 60 * 60 * 1000;
	return page(
		copy.authorizeTitle,
		`<div class="topline"><div class="brand">Open FMCG | Serverless MCP</div><div class="lang"><a href="${escapeHtml(languageQuery("id"))}"${locale === "id" ? ' class="active"' : ""}>ID</a><a href="${escapeHtml(languageQuery("en"))}"${locale === "en" ? ' class="active"' : ""}>EN</a></div></div>
<h1>${copy.heading}</h1>
<p>${copy.access(ctx.clientName, SCOPE)}</p>
<div class="redirect">${copy.redirectLabel}<code>${escapeHtml(ctx.redirectUri)}</code></div>
${isNew ? `<div class="warn">${copy.newClientWarning}</div>` : ""}
${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}
<form method="post" action="/oauth/authorize">
${hidden}
<input type="hidden" name="lang" value="${locale}">
<label for="password">${copy.passwordLabel}</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<button type="submit">${copy.approve}</button>
</form>
<div class="meta">${copy.clientLabel}: <code>${escapeHtml(ctx.clientId)}</code></div>`,
		locale,
	);
}

function renderErrorPage(
	error: string,
	description: string,
	locale: OAuthLocale,
): string {
	const copy = OAUTH_COPY[locale];
	return page(
		"Open FMCG: OAuth error",
		`<div class="brand">Open FMCG | OAuth</div>
<h1>${copy.errorHeading}</h1>
<div class="error"><strong>${escapeHtml(error)}</strong><br>${escapeHtml(description)}</div>
<p>${copy.errorBack}</p>`,
		locale,
	);
}

function tokenError(
	c: AppContext,
	error: string,
	description: string,
	status: 400 | 401 | 413 | 429 = 400,
): Response {
	c.header("Cache-Control", "no-store");
	c.header("Pragma", "no-cache");
	return c.json({ error, error_description: description }, status);
}

function tokenSuccess(c: AppContext, pair: TokenPair): Response {
	c.header("Cache-Control", "no-store");
	c.header("Pragma", "no-cache");
	return c.json(pair);
}

async function checkClientAndRedirect(
	db: Db,
	params: AuthorizeParams,
): Promise<
	| { ok: true; client: Client; redirects: string[] }
	| { ok: false; error: string; description: string }
> {
	if (!params.client_id) {
		return {
			ok: false,
			error: "invalid_request",
			description: "client_id is required",
		};
	}
	const [client] = await db
		.select()
		.from(oauthClients)
		.where(eq(oauthClients.clientId, params.client_id))
		.limit(1);
	if (!client) {
		return {
			ok: false,
			error: "invalid_client",
			description: "Unknown client_id",
		};
	}
	let redirects: string[] = [];
	try {
		const parsed: unknown = JSON.parse(client.redirectUris);
		if (Array.isArray(parsed)) {
			redirects = parsed.filter((item) => typeof item === "string");
		}
	} catch {
		redirects = [];
	}
	if (!params.redirect_uri || !redirects.includes(params.redirect_uri)) {
		return {
			ok: false,
			error: "invalid_redirect_uri",
			description: "redirect_uri is not registered for this client",
		};
	}
	return { ok: true, client, redirects };
}

function validateAuthorizeParams(
	origin: string,
	params: AuthorizeParams,
	client: Client,
):
	| { ok: true; ctx: AuthorizeContext }
	| { ok: false; error: string; description: string } {
	if (params.response_type !== "code") {
		return {
			ok: false,
			error: "unsupported_response_type",
			description: "response_type must be code",
		};
	}
	if (
		!params.code_challenge ||
		params.code_challenge_method !== "S256" ||
		params.code_challenge.length < 43
	) {
		return {
			ok: false,
			error: "invalid_request",
			description: "PKCE with code_challenge_method=S256 is required",
		};
	}
	const scopeTokens = params.scope.trim().split(/\s+/).filter(Boolean);
	if (scopeTokens.length === 0) scopeTokens.push(SCOPE);
	if (!scopeTokens.every((item) => item === SCOPE)) {
		return {
			ok: false,
			error: "invalid_scope",
			description: "Only the mcp:read scope is supported",
		};
	}
	const resource = normalizeResource(origin, params.resource);
	if (!resource) {
		return {
			ok: false,
			error: "invalid_target",
			description: "resource must identify this server",
		};
	}
	return {
		ok: true,
		ctx: {
			clientName: client.clientName,
			clientId: client.clientId,
			clientCreatedAt: client.createdAt,
			redirectUri: params.redirect_uri,
			scope: SCOPE,
			resource,
			codeChallenge: params.code_challenge,
			state: params.state,
		},
	};
}

function redirectWithOAuthError(
	c: AppContext,
	redirectUri: string,
	state: string,
	error: string,
	description: string,
): Response {
	const url = new URL(redirectUri);
	url.searchParams.set("error", error);
	url.searchParams.set("error_description", description);
	if (state) url.searchParams.set("state", state);
	c.header("Cache-Control", "no-store");
	return c.redirect(url.toString(), 302);
}

interface TokenPairCondition {
	sql: string;
	binds: unknown[];
}

async function buildTokenBatch(
	env: Env,
	params: {
		condition: TokenPairCondition;
		familyId: string;
		clientId: string;
		scope: string;
		resource: string;
		sessionExpiresAt: number;
	},
): Promise<{ pair: TokenPair; statements: D1PreparedStatement[] }> {
	const now = Math.floor(Date.now() / 1000);
	const accessToken = randomToken(32);
	const refreshToken = randomToken(32);
	const accessHash = await sha256Hex(accessToken);
	const refreshHash = await sha256Hex(refreshToken);
	const refreshExpiresAt = Math.min(
		params.sessionExpiresAt,
		now + REFRESH_TOKEN_TTL_SECONDS,
	);
	const insertAccess = env.DB.prepare(
		"INSERT INTO oauth_tokens (token_hash, kind, family_id, client_id, scope, resource, expires_at, session_expires_at, revoked, created_at) " +
			"SELECT ?, 'access', ?, ?, ?, ?, ?, ?, 0, ? WHERE " +
			params.condition.sql,
	).bind(
		accessHash,
		params.familyId,
		params.clientId,
		params.scope,
		params.resource,
		now + ACCESS_TOKEN_TTL_SECONDS,
		params.sessionExpiresAt,
		now,
		...params.condition.binds,
	);
	const insertRefresh = env.DB.prepare(
		"INSERT INTO oauth_tokens (token_hash, kind, family_id, client_id, scope, resource, expires_at, session_expires_at, revoked, created_at) " +
			"SELECT ?, 'refresh', ?, ?, ?, ?, ?, ?, 0, ? WHERE " +
			params.condition.sql,
	).bind(
		refreshHash,
		params.familyId,
		params.clientId,
		params.scope,
		params.resource,
		refreshExpiresAt,
		params.sessionExpiresAt,
		now,
		...params.condition.binds,
	);
	return {
		pair: {
			access_token: accessToken,
			token_type: "Bearer",
			expires_in: ACCESS_TOKEN_TTL_SECONDS,
			refresh_token: refreshToken,
			scope: params.scope,
		},
		statements: [insertAccess, insertRefresh],
	};
}

type ParsedBody =
	| { ok: true; body: Record<string, unknown> }
	| { ok: false; status: 400 | 413 };

async function parseFormOrJson(request: Request): Promise<ParsedBody> {
	const limited = await readLimitedBody(request, MAX_OAUTH_BODY_BYTES);
	if (!limited.ok) return { ok: false, status: limited.status };
	const contentType = request.headers.get("content-type") ?? "";
	if (contentType.includes("application/json")) {
		try {
			const parsed: unknown = JSON.parse(limited.text);
			if (!isRecord(parsed)) return { ok: false, status: 400 };
			return { ok: true, body: parsed };
		} catch {
			return { ok: false, status: 400 };
		}
	}
	const record: Record<string, unknown> = {};
	for (const [key, value] of new URLSearchParams(limited.text)) {
		record[key] = value;
	}
	return { ok: true, body: record };
}

async function revokeFamily(env: Env, familyId: string): Promise<void> {
	await env.DB.batch([
		env.DB.prepare(
			"UPDATE oauth_tokens SET revoked = 1 WHERE family_id = ?",
		).bind(familyId),
		env.DB.prepare(
			"UPDATE oauth_codes SET used = 1 WHERE family_id = ? AND used = 0",
		).bind(familyId),
	]);
}

export async function authenticateAccessToken(
	env: Env,
	request: Request,
	expectedResource: string,
): Promise<AuthInfo | null> {
	const header = request.headers.get("authorization") ?? "";
	const match = /^Bearer\s+(.+)$/i.exec(header.trim());
	if (!match) return null;
	const db = drizzle(env.DB);
	const [row] = await db
		.select()
		.from(oauthTokens)
		.where(eq(oauthTokens.tokenHash, await sha256Hex(match[1])))
		.limit(1);
	if (!row) return null;
	const now = Math.floor(Date.now() / 1000);
	if (
		row.kind !== "access" ||
		row.revoked !== 0 ||
		row.expiresAt <= now ||
		row.sessionExpiresAt <= now ||
		row.resource !== expectedResource ||
		row.scope !== SCOPE
	) {
		return null;
	}
	return {
		clientId: row.clientId,
		familyId: row.familyId,
		scope: row.scope,
		resource: row.resource,
	};
}

export const oauthRoutes = new Hono<{ Bindings: Env }>();

oauthRoutes.get("/.well-known/oauth-protected-resource", (c) => {
	const origin = requestOrigin(c);
	c.header("Cache-Control", "no-store");
	return c.json({
		resource: canonicalResource(origin),
		authorization_servers: [origin],
		bearer_methods_supported: ["header"],
		scopes_supported: [SCOPE],
		resource_name: "Open FMCG snapshot and SKU watchlist",
	});
});

oauthRoutes.get("/.well-known/oauth-protected-resource/mcp", (c) => {
	const origin = requestOrigin(c);
	c.header("Cache-Control", "no-store");
	return c.json({
		resource: canonicalResource(origin),
		authorization_servers: [origin],
		bearer_methods_supported: ["header"],
		scopes_supported: [SCOPE],
		resource_name: "Open FMCG snapshot and SKU watchlist",
	});
});

oauthRoutes.get("/.well-known/oauth-authorization-server", (c) => {
	const origin = requestOrigin(c);
	c.header("Cache-Control", "no-store");
	return c.json({
		issuer: origin,
		authorization_endpoint: `${origin}/oauth/authorize`,
		token_endpoint: `${origin}/oauth/token`,
		revocation_endpoint: `${origin}/oauth/revoke`,
		registration_endpoint: `${origin}/oauth/register`,
		response_types_supported: ["code"],
		grant_types_supported: ["authorization_code", "refresh_token"],
		code_challenge_methods_supported: ["S256"],
		token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
		scopes_supported: [SCOPE],
	});
});

oauthRoutes.post("/oauth/register", async (c) => {
	const limited = await rateLimitHit(
		c.env,
		`register:${clientIp(c.req.raw)}`,
		REGISTER_LIMIT,
		REGISTER_WINDOW_SECONDS,
	);
	if (!limited.allowed) {
		c.header("Retry-After", String(limited.retryAfter));
		return c.json(
			{
				error: "too_many_requests",
				error_description: "Terlalu banyak registrasi klien. Coba lagi nanti.",
			},
			429,
		);
	}
	const limitedBody = await readLimitedBody(c.req.raw, MAX_OAUTH_BODY_BYTES);
	if (!limitedBody.ok) {
		return c.json(
			{
				error: "invalid_client_metadata",
				error_description: "Body too large",
			},
			413,
		);
	}
	let body: unknown;
	try {
		body = JSON.parse(limitedBody.text);
	} catch {
		return c.json(
			{
				error: "invalid_client_metadata",
				error_description: "Body must be JSON",
			},
			400,
		);
	}
	if (!isRecord(body)) {
		return c.json(
			{
				error: "invalid_client_metadata",
				error_description: "Body must be a JSON object",
			},
			400,
		);
	}
	if (body.client_name !== undefined && typeof body.client_name !== "string") {
		return c.json(
			{
				error: "invalid_client_metadata",
				error_description: "client_name must be a string",
			},
			400,
		);
	}
	if (
		Array.isArray(body.grant_types) &&
		!body.grant_types.includes("authorization_code")
	) {
		return c.json(
			{
				error: "invalid_client_metadata",
				error_description: "authorization_code grant must be allowed",
			},
			400,
		);
	}
	if (
		Array.isArray(body.response_types) &&
		!body.response_types.includes("code")
	) {
		return c.json(
			{
				error: "invalid_client_metadata",
				error_description: "code response_type must be allowed",
			},
			400,
		);
	}

	const rawRedirects = body.redirect_uris;
	if (
		!Array.isArray(rawRedirects) ||
		rawRedirects.length === 0 ||
		rawRedirects.length > 10
	) {
		return c.json(
			{
				error: "invalid_redirect_uri",
				error_description: "redirect_uris must contain 1 to 10 URIs",
			},
			400,
		);
	}
	const redirectUris: string[] = [];
	for (const candidate of rawRedirects) {
		if (typeof candidate !== "string") {
			return c.json(
				{
					error: "invalid_redirect_uri",
					error_description: "Every redirect URI must be a string",
				},
				400,
			);
		}
		let url: URL;
		try {
			url = new URL(candidate);
		} catch {
			return c.json(
				{
					error: "invalid_redirect_uri",
					error_description: `Invalid redirect URI: ${candidate}`,
				},
				400,
			);
		}
		const localHost = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(
			url.hostname,
		);
		if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
			return c.json(
				{
					error: "invalid_redirect_uri",
					error_description:
						"Redirect URIs must use https, or http on localhost",
				},
				400,
			);
		}
		if (url.hash) {
			return c.json(
				{
					error: "invalid_redirect_uri",
					error_description: "Redirect URIs must not contain fragments",
				},
				400,
			);
		}
		redirectUris.push(candidate);
	}

	const authMethod =
		typeof body.token_endpoint_auth_method === "string"
			? body.token_endpoint_auth_method
			: "none";
	if (authMethod !== "none" && authMethod !== "client_secret_post") {
		return c.json(
			{
				error: "invalid_client_metadata",
				error_description:
					"token_endpoint_auth_method must be none or client_secret_post",
			},
			400,
		);
	}
	const trimmedName =
		typeof body.client_name === "string" ? body.client_name.trim() : "";
	if (trimmedName.length > 120) {
		return c.json(
			{
				error: "invalid_client_metadata",
				error_description: "client_name is too long",
			},
			400,
		);
	}
	const clientName = trimmedName || "MCP Client";

	const nowSeconds = Math.floor(Date.now() / 1000);
	const clientId = `mcp_${randomToken(16)}`;
	const clientSecret =
		authMethod === "client_secret_post" ? randomToken(32) : null;
	const clientSecretHash = clientSecret ? await sha256Hex(clientSecret) : null;
	const staleCutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
	const clientResults = await c.env.DB.batch([
		c.env.DB.prepare(
			"DELETE FROM oauth_clients WHERE created_at <= ? " +
				"AND client_id NOT IN (SELECT DISTINCT client_id FROM oauth_tokens) " +
				"AND client_id NOT IN (SELECT DISTINCT client_id FROM oauth_codes)",
		).bind(staleCutoff),
		c.env.DB.prepare(
			"INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris, created_at) " +
				"SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM oauth_clients) < ?",
		).bind(
			clientId,
			clientSecretHash,
			clientName,
			JSON.stringify(redirectUris),
			new Date(nowSeconds * 1000).toISOString(),
			MAX_CLIENTS,
		),
	]);
	if ((clientResults[1]?.meta.changes ?? 0) !== 1) {
		return c.json(
			{
				error: "temporarily_unavailable",
				error_description:
					"Batas jumlah klien terdaftar tercapai. Coba lagi beberapa saat lagi.",
			},
			429,
		);
	}

	const response: Record<string, unknown> = {
		client_id: clientId,
		client_id_issued_at: nowSeconds,
		client_name: clientName,
		redirect_uris: redirectUris,
		token_endpoint_auth_method: authMethod,
		grant_types: ["authorization_code", "refresh_token"],
		response_types: ["code"],
	};
	if (clientSecret) {
		response.client_secret = clientSecret;
		response.client_secret_expires_at = 0;
	}
	c.header("Cache-Control", "no-store");
	return c.json(response, 201);
});

oauthRoutes.get("/oauth/authorize", async (c) => {
	const locale = resolveOAuthLocale(c);
	const limit = await rateLimitHit(
		c.env,
		`authorize-get:${clientIp(c.req.raw)}`,
		120,
		300,
	);
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfter));
		return htmlResponse(
			c,
			renderErrorPage(
				"too_many_requests",
				OAUTH_COPY[locale].rateLimitedAuthorize,
				locale,
			),
			429,
		);
	}
	const params = readAuthorizeParams(c.req.query());
	const origin = requestOrigin(c);
	const db = drizzle(c.env.DB);
	const clientResult = await checkClientAndRedirect(db, params);
	if (!clientResult.ok) {
		return htmlResponse(
			c,
			renderErrorPage(clientResult.error, clientResult.description, locale),
			400,
		);
	}
	const validated = validateAuthorizeParams(
		origin,
		params,
		clientResult.client,
	);
	if (!validated.ok) {
		return redirectWithOAuthError(
			c,
			params.redirect_uri,
			params.state,
			validated.error,
			validated.description,
		);
	}
	return htmlResponse(c, renderLoginPage(params, validated.ctx, locale));
});

oauthRoutes.post("/oauth/authorize", async (c) => {
	const initialLocale = resolveOAuthLocale(c);
	const limit = await rateLimitHit(
		c.env,
		`authorize-post:${clientIp(c.req.raw)}`,
		60,
		60,
	);
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfter));
		return htmlResponse(
			c,
			renderErrorPage(
				"too_many_requests",
				OAUTH_COPY[initialLocale].rateLimitedAuthorize,
				initialLocale,
			),
			429,
		);
	}
	const origin = requestOrigin(c);
	const requestOriginHeader = c.req.header("origin");
	if (requestOriginHeader && requestOriginHeader !== origin) {
		return htmlResponse(
			c,
			renderErrorPage(
				"invalid_request",
				OAUTH_COPY[initialLocale].originMismatch,
				initialLocale,
			),
			403,
		);
	}
	const fetchSite = c.req.header("sec-fetch-site");
	if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
		return htmlResponse(
			c,
			renderErrorPage(
				"invalid_request",
				OAUTH_COPY[initialLocale].crossSite,
				initialLocale,
			),
			403,
		);
	}

	const parsed = await parseFormOrJson(c.req.raw);
	if (!parsed.ok) {
		return htmlResponse(
			c,
			renderErrorPage(
				parsed.status === 413 ? "payload_too_large" : "invalid_request",
				OAUTH_COPY[initialLocale].invalidBody,
				initialLocale,
			),
			parsed.status === 413 ? 413 : 400,
		);
	}
	const body = parsed.body;
	const locale = resolveOAuthLocale(c, body);
	const params = readAuthorizeParams(body);
	const db = drizzle(c.env.DB);
	const clientResult = await checkClientAndRedirect(db, params);
	if (!clientResult.ok) {
		return htmlResponse(
			c,
			renderErrorPage(clientResult.error, clientResult.description, locale),
			400,
		);
	}
	const validated = validateAuthorizeParams(
		origin,
		params,
		clientResult.client,
	);
	if (!validated.ok) {
		return redirectWithOAuthError(
			c,
			params.redirect_uri,
			params.state,
			validated.error,
			validated.description,
		);
	}
	const ctx = validated.ctx;

	const expected = c.env.OWNER_PASSWORD;
	if (!expected) {
		return htmlResponse(
			c,
			renderErrorPage(
				"server_error",
				"OWNER_PASSWORD secret is not configured on the Worker",
				locale,
			),
			500,
		);
	}

	const ip = clientIp(c.req.raw);
	const rateKey = `login:${ip}`;
	const loginLimit = await rateLimitHit(
		c.env,
		rateKey,
		LOGIN_LIMIT,
		LOGIN_WINDOW_SECONDS,
	);
	if (!loginLimit.allowed) {
		c.header("Retry-After", String(loginLimit.retryAfter));
		return htmlResponse(
			c,
			renderLoginPage(
				params,
				ctx,
				locale,
				OAUTH_COPY[locale].tooManyAttempts,
			),
			429,
		);
	}

	const provided = asString(body.password);
	const [expectedHash, providedHash] = await Promise.all([
		sha256Hex(expected),
		sha256Hex(provided),
	]);
	if (!timingSafeEqual(expectedHash, providedHash)) {
		return htmlResponse(
			c,
			renderLoginPage(params, ctx, locale, OAUTH_COPY[locale].wrongPassword),
			401,
		);
	}
	await rateLimitReset(c.env, rateKey);

	const code = randomToken(32);
	const now = Math.floor(Date.now() / 1000);
	await db.insert(oauthCodes).values({
		codeHash: await sha256Hex(code),
		clientId: params.client_id,
		redirectUri: ctx.redirectUri,
		codeChallenge: ctx.codeChallenge,
		scope: ctx.scope,
		resource: ctx.resource,
		familyId: `fam_${randomToken(16)}`,
		sessionExpiresAt: now + SESSION_TTL_SECONDS,
		expiresAt: now + AUTH_CODE_TTL_SECONDS,
		used: 0,
	});
	const redirect = new URL(ctx.redirectUri);
	redirect.searchParams.set("code", code);
	if (ctx.state) redirect.searchParams.set("state", ctx.state);
	c.header("Cache-Control", "no-store");
	return c.redirect(redirect.toString(), 302);
});

oauthRoutes.post("/oauth/token", async (c) => {
	const limited = await rateLimitHit(
		c.env,
		`token:${clientIp(c.req.raw)}`,
		TOKEN_LIMIT,
		TOKEN_WINDOW_SECONDS,
	);
	if (!limited.allowed) {
		c.header("Retry-After", String(limited.retryAfter));
		return tokenError(
			c,
			"too_many_requests",
			"Terlalu banyak permintaan token. Coba lagi nanti.",
			429,
		);
	}
	const parsedBody = await parseFormOrJson(c.req.raw);
	if (!parsedBody.ok) {
		return parsedBody.status === 413
			? tokenError(c, "payload_too_large", "Body too large", 413)
			: tokenError(c, "invalid_request", "Body must be valid form or JSON");
	}
	const body = parsedBody.body;
	const clientId = asString(body.client_id);
	const grantType = asString(body.grant_type);
	if (!clientId) {
		return tokenError(c, "invalid_client", "client_id is required", 401);
	}

	const db = drizzle(c.env.DB);
	const [client] = await db
		.select()
		.from(oauthClients)
		.where(eq(oauthClients.clientId, clientId))
		.limit(1);
	if (!client) return tokenError(c, "invalid_client", "Unknown client", 401);
	if (client.clientSecretHash) {
		const provided = asString(body.client_secret);
		const hash = provided ? await sha256Hex(provided) : "";
		if (!timingSafeEqual(client.clientSecretHash, hash)) {
			return tokenError(c, "invalid_client", "Invalid client_secret", 401);
		}
	}
	const origin = requestOrigin(c);

	if (grantType === "authorization_code") {
		const code = asString(body.code);
		const redirectUri = asString(body.redirect_uri);
		const verifier = asString(body.code_verifier);
		if (
			!code ||
			!redirectUri ||
			verifier.length < 43 ||
			verifier.length > 128
		) {
			return tokenError(
				c,
				"invalid_request",
				"code, redirect_uri and a valid code_verifier are required",
			);
		}
		const codeHash = await sha256Hex(code);
		const [row] = await db
			.select()
			.from(oauthCodes)
			.where(eq(oauthCodes.codeHash, codeHash))
			.limit(1);
		const now = Math.floor(Date.now() / 1000);
		if (!row) {
			return tokenError(c, "invalid_grant", "Authorization code is not valid");
		}
		if (row.used !== 0) {
			await revokeFamily(c.env, row.familyId);
			return tokenError(
				c,
				"invalid_grant",
				"Authorization code was already used",
			);
		}
		if (
			row.expiresAt <= now ||
			row.clientId !== clientId ||
			row.redirectUri !== redirectUri ||
			row.sessionExpiresAt <= now
		) {
			return tokenError(c, "invalid_grant", "Authorization code is not valid");
		}
		const computedChallenge = await sha256Base64url(verifier);
		if (!timingSafeEqual(row.codeChallenge, computedChallenge)) {
			return tokenError(c, "invalid_grant", "PKCE verification failed");
		}
		const resourceParam = asString(body.resource);
		if (resourceParam) {
			const requested = normalizeResource(origin, resourceParam);
			if (!requested || requested !== row.resource) {
				return tokenError(
					c,
					"invalid_target",
					"resource does not match the authorization request",
				);
			}
		} else if (row.resource !== canonicalResource(origin)) {
			return tokenError(
				c,
				"invalid_target",
				"Authorization code was issued for another resource",
			);
		}

		const built = await buildTokenBatch(c.env, {
			condition: {
				sql: "EXISTS (SELECT 1 FROM oauth_codes WHERE code_hash = ? AND used = 0 AND expires_at > ? AND client_id = ? AND redirect_uri = ?)",
				binds: [codeHash, now, clientId, redirectUri],
			},
			familyId: row.familyId,
			clientId,
			scope: row.scope,
			resource: row.resource,
			sessionExpiresAt: row.sessionExpiresAt,
		});
		const results = await c.env.DB.batch([
			...built.statements,
			c.env.DB.prepare(
				"UPDATE oauth_codes SET used = 1 WHERE code_hash = ? AND used = 0 AND expires_at > ?",
			).bind(codeHash, now),
		]);
		if (
			(results[0]?.meta.changes ?? 0) !== 1 ||
			(results[1]?.meta.changes ?? 0) !== 1 ||
			(results[2]?.meta.changes ?? 0) !== 1
		) {
			return tokenError(c, "invalid_grant", "Authorization code is not valid");
		}
		return tokenSuccess(c, built.pair);
	}

	if (grantType === "refresh_token") {
		const refreshToken = asString(body.refresh_token);
		if (!refreshToken) {
			return tokenError(c, "invalid_request", "refresh_token is required");
		}
		const tokenHash = await sha256Hex(refreshToken);
		const [row] = await db
			.select()
			.from(oauthTokens)
			.where(eq(oauthTokens.tokenHash, tokenHash))
			.limit(1);
		const now = Math.floor(Date.now() / 1000);
		if (!row || row.kind !== "refresh" || row.clientId !== clientId) {
			return tokenError(c, "invalid_grant", "Refresh token is not valid");
		}
		if (row.revoked !== 0) {
			await revokeFamily(c.env, row.familyId);
			return tokenError(
				c,
				"invalid_grant",
				"Refresh token reuse detected; session revoked",
			);
		}
		if (row.expiresAt <= now || row.sessionExpiresAt <= now) {
			return tokenError(c, "invalid_grant", "Refresh token is not valid");
		}
		if (row.resource !== canonicalResource(origin)) {
			return tokenError(
				c,
				"invalid_target",
				"Refresh token was issued for another resource",
			);
		}
		const resourceParam = asString(body.resource);
		if (resourceParam) {
			const requested = normalizeResource(origin, resourceParam);
			if (!requested || requested !== row.resource) {
				return tokenError(
					c,
					"invalid_target",
					"resource does not match the granted token",
				);
			}
		}

		const built = await buildTokenBatch(c.env, {
			condition: {
				sql: "EXISTS (SELECT 1 FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh' AND revoked = 0 AND expires_at > ? AND session_expires_at > ? AND client_id = ?)",
				binds: [tokenHash, now, now, clientId],
			},
			familyId: row.familyId,
			clientId,
			scope: row.scope,
			resource: row.resource,
			sessionExpiresAt: row.sessionExpiresAt,
		});
		const results = await c.env.DB.batch([
			...built.statements,
			c.env.DB.prepare(
				"UPDATE oauth_tokens SET revoked = 1 WHERE token_hash = ? AND kind = 'refresh' AND revoked = 0",
			).bind(tokenHash),
		]);
		if (
			(results[0]?.meta.changes ?? 0) !== 1 ||
			(results[1]?.meta.changes ?? 0) !== 1 ||
			(results[2]?.meta.changes ?? 0) !== 1
		) {
			return tokenError(c, "invalid_grant", "Refresh token is not valid");
		}
		return tokenSuccess(c, built.pair);
	}

	return tokenError(
		c,
		"unsupported_grant_type",
		"grant_type must be authorization_code or refresh_token",
	);
});

oauthRoutes.post("/oauth/revoke", async (c) => {
	const limit = await rateLimitHit(
		c.env,
		`revoke:${clientIp(c.req.raw)}`,
		120,
		900,
	);
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfter));
		return c.json({ error: "too_many_requests" }, 429);
	}
	const parsedBody = await parseFormOrJson(c.req.raw);
	c.header("Cache-Control", "no-store");
	if (!parsedBody.ok) {
		return parsedBody.status === 413
			? c.json({ error: "payload_too_large" }, 413)
			: c.json({ error: "invalid_request" }, 400);
	}
	const token = asString(parsedBody.body.token);
	if (!token) return c.body(null, 200);
	const tokenHash = await sha256Hex(token);
	const row = await c.env.DB.prepare(
		"SELECT kind, family_id FROM oauth_tokens WHERE token_hash = ?",
	)
		.bind(tokenHash)
		.first<{ kind: string; family_id: string }>();
	if (row) {
		if (row.kind === "refresh") {
			await revokeFamily(c.env, row.family_id);
		} else {
			await c.env.DB.prepare(
				"UPDATE oauth_tokens SET revoked = 1 WHERE token_hash = ?",
			)
				.bind(tokenHash)
				.run();
		}
	}
	return c.body(null, 200);
});
