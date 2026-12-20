<script lang="ts">
import {
	addSkuWatchlistItem,
	checkAppUpdate,
	cleanStorage,
	clearBpsApiKey,
	getSkuWatchlist,
	getStorageUsage,
	ingestSkuWatchlist,
	openExternalUrl,
	removeSkuWatchlistItem,
	resetSkuWatchlist,
	saveBpsApiKey,
} from "../lib/backend";
import { formatTimestampWib } from "../lib/format";
import { categoryLabel, type Locale, t } from "../lib/i18n";
import {
	resolveOwnerPassword,
	serviceStateClass,
	serviceStateKey as serviceStateKeyFor,
} from "../lib/settings";
import type {
	AppInfo,
	AppUpdateInfo,
	CloudSetupResult,
	CloudStatus,
	SkuWatchlistItem,
	StorageUsage,
} from "../lib/types";
import Select from "./Select.svelte";

let {
	locale = "id",
	appInfo,
	cloud,
	cloudState,
	busy,
	notice,
	error,
	isTauri = true,
	modelProgress = null,
	cloudSetupResult = null,
	onSetupCloud,
	onRedeploy,
	onDisconnect,
	onPush,
	onDownloadModel,
	onOpenGuide = () => {},
	onRefreshAppInfo = () => {},
	onRefreshData = () => {},
}: {
	locale?: Locale;
	appInfo: AppInfo | null;
	cloud: CloudStatus | null;
	cloudState: "online" | "offline" | "idle" | "stale";
	busy: "forecast" | "push" | "model" | "cloud" | null;
	notice: string | null;
	error: string | null;
	isTauri?: boolean;
	modelProgress?: { bytes: number; total: number } | null;
	cloudSetupResult?: CloudSetupResult | null;
	onSetupCloud: (
		apiToken: string,
		accountId: string,
		subdomain: string,
	) => void;
	onRedeploy: () => void;
	onDisconnect: () => void;
	onPush: () => void;
	onDownloadModel: () => void;
	onOpenGuide?: () => void;
	onRefreshAppInfo?: () => void | Promise<void>;
	onRefreshData?: () => void | Promise<void>;
} = $props();

let apiToken = $state("");
let accountId = $state("");
let subdomain = $state("");
let showSetup = $state(false);
let confirmDisconnect = $state(false);
let copiedField = $state<string | null>(null);
let copyError = $state<string | null>(null);
let externalError = $state<string | null>(null);
let bpsKey = $state("");
let bpsBusy = $state(false);
let bpsSavedOverride = $state<boolean | null>(null);
let bpsSaved = $derived(bpsSavedOverride ?? Boolean(appInfo?.bps_key_saved));
let bpsNotice = $state<string | null>(null);
let bpsError = $state<string | null>(null);

$effect(() => {
	if (cloudSetupResult) {
		apiToken = "";
		showSetup = false;
	}
});

let configured = $derived(Boolean(appInfo?.cloud_configured));
let ownerPassword = $derived(resolveOwnerPassword(cloudSetupResult, appInfo));
let serviceStateKey = $derived(serviceStateKeyFor(configured, cloudState));
let syncTime = $derived(
	cloud?.synced_at ? formatTimestampWib(cloud.synced_at, locale) : "-",
);
let modelPct = $derived(
	modelProgress && modelProgress.total > 0
		? Math.min(
				100,
				Math.round((modelProgress.bytes / modelProgress.total) * 100),
			)
		: null,
);
let modelMb = $derived(
	modelProgress ? Math.round(modelProgress.bytes / 1_048_576) : null,
);

let updateInfo = $state<AppUpdateInfo | null>(null);
let updateBusy = $state(false);
let updateError = $state<string | null>(null);
let storageUsage = $state<StorageUsage | null>(null);
let storageBusy = $state(false);
let storageError = $state<string | null>(null);
let storageNotice = $state<string | null>(null);
let storageConfirm = $state<"cache" | "model" | null>(null);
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
let loadedData = $state(false);

const SKU_UNITS = [
	"IDR/pcs",
	"IDR/botol",
	"IDR/pack",
	"IDR/karton",
	"IDR/kg",
	"IDR/liter",
];
const skuUnitOptions = SKU_UNITS.map((unit) => ({ value: unit, label: unit }));
let skuCategoryOptions = $derived(
	["makanan & minuman", "kecantikan", "kesehatan", "ibu & bayi"].map(
		(category) => ({
			value: category,
			label: categoryLabel(category, locale),
		}),
	),
);

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
	if (bytes < 1_073_741_824) return `${(bytes / 1_048_576).toFixed(1)} MB`;
	return `${(bytes / 1_073_741_824).toFixed(2)} GB`;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

