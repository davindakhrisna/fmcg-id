<script lang="ts">
import type { SeriesBundle } from "../lib/data";
import {
	formatDate,
	formatPctChange,
	formatPercent,
	formatTimestampWib,
	formatValue,
	frequencyHorizonLabel,
	frequencyLabel,
	periodEndDate,
} from "../lib/format";
import type { CalendarEvent } from "../lib/types";

let {
	bundle,
	events,
	accent,
}: {
	bundle: SeriesBundle;
	events: CalendarEvent[];
	accent: string;
} = $props();

let forecast = $derived(bundle.forecast);
let lastForecast = $derived(forecast.at(-1) ?? null);
let firstForecast = $derived(forecast[0] ?? null);
let lastObs = $derived(bundle.observations.at(-1) ?? null);

let medianChange = $derived(
	lastForecast && lastObs && lastObs.value !== 0
		? ((lastForecast.q50 - lastObs.value) / lastObs.value) * 100
		: null,
);
let bandWidthPct = $derived(
	lastForecast && lastForecast.q50 !== 0
		? ((lastForecast.q90 - lastForecast.q10) / Math.abs(lastForecast.q50)) * 100
		: null,
);

let ladder = $derived.by(() => {
	if (!lastForecast) return null;
	const low = lastForecast.q10;
	const high = lastForecast.q90;
	const span = high - low || 1;
	const pos = (value: number) =>
		Math.min(100, Math.max(0, ((value - low) / span) * 100));
	return {
		p30: pos(lastForecast.q30),
		p50: pos(lastForecast.q50),
		p70: pos(lastForecast.q70),
	};
});

let horizonEvents = $derived.by(() => {
	if (!firstForecast || !lastForecast) return [];
	const inRange = events.filter(
		(event) => event.ts >= firstForecast.ts && event.ts <= lastForecast.ts,
	);
	const named: string[] = [];
	let paydays = 0;
	for (const event of inRange) {
		if (event.kind === "payday") {
			paydays += 1;
			continue;
		}
		if (!named.includes(event.label)) named.push(event.label);
	}
	if (paydays > 0) named.push(`${paydays}× gajian`);
	return named;
});

let modelFile = $derived(
	firstForecast ? firstForecast.model.replace(/^timesfm-3\.0-onnx:/, "") : "",
);
</script>

