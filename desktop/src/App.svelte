<script lang="ts">
import { onMount, tick } from "svelte";
import {
	bootstrapLocalData,
	disconnectCloudWorker,
	downloadModel,
	fetchCloudStatus,
	fetchModelDownloadStatus,
	isTauriRuntime,
	loadAppInfo,
	loadDashboard,
	provisionCloudWorker,
	pullRemoteSkuWatchlist,
	pushSnapshotToCloud,
	redeployCloudWorker,
	runDataIngest,
	runForecastSidecar,
	saveExportFile,
	setBackendErrorLocale,
} from "./lib/backend";
import { cloudStateLabel, computeCloudState } from "./lib/cloud";
import { buildBundles, type SeriesBundle, summarizeSeries } from "./lib/data";
import {
	buildSeriesForecastCsv,
	buildSeriesObservationsCsv,
	type CsvDelimiter,
	exportFilename,
} from "./lib/export";
import ForecastCard from "./lib/ForecastCard.svelte";
import {
	deltaDirection,
	formatDate,
	formatPctChange,
	formatValue,
	formatValueWithUnit,
	frequencyLabel,
	LENS_META,
} from "./lib/format";
import HeatmapBoard from "./lib/HeatmapBoard.svelte";
import {
	applyLocale,
	categoryLabel,
	detectInitialLocale,
	type Locale,
	seriesTitle,
	sourceLabel,
	t as translate,
} from "./lib/i18n";
import Select from "./lib/Select.svelte";
import SeriesList from "./lib/SeriesList.svelte";
import Skeleton from "./lib/Skeleton.svelte";
import SyncCard from "./lib/SyncCard.svelte";
import type {
	AppInfo,
	CloudSetupResult,
	CloudStatus,
	Dashboard,
	Lens,
} from "./lib/types";

const LENS_ORDER: Lens[] = ["A", "B", "C"];
type AppView =
	| "terminal"
	| "demand"
	| "analysis"
	| "data"
	| "guide"
	| "settings";

let locale = $state<Locale>(detectInitialLocale());
let dashboard = $state<Dashboard | null>(null);
let loading = $state(true);
let preparing = $state(false);
let loadError = $state<string | null>(null);
let appInfo = $state<AppInfo | null>(null);
let cloud = $state<CloudStatus | null>(null);
let cloudSetupResult = $state<CloudSetupResult | null>(null);
let activeView = $state<AppView>("terminal");
let heatmapOpen = $state(false);
let startupRunning = $state(false);
let startupStage = $state<string | null>(null);
let startupNotice = $state<string | null>(null);
let startupError = $state<string | null>(null);
let startupStarted = false;
let activeLens = $state<Lens>("A");
let selectedId = $state<string>(LENS_META.A.defaultSeries);
let busy = $state<"forecast" | "push" | "model" | "cloud" | null>(null);
let notice = $state<string | null>(null);
let actionError = $state<string | null>(null);
let seriesExportBusy = $state<"observations" | "forecast" | null>(null);
let seriesExportNote = $state<string | null>(null);
let seriesExportError = $state<string | null>(null);
let csvDelimiter = $state<CsvDelimiter>(loadCsvDelimiter());
let delimiterOptions = $derived([
	{ value: ",", label: tr("export.delimiterComma") },
	{ value: ";", label: tr("export.delimiterSemicolon") },
]);
let modelProgress = $state<{ bytes: number; total: number } | null>(null);

let DemandBoardComp = $state.raw<
	typeof import("./lib/DemandBoard.svelte").default | null
>(null);
let AnalysisBoardComp = $state.raw<
	typeof import("./lib/AnalysisBoard.svelte").default | null
>(null);
let SettingsPageComp = $state.raw<
	typeof import("./lib/SettingsPage.svelte").default | null
>(null);
let GuidePageComp = $state.raw<
	typeof import("./lib/GuidePage.svelte").default | null
>(null);
let DataPageComp = $state.raw<
	typeof import("./lib/DataPage.svelte").default | null
>(null);
let PriceChartComp = $state.raw<
	typeof import("./lib/PriceChart.svelte").default | null
>(null);
let demandError = $state<string | null>(null);
let analysisError = $state<string | null>(null);
let settingsError = $state<string | null>(null);
let guideError = $state<string | null>(null);
let dataError = $state<string | null>(null);
let priceChartError = $state<string | null>(null);
let demandPromise: Promise<void> | null = null;
let analysisPromise: Promise<void> | null = null;
let settingsPromise: Promise<void> | null = null;
let guidePromise: Promise<void> | null = null;
let dataPromise: Promise<void> | null = null;
let priceChartPromise: Promise<void> | null = null;

function ensureDemand() {
	if (DemandBoardComp || demandPromise) return;
	demandError = null;
	demandPromise = import("./lib/DemandBoard.svelte")
		.then((module) => {
			DemandBoardComp = module.default;
		})
		.catch((error) => {
			demandPromise = null;
			demandError = messageOf(error);
		});
}

function ensureAnalysis() {
	if (AnalysisBoardComp || analysisPromise) return;
	analysisError = null;
	analysisPromise = import("./lib/AnalysisBoard.svelte")
		.then((module) => {
			AnalysisBoardComp = module.default;
		})
		.catch((error) => {
			analysisPromise = null;
			analysisError = messageOf(error);
		});
}

function ensureSettings() {
	if (SettingsPageComp || settingsPromise) return;
	settingsError = null;
	settingsPromise = import("./lib/SettingsPage.svelte")
		.then((module) => {
			SettingsPageComp = module.default;
		})
		.catch((error) => {
			settingsPromise = null;
			settingsError = messageOf(error);
		});
}

