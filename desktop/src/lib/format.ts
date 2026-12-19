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
		accent: "#b8f24a",
		defaultSeries: "a:pangan:cabai-merah",
	},
	B: {
		code: "B",
		short: "Emiten FMCG",
		description: "Emiten FMCG BEI",
		accent: "#f2b544",
		defaultSeries: "b:ICBP:harga",
	},
	C: {
		code: "C",
		short: "SKU Ritel",
		description: "Harga SKU ritel & marketplace",
		accent: "#ff6b4a",
		defaultSeries: "c:sku:indomie-goreng-85g",
	},
};

const nf0 = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("id-ID", {
	minimumFractionDigits: 1,
	maximumFractionDigits: 1,
});
const nf2 = new Intl.NumberFormat("id-ID", {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});
const compact = new Intl.NumberFormat("id-ID", {
	notation: "compact",
	maximumFractionDigits: 1,
});
const dateFull = new Intl.DateTimeFormat("id-ID", {
	day: "numeric",
	month: "short",
	year: "numeric",
	timeZone: "UTC",
});
const dateLong = new Intl.DateTimeFormat("id-ID", {
	weekday: "long",
	day: "numeric",
	month: "long",
	year: "numeric",
	timeZone: "UTC",
});
const dateTick = new Intl.DateTimeFormat("id-ID", {
	month: "short",
	year: "2-digit",
	timeZone: "UTC",
});
const dateDay = new Intl.DateTimeFormat("id-ID", {
	day: "numeric",
	month: "short",
	timeZone: "UTC",
});
const dateTimeWib = new Intl.DateTimeFormat("id-ID", {
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	timeZone: "Asia/Jakarta",
});

export function parseIsoDate(iso: string): Date {
	return new Date(`${iso.slice(0, 10)}T00:00:00Z`);
}

export function formatDate(
	iso: string,
	style: "full" | "long" | "tick" | "day" = "full",
): string {
	const date = parseIsoDate(iso);
	if (style === "long") return dateLong.format(date);
	if (style === "tick") return dateTick.format(date);
	if (style === "day") return dateDay.format(date);
	return dateFull.format(date);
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

export function formatTimestampWib(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return `${dateTimeWib.format(date)} WIB`;
}

export function formatValue(value: number, unit: string): string {
	if (unit === "%") return `${nf2.format(value)}%`;
	if (unit === "IDR miliar") return `Rp ${nf1.format(value)} M`;
	if (unit.startsWith("IDR/")) return `Rp ${nf0.format(value)}`;
	const digits = Math.abs(value) >= 100 ? nf1 : nf2;
	return `${digits.format(value)} ${unit}`;
}

export function formatCompact(value: number): string {
	return compact.format(value);
}

export function formatPctChange(value: number): string {
	const sign = value > 0 ? "+" : value < 0 ? "−" : "";
	return `${sign}${nf1.format(Math.abs(value))}%`;
}

export function formatPercent(value: number): string {
	return `${nf1.format(value)}%`;
}

export function frequencyLabel(frequency: Frequency): string {
	if (frequency === "daily") return "harian";
	if (frequency === "monthly") return "bulanan";
	return "triwulanan";
}

export function changeWindowLabel(frequency: Frequency): string {
	if (frequency === "daily") return "30 hari";
	if (frequency === "monthly") return "3 bulan";
	return "4 kuartal";
}

export function changeWindowSteps(frequency: Frequency): number {
	if (frequency === "daily") return 30;
	if (frequency === "monthly") return 3;
	return 4;
}

export function frequencyHorizonLabel(
	frequency: Frequency,
	count: number,
): string {
	if (frequency === "daily") return `${count} hari`;
	if (frequency === "monthly") return `${count} bulan`;
	return `${count} kuartal`;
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
