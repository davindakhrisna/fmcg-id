<script lang="ts">
import { onMount } from "svelte";
import {
	fetchCloudStatus,
	isTauriRuntime,
	loadAppInfo,
	loadDashboard,
	pushSnapshotToCloud,
	runForecastSidecar,
} from "./lib/backend";
import { buildBundles, type SeriesBundle, summarizeSeries } from "./lib/data";
import ForecastCard from "./lib/ForecastCard.svelte";
import {
	formatDate,
	formatPctChange,
	formatValue,
	frequencyLabel,
	LENS_META,
} from "./lib/format";
import PriceChart from "./lib/PriceChart.svelte";
import SeriesList from "./lib/SeriesList.svelte";
import SyncCard from "./lib/SyncCard.svelte";
import type { AppInfo, CloudStatus, Dashboard, Lens } from "./lib/types";

const LENS_ORDER: Lens[] = ["A", "B", "C"];

let dashboard = $state<Dashboard | null>(null);
let loading = $state(true);
let loadError = $state<string | null>(null);
let appInfo = $state<AppInfo | null>(null);
let cloud = $state<CloudStatus | null>(null);
let activeLens = $state<Lens>("A");
let selectedId = $state<string>(LENS_META.A.defaultSeries);
let busy = $state<"forecast" | "push" | null>(null);
let notice = $state<string | null>(null);
let actionError = $state<string | null>(null);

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
	selectedBundle ? summarizeSeries(selectedBundle) : null,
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
type CloudState = "online" | "offline" | "idle" | "stale";

function computeCloudState(
	status: CloudStatus | null,
	updatedAt: string | null,
): CloudState {
	if (status?.offline) return "offline";
	if (!status?.synced) return "idle";
	if (
		status.snapshot_generated_at &&
		updatedAt &&
		updatedAt > status.snapshot_generated_at
	) {
		return "stale";
	}
	return "online";
}

let cloudState = $derived(computeCloudState(cloud, localUpdatedAt));
let cloudLabel = $derived(
	cloudState === "offline"
		? "Worker offline"
		: cloudState === "stale"
			? "Cloud perlu push"
			: cloudState === "online"
				? "Cloud tersinkron"
				: "Cloud belum sinkron",
);

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function selectLens(lens: Lens) {
	activeLens = lens;
	const current = dashboard?.series.find((item) => item.id === selectedId);
	if (current?.lens === lens) return;
	const candidates =
		dashboard?.series.filter((item) => item.lens === lens) ?? [];
	const preferred = LENS_META[lens].defaultSeries;
	selectedId = candidates.some((item) => item.id === preferred)
		? preferred
		: (candidates[0]?.id ?? "");
	notice = null;
	actionError = null;
}

function selectSeries(id: string) {
	selectedId = id;
	notice = null;
	actionError = null;
}

let cloudRequestId = 0;

async function refreshCloud() {
	const requestId = ++cloudRequestId;
	const status = await fetchCloudStatus();
	if (requestId !== cloudRequestId) return;
	cloud = status;
}

async function bootstrap() {
	loading = true;
	loadError = null;
	try {
		dashboard = await loadDashboard();
		if (!dashboard.series.some((item) => item.id === selectedId)) {
			const first = dashboard.series[0];
			if (first) {
				activeLens = first.lens;
				selectedId = first.id;
			}
		}
		if (isTauriRuntime) {
			try {
				appInfo = await loadAppInfo();
			} catch {
				appInfo = null;
			}
		}
	} catch (error) {
		loadError = messageOf(error);
	} finally {
		loading = false;
	}
	void refreshCloud();
}

onMount(() => {
	void bootstrap();
	const timer = window.setInterval(() => {
		void refreshCloud();
	}, 30_000);
	return () => window.clearInterval(timer);
});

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
				? ` · ${skippedCount} seri dilewati (<128 observasi)`
				: "";
		notice = `Forecast selesai: ${result.series} seri, ${result.points} titik proyeksi${skippedNote}.`;
	} catch (error) {
		actionError = messageOf(error);
	} finally {
		busy = null;
		void refreshCloud();
	}
}

async function handlePush() {
	if (busy) return;
	busy = "push";
	notice = null;
	actionError = null;
	try {
		const result = await pushSnapshotToCloud();
		notice = `Snapshot terkirim: ${result.series} seri, ${result.observations.toLocaleString("id-ID")} observasi, ${result.forecasts.toLocaleString("id-ID")} forecast.`;
	} catch (error) {
		actionError = messageOf(error);
	} finally {
		busy = null;
		void refreshCloud();
	}
}
</script>