function ensureData() {
	if (DataPageComp || dataPromise) return;
	dataError = null;
	dataPromise = import("./lib/DataPage.svelte")
		.then((module) => {
			DataPageComp = module.default;
		})
		.catch((error) => {
			dataPromise = null;
			dataError = messageOf(error);
		});
}

function ensureGuide() {
	if (GuidePageComp || guidePromise) return;
	guideError = null;
	guidePromise = import("./lib/GuidePage.svelte")
		.then((module) => {
			GuidePageComp = module.default;
		})
		.catch((error) => {
			guidePromise = null;
			guideError = messageOf(error);
		});
}

function ensurePriceChart() {
	if (PriceChartComp || priceChartPromise) return;
	priceChartError = null;
	priceChartPromise = import("./lib/PriceChart.svelte")
		.then((module) => {
			PriceChartComp = module.default;
		})
		.catch((error) => {
			priceChartPromise = null;
			priceChartError = messageOf(error);
		});
}

function loadView(view: AppView) {
	if (view === "demand") ensureDemand();
	else if (view === "analysis") ensureAnalysis();
	else if (view === "data") ensureData();
	else if (view === "guide") ensureGuide();
	else if (view === "settings") ensureSettings();
}

function loadCsvDelimiter(): CsvDelimiter {
	if (typeof window === "undefined") return ",";
	try {
		return window.localStorage.getItem("open-fmcg.csv-delimiter") === ";"
			? ";"
			: ",";
	} catch {
		return ",";
	}
}

function setCsvDelimiter(value: CsvDelimiter) {
	csvDelimiter = value;
	try {
		window.localStorage.setItem("open-fmcg.csv-delimiter", value);
	} catch {
		return;
	}
}

function tr(key: string, vars?: Record<string, string | number>): string {
	return translate(locale, key, vars);
}

function toggleLocale() {
	locale = locale === "id" ? "en" : "id";
	applyLocale(locale);
	setBackendErrorLocale(locale);
}

function setView(view: AppView) {
	activeView = view;
	heatmapOpen = false;
	notice = null;
	actionError = null;
	seriesExportNote = null;
	seriesExportError = null;
	loadView(view);
}

let bundles = $derived(
	dashboard ? buildBundles(dashboard) : new Map<string, SeriesBundle>(),
);
let lensMeta = $derived(LENS_META[activeLens]);
let lensTabs = $derived(LENS_ORDER.map((code) => LENS_META[code]));
let lensSeries = $derived(
	dashboard ? dashboard.series.filter((item) => item.lens === activeLens) : [],
);
let selectedBundle = $derived(bundles.get(selectedId) ?? null);
let selectedSummary = $derived(
	selectedBundle ? summarizeSeries(selectedBundle, locale) : null,
);
let lensCounts = $derived.by(() => {
	const counts: Record<Lens, number> = { A: 0, B: 0, C: 0 };
	for (const item of dashboard?.series ?? []) counts[item.lens] += 1;
	return counts;
});
let latestObsDate = $derived.by(() => {
	let latest = "";
	for (const point of dashboard?.observations ?? []) {
		if (point.ts > latest) latest = point.ts;
	}
	return latest || null;
});
let localUpdatedAt = $derived.by(() => {
	if (!dashboard) return null;
	let latest = "";
	for (const row of dashboard.series) {
		if (row.updated_at > latest) latest = row.updated_at;
	}
	for (const point of dashboard.forecasts) {
		if (point.generated_at > latest) latest = point.generated_at;
	}
	return latest || null;
});
let cloudState = $derived(computeCloudState(cloud, localUpdatedAt));
let cloudUnconfigured = $derived(
	(!appInfo && cloudState === "offline") ||
		Boolean(appInfo && !appInfo.cloud_configured),
);
let cloudLabel = $derived(
	cloudUnconfigured
		? tr("settings.notConfigured")
		: cloudStateLabel(cloudState, locale),
);

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function focusTerminalHeading() {
	await tick();
	requestAnimationFrame(() => {
		const heading = document.querySelector<HTMLElement>(
			".chart-title-block h1",
		);
		heading?.focus();
	});
}

function selectLens(lens: Lens) {
	const fromOtherView = activeView !== "terminal";
	activeView = "terminal";
	heatmapOpen = false;
	activeLens = lens;
	seriesExportNote = null;
	seriesExportError = null;
	const current = dashboard?.series.find((item) => item.id === selectedId);
	if (current?.lens !== lens) {
		const candidates =
			dashboard?.series.filter((item) => item.lens === lens) ?? [];
		const preferred = LENS_META[lens].defaultSeries;
		selectedId = candidates.some((item) => item.id === preferred)
			? preferred
			: (candidates[0]?.id ?? "");
	}
	notice = null;
	actionError = null;
	if (fromOtherView) void focusTerminalHeading();
}

function selectSeries(id: string) {
	selectedId = id;
	notice = null;
	actionError = null;
	seriesExportNote = null;
	seriesExportError = null;
}

function openSeriesFromAnalysis(id: string) {
	const meta = dashboard?.series.find((item) => item.id === id);
	if (!meta) return;
	activeView = "terminal";
	heatmapOpen = false;
	activeLens = meta.lens;
	selectedId = id;
	notice = null;
	actionError = null;
	seriesExportNote = null;
	seriesExportError = null;
	void focusTerminalHeading();
}

