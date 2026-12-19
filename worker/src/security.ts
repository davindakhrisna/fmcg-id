import type { Env } from "./types";

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function base64url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
}

export function randomToken(byteLength = 32): string {
	const bytes = new Uint8Array(byteLength);
	crypto.getRandomValues(bytes);
	return base64url(bytes);
}

export async function sha256Bytes(value: string): Promise<Uint8Array> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value),
	);
	return new Uint8Array(digest);
}

export async function sha256Hex(value: string): Promise<string> {
	const bytes = await sha256Bytes(value);
	return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
}

export async function sha256Base64url(value: string): Promise<string> {
	return base64url(await sha256Bytes(value));
}

export function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i += 1) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

export async function verifyBearerSecret(
	expected: string | undefined,
	request: Request,
): Promise<boolean> {
	if (!expected) return false;
	const header = request.headers.get("authorization") ?? "";
	const match = /^Bearer\s+(.+)$/i.exec(header.trim());
	if (!match) return false;
	const [expectedHash, providedHash] = await Promise.all([
		sha256Hex(expected),
		sha256Hex(match[1]),
	]);
	return timingSafeEqual(expectedHash, providedHash);
}

export function clientIp(request: Request): string {
	return request.headers.get("cf-connecting-ip")?.trim() || "local";
}

export interface RateLimitResult {
	allowed: boolean;
	retryAfter: number;
}

export async function rateLimitHit(
	env: Pick<Env, "DB">,
	key: string,
	limit: number,
	windowSeconds: number,
): Promise<RateLimitResult> {
	const now = Math.floor(Date.now() / 1000);
	const row = await env.DB.prepare(
		"INSERT INTO rate_limits (key, window_start, hits) VALUES (?, ?, 1) " +
			"ON CONFLICT(key) DO UPDATE SET " +
			"hits = CASE WHEN rate_limits.window_start <= ? THEN 1 ELSE rate_limits.hits + 1 END, " +
			"window_start = CASE WHEN rate_limits.window_start <= ? THEN excluded.window_start ELSE rate_limits.window_start END " +
			"RETURNING window_start, hits",
	)
		.bind(key, now, now - windowSeconds, now - windowSeconds)
		.first<{ window_start: number; hits: number }>();
	if (!row || row.hits <= limit) {
		return { allowed: true, retryAfter: 0 };
	}
	return {
		allowed: false,
		retryAfter: Math.max(1, row.window_start + windowSeconds - now),
	};
}

export async function rateLimitReset(
	env: Pick<Env, "DB">,
	key: string,
): Promise<void> {
	await env.DB.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
}

export type LimitedBody =
	| { ok: true; text: string }
	| { ok: false; status: 413 };

export async function readLimitedBody(
	request: Request,
	maxBytes: number,
): Promise<LimitedBody> {
	const header = request.headers.get("content-length");
	if (header && Number(header) > maxBytes) {
		return { ok: false, status: 413 };
	}
	const text = await request.text();
	if (new TextEncoder().encode(text).byteLength > maxBytes) {
		return { ok: false, status: 413 };
	}
	return { ok: true, text };
}
