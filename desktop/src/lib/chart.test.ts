import { describe, expect, it } from "vitest";
import { axisTickStyle, buildChartModel } from "./chart";
import {
	type SeriesBundle,
	sparklinePoints,
	summarizeHorizonEvents,
	summarizeSeries,
} from "./data";
import { formatPctChange, formatValue, periodEndDate } from "./format";
import type { CalendarEvent, ForecastPoint } from "./types";

function monthlyBundle(observationCount = 2): SeriesBundle {
	const observations = [
		{ ts: "2026-11-01", value: 100 },
		{ ts: "2026-12-01", value: 105 },
	].slice(0, observationCount);
	const forecast: ForecastPoint[] = [
		{
			series_id: "a:test:monthly",
			ts: "2027-01-01",
			horizon: 1,
			q10: 104,
			q20: 105,
			q30: 106,
			q40: 107,
			q50: 108,
			q60: 109,
			q70: 110,
			q80: 111,
			q90: 112,
			model: "timesfm-3.0-onnx:test",
			generated_at: "2026-12-19T00:00:00Z",
		},
	];
	return {
		meta: {
			id: "a:test:monthly",
			lens: "A",
			frequency: "monthly",
			title: "Test bulanan",
			unit: "indeks",
			source: "test",
			category: "makro",
			updated_at: "2026-12-19T00:00:00Z",
		},
		observations,
		forecast,
	};
}

const EVENTS: CalendarEvent[] = [
	{ ts: "2026-11-25", kind: "payday", label: "Tanggal gajian" },
	{ ts: "2026-12-25", kind: "nataru", label: "Natal" },
	{ ts: "2027-01-01", kind: "nataru", label: "Tahun Baru" },
];

describe("buildChartModel calendar annotation bucketing", () => {
	it("buckets events into monthly category dates for tooltip and markLine", () => {
		const model = buildChartModel(monthlyBundle(), EVENTS, "#ffb000");
		expect(model.tooltipByDate.get("2026-12-01")?.eventLabels).toContain(
			"Natal",
		);
		expect(model.tooltipByDate.get("2027-01-01")?.eventLabels).toContain(
			"Tahun Baru",
		);
		expect(model.tooltipByDate.get("2026-11-01")?.eventLabels).toEqual([]);

		const option = model.option as {
			series: Array<{
				markLine?: {
					data?: Array<{ xAxis?: string; label?: { formatter?: string } }>;
				};
			}>;
		};
		const markData = option.series.at(-1)?.markLine?.data ?? [];
		const xAxisValues = markData.map((item) => item.xAxis);
		expect(xAxisValues).toContain("2027-01-01");
		expect(xAxisValues).toContain("2026-12-01");
		expect(xAxisValues).not.toContain("2026-12-25");
		expect(xAxisValues).toContain("2027-01-01");
	});
});

describe("summarizeSeries short history", () => {
	it("returns null change for series with no full change window", () => {
		const shortDaily: SeriesBundle = {
			meta: {
				id: "c:sku:short",
				lens: "C",
				frequency: "daily",
				title: "Short",
				unit: "IDR/pcs",
				source: "test",
				category: "SKU ritel",
				updated_at: "2026-12-19T00:00:00Z",
			},
			observations: Array.from({ length: 30 }, (_, index) => ({
				ts: `2026-11-${String(index + 1).padStart(2, "0")}`,
				value: 1000 + index,
			})),
			forecast: [],
		};
		const summary = summarizeSeries(shortDaily);
		expect(summary.last?.value).toBe(1029);
		expect(summary.changePct).toBeNull();

		const longDaily: SeriesBundle = {
			...shortDaily,
			observations: Array.from({ length: 31 }, (_, index) => ({
				ts: `2026-12-${String(index + 1).padStart(2, "0")}`,
				value: 1000 + index,
			})),
		};
		const longSummary = summarizeSeries(longDaily);
		expect(longSummary.changePct).toBeCloseTo(3, 5);
	});
});

describe("format and tick helpers", () => {
	it("formats values and chooses day ticks only for short daily windows", () => {
		expect(formatValue(15900, "IDR/kg")).toBe("Rp 15.900");
		expect(formatValue(1.96, "%")).toBe("1,96%");
		expect(formatPctChange(-2.34)).toBe("−2,3%");
		expect(axisTickStyle("daily", 200)).toBe("day");
		expect(axisTickStyle("daily", 201)).toBe("tick");
		expect(axisTickStyle("monthly", 30)).toBe("tick");
		expect(periodEndDate("2027-01-01", "monthly")).toBe("2027-01-31");
		expect(periodEndDate("2026-10-01", "quarterly")).toBe("2026-12-31");
		expect(periodEndDate("2026-12-19", "daily")).toBe("2026-12-19");
	});
});

describe("forecast horizon calendar events", () => {
	it("includes events after the start of the final monthly forecast period", () => {
		const labels = summarizeHorizonEvents(
			[
				{ ts: "2026-12-25", kind: "nataru", label: "Natal" },
				{ ts: "2026-12-25", kind: "payday", label: "Tanggal gajian" },
				{ ts: "2027-01-25", kind: "payday", label: "Tanggal gajian" },
				{ ts: "2027-02-05", kind: "nataru", label: "Di luar horizon" },
			],
			"2026-12-01",
			"2027-01-01",
			"monthly",
		);
		expect(labels).toEqual(["Natal", "2× gajian"]);
	});
});

describe("sparklinePoints", () => {
	it("returns empty path for fewer than two points and normalized coordinates otherwise", () => {
		expect(sparklinePoints([], 54, 18, 30)).toBe("");
		expect(sparklinePoints([{ ts: "2026-12-19", value: 10 }], 54, 18, 30)).toBe(
			"",
		);
		const points = [
			{ ts: "2026-12-17", value: 10 },
			{ ts: "2026-12-18", value: 15 },
			{ ts: "2026-12-19", value: 20 },
		];
		const path = sparklinePoints(points, 54, 18, 30);
		const coordinates = path.split(" ").map((pair) => pair.split(","));
		expect(coordinates).toEqual([
			["0.0", "18.0"],
			["27.0", "9.0"],
			["54.0", "0.0"],
		]);
	});
});