async function handleSeriesExport(kind: "observations" | "forecast") {
	if (!selectedBundle || seriesExportBusy) return;
	const targetId = selectedBundle.meta.id;
	seriesExportBusy = kind;
	seriesExportNote = null;
	seriesExportError = null;
	try {
		const stamp = new Date();
		const content =
			kind === "observations"
				? buildSeriesObservationsCsv(selectedBundle, csvDelimiter)
				: buildSeriesForecastCsv(selectedBundle, csvDelimiter);
		const filename = exportFilename(kind, targetId, stamp);
		const path = await saveExportFile(filename, content);
		if (selectedId === targetId) {
			seriesExportNote = tr("export.seriesDone", { path });
		}
	} catch (error) {
		if (selectedId === targetId) {
			seriesExportError = tr("export.seriesFailed", {
				message: messageOf(error),
			});
		}
	} finally {
		seriesExportBusy = null;
	}
}

let cloudRequestId = 0;

async function runStartupPipeline() {
	if (startupRunning) return;
	startupRunning = true;
	startupNotice = null;
	startupError = null;
	const failures: string[] = [];
	try {
		if (appInfo?.cloud_configured) {
			try {
				await pullRemoteSkuWatchlist();
			} catch (error) {
				failures.push(`watchlist: ${messageOf(error)}`);
			}
		}
		const tasks: Array<"pihps" | "trends" | "yahoo" | "financials" | "bps"> = [
			"pihps",
			"trends",
			"yahoo",
			"financials",
		];
		if (appInfo?.bps_key_saved) tasks.push("bps");
		for (const task of tasks) {
			startupStage = tr("startup.ingesting", { task: task.toUpperCase() });
			try {
				await runDataIngest(task);
			} catch (error) {
				failures.push(`${task}: ${messageOf(error)}`);
			}
		}
		dashboard = await loadDashboard();
		if (appInfo?.model_present) {
			startupStage = tr("startup.forecast");
			try {
				await runForecastSidecar();
			} catch (error) {
				failures.push(`forecast: ${messageOf(error)}`);
			}
			dashboard = await loadDashboard();
		}
		if (appInfo?.cloud_configured) {
			startupStage = tr("startup.push");
			try {
				await pushSnapshotToCloud();
			} catch (error) {
				failures.push(`push: ${messageOf(error)}`);
			}
		}
		if (failures.length > 0) {
			startupNotice = tr("startup.partial", { count: failures.length });
			startupError = tr("startup.error", {
				message: failures.slice(0, 3).join(" | "),
			});
		} else if (!appInfo?.model_present) {
			startupNotice = tr(
				appInfo?.cloud_configured
					? "startup.doneNoModelCloud"
					: "startup.doneNoModel",
			);
		} else if (!appInfo?.cloud_configured) {
			startupNotice = tr("startup.doneLocal");
		} else {
			startupNotice = tr("startup.done");
		}
	} catch (error) {
		startupError = messageOf(error);
	} finally {
		startupRunning = false;
		startupStage = null;
		void refreshCloud();
	}
}

async function refreshCloud() {
	const requestId = ++cloudRequestId;
	const status = await fetchCloudStatus();
	if (requestId !== cloudRequestId) return;
	cloud = status;
}

async function bootstrap() {
	loading = true;
	preparing = false;
	loadError = null;
	try {
		if (isTauriRuntime) {
			try {
				appInfo = await loadAppInfo();
			} catch {
				appInfo = null;
			}
			if (appInfo && (!appInfo.db_present || appInfo.needs_migration)) {
				preparing = true;
				await bootstrapLocalData();
				preparing = false;
				appInfo = await loadAppInfo();
			}
		}
		dashboard = await loadDashboard();
		if (!dashboard.series.some((item) => item.id === selectedId)) {
			const first = dashboard.series[0];
			if (first) {
				activeLens = first.lens;
				selectedId = first.id;
			}
		}
	} catch (error) {
		loadError = messageOf(error);
	} finally {
		preparing = false;
		loading = false;
	}
	void refreshCloud();
	if (isTauriRuntime && !startupStarted) {
		startupStarted = true;
		void runStartupPipeline();
	}
}

onMount(() => {
	applyLocale(locale);
	setBackendErrorLocale(locale);
	ensurePriceChart();
	void bootstrap();
	const timer = window.setInterval(() => {
		void refreshCloud();
	}, 30_000);
	return () => window.clearInterval(timer);
});

function formatCount(value: number): string {
	return value.toLocaleString(locale === "en" ? "en-US" : "id-ID");
}

async function refreshAppInfo() {
	appInfo = await loadAppInfo();
}

async function refreshDashboard() {
	dashboard = await loadDashboard();
}

async function handleRunForecast() {
	if (busy) return;
	busy = "forecast";
	notice = null;
	actionError = null;
	try {
		const result = await runForecastSidecar();
		dashboard = await loadDashboard();
		const skippedCount = result.skipped?.length ?? 0;
		const skippedNote =
			skippedCount > 0
				? tr("forecast.doneSkipped", { count: skippedCount })
				: "";
		notice = tr("forecast.done", {
			series: result.series,
			points: result.points,
			skipped: skippedNote,
		});
	} catch (error) {
		actionError = messageOf(error);
	} finally {
		busy = null;
		void refreshCloud();
	}
}

async function handleDownloadModel() {
	if (busy) return;
	busy = "model";
	notice = null;
	actionError = null;
	modelProgress = null;
	const pollProgress = async () => {
		try {
			const status = await fetchModelDownloadStatus();
			if (status) {
				modelProgress = { bytes: status.bytes, total: status.total };
			}
		} catch {
			modelProgress = null;
		}
	};
	void pollProgress();
	const timer = window.setInterval(() => void pollProgress(), 800);
	try {
		await downloadModel();
		appInfo = await loadAppInfo();
		notice = tr("model.done");
	} catch (error) {
		actionError = messageOf(error);
	} finally {
		window.clearInterval(timer);
		modelProgress = null;
		busy = null;
	}
}

