export interface Env {
	DB: D1Database;
	SYNC_TOKEN?: string;
	OWNER_PASSWORD?: string;
	PUBLIC_BASE_URL?: string;
	ALLOWED_ORIGINS?: string;
}

export type Lens = "A" | "B" | "C";
export type Frequency = "daily" | "monthly" | "quarterly";

export const LENSES: readonly Lens[] = ["A", "B", "C"];
export const FREQUENCIES: readonly Frequency[] = [
	"daily",
	"monthly",
	"quarterly",
];
export const QUANTILE_KEYS = [
	"q10",
	"q20",
	"q30",
	"q40",
	"q50",
	"q60",
	"q70",
	"q80",
	"q90",
] as const;
export type QuantileKey = (typeof QUANTILE_KEYS)[number];
