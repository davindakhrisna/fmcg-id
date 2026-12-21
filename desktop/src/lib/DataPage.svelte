<script lang="ts">
import {
	addSkuWatchlistItem,
	getSkuWatchlist,
	importCsvData,
	ingestSkuWatchlist,
	removeSkuWatchlistItem,
	resetSkuWatchlist,
	runDataIngest,
} from "../lib/backend";
import { categoryLabel, type Locale, t } from "../lib/i18n";
import type { CsvImportInput, SkuWatchlistItem } from "../lib/types";
import { localizeBackendError } from "./backend-error";
import Select from "./Select.svelte";

let {
	locale = "id",
	isTauri = true,
	bpsKeySaved = false,
	onOpenSettings = () => {},
	onRefreshData = () => {},
}: {
	locale?: Locale;
	isTauri?: boolean;
	bpsKeySaved?: boolean;
	onOpenSettings?: () => void;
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
	{ key: "bps", titleKey: "data.bpsTitle", bodyKey: "data.bpsBody" },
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
const csvReady = $derived(
	Boolean(csvContent) &&
		Boolean(csvSeriesId.trim()) &&
		Boolean(csvTitle.trim()) &&
		Boolean(csvUnit.trim()) &&
		Boolean(csvSource.trim()) &&
		Boolean(csvCategory.trim()),
);

function taskNeedsBpsKey(task: { key: TaskKey }): boolean {
	return task.key === "bps" && !bpsKeySaved;
}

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

function setCsvLens(value: string) {
	const oldPrefix = `${csvLens.toLowerCase()}:import:`;
	if (csvSeriesId.startsWith(oldPrefix)) {
		csvSeriesId = `${value.toLowerCase()}:import:${csvSeriesId.slice(oldPrefix.length)}`;
	}
	csvLens = value;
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
		if (
			summary.errors &&
			Array.isArray(summary.errors) &&
			summary.errors.length
		) {
			const first = summary.errors[0] as { error?: string };
			skuError = first.error
				? localizeBackendError(String(first.error), locale)
				: null;
		}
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
					<div class="source-top">
						<h3>{t(locale, task.titleKey)}</h3>
						{#if taskNeedsBpsKey(task)}
							<span class="source-tag mono">{t(locale, "data.bpsNeedsKey")}</span>
						{/if}
					</div>
					<p>{t(locale, task.bodyKey)}</p>
					{#if taskNeedsBpsKey(task)}
						<button
							type="button"
							class="source-action muted"
							onclick={onOpenSettings}
						>
							{t(locale, "data.bpsOpenSettings")}
						</button>
					{:else}
						<button
							type="button"
							class="source-action"
							disabled={!isTauri || activeTask !== null}
							onclick={() => void runTask(task.key)}
						>
							{activeTask === task.key
								? t(locale, "data.running")
								: t(locale, "data.run")}
						</button>
					{/if}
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
			<div class="file-strip">
				<div class="file-meta">
					<span class="field-label">{t(locale, "data.csvFile")}</span>
					<span class={["file-name", "mono", { selected: Boolean(csvFileName) }]}>
						{csvFileName || t(locale, "data.csvNoFile")}
					</span>
				</div>
				<input
					bind:this={fileInput}
					class="sr-only"
					type="file"
					accept=".csv,text/csv"
					aria-label={t(locale, "data.csvFile")}
					disabled={!isTauri || csvBusy}
					onchange={handleFile}
				/>
				<button
					type="button"
					class="btn ghost"
					disabled={!isTauri || csvBusy}
					onclick={() => fileInput?.click()}
				>
					{t(locale, "data.csvChooseFile")}
				</button>
			</div>
			<div class="form-grid csv-grid">
				<label class="field span-5">
					<span>{t(locale, "data.csvSeriesId")}</span>
					<input
						type="text"
						bind:value={csvSeriesId}
						placeholder={t(locale, "data.csvSeriesIdPlaceholder")}
						disabled={!isTauri || csvBusy}
					/>
				</label>
				<label class="field span-7">
					<span>{t(locale, "data.csvTitleField")}</span>
					<input
						type="text"
						bind:value={csvTitle}
						placeholder={t(locale, "data.csvTitlePlaceholder")}
						disabled={!isTauri || csvBusy}
					/>
				</label>
				<label class="field span-4">
					<span>{t(locale, "data.csvCategory")}</span>
					<input
						type="text"
						bind:value={csvCategory}
						placeholder={t(locale, "data.csvCategoryPlaceholder")}
						disabled={!isTauri || csvBusy}
					/>
				</label>
				<label class="field span-2">
					<span>{t(locale, "data.csvLens")}</span>
					<Select
						value={csvLens}
						options={lensOptions}
						ariaLabel={t(locale, "data.csvLens")}
						disabled={!isTauri || csvBusy}
						onChange={setCsvLens}
					/>
				</label>
				<label class="field span-3">
					<span>{t(locale, "data.csvFrequency")}</span>
					<Select
						value={csvFrequency}
						options={frequencyOptions}
						ariaLabel={t(locale, "data.csvFrequency")}
						disabled={!isTauri || csvBusy}
						onChange={(value) => (csvFrequency = value)}
					/>
				</label>
				<label class="field span-3">
					<span>{t(locale, "data.csvCalendar")}</span>
					<Select
						value={csvCalendar}
						options={calendarOptions}
						ariaLabel={t(locale, "data.csvCalendar")}
						disabled={!isTauri || csvBusy}
						onChange={(value) => (csvCalendar = value)}
					/>
				</label>
				<label class="field span-7">
					<span>{t(locale, "data.csvSource")}</span>
					<input
						type="text"
						bind:value={csvSource}
						placeholder={t(locale, "data.csvSourcePlaceholder")}
						disabled={!isTauri || csvBusy}
					/>
				</label>
				<label class="field span-5">
					<span>{t(locale, "data.csvUnit")}</span>
					<input
						type="text"
						bind:value={csvUnit}
						placeholder={t(locale, "data.csvUnitPlaceholder")}
						disabled={!isTauri || csvBusy}
					/>
				</label>
				<div class="form-footer">
					<span class="hint">{t(locale, "data.csvFormatHint")}</span>
					<button
						type="submit"
						class="btn primary"
						disabled={!isTauri || csvBusy || !csvReady}
					>
						{csvBusy ? t(locale, "data.csvImporting") : t(locale, "data.csvImport")}
					</button>
				</div>
			</div>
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
				<h2 id="data-sku-title">
					{t(locale, "sku.title")}
					{#if skuItems.length > 0}
						<span class="section-count mono">{skuItems.length}</span>
					{/if}
				</h2>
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
		{#if skuConfirmReset}
			<div class="confirm-bar">
				<p>{t(locale, "sku.resetConfirm")}</p>
				<div class="confirm-actions">
					<button
						type="button"
						class="btn ghost danger"
						onclick={() => void handleResetSku()}
					>
						{t(locale, "sku.reset")}
					</button>
					<button
						type="button"
						class="btn ghost"
						onclick={() => (skuConfirmReset = false)}
					>
						{t(locale, "common.cancel")}
					</button>
				</div>
			</div>
		{/if}
		<form class="sku-form" onsubmit={handleAddSku}>
			<label class="field sku-name">
				<span>{t(locale, "sku.name")}</span>
				<input
					type="text"
					placeholder={t(locale, "sku.namePlaceholder")}
					bind:value={skuTitle}
					disabled={!isTauri || skuBusy}
				/>
			</label>
			<label class="field sku-url-field">
				<span>{t(locale, "sku.url")}</span>
				<input
					type="text"
					placeholder={t(locale, "sku.urlPlaceholder")}
					bind:value={skuUrl}
					disabled={!isTauri || skuBusy}
				/>
			</label>
			<label class="field sku-unit-field">
				<span>{t(locale, "sku.unit")}</span>
				<Select
					value={skuUnit}
					options={unitOptions}
					ariaLabel={t(locale, "sku.unit")}
					disabled={!isTauri || skuBusy}
					onChange={(value) => (skuUnit = value)}
				/>
			</label>
			<label class="field sku-category-field">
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
				class="btn sku-add-btn"
				disabled={!isTauri || skuBusy || !skuTitle.trim() || !skuUrl.trim()}
			>
				{skuBusy ? t(locale, "sku.adding") : t(locale, "sku.add")}
			</button>
		</form>
		{#if skuItems.length === 0}
			<p class="sku-empty">{t(locale, "sku.empty")}</p>
		{:else}
			<div class="sku-table">
				<div class="sku-head mono">
					<span>{t(locale, "sku.colProduct")}</span>
					<span>{t(locale, "sku.colCategory")}</span>
					<span>{t(locale, "sku.colUnit")}</span>
					<span></span>
				</div>
				<div class="sku-list">
					{#each skuItems as item (item.series_id)}
						<div class="sku-row">
							<div class="sku-main">
								<strong>{item.title}</strong>
								<span class="mono sku-url" title={item.url}>{item.url}</span>
							</div>
							<span class="sku-cat">{categoryLabel(item.category, locale)}</span>
							<span class="mono sku-unit-cell">{item.unit}</span>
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
		max-width: 1280px;
		margin: 0 auto;
		padding: 24px 32px 40px;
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
		max-width: 70ch;
		font-size: 13px;
		line-height: 1.45;
		color: var(--muted);
	}

	.data-section {
		display: flex;
		flex-direction: column;
		gap: 18px;
		padding: 24px 0;
		border-bottom: 1px solid var(--line);
	}

	.data-section:last-child {
		border-bottom: 0;
		padding-bottom: 0;
	}

	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px 24px;
	}

	.section-head h2 {
		display: flex;
		align-items: baseline;
		gap: 8px;
		font-family: var(--display);
		font-size: 18px;
		font-weight: 600;
	}

	.section-count {
		font-size: 11px;
		font-weight: 500;
		color: var(--amber);
	}

	.source-grid {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.source-card {
		display: flex;
		flex-direction: column;
		gap: 9px;
		min-width: 0;
		padding: 16px 16px 15px;
	}

	.source-card + .source-card {
		border-left: 1px solid var(--line);
	}

	.source-top {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 4px 10px;
	}

	.source-card h3 {
		font-family: var(--display);
		font-size: 14px;
		font-weight: 600;
		line-height: 1.25;
	}

	.source-tag {
		font-size: 10.5px;
		color: var(--orange);
	}

	.source-card p {
		flex: 1;
		font-size: 12px;
		line-height: 1.45;
		color: var(--muted);
	}

	.source-action {
		align-self: flex-start;
		padding: 0 0 3px;
		border: 0;
		border-bottom: 1px solid var(--amber);
		border-radius: 0;
		background: transparent;
		color: var(--amber);
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.3;
		transition:
			color 120ms ease,
			border-color 120ms ease;
	}

	.source-action:hover:not(:disabled) {
		color: #ffc233;
		border-color: #ffc233;
	}

	.source-action:disabled {
		color: var(--muted);
		border-color: var(--line-strong);
		cursor: wait;
	}

	.source-action.muted {
		color: var(--text-2);
		border-color: var(--line-strong);
	}

	.source-action.muted:hover {
		color: var(--amber);
		border-color: var(--amber);
	}

	.csv-form {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.file-strip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 16px;
		padding: 12px 14px;
		border: 1px solid var(--line);
		background: var(--surface);
	}

	.file-meta {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}

	.field-label {
		font-family: var(--sans);
		font-size: 12px;
		font-weight: 500;
		color: var(--text-2);
	}

	.file-name {
		font-size: 12px;
		color: var(--muted);
		overflow-wrap: anywhere;
	}

	.file-name.selected {
		color: var(--text);
	}

	.form-grid {
		display: grid;
		grid-template-columns: repeat(12, minmax(0, 1fr));
		gap: 14px 16px;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.field > span {
		font-family: var(--sans);
		font-size: 12px;
		font-weight: 500;
		line-height: 1.3;
		color: var(--text-2);
	}

	.field input {
		width: 100%;
	}

	.span-2 {
		grid-column: span 2;
	}

	.span-3 {
		grid-column: span 3;
	}

	.span-4 {
		grid-column: span 4;
	}

	.span-5 {
		grid-column: span 5;
	}

	.span-7 {
		grid-column: span 7;
	}

	.form-footer {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 16px;
		padding-top: 2px;
	}

	.sku-form {
		display: grid;
		grid-template-columns:
			minmax(0, 1.15fr) minmax(0, 1.85fr) 116px
			minmax(0, 1.15fr) auto;
		gap: 12px;
		align-items: end;
		padding-bottom: 18px;
		border-bottom: 1px solid var(--line);
	}

	.sku-add-btn {
		min-height: 34px;
	}

	.sku-table {
		display: flex;
		flex-direction: column;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.sku-head,
	.sku-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 148px 108px 72px;
		gap: 12px;
		align-items: center;
	}

	.sku-head {
		padding: 8px 4px;
		border-bottom: 1px solid var(--line);
		background: var(--surface);
		font-size: 11px;
		color: var(--muted);
	}

	.sku-list {
		display: flex;
		flex-direction: column;
		max-height: 540px;
		overflow-y: auto;
	}

	.sku-row {
		align-items: start;
		padding: 11px 4px;
		border-bottom: 1px solid var(--line-soft);
	}

	.sku-row:last-child {
		border-bottom: 0;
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
		line-height: 1.3;
	}

	.sku-url {
		font-size: 11px;
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.sku-cat {
		font-size: 12px;
		line-height: 1.35;
		color: var(--text-2);
	}

	.sku-unit-cell {
		padding-top: 2px;
		font-size: 11px;
		line-height: 1.35;
		color: var(--muted);
	}

	.sku-row .micro-btn {
		justify-self: end;
	}

	.sku-empty {
		padding: 16px 0;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
		font-size: 12.5px;
		color: var(--muted);
	}

	.section-head .panel-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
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

	.hint {
		font-size: 12px;
		line-height: 1.4;
		color: var(--muted);
	}

	@media (max-width: 1100px) {
		.source-grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}

		.source-card:nth-child(4) {
			border-left: 0;
		}

		.source-card:nth-child(n + 4) {
			border-top: 1px solid var(--line);
		}
	}

	@media (max-width: 960px) {
		.csv-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.csv-grid .field {
			grid-column: span 1;
		}

		.csv-grid .span-7 {
			grid-column: 1 / -1;
		}

		.sku-form {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.sku-url-field {
			grid-column: 1 / -1;
		}

		.sku-add-btn {
			justify-self: start;
		}
	}

	@media (max-width: 900px) {
		.data-page {
			padding: 20px 16px 32px;
		}
	}

	@media (max-width: 760px) {
		.source-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.source-card + .source-card {
			border-left: 0;
		}

		.source-card:nth-child(even) {
			border-left: 1px solid var(--line);
		}

		.source-card:nth-child(n + 3) {
			border-top: 1px solid var(--line);
		}

		.source-card:last-child {
			grid-column: 1 / -1;
			border-left: 0;
		}

		.sku-head {
			display: none;
		}

		.sku-list {
			max-height: 480px;
		}

		.sku-row {
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 4px 12px;
		}

		.sku-main {
			grid-column: 1;
		}

		.sku-cat,
		.sku-unit-cell {
			grid-column: 1;
		}

		.sku-row .micro-btn {
			grid-column: 2;
			grid-row: 1 / span 3;
			align-self: center;
		}
	}

	@media (max-width: 620px) {
		.source-grid,
		.csv-grid,
		.sku-form {
			grid-template-columns: minmax(0, 1fr);
		}

		.source-card + .source-card,
		.source-card:nth-child(even) {
			border-left: 0;
		}

		.source-card:nth-child(n + 2) {
			border-top: 1px solid var(--line);
		}

		.csv-grid .field,
		.csv-grid .span-7,
		.sku-url-field {
			grid-column: span 1;
		}
	}
</style>
