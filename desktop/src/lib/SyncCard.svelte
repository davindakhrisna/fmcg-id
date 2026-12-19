<script lang="ts">
import { formatDate, formatTimestampWib } from "../lib/format";
import type { AppInfo, CloudStatus, Dashboard } from "../lib/types";

let {
	dashboard,
	appInfo,
	cloud,
	cloudState,
	isTauri,
	busy,
	notice,
	error,
	onRunForecast,
	onPush,
}: {
	dashboard: Dashboard;
	appInfo: AppInfo | null;
	cloud: CloudStatus | null;
	cloudState: "online" | "offline" | "idle" | "stale";
	isTauri: boolean;
	busy: "forecast" | "push" | null;
	notice: string | null;
	error: string | null;
	onRunForecast: () => void;
	onPush: () => void;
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
		? (appInfo.db_path.split("/").filter(Boolean).pop() ?? appInfo.db_path)
		: "DuckDB lokal",
);
let cloudSummary = $derived.by(() => {
	if (cloudState === "offline") return "Worker lokal belum aktif";
	if (cloudState === "idle" || !cloud?.synced)
		return "Belum ada snapshot di cloud";
	if (cloudState === "stale") return "Perlu push (lokal lebih baru)";
	return `Tersinkron ${cloud.synced_at ? formatTimestampWib(cloud.synced_at) : "—"}`;
});
let cloudCounts = $derived(
	cloud && cloud.synced && !cloud.offline
		? `${(cloud.series_count ?? 0).toLocaleString("id-ID")} seri · ${(cloud.observation_count ?? 0).toLocaleString("id-ID")} observasi · ${(cloud.forecast_count ?? 0).toLocaleString("id-ID")} forecast`
		: null,
);
let numberFmt = new Intl.NumberFormat("id-ID");
</script>

