import { describe, expect, it } from "vitest";
import type { SeriesAnalysis, TickerMargin } from "./analysis";
import type { SeriesBundle } from "./data";
import {
	buildAllForecastsCsv,
	buildAllObservationsCsv,
	buildMarginsCsv,
	buildSeriesForecastCsv,
	buildSeriesObservationsCsv,
	buildSummaryCsv,
	exportFilename,
	exportSlug,
	toCsv,
} from "./export";
import type { Dashboard, ForecastPoint, SeriesMeta } from "./types";

function meta(overrides: Partial<SeriesMeta> = {}): SeriesMeta {
	return {
		id: "a:test:series",
		lens: "A",
		frequency: "daily",
		title: "Beras medium",
		unit: "IDR/kg",
		source: "PIHPS BI (sample)",
		category: "harga pangan",
		updated_at: "2026-12-19T00:00:00Z",
		...overrides,
	};
}

function forecast(): ForecastPoint {
	return {
		series_id: "a:test:series",
		ts: "2026-12-20",
		horizon: 1,
		q10: 15800,
		q20: 15850,
		q30: 15900,
		q40: 15920,
		q50: 15950,
		q60: 15980,
		q70: 16000,
		q80: 16040,
		q90: 16100,
		model: "timesfm-3.0-onnx:test",
		generated_at: "2026-12-19T16:00:00Z",
	};
}

function bundle(overrides: Partial<SeriesMeta> = {}): SeriesBundle {
	const rowMeta = meta(overrides);
	return {
		meta: rowMeta,
		observations: [
			{ ts: "2026-12-18", value: 15900 },
			{ ts: "2026-12-19", value: 15950 },
		],
		forecast: [{ ...forecast(), series_id: rowMeta.id }],
	};
}

describe("toCsv", () => {
	it("writes a BOM, CRLF rows, and escapes quotes, commas, newlines, and formulas", () => {
		const csv = toCsv(
			["name", "formula", "note", "dash", "num", "empty", "nan", "bool"],
			[
				{
					name: 'A, "B"',
					formula: "=SUM(A1)",
					note: "line1\nline2",
					dash: "-x",
					num: 1.5,
					empty: null,
					nan: Number.NaN,
					bool: true,
				},
			],
		);
		expect(csv.startsWith("\uFEFF")).toBe(true);
		expect(csv).toBe(
			"\uFEFFname,formula,note,dash,num,empty,nan,bool\r\n" +
				'"A, ""B""",\'=SUM(A1),"line1\nline2",\'-x,1.5,,,true\r\n',
		);
	});
});

describe("series exports", () => {
	it("exports observations with provenance columns", () => {
		const csv = buildSeriesObservationsCsv(bundle());
		const lines = csv
			.replace(/^\uFEFF/, "")
			.trim()
			.split("\r\n");
		expect(lines[0]).toBe(
			"series_id,lens,category,frequency,title,unit,source,ts,value",
		);
		expect(lines[1]).toBe(
			"a:test:series,A,harga pangan,daily,Beras medium,IDR/kg,PIHPS BI (sample),2026-12-18,15900",
		);
		expect(lines[2]).toBe(
			"a:test:series,A,harga pangan,daily,Beras medium,IDR/kg,PIHPS BI (sample),2026-12-19,15950",
		);
		expect(lines).toHaveLength(3);
	});

	it("exports all forecast quantiles and model metadata", () => {
		const csv = buildSeriesForecastCsv(bundle());
		const lines = csv.trim().split("\r\n");
		const header = lines[0].replace("\uFEFF", "").split(",");
		expect(header).toContain("q10");
		expect(header).toContain("q50");
		expect(header).toContain("q90");
		expect(header.at(-1)).toBe("generated_at");
		const row = lines[1].split(",");
		expect(row[header.indexOf("ts")]).toBe("2026-12-20");
		expect(row[header.indexOf("q50")]).toBe("15950");
		expect(row[header.indexOf("model")]).toBe("timesfm-3.0-onnx:test");
	});
});

