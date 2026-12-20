import { type Locale, t } from "./i18n";
import type { Frequency, Lens } from "./types";

export const LENS_META: Record<
	Lens,
	{
		code: Lens;
		short: string;
		description: string;
		accent: string;
		defaultSeries: string;
	}
> = {
	A: {
		code: "A",
		short: "Pangan & Makro",
		description: "Harga pangan, makro & komoditas",
		accent: "#ffb000",
		defaultSeries: "a:pangan:cabai-merah",
	},
	B: {
		code: "B",
		short: "Emiten FMCG",
		description: "Emiten FMCG BEI",
		accent: "#ffb000",
		defaultSeries: "b:ICBP:harga",
	},
	C: {
		code: "C",
		short: "SKU Ritel",
		description: "Harga SKU ritel & marketplace",
		accent: "#ffb000",
		defaultSeries: "c:sku:indomie-goreng-85g",
	},
};

const formatterCache = new Map<
	string,
	Intl.NumberFormat | Intl.DateTimeFormat
>();

function intlLocale(locale: Locale): string {
	return locale === "en" ? "en-US" : "id-ID";
}

function numberFormat(
	locale: Locale,
	options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
	const key = `${locale}:${JSON.stringify(options)}`;
	let formatter = formatterCache.get(key) as Intl.NumberFormat | undefined;
	if (!formatter) {
		formatter = new Intl.NumberFormat(intlLocale(locale), options);
		formatterCache.set(key, formatter);
	}
	return formatter;
}

function dateFormat(
	locale: Locale,
	options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
	const key = `${locale}:${JSON.stringify(options)}`;
	let formatter = formatterCache.get(key) as Intl.DateTimeFormat | undefined;
	if (!formatter) {
		formatter = new Intl.DateTimeFormat(intlLocale(locale), options);
		formatterCache.set(key, formatter);
	}
	return formatter;
}

const nf0Options: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };
const nf1Options: Intl.NumberFormatOptions = {
	minimumFractionDigits: 1,
	maximumFractionDigits: 1,
};
const nf2Options: Intl.NumberFormatOptions = {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
};
const compactOptions: Intl.NumberFormatOptions = {
	notation: "compact",
	maximumFractionDigits: 1,
};
const dateFullOptions: Intl.DateTimeFormatOptions = {
	day: "numeric",
	month: "short",
	year: "numeric",
	timeZone: "UTC",
};
const dateLongOptions: Intl.DateTimeFormatOptions = {
	weekday: "long",
	day: "numeric",
	month: "long",
	year: "numeric",
	timeZone: "UTC",
};
const dateTickOptions: Intl.DateTimeFormatOptions = {
	month: "short",
	year: "2-digit",
	timeZone: "UTC",
};
const dateDayOptions: Intl.DateTimeFormatOptions = {
	day: "numeric",
	month: "short",
	timeZone: "UTC",
};
const dateTimeWibOptions: Intl.DateTimeFormatOptions = {
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	timeZone: "Asia/Jakarta",
};

export function parseIsoDate(iso: string): Date {
	return new Date(`${iso.slice(0, 10)}T00:00:00Z`);
}

export function formatDate(
	iso: string,
	style: "full" | "long" | "tick" | "day" = "full",
	locale: Locale = "id",
): string {
	const date = parseIsoDate(iso);
	if (style === "long") return dateFormat(locale, dateLongOptions).format(date);
	if (style === "tick") return dateFormat(locale, dateTickOptions).format(date);
	if (style === "day") return dateFormat(locale, dateDayOptions).format(date);
	return dateFormat(locale, dateFullOptions).format(date);
}

export function periodEndDate(iso: string, frequency: Frequency): string {
	if (frequency === "daily") return iso.slice(0, 10);
	const start = parseIsoDate(iso);
	const months = frequency === "monthly" ? 1 : 3;
	const end = new Date(
		Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 0),
	);
	return end.toISOString().slice(0, 10);
}

export function formatTimestampWib(iso: string, locale: Locale = "id"): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return `${dateFormat(locale, dateTimeWibOptions).format(date)} WIB`;
}

export function formatValue(
	value: number,
	unit: string,
	locale: Locale = "id",
): string {
	if (unit === "%") return `${numberFormat(locale, nf2Options).format(value)}%`;
	if (unit === "IDR miliar")
		return `Rp ${numberFormat(locale, nf1Options).format(value)} ${locale === "en" ? "billion" : "miliar"}`;
	if (unit.startsWith("IDR/"))
		return `Rp ${numberFormat(locale, nf0Options).format(value)}`;
	const digits = Math.abs(value) >= 100 ? nf1Options : nf2Options;
	return `${numberFormat(locale, digits).format(value)} ${formatUnitLabel(unit, locale)}`;
}

export function formatUnitLabel(unit: string, locale: Locale = "id"): string {
	if (unit === "IDR miliar") return locale === "en" ? "IDR billion" : "IDR miliar";
	if (unit === "indeks") return locale === "en" ? "index" : "indeks";
	return unit;
}

export function formatValueWithUnit(
	value: number,
	unit: string,
	locale: Locale = "id",
): string {
	const formatted = formatValue(value, unit, locale);
	if (unit.startsWith("IDR/")) {
		const suffix = unit.slice(4);
		return suffix ? `${formatted}/${suffix}` : formatted;
	}
	return formatted;
}

export function formatCompact(value: number, locale: Locale = "id"): string {
	return numberFormat(locale, compactOptions).format(value);
}

function rounded1(value: number): number {
	const rounded = Math.round(Math.abs(value) * 10) / 10;
	return value < 0 ? -rounded : rounded;
}

export function deltaDirection(value: number | null | undefined): "up" | "down" | "" {
	if (value === null || value === undefined) return "";
	const rounded = rounded1(value);
	if (rounded > 0) return "up";
	if (rounded < 0) return "down";
	return "";
}

export function formatPctChange(value: number, locale: Locale = "id"): string {
	const rounded = rounded1(value);
	const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
	return `${sign}${numberFormat(locale, nf1Options).format(Math.abs(rounded))}%`;
}

export function formatPercent(value: number, locale: Locale = "id"): string {
	return `${numberFormat(locale, nf1Options).format(value)}%`;
}

export function formatPpChange(value: number, locale: Locale = "id"): string {
	const rounded = rounded1(value);
	const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
	return `${sign}${numberFormat(locale, nf1Options).format(Math.abs(rounded))} pp`;
}

export function frequencyLabel(
	frequency: Frequency,
	locale: Locale = "id",
): string {
	return t(locale, `freq.${frequency}`);
}

export function changeWindowLabel(
	frequency: Frequency,
	locale: Locale = "id",
): string {
	return t(locale, `window.${frequency}`);
}

export function changeWindowSteps(frequency: Frequency): number {
	if (frequency === "daily") return 30;
	if (frequency === "monthly") return 3;
	return 4;
}

export function frequencyHorizonLabel(
	frequency: Frequency,
	count: number,
	locale: Locale = "id",
): string {
	return t(locale, `horizon.${frequency}`, { count });
}

export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

export function hexToRgba(hex: string, alpha: number): string {
	const normalized = hex.replace("#", "");
	const value = Number.parseInt(normalized, 16);
	const r = (value >> 16) & 255;
	const g = (value >> 8) & 255;
	const b = value & 255;
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
