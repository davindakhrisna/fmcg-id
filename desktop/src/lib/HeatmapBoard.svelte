<script lang="ts">
import { analyzeDashboard, type SeriesAnalysis } from "../lib/analysis";
import type { SeriesBundle } from "../lib/data";
import {
	deltaDirection,
	formatPctChange,
	formatValueWithUnit,
	frequencyLabel,
} from "../lib/format";
import {
	categoryLabel,
	type Locale,
	seriesTitle,
	sourceLabel,
	t,
} from "../lib/i18n";
import type { Dashboard, Lens } from "../lib/types";
import Select from "./Select.svelte";

let {
	dashboard,
	bundles,
	locale = "id",
	onSelectSeries,
}: {
	dashboard: Dashboard;
	bundles: Map<string, SeriesBundle>;
	locale?: Locale;
	onSelectSeries: (id: string) => void;
} = $props();

let filter = $state<"all" | Lens>("all");
let analyses = $derived(analyzeDashboard(dashboard, bundles));
let filtered = $derived(
	filter === "all"
		? analyses
		: analyses.filter((row) => row.meta.lens === filter),
);
let sorted = $derived(
	[...filtered].sort((a, b) => {
		const av = a.changeWindowPct;
		const bv = b.changeWindowPct;
		if (av === null && bv === null)
			return a.meta.title.localeCompare(b.meta.title);
		if (av === null) return 1;
		if (bv === null) return -1;
		return bv - av;
	}),
);
let maxAbsChange = $derived(
	Math.max(
		1,
		...filtered.map((row) =>
			row.changeWindowPct === null ? 0 : Math.abs(row.changeWindowPct),
		),
	),
);
let rising = $derived(
	filtered.filter((row) => (row.changeWindowPct ?? 0) > 0).length,
);
let falling = $derived(
	filtered.filter((row) => (row.changeWindowPct ?? 0) < 0).length,
);
let filterOptions = $derived([
	{ value: "all", label: t(locale, "heatmap.all") },
	{ value: "A", label: `A ${t(locale, "lens.A.short")}` },
	{ value: "B", label: `B ${t(locale, "lens.B.short")}` },
	{ value: "C", label: `C ${t(locale, "lens.C.short")}` },
]);

function tileStyle(row: SeriesAnalysis): string {
	const change = row.changeWindowPct;
	if (change === null || change === 0) {
		return "background: var(--surface); border-color: var(--line);";
	}
	const intensity = Math.min(1, Math.abs(change) / maxAbsChange);
	const alpha = 0.08 + intensity * 0.28;
	const rgb = change > 0 ? "255, 176, 0" : "255, 107, 0";
	return `background: rgba(${rgb}, ${alpha.toFixed(3)}); border-color: rgba(${rgb}, ${(0.28 + intensity * 0.4).toFixed(3)});`;
}
</script>

