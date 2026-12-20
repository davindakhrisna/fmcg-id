import type { SeriesAnalysis, TickerMargin } from "./analysis";
import type { SeriesMeta } from "./types";

export type DemandSignalKey =
	| "ipr"
	| "consumer"
	| "inflation"
	| "fmcg-revenue"
	| "retail-basket";

export interface DemandSignal {
	key: DemandSignalKey;
	seriesId: string | null;
	series: SeriesAnalysis | null;
	value: number | null;
	unit: string | null;
	percent: boolean;
	windowPct: number | null;
	yearPct: number | null;
	forecastChangePct: number | null;
	forecastLastTs: string | null;
	source: string | null;
	count: number | null;
	up: number;
	down: number;
}

export interface DemandOverview {
	indicators: SeriesAnalysis[];
	pricePressure: SeriesAnalysis[];
	signals: DemandSignal[];
	margins: TickerMargin[];
	hasData: boolean;
	latestDate: string | null;
}

function median(values: number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 0
		? (sorted[middle - 1] + sorted[middle]) / 2
		: sorted[middle];
}

function matchesAny(meta: SeriesMeta, needles: string[]): boolean {
	const id = meta.id.toLowerCase();
	const title = meta.title.toLowerCase();
	return needles.some(
		(needle) => id.includes(needle) || title.includes(needle),
	);
}

export function isDemandSeries(meta: SeriesMeta): boolean {
	if (meta.lens !== "A") return false;
	const category = meta.category.trim().toLowerCase();
	if (category === "permintaan" || category === "demand") return true;
	if (meta.id.toLowerCase().startsWith("a:demand:")) return true;
	if (meta.id.toLowerCase().startsWith("a:permintaan:")) return true;
	return matchesAny(meta, [
		"indeks-penjualan-riil",
		"penjualan riil",
		"survei-konsumen",
		"survei konsumen",
	]);
}

function findSeries(
	analyses: readonly SeriesAnalysis[],
	needles: string[],
): SeriesAnalysis | null {
	return (
		analyses.find(
			(row) => row.meta.lens === "A" && matchesAny(row.meta, needles),
		) ?? null
	);
}

function seriesSignal(
	key: DemandSignalKey,
	series: SeriesAnalysis | null,
): DemandSignal {
	if (!series) {
		return {
			key,
			seriesId: null,
			series: null,
			value: null,
			unit: null,
			percent: false,
			windowPct: null,
			yearPct: null,
			forecastChangePct: null,
			forecastLastTs: null,
			source: null,
			count: null,
			up: 0,
			down: 0,
		};
	}
	return {
		key,
		seriesId: series.meta.id,
		series,
		value: series.lastValue,
		unit: series.meta.unit,
		percent: false,
		windowPct: series.changeWindowPct,
		yearPct: series.change1yPct,
		forecastChangePct: series.forecastChangePct,
		forecastLastTs: series.forecastLastTs,
		source: series.meta.source,
		count: null,
		up: 0,
		down: 0,
	};
}

export function buildDemandOverview(
	analyses: readonly SeriesAnalysis[],
	margins: readonly TickerMargin[],
): DemandOverview {
	const indicators = analyses.filter((row) => isDemandSeries(row.meta));
	const pricePressure = analyses
		.filter((row) => {
			if (row.meta.lens !== "A") return false;
			const category = row.meta.category.toLowerCase();
			return category.includes("pangan") || category.includes("food");
		})
		.sort(
			(a, b) =>
				Math.abs(b.changeWindowPct ?? 0) - Math.abs(a.changeWindowPct ?? 0),
		);

	const ipr = findSeries(analyses, [
		"indeks-penjualan-riil",
		"penjualan riil",
		"ipr",
	]);
	const consumer = findSeries(analyses, ["survei-konsumen", "survei konsumen"]);
	const inflation = findSeries(analyses, ["inflasi-ihk", "inflasi ihk"]);

	const revenueValues = margins
		.map((row) => row.revenueYoyPct)
		.filter((value): value is number => value !== null);
	const marginSources = [
		...new Set(
			margins
				.map((row) => row.source)
				.filter((value): value is string => Boolean(value)),
		),
	];
	const fmcgSignal: DemandSignal = {
		key: "fmcg-revenue",
		seriesId: null,
		series: null,
		value: median(revenueValues),
		unit: "%",
		percent: true,
		windowPct: null,
		yearPct: null,
		forecastChangePct: null,
		forecastLastTs: null,
		source: marginSources.length > 0 ? marginSources.join(" | ") : null,
		count: margins.length,
		up: revenueValues.filter((value) => value > 0).length,
		down: revenueValues.filter((value) => value < 0).length,
	};

	const skuRows = analyses.filter((row) => row.meta.lens === "C");
	const skuChanges = skuRows
		.map((row) => row.changeWindowPct)
		.filter((value): value is number => value !== null);
	const skuSources = [
		...new Set(skuRows.map((row) => row.meta.source).filter(Boolean)),
	];
	const basketSignal: DemandSignal = {
		key: "retail-basket",
		seriesId: null,
		series: null,
		value: median(skuChanges),
		unit: "%",
		percent: true,
		windowPct: null,
		yearPct: null,
		forecastChangePct: null,
		forecastLastTs: null,
		source: skuSources.length > 0 ? skuSources.join(" | ") : null,
		count: skuRows.length,
		up: skuChanges.filter((value) => value > 0).length,
		down: skuChanges.filter((value) => value < 0).length,
	};

	let latestDate: string | null = null;
	for (const row of analyses) {
		if (row.lastTs && (!latestDate || row.lastTs > latestDate)) {
			latestDate = row.lastTs;
		}
	}

	return {
		indicators,
		pricePressure,
		signals: [
			seriesSignal("ipr", ipr),
			seriesSignal("consumer", consumer),
			seriesSignal("inflation", inflation),
			fmcgSignal,
			basketSignal,
		],
		margins: [...margins],
		hasData: analyses.length > 0,
		latestDate,
	};
}