async function handlePush() {
	if (busy) return;
	busy = "push";
	notice = null;
	actionError = null;
	try {
		const result = await pushSnapshotToCloud();
		notice = tr("push.done", {
			series: result.series,
			observations: formatCount(result.observations),
			forecasts: formatCount(result.forecasts),
		});
	} catch (error) {
		actionError = messageOf(error);
	} finally {
		busy = null;
		void refreshCloud();
	}
}

async function handleSetupCloud(
	apiToken: string,
	accountId: string,
	subdomain: string,
) {
	if (busy) return;
	busy = "cloud";
	notice = null;
	actionError = null;
	try {
		const result = await provisionCloudWorker(apiToken, accountId, subdomain);
		cloudSetupResult = result;
		appInfo = await loadAppInfo();
		const pushDelays = [2000, 4000, 8000, 16000, 30000];
		let pushed = false;
		for (let attempt = 0; attempt <= pushDelays.length; attempt += 1) {
			try {
				await pushSnapshotToCloud();
				pushed = true;
				break;
			} catch {
				const delay = pushDelays[attempt];
				if (delay !== undefined) {
					await new Promise((resolve) => window.setTimeout(resolve, delay));
				}
			}
		}
		notice = tr(pushed ? "cloud.setupDone" : "cloud.setupDonePushPending", {
			url: result.sync_url,
		});
	} catch (error) {
		actionError = messageOf(error);
	} finally {
		busy = null;
		void refreshCloud();
	}
}

async function handleRedeployCloud() {
	if (busy) return;
	busy = "cloud";
	notice = null;
	actionError = null;
	try {
		const result = await redeployCloudWorker();
		cloudSetupResult = result;
		appInfo = await loadAppInfo();
		notice = tr("settings.deployDone");
	} catch (error) {
		actionError = messageOf(error);
	} finally {
		busy = null;
		void refreshCloud();
	}
}

async function handleDisconnectCloud() {
	if (busy) return;
	busy = "cloud";
	notice = null;
	actionError = null;
	try {
		await disconnectCloudWorker();
		cloudSetupResult = null;
		appInfo = await loadAppInfo();
		notice = tr("settings.disconnected");
	} catch (error) {
		actionError = messageOf(error);
	} finally {
		busy = null;
		void refreshCloud();
	}
}
</script>

