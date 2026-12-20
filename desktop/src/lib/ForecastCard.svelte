<script lang="ts">
import { type SeriesBundle, summarizeHorizonEvents } from "../lib/data";
import {
	deltaDirection,
	formatDate,
	formatPctChange,
	formatPercent,
	formatTimestampWib,
	formatUnitLabel,
	formatValue,
	frequencyHorizonLabel,
	frequencyLabel,
} from "../lib/format";
import { type Locale, t } from "../lib/i18n";
import type { CalendarEvent } from "../lib/types";

let {
	bundle,
	events,
	locale = "id",
}: {
	bundle: SeriesBundle;
	events: CalendarEvent[];
	locale?: Locale;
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

let horizonEvents = $derived(
	firstForecast && lastForecast
		? summarizeHorizonEvents(
				events,
				firstForecast.ts,
				lastForecast.ts,
				bundle.meta.frequency,
				locale,
			)
		: [],
);

let modelFile = $derived(
	firstForecast ? firstForecast.model.replace(/^timesfm-3\.0-onnx:/, "") : "",
);
</script>

<section class="sheet-section forecast-card">
	<div class="panel-title-row">
		<div>
			<h2 class="panel-title">{t(locale, "forecast.title")}</h2>
			{#if firstForecast}
				<p class="sub">
					<span class="model mono" title={firstForecast.model}>{modelFile}</span>
					<span>| {t(locale, "forecast.created")} {formatTimestampWib(firstForecast.generated_at, locale)}</span>
				</p>
			{/if}
		</div>
		{#if firstForecast && lastForecast}
			<span class="horizon mono">
				{frequencyHorizonLabel(bundle.meta.frequency, forecast.length, locale)} | {formatUnitLabel(bundle.meta.unit, locale)}
			</span>
		{/if}
	</div>

	{#if lastForecast && lastObs && ladder}
		<div class="forecast-body">
			<div class="median-block">
				<p class="median-label">
					{t(locale, "forecast.finalMedian")} | {formatDate(lastForecast.ts, "full", locale)}
				</p>
				<p class="median-value">{formatValue(lastForecast.q50, bundle.meta.unit, locale)}</p>
				<div class="median-meta">
					<span class={["delta", deltaDirection(medianChange)]}>
						{medianChange === null ? "-" : formatPctChange(medianChange, locale)}
					</span>
					<span>{t(locale, "forecast.vsLast")}</span>
					{#if bandWidthPct !== null}
						<span class="sep">|</span>
						<span>{t(locale, "forecast.bandWidth", { pct: formatPercent(bandWidthPct, locale) })}</span>
					{/if}
				</div>
			</div>

			<div
				class="ladder"
				role="img"
				aria-label={t(locale, "forecast.ladderAria", {
					q10: formatValue(lastForecast.q10, bundle.meta.unit, locale),
					q50: formatValue(lastForecast.q50, bundle.meta.unit, locale),
					q90: formatValue(lastForecast.q90, bundle.meta.unit, locale),
				})}
			>
				<div class="ladder-head">
					<span>{t(locale, "forecast.ladderTitle")} ({formatUnitLabel(bundle.meta.unit, locale)})</span>
					<span class="mono">q10 - q90</span>
				</div>
				<div class="ladder-track">
					<div class="band-outer"></div>
					<div
						class="band-inner"
						style:left="{ladder.p30}%"
						style:right="{100 - ladder.p70}%"
					></div>
					<div class="median-line" style:left="{ladder.p50}%"></div>
				</div>
				<div class="ladder-labels mono">
					<span>
						<small>q10</small>
						{formatValue(lastForecast.q10, bundle.meta.unit, locale)}
					</span>
					<span class="mid">
						<small>q50</small>
						{formatValue(lastForecast.q50, bundle.meta.unit, locale)}
					</span>
					<span class="right">
						<small>q90</small>
						{formatValue(lastForecast.q90, bundle.meta.unit, locale)}
					</span>
				</div>
			</div>
		</div>

		<footer class="forecast-footer">
			<div class="calendar-line">
				<span class="calendar-label">{t(locale, "forecast.calendarLabel")}</span>
				{#if horizonEvents.length > 0}
					<span class="calendar-events"
						>{horizonEvents.join(" | ")}</span
					>
				{:else}
					<span class="calendar-events muted">{t(locale, "forecast.noEvents")}</span>
				{/if}
			</div>
			<p class="caveat">{t(locale, "forecast.caveat")}</p>
		</footer>
	{:else if bundle.observations.length < 128}
		<div class="empty">
			<p>{t(locale, "forecast.tooShort")}</p>
			<p class="empty-hint">
				{t(locale, "forecast.tooShortHint", {
					count: bundle.observations.length,
					frequency: frequencyLabel(bundle.meta.frequency, locale),
				})}
			</p>
		</div>
	{:else}
		<div class="empty">
			<p>{t(locale, "forecast.empty")}</p>
			<p class="empty-hint">{t(locale, "forecast.emptyHint")}</p>
		</div>
	{/if}
</section>

<style>
	.forecast-card {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
		padding: 20px 24px;
	}

	.panel-title-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
	}

	.sub {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 6px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.model {
		overflow-wrap: anywhere;
	}

	.horizon {
		flex: none;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
		white-space: nowrap;
	}

	.forecast-body {
		display: grid;
		grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
		align-items: end;
		gap: 16px 24px;
	}

	.median-block {
		min-width: 0;
	}

	.median-label {
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.median-value {
		margin-top: 8px;
		font-family: var(--mono);
		font-variant-numeric: tabular-nums;
		font-size: 30px;
		font-weight: 500;
		line-height: 1.05;
		color: var(--text);
		white-space: nowrap;
	}

	.median-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.median-meta .delta {
		font-size: 11px;
	}

	.sep {
		color: var(--line-strong);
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
		gap: 12px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
		color: var(--muted);
	}

	.ladder-track {
		position: relative;
		height: 8px;
		border: 1px solid var(--line);
		border-radius: 0;
		background: var(--surface);
	}

	.band-outer {
		position: absolute;
		inset: 0;
		background: rgba(255, 176, 0, 0.16);
	}

	.band-inner {
		position: absolute;
		top: 0;
		bottom: 0;
		background: rgba(255, 176, 0, 0.32);
	}

	.median-line {
		position: absolute;
		top: -3px;
		bottom: -3px;
		width: 2px;
		margin-left: -1px;
		background: var(--amber);
	}

	.ladder-labels {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.35;
		color: var(--text-2);
	}

	.ladder-labels span {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.ladder-labels small {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}

	.ladder-labels .mid {
		text-align: center;
	}

	.ladder-labels .right {
		text-align: right;
	}

	.forecast-footer {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 12px;
		border-top: 1px solid var(--line-soft);
	}

	.calendar-line {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 10px;
		font-family: var(--mono);
		font-size: 11px;
		line-height: 1.4;
	}

	.calendar-label {
		color: var(--muted);
	}

	.calendar-events {
		color: var(--amber);
	}

	.calendar-events.muted {
		color: var(--muted);
	}

	.caveat {
		font-size: 11.5px;
		line-height: 1.45;
		color: var(--muted);
	}

	.empty {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.empty p:first-child {
		font-size: 13px;
		color: var(--text-2);
	}

	.empty-hint {
		font-size: 12px;
		line-height: 1.45;
		color: var(--muted);
	}

	@media (max-width: 900px) {
		.forecast-card {
			padding: 16px;
		}
	}

	@media (max-width: 760px) {
		.forecast-body {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
