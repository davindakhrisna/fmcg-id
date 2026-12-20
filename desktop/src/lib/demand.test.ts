import { describe, expect, it } from "vitest";
import type { SeriesAnalysis, TickerMargin } from "./analysis";
import { buildDemandOverview, isDemandSeries } from "./demand";
import type { SeriesMeta } from "./types";

function meta(overrides: Partial<SeriesMeta> = {}): SeriesMeta {
	return {
		id: "a:makro:indeks-penjualan-riil",
		lens: "A",
		frequency: "monthly",
		title: "Indeks Penjualan Riil (IPR)",
		unit: "indeks",
		source: "BI (sample)",
		category: "makro",
		updated_at: "2026-12-19T00:00:00Z",
		...overrides,
	};
}

function analysis(
	overrides: Partial<SeriesAnalysis> & { meta?: SeriesMeta } = {},
): SeriesAnalysis {
	return {
		meta: meta(),
		lastTs: "2026-11-01",
		lastValue: 162.5,
		changeWindowPct: 1.5,
		change1yPct: 4.2,
		volatility1yPct: 3,
		forecastPoints: 12,
		forecastLastTs: "2027-11-01",
		forecastQ10: 160,
		forecastQ50: 165,
		forecastQ90: 170,
		forecastChangePct: 1.54,
		forecastBandWidthPct: 6,
		forecastModel: "timesfm-3.0-onnx:test",
		forecastGeneratedAt: "2026-12-19T00:00:00Z",
		...overrides,
	};
}

function margin(overrides: Partial<TickerMargin> = {}): TickerMargin {
	return {
		ticker: "ICBP",
		revenueTs: "2026-07-01",
		revenue: 5105.7,
		netProfit: 605.1,
		netMarginPct: 11.85,
		netMarginPrevPct: 11.5,
		netMarginDeltaPp: 0.35,
		revenueYoyPct: 6.6,
		netProfitYoyPct: 9.3,
		priceLast: 20600,
		price1yPct: -5.2,
		revenueSource: "BEI (sample)",
		profitSource: "BEI (sample)",
		source: "BEI (sample)",
		...overrides,
	};
}

describe("isDemandSeries", () => {
	it("recognizes macro demand series and explicit demand category", () => {
		expect(isDemandSeries(meta())).toBe(true);
		expect(
			isDemandSeries(
				meta({
					id: "a:makro:survei-konsumen",
					title: "Survei Konsumen (SK)",
				}),
			),
		).toBe(true);
		expect(
			isDemandSeries(
				meta({
					id: "a:demand:volume-ritel",
					title: "Volume ritel",
					category: "permintaan",
				}),
			),
		).toBe(true);
		expect(
			isDemandSeries(
				meta({
					id: "a:pangan:beras-medium",
					title: "Beras medium",
					category: "harga pangan",
				}),
			),
		).toBe(false);
		expect(
			isDemandSeries(
				meta({
					id: "b:ICBP:harga",
					lens: "B",
					frequency: "daily",
					category: "saham",
				}),
			),
		).toBe(false);
	});
});

describe("buildDemandOverview", () => {
	it("builds five signals and retail breadth from available series", () => {
		const rows: SeriesAnalysis[] = [
			analysis(),
			analysis({
				meta: meta({
					id: "a:makro:survei-konsumen",
					title: "Survei Konsumen (SK)",
				}),
				lastValue: 118.4,
				changeWindowPct: -0.6,
			}),
			analysis({
				meta: meta({
					id: "a:makro:inflasi-ihk",
					title: "Inflasi IHK (YoY)",
					unit: "%",
				}),
				lastValue: 2.86,
				changeWindowPct: -2.1,
				change1yPct: -1.2,
			}),
			analysis({
				meta: meta({
					id: "a:pangan:cabai-merah",
					title: "Cabai merah keriting",
					frequency: "daily",
					category: "harga pangan",
					unit: "IDR/kg",
				}),
				changeWindowPct: 10.3,
				change1yPct: 4.1,
			}),
			analysis({
				meta: meta({
					id: "c:sku:indomie-goreng-85g",
					lens: "C",
					frequency: "daily",
					title: "Indomie Goreng 85g",
					unit: "IDR/pcs",
					category: "SKU ritel",
				}),
				changeWindowPct: 1.2,
			}),
			analysis({
				meta: meta({
					id: "c:sku:aqua-600ml",
					lens: "C",
					frequency: "daily",
					title: "Aqua 600ml",
					unit: "IDR/botol",
					category: "SKU ritel",
				}),
				changeWindowPct: -0.8,
			}),
		];
		const margins = [
			margin({ ticker: "ICBP", revenueYoyPct: 6.6 }),
			margin({ ticker: "INDF", revenueYoyPct: 4.2 }),
			margin({ ticker: "UNVR", revenueYoyPct: -2.4 }),
		];
		const overview = buildDemandOverview(rows, margins);
		expect(overview.indicators.map((row) => row.meta.id)).toEqual([
			"a:makro:indeks-penjualan-riil",
			"a:makro:survei-konsumen",
		]);
		expect(overview.pricePressure).toHaveLength(1);
		expect(overview.signals).toHaveLength(5);
		expect(overview.signals[0].value).toBe(162.5);
		expect(overview.signals[3].value).toBeCloseTo(4.2, 6);
		expect(overview.signals[3].count).toBe(3);
		expect(overview.signals[3].up).toBe(2);
		expect(overview.signals[3].down).toBe(1);
		expect(overview.signals[4].value).toBeCloseTo(0.2, 6);
		expect(overview.signals[4].count).toBe(2);
		expect(overview.signals[4].up).toBe(1);
		expect(overview.signals[4].down).toBe(1);
		expect(overview.latestDate).toBe("2026-11-01");
	});

	it("reports empty state when no series exist", () => {
		const overview = buildDemandOverview([], []);
		expect(overview.hasData).toBe(false);
		expect(overview.signals.every((signal) => signal.value === null)).toBe(
			true,
		);
		expect(overview.latestDate).toBeNull();
	});
});
