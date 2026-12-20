import { describe, expect, it } from "vitest";
import {
	analyzeDashboard,
	analyzeSeries,
	annualizedVolatilityPct,
	computeTickerMargins,
	pctChange,
	sortSeriesAnalyses,
	summarizeLenses,
} from "./analysis";
import type { SeriesBundle } from "./data";
import type { Dashboard, ForecastPoint, SeriesMeta } from "./types";

function forecastPoint(
	seriesId: string,
	ts: string,
	horizon: number,
	quantiles: Partial<Record<"q10" | "q50" | "q90", number>> = {},
): ForecastPoint {
	const q10 = quantiles.q10 ?? 90;
	const q50 = quantiles.q50 ?? 100;
	const q90 = quantiles.q90 ?? 110;
	return {
		series_id: seriesId,
		ts,
		horizon,
		q10,
		q20: 92,
		q30: 95,
		q40: 98,
		q50,
		q60: 102,
		q70: 105,
		q80: 108,
		q90,
		model: "timesfm-3.0-onnx:test",
		generated_at: "2026-12-19T00:00:00Z",
	};
}

function meta(overrides: Partial<SeriesMeta> = {}): SeriesMeta {
	return {
		id: "a:test:monthly",
		lens: "A",
		frequency: "monthly",
		title: "Test bulanan",
		unit: "indeks",
		source: "test",
		category: "makro",
		updated_at: "2026-12-19T00:00:00Z",
		...overrides,
	};
}

function monthlyBundle(): SeriesBundle {
	const observations = Array.from({ length: 24 }, (_, index) => {
		const year = 2025 + Math.floor(index / 12);
		const month = (index % 12) + 1;
		return {
			ts: `${year}-${String(month).padStart(2, "0")}-01`,
			value: 100 + index * 10,
		};
	});
	return {
		meta: meta(),
		observations,
		forecast: [
			forecastPoint("a:test:monthly", "2027-01-01", 1, {
				q10: 330,
				q50: 363,
				q90: 396,
			}),
		],
	};
}

describe("analyzeSeries", () => {
	it("computes window change, 1y change, and forecast metrics without mixing periods", () => {
		const row = analyzeSeries(monthlyBundle());
		expect(row.lastTs).toBe("2026-12-01");
		expect(row.lastValue).toBe(330);
		expect(row.changeWindowPct).toBeCloseTo(10, 6);
		expect(row.change1yPct).toBeCloseTo(((330 - 210) / 210) * 100, 6);
		expect(row.forecastPoints).toBe(1);
		expect(row.forecastLastTs).toBe("2027-01-01");
		expect(row.forecastQ50).toBe(363);
		expect(row.forecastChangePct).toBeCloseTo(10, 6);
		expect(row.forecastBandWidthPct).toBeCloseTo((66 / 363) * 100, 6);
		expect(row.forecastModel).toBe("timesfm-3.0-onnx:test");
	});

	it("returns null changes when history is shorter than the window", () => {
		const bundle = monthlyBundle();
		bundle.observations = bundle.observations.slice(-2);
		const row = analyzeSeries(bundle);
		expect(row.changeWindowPct).toBeNull();
		expect(row.change1yPct).toBeNull();
	});

	it("uses the latest forecast timestamp regardless of input order", () => {
		const bundle = monthlyBundle();
		bundle.forecast = [
			forecastPoint("a:test:monthly", "2027-02-01", 2, { q50: 400 }),
			forecastPoint("a:test:monthly", "2027-01-01", 1, { q50: 363 }),
		];
		const row = analyzeSeries(bundle);
		expect(row.forecastLastTs).toBe("2027-02-01");
		expect(row.forecastQ50).toBe(400);
	});
});

