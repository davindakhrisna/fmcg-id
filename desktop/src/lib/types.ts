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
	calendar?: string;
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
	version: string;
	db_path: string;
	db_present: boolean;
	needs_migration?: boolean;
	sync_url: string;
	cloud_configured: boolean;
	mcp_url: string;
	oauth_url: string;
	owner_password?: string | null;
	account_id?: string | null;
	database_id?: string | null;
	script_name?: string | null;
	subdomain?: string | null;
	api_token_saved: boolean;
	bps_key_saved?: boolean;
	model_path: string;
	model_present: boolean;
	desktop_id: string;
	sidecar_bundled: boolean;
}

export interface AppUpdateInfo {
	current_version: string;
	latest_version: string;
	update_available: boolean;
	tag: string;
	release_name: string;
	release_url: string;
	published_at: string;
	notes: string;
	download_url?: string | null;
	download_name?: string | null;
}

export interface StorageUsageItem {
	id: string;
	bytes: number;
	files: number;
}

export interface StorageUsage {
	paths: {
		data_dir: string;
		database: string;
		model: string;
	};
	items: StorageUsageItem[];
	total_bytes: number;
}

export interface StorageCleanupResult {
	freed_bytes: number;
	removed_files: number;
	vacuum_freed_bytes: number;
	cleaned_at: string;
}

export interface CsvImportInput {
	series_id: string;
	lens: string;
	frequency: string;
	title: string;
	unit: string;
	source: string;
	category: string;
	calendar: string;
	content: string;
}

export interface DataIngestResult {
	source?: string;
	series?: number;
	observations?: number;
	failed?: number | string[];
	errors?: Array<{ ticker?: string; error?: string }>;
	[key: string]: unknown;
}

export interface SkuWatchlistItem {
	series_id: string;
	title: string;
	unit: string;
	url: string;
	category: string;
}

export interface SkuWatchlistResponse {
	path: string;
	items: SkuWatchlistItem[];
	added?: SkuWatchlistItem;
}

export interface CloudSetupResult {
	ok: boolean;
	sync_url: string;
	mcp_url: string;
	oauth_url: string;
	owner_password: string;
	account_id: string;
	database_id: string;
	script_name: string;
	subdomain: string;
}

export interface BootstrapResult {
	created: boolean;
	db_path: string;
}

export interface ModelDownloadStatus {
	downloading: boolean;
	bytes: number;
	total: number;
	model_path: string;
}

export interface ModelFetchResult {
	downloaded: boolean;
	model_path: string;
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
