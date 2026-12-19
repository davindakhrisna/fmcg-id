<script lang="ts">
import {
	type SeriesBundle,
	sparklinePoints,
	summarizeSeries,
} from "../lib/data";
import { formatPctChange, frequencyLabel } from "../lib/format";
import type { SeriesMeta } from "../lib/types";

let {
	series,
	bundles,
	selectedId,
	accent,
	onSelect,
}: {
	series: SeriesMeta[];
	bundles: Map<string, SeriesBundle>;
	selectedId: string;
	accent: string;
	onSelect: (id: string) => void;
} = $props();

let groups = $derived.by(() => {
	const map = new Map<
		string,
		Array<{
			meta: SeriesMeta;
			spark: string;
			delta: number | null;
			freq: string;
		}>
	>();
	for (const meta of series) {
		const bundle = bundles.get(meta.id);
		const summary = bundle ? summarizeSeries(bundle) : null;
		const limit =
			meta.frequency === "daily" ? 70 : meta.frequency === "monthly" ? 24 : 12;
		const spark = bundle
			? sparklinePoints(bundle.observations, 54, 18, limit)
			: "";
		const row = {
			meta,
			spark,
			delta: summary?.changePct ?? null,
			freq: frequencyLabel(meta.frequency),
		};
		const key = meta.category || "lainnya";
		const list = map.get(key) ?? [];
		list.push(row);
		map.set(key, list);
	}
	return [...map.entries()];
});
</script>

<div class="series-panel" style:--accent={accent}>
	<div class="panel-head">
		<h2>Seri dalam lensa</h2>
		<span class="count mono">{series.length} seri</span>
	</div>

	{#each groups as [category, rows]}
		<section class="group">
			<h3>{category}</h3>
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
								<span class="title">{row.meta.title}</span>
								<span class="meta">{row.freq} · {row.meta.unit}</span>
							</span>
							<span class="row-side">
								<svg viewBox="0 0 54 18" width="54" height="18" aria-hidden="true">
									<polyline
										points={row.spark}
										fill="none"
										stroke={row.meta.id === selectedId ? accent : "#6c8274"}
										stroke-width="1.5"
										stroke-linecap="round"
										stroke-linejoin="round"
									/>
								</svg>
								<span
									class={[
										"delta",
										{
											up: row.delta !== null && row.delta > 0,
											down: row.delta !== null && row.delta < 0,
										},
									]}
								>
									{row.delta === null ? "—" : formatPctChange(row.delta)}
								</span>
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
		gap: 16px;
	}

	.panel-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		padding: 2px 8px 0;
	}

	.panel-head h2 {
		font-family: var(--display);
		font-size: 17px;
		font-weight: 600;
		letter-spacing: -0.015em;
		color: var(--paper);
	}

	.count {
		font-size: 10px;
		color: var(--muted-2);
	}

	.group {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.group h3 {
		padding: 0 8px;
		font-size: 11px;
		font-weight: 500;
		color: var(--muted);
		letter-spacing: 0.005em;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	button {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 9px 8px 10px;
		border: 1px solid transparent;
		border-radius: 10px;
		background: transparent;
		text-align: left;
		transition:
			background-color 140ms ease,
			border-color 140ms ease;
	}

	button:hover {
		background: rgba(241, 236, 221, 0.04);
	}

	button.active {
		background: color-mix(in srgb, var(--accent) 9%, transparent);
		border-color: color-mix(in srgb, var(--accent) 32%, transparent);
	}

	button:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}

	.row-main {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.title {
		font-size: 13px;
		font-weight: 500;
		color: var(--paper);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	button.active .title {
		color: color-mix(in srgb, var(--accent) 78%, var(--paper));
	}

	.meta {
		font-size: 10.5px;
		color: var(--muted-2);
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

	.row-side .delta {
		font-size: 10px;
	}
</style>
