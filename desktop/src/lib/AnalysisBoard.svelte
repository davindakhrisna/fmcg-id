<script lang="ts">
import {
	type AnalysisSortKey,
	analyzeDashboard,
	computeTickerMargins,
	sortSeriesAnalyses,
	summarizeLenses,
} from "../lib/analysis";
import {
	exportDashboardCsv,
	isTauriRuntime,
	saveExportFile,
} from "../lib/backend";
import type { SeriesBundle } from "../lib/data";
import {
	buildAllForecastsCsv,
	buildAllObservationsCsv,
	buildMarginsCsv,
	buildSummaryCsv,
	type CsvDelimiter,
	exportFilename,
} from "../lib/export";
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
import type { Dashboard, Frequency, Lens } from "../lib/types";
import Select from "./Select.svelte";

let {
	dashboard,
	bundles,
	locale = "id",
	delimiter = ",",
	onDelimiterChange,
	onSelectSeries,
	onSelectLens,
}: {
	dashboard: Dashboard;
	bundles: Map<string, SeriesBundle>;
	locale?: Locale;
	delimiter?: CsvDelimiter;
	onDelimiterChange?: (delimiter: CsvDelimiter) => void;
	onSelectSeries: (id: string) => void;
	onSelectLens: (lens: Lens) => void;
} = $props();

let lensFilter = $state<"all" | Lens>("all");
let frequencyFilter = $state<"all" | Frequency>("all");
let categoryFilter = $state("all");
let query = $state("");
let sortKey = $state<AnalysisSortKey>("changeWindowPct");
let sortDir = $state<"asc" | "desc">("desc");
let exporting = $state<string | null>(null);
let exportNotice = $state<string | null>(null);
let exportError = $state<string | null>(null);

let numberFmt = $derived(
	new Intl.NumberFormat(locale === "en" ? "en-US" : "id-ID"),
);
let analyses = $derived(analyzeDashboard(dashboard, bundles));
let lensSummaries = $derived(summarizeLenses(analyses));
let margins = $derived(computeTickerMargins(bundles));
let categories = $derived(
	[...new Set(analyses.map((row) => row.meta.category).filter(Boolean))].sort(
		(a, b) => categoryLabel(a, locale).localeCompare(categoryLabel(b, locale)),
	),
);
let delimiterOptions = $derived([
	{ value: ",", label: t(locale, "export.delimiterComma") },
	{ value: ";", label: t(locale, "export.delimiterSemicolon") },
]);
let lensOptions = $derived([
	{ value: "all", label: t(locale, "analysis.filterAllLenses") },
	{ value: "A", label: `A ${t(locale, "lens.A.short")}` },
	{ value: "B", label: `B ${t(locale, "lens.B.short")}` },
	{ value: "C", label: `C ${t(locale, "lens.C.short")}` },
]);
let categoryOptions = $derived([
	{ value: "all", label: t(locale, "analysis.filterAllCategories") },
	...categories.map((category) => ({
		value: category,
		label: categoryLabel(category, locale),
	})),
]);
let frequencyOptions = $derived([
	{ value: "all", label: t(locale, "analysis.filterAllFrequencies") },
	{ value: "daily", label: frequencyLabel("daily", locale) },
	{ value: "monthly", label: frequencyLabel("monthly", locale) },
	{ value: "quarterly", label: frequencyLabel("quarterly", locale) },
]);
let marginSources = $derived.by(() => {
	const unique = [...new Set(margins.map((row) => row.source).filter(Boolean))];
	return unique
		.map((source) => sourceLabel(source as string, locale))
		.join(" | ");
});
let forecastCovered = $derived(
	analyses.filter((row) => row.forecastPoints > 0).length,
);
let latestDate = $derived.by(() => {
	let latest: string | null = null;
	for (const row of analyses) {
		if (row.lastTs && (!latest || row.lastTs > latest)) latest = row.lastTs;
	}
	return latest;
});
let filtered = $derived.by(() => {
	const needle = query.trim().toLowerCase();
	const rows = analyses.filter((row) => {
		if (lensFilter !== "all" && row.meta.lens !== lensFilter) return false;
		if (frequencyFilter !== "all" && row.meta.frequency !== frequencyFilter) {
			return false;
		}
		if (categoryFilter !== "all" && row.meta.category !== categoryFilter) {
			return false;
		}
		if (!needle) return true;
		return [
			row.meta.title,
			seriesTitle(row.meta.title, locale),
			row.meta.id,
			row.meta.category,
			row.meta.source,
		].some((value) => value.toLowerCase().includes(needle));
	});
	return sortSeriesAnalyses(rows, sortKey, sortDir);
});

