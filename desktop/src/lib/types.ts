export type Frequency = "daily" | "monthly" | "quarterly";
export type Lens = "A" | "B" | "C";
export type QuantileKey =
	| "q10"
	| "q20"
	| "q30"
	| "q40"
	| "q50"
	| "q60"
	| "q70"
	| "q80"
	| "q90";

export interface SeriesMeta {
	id: string;
	lens: Lens;
	frequency: Frequency;
	title: string;
	unit: string;
	source: string;
	category: string;
	updated_at: string;
}

export interface Observation {
	series_id: string;
	ts: string;
	value: number;
}

export interface ForecastPoint extends Record<QuantileKey, number> {
	series_id: string;
	ts: string;
	horizon: number;
	model: string;
	generated_at: string;
}

export interface CalendarEvent {
	ts: string;
	kind: string;
	label: string;
}

export interface Dashboard {
	snapshot_version: number;
	generated_at: string;
	desktop_id: string;
	series: SeriesMeta[];
	observations: Observation[];
	forecasts: ForecastPoint[];
	events: CalendarEvent[];
}

export interface AppInfo {
	db_path: string;
	sync_url: string;
	model_path: string;
	model_present: boolean;
	desktop_id: string;
}

export interface CloudStatus {
	synced: boolean;
	desktop_id?: string;
	synced_at?: string;
	snapshot_generated_at?: string;
	series_count?: number;
	observation_count?: number;
	forecast_count?: number;
	forecasted_series_count?: number;
	model?: string | null;
	offline?: boolean;
}

export interface ForecastRun {
	series: number;
	points: number;
	model: string;
	model_path: string;
	generated_at: string;
	horizons: Record<string, number>;
	skipped?: Array<{
		series_id: string;
		reason: string;
		observations: number;
		required: number;
	}>;
}

export interface PushResult {
	ok: boolean;
	synced_at: string;
	series: number;
	observations: number;
	forecasts: number;
	model: string | null;
}
