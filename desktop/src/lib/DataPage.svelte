<script lang="ts">
import {
	addSkuWatchlistItem,
	importCsvData,
	ingestSkuWatchlist,
	runDataIngest,
	getSkuWatchlist,
	removeSkuWatchlistItem,
	resetSkuWatchlist,
} from "../lib/backend";
import { categoryLabel, type Locale, t } from "../lib/i18n";
import type { CsvImportInput, SkuWatchlistItem } from "../lib/types";
import Select from "./Select.svelte";

let {
	locale = "id",
	isTauri = true,
	onRefreshData = () => {},
}: {
	locale?: Locale;
	isTauri?: boolean;
	onRefreshData?: () => void | Promise<void>;
} = $props();

type TaskKey = "pihps" | "trends" | "yahoo" | "financials" | "bps";

let activeTask = $state<TaskKey | null>(null);
let taskNotice = $state<string | null>(null);
let taskError = $state<string | null>(null);

let csvFileName = $state("");
let csvContent = $state("");
let csvSeriesId = $state("");
let csvLens = $state("A");
let csvFrequency = $state("daily");
let csvTitle = $state("");
let csvUnit = $state("");
let csvSource = $state("");
let csvCategory = $state("");
let csvCalendar = $state("calendar");
let csvBusy = $state(false);
let csvNotice = $state<string | null>(null);
let csvError = $state<string | null>(null);
let fileInput = $state<HTMLInputElement | null>(null);

let skuItems = $state<SkuWatchlistItem[]>([]);
let skuPath = $state("");
let skuBusy = $state(false);
let skuError = $state<string | null>(null);
let skuNotice = $state<string | null>(null);
let skuTitle = $state("");
let skuUrl = $state("");
let skuUnit = $state("IDR/pcs");
let skuCategory = $state("makanan & minuman");
let skuConfirmReset = $state(false);
let loaded = $state(false);

const tasks: Array<{ key: TaskKey; titleKey: string; bodyKey: string }> = [
	{ key: "pihps", titleKey: "data.pihpsTitle", bodyKey: "data.pihpsBody" },
	{ key: "trends", titleKey: "data.trendsTitle", bodyKey: "data.trendsBody" },
	{ key: "yahoo", titleKey: "data.yahooTitle", bodyKey: "data.yahooBody" },
	{
		key: "financials",
		titleKey: "data.financialsTitle",
		bodyKey: "data.financialsBody",
	},
];

const lensOptions = $derived(
	["A", "B", "C"].map((value) => ({ value, label: value })),
);
const frequencyOptions = $derived([
	{ value: "daily", label: t(locale, "freq.daily") },
	{ value: "monthly", label: t(locale, "freq.monthly") },
	{ value: "quarterly", label: t(locale, "freq.quarterly") },
]);
const calendarOptions = $derived([
	{ value: "calendar", label: "calendar" },
	{ value: "trading", label: "trading" },
]);
const unitOptions = [
	"IDR/pcs",
	"IDR/botol",
	"IDR/pack",
	"IDR/karton",
	"IDR/kg",
	"IDR/liter",
].map((unit) => ({ value: unit, label: unit }));
const skuCategoryOptions = $derived(
	["makanan & minuman", "kecantikan", "kesehatan", "ibu & bayi"].map(
		(category) => ({
			value: category,
			label: categoryLabel(category, locale),
		}),
	),
);

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

$effect(() => {
	if (!isTauri || loaded) return;
	loaded = true;
	void refreshWatchlist();
});

async function runTask(task: TaskKey) {
	if (!isTauri || activeTask) return;
	activeTask = task;
	taskNotice = null;
	taskError = null;
	try {
		const summary = await runDataIngest(task);
		const failed = Array.isArray(summary.failed)
			? summary.failed.length
			: Number(summary.failed ?? 0);
		taskNotice = t(locale, "data.done", {
			series: Number(summary.series ?? 0),
			observations: Number(summary.observations ?? 0),
		});
		if (failed > 0) taskNotice += ` ${t(locale, "data.failed", { failed })}`;
		await onRefreshData();
	} catch (error) {
		taskError = errorText(error);
	} finally {
		activeTask = null;
	}
}

async function handleFile(event: Event) {
	const input = event.currentTarget as HTMLInputElement;
	const file = input.files?.[0];
	if (!file) return;
	csvFileName = file.name;
	csvContent = await file.text();
	if (!csvTitle.trim()) csvTitle = file.name.replace(/\.csv$/i, "");
	if (!csvSeriesId.trim()) {
		const slug = file.name
			.replace(/\.csv$/i, "")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "");
		csvSeriesId = `${csvLens.toLowerCase()}:import:${slug || "data"}`;
	}
}

