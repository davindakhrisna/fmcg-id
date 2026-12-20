import type { SeriesAnalysis, TickerMargin } from "./analysis";
import type { SeriesBundle } from "./data";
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

export const DEMAND_CATEGORIES = [
	"makanan & minuman",
	"kecantikan",
	"kesehatan",
	"ibu & bayi",
] as const;

export const DEMAND_THEMES = [
	"masak-rumah",
	"makan-luar",
	"lipstick-effect",
	"kebutuhan-pokok",
	"kemasan-hemat",
	"perawatan-diri",
	"konsumsi-harian",
	"kesehatan-dasar",
	"tumbuh-kembang",
] as const;

export interface DemandGroupSummary {
	key: string;
	count: number;
	medianWindowPct: number | null;
	median1yPct: number | null;
	up: number;
	down: number;
	topRiser: SeriesAnalysis | null;
	topFaller: SeriesAnalysis | null;
	topRiserGrowthPct: number | null;
	topFallerGrowthPct: number | null;
}

export interface DemandPeriodGroupSummary {
	key: string;
	count: number;
	medianGrowthPct: number | null;
	up: number;
	down: number;
	topRiser: SeriesAnalysis | null;
	topFaller: SeriesAnalysis | null;
	topRiserGrowthPct: number | null;
	topFallerGrowthPct: number | null;
}

export interface DemandPeriodOverview {
	months: string[];
	startMonth: string;
	endMonth: string;
	categories: DemandPeriodGroupSummary[];
	themes: DemandPeriodGroupSummary[];
}

export interface DemandOverview {
	indicators: SeriesAnalysis[];
	pricePressure: SeriesAnalysis[];
	signals: DemandSignal[];
	categories: DemandGroupSummary[];
	themes: DemandGroupSummary[];
	margins: TickerMargin[];
	hasData: boolean;
	latestDate: string | null;
}

export function trendTheme(meta: SeriesMeta): string | null {
	if (!meta.id.startsWith("a:trends:")) return null;
	const parts = meta.id.split(":");
	return parts.length >= 5 ? parts[3] : null;
}

function groupSummary(
	key: string,
	rows: readonly SeriesAnalysis[],
): DemandGroupSummary {
	const windowValues = rows
		.map((row) => row.changeWindowPct)
		.filter((value): value is number => value !== null);
	const yearValues = rows
		.map((row) => row.change1yPct)
		.filter((value): value is number => value !== null);
	const sortedByWindow = [...rows].sort(
		(a, b) => (b.changeWindowPct ?? -Infinity) - (a.changeWindowPct ?? -Infinity),
	);
	const validRiser = sortedByWindow.find((row) => row.changeWindowPct !== null);
	const validFaller =
		[...rows]
			.filter(
				(row): row is SeriesAnalysis & { changeWindowPct: number } =>
					row.changeWindowPct !== null,
			)
			.sort((a, b) => a.changeWindowPct - b.changeWindowPct)[0] ?? null;
	return {
		key,
		count: rows.length,
		medianWindowPct: median(windowValues),
		median1yPct: median(yearValues),
		up: windowValues.filter((value) => value > 0).length,
		down: windowValues.filter((value) => value < 0).length,
		topRiser: validRiser ?? null,
		topFaller: validFaller ?? null,
		topRiserGrowthPct: validRiser?.changeWindowPct ?? null,
		topFallerGrowthPct: validFaller?.changeWindowPct ?? null,
	};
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
	if (meta.id.toLowerCase().startsWith("a:trends:")) return true;
	if (
		(DEMAND_CATEGORIES as readonly string[]).includes(meta.category)
	) {
		return true;
	}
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

	const categories = DEMAND_CATEGORIES.map((category) =>
		groupSummary(
			category,
			analyses.filter((row) => row.meta.category === category),
		),
	);
	const themes = DEMAND_THEMES.map((theme) =>
		groupSummary(
			theme,
			analyses.filter((row) => trendTheme(row.meta) === theme),
		),
	).filter((group) => group.count > 0);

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
		categories,
		themes,
		margins: [...margins],
		hasData: analyses.length > 0,
		latestDate,
	};
}


