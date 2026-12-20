import { backendMessages } from "./backend-messages";
import type { Locale } from "./i18n";

export const BACKEND_ERROR_PREFIX = "openfmcg-error-v1:";

interface BackendErrorPayload {
	code?: unknown;
	params?: unknown;
}

function backendText(
	locale: Locale,
	key: string,
	vars?: Record<string, string | number>,
): string | null {
	const template =
		backendMessages[locale][key] ?? backendMessages.id[key] ?? null;
	if (template === null) return null;
	if (!vars) return template;
	return template.replace(/\{(\w+)\}/g, (_, name: string) =>
		name in vars ? String(vars[name]) : `{${name}}`,
	);
}

export function localizeBackendError(raw: string, locale: Locale): string {
	if (!raw.startsWith(BACKEND_ERROR_PREFIX)) return raw;
	let payload: BackendErrorPayload;
	try {
		payload = JSON.parse(raw.slice(BACKEND_ERROR_PREFIX.length));
	} catch {
		return raw;
	}
	if (typeof payload.code !== "string") return raw;
	const params =
		typeof payload.params === "object" && payload.params !== null
			? (payload.params as Record<string, unknown>)
			: {};
	const vars: Record<string, string | number> = {};
	for (const [key, value] of Object.entries(params)) {
		if (value === null || value === undefined) continue;
		const namespace =
			key === "task" ? "taskLabel" : key === "command" ? "commandLabel" : null;
		if (namespace && typeof value === "string") {
			vars[key] = backendText(locale, `${namespace}.${value}`) ?? value;
		} else {
			vars[key] = typeof value === "number" ? value : String(value);
		}
	}
	const translated = backendText(locale, payload.code, vars);
	if (translated !== null) return translated;
	const fallback =
		locale === "en"
			? `Unexpected backend error (${payload.code}).`
			: `Terjadi kesalahan backend (${payload.code}).`;
	const detail =
		typeof params.detail === "string"
			? params.detail
			: typeof params.error === "string"
				? params.error
				: null;
	return detail ? `${fallback} ${detail}` : fallback;
}