<section class="panel-card sync-card">
	<div class="panel-title-row">
		<h2 class="panel-title">Snapshot &amp; sinkronisasi</h2>
		<span class="mode-pill mono">{isTauri ? "Tauri · lokal" : "pratinjau web"}</span>
	</div>

	<dl class="facts">
		<div>
			<dt>Database</dt>
			<dd class="mono" title={appInfo?.db_path ?? "desktop/public/dashboard.json"}>
				{dbName}
				<span class="dim">· {numberFmt.format(seriesCount)} seri · {numberFmt.format(observationCount)} titik</span>
			</dd>
		</div>
		<div>
			<dt>Rentang data</dt>
			<dd class="mono">
				{#if observationSpan}
					{formatDate(observationSpan.first, "full")} – {formatDate(observationSpan.last, "full")}
				{:else}
					—
				{/if}
			</dd>
		</div>
		<div>
			<dt>Forecast lokal</dt>
			<dd class="mono">
				{#if forecastCount > 0}
					{numberFmt.format(forecastCount)} titik · {forecastedSeriesCount}/{seriesCount} seri
					<span class="dim">· {latestForecast ? formatTimestampWib(latestForecast) : "—"}</span>
				{:else}
					<span class="dim">belum dijalankan</span>
				{/if}
			</dd>
			{#if unforecastedSeriesCount > 0}
				<p class="fact-sub">
					{unforecastedSeriesCount} seri historis saja (&lt;128 observasi)
				</p>
			{/if}
		</div>
		<div>
			<dt>Cloud MCP</dt>
			<dd
			class={[
				"mono",
				{
					good: cloudState === "online",
					warn: cloudState === "offline" || cloudState === "stale",
				},
			]}
		>
				{cloudSummary}
			</dd>
			{#if cloudCounts}
				<p class="cloud-sub">{cloudCounts}</p>
			{/if}
		</div>
		{#if models.length > 0}
			<div>
				<dt>Model</dt>
				<dd class="mono model-line" title={models.join(", ")}>{models.join(", ")}</dd>
			</div>
		{/if}
	</dl>

	{#if isTauri && appInfo && !appInfo.model_present}
		<p class="inline-warning">
			Model ONNX belum ada di <span class="mono">{appInfo.model_path}</span>. Jalankan
			<span class="mono">uv run --project sidecar fmcg-fetch-model</span>.
		</p>
	{/if}

	<div class="actions">
		<button
			type="button"
			class="btn primary"
			disabled={!isTauri || busy !== null}
			onclick={onRunForecast}
		>
			{busy === "forecast" ? "Menghitung forecast…" : "Jalankan forecast"}
		</button>
		<button
			type="button"
			class="btn ghost"
			disabled={!isTauri || busy !== null}
			onclick={onPush}
		>
			{busy === "push" ? "Mengunggah snapshot…" : "Push snapshot"}
		</button>
	</div>

	{#if !isTauri}
		<p class="hint">
			Mode pratinjau web memakai <span class="mono">dashboard.json</span> statis. Aksi
			forecast dan push aktif saat dijalankan sebagai aplikasi desktop Tauri.
		</p>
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
		gap: 9px;
		animation: rise-in 480ms ease both;
	}

	.mode-pill {
		flex: none;
		padding: 3px 8px;
		border-radius: 999px;
		border: 1px solid var(--line);
		font-size: 9.5px;
		color: var(--muted);
	}

	.facts {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 7px;
	}

	.facts > div {
		display: grid;
		grid-template-columns: 96px minmax(0, 1fr);
		gap: 10px;
		align-items: baseline;
		padding-bottom: 6px;
		border-bottom: 1px dashed var(--line-soft);
	}

	.facts > div:last-child {
		border-bottom: 0;
		padding-bottom: 0;
	}

	dt {
		font-size: 11px;
		color: var(--muted-2);
	}

	dd {
		margin: 0;
		font-size: 11.5px;
		color: var(--paper-dim);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	dd.good {
		color: var(--pandan);
	}

	dd.warn {
		color: var(--kunyit);
	}

	.dim {
		color: var(--muted-2);
	}

	.model-line {
		font-size: 10.5px;
	}

	.cloud-sub,
	.fact-sub {
		grid-column: 2;
		margin: 2px 0 0;
		font-size: 10px;
		color: var(--muted-2);
	}

	.actions {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		margin-top: 2px;
	}

	.btn {
		padding: 8px 13px;
		border-radius: 9px;
		border: 1px solid transparent;
		font-size: 12.5px;
		font-weight: 600;
		transition:
			background-color 140ms ease,
			border-color 140ms ease,
			color 140ms ease;
	}

	.btn:focus-visible {
		outline: 2px solid var(--pandan);
		outline-offset: 2px;
	}

	.btn.primary {
		background: var(--pandan);
		color: #112008;
	}

	.btn.primary:hover:not(:disabled) {
		filter: brightness(1.06);
	}

	.btn.ghost {
		background: transparent;
		border-color: var(--line);
		color: var(--paper);
	}

	.btn.ghost:hover:not(:disabled) {
		border-color: #3b5445;
		background: rgba(241, 236, 221, 0.04);
	}

	.btn:disabled {
		opacity: 0.42;
	}

	.hint,
	.inline-warning {
		font-size: 10.5px;
		line-height: 1.45;
		color: var(--muted-2);
	}

	.inline-warning {
		color: var(--kunyit);
		padding: 7px 9px;
		border-radius: 8px;
		background: rgba(242, 181, 68, 0.08);
		border: 1px solid rgba(242, 181, 68, 0.22);
	}

	.notice,
	.error {
		padding: 8px 10px;
		border-radius: 8px;
		font-size: 11px;
		line-height: 1.4;
	}

	.notice {
		color: var(--pandan);
		background: rgba(184, 242, 74, 0.08);
		border: 1px solid rgba(184, 242, 74, 0.22);
	}

	.error {
		color: #ffb4a4;
		background: rgba(255, 107, 74, 0.1);
		border: 1px solid rgba(255, 107, 74, 0.32);
		word-break: break-word;
	}
</style>
