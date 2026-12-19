import type { EChartsCoreOption } from "echarts/core";
import type { SeriesBundle } from "./data";
import {
	escapeHtml,
	formatCompact,
	formatDate,
	formatValue,
	hexToRgba,
	parseIsoDate,
} from "./format";
import type { CalendarEvent, ForecastPoint, Frequency } from "./types";

export interface TooltipInfo {
	ts: string;
	kind: "obs" | "forecast";
	value?: number;
	forecast?: ForecastPoint;
	eventLabels: string[];
}

export interface ChartModel {
	option: EChartsCoreOption;
	tooltipByDate: Map<string, TooltipInfo>;
	dates: string[];
	lastObsIndex: number;
	hasForecast: boolean;
	forecastZoomStartIndex: number;
	tickStyle: "day" | "tick";
}

export function axisTickStyle(
	frequency: Frequency,
	spanDays: number,
): "day" | "tick" {
	return frequency === "daily" && spanDays <= 200 ? "day" : "tick";
}

function renderTooltip(
	params: unknown,
	lookup: Map<string, TooltipInfo>,
	unit: string,
): string {
	const list = Array.isArray(params)
		? (params as { axisValue?: string | number }[])
		: [];
	const raw = list[0]?.axisValue;
	const ts = typeof raw === "string" ? raw : "";
	const info = lookup.get(ts);
	if (!info) return "";
	const eventHtml =
		info.eventLabels.length > 0
			? `<div class="tt-event">${info.eventLabels.map(escapeHtml).join(" · ")}</div>`
			: "";
	const head = `<div class="tt-date">${escapeHtml(formatDate(ts, "long"))}</div>${eventHtml}`;
	if (info.kind === "obs" && info.value !== undefined) {
		return `<div class="tt-card">${head}<div class="tt-row"><span>Observasi</span><strong>${escapeHtml(formatValue(info.value, unit))}</strong></div></div>`;
	}
	const point = info.forecast;
	if (!point) return "";
	return `<div class="tt-card">${head}
<div class="tt-kind">Proyeksi · langkah +${point.horizon}</div>
<div class="tt-row"><span>Median (q50)</span><strong>${escapeHtml(formatValue(point.q50, unit))}</strong></div>
<div class="tt-row"><span>Rentang 80% (q10–q90)</span><span>${escapeHtml(formatValue(point.q10, unit))} – ${escapeHtml(formatValue(point.q90, unit))}</span></div>
<div class="tt-row"><span>Rentang 40% (q30–q70)</span><span>${escapeHtml(formatValue(point.q30, unit))} – ${escapeHtml(formatValue(point.q70, unit))}</span></div>
</div>`;
}

const EVENT_TAIL_STEPS: Record<string, number> = {
	daily: 90,
	monthly: 12,
	quarterly: 6,
};

const FORECAST_ZOOM_TAIL: Record<string, number> = {
	daily: 120,
	monthly: 36,
	quarterly: 12,
};