async function handleCsvImport(event: SubmitEvent) {
	event.preventDefault();
	if (!isTauri || csvBusy) return;
	csvNotice = null;
	csvError = null;
	if (!csvContent) {
		csvError = t(locale, "data.csvNeedFile");
		return;
	}
	csvBusy = true;
	try {
		const request: CsvImportInput = {
			series_id: csvSeriesId,
			lens: csvLens,
			frequency: csvFrequency,
			title: csvTitle,
			unit: csvUnit,
			source: csvSource,
			category: csvCategory,
			calendar: csvCalendar,
			content: csvContent,
		};
		const summary = await importCsvData(request);
		csvNotice = t(locale, "data.csvDone", {
			observations: Number(summary.observations ?? 0),
			seriesId: String(summary.series_id ?? csvSeriesId),
		});
		await onRefreshData();
	} catch (error) {
		csvError = errorText(error);
	} finally {
		csvBusy = false;
	}
}

async function refreshWatchlist() {
	if (!isTauri) return;
	skuError = null;
	try {
		const response = await getSkuWatchlist();
		skuItems = response.items;
		skuPath = response.path;
	} catch (error) {
		skuError = errorText(error);
	}
}

async function handleAddSku(event: SubmitEvent) {
	event.preventDefault();
	if (!isTauri || skuBusy) return;
	skuBusy = true;
	skuError = null;
	skuNotice = null;
	try {
		const response = await addSkuWatchlistItem({
			title: skuTitle,
			url: skuUrl,
			unit: skuUnit,
			category: skuCategory,
		});
		skuItems = response.items;
		skuPath = response.path;
		skuTitle = "";
		skuUrl = "";
		skuNotice = t(locale, "sku.added");
	} catch (error) {
		skuError = errorText(error);
	} finally {
		skuBusy = false;
	}
}

async function handleRemoveSku(seriesId: string) {
	if (!isTauri || skuBusy) return;
	skuBusy = true;
	skuError = null;
	skuNotice = null;
	try {
		const response = await removeSkuWatchlistItem(seriesId);
		skuItems = response.items;
		skuPath = response.path;
		skuNotice = t(locale, "sku.removed");
	} catch (error) {
		skuError = errorText(error);
	} finally {
		skuBusy = false;
	}
}

async function handleResetSku() {
	if (!isTauri || skuBusy) return;
	skuBusy = true;
	skuError = null;
	skuNotice = null;
	skuConfirmReset = false;
	try {
		const response = await resetSkuWatchlist();
		skuItems = response.items;
		skuPath = response.path;
		skuNotice = t(locale, "sku.resetDone");
	} catch (error) {
		skuError = errorText(error);
	} finally {
		skuBusy = false;
	}
}

async function handleIngestSku() {
	if (!isTauri || skuBusy) return;
	skuBusy = true;
	skuError = null;
	skuNotice = null;
	try {
		const summary = await ingestSkuWatchlist();
		skuNotice = t(locale, "sku.ingested", {
			series: Number(summary.series ?? 0),
			failed: Number(summary.failed ?? 0),
		});
		await onRefreshData();
	} catch (error) {
		skuError = errorText(error);
	} finally {
		skuBusy = false;
	}
}
</script>

