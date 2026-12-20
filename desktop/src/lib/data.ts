import { changeWindowLabel, changeWindowSteps, periodEndDate } from "./format";
import { type Locale, t } from "./i18n";
import type {
	CalendarEvent,
	Dashboard,
	ForecastPoint,
	Frequency,
	Observation,
	SeriesMeta,
} from "./types";

export interface SeriesBundle {
	meta: SeriesMeta;
	observations: { ts: string; value: number }[];
	forecast: ForecastPoint[];
}

export interface Point {
	ts: string;
	value: number;
}

export function buildBundles(dashboard: Dashboard): Map<string, SeriesBundle> {
	const bundles = new Map<string, SeriesBundle>();
	for (const meta of dashboard.series) {
		bundles.set(meta.id, { meta, observations: [], forecast: [] });
	}
	for (const observation of dashboard.observations) {
		bundles.get(observation.series_id)?.observations.push({
			ts: observation.ts,
			value: observation.value,
		});
	}
	for (const forecast of dashboard.forecasts) {
		bundles.get(forecast.series_id)?.forecast.push(forecast);
	}
	return bundles;
}

export interface SeriesSummary {
	last: Point | null;
	changePct: number | null;
	changeLabel: string;
}

export function summarizeSeries(
	bundle: SeriesBundle,
	locale: Locale = "id",
): SeriesSummary {
	const observations = bundle.observations;
	const last = observations.at(-1) ?? null;
	const steps = changeWindowSteps(bundle.meta.frequency);
	const previous = observations[Math.max(0, observations.length - 1 - steps)];
	let changePct: number | null = null;
	if (last && previous && previous.value !== 0 && observations.length > steps) {
		changePct = ((last.value - previous.value) / previous.value) * 100;
	}
	return {
		last,
		changePct,
		changeLabel: changeWindowLabel(bundle.meta.frequency, locale),
	};
}

export function sparklinePoints(
	observations: Observation[] | Point[],
	width: number,
	height: number,
	limit: number,
): string {
	const tail = observations.slice(-limit);
	if (tail.length < 2) return "";
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	for (const point of tail) {
		if (point.value < min) min = point.value;
		if (point.value > max) max = point.value;
	}
	const span = max - min || 1;
	return tail
		.map((point, index) => {
			const x = (index / (tail.length - 1)) * width;
			const y = height - ((point.value - min) / span) * height;
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		})
		.join(" ");
}

export function latestForecast(
	forecast: ForecastPoint[],
): ForecastPoint | null {
	return forecast.at(-1) ?? null;
}

export function forecastGeneratedAt(bundle: SeriesBundle): string | null {
	return bundle.forecast[0]?.generated_at ?? null;
}

export function summarizeHorizonEvents(
	events: CalendarEvent[],
	firstForecastTs: string,
	lastForecastTs: string,
	frequency: Frequency,
	locale: Locale = "id",
): string[] {
	const horizonEnd = periodEndDate(lastForecastTs, frequency);
	const inRange = events.filter(
		(event) => event.ts >= firstForecastTs && event.ts <= horizonEnd,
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
	if (paydays > 0) named.push(t(locale, "chart.paydays", { count: paydays }));
	return named;
}