function monthIndex(month: string): number {
	const [year, monthPart] = month.split("-").map(Number);
	return year * 12 + (monthPart - 1);
}

function monthFromIndex(index: number): string {
	const year = Math.floor(index / 12);
	const month = (index % 12) + 1;
	return `${year}-${String(month).padStart(2, "0")}`;
}

export function periodGrowthPct(
	bundle: SeriesBundle,
	startMonth: string,
	endMonth: string,
): number | null {
	if (bundle.meta.frequency !== "monthly") return null;
	const start = monthIndex(startMonth);
	const end = monthIndex(endMonth);
	if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) {
		return null;
	}
	const length = end - start + 1;
	const previousStart = start - length;
	const previousEnd = start - 1;
	const current: number[] = [];
	const previous: number[] = [];
	for (const point of bundle.observations) {
		const index = monthIndex(point.ts.slice(0, 7));
		if (index >= start && index <= end) current.push(point.value);
		else if (index >= previousStart && index <= previousEnd) {
			previous.push(point.value);
		}
	}
	if (current.length === 0 || previous.length === 0) return null;
	const avg = (values: number[]) =>
		values.reduce((sum, value) => sum + value, 0) / values.length;
	const base = avg(previous);
	if (base <= 0) return null;
	return ((avg(current) - base) / base) * 100;
}

export function demandMonths(
	analyses: readonly SeriesAnalysis[],
	bundles: ReadonlyMap<string, SeriesBundle>,
): string[] {
	const months = new Set<string>();
	for (const row of analyses) {
		if (!isDemandSeries(row.meta) || row.meta.frequency !== "monthly") continue;
		const bundle = bundles.get(row.meta.id);
		if (!bundle) continue;
		for (const point of bundle.observations) {
			months.add(point.ts.slice(0, 7));
		}
	}
	return [...months].sort();
}

function periodGroupSummary(
	key: string,
	rows: readonly SeriesAnalysis[],
	bundles: ReadonlyMap<string, SeriesBundle>,
	startMonth: string,
	endMonth: string,
): DemandPeriodGroupSummary {
	const rowsWithGrowth = rows.map((row) => {
		const bundle = bundles.get(row.meta.id);
		const growth = bundle
			? periodGrowthPct(bundle, startMonth, endMonth)
			: null;
		return { row, growth };
	});
	const values = rowsWithGrowth
		.map((item) => item.growth)
		.filter((value): value is number => value !== null);
	const sorted = [...rowsWithGrowth]
		.filter(
			(item): item is { row: SeriesAnalysis; growth: number } =>
				item.growth !== null,
		)
		.sort((a, b) => b.growth - a.growth);
	return {
		key,
		count: rows.length,
		medianGrowthPct: median(values),
		up: values.filter((value) => value > 0).length,
		down: values.filter((value) => value < 0).length,
		topRiser: sorted[0]?.row ?? null,
		topFaller: sorted.at(-1)?.row ?? null,
		topRiserGrowthPct: sorted[0]?.growth ?? null,
		topFallerGrowthPct: sorted.at(-1)?.growth ?? null,
	};
}

export function buildDemandPeriodOverview(
	analyses: readonly SeriesAnalysis[],
	bundles: ReadonlyMap<string, SeriesBundle>,
	startMonth: string,
	endMonth: string,
): DemandPeriodOverview {
	const months = demandMonths(analyses, bundles);
	return {
		months,
		startMonth,
		endMonth,
		categories: DEMAND_CATEGORIES.map((category) =>
			periodGroupSummary(
				category,
				analyses.filter((row) => row.meta.category === category),
				bundles,
				startMonth,
				endMonth,
			),
		),
		themes: DEMAND_THEMES.map((theme) =>
			periodGroupSummary(
				theme,
				analyses.filter((row) => trendTheme(row.meta) === theme),
				bundles,
				startMonth,
				endMonth,
			),
		).filter((group) => group.count > 0),
	};
}