describe("dashboard exports", () => {
	it("flattens every series in dashboard order for observations and forecasts", () => {
		const first = bundle();
		const second = bundle({
			id: "c:sku:indomie",
			lens: "C",
			frequency: "daily",
			title: "Indomie Goreng 85g",
			unit: "IDR/pcs",
			source: "Watchlist marketplace (seed demo)",
			category: "SKU ritel",
		});
		const dashboard: Dashboard = {
			snapshot_version: 1,
			generated_at: "2026-12-19T00:00:00Z",
			desktop_id: "test",
			series: [first.meta, second.meta, meta({ id: "missing" })],
			observations: [],
			forecasts: [],
			events: [],
		};
		const bundles = new Map<string, SeriesBundle>([
			[first.meta.id, first],
			[second.meta.id, second],
		]);
		const observations = buildAllObservationsCsv(dashboard, bundles)
			.trim()
			.split("\r\n");
		expect(observations).toHaveLength(5);
		expect(observations[1].startsWith("a:test:series,")).toBe(true);
		expect(observations[3].startsWith("c:sku:indomie,")).toBe(true);
		const forecasts = buildAllForecastsCsv(dashboard, bundles)
			.trim()
			.split("\r\n");
		expect(forecasts).toHaveLength(3);
		expect(forecasts[2]).toContain("c:sku:indomie");
	});

	it("exports the analysis summary with period tokens and derived metrics", () => {
		const analysis: SeriesAnalysis = {
			meta: meta(),
			lastTs: "2026-12-19",
			lastValue: 15950,
			changeWindowPct: 2.123456,
			change1yPct: 10.5,
			volatility1yPct: 12.345678,
			forecastPoints: 30,
			forecastLastTs: "2027-01-18",
			forecastQ10: 15800,
			forecastQ50: 15950,
			forecastQ90: 16100,
			forecastChangePct: 1.234567,
			forecastBandWidthPct: 1.8808777,
			forecastModel: "timesfm-3.0-onnx:test",
			forecastGeneratedAt: "2026-12-19T16:00:00Z",
		};
		const csv = buildSummaryCsv([analysis]);
		const lines = csv.trim().split("\r\n");
		const header = lines[0].replace("\uFEFF", "").split(",");
		expect(header).toContain("change_window");
		expect(header).toContain("volatility_1y_pct");
		expect(header).toContain("forecast_band_width_pct");
		const row = lines[1].split(",");
		expect(row[header.indexOf("change_window")]).toBe("30d");
		expect(row[header.indexOf("last_value")]).toBe("15950");
		expect(row[header.indexOf("change_window_pct")]).toBe("2.1235");
		expect(row[header.indexOf("volatility_1y_pct")]).toBe("12.3457");
		expect(row[header.indexOf("forecast_q50")]).toBe("15950");
	});

	it("exports ticker margins with derived ratios", () => {
		const row: TickerMargin = {
			ticker: "ICBP",
			revenueTs: "2026-07-01",
			revenue: 5105.7,
			netProfit: 605.1,
			netMarginPct: 11.8512,
			netMarginPrevPct: 11.5,
			netMarginDeltaPp: 0.3512,
			revenueYoyPct: 91.94,
			netProfitYoyPct: 97.81,
			priceLast: 20600,
			price1yPct: -5.2,
			revenueSource: "Laporan keuangan BEI (sample)",
			profitSource: "Laporan keuangan BEI (sample)",
			source: "Laporan keuangan BEI (sample)",
		};
		const csv = buildMarginsCsv([row]);
		const lines = csv
			.replace(/^\uFEFF/, "")
			.trim()
			.split("\r\n");
		expect(lines[0]).toBe(
			"ticker,revenue_ts,revenue_idr_billion,net_profit_idr_billion,net_margin_pct,net_margin_prev_pct,net_margin_delta_pp,revenue_yoy_pct,net_profit_yoy_pct,price_last,price_1y_pct,revenue_source,profit_source",
		);
		expect(lines[1]).toBe(
			"ICBP,2026-07-01,5105.7,605.1,11.8512,11.5,0.3512,91.94,97.81,20600,-5.2,Laporan keuangan BEI (sample),Laporan keuangan BEI (sample)",
		);
	});
});

describe("toCsv delimiter option", () => {
	it("writes semicolon-delimited CSV for Excel locale Indonesia and quotes semicolons", () => {
		const csv = toCsv(
			["name", "value"],
			[{ name: "A; B", value: "1,5" }],
			";",
		);
		expect(csv).toBe('\uFEFFname;value\r\n"A; B";1,5\r\n');
	});
});

describe("export naming", () => {
	it("builds safe slugs and dated filenames", () => {
		expect(exportSlug("a:pangan:cabai merah")).toBe("a-pangan-cabai-merah");
		expect(exportSlug("***")).toBe("data");
		expect(
			exportFilename("summary", "all lenses", new Date("2026-12-20T03:00:00Z")),
		).toBe("open-fmcg-summary-all-lenses-2026-12-20.csv");
	});
});