let columns = $derived<
	Array<{
		key: AnalysisSortKey;
		label: string;
		hint?: string;
		numeric: boolean;
	}>
>([
	{
		key: "title",
		label: t(locale, "analysis.col.series"),
		numeric: false,
	},
	{
		key: "lastValue",
		label: t(locale, "analysis.col.last"),
		numeric: true,
	},
	{
		key: "changeWindowPct",
		label: t(locale, "analysis.col.window"),
		hint: t(locale, "analysis.hintWindow"),
		numeric: true,
	},
	{
		key: "change1yPct",
		label: t(locale, "analysis.col.year"),
		numeric: true,
	},
	{
		key: "volatility1yPct",
		label: t(locale, "analysis.col.volatility"),
		hint: t(locale, "analysis.hintVolatility"),
		numeric: true,
	},
	{
		key: "forecastChangePct",
		label: t(locale, "analysis.col.forecast"),
		numeric: true,
	},
	{
		key: "forecastBandWidthPct",
		label: t(locale, "analysis.col.band"),
		numeric: true,
	},
]);

function toggleSort(key: AnalysisSortKey) {
	if (sortKey === key) {
		sortDir = sortDir === "desc" ? "asc" : "desc";
		return;
	}
	sortKey = key;
	sortDir = key === "title" ? "asc" : "desc";
}

function deltaClass(value: number | null): "up" | "down" | "" {
	return deltaDirection(value);
}

function pctText(value: number | null): string {
	return value === null ? "-" : formatPctChange(value, locale);
}

function summaryScope(): string {
	if (query.trim()) return "filtered";
	if (lensFilter !== "all") return `lens-${lensFilter}`;
	if (frequencyFilter !== "all") return frequencyFilter;
	if (categoryFilter !== "all") return categoryFilter;
	return "all";
}

function priceSeriesId(ticker: string): string | null {
	const id = `b:${ticker}:harga`;
	return bundles.has(id) ? id : null;
}

function openPriceSeries(ticker: string) {
	const id = priceSeriesId(ticker);
	if (id) onSelectSeries(id);
}

async function runExport(
	key: string,
	filename: string,
	content: string,
	rows: number,
) {
	if (exporting) return;
	exporting = key;
	exportNotice = null;
	exportError = null;
	try {
		const path = await saveExportFile(filename, content);
		exportNotice = t(locale, "export.done", {
			rows: numberFmt.format(rows),
			path,
		});
	} catch (error) {
		exportError = t(locale, "export.failed", {
			message: error instanceof Error ? error.message : String(error),
		});
	} finally {
		exporting = null;
	}
}

function exportSummary() {
	const stamp = new Date();
	void runExport(
		"summary",
		exportFilename("summary", summaryScope(), stamp),
		buildSummaryCsv(filtered, delimiter),
		filtered.length,
	);
}

async function runStreamedExport(
	kind: "observations" | "forecasts",
	filename: string,
	fallback: () => { content: string; rows: number },
) {
	if (exporting) return;
	exporting = kind;
	exportNotice = null;
	exportError = null;
	try {
		let path: string;
		let rows: number;
		if (isTauriRuntime) {
			const result = await exportDashboardCsv(kind, filename, delimiter);
			path = result.path;
			rows = result.rows;
		} else {
			const built = fallback();
			path = await saveExportFile(filename, built.content);
			rows = built.rows;
		}
		exportNotice = t(locale, "export.done", {
			rows: numberFmt.format(rows),
			path,
		});
	} catch (error) {
		exportError = t(locale, "export.failed", {
			message: error instanceof Error ? error.message : String(error),
		});
	} finally {
		exporting = null;
	}
}

function exportObservations() {
	const stamp = new Date();
	void runStreamedExport(
		"observations",
		exportFilename("observations", "all", stamp),
		() => ({
			content: buildAllObservationsCsv(dashboard, bundles, delimiter),
			rows: dashboard.observations.length,
		}),
	);
}

