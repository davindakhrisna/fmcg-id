<script lang="ts">
import {
	type SeriesBundle,
	sparklinePoints,
	summarizeSeries,
} from "../lib/data";
import { formatPctChange, formatValue, frequencyLabel } from "../lib/format";
import { categoryLabel, type Locale, seriesTitle, t } from "../lib/i18n";
import type { SeriesMeta } from "../lib/types";

let {
	series,
	bundles,
	selectedId,
	accent,
	onSelect,
	locale = "id",
}: {
	series: SeriesMeta[];
	bundles: Map<string, SeriesBundle>;
	selectedId: string;
	accent: string;
	onSelect: (id: string) => void;
	locale?: Locale;
} = $props();

let groups = $derived.by(() => {
	const map = new Map<
		string,
		Array<{
			meta: SeriesMeta;
			spark: string;
			last: number | null;
			delta: number | null;
			freq: string;
		}>
	>();
	for (const meta of series) {
		const bundle = bundles.get(meta.id);
		const summary = bundle ? summarizeSeries(bundle, locale) : null;
		const limit =
			meta.frequency === "daily" ? 70 : meta.frequency === "monthly" ? 24 : 12;
		const spark = bundle
			? sparklinePoints(bundle.observations, 48, 16, limit)
			: "";
		const row = {
			meta,
			spark,
			last: summary?.last?.value ?? null,
			delta: summary?.changePct ?? null,
			freq: frequencyLabel(meta.frequency, locale),
		};
		const key = meta.category || t(locale, "series.others");
		const list = map.get(key) ?? [];
		list.push(row);
		map.set(key, list);
	}
	return [...map.entries()];
});
</script>

<div class="series-panel">
	{#each groups as [category, rows]}
		<section class="group">
			<h3>{categoryLabel(category, locale)}</h3>
			<ul>
				{#each rows as row (row.meta.id)}
					<li>
						<button
							type="button"
							class={{ active: row.meta.id === selectedId }}
							aria-pressed={row.meta.id === selectedId}
							onclick={() => onSelect(row.meta.id)}
						>
							<span class="row-main">
								<span class="title">{seriesTitle(row.meta.title, locale)}</span>
								<span class="meta">{row.freq} | {row.meta.unit}</span>
							</span>
							<span class="row-side">
								<svg viewBox="0 0 48 16" width="48" height="16" aria-hidden="true">
									{#if row.spark}
										<polyline
											points={row.spark}
											fill="none"
											stroke={row.meta.id === selectedId ? accent : "#8a8a8a"}
											stroke-width="1.5"
											stroke-linecap="square"
											stroke-linejoin="miter"
										/>
									{:else if row.last !== null}
										<circle
											cx="45"
											cy="8"
											r="2.5"
											fill={row.meta.id === selectedId ? accent : "#8a8a8a"}
										/>
									{/if}
								</svg>
								{#if row.delta !== null}
									<span
										class={[
											"delta",
											{
												up: row.delta > 0,
												down: row.delta < 0,
											},
										]}
									>
										{formatPctChange(row.delta, locale)}
									</span>
								{:else if row.last !== null}
									<span class="delta last-value">
										{formatValue(row.last, row.meta.unit, locale)}
									</span>
								{:else}
									<span class="delta">-</span>
								{/if}
							</span>
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
</div>

<style>
	.series-panel {
		display: flex;
		flex-direction: column;
		padding-bottom: 8px;
	}

	.group {
		display: flex;
		flex-direction: column;
		padding-top: 6px;
	}

	.group h3 {
		padding: 8px 16px 4px;
		font-family: var(--mono);
		font-size: 11px;
		font-weight: 400;
		color: var(--muted);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		margin: 0;
		padding: 0;
	}

	button {
		width: 100%;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		min-height: 52px;
		padding: 7px 14px 7px 14px;
		border: 0;
		border-left: 2px solid transparent;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		text-align: left;
		transition:
			background-color 120ms ease,
			border-color 120ms ease;
	}

	button:hover {
		background: var(--hover);
	}

	button.active {
		border-left-color: var(--amber);
		background: var(--amber-tint);
	}

	button:focus-visible {
		outline-offset: -2px;
	}

	.row-main {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}

	.title {
		font-family: var(--sans);
		font-size: 13px;
		font-weight: 500;
		line-height: 1.3;
		color: var(--text-2);
		overflow-wrap: anywhere;
	}

	button.active .title {
		color: var(--amber);
	}

	.meta {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.35;
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.row-side {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 2px;
	}

	.row-side svg {
		display: block;
	}

	.row-side .delta {
		font-size: 11px;
	}

	@media (max-width: 860px) {
		.series-panel {
			max-height: 220px;
			overflow-y: auto;
			overscroll-behavior: contain;
		}
	}

	@media (max-width: 560px) {
		.series-panel {
			max-height: 176px;
		}
	}
</style>
