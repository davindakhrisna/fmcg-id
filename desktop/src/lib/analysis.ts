import type { Point, SeriesBundle } from "./data";
import { changeWindowSteps } from "./format";
import type { Dashboard, Frequency, Lens } from "./types";

export interface SeriesAnalysis {
	meta: SeriesBundle["meta"];
	lastTs: string | null;
	lastValue: number | null;
	changeWindowPct: number | null;
	change1yPct: number | null;
	volatility1yPct: number | null;
	forecastPoints: number;
	forecastLastTs: string | null;
	forecastQ10: number | null;
	forecastQ50: number | null;
	forecastQ90: number | null;
	forecastChangePct: number | null;
	forecastBandWidthPct: number | null;
	forecastModel: string | null;
	forecastGeneratedAt: string | null;
}

export interface LensSummary {
	lens: Lens;
	seriesCount: number;
	forecastCovered: number;
	positiveWindow: number;
	negativeWindow: number;
	medianWindowPct: number | null;
	median1yPct: number | null;
	latestDate: string | null;
}

export interface TickerMargin {
	ticker: string;
	revenueTs: string | null;
	revenue: number | null;
	netProfit: number | null;
	netMarginPct: number | null;
	netMarginPrevPct: number | null;
	netMarginDeltaPp: number | null;
	revenueYoyPct: number | null;
	netProfitYoyPct: number | null;
	priceLast: number | null;
	price1yPct: number | null;
	revenueSource: string | null;
	profitSource: string | null;
	source: string | null;
}

export type AnalysisSortKey =
	| "title"
	| "lastValue"
	| "changeWindowPct"
	| "change1yPct"
	| "volatility1yPct"
	| "forecastChangePct"
	| "forecastBandWidthPct";

export function pctChange(
	current: number | null,
	base: number | null,
): number | null {
	if (current === null || base === null || base === 0) return null;
	return ((current - base) / base) * 100;
}

function shiftDate(iso: string, days: number): string {
	const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() + days);
	return date.toISOString().slice(0, 10);
}

function oneYearAgoValue(
	observations: readonly Point[],
	frequency: Frequency,
	lastTs: string,
): number | null {
	if (observations.length === 0) return null;
	if (frequency === "daily") {
		const cutoff = shiftDate(lastTs, -365);
		let match: number | null = null;
		for (const point of observations) {
			if (point.ts.slice(0, 10) <= cutoff) match = point.value;
			else break;
		}
		return match;
	}
	const steps = frequency === "monthly" ? 12 : 4;
	const index = observations.length - 1 - steps;
	return index >= 0 ? observations[index].value : null;
}

function includesWeekend(points: readonly Point[]): boolean {
	for (const point of points) {
		const day = new Date(`${point.ts.slice(0, 10)}T00:00:00Z`).getUTCDay();
		if (day === 0 || day === 6) return true;
	}
	return false;
}

export function annualizedVolatilityPct(
	observations: readonly Point[],
	frequency: Frequency,
	lastTs: string,
	calendar?: string,
): number | null {
	if (observations.length < 3) return null;
	const window =
		frequency === "daily"
			? observations.filter(
					(point) => point.ts.slice(0, 10) >= shiftDate(lastTs, -365),
				)
			: observations.slice(-(frequency === "monthly" ? 13 : 5));
	if (window.length < 3) return null;
	const returns: number[] = [];
	for (let index = 1; index < window.length; index += 1) {
		const previous = window[index - 1].value;
		const current = window[index].value;
		if (previous > 0 && current > 0) {
			returns.push(Math.log(current / previous));
		}
	}
	if (returns.length < 2) return null;
	const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
	const variance =
		returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
		(returns.length - 1);
	const stdDev = Math.sqrt(variance);
	const periodsPerYear =
		frequency === "daily"
			? calendar === "trading"
				? 252
				: calendar === "calendar"
					? 365
					: includesWeekend(window)
						? 365
						: 252
			: frequency === "monthly"
				? 12
				: 4;
	return stdDev * Math.sqrt(periodsPerYear) * 100;
}

export function analyzeSeries(bundle: SeriesBundle): SeriesAnalysis {
	const observations = bundle.observations;
	const last = observations.at(-1) ?? null;
	const steps = changeWindowSteps(bundle.meta.frequency);
	const previous =
		observations.length > steps
			? observations[observations.length - 1 - steps]
			: null;
	const changeWindowPct = last
		? pctChange(last.value, previous?.value ?? null)
		: null;
	const change1yPct = last
		? pctChange(
				last.value,
				oneYearAgoValue(observations, bundle.meta.frequency, last.ts),
			)
		: null;
	const volatility1yPct = last
		? annualizedVolatilityPct(
				observations,
				bundle.meta.frequency,
				last.ts,
				bundle.meta.calendar,
			)
		: null;

	const sortedForecast =
		bundle.forecast.length > 1
			? [...bundle.forecast].sort((a, b) => a.ts.localeCompare(b.ts))
			: bundle.forecast;
	const lastForecast = sortedForecast.at(-1) ?? null;
	return {
		meta: bundle.meta,
		lastTs: last?.ts ?? null,
		lastValue: last?.value ?? null,
		changeWindowPct,
		change1yPct,
		volatility1yPct,
		forecastPoints: bundle.forecast.length,
		forecastLastTs: lastForecast?.ts ?? null,
		forecastQ10: lastForecast?.q10 ?? null,
		forecastQ50: lastForecast?.q50 ?? null,
		forecastQ90: lastForecast?.q90 ?? null,
		forecastChangePct:
			last && lastForecast ? pctChange(lastForecast.q50, last.value) : null,
		forecastBandWidthPct:
			lastForecast && lastForecast.q50 !== 0
				? ((lastForecast.q90 - lastForecast.q10) / Math.abs(lastForecast.q50)) *
					100
				: null,
		forecastModel: lastForecast?.model ?? null,
		forecastGeneratedAt: lastForecast?.generated_at ?? null,
	};
}