<div class="heatmap-board">
	<header class="heatmap-head">
		<div>
			<h1>{t(locale, "heatmap.title")}</h1>
			<p class="subtitle">{t(locale, "heatmap.subtitle")}</p>
		</div>
		<div class="heatmap-controls">
			<label class="filter-field">
				<span>{t(locale, "heatmap.filter")}</span>
				<Select
					value={filter}
					options={filterOptions}
					ariaLabel={t(locale, "heatmap.filter")}
					onChange={(value) => (filter = value as "all" | Lens)}
				/>
			</label>
		</div>
	</header>

	<div class="heatmap-facts mono">
		<span>{t(locale, "heatmap.count", { count: filtered.length })}</span>
		<span class="sep">|</span>
		<span>{t(locale, "heatmap.rising", { count: rising })}</span>
		<span class="sep">|</span>
		<span>{t(locale, "heatmap.falling", { count: falling })}</span>
		<span class="sep">|</span>
		<span>{t(locale, "heatmap.windowLabel")}</span>
	</div>

	<div class="heatmap-legend" aria-label={t(locale, "heatmap.legend")}>
		<span class="legend-title mono">{t(locale, "heatmap.legend")}</span>
		<span class="legend-item">
			<i class="swatch strong-down"></i>{t(locale, "heatmap.downStrong")}
		</span>
		<span class="legend-item">
			<i class="swatch down"></i>{t(locale, "heatmap.down")}
		</span>
		<span class="legend-item">
			<i class="swatch neutral"></i>{t(locale, "heatmap.neutral")}
		</span>
		<span class="legend-item">
			<i class="swatch up"></i>{t(locale, "heatmap.up")}
		</span>
		<span class="legend-item">
			<i class="swatch strong-up"></i>{t(locale, "heatmap.upStrong")}
		</span>
	</div>

	{#if sorted.length === 0}
		<div class="center-state">
			<p>{t(locale, "heatmap.empty")}</p>
		</div>
	{:else}
		<div class="heatmap-grid">
			{#each sorted as row (row.meta.id)}
				<button
					type="button"
					class="heat-cell"
					style={tileStyle(row)}
					title={`${sourceLabel(row.meta.source, locale)} | ${row.meta.unit}`}
					onclick={() => onSelectSeries(row.meta.id)}
				>
					<span class="cell-top mono">
						<span class="cell-lens">{row.meta.lens}</span>
						<span>{categoryLabel(row.meta.category, locale)}</span>
						<span>{frequencyLabel(row.meta.frequency, locale)}</span>
					</span>
					<strong class="cell-title">{seriesTitle(row.meta.title, locale)}</strong>
					<span class="cell-value mono">
						{row.lastValue === null
							? "-"
							: formatValueWithUnit(row.lastValue, row.meta.unit, locale)}
					</span>
					<span class="cell-foot mono">
						<span class={["delta", deltaDirection(row.changeWindowPct)]}>
							{row.changeWindowPct === null
								? "-"
								: formatPctChange(row.changeWindowPct, locale)}
						</span>
						<span class="cell-label">{t(locale, "heatmap.recent")}</span>
						{#if row.change1yPct !== null}
							<span class="cell-year">
								{t(locale, "heatmap.oneYear")} {formatPctChange(row.change1yPct, locale)}
							</span>
						{/if}
					</span>
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.heatmap-board {
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 20px 24px 28px;
		overflow-y: auto;
		background: var(--ink);
	}

	.heatmap-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 14px 24px;
		padding-bottom: 14px;
		border-bottom: 1px solid var(--line);
	}

	.heatmap-head h1 {
		font-family: var(--display);
		font-size: clamp(24px, 2.2vw, 30px);
		font-weight: 600;
		line-height: 1.1;
		letter-spacing: -0.02em;
	}

	.subtitle {
		margin-top: 8px;
		max-width: 660px;
		font-size: 13px;
		line-height: 1.45;
		color: var(--muted);
	}

	.heatmap-controls {
		display: flex;
		align-items: flex-end;
		gap: 12px;
	}

	.filter-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: 170px;
	}

	.filter-field > span {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}

	.heatmap-facts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-size: 11px;
		color: var(--muted);
	}

	.sep {
		color: var(--line-strong);
	}

	.heatmap-legend {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}

	.legend-title {
		color: var(--faint);
	}

	.legend-item {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.swatch {
		display: inline-block;
		width: 12px;
		height: 12px;
		border: 1px solid var(--line);
	}

	.swatch.strong-down {
		background: rgba(255, 107, 0, 0.45);
	}
	.swatch.down {
		background: rgba(255, 107, 0, 0.18);
	}
	.swatch.neutral {
		background: var(--surface);
	}
	.swatch.up {
		background: rgba(255, 176, 0, 0.18);
	}
	.swatch.strong-up {
		background: rgba(255, 176, 0, 0.45);
	}

	.heatmap-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
		gap: 10px;
	}

	.heat-cell {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-height: 158px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 0;
		color: var(--text);
		font-family: var(--sans);
		text-align: left;
		transition:
			border-color 120ms ease,
			background-color 120ms ease;
	}

	.heat-cell:hover {
		border-color: var(--amber);
	}

	.heat-cell:focus-visible {
		outline: 2px solid var(--amber);
		outline-offset: 1px;
	}

	.cell-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-size: 10.5px;
		color: var(--muted);
	}

	.cell-lens {
		color: var(--amber);
		font-weight: 500;
	}

	.cell-title {
		font-family: var(--display);
		font-size: 14px;
		font-weight: 600;
		line-height: 1.25;
		overflow-wrap: anywhere;
	}

	.cell-value {
		margin-top: auto;
		font-size: 15px;
		color: var(--text);
	}

	.cell-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px;
		font-size: 11px;
	}

	.cell-label {
		color: var(--muted);
	}

	.cell-year {
		color: var(--muted);
	}

	.center-state {
		padding: 32px;
		text-align: center;
		color: var(--muted);
		font-size: 13px;
	}

	@media (max-width: 900px) {
		.heatmap-board {
			padding: 16px;
		}

		.heatmap-grid {
			grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
		}
	}
</style>