<div class="app">
	<header class="topbar">
		<div class="brand">
			<svg class="brand-mark" viewBox="0 0 512 512" aria-hidden="true">
				<rect width="512" height="512" fill="#000000" />
				<rect
					x="24"
					y="24"
					width="464"
					height="464"
					fill="none"
					stroke="#262626"
					stroke-width="8"
				/>
				<path d="M142 112H394L368 168H192V222H342L356 276H192V400H142V112Z" fill="#ffb000" />
			</svg>
			<div class="brand-text">
				<span class="brand-name">Open FMCG</span>
				<span class="brand-sub">{tr("brand.sub")}</span>
			</div>
		</div>

		<nav class="view-nav" aria-label={tr("nav.views")}>
			<button
				type="button"
				class={["view-tab", { active: activeView === "terminal" }]}
				aria-current={activeView === "terminal" ? "page" : undefined}
				onclick={() => setView("terminal")}
			>
				{tr("nav.workspace")}
			</button>
			<button
				type="button"
				class={["view-tab", { active: activeView === "demand" }]}
				aria-current={activeView === "demand" ? "page" : undefined}
				onclick={() => setView("demand")}
			>
				{tr("nav.demand")}
			</button>
			<button
				type="button"
				class={["view-tab", { active: activeView === "analysis" }]}
				aria-current={activeView === "analysis" ? "page" : undefined}
				onclick={() => setView("analysis")}
			>
				{tr("nav.analysis")}
			</button>
			<button
				type="button"
				class={["view-tab", { active: activeView === "data" }]}
				aria-current={activeView === "data" ? "page" : undefined}
				onclick={() => setView("data")}
			>
				{tr("nav.data")}
			</button>
			<button
				type="button"
				class={["view-tab", { active: activeView === "guide" }]}
				aria-current={activeView === "guide" ? "page" : undefined}
				onclick={() => setView("guide")}
			>
				{tr("nav.guide")}
			</button>
			<button
				type="button"
				class={["view-tab", { active: activeView === "settings" }]}
				aria-current={activeView === "settings" ? "page" : undefined}
				onclick={() => setView("settings")}
			>
				{tr("nav.settings")}
			</button>
		</nav>

		<div class="top-status">
			<div class="as-of">
				<span class="as-of-label">{tr("common.dataAsOf")}</span>
				<span class="as-of-value">
					{latestObsDate ? formatDate(latestObsDate, "full", locale) : "-"}
				</span>
			</div>
			<button
				type="button"
				class="lang-toggle mono"
				aria-label={tr("language.toggle")}
				title={tr("language.toggle")}
				onclick={toggleLocale}
			>
				{locale === "id" ? "ID" : "EN"}
			</button>
			<div
				class={[
					"cloud-status",
					cloudState,
					{ unconfigured: cloudUnconfigured },
				]}
			>
				<span>{cloudLabel}</span>
			</div>
		</div>
	</header>

	{#if startupRunning || startupNotice || startupError}
		<div class={["startup-banner", { error: Boolean(startupError) }]} role="status" aria-live="polite">
			<span class="startup-label mono">
				{startupRunning ? startupStage : startupNotice}
			</span>
			{#if startupError}
				<span class="startup-error mono">{startupError}</span>
			{/if}
			{#if !startupRunning}
				<button
					type="button"
					class="micro-btn"
					onclick={() => {
						startupNotice = null;
						startupError = null;
					}}
				>
					{tr("common.close")}
				</button>
			{/if}
		</div>
	{/if}

	<main
		class={[
			"workspace",
			{
				analysis: activeView === "analysis",
				demand: activeView === "demand",
				data: activeView === "data",
				guide: activeView === "guide",
				settings: activeView === "settings",
			},
		]}
	>
		{#if activeView === "settings"}
			{#if SettingsPageComp}
				<SettingsPageComp
					{locale}
					{appInfo}
					{cloud}
					{cloudState}
					{busy}
					{notice}
					error={actionError}
					isTauri={isTauriRuntime}
					{modelProgress}
					{cloudSetupResult}
					onSetupCloud={handleSetupCloud}
					onRedeploy={handleRedeployCloud}
					onDisconnect={handleDisconnectCloud}
					onPush={handlePush}
					onDownloadModel={handleDownloadModel}
					onOpenGuide={() => setView("guide")}
					onRefreshAppInfo={refreshAppInfo}
				/>
			{:else if settingsError}
				<div class="center-state error-state">
					<p class="state-title">{tr("error.viewTitle")}</p>
					<p class="state-detail">{settingsError}</p>
					<button
						type="button"
						class="btn primary"
						onclick={() => {
							settingsError = null;
							settingsPromise = null;
							ensureSettings();
						}}
					>
						{tr("common.retry")}
					</button>
				</div>
			{:else}
				<Skeleton variant="settings" {locale} />
			{/if}
		{:else if loading}
			<Skeleton variant="price" {locale} />
		{:else if loadError}
			<div class="center-state error-state">
				<p class="state-title">{tr("error.loadTitle")}</p>
				<p class="state-detail">{loadError}</p>
				<p class="state-hint">
					{isTauriRuntime ? tr("error.loadHint") : tr("error.webHint")}
				</p>
				<button type="button" class="btn primary" onclick={() => void bootstrap()}>
					{tr("common.retry")}
				</button>
			</div>
		{:else if activeView === "data"}
			{#if DataPageComp}
				<DataPageComp
					{locale}
					isTauri={isTauriRuntime}
					bpsKeySaved={appInfo?.bps_key_saved ?? false}
					onOpenSettings={() => setView("settings")}
					onRefreshData={refreshDashboard}
				/>
			{:else if dataError}
				<div class="center-state error-state">
					<p class="state-title">{tr("error.viewTitle")}</p>
					<p class="state-detail">{dataError}</p>
					<button
						type="button"
						class="btn primary"
						onclick={() => {
							dataError = null;
							dataPromise = null;
							ensureData();
						}}
					>
						{tr("common.retry")}
					</button>
				</div>
			{:else}
				<Skeleton variant="data" {locale} />
			{/if}
		{:else if activeView === "guide"}
			{#if GuidePageComp}
				<GuidePageComp
					{locale}
					onOpenSettings={() => setView("settings")}
					onOpenDashboard={() => setView("terminal")}
				/>
			{:else if guideError}
				<div class="center-state error-state">
					<p class="state-title">{tr("error.viewTitle")}</p>
					<p class="state-detail">{guideError}</p>
					<button
						type="button"
						class="btn primary"
						onclick={() => {
							guideError = null;
							guidePromise = null;
							ensureGuide();
						}}
					>
						{tr("common.retry")}
					</button>
				</div>
			{:else}
				<Skeleton variant="guide" {locale} />
			{/if}
		{:else if activeView === "demand" && dashboard}
			<div class="analysis-stage">
				{#if DemandBoardComp}
					<DemandBoardComp
						{dashboard}
						{bundles}
						{locale}
						onSelectSeries={openSeriesFromAnalysis}
					/>
				{:else if demandError}
					<div class="center-state error-state">
						<p class="state-title">{tr("error.viewTitle")}</p>
						<p class="state-detail">{demandError}</p>
						<button
							type="button"
							class="btn primary"
							onclick={() => {
								demandError = null;
								demandPromise = null;
								ensureDemand();
							}}
						>
							{tr("common.retry")}
						</button>
					</div>
				{:else}
					<Skeleton variant="demand" {locale} />
				{/if}
			</div>
		{:else if activeView === "analysis" && dashboard}
			<div class="analysis-stage">
				{#if AnalysisBoardComp}
					<AnalysisBoardComp
						{dashboard}
						{bundles}
						{locale}
						delimiter={csvDelimiter}
						onDelimiterChange={setCsvDelimiter}
						onSelectSeries={openSeriesFromAnalysis}
						onSelectLens={selectLens}
					/>
				{:else if analysisError}
					<div class="center-state error-state">
						<p class="state-title">{tr("error.viewTitle")}</p>
						<p class="state-detail">{analysisError}</p>
						<button
							type="button"
							class="btn primary"
							onclick={() => {
								analysisError = null;
								analysisPromise = null;
								ensureAnalysis();
							}}
						>
							{tr("common.retry")}
						</button>
					</div>
				{:else}
					<Skeleton variant="analysis" {locale} />
				{/if}
			</div>
		{:else if dashboard}
			<aside class="rail" aria-label={tr("nav.seriesList")}>
				<nav class="lens-nav" aria-label={tr("nav.lens")}>
					<button
						type="button"
						class={["lens-tab", "heatmap-tab", { active: heatmapOpen }]}
						aria-pressed={heatmapOpen}
						onclick={() => (heatmapOpen = true)}
					>
						<span class="lens-code mono">HM</span>
						<span class="lens-name">{tr("heatmap.title")}</span>
						<span class="lens-count mono">
							{tr("common.series", { count: dashboard.series.length })}
						</span>
					</button>
					{#each lensTabs as tab (tab.code)}
						<button
							type="button"
							class={["lens-tab", { active: !heatmapOpen && activeLens === tab.code }]}
							aria-pressed={!heatmapOpen && activeLens === tab.code}
							onclick={() => selectLens(tab.code)}
						>
							<span class="lens-code mono">{tab.code}</span>
							<span class="lens-name">{tr(`lens.${tab.code}.short`)}</span>
							<span class="lens-count mono">
								{tr("common.series", { count: lensCounts[tab.code] })}
							</span>
						</button>
					{/each}
				</nav>
				<SeriesList
					series={lensSeries}
					{bundles}
					{selectedId}
					accent={lensMeta.accent}
					{locale}
					onSelect={selectSeries}
				/>
			</aside>

			<section class="stage">
				{#if heatmapOpen}
					<HeatmapBoard
						{dashboard}
						{bundles}
						{locale}
						onSelectSeries={openSeriesFromAnalysis}
					/>
				{:else if lensSeries.length === 0}
					<div class="center-state">
						<p>{tr("chart.noSeries")}</p>
					</div>
				{:else if selectedBundle}
					<article class="chart-sheet">
						<header class="chart-head">
							<div class="chart-title-block">
								<p class="series-context mono">
									<span class="lens-code">{activeLens}</span>
									<span class="sep">|</span>
									<span>{tr(`lens.${activeLens}.short`)}</span>
									<span class="sep">|</span>
									<span>{categoryLabel(selectedBundle.meta.category, locale)}</span>
									<span class="sep">|</span>
									<span>{frequencyLabel(selectedBundle.meta.frequency, locale)}</span>
								</p>
								<h1 tabindex="-1">{seriesTitle(selectedBundle.meta.title, locale)}</h1>
								<p class="source">
									{sourceLabel(selectedBundle.meta.source, locale)} | {selectedBundle.meta.unit}
								</p>
							</div>
							<div class="quote">
								<div class="quote-value">
									{#if selectedSummary?.last}
										{formatValueWithUnit(
											selectedSummary.last.value,
											selectedBundle.meta.unit,
											locale,
										)}
									{:else}
										-
									{/if}
								</div>
								<div class="quote-meta">
									{#if selectedSummary?.last}
										<span class={["delta", deltaDirection(selectedSummary.changePct)]}>
											{selectedSummary.changePct === null
												? "-"
												: formatPctChange(selectedSummary.changePct, locale)}
										</span>
										<span>{selectedSummary.changeLabel}</span>
										<span class="sep">|</span>
										<span>{tr("common.perDate", { date: formatDate(selectedSummary.last.ts, "full", locale) })}</span>
									{:else}
										<span>-</span>
									{/if}
								</div>
								<div class="quote-export">
									<button
										type="button"
										class="mini-btn"
										disabled={seriesExportBusy !== null || selectedBundle.observations.length === 0}
										onclick={() => void handleSeriesExport("observations")}
									>
										{seriesExportBusy === "observations"
											? tr("export.working")
											: tr("export.seriesObservations")}
									</button>
									<button
										type="button"
										class="mini-btn"
										disabled={seriesExportBusy !== null || selectedBundle.forecast.length === 0}
										title={selectedBundle.forecast.length === 0
											? tr("forecast.empty")
											: undefined}
										onclick={() => void handleSeriesExport("forecast")}
									>
										{seriesExportBusy === "forecast"
											? tr("export.working")
											: tr("export.seriesForecast")}
									</button>
									<Select
										value={csvDelimiter}
										options={delimiterOptions}
										ariaLabel={tr("export.delimiter")}
										compact
										width="52px"
										onChange={(value) =>
											setCsvDelimiter(value as CsvDelimiter)}
									/>
								</div>
								{#if seriesExportNote}
									<p class="export-note" role="status">{seriesExportNote}</p>
								{/if}
								{#if seriesExportError}
									<p class="export-note error" role="alert">{seriesExportError}</p>
								{/if}
							</div>
						</header>

						{#if PriceChartComp}
							<PriceChartComp
								bundle={selectedBundle}
								events={dashboard.events}
								accent={lensMeta.accent}
								{locale}
							/>
						{:else if priceChartError}
							<div class="center-state error-state chart-error">
								<p class="state-title">{tr("error.viewTitle")}</p>
								<p class="state-detail">{priceChartError}</p>
								<button
									type="button"
									class="btn primary"
									onclick={() => {
										priceChartError = null;
										priceChartPromise = null;
										ensurePriceChart();
									}}
								>
									{tr("common.retry")}
								</button>
							</div>
						{:else}
							<Skeleton variant="chart" {locale} />
						{/if}
						{#if selectedSummary?.last}
							<p class="sr-only">
								{tr("chart.srSummary", {
									title: seriesTitle(selectedBundle.meta.title, locale),
									frequency: frequencyLabel(selectedBundle.meta.frequency, locale),
									date: formatDate(selectedSummary.last.ts, "full", locale),
									value: formatValue(
										selectedSummary.last.value,
										selectedBundle.meta.unit,
										locale,
									),
									label: selectedSummary.changeLabel,
									change:
										selectedSummary.changePct === null
											? tr("chart.unavailable")
											: formatPctChange(selectedSummary.changePct, locale),
									count: selectedBundle.forecast.length,
								})}
							</p>
						{/if}
					</article>

					<div class="lower">
						<div class="lower-panel">
							<ForecastCard
								bundle={selectedBundle}
								events={dashboard.events}
								{locale}
							/>
						</div>
						<div class="lower-panel">
							<SyncCard
								{dashboard}
								{appInfo}
								{cloud}
								{cloudState}
								{cloudUnconfigured}
								isTauri={isTauriRuntime}
								{busy}
								{locale}
								{notice}
								error={actionError}
								onRunForecast={handleRunForecast}
								onDownloadModel={handleDownloadModel}
								onOpenSettings={() => setView("settings")}
								onPush={handlePush}
							/>
						</div>
					</div>
				{:else}
					<div class="center-state">
						<p>{tr("chart.selectSeries")}</p>
					</div>
				{/if}
			</section>
		{:else}
			<div class="center-state">
				<p>{tr("chart.noSeries")}</p>
			</div>
		{/if}
	</main>
</div>

<style>
	.app {
		height: 100dvh;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: var(--ink);
	}

	.topbar {
		flex: none;
		min-height: 54px;
		display: flex;
		align-items: stretch;
		padding: 0 20px;
		border-bottom: 1px solid var(--line);
		background: var(--ink);
		position: relative;
		z-index: 2;
	}

	.brand {
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
		padding-right: 20px;
		min-width: 0;
	}

	.brand-mark {
		width: 26px;
		height: 26px;
		flex: none;
		display: block;
	}

	.brand-text {
		display: flex;
		flex-direction: column;
		line-height: 1.05;
		min-width: 0;
	}

	.brand-name {
		font-family: var(--display);
		font-size: 18px;
		font-weight: 700;
		letter-spacing: -0.025em;
		color: var(--text);
		white-space: nowrap;
	}

	.brand-sub {
		margin-top: 3px;
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
		white-space: nowrap;
	}

	.view-nav {
		flex: none;
		display: flex;
		align-items: stretch;
		height: 54px;
	}

	.view-tab {
		position: relative;
		display: inline-flex;
		align-items: center;
		padding: 0 14px;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--muted);
		font-family: var(--sans);
		font-size: 13px;
		font-weight: 500;
		transition: color 120ms ease;
	}

	.view-tab:hover {
		color: var(--text);
	}

	.view-tab.active {
		color: var(--text);
		font-weight: 600;
	}

	.view-tab.active::after {
		content: "";
		position: absolute;
		left: 14px;
		right: 14px;
		bottom: 0;
		height: 2px;
		background: var(--amber);
	}

	.top-status {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 14px;
		min-width: 0;
	}

	.as-of {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		line-height: 1.2;
		font-family: var(--mono);
	}

	.as-of-label {
		font-size: 11px;
		color: var(--muted);
	}

	.as-of-value {
		font-size: 11px;
		color: var(--text);
		white-space: nowrap;
	}

	.lang-toggle {
		min-width: 34px;
		height: 30px;
		padding: 0 8px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--text);
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1;
		transition:
			background-color 120ms ease,
			border-color 120ms ease;
	}

	.lang-toggle:hover {
		border-color: #555555;
		background: var(--hover);
	}

	.cloud-status {
		display: inline-flex;
		align-items: center;
		min-height: 30px;
		padding: 0 9px;
		border: 1px solid var(--line);
		border-radius: var(--radius-control);
		background: transparent;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1;
		color: var(--muted);
		white-space: nowrap;
	}

	.cloud-status.online {
		border-color: rgba(255, 176, 0, 0.55);
		color: var(--amber);
	}

	.cloud-status.offline,
	.cloud-status.stale,
	.cloud-status.idle {
		border-color: rgba(255, 107, 0, 0.55);
		color: var(--orange);
	}

	.cloud-status.unconfigured {
		border-color: var(--line);
		color: var(--muted);
	}

	.startup-banner {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 14px;
		padding: 6px 20px;
		border-bottom: 1px solid var(--line);
		border-left: 2px solid var(--amber);
		background: var(--surface);
		font-size: 11px;
		color: var(--text-2);
	}

	.startup-banner.error {
		border-left-color: var(--orange);
	}

	.startup-error {
		flex: 1 1 280px;
		min-width: 0;
		color: var(--orange);
		overflow-wrap: anywhere;
	}

	.workspace {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: 288px minmax(0, 1fr);
		background: var(--ink);
	}

	.workspace.analysis,
	.workspace.demand,
	.workspace.data,
	.workspace.guide,
	.workspace.settings {
		display: block;
		overflow-y: auto;
	}

	.rail {
		min-height: 0;
		display: flex;
		flex-direction: column;
		border-right: 1px solid var(--line);
		background: var(--surface);
		overflow-y: auto;
	}

	.lens-nav {
		flex: none;
		display: flex;
		flex-direction: column;
		border-bottom: 1px solid var(--line);
	}

	.lens-tab {
		display: grid;
		grid-template-columns: 16px minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		min-height: 40px;
		padding: 0 14px 0 12px;
		border: 0;
		border-left: 2px solid transparent;
		border-top: 1px solid transparent;
		border-radius: 0;
		background: transparent;
		color: var(--muted);
		text-align: left;
		font-family: var(--sans);
		font-size: 12.5px;
		font-weight: 500;
		transition:
			background-color 120ms ease,
			border-color 120ms ease,
			color 120ms ease;
	}

	.lens-tab + .lens-tab {
		border-top-color: var(--line-soft);
	}

	.heatmap-tab {
		border-bottom: 1px solid var(--line);
	}

	.lens-tab:hover {
		background: var(--hover);
		color: var(--text);
	}

	.lens-tab:focus-visible {
		outline-offset: -2px;
	}

	.lens-tab.active {
		border-left-color: var(--amber);
		background: var(--amber-tint);
		color: var(--amber);
	}

	.lens-code {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}

	.lens-tab.active .lens-code {
		color: var(--amber);
	}

	.lens-name {
		overflow-wrap: anywhere;
	}

	.lens-count {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
		white-space: nowrap;
	}

	.stage {
		min-width: 0;
		min-height: 0;
		overflow-y: auto;
		background: var(--ink);
	}

	.chart-head {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: start;
		gap: 16px 32px;
		padding: 20px 24px 16px;
	}

	.chart-title-block {
		min-width: 0;
	}

	.series-context {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-bottom: 10px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.series-context .lens-code {
		color: var(--amber);
		font-weight: 500;
	}

	.sep {
		color: var(--line-strong);
	}

	.chart-title-block h1 {
		font-family: var(--display);
		font-size: clamp(22px, 2.1vw, 28px);
		font-weight: 600;
		line-height: 1.12;
		letter-spacing: -0.018em;
		color: var(--text);
		overflow-wrap: anywhere;
	}

	.chart-title-block h1:focus {
		outline: 2px solid var(--amber);
		outline-offset: 4px;
	}

	.source {
		margin-top: 8px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
		overflow-wrap: anywhere;
	}

	.quote {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		text-align: right;
		min-width: 0;
	}

	.quote-value {
		font-family: var(--mono);
		font-variant-numeric: tabular-nums;
		font-size: clamp(28px, 2.4vw, 34px);
		font-weight: 500;
		line-height: 1.05;
		letter-spacing: -0.01em;
		color: var(--text);
		white-space: nowrap;
	}

	.quote-meta {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 6px;
		margin-top: 8px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.quote-meta .delta {
		font-size: 11px;
	}

	.quote-export {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 6px;
		margin-top: 12px;
	}

	.delimiter-mini {
		width: auto;
		height: 30px;
		padding: 0 22px 0 8px;
		border-color: var(--line);
		font-family: var(--mono);
		font-size: 11px;
		background-position: calc(100% - 8px) 50%;
	}

	.export-note {
		margin-top: 6px;
		max-width: 320px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
		overflow-wrap: anywhere;
	}

	.export-note.error {
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--orange);
	}

	.lower {
		display: grid;
		grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
	}

	.lower-panel {
		min-width: 0;
	}

	.lower-panel + .lower-panel {
		border-left: 1px solid var(--line);
	}

	.analysis-stage {
		min-height: 100%;
	}

	.center-state {
		min-height: 360px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 12px;
		padding: 32px;
		text-align: center;
		color: var(--muted);
		font-size: 13px;
	}

	.center-state.error-state {
		max-width: 480px;
		min-height: 320px;
		margin: 0 auto;
	}

	.center-state.chart-error {
		min-height: 260px;
		padding: 24px;
	}

	.state-title {
		font-family: var(--display);
		font-size: 20px;
		font-weight: 600;
		color: var(--text);
	}

	.state-detail {
		font-family: var(--mono);
		font-size: 11.5px;
		color: var(--orange);
		overflow-wrap: anywhere;
	}

	.state-hint {
		font-size: 12.5px;
		color: var(--muted);
	}

	@media (max-width: 1200px) {
		.lower {
			grid-template-columns: minmax(0, 1fr);
		}

		.lower-panel + .lower-panel {
			border-left: 0;
			border-top: 1px solid var(--line);
		}
	}

	@media (max-width: 900px) {
		.chart-head {
			padding: 16px;
		}
	}

	@media (max-width: 860px) {
		.topbar {
			flex-wrap: wrap;
			padding: 0 16px;
			min-height: 0;
		}

		.brand {
			order: 1;
			padding: 9px 0;
			padding-right: 12px;
		}

		.top-status {
			order: 2;
			gap: 10px;
			padding: 9px 0;
		}

		.view-nav {
			order: 3;
			flex-basis: 100%;
			height: 40px;
			border-top: 1px solid var(--line);
		}

		.view-tab {
			min-height: 40px;
			padding: 0;
			margin-right: 20px;
		}

		.view-tab.active::after {
			left: 0;
			right: 0;
		}

		.workspace {
			display: block;
			overflow-y: auto;
		}

		.rail {
			border-right: 0;
			border-bottom: 1px solid var(--line);
			overflow: visible;
		}

		.lens-nav {
			flex-direction: row;
			border-bottom: 1px solid var(--line);
		}

		.lens-tab {
			flex: 1 1 0;
			grid-template-columns: 16px minmax(0, 1fr);
			grid-template-rows: auto auto;
			gap: 2px 8px;
			padding: 8px 10px;
			border-left: 0;
			border-top: 0;
			border-bottom: 2px solid transparent;
		}

		.lens-tab + .lens-tab {
			border-left: 1px solid var(--line-soft);
			border-top: 0;
		}

		.lens-tab.active {
			border-bottom-color: var(--amber);
		}

		.lens-code {
			grid-row: 1 / span 2;
		}

		.lens-name {
			font-size: 12px;
		}

		.lens-count {
			font-size: 11px;
		}

		.stage {
			overflow: visible;
		}
	}

	@media (max-width: 1000px) {
		.chart-head {
			grid-template-columns: minmax(0, 1fr);
		}

		.quote {
			align-items: flex-start;
			text-align: left;
		}

		.quote-meta,
		.quote-export {
			justify-content: flex-start;
		}
	}

	@media (max-width: 760px) {
		.brand-sub {
			display: none;
		}

		.top-status {
			gap: 8px;
		}

		.as-of {
			flex-direction: row;
			align-items: baseline;
			gap: 6px;
		}
	}
	@media (max-width: 520px) {
		.brand {
			padding-right: 8px;
		}

		.top-status {
			gap: 6px;
		}

		.as-of {
			display: none;
		}

		.view-tab {
			margin-right: 12px;
			font-size: 12px;
		}
	}
</style>