<section class="panel-card forecast-card" style:--accent={accent}>
	<div class="panel-title-row">
		<div>
			<h2 class="panel-title">Proyeksi TimesFM 3.0</h2>
			{#if firstForecast}
				<p class="sub">
					<span class="model mono" title={firstForecast.model}>{modelFile}</span>
					<span>· dibuat {formatTimestampWib(firstForecast.generated_at)}</span>
				</p>
			{/if}
		</div>
		{#if firstForecast && lastForecast}
			<span class="horizon-chip mono">
				{frequencyHorizonLabel(bundle.meta.frequency, forecast.length)}
			</span>
		{/if}
	</div>

	{#if lastForecast && lastObs && ladder}
		<div class="forecast-body">
			<div class="median-block">
				<p class="median-label">
					Median akhir · {formatDate(lastForecast.ts, "full")}
				</p>
				<p class="median-value">{formatValue(lastForecast.q50, bundle.meta.unit)}</p>
				<div class="median-meta">
					<span
						class={[
							"delta",
							{
								up: (medianChange ?? 0) > 0,
								down: (medianChange ?? 0) < 0,
							},
						]}
					>
						{medianChange === null ? "—" : formatPctChange(medianChange)}
					</span>
					<span>vs observasi terakhir</span>
					{#if bandWidthPct !== null}
						<span class="sep">·</span>
						<span>lebar q10–q90 {formatPercent(bandWidthPct)}</span>
					{/if}
				</div>
			</div>

			<div
				class="ladder"
				role="img"
				aria-label={`Sebaran kuantil akhir: q10 ${formatValue(lastForecast.q10, bundle.meta.unit)}, q50 ${formatValue(lastForecast.q50, bundle.meta.unit)}, q90 ${formatValue(lastForecast.q90, bundle.meta.unit)}`}
			>
				<div class="ladder-head">
					<span>Sebaran kuantil akhir</span>
					<span class="mono">q10 — q90</span>
				</div>
				<div class="ladder-track">
					<div class="band-outer"></div>
					<div
						class="band-inner"
						style:left="{ladder.p30}%"
						style:right="{100 - ladder.p70}%"
					></div>
					<div class="median-line" style:left="{ladder.p50}%">
						<span class="median-dot"></span>
					</div>
				</div>
				<div class="ladder-labels mono">
					<span>
						<small>q10</small>
						{formatValue(lastForecast.q10, bundle.meta.unit)}
					</span>
					<span class="mid">
						<small>q50</small>
						{formatValue(lastForecast.q50, bundle.meta.unit)}
					</span>
					<span class="right">
						<small>q90</small>
						{formatValue(lastForecast.q90, bundle.meta.unit)}
					</span>
				</div>
			</div>
		</div>

		<footer class="forecast-footer">
			<div class="calendar-line">
				<span class="calendar-label">Kalender di horizon</span>
				{#if horizonEvents.length > 0}
					<span class="calendar-events"
						>{horizonEvents.join(" · ")}</span
					>
				{:else}
					<span class="calendar-events muted">tidak ada event besar</span>
				{/if}
			</div>
			<p class="caveat">
				Export ONNX TimesFM saat ini hanya menerima deret target (tanpa input
				covariates), jadi kalender dipakai untuk anotasi grafik — belum
				menggeser angka proyeksi.
			</p>
		</footer>
	{:else if bundle.observations.length < 128}
		<div class="empty">
			<p>Belum bisa diproyeksikan: butuh minimal 128 observasi.</p>
			<p class="empty-hint">
				Seri ini baru {bundle.observations.length} observasi
				({frequencyLabel(bundle.meta.frequency)}). TimesFM ONNX memakai konteks
				tetap 128 langkah, jadi riwayat pendek tidak dipaksa dengan padding.
			</p>
		</div>
	{:else}
		<div class="empty">
			<p>Belum ada proyeksi untuk seri ini.</p>
			<p class="empty-hint">
				Jalankan forecast lokal dari panel Snapshot &amp; sinkronisasi.
			</p>
		</div>
	{/if}
</section>

<style>
	.forecast-card {
		display: flex;
		flex-direction: column;
		gap: 12px;
		animation: rise-in 420ms ease both;
	}

	.sub {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 6px;
		margin-top: 3px;
		font-size: 11px;
		color: var(--muted);
	}

	.model {
		max-width: 240px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--paper-dim);
	}

	.horizon-chip {
		flex: none;
		padding: 4px 8px;
		border-radius: 7px;
		border: 1px solid var(--line);
		background: rgba(11, 18, 16, 0.5);
		font-size: 10px;
		color: var(--accent);
	}

	.forecast-body {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
		gap: 18px;
		align-items: end;
	}

	.median-label {
		font-size: 11px;
		color: var(--muted);
	}

	.median-value {
		margin: 2px 0 4px;
		font-family: var(--mono);
		font-size: 27px;
		font-weight: 500;
		letter-spacing: -0.03em;
		color: var(--paper);
		font-variant-numeric: tabular-nums;
	}

	.median-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
		font-size: 11px;
		color: var(--muted);
	}

	.sep {
		color: var(--muted-2);
	}

	.ladder {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}

	.ladder-head {
		display: flex;
		justify-content: space-between;
		font-size: 10.5px;
		color: var(--muted-2);
	}

	.ladder-track {
		position: relative;
		height: 12px;
	}

	.band-outer {
		position: absolute;
		inset: 2px 0;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent) 16%, transparent);
	}

	.band-inner {
		position: absolute;
		top: 2px;
		bottom: 2px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent) 34%, transparent);
	}

	.median-line {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: var(--accent);
		border-radius: 2px;
	}

	.median-dot {
		position: absolute;
		top: 50%;
		left: 50%;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--ink);
		border: 2px solid var(--accent);
		transform: translate(-50%, -50%);
	}

	.ladder-labels {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		font-size: 10.5px;
		color: var(--paper-dim);
	}

	.ladder-labels span {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.ladder-labels .mid {
		text-align: center;
		color: var(--accent);
	}

	.ladder-labels .right {
		text-align: right;
	}

	.ladder-labels small {
		font-size: 9px;
		color: var(--muted-2);
	}

	.forecast-footer {
		display: flex;
		flex-direction: column;
		gap: 5px;
		padding-top: 10px;
		border-top: 1px solid var(--line-soft);
	}

	.calendar-line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 7px;
		font-size: 11px;
	}

	.calendar-label {
		color: var(--muted-2);
	}

	.calendar-events {
		color: var(--kunyit);
		font-family: var(--mono);
		font-size: 10.5px;
	}

	.calendar-events.muted {
		color: var(--muted-2);
	}

	.caveat {
		font-size: 10.5px;
		line-height: 1.4;
		color: var(--muted-2);
	}

	.empty {
		padding: 16px 0 10px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 13px;
		color: var(--paper-dim);
	}

	.empty-hint {
		font-size: 11.5px;
		color: var(--muted-2);
	}

	@media (max-width: 1180px) {
		.forecast-body {
			grid-template-columns: 1fr;
			gap: 12px;
		}
	}
</style>
