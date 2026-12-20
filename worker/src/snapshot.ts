import {
	FREQUENCIES,
	type Frequency,
	LENSES,
	type Lens,
	QUANTILE_KEYS,
	type QuantileKey,
} from "./types";

export const LIMITS = {
	series: 300,
	observations: 15_000,
	forecasts: 4_000,
	text: 200,
	horizon: 1000,
} as const;

export const CHUNK_LIMITS = {
	observations: 500,
	forecasts: 200,
} as const;

export const MAX_CHUNK_BODY_BYTES = 256 * 1024;

export interface SeriesInput {
	id: string;
	lens: Lens;
	frequency: Frequency;
	title: string;
	unit: string;
	source: string;
	category: string;
	updated_at: string;
}

export interface ObservationInput {
	series_id: string;
	ts: string;
	value: number;
}

export interface ForecastInput extends Record<QuantileKey, number> {
	series_id: string;
	ts: string;
	horizon: number;
	model: string;
	generated_at: string;
}

export interface SkuWatchlistInput {
	series_id: string;
	title: string;
	unit: string;
	url: string;
	category: string;
}

export interface SyncStartInput {
	snapshot_version: 1;
	generated_at: string;
	desktop_id: string;
	series: SeriesInput[];
	sku_watchlist?: SkuWatchlistInput[];
	counts: {
		observations: number;
		forecasts: number;
	};
}

