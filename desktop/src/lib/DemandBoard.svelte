<script lang="ts">
import { analyzeDashboard, computeTickerMargins } from "../lib/analysis";
import type { SeriesBundle } from "../lib/data";
import {
	buildDemandOverview,
	buildDemandPeriodOverview,
	demandMonths,
} from "../lib/demand";
import {
	changeWindowLabel,
	deltaDirection,
	formatDate,
	formatPctChange,
	formatPercent,
	formatPpChange,
	formatValue,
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
import type { Dashboard } from "../lib/types";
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

let analyses = $derived(analyzeDashboard(dashboard, bundles));
let margins = $derived(computeTickerMargins(bundles));
let overview = $derived(buildDemandOverview(analyses, margins));
let skuCount = $derived(analyses.filter((row) => row.meta.lens === "C").length);
let availableMonths = $derived(demandMonths(analyses, bundles));
let monthOptions = $derived(
	availableMonths.map((month) => ({ value: month, label: month })),
);
let periodStart = $state("");
let periodEnd = $state("");

$effect(() => {
	const months = availableMonths;
	if (months.length < 2) return;
	if (
		!months.includes(periodStart) ||
		!months.includes(periodEnd) ||
		periodStart > periodEnd
	) {
		const endIndex = months.length - 1;
		periodStart = months[Math.max(0, endIndex - 3)];
		periodEnd = months[endIndex];
	}
});

let periodOverview = $derived(
	availableMonths.length > 1 &&
		periodStart &&
		periodEnd &&
		periodStart <= periodEnd
		? buildDemandPeriodOverview(analyses, bundles, periodStart, periodEnd)
		: null,
);
let categoryGroups = $derived(
	periodOverview
		? periodOverview.categories.map((group) => ({
				...group,
				medianWindowPct: group.medianGrowthPct,
				median1yPct: null,
			}))
		: overview.categories,
);
let themeGroups = $derived(
	periodOverview
		? periodOverview.themes.map((group) => ({
				...group,
				medianWindowPct: group.medianGrowthPct,
				median1yPct: null,
			}))
		: overview.themes,
);
let categorySubtitle = $derived(
	periodOverview
		? t(locale, "demand.periodComparison", {
				start: periodStart,
				end: periodEnd,
			})
		: t(locale, "demand.categorySubtitle"),
);

function signalLabel(key: string): string {
	return t(
		locale,
		`demand.signal${
			key === "ipr"
				? "Ipr"
				: key === "consumer"
					? "Consumer"
					: key === "inflation"
						? "Inflation"
						: key === "fmcg-revenue"
							? "FmcgRevenue"
							: "RetailBasket"
		}`,
	);
}

function priceSeriesId(ticker: string): string | null {
	const id = `b:${ticker}:harga`;
	return bundles.has(id) ? id : null;
}

function openPriceSeries(ticker: string) {
	const id = priceSeriesId(ticker);
	if (id) onSelectSeries(id);
}

function openSeries(id: string | null) {
	if (id) onSelectSeries(id);
}

function categoryKey(category: string): string {
	if (category === "makanan & minuman") return "makanan-minuman";
	if (category === "kecantikan") return "kecantikan";
	if (category === "kesehatan") return "kesehatan";
	if (category === "ibu & bayi") return "ibu-bayi";
	return category;
}

function pctOrDash(value: number | null): string {
	return value === null ? "-" : formatPctChange(value, locale);
}
</script>

<div class="demand-board">
	<header class="board-head">
		<div>
			<h1>{t(locale, "demand.title")}</h1>
			<p class="subtitle">{t(locale, "demand.subtitle")}</p>
		</div>
	</header>

	<div class="fact-line mono">
		<span>
			{t(locale, "demand.factIndicators", {
				count: overview.indicators.length,
			})}
		</span>
		<span>
			{t(locale, "demand.factTickers", { count: overview.margins.length })}
		</span>
		<span>{t(locale, "demand.factSkus", { count: skuCount })}</span>
		<span>
			{t(locale, "analysis.factAsOf", {
				date: overview.latestDate
					? formatDate(overview.latestDate, "full", locale)
					: "-",
			})}
		</span>
	</div>

	<p class="proxy-note">{t(locale, "demand.proxyNote")}</p>

	{#if !overview.hasData}
		<div class="empty-state">
			<h2>{t(locale, "demand.emptyTitle")}</h2>
			<p>{t(locale, "demand.emptyHint")}</p>
		</div>
	{:else}
		<section
			class="signal-grid"
			aria-label={t(locale, "demand.indicatorsTitle")}
		>
			{#each overview.signals as signal (signal.key)}
				<article class="signal-cell">
					<div class="signal-head">
						{#if signal.seriesId}
							<button
								type="button"
								class="signal-link"
								aria-label={t(locale, "analysis.openSeries", {
									title: signalLabel(signal.key),
								})}
								onclick={() => openSeries(signal.seriesId)}
							>
								{signalLabel(signal.key)}
							</button>
						{:else}
							<h2>{signalLabel(signal.key)}</h2>
						{/if}
						{#if signal.percent}
							<span class="signal-note mono">{t(locale, "demand.median")}</span>
						{/if}
					</div>
					<p class="signal-value">
						{#if signal.value === null}
							-
						{:else if signal.percent}
							{formatPctChange(signal.value, locale)}
						{:else}
							{formatValueWithUnit(signal.value, signal.unit ?? "", locale)}
						{/if}
					</p>
					{#if signal.series}
						<div class="signal-meta mono">
							{#if signal.windowPct !== null}
								<span class={["delta", deltaDirection(signal.windowPct)]}>
									{formatPctChange(signal.windowPct, locale)}
								</span>
								<span>
									{changeWindowLabel(signal.series.meta.frequency, locale)}
								</span>
							{/if}
							{#if signal.yearPct !== null}
								<span class="sep">|</span>
								<span class={["delta", deltaDirection(signal.yearPct)]}>
									{formatPctChange(signal.yearPct, locale)}
								</span>
								<span>1Y</span>
							{/if}
							{#if signal.forecastChangePct !== null}
								<span class="sep">|</span>
								<span>{t(locale, "demand.forecast")}</span>
								<span class={["delta", deltaDirection(signal.forecastChangePct)]}>
									{formatPctChange(signal.forecastChangePct, locale)}
								</span>
							{/if}
						</div>
					{:else if signal.count !== null}
						<div class="signal-meta mono">
							<span>
								{signal.key === "fmcg-revenue"
									? t(locale, "demand.factTickers", { count: signal.count })
									: t(locale, "demand.factSkus", { count: signal.count })}
							</span>
							<span class="sep">|</span>
							<span>{t(locale, "demand.breadth", { up: signal.up, down: signal.down })}</span>
						</div>
					{:else}
						<div class="signal-meta mono">
							<span>{t(locale, "demand.noData")}</span>
						</div>
					{/if}
					{#if signal.source}
						<p class="signal-source">{sourceLabel(signal.source, locale)}</p>
					{/if}
				</article>
			{/each}
		</section>

		<section class="section" aria-labelledby="demand-category-title">
			<div class="section-head">
				<div>
					<h2 id="demand-category-title" class="panel-title">
						{t(locale, "demand.categoryTitle")}
					</h2>
					<p class="section-count">{categorySubtitle}</p>
				</div>
				{#if availableMonths.length > 1}
					<div class="period-controls">
						<label>
							<span>{t(locale, "demand.periodStart")}</span>
							<Select
								value={periodStart}
								options={monthOptions}
								ariaLabel={t(locale, "demand.periodStart")}
								onChange={(value) => (periodStart = value)}
							/>
						</label>
						<label>
							<span>{t(locale, "demand.periodEnd")}</span>
							<Select
								value={periodEnd}
								options={monthOptions}
								ariaLabel={t(locale, "demand.periodEnd")}
								onChange={(value) => (periodEnd = value)}
							/>
						</label>
					</div>
				{/if}
			</div>
			<div class="category-grid">
				{#each categoryGroups as group (group.key)}
					<article class="group-cell">
						<div class="group-head">
							<h3>{t(locale, `demand.category.${categoryKey(group.key)}`)}</h3>
							<span class="mono group-count">
								{t(locale, "demand.seriesCount", { count: group.count })}
							</span>
						</div>
						{#if group.count === 0}
							<p class="group-empty">{t(locale, "demand.categoryEmpty")}</p>
						{:else}
							<p class="group-value">{pctOrDash(group.medianWindowPct)}</p>
							<div class="group-meta mono">
								<span>
									{periodOverview
										? t(locale, "demand.periodGrowth")
										: t(locale, "window.monthly")}
								</span>
								<span class="sep">|</span>
								<span>{t(locale, "demand.breadth", { up: group.up, down: group.down })}</span>
								{#if !periodOverview}
									<span class="sep">|</span>
									<span class={["delta", deltaDirection(group.median1yPct)]}>
										{pctOrDash(group.median1yPct)}
									</span>
									<span>1Y</span>
								{/if}
							</div>
							<div class="group-movers">
								{#if group.topRiser}
									<button
										type="button"
										class="mover-link"
										onclick={() => openSeries(group.topRiser?.meta.id ?? null)}
									>
										<span>{t(locale, "demand.topRiser")}:</span>
										{seriesTitle(group.topRiser.meta.title, locale)}
										<span class={["delta", deltaDirection(group.topRiserGrowthPct)]}>
											{pctOrDash(group.topRiserGrowthPct)}
										</span>
									</button>
								{/if}
								{#if group.topFaller}
									<button
										type="button"
										class="mover-link"
										onclick={() => openSeries(group.topFaller?.meta.id ?? null)}
									>
										<span>{t(locale, "demand.topFaller")}:</span>
										{seriesTitle(group.topFaller.meta.title, locale)}
										<span class={["delta", deltaDirection(group.topFallerGrowthPct)]}>
											{pctOrDash(group.topFallerGrowthPct)}
										</span>
									</button>
								{/if}
							</div>
						{/if}
					</article>
				{/each}
			</div>
		</section>

		{#if themeGroups.length > 0}
			<section class="section" aria-labelledby="demand-theme-title">
				<div class="section-head">
					<div>
						<h2 id="demand-theme-title" class="panel-title">
							{t(locale, "demand.themeTitle")}
						</h2>
						<p class="section-count">{categorySubtitle}</p>
					</div>
				</div>
				<div class="category-grid theme-grid">
					{#each themeGroups as group (group.key)}
						<article class="group-cell">
							<div class="group-head">
								<h3>{t(locale, `demand.theme.${group.key}`)}</h3>
								<span class="mono group-count">
									{t(locale, "demand.seriesCount", { count: group.count })}
								</span>
							</div>
							<p class="group-value">{pctOrDash(group.medianWindowPct)}</p>
							<div class="group-meta mono">
								<span>
									{periodOverview
										? t(locale, "demand.periodGrowth")
										: t(locale, "window.monthly")}
								</span>
								<span class="sep">|</span>
								<span>{t(locale, "demand.breadth", { up: group.up, down: group.down })}</span>
								{#if !periodOverview}
									<span class="sep">|</span>
									<span class={["delta", deltaDirection(group.median1yPct)]}>
										{pctOrDash(group.median1yPct)}
									</span>
									<span>1Y</span>
								{/if}
							</div>
							<div class="group-movers">
								{#if group.topRiser}
									<button
										type="button"
										class="mover-link"
										onclick={() => openSeries(group.topRiser?.meta.id ?? null)}
									>
										<span>{t(locale, "demand.topRiser")}:</span>
										{seriesTitle(group.topRiser.meta.title, locale)}
										<span class={["delta", deltaDirection(group.topRiserGrowthPct)]}>
											{pctOrDash(group.topRiserGrowthPct)}
										</span>
									</button>
								{/if}
								{#if group.topFaller}
									<button
										type="button"
										class="mover-link"
										onclick={() => openSeries(group.topFaller?.meta.id ?? null)}
									>
										<span>{t(locale, "demand.topFaller")}:</span>
										{seriesTitle(group.topFaller.meta.title, locale)}
										<span class={["delta", deltaDirection(group.topFallerGrowthPct)]}>
											{pctOrDash(group.topFallerGrowthPct)}
										</span>
									</button>
								{/if}
							</div>
						</article>
					{/each}
				</div>
			</section>
		{/if}

		<section class="section" aria-labelledby="demand-indicators-title">
			<div class="section-head">
				<div>
					<h2 id="demand-indicators-title" class="panel-title">
						{t(locale, "demand.indicatorsTitle")}
					</h2>
					<p class="section-count mono">
						{t(locale, "demand.seriesCount", {
							count: overview.indicators.length,
						})}
					</p>
				</div>
			</div>
			{#if overview.indicators.length > 0}
				<svelte:element
					this={"div"}
					class="table-wrap"
					role="region"
					tabindex="0"
					aria-label={t(locale, "demand.indicatorsTitle")}
				>
					<table class="demand-table">
						<thead>
							<tr>
								<th>{t(locale, "demand.col.series")}</th>
								<th class="numeric">{t(locale, "demand.col.latest")}</th>
								<th class="numeric">{t(locale, "demand.col.window")}</th>
								<th class="numeric">{t(locale, "demand.col.year")}</th>
								<th class="numeric">{t(locale, "demand.col.forecast")}</th>
								<th>{t(locale, "demand.col.source")}</th>
							</tr>
						</thead>
						<tbody>
							{#each overview.indicators as row (row.meta.id)}
								<tr>
									<td class="series-cell">
										<button
											type="button"
											class="series-link"
											aria-label={t(locale, "analysis.openSeries", {
												title: seriesTitle(row.meta.title, locale),
											})}
											onclick={() => onSelectSeries(row.meta.id)}
										>
											{seriesTitle(row.meta.title, locale)}
										</button>
										<span class="series-meta mono">
											{row.meta.lens} | {categoryLabel(row.meta.category, locale)} | {frequencyLabel(row.meta.frequency, locale)}
										</span>
									</td>
									<td class="numeric">
										<span>
											{row.lastValue === null
												? "-"
												: formatValueWithUnit(row.lastValue, row.meta.unit, locale)}
										</span>
										<span class="cell-sub mono">
											{row.lastTs ? formatDate(row.lastTs, "full", locale) : "-"}
										</span>
									</td>
									<td class="numeric">
										<span class={["delta", deltaDirection(row.changeWindowPct)]}>
											{row.changeWindowPct === null
												? "-"
												: formatPctChange(row.changeWindowPct, locale)}
										</span>
										<span class="cell-sub">
											{changeWindowLabel(row.meta.frequency, locale)}
										</span>
									</td>
									<td class="numeric">
										<span class={["delta", deltaDirection(row.change1yPct)]}>
											{row.change1yPct === null
												? "-"
												: formatPctChange(row.change1yPct, locale)}
										</span>
									</td>
									<td class="numeric">
										<span class={["delta", deltaDirection(row.forecastChangePct)]}>
											{row.forecastChangePct === null
												? "-"
												: formatPctChange(row.forecastChangePct, locale)}
										</span>
										<span class="cell-sub mono">
											{row.forecastLastTs
												? formatDate(row.forecastLastTs, "full", locale)
												: "-"}
										</span>
									</td>
									<td class="source-cell mono">
										{sourceLabel(row.meta.source, locale)}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</svelte:element>
			{:else}
				<p class="section-empty">{t(locale, "demand.indicatorsEmpty")}</p>
			{/if}
		</section>

		<section class="section" aria-labelledby="demand-price-title">
			<div class="section-head">
				<div>
					<h2 id="demand-price-title" class="panel-title">
						{t(locale, "demand.pricePressureTitle")}
					</h2>
					<p class="section-count">
						{t(locale, "demand.pricePressureSubtitle")}
					</p>
				</div>
			</div>
			{#if overview.pricePressure.length > 0}
				<svelte:element
					this={"div"}
					class="table-wrap compact"
					role="region"
					tabindex="0"
					aria-label={t(locale, "demand.pricePressureTitle")}
				>
					<table class="demand-table">
						<thead>
							<tr>
								<th>{t(locale, "demand.col.series")}</th>
								<th class="numeric">{t(locale, "demand.col.latest")}</th>
								<th class="numeric">{t(locale, "demand.col.window")}</th>
								<th class="numeric">{t(locale, "demand.col.year")}</th>
								<th>{t(locale, "demand.col.source")}</th>
							</tr>
						</thead>
						<tbody>
							{#each overview.pricePressure as row (row.meta.id)}
								<tr>
									<td class="series-cell">
										<button
											type="button"
											class="series-link"
											aria-label={t(locale, "analysis.openSeries", {
												title: seriesTitle(row.meta.title, locale),
											})}
											onclick={() => onSelectSeries(row.meta.id)}
										>
											{seriesTitle(row.meta.title, locale)}
										</button>
										<span class="series-meta mono">
											{categoryLabel(row.meta.category, locale)} | {frequencyLabel(row.meta.frequency, locale)}
										</span>
									</td>
									<td class="numeric">
										<span>
											{row.lastValue === null
												? "-"
												: formatValueWithUnit(row.lastValue, row.meta.unit, locale)}
										</span>
										<span class="cell-sub mono">
											{row.lastTs ? formatDate(row.lastTs, "full", locale) : "-"}
										</span>
									</td>
									<td class="numeric">
										<span class={["delta", deltaDirection(row.changeWindowPct)]}>
											{row.changeWindowPct === null
												? "-"
												: formatPctChange(row.changeWindowPct, locale)}
										</span>
										<span class="cell-sub">
											{changeWindowLabel(row.meta.frequency, locale)}
										</span>
									</td>
									<td class="numeric">
										<span class={["delta", deltaDirection(row.change1yPct)]}>
											{row.change1yPct === null
												? "-"
												: formatPctChange(row.change1yPct, locale)}
										</span>
									</td>
									<td class="source-cell mono">
										{sourceLabel(row.meta.source, locale)}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</svelte:element>
			{:else}
				<p class="section-empty">{t(locale, "demand.noData")}</p>
			{/if}
		</section>

		<section class="section" aria-labelledby="demand-fmcg-title">
			<div class="section-head">
				<div>
					<h2 id="demand-fmcg-title" class="panel-title">
						{t(locale, "demand.fmcgTitle")}
					</h2>
					<p class="section-count">{t(locale, "demand.fmcgSubtitle")}</p>
				</div>
			</div>
			{#if overview.margins.length > 0}
				<svelte:element
					this={"div"}
					class="table-wrap compact"
					role="region"
					tabindex="0"
					aria-label={t(locale, "demand.fmcgTitle")}
				>
					<table class="demand-table">
						<thead>
							<tr>
								<th>{t(locale, "analysis.marginTicker")}</th>
								<th>{t(locale, "analysis.marginQuarter")}</th>
								<th class="numeric">{t(locale, "analysis.marginRevenue")}</th>
								<th class="numeric">{t(locale, "analysis.marginNet")}</th>
								<th class="numeric">{t(locale, "analysis.marginDelta")}</th>
								<th class="numeric">{t(locale, "analysis.marginRevenueYoy")}</th>
								<th class="numeric">{t(locale, "analysis.marginProfitYoy")}</th>
								<th>{t(locale, "demand.col.source")}</th>
							</tr>
						</thead>
						<tbody>
							{#each overview.margins as row (row.ticker)}
								<tr>
									<td class="ticker-cell">
										{#if priceSeriesId(row.ticker)}
											<button
												type="button"
												class="series-link mono"
												onclick={() => openPriceSeries(row.ticker)}
											>
												{row.ticker}
											</button>
										{:else}
											<span class="mono">{row.ticker}</span>
										{/if}
									</td>
									<td class="mono">
										{row.revenueTs
											? formatDate(row.revenueTs, "full", locale)
											: "-"}
									</td>
									<td class="numeric mono">
										{row.revenue === null
											? "-"
											: formatValue(row.revenue, "IDR miliar", locale)}
									</td>
									<td class="numeric mono">
										{row.netMarginPct === null
											? "-"
											: formatPercent(row.netMarginPct, locale)}
									</td>
									<td class="numeric">
										<span class={["delta", deltaDirection(row.netMarginDeltaPp)]}>
											{row.netMarginDeltaPp === null
												? "-"
												: formatPpChange(row.netMarginDeltaPp, locale)}
										</span>
									</td>
									<td class="numeric">
										<span class={["delta", deltaDirection(row.revenueYoyPct)]}>
											{row.revenueYoyPct === null
												? "-"
												: formatPctChange(row.revenueYoyPct, locale)}
										</span>
									</td>
									<td class="numeric">
										<span class={["delta", deltaDirection(row.netProfitYoyPct)]}>
											{row.netProfitYoyPct === null
												? "-"
												: formatPctChange(row.netProfitYoyPct, locale)}
										</span>
									</td>
									<td class="source-cell mono">
										{row.source ? sourceLabel(row.source, locale) : "-"}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</svelte:element>
			{:else}
				<p class="section-empty">{t(locale, "demand.noData")}</p>
			{/if}
		</section>
	{/if}
</div>

<style>
	.demand-board {
		max-width: 1280px;
		margin: 0 auto;
		padding: 24px 32px 40px;
		display: flex;
		flex-direction: column;
		gap: 24px;
	}

	.board-head h1 {
		font-family: var(--display);
		font-size: clamp(24px, 2.2vw, 30px);
		font-weight: 600;
		line-height: 1.1;
		letter-spacing: -0.02em;
		color: var(--text);
	}

	.subtitle {
		margin-top: 8px;
		max-width: 70ch;
		font-size: 13px;
		line-height: 1.45;
		color: var(--muted);
	}

	.fact-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		row-gap: 4px;
		padding: 10px 0;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.fact-line > span {
		white-space: nowrap;
	}

	.fact-line > span + span::before {
		content: "|";
		margin: 0 10px;
		color: var(--line-strong);
	}

	.proxy-note {
		padding: 8px 12px;
		border-left: 2px solid var(--amber);
		background: var(--surface);
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.45;
		color: var(--muted);
	}

	.period-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 10px;
	}

	.period-controls label {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.period-controls label > span {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.2;
		color: var(--muted);
	}

	.period-controls :global(.select) {
		width: 128px;
	}

	.period-controls :global(.select-trigger) {
		height: 32px;
	}

	.category-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.group-cell {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		padding: 14px 16px;
	}

	.group-cell + .group-cell {
		border-left: 1px solid var(--line);
	}

	.group-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
	}

	.group-head h3 {
		font-family: var(--display);
		font-size: 14px;
		font-weight: 600;
		line-height: 1.25;
		color: var(--text);
	}

	.group-count {
		font-size: 11px;
		color: var(--muted);
		white-space: nowrap;
	}

	.group-value {
		font-family: var(--mono);
		font-variant-numeric: tabular-nums;
		font-size: 22px;
		font-weight: 500;
		line-height: 1.1;
		color: var(--text);
	}

	.group-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 6px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.group-meta .delta {
		font-size: 11px;
	}

	.group-movers {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin-top: auto;
	}

	.mover-link {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 5px;
		width: 100%;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--muted);
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		text-align: left;
	}

	.mover-link:hover {
		color: var(--amber);
	}

	.mover-link .delta {
		font-size: 11px;
	}

	.group-empty {
		font-size: 12px;
		color: var(--muted);
	}

	.signal-grid {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.signal-cell {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		padding: 14px 16px;
	}

	.signal-cell + .signal-cell {
		border-left: 1px solid var(--line);
	}

	.signal-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}

	.signal-head h2,
	.signal-link {
		font-family: var(--display);
		font-size: 13px;
		font-weight: 600;
		line-height: 1.25;
		color: var(--text);
		text-align: left;
	}

	.signal-link {
		padding: 0;
		border: 0;
		background: transparent;
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 3px;
	}

	.signal-link:hover {
		color: var(--amber);
		text-decoration-color: var(--amber);
	}

	.signal-note {
		font-size: 11px;
		color: var(--muted);
		white-space: nowrap;
	}

	.signal-value {
		font-family: var(--mono);
		font-variant-numeric: tabular-nums;
		font-size: 22px;
		font-weight: 500;
		line-height: 1.1;
		color: var(--text);
		overflow-wrap: anywhere;
	}

	.signal-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 6px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.signal-meta .delta {
		font-size: 11px;
	}

	.signal-source {
		margin-top: auto;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
		overflow-wrap: anywhere;
	}

	.sep {
		color: var(--line-strong);
	}

	.empty-state {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 28px 0;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.empty-state h2 {
		font-family: var(--display);
		font-size: 18px;
		font-weight: 600;
		color: var(--text);
	}

	.empty-state p {
		font-size: 13px;
		color: var(--muted);
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 8px 24px;
	}

	.section-count {
		margin-top: 4px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.section-empty {
		padding: 16px 0;
		border-top: 1px solid var(--line);
		font-size: 12.5px;
		color: var(--muted);
	}

	.table-wrap {
		width: 100%;
		max-height: 560px;
		overflow: auto;
		overscroll-behavior: contain;
		border-top: 1px solid var(--line);
	}

	.table-wrap.compact {
		max-height: 460px;
	}

	.demand-table {
		width: 100%;
		min-width: 860px;
		border-collapse: collapse;
		font-size: 12.5px;
	}

	.demand-table th {
		position: sticky;
		top: 0;
		z-index: 1;
		padding: 9px 10px;
		border-bottom: 1px solid var(--line);
		background: var(--ink);
		font-family: var(--mono);
		font-size: 11px;
		font-weight: 400;
		line-height: 1.35;
		color: var(--muted);
		text-align: left;
		white-space: nowrap;
		vertical-align: bottom;
	}

	.demand-table th.numeric {
		text-align: right;
	}

	.demand-table td {
		padding: 10px;
		border-bottom: 1px solid var(--line-soft);
		vertical-align: top;
		font-size: 12.5px;
		line-height: 1.4;
		color: var(--text-2);
	}

	.demand-table tbody tr:hover {
		background: var(--hover);
	}

	.demand-table td.numeric {
		text-align: right;
		white-space: nowrap;
		font-family: var(--mono);
		font-size: 12px;
		color: var(--text);
	}

	.series-cell {
		min-width: 240px;
	}

	.series-link {
		display: inline;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font-family: var(--sans);
		font-size: 13px;
		font-weight: 500;
		line-height: 1.35;
		text-align: left;
	}

	.series-link:hover {
		color: var(--amber);
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.ticker-cell .series-link {
		font-family: var(--mono);
		font-size: 12px;
		font-weight: 400;
	}

	.series-meta {
		display: block;
		margin-top: 3px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.cell-sub {
		display: block;
		margin-top: 3px;
		font-size: 11px;
		line-height: 1.35;
		color: var(--muted);
	}

	.source-cell {
		max-width: 220px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
		overflow-wrap: anywhere;
	}

	@media (max-width: 1080px) {
		.category-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.group-cell:nth-child(odd) {
			border-left: 0;
		}

		.group-cell:nth-child(n + 3) {
			border-top: 1px solid var(--line);
		}

		.signal-grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}

		.signal-cell:nth-child(4) {
			border-left: 0;
		}

		.signal-cell:nth-child(n + 4) {
			border-top: 1px solid var(--line);
		}
	}

	@media (max-width: 760px) {
		.demand-board {
			padding: 20px 16px 32px;
		}

		.fact-line {
			gap: 2px 12px;
		}

		.fact-line > span + span::before {
			display: none;
		}

		.category-grid {
			grid-template-columns: minmax(0, 1fr);
		}

		.group-cell + .group-cell {
			border-left: 0;
			border-top: 1px solid var(--line);
		}

		.signal-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.signal-cell + .signal-cell {
			border-left: 0;
		}

		.signal-cell:nth-child(even) {
			border-left: 1px solid var(--line);
		}

		.signal-cell:nth-child(n + 3) {
			border-top: 1px solid var(--line);
		}

		.signal-cell:last-child:nth-child(odd) {
			grid-column: 1 / -1;
			border-left: 0;
		}
	}
</style>