describe("annualizedVolatilityPct", () => {
	const weekdayDates = [
		"2026-12-14",
		"2026-12-15",
		"2026-12-16",
		"2026-12-17",
		"2026-12-18",
	];
	const weekendDates = [
		"2026-12-17",
		"2026-12-18",
		"2026-12-19",
		"2026-12-20",
		"2026-12-21",
	];

	it("returns null for too-few observations or non-positive values", () => {
		const short = [
			{ ts: "2026-12-18", value: 100 },
			{ ts: "2026-12-19", value: 101 },
		];
		expect(annualizedVolatilityPct(short, "daily", "2026-12-19")).toBeNull();
		const negative = [
			{ ts: "2026-12-17", value: 100 },
			{ ts: "2026-12-18", value: -1 },
			{ ts: "2026-12-19", value: 101 },
		];
		expect(annualizedVolatilityPct(negative, "daily", "2026-12-19")).toBeNull();
	});

	it("is zero for constant log returns", () => {
		const points = weekdayDates.map((ts, index) => ({
			ts,
			value: 100 * 1.1 ** index,
		}));
		expect(annualizedVolatilityPct(points, "daily", "2026-12-18")).toBeCloseTo(
			0,
			9,
		);
	});

	it("annualizes weekday trading series at 252 and calendar series at 365", () => {
		const values = [100, 110, 99, 108, 105];
		const weekday = weekdayDates.map((ts, index) => ({
			ts,
			value: values[index],
		}));
		const weekend = weekendDates.map((ts, index) => ({
			ts,
			value: values[index],
		}));
		const weekdayVol = annualizedVolatilityPct(weekday, "daily", "2026-12-18");
		const weekendVol = annualizedVolatilityPct(weekend, "daily", "2026-12-21");
		expect(weekdayVol).not.toBeNull();
		expect(weekendVol).not.toBeNull();
		expect((weekendVol ?? 0) / (weekdayVol ?? 1)).toBeCloseTo(
			Math.sqrt(365 / 252),
			6,
		);
	});
});

describe("annualizedVolatilityPct calendar metadata", () => {
	it("uses explicit calendar metadata instead of weekend heuristic", () => {
		const values = [100, 110, 99, 108, 105];
		const weekdayDates = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
		const points = weekdayDates.map((ts, index) => ({ ts, value: values[index] }));
		const trading = annualizedVolatilityPct(points, "daily", "2026-12-18", "trading");
		const calendar = annualizedVolatilityPct(points, "daily", "2026-12-18", "calendar");
		expect(trading).not.toBeNull();
		expect(calendar).not.toBeNull();
		expect((calendar ?? 0) / (trading ?? 1)).toBeCloseTo(
			Math.sqrt(365 / 252),
			6,
		);
	});
});