<div class="app" style:--accent={lensMeta.accent}>
	<header class="topbar">
		<div class="brand">
			<svg class="brand-mark" viewBox="0 0 512 512" aria-hidden="true">
				<rect width="512" height="512" rx="112" fill="#131d18" />
				<rect x="92" y="372" width="328" height="14" rx="7" fill="#26362e" />
				<rect x="120" y="300" width="44" height="72" rx="10" fill="#f1ecdd" opacity="0.35" />
				<rect x="192" y="264" width="44" height="108" rx="10" fill="#f1ecdd" opacity="0.55" />
				<rect x="264" y="280" width="44" height="92" rx="10" fill="#f1ecdd" opacity="0.75" />
				<rect x="336" y="196" width="44" height="176" rx="10" fill="#b8f24a" />
				<path
					d="M132 224 L214 184 L286 210 L364 128"
					fill="none"
					stroke="#ff6b4a"
					stroke-width="24"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
				<circle cx="364" cy="128" r="22" fill="#ff6b4a" />
			</svg>
			<div class="brand-text">
				<span class="brand-name">FMCG<span class="slash">/</span>ID</span>
				<span class="brand-sub">Lensa pasar Indonesia</span>
			</div>
		</div>

		<nav class="lens-tabs" aria-label="Pilih lensa data">
			{#each lensTabs as tab (tab.code)}
				<button
					type="button"
					class={["lens-tab", { active: activeLens === tab.code }]}
					style:--tab-accent={tab.accent}
					aria-pressed={activeLens === tab.code}
					onclick={() => selectLens(tab.code)}
				>
					<span class="lens-code">{tab.code}</span>
					<span class="lens-copy">
						<strong>{tab.short}</strong>
						<small>{lensCounts[tab.code]} seri</small>
					</span>
				</button>
			{/each}
		</nav>

		<div class="top-status">
			<div class="as-of">
				<span class="as-of-label">Data per</span>
				<span class="as-of-value">
					{latestObsDate ? formatDate(latestObsDate, "full") : "—"}
				</span>
			</div>
			<div class={["cloud-pill", cloudState]}>
				<span class="dot"></span>
				<span>{cloudLabel}</span>
			</div>
		</div>
	</header>

	<main class="workspace">
		{#if loading}
			<div class="center-state">
				<div class="loader"></div>
				<p>Memuat snapshot DuckDB lokal…</p>
			</div>
		{:else if loadError}
			<div class="center-state error-state">
				<p class="state-title">Data lokal belum bisa dibaca</p>
				<p class="state-detail">{loadError}</p>
				<p class="state-hint">
					Jalankan <span class="mono">uv run --project sidecar fmcg-seed</span> lalu
					<span class="mono">uv run --project sidecar fmcg-forecast</span>, kemudian coba
					lagi.
				</p>
				<button type="button" class="retry-btn" onclick={() => void bootstrap()}>
					Coba lagi
				</button>
			</div>
		{:else if dashboard && lensSeries.length > 0}
			<aside class="rail" aria-label="Daftar seri">
				<SeriesList
					series={lensSeries}
					{bundles}
					{selectedId}
					accent={lensMeta.accent}
					onSelect={selectSeries}
				/>
			</aside>

			<section class="stage">
				{#if selectedBundle && selectedSummary?.last}
					<article class="chart-card">
						<header class="chart-head">
							<div class="chart-title-block">
								<div class="chart-tags">
									<span class="tag accent">{lensMeta.description}</span>
									<span class="tag">{selectedBundle.meta.category}</span>
									<span class="tag mono"
										>{frequencyLabel(selectedBundle.meta.frequency)}</span
									>
								</div>
								<h1>{selectedBundle.meta.title}</h1>
								<p class="source">
									{selectedBundle.meta.source} · satuan {selectedBundle.meta.unit}
								</p>
							</div>
							<div class="quote">
								<div class="quote-value">
									{formatValue(
										selectedSummary.last.value,
										selectedBundle.meta.unit,
									)}
								</div>
								<div class="quote-meta">
									<span
										class={[
											"delta",
											{
												up: (selectedSummary.changePct ?? 0) > 0,
												down: (selectedSummary.changePct ?? 0) < 0,
											},
										]}
									>
										{selectedSummary.changePct === null
											? "—"
											: formatPctChange(selectedSummary.changePct)}
									</span>
									<span>{selectedSummary.changeLabel}</span>
									<span class="dot-sep">·</span>
									<span>per {formatDate(selectedSummary.last.ts, "full")}</span>
								</div>
							</div>
						</header>

						<PriceChart
							bundle={selectedBundle}
							events={dashboard.events}
							accent={lensMeta.accent}
						/>
						<p class="sr-only">
							Seri {selectedBundle.meta.title}, frekuensi
							{frequencyLabel(selectedBundle.meta.frequency)}. Observasi terakhir
							{formatDate(selectedSummary.last.ts, "full")}:
							{formatValue(selectedSummary.last.value, selectedBundle.meta.unit)},
							perubahan {selectedSummary.changeLabel}:
							{selectedSummary.changePct === null
								? "tidak tersedia"
								: formatPctChange(selectedSummary.changePct)}. Proyeksi tersimpan:
							{selectedBundle.forecast.length} titik.
						</p>
					</article>

					<div class="lower">
						<ForecastCard
							bundle={selectedBundle}
							events={dashboard.events}
							accent={lensMeta.accent}
						/>
						<SyncCard
							{dashboard}
							{appInfo}
							{cloud}
							{cloudState}
							isTauri={isTauriRuntime}
							{busy}
							{notice}
							error={actionError}
							onRunForecast={handleRunForecast}
							onPush={handlePush}
						/>
					</div>
				{:else}
					<div class="center-state">
						<p>Pilih seri di panel kiri untuk melihat grafik.</p>
					</div>
				{/if}
			</section>
		{:else}
			<div class="center-state">
				<p>Belum ada seri pada lensa ini.</p>
			</div>
		{/if}
	</main>
</div>

<style>
	.app {
		height: 100vh;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	.topbar {
		flex: none;
		min-height: 70px;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: center;
		gap: 18px;
		padding: 10px 22px;
		border-bottom: 1px solid var(--line);
		background: rgba(11, 18, 16, 0.78);
		backdrop-filter: blur(12px);
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.brand-mark {
		width: 34px;
		height: 34px;
		flex: none;
	}

	.brand-text {
		display: flex;
		flex-direction: column;
		line-height: 1.1;
		min-width: 0;
	}

	.brand-name {
		font-family: var(--display);
		font-size: 21px;
		font-weight: 700;
		letter-spacing: -0.035em;
		color: var(--paper);
		white-space: nowrap;
	}

	.brand-name .slash {
		color: var(--pandan);
		margin: 0 1px;
	}

	.brand-sub {
		margin-top: 2px;
		font-size: 10.5px;
		color: var(--muted-2);
		white-space: nowrap;
	}

	.lens-tabs {
		display: flex;
		gap: 4px;
		padding: 4px;
		border-radius: 13px;
		border: 1px solid var(--line);
		background: rgba(13, 20, 17, 0.7);
	}

	.lens-tab {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 7px 11px 7px 8px;
		border: 1px solid transparent;
		border-radius: 9px;
		background: transparent;
		text-align: left;
		transition:
			background-color 150ms ease,
			border-color 150ms ease;
	}

	.lens-tab:hover {
		background: rgba(241, 236, 221, 0.04);
	}

	.lens-tab.active {
		background: color-mix(in srgb, var(--tab-accent) 11%, transparent);
		border-color: color-mix(in srgb, var(--tab-accent) 35%, transparent);
	}

	.lens-tab:focus-visible {
		outline: 2px solid var(--tab-accent);
		outline-offset: 1px;
	}

	.lens-code {
		width: 24px;
		height: 24px;
		flex: none;
		display: grid;
		place-items: center;
		border-radius: 7px;
		border: 1px solid var(--line);
		background: rgba(11, 18, 16, 0.6);
		font-family: var(--mono);
		font-size: 11px;
		font-weight: 500;
		color: var(--muted);
	}

	.lens-tab.active .lens-code {
		border-color: color-mix(in srgb, var(--tab-accent) 45%, transparent);
		background: color-mix(in srgb, var(--tab-accent) 18%, transparent);
		color: var(--tab-accent);
	}

	.lens-copy {
		display: flex;
		flex-direction: column;
		line-height: 1.2;
	}

	.lens-copy strong {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--paper-dim);
		white-space: nowrap;
	}

	.lens-tab.active .lens-copy strong {
		color: var(--paper);
	}

	.lens-copy small {
		font-size: 10px;
		color: var(--muted-2);
		white-space: nowrap;
	}

	.top-status {
		justify-self: end;
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}

	.as-of {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		line-height: 1.2;
	}

	.as-of-label {
		font-size: 9.5px;
		color: var(--muted-2);
	}

	.as-of-value {
		font-family: var(--mono);
		font-size: 10.5px;
		color: var(--paper-dim);
		white-space: nowrap;
	}

	.cloud-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		border-radius: 999px;
		border: 1px solid var(--line);
		font-size: 10.5px;
		color: var(--muted);
		white-space: nowrap;
		background: rgba(13, 20, 17, 0.55);
	}

	.cloud-pill .dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--muted-2);
	}

	.cloud-pill.online {
		color: var(--pandan);
		border-color: rgba(184, 242, 74, 0.3);
	}

	.cloud-pill.online .dot {
		background: var(--pandan);
		box-shadow: 0 0 0 3px rgba(184, 242, 74, 0.14);
	}

	.cloud-pill.offline,
	.cloud-pill.stale {
		color: var(--kunyit);
		border-color: rgba(242, 181, 68, 0.28);
	}

	.cloud-pill.offline .dot,
	.cloud-pill.stale .dot {
		background: var(--kunyit);
	}

	.workspace {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: 312px minmax(0, 1fr);
	}

	.rail {
		min-height: 0;
		overflow-y: auto;
		padding: 16px 11px 24px;
		border-right: 1px solid var(--line);
	}

	.stage {
		min-width: 0;
		min-height: 0;
		overflow-y: auto;
		padding: 14px 20px 14px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.chart-card {
		flex: none;
		padding: 18px 20px 10px;
		border: 1px solid var(--line);
		border-radius: 18px;
		background:
			radial-gradient(700px 220px at 88% 0%, color-mix(in srgb, var(--accent) 7%, transparent), transparent 70%),
			linear-gradient(180deg, #121d17 0%, #0f1814 100%);
		animation: rise-in 360ms ease both;
	}

	.chart-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 20px;
		padding-bottom: 8px;
	}

	.chart-title-block {
		min-width: 0;
	}

	.chart-tags {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-bottom: 8px;
	}

	.tag {
		padding: 2px 7px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: rgba(11, 18, 16, 0.45);
		font-size: 10px;
		color: var(--muted);
		white-space: nowrap;
	}

	.tag.accent {
		border-color: color-mix(in srgb, var(--accent) 30%, transparent);
		color: var(--accent);
	}

	.chart-title-block h1 {
		font-family: var(--display);
		font-size: clamp(24px, 2.5vw, 32px);
		font-weight: 600;
		letter-spacing: -0.03em;
		line-height: 1.08;
		color: var(--paper);
	}

	.source {
		margin-top: 5px;
		font-size: 11.5px;
		color: var(--muted);
	}

	.quote {
		flex: none;
		text-align: right;
	}

	.quote-value {
		font-family: var(--mono);
		font-size: clamp(24px, 2.4vw, 31px);
		font-weight: 500;
		letter-spacing: -0.045em;
		color: var(--paper);
		font-variant-numeric: tabular-nums;
		line-height: 1.05;
	}

	.quote-meta {
		margin-top: 6px;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 5px;
		font-size: 11px;
		color: var(--muted);
	}

	.dot-sep {
		color: var(--muted-2);
	}

	.lower {
		display: grid;
		grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr);
		gap: 16px;
		align-items: stretch;
	}

	.center-state {
		grid-column: 1 / -1;
		min-height: 60vh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		text-align: center;
		color: var(--muted);
		padding: 24px;
	}

	.loader {
		width: 24px;
		height: 24px;
		border-radius: 50%;
		border: 2px solid var(--line);
		border-top-color: var(--pandan);
		animation: spin 800ms linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.error-state {
		max-width: 560px;
		margin: 0 auto;
	}

	.state-title {
		font-family: var(--display);
		font-size: 20px;
		font-weight: 600;
		color: var(--paper);
	}

	.state-detail {
		font-family: var(--mono);
		font-size: 11.5px;
		color: #ffb4a4;
		word-break: break-word;
	}

	.state-hint {
		font-size: 12.5px;
		color: var(--muted);
		line-height: 1.55;
	}

	.retry-btn {
		margin-top: 6px;
		padding: 8px 14px;
		border-radius: 9px;
		border: 0;
		background: var(--pandan);
		color: #112008;
		font-weight: 600;
		font-size: 12.5px;
	}

	.retry-btn:focus-visible {
		outline: 2px solid var(--pandan);
		outline-offset: 2px;
	}

	@media (max-width: 1240px) {
		.workspace {
			grid-template-columns: 276px minmax(0, 1fr);
		}

		.stage {
			padding: 14px 16px 18px;
		}

		.brand-sub {
			display: none;
		}
	}

	@media (max-width: 1080px) {
		.lower {
			grid-template-columns: 1fr;
		}

		.as-of {
			display: none;
		}
	}
</style>