function exportForecasts() {
	const stamp = new Date();
	void runStreamedExport(
		"forecasts",
		exportFilename("forecasts", "all", stamp),
		() => ({
			content: buildAllForecastsCsv(dashboard, bundles, delimiter),
			rows: dashboard.forecasts.length,
		}),
	);
}

function exportMargins() {
	const stamp = new Date();
	void runExport(
		"margins",
		exportFilename("margins", "lens-b", stamp),
		buildMarginsCsv(margins, delimiter),
		margins.length,
	);
}
</script>

<div class="analysis-board">
	<header class="board-head">
		<div>
			<h1>{t(locale, "analysis.title")}</h1>
			<p class="subtitle">{t(locale, "analysis.subtitle")}</p>
		</div>
		<div class="export-actions">
			<label class="delimiter-field">
				<span>{t(locale, "export.delimiter")}</span>
				<Select
					value={delimiter}
					options={delimiterOptions}
					ariaLabel={t(locale, "export.delimiter")}
					onChange={(value) => onDelimiterChange?.(value as CsvDelimiter)}
				/>
			</label>
			<button
				type="button"
				class="btn"
				disabled={exporting !== null}
				onclick={exportSummary}
			>
				{exporting === "summary"
					? t(locale, "export.working")
					: t(locale, "export.summaryButton")}
			</button>
			<button
				type="button"
				class="btn"
				disabled={exporting !== null}
				onclick={exportObservations}
			>
				{exporting === "observations"
					? t(locale, "export.working")
					: t(locale, "export.observationsButton")}
			</button>
			<button
				type="button"
				class="btn"
				disabled={exporting !== null}
				onclick={exportForecasts}
			>
				{exporting === "forecasts"
					? t(locale, "export.working")
					: t(locale, "export.forecastsButton")}
			</button>
		</div>
	</header>

	<div class="fact-line mono">
		<span>{t(locale, "analysis.factSeries", { count: numberFmt.format(dashboard.series.length) })}</span>
		<span>{t(locale, "analysis.factForecast", { covered: forecastCovered, total: analyses.length })}</span>
		<span>{t(locale, "analysis.factObservations", { count: numberFmt.format(dashboard.observations.length) })}</span>
		<span>{t(locale, "analysis.factForecasts", { count: numberFmt.format(dashboard.forecasts.length) })}</span>
		<span>{t(locale, "analysis.factAsOf", { date: latestDate ? formatDate(latestDate, "full", locale) : "-" })}</span>
	</div>

	{#if exportNotice}
		<p class="notice" role="status">{exportNotice}</p>
	{/if}
	{#if exportError}
		<p class="error" role="alert">{exportError}</p>
	{/if}

	<section class="section" aria-labelledby="analysis-lens-title">
		<h2 id="analysis-lens-title" class="section-title">
			{t(locale, "analysis.lensTitle")}
		</h2>
		<div class="lens-grid">
			{#each lensSummaries as summary (summary.lens)}
				<div
					class="lens-cell"
					role="button"
					tabindex="0"
					aria-label={`${t(locale, `lens.${summary.lens}.short`)}: ${t(locale, "analysis.openSeries", { title: t(locale, `lens.${summary.lens}.short`) })}`}
					onclick={() => onSelectLens(summary.lens)}
					onkeydown={(event) => {
						if (event.key === "Enter" || event.key === " ") {
							event.preventDefault();
							onSelectLens(summary.lens);
						}
					}}
				>
					<div class="lens-cell-head">
						<span class="lens-code mono">{summary.lens}</span>
						<span class="lens-cell-copy">
							<strong>{t(locale, `lens.${summary.lens}.short`)}</strong>
							<small>{t(locale, `lens.${summary.lens}.description`)}</small>
						</span>
					</div>
					<dl class="lens-stats">
						<div>
							<dt>{t(locale, "analysis.lensSeries")}</dt>
							<dd class="mono">{summary.seriesCount}</dd>
						</div>
						<div>
							<dt>{t(locale, "analysis.lensCoverage")}</dt>
							<dd class="mono">{summary.forecastCovered}/{summary.seriesCount}</dd>
						</div>
						<div>
							<dt>{t(locale, "analysis.lensMedianWindow")}</dt>
							<dd class={["mono", "delta", deltaClass(summary.medianWindowPct)]}>
								{pctText(summary.medianWindowPct)}
							</dd>
						</div>
						<div>
							<dt>{t(locale, "analysis.lensMedian1y")}</dt>
							<dd class={["mono", "delta", deltaClass(summary.median1yPct)]}>
								{pctText(summary.median1yPct)}
							</dd>
						</div>
					</dl>
					<div class="lens-breadth mono">
						{t(locale, "analysis.lensBreadth", {
							up: summary.positiveWindow,
							down: summary.negativeWindow,
						})}
					</div>
				</div>
			{/each}
		</div>
	</section>

	<section class="section table-section" aria-labelledby="analysis-table-title">
		<div class="table-head">
			<div>
				<h2 id="analysis-table-title" class="panel-title">
					{t(locale, "analysis.tableTitle")}
				</h2>
				<p class="table-count mono">
					{t(locale, "analysis.tableCount", {
						shown: filtered.length,
						total: analyses.length,
					})}
				</p>
			</div>
			<div class="filters">
				<input
					type="search"
					class="search-input"
					placeholder={t(locale, "analysis.searchPlaceholder")}
					aria-label={t(locale, "analysis.searchPlaceholder")}
					bind:value={query}
				/>
				<label class="filter-field">
					<span>{t(locale, "analysis.filterLens")}</span>
					<Select
						value={lensFilter}
						options={lensOptions}
						ariaLabel={t(locale, "analysis.filterLens")}
						onChange={(value) => (lensFilter = value as "all" | Lens)}
					/>
				</label>
				<label class="filter-field">
					<span>{t(locale, "analysis.filterCategory")}</span>
					<Select
						value={categoryFilter}
						options={categoryOptions}
						ariaLabel={t(locale, "analysis.filterCategory")}
						onChange={(value) => (categoryFilter = value)}
					/>
				</label>
				<label class="filter-field">
					<span>{t(locale, "analysis.filterFrequency")}</span>
					<Select
						value={frequencyFilter}
						options={frequencyOptions}
						ariaLabel={t(locale, "analysis.filterFrequency")}
						onChange={(value) => (frequencyFilter = value as "all" | Frequency)}
					/>
				</label>
			</div>
		</div>

		<svelte:element
			this={"div"}
			class="table-wrap"
			role="region"
			tabindex="0"
			aria-label={t(locale, "analysis.tableTitle")}
		>
			<table class="analysis-table">
				<thead>
					<tr>
						{#each columns as column (column.key)}
							<th
								class={{ numeric: column.numeric }}
								aria-sort={sortKey === column.key
									? sortDir === "asc"
										? "ascending"
										: "descending"
									: "none"}
								title={column.hint}
							>
								<button
									type="button"
									class={["sort-btn", { active: sortKey === column.key }]}
									onclick={() => toggleSort(column.key)}
								>
									{column.label}
									<span class="sort-state">
										{sortKey === column.key
											? t(
													locale,
													sortDir === "asc"
														? "analysis.sortAsc"
														: "analysis.sortDesc",
												)
											: ""}
									</span>
								</button>
							</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each filtered as row (row.meta.id)}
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
								<span class="series-source">{sourceLabel(row.meta.source, locale)}</span>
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
								<span class={["delta", deltaClass(row.changeWindowPct)]}>
									{pctText(row.changeWindowPct)}
								</span>
								<span class="cell-sub">{changeWindowLabel(row.meta.frequency, locale)}</span>
							</td>
							<td class="numeric">
								<span class={["delta", deltaClass(row.change1yPct)]}>
									{pctText(row.change1yPct)}
								</span>
							</td>
							<td class="numeric mono">
								{row.volatility1yPct === null ? "-" : formatPercent(row.volatility1yPct, locale)}
							</td>
							<td class="numeric">
								<span class={["delta", deltaClass(row.forecastChangePct)]}>
									{pctText(row.forecastChangePct)}
								</span>
								<span class="cell-sub mono">
									{row.forecastLastTs ? formatDate(row.forecastLastTs, "full", locale) : "-"}
								</span>
							</td>
							<td class="numeric mono">
								{row.forecastBandWidthPct === null ? "-" : formatPercent(row.forecastBandWidthPct, locale)}
							</td>
						</tr>
					{:else}
						<tr>
							<td colspan="7" class="empty-cell">
								{t(locale, "analysis.empty")}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</svelte:element>
	</section>

	<section class="section margin-section" aria-labelledby="analysis-margin-title">
		<div class="table-head">
			<div>
				<h2 id="analysis-margin-title" class="panel-title">
					{t(locale, "analysis.marginTitle")}
				</h2>
				<p class="table-count">{t(locale, "analysis.marginSubtitle")}</p>
				<p class="table-count source-line mono">
					{ t(locale, "analysis.marginSource", { source: marginSources || "-" }) }
				</p>
			</div>
			<button
				type="button"
				class="btn"
				disabled={exporting !== null || margins.length === 0}
				onclick={exportMargins}
			>
				{exporting === "margins"
					? t(locale, "export.working")
					: t(locale, "export.marginsButton")}
			</button>
		</div>
		{#if margins.length > 0}
			<svelte:element
				this={"div"}
				class="table-wrap"
				role="region"
				tabindex="0"
				aria-label={t(locale, "analysis.marginTitle")}
			>
				<table class="analysis-table margin-table">
					<thead>
						<tr>
							<th>{t(locale, "analysis.marginTicker")}</th>
							<th>{t(locale, "analysis.marginQuarter")}</th>
							<th class="numeric">{t(locale, "analysis.marginRevenue")}</th>
							<th class="numeric">{t(locale, "analysis.marginProfit")}</th>
							<th class="numeric">{t(locale, "analysis.marginNet")}</th>
							<th class="numeric">{t(locale, "analysis.marginDelta")}</th>
							<th class="numeric">{t(locale, "analysis.marginRevenueYoy")}</th>
							<th class="numeric">{t(locale, "analysis.marginProfitYoy")}</th>
							<th class="numeric">{t(locale, "analysis.marginPrice")}</th>
						</tr>
					</thead>
					<tbody>
						{#each margins as row (row.ticker)}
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
								<td class="mono">{row.revenueTs ? formatDate(row.revenueTs, "full", locale) : "-"}</td>
								<td class="numeric mono">
									{row.revenue === null ? "-" : formatValue(row.revenue, "IDR miliar", locale)}
								</td>
								<td class="numeric mono">
									{row.netProfit === null ? "-" : formatValue(row.netProfit, "IDR miliar", locale)}
								</td>
								<td class="numeric mono">
									{row.netMarginPct === null ? "-" : formatPercent(row.netMarginPct, locale)}
								</td>
								<td class="numeric">
									<span class={["delta", deltaClass(row.netMarginDeltaPp)]}>
										{row.netMarginDeltaPp === null ? "-" : formatPpChange(row.netMarginDeltaPp, locale)}
									</span>
								</td>
								<td class="numeric">
									<span class={["delta", deltaClass(row.revenueYoyPct)]}>
										{pctText(row.revenueYoyPct)}
									</span>
								</td>
								<td class="numeric">
									<span class={["delta", deltaClass(row.netProfitYoyPct)]}>
										{pctText(row.netProfitYoyPct)}
									</span>
								</td>
								<td class="numeric">
									{#if row.priceLast !== null}
										<span class="mono">{formatValue(row.priceLast, "IDR/share", locale)}</span>
										<span class={["cell-sub", "delta", deltaClass(row.price1yPct)]}>
											{pctText(row.price1yPct)}
										</span>
									{:else}
										<span>-</span>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</svelte:element>
		{:else}
			<p class="empty-cell">{t(locale, "analysis.marginEmpty")}</p>
		{/if}
	</section>
</div>

<style>
	.analysis-board {
		max-width: 1280px;
		margin: 0 auto;
		padding: 24px 32px 40px;
		display: flex;
		flex-direction: column;
		gap: 24px;
	}

	.board-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px 24px;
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

	.export-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 8px;
	}

	.delimiter-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.delimiter-field > span {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.2;
		color: var(--muted);
	}

	.delimiter-field :global(.select) {
		width: 118px;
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

	.section {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.section-title {
		font-family: var(--display);
		font-size: 15px;
		font-weight: 600;
		line-height: 1.2;
		color: var(--text);
	}

	.lens-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.lens-cell {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
		padding: 16px 20px;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		text-align: left;
		cursor: pointer;
		transition: background-color 120ms ease;
	}

	.lens-cell + .lens-cell {
		border-left: 1px solid var(--line);
	}

	.lens-cell:hover {
		background: var(--hover);
	}

	.lens-cell:focus-visible {
		outline-offset: -2px;
	}

	.lens-cell-head {
		display: flex;
		align-items: baseline;
		gap: 10px;
		min-width: 0;
	}

	.lens-code {
		flex: none;
		font-family: var(--mono);
		font-size: 11px;
		color: var(--amber);
	}

	.lens-cell-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.lens-cell-copy strong {
		font-family: var(--display);
		font-size: 15px;
		font-weight: 600;
		line-height: 1.2;
		color: var(--text);
	}

	.lens-cell-copy small {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.lens-stats {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 10px 16px;
		margin: 0;
	}

	.lens-stats > div {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.lens-stats dt {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.lens-stats dd {
		margin: 0;
		font-family: var(--mono);
		font-size: 13px;
		line-height: 1.3;
		color: var(--text);
	}

	.lens-stats dd.delta {
		font-size: 13px;
	}

	.lens-breadth {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.table-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 12px 24px;
	}

	.table-head > div:first-child {
		min-width: 0;
	}

	.table-count {
		margin-top: 4px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 10px;
	}

	.filters .search-input {
		width: 240px;
	}

	.filter-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}

	.filter-field > span {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.2;
		color: var(--muted);
	}

	.filter-field :global(.select) {
		width: 154px;
	}

	.table-wrap {
		width: 100%;
		max-height: 680px;
		overflow: auto;
		overscroll-behavior: contain;
		border-top: 1px solid var(--line);
	}

	.margin-section .table-wrap {
		max-height: 424px;
	}

	.analysis-table {
		width: 100%;
		min-width: 880px;
		border-collapse: collapse;
		font-size: 12.5px;
	}

	.analysis-table th {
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

	.analysis-table th.numeric {
		text-align: right;
	}

	.sort-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--muted);
		font-family: var(--mono);
		font-size: 11px;
		font-weight: 400;
		transition: color 120ms ease;
	}

	.sort-btn:hover {
		color: var(--text);
	}

	.sort-btn.active {
		color: var(--amber);
	}

	.sort-state {
		font-size: 11px;
	}

	.analysis-table td {
		padding: 10px;
		border-bottom: 1px solid var(--line-soft);
		vertical-align: top;
		font-size: 12.5px;
		line-height: 1.4;
		color: var(--text-2);
	}

	.analysis-table tbody tr:hover {
		background: var(--hover);
	}

	.analysis-table td.numeric {
		text-align: right;
		white-space: nowrap;
		font-family: var(--mono);
		font-size: 12px;
		color: var(--text);
	}

	.series-cell {
		min-width: 260px;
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

	.series-meta,
	.series-source {
		display: block;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.series-meta {
		margin-top: 3px;
	}

	.series-source {
		margin-top: 1px;
	}

	.cell-sub {
		display: block;
		margin-top: 3px;
		font-size: 11px;
		line-height: 1.35;
		color: var(--muted);
	}

	.ticker-cell {
		white-space: nowrap;
	}

	.ticker-cell .series-link {
		font-family: var(--mono);
		font-size: 12px;
		font-weight: 400;
	}

	.source-line {
		overflow-wrap: anywhere;
	}

	.empty-cell {
		padding: 24px 10px;
		text-align: center;
		color: var(--muted);
		font-size: 12.5px;
	}

	.margin-table {
		min-width: 860px;
	}

	@media (max-width: 960px) {
		.analysis-board {
			padding: 20px 16px 32px;
		}

		.table-head {
			align-items: flex-start;
		}

		.filters {
			width: 100%;
		}

		.filters .search-input {
			flex: 1 1 200px;
			width: auto;
		}
	}

	@media (max-width: 820px) {
		.lens-grid {
			grid-template-columns: minmax(0, 1fr);
		}

		.lens-cell + .lens-cell {
			border-left: 0;
			border-top: 1px solid var(--line);
		}
	}

	@media (max-width: 640px) {
		.fact-line {
			gap: 2px 12px;
		}

		.fact-line > span + span::before {
			display: none;
		}
	}
</style>
