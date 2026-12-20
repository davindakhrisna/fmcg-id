<script lang="ts">
import { LineChart } from "echarts/charts";
import {
	DataZoomComponent,
	GridComponent,
	MarkLineComponent,
	MarkPointComponent,
	TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { onMount } from "svelte";
import { axisTickStyle, buildChartModel } from "../lib/chart";
import type { SeriesBundle } from "../lib/data";
import { formatDate, parseIsoDate } from "../lib/format";
import { type Locale, seriesTitle, t } from "../lib/i18n";
import type { CalendarEvent } from "../lib/types";

echarts.use([
	LineChart,
	GridComponent,
	TooltipComponent,
	DataZoomComponent,
	MarkLineComponent,
	MarkPointComponent,
	CanvasRenderer,
]);

let {
	bundle,
	events,
	accent,
	locale = "id",
}: {
	bundle: SeriesBundle;
	events: CalendarEvent[];
	accent: string;
	locale?: Locale;
} = $props();

type RangeKey = "all" | "5y" | "1y" | "forecast";

let container: HTMLDivElement;
let chart: echarts.ECharts | null = null;
let resizeObserver: ResizeObserver | null = null;
let activeRange = $state<RangeKey | null>("all");
let programmaticZoom = false;
let model = $derived(buildChartModel(bundle, events, accent, locale));
let currentTickStyle: "day" | "tick" = "tick";

function syncTickStyle() {
	if (!chart || model.dates.length === 0) return;
	const option = chart.getOption() as unknown as {
		dataZoom?: Array<{ start?: number; end?: number }>;
	};
	const zoom = option.dataZoom?.[0];
	if (!zoom) return;
	const total = model.dates.length;
	const clampIndex = (value: number) => Math.max(0, Math.min(total - 1, value));
	const startIndex = clampIndex(
		Math.floor(((zoom.start ?? 0) / 100) * (total - 1)),
	);
	const endIndex = clampIndex(
		Math.ceil(((zoom.end ?? 100) / 100) * (total - 1)),
	);
	const spanDays =
		Math.abs(
			parseIsoDate(model.dates[endIndex]).getTime() -
				parseIsoDate(model.dates[startIndex]).getTime(),
		) / 86_400_000;
	const nextStyle = axisTickStyle(bundle.meta.frequency, spanDays);
	if (nextStyle === currentTickStyle) return;
	currentTickStyle = nextStyle;
	chart.setOption({
		xAxis: {
			axisLabel: {
				formatter: (value: string) => formatDate(value, nextStyle, locale),
			},
		},
	});
}

onMount(() => {
	if (!container) return;
	chart = echarts.init(container, undefined, { renderer: "canvas" });
	chart.setOption(model.option, { notMerge: true });
	currentTickStyle = model.tickStyle;
	resizeObserver = new ResizeObserver(() => {
		chart?.resize();
	});
	resizeObserver.observe(container);
	chart.on("datazoom", () => {
		syncTickStyle();
		if (programmaticZoom) {
			programmaticZoom = false;
		} else {
			activeRange = null;
		}
	});
	return () => {
		resizeObserver?.disconnect();
		chart?.dispose();
		chart = null;
	};
});

$effect(() => {
	const current = model;
	if (!chart) return;
	chart.setOption(current.option, { notMerge: true });
	currentTickStyle = current.tickStyle;
	activeRange = "all";
});

function zoomTo(range: RangeKey) {
	if (!chart || model.dates.length === 0) return;
	const total = model.dates.length;
	let startValue = 0;
	const endValue = total - 1;
	if (range === "5y" || range === "1y") {
		const lastDate = new Date(`${model.dates[total - 1]}T00:00:00Z`);
		const cutoff = new Date(lastDate);
		cutoff.setUTCFullYear(cutoff.getUTCFullYear() - (range === "5y" ? 5 : 1));
		const cutoffIso = cutoff.toISOString().slice(0, 10);
		const index = model.dates.findIndex((ts) => ts >= cutoffIso);
		startValue = index >= 0 ? index : 0;
	} else if (range === "forecast") {
		startValue = model.forecastZoomStartIndex;
	}
	programmaticZoom = true;
	chart.dispatchAction({
		type: "dataZoom",
		dataZoomIndex: 0,
		startValue,
		endValue,
	});
	activeRange = range;
}
</script>

<div class="chart-shell">
	<div class="chart-toolbar">
		<div class="range-tabs" role="group" aria-label={t(locale, "price.range")}>
			<button
				type="button"
				class={{ active: activeRange === "all" }}
				aria-pressed={activeRange === "all"}
				onclick={() => zoomTo("all")}>{t(locale, "price.range10y")}</button
			>
			<button
				type="button"
				class={{ active: activeRange === "5y" }}
				aria-pressed={activeRange === "5y"}
				onclick={() => zoomTo("5y")}>{t(locale, "price.range5y")}</button
			>
			<button
				type="button"
				class={{ active: activeRange === "1y" }}
				aria-pressed={activeRange === "1y"}
				onclick={() => zoomTo("1y")}>{t(locale, "price.range1y")}</button
			>
			<button
				type="button"
				class={{ active: activeRange === "forecast" }}
				aria-pressed={activeRange === "forecast"}
				disabled={!model.hasForecast}
				onclick={() => zoomTo("forecast")}>{t(locale, "price.rangeForecast")}</button
			>
		</div>
		<span class="zoom-hint">{t(locale, "price.scrollHint")}</span>
	</div>
	<div
		class="chart-canvas"
		bind:this={container}
		role="img"
		aria-label={t(locale, "price.chartAria", { title: seriesTitle(bundle.meta.title, locale) })}
	></div>
</div>

<style>
	.chart-shell {
		display: flex;
		flex-direction: column;
		padding: 4px 24px 14px;
		border-bottom: 1px solid var(--line);
	}

	.chart-toolbar {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
		border-bottom: 1px solid var(--line);
	}

	.range-tabs {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 18px;
	}

	.range-tabs button {
		position: relative;
		height: 34px;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--muted);
		font-family: var(--sans);
		font-size: 12px;
		font-weight: 500;
		transition: color 120ms ease;
	}

	.range-tabs button:hover:not(:disabled) {
		color: var(--text);
	}

	.range-tabs button.active {
		color: var(--amber);
	}

	.range-tabs button.active::after {
		content: "";
		position: absolute;
		left: 0;
		right: 0;
		bottom: -1px;
		height: 2px;
		background: var(--amber);
	}

	.range-tabs button:disabled {
		color: var(--faint);
	}

	.range-tabs button:focus-visible {
		outline-offset: 2px;
	}

	.zoom-hint {
		padding-bottom: 9px;
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
		white-space: nowrap;
	}

	.chart-canvas {
		width: 100%;
		height: 340px;
		margin-top: 10px;
	}

	@media (max-width: 900px) {
		.chart-shell {
			padding: 4px 16px 12px;
		}

		.chart-toolbar {
			align-items: flex-start;
			flex-direction: column;
			gap: 4px;
			padding-bottom: 8px;
		}

		.zoom-hint {
			padding-bottom: 0;
		}

		.chart-canvas {
			height: 280px;
		}
	}
</style>
