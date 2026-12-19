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
}: {
	bundle: SeriesBundle;
	events: CalendarEvent[];
	accent: string;
} = $props();

type RangeKey = "all" | "5y" | "1y" | "forecast";

let container: HTMLDivElement;
let chart: echarts.ECharts | null = null;
let resizeObserver: ResizeObserver | null = null;
let activeRange = $state<RangeKey | null>("all");
let programmaticZoom = false;
let model = $derived(buildChartModel(bundle, events, accent));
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
				formatter: (value: string) => formatDate(value, nextStyle),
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

<div class="chart-shell" style:--accent={accent}>
	<div class="chart-toolbar">
		<span class="zoom-hint">Scroll untuk zoom · geser untuk menelusuri</span>
		<div class="range-chips" role="group" aria-label="Rentang grafik">
			<button
				type="button"
				class={{ active: activeRange === "all" }}
				aria-pressed={activeRange === "all"}
				onclick={() => zoomTo("all")}>10 tahun</button
			>
			<button
				type="button"
				class={{ active: activeRange === "5y" }}
				aria-pressed={activeRange === "5y"}
				onclick={() => zoomTo("5y")}>5 tahun</button
			>
			<button
				type="button"
				class={{ active: activeRange === "1y" }}
				aria-pressed={activeRange === "1y"}
				onclick={() => zoomTo("1y")}>1 tahun</button
			>
			<button
				type="button"
				class={{ active: activeRange === "forecast" }}
				aria-pressed={activeRange === "forecast"}
				disabled={!model.hasForecast}
				onclick={() => zoomTo("forecast")}>Fokus proyeksi</button
			>
		</div>
	</div>
	<div
		class="chart-canvas"
		bind:this={container}
		role="img"
		aria-label={`Grafik ${bundle.meta.title}: observasi historis dan proyeksi`}
	></div>
</div>

<style>
	.chart-shell {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.chart-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 2px 0 4px;
	}

	.zoom-hint {
		font-size: 11px;
		color: var(--muted-2);
	}

	.range-chips {
		display: inline-flex;
		gap: 3px;
		padding: 3px;
		border-radius: 9px;
		border: 1px solid var(--line-soft);
		background: rgba(11, 18, 16, 0.55);
	}

	.range-chips button {
		padding: 5px 9px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--muted);
		font-family: var(--mono);
		font-size: 10px;
		transition:
			background-color 140ms ease,
			color 140ms ease;
	}

	.range-chips button:hover:not(:disabled) {
		color: var(--paper);
	}

	.range-chips button.active {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
	}

	.range-chips button:disabled {
		opacity: 0.38;
	}

	.range-chips button:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}

	.chart-canvas {
		width: 100%;
		height: 324px;
	}
</style>