$effect(() => {
	if (!isTauri || loadedData) return;
	loadedData = true;
	void refreshStorage();
	void refreshWatchlist();
});

async function handleCheckUpdate() {
	if (!isTauri || updateBusy) return;
	updateBusy = true;
	updateError = null;
	try {
		updateInfo = await checkAppUpdate();
	} catch (error) {
		updateError = errorText(error);
	} finally {
		updateBusy = false;
	}
}

async function openUrl(url: string) {
	try {
		await openExternalUrl(url);
	} catch (error) {
		updateError = errorText(error);
	}
}

function openUpdateLink(kind: "download" | "release") {
	const info = updateInfo;
	if (!info) return;
	const url =
		kind === "download"
			? info.download_url || info.release_url
			: info.release_url;
	if (url) void openUrl(url);
}

async function refreshStorage() {
	if (!isTauri) return;
	storageError = null;
	try {
		storageUsage = await getStorageUsage();
	} catch (error) {
		storageError = errorText(error);
	}
}

async function handleCleanStorage(targets: string[]) {
	if (!isTauri || storageBusy) return;
	storageBusy = true;
	storageError = null;
	storageNotice = null;
	storageConfirm = null;
	try {
		const result = await cleanStorage(targets);
		storageNotice = t(locale, "storage.cleaned", {
			files: result.removed_files,
			bytes: formatBytes(result.freed_bytes),
		});
		await refreshStorage();
		if (targets.includes("model")) await onRefreshAppInfo();
	} catch (error) {
		storageError = errorText(error);
	} finally {
		storageBusy = false;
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
		if (
			summary.errors &&
			Array.isArray(summary.errors) &&
			summary.errors.length
		) {
			const first = summary.errors[0] as { error?: string };
			skuError = first.error ? String(first.error) : null;
		}
		await onRefreshData();
	} catch (error) {
		skuError = errorText(error);
	} finally {
		skuBusy = false;
	}
}

async function saveBps(event: SubmitEvent) {
	event.preventDefault();
	if (!isTauri || bpsBusy) return;
	const trimmed = bpsKey.trim();
	if (!trimmed) return;
	bpsBusy = true;
	bpsNotice = null;
	bpsError = null;
	try {
		await saveBpsApiKey(trimmed);
		bpsSavedOverride = true;
		bpsKey = "";
		bpsNotice = t(locale, "settings.bpsSavedNote");
	} catch (error) {
		bpsError = t(locale, "settings.bpsSaveFailed", {
			message: error instanceof Error ? error.message : String(error),
		});
	} finally {
		bpsBusy = false;
	}
}

async function clearBps() {
	if (!isTauri || bpsBusy) return;
	bpsBusy = true;
	bpsNotice = null;
	bpsError = null;
	try {
		await clearBpsApiKey();
		bpsSavedOverride = false;
		bpsKey = "";
		bpsNotice = t(locale, "settings.bpsClearedNote");
	} catch (error) {
		bpsError = t(locale, "settings.bpsClearFailed", {
			message: error instanceof Error ? error.message : String(error),
		});
	} finally {
		bpsBusy = false;
	}
}

async function openTokenPage() {
	externalError = null;
	try {
		const opened = await openExternalUrl(
			"https://dash.cloudflare.com/profile/api-tokens",
		);
		if (!opened) externalError = t(locale, "cloud.tokenPageFailed");
	} catch {
		externalError = t(locale, "cloud.tokenPageFailed");
	}
}

async function copyValue(field: string, value: string | null | undefined) {
	if (!value || value === "-") return;
	copyError = null;
	try {
		await window.navigator.clipboard.writeText(value);
		copiedField = field;
		window.setTimeout(() => {
			if (copiedField === field) copiedField = null;
		}, 1400);
	} catch {
		copiedField = null;
		copyError = field;
		window.setTimeout(() => {
			if (copyError === field) copyError = null;
		}, 2000);
	}
}
</script>