export function buildChartModel(
	bundle: SeriesBundle,
	events: CalendarEvent[],
	accent: string,
): ChartModel {
	const { meta, observations, forecast } = bundle;
	if (observations.length === 0) {
		return {
			option: {
				graphic: {
					type: "text",
					left: "center",
					top: "middle",
					style: {
						text: "Belum ada observasi untuk seri ini",
						fill: "#93a297",
						fontFamily: "Instrument Sans, sans-serif",
						fontSize: 14,
					},
				},
			},
			tooltipByDate: new Map(),
			dates: [],
			lastObsIndex: 0,
			hasForecast: false,
			forecastZoomStartIndex: 0,
			tickStyle: "tick",
		};
	}

	const lastObs = observations[observations.length - 1];
	const obsByTs = new Map(observations.map((point) => [point.ts, point.value]));
	const forecastByTs = new Map(forecast.map((point) => [point.ts, point]));
	const dates = [
		...new Set([
			...observations.map((point) => point.ts),
			...forecast.map((point) => point.ts),
		]),
	].sort();

	const bucketEventDate = (ts: string): string | null => {
		if (dates.length === 0 || ts < dates[0] || ts > dates[dates.length - 1]) {
			return null;
		}
		let low = 0;
		let high = dates.length - 1;
		let found: string | null = null;
		while (low <= high) {
			const mid = (low + high) >> 1;
			if (dates[mid] <= ts) {
				found = dates[mid];
				low = mid + 1;
			} else {
				high = mid - 1;
			}
		}
		return found;
	};

	const eventsByDate = new Map<string, string[]>();
	for (const event of events) {
		if (event.kind === "payday") continue;
		const bucket = bucketEventDate(event.ts);
		if (!bucket) continue;
		const list = eventsByDate.get(bucket) ?? [];
		if (!list.includes(event.label)) list.push(event.label);
		eventsByDate.set(bucket, list);
	}

	const obsData: (number | null)[] = [];
	const low80: (number | null)[] = [];
	const span80: (number | null)[] = [];
	const low40: (number | null)[] = [];
	const span40: (number | null)[] = [];
	const median: (number | null)[] = [];
	const tooltipByDate = new Map<string, TooltipInfo>();

	for (const ts of dates) {
		const obsValue = obsByTs.get(ts);
		obsData.push(obsValue ?? null);
		const point = forecastByTs.get(ts);
		if (point) {
			low80.push(point.q10);
			span80.push(point.q90 - point.q10);
			low40.push(point.q30);
			span40.push(point.q70 - point.q30);
			median.push(point.q50);
		} else if (ts === lastObs.ts) {
			low80.push(lastObs.value);
			span80.push(0);
			low40.push(lastObs.value);
			span40.push(0);
			median.push(lastObs.value);
		} else {
			low80.push(null);
			span80.push(null);
			low40.push(null);
			span40.push(null);
			median.push(null);
		}
		const eventLabels = eventsByDate.get(ts) ?? [];
		if (obsValue !== undefined) {
			tooltipByDate.set(ts, { ts, kind: "obs", value: obsValue, eventLabels });
		} else if (point) {
			tooltipByDate.set(ts, {
				ts,
				kind: "forecast",
				forecast: point,
				eventLabels,
			});
		}
	}

	const tailSteps = EVENT_TAIL_STEPS[meta.frequency] ?? 6;
	const lowerTs =
		observations[Math.max(0, observations.length - 1 - tailSteps)]?.ts ??
		lastObs.ts;
	const upperTs = dates[dates.length - 1];
	const seenEvents = new Set<string>();
	const eventMarks: Record<string, unknown>[] = [];
	for (const event of events) {
		if (event.kind === "payday") continue;
		const bucket = bucketEventDate(event.ts);
		if (!bucket || bucket < lowerTs || bucket > upperTs) continue;
		const key = `${bucket}|${event.label}`;
		if (seenEvents.has(key)) continue;
		seenEvents.add(key);
		eventMarks.push({
			xAxis: bucket,
			label: { show: false },
			lineStyle: {
				color: "rgba(242, 181, 68, 0.32)",
				type: "dashed",
				width: 1,
			},
		});
	}
	if (forecast.length > 0) {
		eventMarks.unshift({
			xAxis: forecast[0].ts,
			label: {
				show: true,
				formatter: "proyeksi",
				position: "insideEndTop",
				color: accent,
				fontFamily: "IBM Plex Mono, monospace",
				fontSize: 9,
				padding: [0, 0, 2, 0],
			},
			lineStyle: { color: hexToRgba(accent, 0.45), type: "solid", width: 1 },
		});
	}

	const forecastZoomTail = FORECAST_ZOOM_TAIL[meta.frequency] ?? 12;
	const lastObsIndex = dates.indexOf(lastObs.ts);
	const totalSpanDays = Math.max(
		0,
		(parseIsoDate(dates[dates.length - 1]).getTime() -
			parseIsoDate(dates[0]).getTime()) /
			86_400_000,
	);
	const tickStyle = axisTickStyle(meta.frequency, totalSpanDays);

	const option: EChartsCoreOption = {
		animationDuration: 480,
		animationDurationUpdate: 260,
		animationEasing: "cubicOut",
		grid: { left: 56, right: 18, top: 28, bottom: 60 },
		xAxis: {
			type: "category",
			data: dates,
			boundaryGap: false,
			axisLine: { lineStyle: { color: "#24352c" } },
			axisTick: { show: false },
			axisLabel: {
				color: "#86988c",
				fontFamily: "IBM Plex Mono, monospace",
				fontSize: 10,
				hideOverlap: true,
				margin: 12,
				formatter: (value: string) => formatDate(value, tickStyle),
			},
			splitLine: { show: false },
		},
		yAxis: {
			type: "value",
			scale: true,
			axisLine: { show: false },
			axisTick: { show: false },
			axisLabel: {
				color: "#86988c",
				fontFamily: "IBM Plex Mono, monospace",
				fontSize: 10,
				formatter: (value: number) => formatCompact(value),
			},
			splitLine: {
				lineStyle: { color: "rgba(36, 53, 44, 0.65)", type: "dashed" },
			},
		},
		tooltip: {
			trigger: "axis",
			className: "fmcg-tooltip",
			confine: true,
			backgroundColor: "#0c1410",
			borderColor: "#2b3d33",
			borderWidth: 1,
			padding: 0,
			transitionDuration: 0,
			axisPointer: {
				type: "line",
				lineStyle: { color: "#3b5144", width: 1, type: "dashed" },
			},
			formatter: (params: unknown) =>
				renderTooltip(params, tooltipByDate, meta.unit),
		},
		dataZoom: [
			{
				type: "inside",
				start: 0,
				end: 100,
				throttle: 50,
				zoomOnMouseWheel: true,
				moveOnMouseMove: true,
				moveOnMouseWheel: false,
			},
			{
				type: "slider",
				start: 0,
				end: 100,
				height: 20,
				bottom: 8,
				borderColor: "transparent",
				backgroundColor: "rgba(13, 20, 17, 0.85)",
				fillerColor: hexToRgba(accent, 0.14),
				handleStyle: { color: accent, borderColor: accent },
				moveHandleStyle: { color: accent },
				dataBackground: {
					lineStyle: { color: "#2a3c32" },
					areaStyle: { color: "rgba(42, 60, 50, 0.35)" },
				},
				selectedDataBackground: {
					lineStyle: { color: accent, opacity: 0.6 },
					areaStyle: { color: hexToRgba(accent, 0.14) },
				},
				textStyle: {
					color: "#7e9084",
					fontFamily: "IBM Plex Mono, monospace",
					fontSize: 9,
				},
				brushSelect: false,
			},
		],
		series: [
			{
				name: "ci80-low",
				type: "line",
				data: low80,
				stack: "ci80",
				symbol: "none",
				silent: true,
				lineStyle: { opacity: 0 },
				areaStyle: { opacity: 0 },
				emphasis: { disabled: true },
				z: 1,
			},
			{
				name: "ci80",
				type: "line",
				data: span80,
				stack: "ci80",
				symbol: "none",
				silent: true,
				lineStyle: { opacity: 0 },
				areaStyle: { color: hexToRgba(accent, 0.12) },
				emphasis: { disabled: true },
				z: 1,
			},
			{
				name: "ci40-low",
				type: "line",
				data: low40,
				stack: "ci40",
				symbol: "none",
				silent: true,
				lineStyle: { opacity: 0 },
				areaStyle: { opacity: 0 },
				emphasis: { disabled: true },
				z: 2,
			},
			{
				name: "ci40",
				type: "line",
				data: span40,
				stack: "ci40",
				symbol: "none",
				silent: true,
				lineStyle: { opacity: 0 },
				areaStyle: { color: hexToRgba(accent, 0.2) },
				emphasis: { disabled: true },
				z: 2,
			},
			{
				name: "observasi",
				type: "line",
				data: obsData,
				symbol: "none",
				sampling: "lttb",
				lineStyle: { color: "#f1ecdd", width: 2 },
				itemStyle: { color: "#f1ecdd" },
				areaStyle: {
					color: {
						type: "linear",
						x: 0,
						y: 0,
						x2: 0,
						y2: 1,
						colorStops: [
							{ offset: 0, color: "rgba(241, 236, 221, 0.08)" },
							{ offset: 1, color: "rgba(241, 236, 221, 0)" },
						],
					},
				},
				z: 4,
				markPoint: {
					silent: true,
					symbol: "circle",
					symbolSize: 9,
					itemStyle: { color: "#f1ecdd", borderColor: accent, borderWidth: 2 },
					label: { show: false },
					data: [{ coord: [lastObs.ts, lastObs.value] }],
				},
			},
			{
				name: "proyeksi",
				type: "line",
				data: median,
				symbol: "none",
				lineStyle: { color: accent, width: 2.2, type: "dashed" },
				itemStyle: { color: accent },
				z: 5,
				markLine: {
					silent: true,
					animation: false,
					symbol: ["none", "none"],
					data: eventMarks,
				},
			},
		],
	};

	return {
		option,
		tooltipByDate,
		dates,
		lastObsIndex,
		hasForecast: forecast.length > 0,
		forecastZoomStartIndex: Math.max(0, lastObsIndex - forecastZoomTail),
		tickStyle,
	};
}