export function analyzeDashboard(
	dashboard: Dashboard,
	bundles: Map<string, SeriesBundle>,
): SeriesAnalysis[] {
	const rows: SeriesAnalysis[] = [];
	for (const meta of dashboard.series) {
		const bundle = bundles.get(meta.id);
		if (bundle) rows.push(analyzeSeries(bundle));
	}
	return rows;
}

function median(values: number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 0
		? (sorted[middle - 1] + sorted[middle]) / 2
		: sorted[middle];
}

export function summarizeLenses(
	analyses: readonly SeriesAnalysis[],
	lenses: readonly Lens[] = ["A", "B", "C"],
): LensSummary[] {
	return lenses.map((lens) => {
		const rows = analyses.filter((row) => row.meta.lens === lens);
		const windowValues = rows
			.map((row) => row.changeWindowPct)
			.filter((value): value is number => value !== null);
		const yearValues = rows
			.map((row) => row.change1yPct)
			.filter((value): value is number => value !== null);
		let latestDate: string | null = null;
		for (const row of rows) {
			if (row.lastTs && (!latestDate || row.lastTs > latestDate)) {
				latestDate = row.lastTs;
			}
		}
		return {
			lens,
			seriesCount: rows.length,
			forecastCovered: rows.filter((row) => row.forecastPoints > 0).length,
			positiveWindow: windowValues.filter((value) => value > 0).length,
			negativeWindow: windowValues.filter((value) => value < 0).length,
			medianWindowPct: median(windowValues),
			median1yPct: median(yearValues),
			latestDate,
		};
	});
}

interface TickerBuckets {
	ticker: string;
	revenue?: SeriesBundle;
	profit?: SeriesBundle;
	price?: SeriesBundle;
}

export function computeTickerMargins(
	bundles: Map<string, SeriesBundle>,
): TickerMargin[] {
	const buckets = new Map<string, TickerBuckets>();
	for (const bundle of bundles.values()) {
		if (bundle.meta.lens !== "B") continue;
		const parts = bundle.meta.id.split(":");
		if (parts.length < 3 || parts[0] !== "b") continue;
		const ticker = parts[1];
		const metric = parts.slice(2).join(":");
		const entry = buckets.get(ticker) ?? { ticker };
		if (metric === "pendapatan") entry.revenue = bundle;
		else if (metric === "laba-bersih") entry.profit = bundle;
		else if (metric === "harga") entry.price = bundle;
		buckets.set(ticker, entry);
	}

	const rows: TickerMargin[] = [];
	for (const entry of buckets.values()) {
		if (!entry.revenue || !entry.profit) continue;
		const revenueByTs = new Map(
			entry.revenue.observations.map((point) => [point.ts, point.value]),
		);
		const profitByTs = new Map(
			entry.profit.observations.map((point) => [point.ts, point.value]),
		);
		const shared = entry.revenue.observations
			.map((point) => point.ts)
			.filter((ts) => profitByTs.has(ts))
			.sort();
		const latestTs = shared.at(-1) ?? null;
		const previousTs = shared.length >= 5 ? shared[shared.length - 5] : null;
		const revenue = latestTs ? (revenueByTs.get(latestTs) ?? null) : null;
		const netProfit = latestTs ? (profitByTs.get(latestTs) ?? null) : null;
		const previousRevenue = previousTs
			? (revenueByTs.get(previousTs) ?? null)
			: null;
		const previousProfit = previousTs
			? (profitByTs.get(previousTs) ?? null)
			: null;
		const netMarginPct =
			revenue !== null && netProfit !== null && revenue !== 0
				? (netProfit / revenue) * 100
				: null;
		const netMarginPrevPct =
			previousRevenue !== null &&
			previousProfit !== null &&
			previousRevenue !== 0
				? (previousProfit / previousRevenue) * 100
				: null;
		const priceAnalysis = entry.price ? analyzeSeries(entry.price) : null;
		rows.push({
			ticker: entry.ticker,
			revenueTs: latestTs,
			revenue,
			netProfit,
			netMarginPct,
			netMarginPrevPct,
			netMarginDeltaPp:
				netMarginPct !== null && netMarginPrevPct !== null
					? netMarginPct - netMarginPrevPct
					: null,
			revenueYoyPct: pctChange(revenue, previousRevenue),
			netProfitYoyPct: pctChange(netProfit, previousProfit),
			priceLast: priceAnalysis?.lastValue ?? null,
			price1yPct: priceAnalysis?.change1yPct ?? null,
			revenueSource: entry.revenue.meta.source,
			profitSource: entry.profit.meta.source,
			source: [
				...new Set([entry.revenue.meta.source, entry.profit.meta.source]),
			].join(" | "),
		});
	}
	return rows.sort((a, b) => a.ticker.localeCompare(b.ticker));
}

export function sortSeriesAnalyses(
	rows: readonly SeriesAnalysis[],
	key: AnalysisSortKey,
	direction: "asc" | "desc" = "desc",
): SeriesAnalysis[] {
	const factor = direction === "asc" ? 1 : -1;
	return [...rows].sort((a, b) => {
		if (key === "title") {
			return a.meta.title.localeCompare(b.meta.title) * factor;
		}
		const aValue = a[key];
		const bValue = b[key];
		if (aValue === null && bValue === null) {
			return a.meta.title.localeCompare(b.meta.title);
		}
		if (aValue === null) return 1;
		if (bValue === null) return -1;
		if (aValue === bValue) return a.meta.title.localeCompare(b.meta.title);
		return (aValue - bValue) * factor;
	});
}
