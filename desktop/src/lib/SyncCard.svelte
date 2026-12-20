<script lang="ts">
import { formatDate, formatTimestampWib } from "../lib/format";
import { type Locale, t } from "../lib/i18n";
import type { AppInfo, CloudStatus, Dashboard } from "../lib/types";

let {
	dashboard,
	appInfo,
	cloud,
	cloudState,
	cloudUnconfigured = false,
	isTauri,
	busy,
	notice,
	error,
	locale = "id",
	onRunForecast,
	onPush,
	onDownloadModel,
	onOpenSettings,
}: {
	dashboard: Dashboard;
	appInfo: AppInfo | null;
	cloud: CloudStatus | null;
	cloudState: "online" | "offline" | "idle" | "stale";
	cloudUnconfigured?: boolean;
	isTauri: boolean;
	busy: "forecast" | "push" | "model" | "cloud" | null;
	notice: string | null;
	error: string | null;
	locale?: Locale;
	onRunForecast: () => void;
	onPush: () => void;
	onDownloadModel: () => void;
	onOpenSettings: () => void;
} = $props();

let seriesCount = $derived(dashboard.series.length);
let observationCount = $derived(dashboard.observations.length);
let forecastCount = $derived(dashboard.forecasts.length);
let forecastedSeriesCount = $derived(
	new Set(dashboard.forecasts.map((point) => point.series_id)).size,
);
let unforecastedSeriesCount = $derived(
	Math.max(0, seriesCount - forecastedSeriesCount),
);
let latestForecast = $derived.by(() => {
	let latest: string | null = null;
	for (const point of dashboard.forecasts) {
		if (!latest || point.generated_at > latest) latest = point.generated_at;
	}
	return latest;
});
let models = $derived.by(() => {
	const set = new Set<string>();
	for (const point of dashboard.forecasts) set.add(point.model);
	return [...set];
});
let observationSpan = $derived.by(() => {
	if (dashboard.observations.length === 0) return null;
	let first = dashboard.observations[0].ts;
	let last = first;
	for (const point of dashboard.observations) {
		if (point.ts < first) first = point.ts;
		if (point.ts > last) last = point.ts;
	}
	return { first, last };
});
let dbName = $derived(
	appInfo
		? (appInfo.db_path.split(/[\\/]/).filter(Boolean).pop() ?? appInfo.db_path)
		: t(locale, "sync.webDatabase"),
);
let numberFmt = $derived(
	new Intl.NumberFormat(locale === "en" ? "en-US" : "id-ID"),
);
let cloudSummary = $derived.by(() => {
	if (cloudUnconfigured) return t(locale, "settings.notConfigured");
	if (cloudState === "offline") return t(locale, "cloud.statusOffline");
	if (cloudState === "idle" || !cloud?.synced)
		return t(locale, "cloud.statusIdle");
	if (cloudState === "stale") return t(locale, "cloud.statusStale");
	return t(locale, "cloud.statusSynced", {
		time: cloud.synced_at
			? formatTimestampWib(cloud.synced_at, locale)
			: t(locale, "common.dash"),
	});
});
let cloudCounts = $derived(
	cloud && cloud.synced && !cloud.offline
		? t(locale, "cloud.counts", {
				series: numberFmt.format(cloud.series_count ?? 0),
				observations: numberFmt.format(cloud.observation_count ?? 0),
				forecasts: numberFmt.format(cloud.forecast_count ?? 0),
			})
		: null,
);
</script>