export interface SyncChunkInput {
	upload_id: string;
	observations: ObservationInput[];
	forecasts: ForecastInput[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP_RE =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,80}$/;
const UPLOAD_ID_RE = /^[A-Za-z0-9_-]{16,80}$/;

function fail(message: string): never {
	throw new Error(`Invalid snapshot: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(
	value: unknown,
	field: string,
	maxLength: number = LIMITS.text,
): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		fail(`${field} must be a non-empty string`);
	}
	const trimmed = value.trim();
	if (trimmed.length > maxLength) {
		fail(`${field} is too long (max ${maxLength})`);
	}
	return trimmed;
}

function finiteNumber(value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		fail(`${field} must be a finite number`);
	}
	return value;
}

export function isValidDateString(value: string): boolean {
	if (!DATE_RE.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return (
		!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
	);
}

export function isValidTimestamp(value: string): boolean {
	if (!TIMESTAMP_RE.test(value)) return false;
	if (!isValidDateString(value.slice(0, 10))) return false;
	return !Number.isNaN(Date.parse(value));
}

function dateString(value: unknown, field: string): string {
	const text = boundedString(value, field, 10);
	if (!isValidDateString(text)) fail(`${field} must be a valid YYYY-MM-DD`);
	return text;
}

function timestampString(value: unknown, field: string): string {
	const text = boundedString(value, field, 40);
	if (!isValidTimestamp(text)) fail(`${field} must be an ISO 8601 timestamp`);
	return text;
}

function nonNegativeInteger(value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
		fail(`${field} must be a non-negative integer`);
	}
	return value;
}

export function parseStartPayload(raw: unknown): SyncStartInput {
	if (!isRecord(raw)) fail("body must be a JSON object");
	if (raw.snapshot_version !== 1) fail("snapshot_version must be 1");
	const generatedAt = timestampString(raw.generated_at, "generated_at");
	const desktopId = boundedString(raw.desktop_id, "desktop_id");
	if (!Array.isArray(raw.series)) fail("series must be an array");
	if (raw.series.length === 0) fail("series must not be empty");
	if (raw.series.length > LIMITS.series) {
		fail(`too many series (max ${LIMITS.series})`);
	}
	if (!isRecord(raw.counts)) fail("counts must be an object");
	const observationsCount = nonNegativeInteger(
		raw.counts.observations,
		"counts.observations",
	);
	const forecastsCount = nonNegativeInteger(
		raw.counts.forecasts,
		"counts.forecasts",
	);
	if (observationsCount > LIMITS.observations) {
		fail(`too many observations (max ${LIMITS.observations})`);
	}
	if (forecastsCount > LIMITS.forecasts) {
		fail(`too many forecasts (max ${LIMITS.forecasts})`);
	}
	if (observationsCount === 0) fail("counts.observations must be positive");

	const seriesIds = new Set<string>();
	const series: SeriesInput[] = raw.series.map((item, index) => {
		const label = `series[${index}]`;
		if (!isRecord(item)) fail(`${label} must be an object`);
		const id = boundedString(item.id, `${label}.id`, 81);
		if (!ID_RE.test(id)) fail(`${label}.id has invalid characters`);
		if (seriesIds.has(id)) fail(`duplicate series id ${id}`);
		seriesIds.add(id);
		const lens = boundedString(item.lens, `${label}.lens`, 1);
		if (!LENSES.includes(lens as Lens)) fail(`${label}.lens must be A, B or C`);
		const frequency = boundedString(item.frequency, `${label}.frequency`, 16);
		if (!FREQUENCIES.includes(frequency as Frequency)) {
			fail(`${label}.frequency must be daily, monthly or quarterly`);
		}
		return {
			id,
			lens: lens as Lens,
			frequency: frequency as Frequency,
			title: boundedString(item.title, `${label}.title`),
			unit: boundedString(item.unit, `${label}.unit`, 80),
			source: boundedString(item.source, `${label}.source`),
			category:
				typeof item.category === "string" && item.category.trim()
					? boundedString(item.category, `${label}.category`)
					: "",
			updated_at: timestampString(item.updated_at, `${label}.updated_at`),
		};
	});

	const rawWatchlist = raw.sku_watchlist ?? [];
	if (!Array.isArray(rawWatchlist)) fail("sku_watchlist must be an array");
	if (rawWatchlist.length > 100) fail("too many sku_watchlist items (max 100)");
	const watchlistIds = new Set<string>();
	const sku_watchlist: SkuWatchlistInput[] = rawWatchlist.map((item, index) => {
		const label = `sku_watchlist[${index}]`;
		if (!isRecord(item)) fail(`${label} must be an object`);
		const id = boundedString(item.series_id, `${label}.series_id`, 81);
		if (!id.startsWith("c:sku:") || watchlistIds.has(id)) fail(`${label}.series_id is invalid or duplicate`);
		watchlistIds.add(id);
		return {
			series_id: id,
			title: boundedString(item.title, `${label}.title`),
			unit: boundedString(item.unit, `${label}.unit`, 80),
			url: boundedString(item.url, `${label}.url`, 1000),
			category: boundedString(item.category, `${label}.category`, 200),
		};
	});

	return {
		snapshot_version: 1,
		generated_at: generatedAt,
		desktop_id: desktopId,
		series,
		sku_watchlist,
		counts: { observations: observationsCount, forecasts: forecastsCount },
	};
}

export function parseChunkPayload(
	raw: unknown,
	knownSeries: ReadonlySet<string>,
): SyncChunkInput {
	if (!isRecord(raw)) fail("body must be a JSON object");
	const uploadId = boundedString(raw.upload_id, "upload_id", 80);
	if (!UPLOAD_ID_RE.test(uploadId)) fail("upload_id has invalid characters");
	const rawObservations = raw.observations ?? [];
	const rawForecasts = raw.forecasts ?? [];
	if (!Array.isArray(rawObservations)) fail("observations must be an array");
	if (!Array.isArray(rawForecasts)) fail("forecasts must be an array");
	if (rawObservations.length > CHUNK_LIMITS.observations) {
		fail(`too many observations in chunk (max ${CHUNK_LIMITS.observations})`);
	}
	if (rawForecasts.length > CHUNK_LIMITS.forecasts) {
		fail(`too many forecasts in chunk (max ${CHUNK_LIMITS.forecasts})`);
	}
	if (rawObservations.length + rawForecasts.length === 0) {
		fail("chunk must contain observations or forecasts");
	}

	const observationKeys = new Set<string>();
	const observations: ObservationInput[] = rawObservations.map(
		(item, index) => {
			const label = `observations[${index}]`;
			if (!isRecord(item)) fail(`${label} must be an object`);
			const seriesId = boundedString(item.series_id, `${label}.series_id`, 81);
			if (!knownSeries.has(seriesId)) {
				fail(`${label}.series_id references unknown series ${seriesId}`);
			}
			const ts = dateString(item.ts, `${label}.ts`);
			const key = `${seriesId}|${ts}`;
			if (observationKeys.has(key)) fail(`duplicate observation ${key}`);
			observationKeys.add(key);
			return {
				series_id: seriesId,
				ts,
				value: finiteNumber(item.value, `${label}.value`),
			};
		},
	);

	const forecastKeys = new Set<string>();
	const forecasts: ForecastInput[] = rawForecasts.map((item, index) => {
		const label = `forecasts[${index}]`;
		if (!isRecord(item)) fail(`${label} must be an object`);
		const seriesId = boundedString(item.series_id, `${label}.series_id`, 81);
		if (!knownSeries.has(seriesId)) {
			fail(`${label}.series_id references unknown series ${seriesId}`);
		}
		const ts = dateString(item.ts, `${label}.ts`);
		const key = `${seriesId}|${ts}`;
		if (forecastKeys.has(key)) fail(`duplicate forecast ${key}`);
		forecastKeys.add(key);
		if (
			typeof item.horizon !== "number" ||
			!Number.isInteger(item.horizon) ||
			item.horizon < 1 ||
			item.horizon > LIMITS.horizon
		) {
			fail(
				`${label}.horizon must be an integer between 1 and ${LIMITS.horizon}`,
			);
		}
		const forecast: Record<string, unknown> = {
			series_id: seriesId,
			ts,
			horizon: item.horizon,
			model: boundedString(item.model, `${label}.model`),
			generated_at: timestampString(item.generated_at, `${label}.generated_at`),
		};
		let previous = Number.NEGATIVE_INFINITY;
		for (const key of QUANTILE_KEYS) {
			const value = finiteNumber(item[key], `${label}.${key}`);
			if (value < previous) {
				fail(
					`${label}.${key} must be greater than or equal to the previous quantile`,
				);
			}
			previous = value;
			forecast[key] = value;
		}
		return forecast as unknown as ForecastInput;
	});

	return { upload_id: uploadId, observations, forecasts };
}

export function chunked<T>(items: T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}