describe("computeTickerMargins", () => {
	it("derives net margin, YoY growth, and price 1y change from lens B bundles", () => {
		const quarters = [
			"2025-07-01",
			"2025-10-01",
			"2026-01-01",
			"2026-04-01",
			"2026-07-01",
		];
		const revenue = quarters.map((ts, index) => ({
			ts,
			value: 2000 + index * 100,
		}));
		const profit = quarters.map((ts, index) => ({
			ts,
			value: 200 + index * 20,
		}));
		const bundles = new Map<string, SeriesBundle>([
			[
				"b:ICBP:pendapatan",
				{
					meta: meta({
						id: "b:ICBP:pendapatan",
						lens: "B",
						frequency: "quarterly",
						title: "ICBP pendapatan",
					}),
					observations: revenue,
					forecast: [],
				},
			],
			[
				"b:ICBP:laba-bersih",
				{
					meta: meta({
						id: "b:ICBP:laba-bersih",
						lens: "B",
						frequency: "quarterly",
						title: "ICBP laba",
					}),
					observations: profit,
					forecast: [],
				},
			],
		]);
		const rows = computeTickerMargins(bundles);
		expect(rows).toHaveLength(1);
		const row = rows[0];
		expect(row.ticker).toBe("ICBP");
		expect(row.revenueTs).toBe("2026-07-01");
		expect(row.revenue).toBe(2400);
		expect(row.netProfit).toBe(280);
		expect(row.netMarginPct).toBeCloseTo((280 / 2400) * 100, 6);
		expect(row.netMarginPrevPct).toBeCloseTo((200 / 2000) * 100, 6);
		expect(row.netMarginDeltaPp).toBeCloseTo(
			(280 / 2400) * 100 - (200 / 2000) * 100,
			6,
		);
		expect(row.revenueYoyPct).toBeCloseTo(20, 6);
		expect(row.netProfitYoyPct).toBeCloseTo(40, 6);
		expect(row.priceLast).toBeNull();
	});

	it("skips incomplete tickers and sorts rows by ticker", () => {
		const bundle = (id: string): SeriesBundle => ({
			meta: meta({ id, lens: "B", frequency: "quarterly" }),
			observations: [{ ts: "2026-07-01", value: 10 }],
			forecast: [],
		});
		const bundles = new Map<string, SeriesBundle>([
			["b:MYOR:pendapatan", bundle("b:MYOR:pendapatan")],
			["b:MYOR:laba-bersih", bundle("b:MYOR:laba-bersih")],
			["b:ICBP:pendapatan", bundle("b:ICBP:pendapatan")],
			["b:ICBP:laba-bersih", bundle("b:ICBP:laba-bersih")],
			["b:INDF:pendapatan", bundle("b:INDF:pendapatan")],
			["b:TLKM:harga", bundle("b:TLKM:harga")],
		]);
		const rows = computeTickerMargins(bundles);
		expect(rows.map((row) => row.ticker)).toEqual(["ICBP", "MYOR"]);
	});
});

describe("summary and sorting", () => {
	it("computes lens summaries with medians and forecast coverage", () => {
		const monthly = analyzeSeries(monthlyBundle());
		const second = analyzeSeries({
			...monthlyBundle(),
			meta: meta({ id: "a:test:second", title: "Second" }),
			forecast: [],
			observations: monthlyBundle().observations.map((point) => ({
				ts: point.ts,
				value: point.value * 0.9,
			})),
		});
		const summaries = summarizeLenses([monthly, second], ["A"]);
		expect(summaries).toEqual([
			{
				lens: "A",
				seriesCount: 2,
				forecastCovered: 1,
				positiveWindow: 2,
				negativeWindow: 0,
				medianWindowPct: 10,
				median1yPct: monthly.change1yPct,
				latestDate: "2026-12-01",
			},
		]);
	});

	it("sorts null values last in both directions", () => {
		const rows = [
			{ ...analyzeSeries(monthlyBundle()), changeWindowPct: null },
			{
				...analyzeSeries(monthlyBundle()),
				changeWindowPct: 5,
				meta: meta({ title: "B" }),
			},
			{
				...analyzeSeries(monthlyBundle()),
				changeWindowPct: -2,
				meta: meta({ title: "A" }),
			},
		];
		expect(
			sortSeriesAnalyses(rows, "changeWindowPct", "desc").map(
				(row) => row.changeWindowPct,
			),
		).toEqual([5, -2, null]);
		expect(
			sortSeriesAnalyses(rows, "changeWindowPct", "asc").map(
				(row) => row.changeWindowPct,
			),
		).toEqual([-2, 5, null]);
	});

	it("builds analysis rows for every dashboard series", () => {
		const bundle = monthlyBundle();
		const dashboard: Dashboard = {
			snapshot_version: 1,
			generated_at: "2026-12-19T00:00:00Z",
			desktop_id: "test",
			series: [bundle.meta],
			observations: [],
			forecasts: [],
			events: [],
		};
		const rows = analyzeDashboard(
			dashboard,
			new Map([[bundle.meta.id, bundle]]),
		);
		expect(rows).toHaveLength(1);
		expect(rows[0].meta.id).toBe(bundle.meta.id);
	});

	it("returns null percentage change for zero baselines", () => {
		expect(pctChange(10, 0)).toBeNull();
		expect(pctChange(10, null)).toBeNull();
		expect(pctChange(10, 5)).toBe(100);
	});
});
