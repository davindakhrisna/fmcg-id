import type { SeriesAnalysis, TickerMargin } from "./analysis";
import type { SeriesBundle } from "./data";
import type { Dashboard, ForecastPoint } from "./types";

export type CsvValue = string | number | boolean | null | undefined;
export type CsvDelimiter = "," | ";";

function csvCell(value: CsvValue, delimiter: CsvDelimiter = ","): string {
	if (value === null || value === undefined) return "";
	if (typeof value === "number") {
		return Number.isFinite(value) ? String(value) : "";
	}
	if (typeof value === "boolean") return value ? "true" : "false";
	let text = value;
	if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	const needsQuote = delimiter === "," ? /[",\r\n]/ : /[";\r\n]/;
	if (needsQuote.test(text)) return `"${text.replace(/"/g, '""')}"`;
	return text;
}

export function toCsv(
	columns: readonly string[],
	rows: ReadonlyArray<Record<string, CsvValue>>,
	delimiter: CsvDelimiter = ",",
): string {
	const lines = [columns.map((cell) => csvCell(cell, delimiter)).join(delimiter)];
	for (const row of rows) {
		lines.push(
			columns.map((column) => csvCell(row[column], delimiter)).join(delimiter),
		);
	}
	return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function round4(value: number | null): number | null {
	return value === null ? null : Math.round(value * 10_000) / 10_000;
}

function changeWindowToken(frequency: string): string {
	if (frequency === "daily") return "30d";
	if (frequency === "monthly") return "3m";
	return "4q";
}

const SUMMARY_COLUMNS = [
	"series_id",
	"lens",
	"category",
	"frequency",
	"title",
	"unit",
	"source",
	"updated_at",
	"change_window",
	"last_ts",
	"last_value",
	"change_window_pct",
	"change_1y_pct",
	"volatility_1y_pct",
	"forecast_points",
	"forecast_last_ts",
	"forecast_q10",
	"forecast_q50",
	"forecast_q90",
	"forecast_change_pct",
	"forecast_band_width_pct",
	"forecast_model",
	"forecast_generated_at",
];

export function buildSummaryCsv(
	analyses: readonly SeriesAnalysis[],
	delimiter: CsvDelimiter = ",",
): string {
	return toCsv(
		SUMMARY_COLUMNS,
		analyses.map((row) => ({
			series_id: row.meta.id,
			lens: row.meta.lens,
			category: row.meta.category,
			frequency: row.meta.frequency,
			title: row.meta.title,
			unit: row.meta.unit,
			source: row.meta.source,
			updated_at: row.meta.updated_at,
			change_window: changeWindowToken(row.meta.frequency),
			last_ts: row.lastTs,
			last_value: row.lastValue,
			change_window_pct: round4(row.changeWindowPct),
			change_1y_pct: round4(row.change1yPct),
			volatility_1y_pct: round4(row.volatility1yPct),
			forecast_points: row.forecastPoints,
			forecast_last_ts: row.forecastLastTs,
			forecast_q10: row.forecastQ10,
			forecast_q50: row.forecastQ50,
			forecast_q90: row.forecastQ90,
			forecast_change_pct: round4(row.forecastChangePct),
			forecast_band_width_pct: round4(row.forecastBandWidthPct),
			forecast_model: row.forecastModel,
			forecast_generated_at: row.forecastGeneratedAt,
		})),
		delimiter,
	);
}

const OBSERVATION_COLUMNS = [
	"series_id",
	"lens",
	"category",
	"frequency",
	"title",
	"unit",
	"source",
	"ts",
	"value",
];

function bundlePrefix(bundle: SeriesBundle): Record<string, CsvValue> {
	return {
		series_id: bundle.meta.id,
		lens: bundle.meta.lens,
		category: bundle.meta.category,
		frequency: bundle.meta.frequency,
		title: bundle.meta.title,
		unit: bundle.meta.unit,
		source: bundle.meta.source,
	};
}

export function buildSeriesObservationsCsv(
	bundle: SeriesBundle,
	delimiter: CsvDelimiter = ",",
): string {
	return toCsv(
		OBSERVATION_COLUMNS,
		bundle.observations.map((point) => ({
			...bundlePrefix(bundle),
			ts: point.ts,
			value: point.value,
		})),
		delimiter,
	);
}

const FORECAST_COLUMNS = [
	"series_id",
	"lens",
	"category",
	"frequency",
	"title",
	"unit",
	"source",
	"ts",
	"horizon",
	"q10",
	"q20",
	"q30",
	"q40",
	"q50",
	"q60",
	"q70",
	"q80",
	"q90",
	"model",
	"generated_at",
];

function forecastRow(
	bundle: SeriesBundle,
	point: ForecastPoint,
): Record<string, CsvValue> {
	return {
		...bundlePrefix(bundle),
		ts: point.ts,
		horizon: point.horizon,
		q10: point.q10,
		q20: point.q20,
		q30: point.q30,
		q40: point.q40,
		q50: point.q50,
		q60: point.q60,
		q70: point.q70,
		q80: point.q80,
		q90: point.q90,
		model: point.model,
		generated_at: point.generated_at,
	};
}

export function buildSeriesForecastCsv(
	bundle: SeriesBundle,
	delimiter: CsvDelimiter = ",",
): string {
	return toCsv(
		FORECAST_COLUMNS,
		bundle.forecast.map((point) => forecastRow(bundle, point)),
		delimiter,
	);
}

function orderedBundles(
	dashboard: Dashboard,
	bundles: Map<string, SeriesBundle>,
): SeriesBundle[] {
	const rows: SeriesBundle[] = [];
	for (const meta of dashboard.series) {
		const bundle = bundles.get(meta.id);
		if (bundle) rows.push(bundle);
	}
	return rows;
}

export function buildAllObservationsCsv(
	dashboard: Dashboard,
	bundles: Map<string, SeriesBundle>,
	delimiter: CsvDelimiter = ",",
): string {
	const rows: Record<string, CsvValue>[] = [];
	for (const bundle of orderedBundles(dashboard, bundles)) {
		const prefix = bundlePrefix(bundle);
		for (const point of bundle.observations) {
			rows.push({ ...prefix, ts: point.ts, value: point.value });
		}
	}
	return toCsv(OBSERVATION_COLUMNS, rows, delimiter);
}

export function buildAllForecastsCsv(
	dashboard: Dashboard,
	bundles: Map<string, SeriesBundle>,
	delimiter: CsvDelimiter = ",",
): string {
	const rows: Record<string, CsvValue>[] = [];
	for (const bundle of orderedBundles(dashboard, bundles)) {
		for (const point of bundle.forecast) {
			rows.push(forecastRow(bundle, point));
		}
	}
	return toCsv(FORECAST_COLUMNS, rows, delimiter);
}

const MARGIN_COLUMNS = [
	"ticker",
	"revenue_ts",
	"revenue_idr_billion",
	"net_profit_idr_billion",
	"net_margin_pct",
	"net_margin_prev_pct",
	"net_margin_delta_pp",
	"revenue_yoy_pct",
	"net_profit_yoy_pct",
	"price_last",
	"price_1y_pct",
	"revenue_source",
	"profit_source",
];

export function buildMarginsCsv(
	rows: readonly TickerMargin[],
	delimiter: CsvDelimiter = ",",
): string {
	return toCsv(
		MARGIN_COLUMNS,
		rows.map((row) => ({
			ticker: row.ticker,
			revenue_ts: row.revenueTs,
			revenue_idr_billion: row.revenue,
			net_profit_idr_billion: row.netProfit,
			net_margin_pct: round4(row.netMarginPct),
			net_margin_prev_pct: round4(row.netMarginPrevPct),
			net_margin_delta_pp: round4(row.netMarginDeltaPp),
			revenue_yoy_pct: round4(row.revenueYoyPct),
			net_profit_yoy_pct: round4(row.netProfitYoyPct),
			price_last: row.priceLast,
			price_1y_pct: round4(row.price1yPct),
			revenue_source: row.revenueSource,
			profit_source: row.profitSource,
		})),
		delimiter,
	);
}

export function exportSlug(value: string): string {
	const slug = value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48);
	return slug || "data";
}

export function exportFilename(
	kind: string,
	scope: string,
	stamp: Date = new Date(),
	extension: "csv" | "json" = "csv",
): string {
	const date = stamp.toISOString().slice(0, 10);
	return `open-fmcg-${exportSlug(kind)}-${exportSlug(scope)}-${date}.${extension}`;
}