<section class="sheet-section sync-card">
	<div class="panel-title-row">
		<h2 class="panel-title">{t(locale, "sync.title")}</h2>
		<span class="mode mono">
			{isTauri ? t(locale, "sync.modeTauri") : t(locale, "sync.modeWeb")}
		</span>
	</div>

	<dl class="facts">
		<div>
			<dt>{t(locale, "sync.database")}</dt>
			<dd class="mono" title={appInfo?.db_path ?? "desktop/public/dashboard.json"}>
				{dbName}
				<span class="dim">
					{t(locale, "sync.dbCounts", {
						series: numberFmt.format(seriesCount),
						points: numberFmt.format(observationCount),
					})}
				</span>
			</dd>
		</div>
		<div>
			<dt>{t(locale, "sync.dataRange")}</dt>
			<dd class="mono">
				{#if observationSpan}
					{formatDate(observationSpan.first, "full", locale)} - {formatDate(observationSpan.last, "full", locale)}
				{:else}
					-
				{/if}
			</dd>
		</div>
		<div>
			<dt>{t(locale, "sync.localForecast")}</dt>
			<dd class="mono">
				{#if forecastCount > 0}
					{t(locale, "sync.forecastCounts", {
						points: numberFmt.format(forecastCount),
						forecasted: forecastedSeriesCount,
						series: seriesCount,
					})}
					<span class="dim">
						| {latestForecast ? formatTimestampWib(latestForecast, locale) : "-"}
					</span>
				{:else}
					<span class="dim">{t(locale, "sync.notRun")}</span>
				{/if}
			</dd>
			{#if unforecastedSeriesCount > 0}
				<dd class="fact-sub">
					{t(locale, "sync.historyOnly", { count: unforecastedSeriesCount })}
				</dd>
			{/if}
		</div>
		<div>
			<dt>{t(locale, "sync.cloudMcp")}</dt>
			<dd
				class={[
					"mono",
					{
						good: !cloudUnconfigured && cloudState === "online",
						warn:
							!cloudUnconfigured &&
							(cloudState === "offline" || cloudState === "stale"),
					},
				]}
			>
				{cloudSummary}
			</dd>
			{#if cloudCounts}
				<dd class="cloud-sub">{cloudCounts}</dd>
			{/if}
		</div>
		{#if models.length > 0}
			<div>
				<dt>{t(locale, "sync.model")}</dt>
				<dd class="mono model-line" title={models.join(", ")}>{models.join(", ")}</dd>
			</div>
		{/if}
	</dl>

	{#if isTauri && appInfo && !appInfo.model_present}
		<div class="inline-warning model-missing">
			<p>{t(locale, "model.missing", { path: appInfo.model_path })}</p>
			<button
				type="button"
				class="btn ghost"
				disabled={busy !== null}
				onclick={onDownloadModel}
			>
				{busy === "model" ? t(locale, "model.downloading") : t(locale, "model.downloadButton")}
			</button>
		</div>
	{/if}

	<div class="actions">
		<button
			type="button"
			class="btn primary"
			disabled={!isTauri || busy !== null || !appInfo?.model_present}
			onclick={onRunForecast}
		>
			{busy === "forecast" ? t(locale, "sync.runningForecast") : t(locale, "sync.runForecast")}
		</button>
		<button
			type="button"
			class="btn ghost"
			disabled={!isTauri || busy !== null}
			onclick={onPush}
		>
			{busy === "push" ? t(locale, "sync.pushing") : t(locale, "sync.pushSnapshot")}
		</button>
		{#if isTauri}
			<button type="button" class="btn ghost" onclick={onOpenSettings}>
				{t(locale, "sync.manageService")}
			</button>
		{/if}
	</div>

	{#if !isTauri}
		<p class="hint">{t(locale, "sync.webHint")}</p>
	{/if}

	{#if notice}
		<p class="notice" role="status">{notice}</p>
	{/if}
	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}
</section>

<style>
	.sync-card {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
		padding: 20px 24px;
	}

	.panel-title-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
	}

	.mode {
		flex: none;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
		white-space: nowrap;
	}

	.facts {
		display: flex;
		flex-direction: column;
		margin: 0;
	}

	.facts > div {
		display: grid;
		grid-template-columns: 104px minmax(0, 1fr);
		gap: 2px 14px;
		align-items: baseline;
		padding: 7px 0;
		border-top: 1px solid var(--line);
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
		font-size: 12px;
		line-height: 1.45;
		color: var(--text);
		overflow-wrap: anywhere;
	}

	.dim {
		color: var(--muted);
	}

	.good {
		color: var(--amber);
	}

	.warn {
		color: var(--orange);
	}

	.fact-sub,
	.cloud-sub {
		grid-column: 2;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.model-line {
		word-break: break-word;
	}

	.inline-warning {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 10px 12px;
		border-left: 2px solid var(--orange);
		background: var(--surface);
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-2);
		overflow-wrap: anywhere;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.hint {
		font-size: 11.5px;
		line-height: 1.45;
		color: var(--muted);
	}

	@media (max-width: 900px) {
		.sync-card {
			padding: 16px;
		}
	}

	@media (max-width: 760px) {
		.facts > div {
			grid-template-columns: 92px minmax(0, 1fr);
		}
	}
</style>