<div class="settings-page">
	<header class="settings-head">
		<div>
			<h1>{t(locale, "settings.title")}</h1>
			<p>{t(locale, "settings.subtitle")}</p>
		</div>
		<div class="settings-head-actions">
			<div class="settings-meta mono">
				<span>Open FMCG Desktop</span>
				{#if appInfo?.version}
					<span>v{appInfo.version}</span>
				{:else}
					<span>{t(locale, "sync.modeWeb")}</span>
				{/if}
			</div>
			<button type="button" class="btn ghost" onclick={onOpenGuide}>
				{t(locale, "settings.guideButton")}
			</button>
		</div>
	</header>

	<div class="settings-grid">
		<section class="service-panel">
			<div class="section-head">
				<div>
					<h2>{t(locale, "settings.serverlessTitle")}</h2>
					<p>{t(locale, "settings.serverlessSubtitle")}</p>
				</div>
				<span class={["state-tag mono", serviceStateClass(configured, cloudState)]}>
					{t(locale, serviceStateKey)}
				</span>
			</div>

			{#if configured}
				<dl class="service-facts">
					<div>
						<dt>{t(locale, "settings.workerName")}</dt>
						<dd class="mono">{appInfo?.script_name ?? "-"}</dd>
					</div>
					<div>
						<dt>{t(locale, "settings.accountId")}</dt>
						<dd class="mono">{appInfo?.account_id ?? "-"}</dd>
					</div>
					<div>
						<dt>{t(locale, "settings.databaseId")}</dt>
						<dd class="mono">{appInfo?.database_id ?? "-"}</dd>
					</div>
					<div>
						<dt>{t(locale, "settings.subdomain")}</dt>
						<dd class="mono">{appInfo?.subdomain ?? "-"}</dd>
					</div>
					<div class="wide">
						<dt>{t(locale, "settings.mcpUrl")}</dt>
						<dd class="mono value-line">
							<span>{appInfo?.mcp_url ?? "-"}</span>
							<button
								type="button"
								class="micro-btn"
								disabled={!appInfo?.mcp_url}
								aria-label={`${copiedField === "mcp" ? t(locale, "common.copied") : copyError === "mcp" ? t(locale, "common.copyFailed") : t(locale, "common.copy")} ${t(locale, "settings.mcpUrl")}`}
								onclick={() => void copyValue("mcp", appInfo?.mcp_url)}
							>
								{copiedField === "mcp"
									? t(locale, "common.copied")
									: copyError === "mcp"
										? t(locale, "common.copyFailed")
										: t(locale, "common.copy")}
							</button>
						</dd>
					</div>
					<div class="wide">
						<dt>{t(locale, "settings.oauthUrl")}</dt>
						<dd class="mono value-line">
							<span>{appInfo?.oauth_url ?? "-"}</span>
							<button
								type="button"
								class="micro-btn"
								disabled={!appInfo?.oauth_url}
								aria-label={`${copiedField === "oauth" ? t(locale, "common.copied") : copyError === "oauth" ? t(locale, "common.copyFailed") : t(locale, "common.copy")} ${t(locale, "settings.oauthUrl")}`}
								onclick={() => void copyValue("oauth", appInfo?.oauth_url)}
							>
								{copiedField === "oauth"
									? t(locale, "common.copied")
									: copyError === "oauth"
										? t(locale, "common.copyFailed")
										: t(locale, "common.copy")}
							</button>
						</dd>
					</div>
					<div class="wide">
						<dt>{t(locale, "settings.ownerPassword")}</dt>
						<dd class="mono value-line">
							<span>{ownerPassword}</span>
							<button
								type="button"
								class="micro-btn"
								disabled={ownerPassword === "-"}
								aria-label={`${copiedField === "password" ? t(locale, "common.copied") : copyError === "password" ? t(locale, "common.copyFailed") : t(locale, "common.copy")} ${t(locale, "settings.ownerPassword")}`}
								onclick={() => void copyValue("password", ownerPassword)}
							>
								{copiedField === "password"
									? t(locale, "common.copied")
									: copyError === "password"
										? t(locale, "common.copyFailed")
										: t(locale, "common.copy")}
							</button>
						</dd>
					</div>
					<div>
						<dt>{t(locale, "settings.lastSync")}</dt>
						<dd class="mono">{syncTime}</dd>
					</div>
				</dl>

				<div class="service-actions">
					<button
						type="button"
						class="btn primary"
						disabled={busy !== null || !isTauri || !appInfo?.api_token_saved}
						onclick={onRedeploy}
					>
						{busy === "cloud" ? t(locale, "settings.redeploying") : t(locale, "settings.redeploy")}
					</button>
					<button
						type="button"
						class="btn ghost"
						disabled={busy !== null || !isTauri}
						onclick={onPush}
					>
						{busy === "push" ? t(locale, "sync.pushing") : t(locale, "sync.pushSnapshot")}
					</button>
					<button
						type="button"
						class="btn ghost"
						disabled={busy !== null || !isTauri}
						onclick={() => (showSetup = !showSetup)}
					>
						{t(locale, "cloud.setupAgain")}
					</button>
					<button
						type="button"
						class="btn ghost danger"
						disabled={busy !== null || !isTauri}
						onclick={() => (confirmDisconnect = true)}
					>
						{t(locale, "settings.disconnect")}
					</button>
				</div>
				<p class="hint">{t(locale, "settings.disconnectHint")}</p>

				{#if confirmDisconnect}
					<div class="confirm-bar">
						<p>{t(locale, "settings.disconnectConfirm")}</p>
						<div class="confirm-actions">
							<button
								type="button"
								class="btn ghost danger"
								disabled={busy !== null}
								onclick={() => {
									confirmDisconnect = false;
									onDisconnect();
								}}
							>
								{t(locale, "settings.disconnect")}
							</button>
							<button
								type="button"
								class="btn ghost"
								onclick={() => (confirmDisconnect = false)}
							>
								{t(locale, "common.cancel")}
							</button>
						</div>
					</div>
				{/if}
			{/if}

			{#if !configured || showSetup}
				<div class="setup-block">
					{#if configured}
						<h3>{t(locale, "cloud.setupTitle")}</h3>
					{/if}
					<p class="hint">{t(locale, "cloud.setupDescription")}</p>
					<p class="hint">{t(locale, "cloud.tokenPageHint")}</p>
					<div class="token-guide">
						<h4>{t(locale, "cloud.tokenGuideTitle")}</h4>
						<ol>
							<li>{t(locale, "cloud.tokenGuideStep1")}</li>
							<li>{t(locale, "cloud.tokenGuideStep2")}</li>
							<li>{t(locale, "cloud.tokenGuideStep3")}</li>
							<li>{t(locale, "cloud.tokenGuideStep4")}</li>
						</ol>
						<p class="warning">{t(locale, "cloud.tokenGuideWarning")}</p>
						<button type="button" class="btn ghost" onclick={onOpenGuide}>
							{t(locale, "settings.guideButton")}
						</button>
					</div>
					<button
						type="button"
						class="micro-btn"
						onclick={() => void openTokenPage()}
					>
						{t(locale, "cloud.tokenPageButton")}
					</button>
					{#if externalError}
						<p class="error" role="alert">{externalError}</p>
					{/if}
					{#if !isTauri}
						<p class="hint" role="status">{t(locale, "settings.previewHint")}</p>
					{/if}
					<form
						class="setup-form"
						onsubmit={(event) => {
							event.preventDefault();
							if (!isTauri) return;
							onSetupCloud(apiToken, accountId, subdomain);
						}}
					>
						<label class="full">
							<span>{t(locale, "cloud.tokenLabel")}</span>
							<input
								type="password"
								autocomplete="off"
								bind:value={apiToken}
								placeholder={t(locale, "cloud.tokenPlaceholder")}
								disabled={busy !== null || !isTauri}
							/>
						</label>
						<label>
							<span>{t(locale, "cloud.accountLabel")}</span>
							<input
								type="text"
								autocomplete="off"
								bind:value={accountId}
								placeholder={t(locale, "cloud.accountPlaceholder")}
								disabled={busy !== null || !isTauri}
							/>
						</label>
						<label>
							<span>{t(locale, "cloud.subdomainLabel")}</span>
							<input
								type="text"
								autocomplete="off"
								bind:value={subdomain}
								placeholder={t(locale, "cloud.subdomainPlaceholder")}
								disabled={busy !== null || !isTauri}
							/>
						</label>
						<button
							type="submit"
							class="btn primary"
							disabled={busy !== null || !isTauri || apiToken.trim().length === 0}
						>
							{busy === "cloud" ? t(locale, "cloud.setupBusy") : t(locale, "cloud.setupButton")}
						</button>
					</form>
				</div>
			{/if}

			{#if notice}
				<p class="notice" role="status">{notice}</p>
			{/if}
			{#if error}
				<p class="error" role="alert">{error}</p>
			{/if}

			<div class="bps-block">
				<div class="section-head compact">
					<div>
						<h3 class="panel-title">{t(locale, "settings.bpsTitle")}</h3>
						<p class="hint">{t(locale, "settings.bpsSubtitle")}</p>
					</div>
					<span class={["state-tag mono", bpsSaved ? "online" : "unconfigured"]}>
						{bpsSaved
							? t(locale, "settings.bpsSaved")
							: t(locale, "settings.bpsMissing")}
					</span>
				</div>
				<form class="bps-form" onsubmit={saveBps}>
					<label>
						<span>{t(locale, "settings.bpsLabel")}</span>
						<input
							type="password"
							autocomplete="off"
							bind:value={bpsKey}
							placeholder={bpsSaved
								? t(locale, "settings.bpsPlaceholderSaved")
								: t(locale, "settings.bpsPlaceholder")}
							disabled={bpsBusy || !isTauri}
						/>
					</label>
					<div class="bps-actions">
						<button
							type="submit"
							class="btn primary"
							disabled={bpsBusy || !isTauri || bpsKey.trim().length === 0}
						>
							{bpsBusy
								? t(locale, "settings.bpsSaving")
								: t(locale, "settings.bpsSave")}
						</button>
						{#if bpsSaved}
							<button
								type="button"
								class="btn ghost danger"
								disabled={bpsBusy || !isTauri}
								onclick={() => void clearBps()}
							>
								{t(locale, "settings.bpsClear")}
							</button>
						{/if}
					</div>
				</form>
				{#if !isTauri}
					<p class="hint" role="status">{t(locale, "settings.bpsPreviewHint")}</p>
				{/if}
				<p class="hint">{t(locale, "settings.bpsHint")}</p>
				{#if bpsNotice}
					<p class="notice" role="status">{bpsNotice}</p>
				{/if}
				{#if bpsError}
					<p class="error" role="alert">{bpsError}</p>
				{/if}
			</div>
		</section>

		<aside class="side-column">
			<section class="runtime-panel">
				<div class="section-head compact">
					<h2>{t(locale, "settings.localTitle")}</h2>
				</div>
				{#if isTauri}
					<dl class="runtime-facts">
						<div>
							<dt>{t(locale, "settings.version")}</dt>
							<dd class="mono">{appInfo?.version ?? "-"}</dd>
						</div>
						<div>
							<dt>{t(locale, "settings.dbPath")}</dt>
							<dd class="mono wrap">{appInfo?.db_path ?? "-"}</dd>
						</div>
						<div>
							<dt>{t(locale, "settings.modelPath")}</dt>
							<dd class="mono wrap">
								<span>{appInfo?.model_path ?? "-"}</span>
								<span class={["model-state", { ready: appInfo?.model_present }]}>
									{appInfo?.model_present
										? t(locale, "settings.modelReady")
										: t(locale, "settings.modelMissing")}
								</span>
							</dd>
						</div>
						{#if appInfo && !appInfo.model_present}
							<div class="runtime-action">
								<button
									type="button"
									class="btn primary"
									disabled={busy !== null || !isTauri}
									onclick={onDownloadModel}
								>
									{busy === "model"
										? `${t(locale, "model.downloading")}${modelPct !== null ? ` ${modelPct}%` : ""}`
										: t(locale, "model.downloadButton")}
								</button>
								{#if busy === "model" && modelPct !== null && modelMb !== null}
									<div
										class="model-progress"
										role="progressbar"
										aria-label={t(locale, "model.downloading")}
										aria-valuemin="0"
										aria-valuemax="100"
										aria-valuenow={modelPct}
									>
										<div style:width={`${modelPct}%`}></div>
									</div>
									<span class="mono model-progress-label">{modelMb} / 509 MB</span>
								{/if}
							</div>
						{/if}
						<div>
							<dt>{t(locale, "settings.sidecar")}</dt>
							<dd class="mono">
								{appInfo?.sidecar_bundled
									? t(locale, "settings.sidecarBundled")
									: t(locale, "settings.sidecarDev")}
							</dd>
						</div>
						<div>
							<dt>{t(locale, "settings.desktopId")}</dt>
							<dd class="mono">{appInfo?.desktop_id ?? "-"}</dd>
						</div>
						<div>
							<dt>{t(locale, "settings.language")}</dt>
							<dd class="mono">{t(locale, "settings.languageValue")}</dd>
						</div>
					</dl>
					{#if appInfo && !appInfo.sidecar_bundled}
						<p class="hint">{t(locale, "settings.sidecarDevHint")}</p>
					{/if}
				{:else}
					<p class="hint" role="status">{t(locale, "settings.runtimePreviewHint")}</p>
				{/if}
			</section>
		</aside>
	</div>

	<section class="settings-panel" aria-labelledby="update-panel-title">
		<div class="section-head compact">
			<div>
				<h2 id="update-panel-title">{t(locale, "update.title")}</h2>
				<p class="hint">{t(locale, "update.subtitle")}</p>
			</div>
			<button
				type="button"
				class="btn primary"
				disabled={!isTauri || updateBusy}
				onclick={() => void handleCheckUpdate()}
			>
				{updateBusy ? t(locale, "update.checking") : t(locale, "update.check")}
			</button>
		</div>
		{#if !isTauri}
			<p class="hint">{t(locale, "update.previewHint")}</p>
		{/if}
		{#if updateError}
			<p class="error" role="alert">{updateError}</p>
		{/if}
		{#if updateInfo}
			<dl class="info-grid">
				<div>
					<dt>{t(locale, "update.current")}</dt>
					<dd class="mono">v{updateInfo.current_version}</dd>
				</div>
				<div>
					<dt>{t(locale, "update.latest")}</dt>
					<dd class="mono">v{updateInfo.latest_version}</dd>
				</div>
				<div class="wide">
					<dt>Status</dt>
					<dd class={updateInfo.update_available ? "amber" : ""}>
						{updateInfo.update_available
							? t(locale, "update.available", {
									version: updateInfo.latest_version,
								})
							: t(locale, "update.upToDate")}
					</dd>
				</div>
			</dl>
			{#if updateInfo.update_available}
				<div class="panel-actions">
					<button
						type="button"
						class="btn primary"
						onclick={() => openUpdateLink("download")}
					>
						{updateInfo.download_url
							? t(locale, "update.download")
							: t(locale, "update.openRelease")}
					</button>
					{#if updateInfo.download_url}
						<button
							type="button"
							class="btn ghost"
							onclick={() => openUpdateLink("release")}
						>
							{t(locale, "update.openRelease")}
						</button>
					{/if}
				</div>
				{#if updateInfo.notes}
					<p class="mono panel-note">{updateInfo.notes}</p>
				{/if}
			{/if}
		{/if}
	</section>

	<section class="settings-panel" aria-labelledby="storage-panel-title">
		<div class="section-head compact">
			<div>
				<h2 id="storage-panel-title">{t(locale, "storage.title")}</h2>
				<p class="hint">{t(locale, "storage.subtitle")}</p>
			</div>
			<button
				type="button"
				class="btn ghost"
				disabled={!isTauri || storageBusy}
				onclick={() => void refreshStorage()}
			>
				{t(locale, "storage.refresh")}
			</button>
		</div>
		{#if !isTauri}
			<p class="hint">{t(locale, "storage.previewHint")}</p>
		{/if}
		{#if storageUsage}
			<dl class="storage-grid">
				{#each storageUsage.items as item (item.id)}
					<div>
						<dt>{t(locale, `storage.item.${item.id}`)}</dt>
						<dd class="mono">{formatBytes(item.bytes)}</dd>
					</div>
				{/each}
				<div class="total">
					<dt>{t(locale, "storage.total")}</dt>
					<dd class="mono">{formatBytes(storageUsage.total_bytes)}</dd>
				</div>
			</dl>
			<p class="path-note mono">{storageUsage.paths.data_dir}</p>
		{/if}
		<p class="hint">{t(locale, "storage.cleanCacheHint")}</p>
		<div class="panel-actions">
			<button
				type="button"
				class="btn ghost"
				disabled={!isTauri || storageBusy}
				onclick={() => (storageConfirm = "cache")}
			>
				{t(locale, "storage.cleanCache")}
			</button>
			<button
				type="button"
				class="btn ghost danger"
				disabled={!isTauri || storageBusy}
				onclick={() => (storageConfirm = "model")}
			>
				{t(locale, "storage.removeModel")}
			</button>
			<button
				type="button"
				class="btn ghost"
				disabled={!isTauri || storageBusy}
				onclick={() => void handleCleanStorage(["vacuum"])}
			>
				{t(locale, "storage.vacuum")}
			</button>
		</div>
		{#if storageConfirm === "cache"}
			<div class="confirm-bar">
				<p>{t(locale, "storage.cleanCacheConfirm")}</p>
				<div class="confirm-actions">
					<button
						type="button"
						class="btn ghost"
						onclick={() => void handleCleanStorage(["logs", "snapshots", "temp", "corrupt_databases"])}
					>
						{t(locale, "common.confirm")}
					</button>
					<button type="button" class="btn ghost" onclick={() => (storageConfirm = null)}>
						{t(locale, "common.cancel")}
					</button>
				</div>
			</div>
		{:else if storageConfirm === "model"}
			<div class="confirm-bar">
				<p>{t(locale, "storage.removeModelConfirm")} {t(locale, "storage.removeModelHint")}</p>
				<div class="confirm-actions">
					<button
						type="button"
						class="btn ghost danger"
						onclick={() => void handleCleanStorage(["model", "temp"])}
					>
						{t(locale, "storage.removeModel")}
					</button>
					<button type="button" class="btn ghost" onclick={() => (storageConfirm = null)}>
						{t(locale, "common.cancel")}
					</button>
				</div>
			</div>
		{/if}
		{#if storageNotice}
			<p class="notice" role="status">{storageNotice}</p>
		{/if}
		{#if storageError}
			<p class="error" role="alert">{storageError}</p>
		{/if}
	</section>

	<section class="settings-panel" aria-labelledby="sku-panel-title">
		<div class="section-head compact">
			<div>
				<h2 id="sku-panel-title">{t(locale, "sku.title")}</h2>
				<p class="hint">{t(locale, "sku.subtitle")}</p>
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
		{#if !isTauri}
			<p class="hint">{t(locale, "sku.previewHint")}</p>
		{/if}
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
					options={skuUnitOptions}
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
	.settings-page {
		max-width: 1180px;
		margin: 0 auto;
		padding: 24px 32px 40px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.settings-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px 24px;
	}

	.settings-head h1 {
		font-family: var(--display);
		font-size: clamp(24px, 2.2vw, 30px);
		font-weight: 600;
		line-height: 1.1;
		letter-spacing: -0.02em;
		color: var(--text);
	}

	.settings-head p {
		margin-top: 8px;
		font-size: 13px;
		line-height: 1.45;
		color: var(--muted);
	}

	.settings-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 0;
		padding-top: 4px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.settings-meta span + span::before {
		content: "|";
		margin: 0 10px;
		color: var(--line-strong);
	}

	.settings-grid {
		display: grid;
		grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.service-panel {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
		padding: 20px 24px 24px 0;
	}

	.section-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
	}

	.section-head h2 {
		font-family: var(--display);
		font-size: 15px;
		font-weight: 600;
		line-height: 1.2;
		color: var(--text);
	}

	.section-head p {
		margin-top: 6px;
		max-width: 65ch;
		font-size: 12px;
		line-height: 1.45;
		color: var(--muted);
	}

	.state-tag {
		flex: none;
		display: inline-flex;
		align-items: center;
		min-height: 24px;
		padding: 0 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-control);
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1;
		color: var(--muted);
		white-space: nowrap;
	}

	.state-tag.online {
		border-color: rgba(255, 176, 0, 0.55);
		color: var(--amber);
	}

	.state-tag.offline,
	.state-tag.stale,
	.state-tag.idle {
		border-color: rgba(255, 107, 0, 0.55);
		color: var(--orange);
	}

	.state-tag.unconfigured {
		border-color: var(--line);
		color: var(--muted);
	}

	.service-facts,
	.runtime-facts {
		display: flex;
		flex-direction: column;
		margin: 0;
	}

	.service-facts > div {
		display: grid;
		grid-template-columns: 132px minmax(0, 1fr);
		gap: 2px 14px;
		align-items: baseline;
		padding: 7px 0;
		border-top: 1px solid var(--line-soft);
	}

	dt {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.45;
		color: var(--muted);
	}

	dd {
		margin: 0;
		min-width: 0;
		font-family: var(--mono);
		font-size: 11.5px;
		line-height: 1.45;
		color: var(--text);
		overflow-wrap: anywhere;
	}

	.value-line {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 10px;
	}

	.value-line > span:first-child {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.value-line .micro-btn {
		flex: none;
	}

	.service-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.confirm-bar {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 10px 12px;
		border-left: 2px solid var(--orange);
		background: var(--surface);
	}

	.confirm-bar p {
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-2);
	}

	.confirm-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.bps-block {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-top: 14px;
		border-top: 1px solid var(--line-soft);
	}

	.bps-form {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.bps-form label {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.bps-form label > span {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.2;
		color: var(--muted);
	}

	.bps-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.setup-block {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-top: 12px;
		border-top: 1px solid var(--line-soft);
	}

	.setup-block h3 {
		font-family: var(--display);
		font-size: 15px;
		font-weight: 600;
		line-height: 1.2;
		color: var(--text);
	}

	.setup-block > .micro-btn {
		align-self: flex-start;
	}

	.setup-form {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
		margin-top: 2px;
	}

	.setup-form label {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.setup-form label > span {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.2;
		color: var(--muted);
	}

	.setup-form label.full {
		grid-column: 1 / -1;
	}

	.setup-form > .btn {
		grid-column: 1 / -1;
		justify-self: start;
		margin-top: 4px;
	}

	.side-column {
		min-width: 0;
		border-left: 1px solid var(--line);
	}

	.runtime-panel {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
		padding: 20px 0 24px 24px;
	}

	.runtime-facts > div {
		display: grid;
		grid-template-columns: 112px minmax(0, 1fr);
		gap: 2px 14px;
		align-items: baseline;
		padding: 7px 0;
		border-top: 1px solid var(--line-soft);
	}

	.runtime-facts .wrap {
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.model-state {
		display: inline-flex;
		align-items: center;
		margin-left: 6px;
		padding: 1px 6px;
		border: 1px solid rgba(255, 107, 0, 0.55);
		border-radius: var(--radius-control);
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--orange);
		vertical-align: baseline;
	}

	.model-state.ready {
		border-color: rgba(255, 176, 0, 0.55);
		color: var(--amber);
	}

	.runtime-action {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 0;
		border-top: 1px solid var(--line-soft);
	}

	.model-progress {
		width: 100%;
		height: 4px;
		border-radius: 0;
		background: var(--line);
		overflow: hidden;
	}

	.model-progress > div {
		height: 100%;
		background: var(--amber);
	}

	.model-progress-label {
		font-size: 11px;
		color: var(--muted);
	}

	@media (max-width: 900px) {
		.settings-page {
			padding: 20px 16px 32px;
		}

		.settings-grid {
			grid-template-columns: minmax(0, 1fr);
		}

		.service-panel {
			padding: 18px 0 20px;
		}

		.side-column {
			border-left: 0;
			border-top: 1px solid var(--line);
		}

		.runtime-panel {
			padding: 18px 0 20px;
		}
	}

	@media (max-width: 700px) {
		.setup-form {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	@media (max-width: 640px) {
		.service-facts > div,
		.runtime-facts > div {
			grid-template-columns: minmax(0, 1fr);
			gap: 2px;
		}

		.value-line {
			flex-wrap: wrap;
		}
	}
	.settings-head-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 10px;
	}

	.token-guide {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border: 1px solid var(--line);
		background: var(--surface);
	}

	.token-guide h4 {
		margin: 0;
		font-family: var(--display);
		font-size: 13px;
		font-weight: 600;
	}

	.token-guide ol {
		margin: 0;
		padding-left: 18px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-2);
	}

	.token-guide .warning {
		font-size: 12px;
		line-height: 1.45;
		color: var(--orange);
	}

	.settings-panel {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 20px 0 24px;
		border-top: 1px solid var(--line);
	}

	.info-grid,
	.storage-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}

	.info-grid > div,
	.storage-grid > div {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 10px 12px;
		border-bottom: 1px solid var(--line-soft);
		min-width: 0;
	}

	.info-grid > div:nth-child(odd),
	.storage-grid > div:nth-child(odd) {
		border-right: 1px solid var(--line-soft);
	}

	.info-grid .wide {
		grid-column: 1 / -1;
		border-right: 0;
	}

	.info-grid dt,
	.storage-grid dt {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}

	.info-grid dd,
	.storage-grid dd {
		font-size: 12.5px;
		color: var(--text);
		overflow-wrap: anywhere;
	}

	.storage-grid .total dd {
		color: var(--amber);
	}

	.amber {
		color: var(--amber);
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

	.panel-note {
		max-height: 140px;
		overflow-y: auto;
		padding: 10px 12px;
		border-left: 2px solid var(--line-strong);
		background: var(--surface);
		font-size: 11px;
		line-height: 1.5;
		color: var(--text-2);
		white-space: pre-wrap;
	}

	.sku-form {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 10px;
		align-items: end;
	}

	.sku-form label {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.sku-form label > span {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}

	.sku-form .wide {
		grid-column: 1 / -1;
	}

	.sku-list {
		display: flex;
		flex-direction: column;
		border-top: 1px solid var(--line);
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

	@media (max-width: 900px) {
		.sku-form {
			grid-template-columns: minmax(0, 1fr);
		}

		.settings-head-actions {
			width: 100%;
		}
	}

</style>