<div class="data-page">
	<header class="data-head">
		<div>
			<h1>{t(locale, "data.title")}</h1>
			<p>{t(locale, "data.subtitle")}</p>
		</div>
	</header>

	<section class="data-section" aria-labelledby="data-sources-title">
		<div class="section-head">
			<div>
				<h2 id="data-sources-title">{t(locale, "data.sourcesTitle")}</h2>
				<p>{t(locale, "data.sourcesSubtitle")}</p>
			</div>
		</div>
		<div class="source-grid">
			{#each tasks as task (task.key)}
				<article class="source-card">
					<h3>{t(locale, task.titleKey)}</h3>
					<p>{t(locale, task.bodyKey)}</p>
					<button
						type="button"
						class="btn primary"
						disabled={!isTauri || activeTask !== null}
						onclick={() => void runTask(task.key)}
					>
						{activeTask === task.key
							? t(locale, "data.running")
							: t(locale, "data.run")}
					</button>
				</article>
			{/each}
		</div>
		{#if taskNotice}
			<p class="notice" role="status">{taskNotice}</p>
		{/if}
		{#if taskError}
			<p class="error" role="alert">{taskError}</p>
		{/if}
	</section>

	<section class="data-section" aria-labelledby="data-csv-title">
		<div class="section-head">
			<div>
				<h2 id="data-csv-title">{t(locale, "data.csvTitle")}</h2>
				<p>{t(locale, "data.csvSubtitle")}</p>
			</div>
		</div>
		<form class="csv-form" onsubmit={handleCsvImport}>
			<label class="wide">
				<span>{t(locale, "data.csvFile")}</span>
				<input
					bind:this={fileInput}
					type="file"
					accept=".csv,text/csv"
					disabled={!isTauri || csvBusy}
					onchange={handleFile}
				/>
				<small class="mono">{csvFileName || t(locale, "data.csvNoFile")}</small>
			</label>
			<label>
				<span>{t(locale, "data.csvSeriesId")}</span>
				<input type="text" bind:value={csvSeriesId} disabled={!isTauri || csvBusy} />
			</label>
			<label>
				<span>{t(locale, "data.csvTitleField")}</span>
				<input type="text" bind:value={csvTitle} disabled={!isTauri || csvBusy} />
			</label>
			<label>
				<span>{t(locale, "data.csvLens")}</span>
				<Select
					value={csvLens}
					options={lensOptions}
					ariaLabel={t(locale, "data.csvLens")}
					disabled={!isTauri || csvBusy}
					onChange={(value) => (csvLens = value)}
				/>
			</label>
			<label>
				<span>{t(locale, "data.csvFrequency")}</span>
				<Select
					value={csvFrequency}
					options={frequencyOptions}
					ariaLabel={t(locale, "data.csvFrequency")}
					disabled={!isTauri || csvBusy}
					onChange={(value) => (csvFrequency = value)}
				/>
			</label>
			<label>
				<span>{t(locale, "data.csvCalendar")}</span>
				<Select
					value={csvCalendar}
					options={calendarOptions}
					ariaLabel={t(locale, "data.csvCalendar")}
					disabled={!isTauri || csvBusy}
					onChange={(value) => (csvCalendar = value)}
				/>
			</label>
			<label>
				<span>{t(locale, "data.csvUnit")}</span>
				<input type="text" bind:value={csvUnit} disabled={!isTauri || csvBusy} />
			</label>
			<label>
				<span>{t(locale, "data.csvSource")}</span>
				<input type="text" bind:value={csvSource} disabled={!isTauri || csvBusy} />
			</label>
			<label>
				<span>{t(locale, "data.csvCategory")}</span>
				<input type="text" bind:value={csvCategory} disabled={!isTauri || csvBusy} />
			</label>
			<button
				type="submit"
				class="btn primary"
				disabled={!isTauri || csvBusy || !csvContent}
			>
				{csvBusy ? t(locale, "data.csvImporting") : t(locale, "data.csvImport")}
			</button>
		</form>
		{#if csvNotice}
			<p class="notice" role="status">{csvNotice}</p>
		{/if}
		{#if csvError}
			<p class="error" role="alert">{csvError}</p>
		{/if}
	</section>

	<section class="data-section" aria-labelledby="data-sku-title">
		<div class="section-head">
			<div>
				<h2 id="data-sku-title">{t(locale, "sku.title")}</h2>
				<p>{t(locale, "sku.subtitle")}</p>
			</div>
			<div class="panel-actions">
				<button
					type="button"
					class="btn primary"
					disabled={!isTauri || skuBusy || skuItems.length === 0}
					onclick={() => void handleIngestSku()}
				>
					{skuBusy ? t(locale, "sku.fetching") : t(locale, "sku.fetch")}
				</button>
				<button
					type="button"
					class="btn ghost"
					disabled={!isTauri || skuBusy}
					onclick={() => (skuConfirmReset = true)}
				>
					{t(locale, "sku.reset")}
				</button>
			</div>
		</div>
		{#if skuPath}
			<p class="path-note mono">{t(locale, "sku.path")}: {skuPath}</p>
		{/if}
		<form class="sku-form" onsubmit={handleAddSku}>
			<label>
				<span>{t(locale, "sku.name")}</span>
				<input
					type="text"
					placeholder={t(locale, "sku.namePlaceholder")}
					bind:value={skuTitle}
					disabled={!isTauri || skuBusy}
				/>
			</label>
			<label class="wide">
				<span>{t(locale, "sku.url")}</span>
				<input
					type="text"
					placeholder={t(locale, "sku.urlPlaceholder")}
					bind:value={skuUrl}
					disabled={!isTauri || skuBusy}
				/>
			</label>
			<label>
				<span>{t(locale, "sku.unit")}</span>
				<Select
					value={skuUnit}
					options={unitOptions}
					ariaLabel={t(locale, "sku.unit")}
					disabled={!isTauri || skuBusy}
					onChange={(value) => (skuUnit = value)}
				/>
			</label>
			<label>
				<span>{t(locale, "sku.category")}</span>
				<Select
					value={skuCategory}
					options={skuCategoryOptions}
					ariaLabel={t(locale, "sku.category")}
					disabled={!isTauri || skuBusy}
					onChange={(value) => (skuCategory = value)}
				/>
			</label>
			<button
				type="submit"
				class="btn primary"
				disabled={!isTauri || skuBusy || !skuTitle.trim() || !skuUrl.trim()}
			>
				{skuBusy ? t(locale, "sku.adding") : t(locale, "sku.add")}
			</button>
		</form>
		{#if skuConfirmReset}
			<div class="confirm-bar">
				<p>{t(locale, "sku.resetConfirm")}</p>
				<div class="confirm-actions">
					<button type="button" class="btn ghost danger" onclick={() => void handleResetSku()}>
						{t(locale, "sku.reset")}
					</button>
					<button type="button" class="btn ghost" onclick={() => (skuConfirmReset = false)}>
						{t(locale, "common.cancel")}
					</button>
				</div>
			</div>
		{/if}
		{#if skuItems.length === 0}
			<p class="hint">{t(locale, "sku.empty")}</p>
		{:else}
			<div class="sku-list">
				{#each skuItems as item (item.series_id)}
					<div class="sku-row">
						<div class="sku-main">
							<strong>{item.title}</strong>
							<span class="mono">{categoryLabel(item.category, locale)} | {item.unit}</span>
							<span class="mono sku-url">{item.url}</span>
						</div>
						<button
							type="button"
							class="micro-btn"
							disabled={!isTauri || skuBusy}
							onclick={() => void handleRemoveSku(item.series_id)}
						>
							{t(locale, "sku.delete")}
						</button>
					</div>
				{/each}
			</div>
		{/if}
		{#if skuNotice}
			<p class="notice" role="status">{skuNotice}</p>
		{/if}
		{#if skuError}
			<p class="error" role="alert">{skuError}</p>
		{/if}
	</section>
</div>

<style>
	.data-page {
		width: 100%;
		max-width: 1520px;
		margin: 0 auto;
		padding: 28px 36px 52px;
		display: flex;
		flex-direction: column;
	}

	.data-head {
		padding-bottom: 20px;
		border-bottom: 1px solid var(--line);
	}

	.data-head h1 {
		font-family: var(--display);
		font-size: clamp(24px, 2.2vw, 30px);
		font-weight: 600;
		line-height: 1.1;
		letter-spacing: -0.02em;
	}

	.data-head p,
	.section-head p {
		margin-top: 8px;
		max-width: 720px;
		font-size: 13px;
		line-height: 1.45;
		color: var(--muted);
	}

	.data-section {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 24px 0;
		border-bottom: 1px solid var(--line);
	}

	.data-section:last-child {
		border-bottom: 0;
	}

	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px 24px;
	}

	.section-head h2 {
		font-family: var(--display);
		font-size: 18px;
		font-weight: 600;
	}

	.source-grid {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: 1px;
		border: 1px solid var(--line);
		background: var(--line);
	}

	.source-card {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 18px;
		min-width: 0;
		background: var(--ink);
	}

	.source-card h3 {
		font-family: var(--display);
		font-size: 14px;
		font-weight: 600;
	}

	.source-card p {
		flex: 1;
		font-size: 12px;
		line-height: 1.5;
		color: var(--muted);
	}

	.csv-form,
	.sku-form {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
		align-items: end;
	}

	.csv-form label,
	.sku-form label {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.csv-form label > span,
	.sku-form label > span {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}

	.csv-form .wide,
	.sku-form .wide {
		grid-column: 1 / -1;
	}

	.csv-form small {
		font-size: 11px;
		color: var(--muted);
	}

	.panel-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.path-note {
		font-size: 11px;
		color: var(--muted);
		overflow-wrap: anywhere;
	}

	.notice,
	.error {
		padding: 9px 12px;
		border-left: 2px solid var(--amber);
		background: var(--surface);
		font-size: 12.5px;
	}

	.error {
		border-left-color: var(--orange);
		color: var(--orange);
	}

	.confirm-bar {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 12px;
		border-left: 2px solid var(--orange);
		background: var(--surface);
	}

	.confirm-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.sku-list {
		display: flex;
		flex-direction: column;
		border-top: 1px solid var(--line);
		max-height: 640px;
		overflow-y: auto;
	}

	.sku-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 0;
		border-bottom: 1px solid var(--line-soft);
	}

	.sku-main {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}

	.sku-main strong {
		font-size: 13px;
		font-weight: 600;
	}

	.sku-main span {
		font-size: 11px;
		color: var(--muted);
	}

	.sku-url {
		overflow-wrap: anywhere;
	}

	.hint {
		font-size: 12.5px;
		color: var(--muted);
	}

	@media (max-width: 900px) {
		.data-page {
			padding: 20px 16px 32px;
		}

		.source-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.source-card:nth-child(3) {
			border-left: 0;
		}

		.source-card:nth-child(n + 3) {
			border-top: 1px solid var(--line);
		}
	}

	@media (max-width: 620px) {
		.source-grid,
		.csv-form,
		.sku-form {
			grid-template-columns: minmax(0, 1fr);
		}

		.source-card + .source-card {
			border-left: 0;
			border-top: 1px solid var(--line);
		}
	}
</style>
