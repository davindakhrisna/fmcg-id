import { invoke } from "@tauri-apps/api/core";
import type {
	AppInfo,
	AppUpdateInfo,
	BootstrapResult,
	CloudSetupResult,
	CloudStatus,
	CsvImportInput,
	DataIngestResult,
	Dashboard,
	ForecastRun,
	ModelDownloadStatus,
	ModelFetchResult,
	PushResult,
	SkuWatchlistResponse,
	StorageCleanupResult,
	StorageUsage,
} from "./types";

export const isTauriRuntime =
	typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function loadDashboard(): Promise<Dashboard> {
	if (isTauriRuntime) return invoke<Dashboard>("get_dashboard");
	const response = await fetch("/dashboard.json", {
		signal: AbortSignal.timeout(10_000),
	});
	if (!response.ok) {
		throw new Error(`dashboard.json belum tersedia (HTTP ${response.status})`);
	}
	return (await response.json()) as Dashboard;
}

export async function loadAppInfo(): Promise<AppInfo | null> {
	if (!isTauriRuntime) return null;
	return invoke<AppInfo>("get_app_info");
}

export async function bootstrapLocalData(): Promise<BootstrapResult> {
	return invoke<BootstrapResult>("bootstrap_data");
}

export async function saveBpsApiKey(apiKey: string): Promise<void> {
	await invoke("save_bps_api_key", { apiKey });
}

export async function clearBpsApiKey(): Promise<void> {
	await invoke("clear_bps_api_key");
}

export async function openExternalUrl(url: string): Promise<boolean> {
	if (isTauriRuntime) {
		await invoke<void>("open_url", { url });
		return true;
	}
	if (typeof window !== "undefined") {
		return window.open(url, "_blank", "noopener,noreferrer") !== null;
	}
	return false;
}

export async function downloadModel(): Promise<ModelFetchResult> {
	return invoke<ModelFetchResult>("fetch_model");
}

export async function fetchModelDownloadStatus(): Promise<ModelDownloadStatus | null> {
	if (!isTauriRuntime) return null;
	return invoke<ModelDownloadStatus>("get_model_download_status");
}

export async function provisionCloudWorker(
	apiToken: string,
	accountId?: string,
	subdomain?: string,
): Promise<CloudSetupResult> {
	return invoke<CloudSetupResult>("cloud_setup", {
		apiToken,
		accountId: accountId?.trim() || null,
		subdomain: subdomain?.trim() || null,
	});
}

export async function redeployCloudWorker(): Promise<CloudSetupResult> {
	return invoke<CloudSetupResult>("cloud_redeploy");
}

export async function disconnectCloudWorker(): Promise<void> {
	return invoke<void>("cloud_disconnect");
}

export async function runForecastSidecar(
	seriesIds?: string[],
): Promise<ForecastRun> {
	return invoke<ForecastRun>("run_forecast", { seriesIds: seriesIds ?? null });
}

export async function pushSnapshotToCloud(): Promise<PushResult> {
	return invoke<PushResult>("push_snapshot");
}

export async function saveExportFile(
	filename: string,
	content: string,
): Promise<string> {
	if (isTauriRuntime) {
		return invoke<string>("save_export", { filename, content });
	}
	const mime = filename.endsWith(".json")
		? "application/json;charset=utf-8"
		: "text/csv;charset=utf-8";
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename;
	anchor.style.display = "none";
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
	return filename;
}

export interface DashboardCsvExportResult {
	path: string;
	rows: number;
}

export async function exportDashboardCsv(
	kind: "observations" | "forecasts",
	filename: string,
	delimiter: "," | ";",
): Promise<DashboardCsvExportResult> {
	return invoke<DashboardCsvExportResult>("export_dashboard_csv", {
		kind,
		filename,
		delimiter,
	});
}

export async function fetchCloudStatus(): Promise<CloudStatus> {
	if (isTauriRuntime) {
		try {
			return await invoke<CloudStatus>("get_cloud_status");
		} catch {
			return { synced: false, offline: true };
		}
	}
	try {
		const response = await fetch("/api/status", {
			headers: { Accept: "application/json" },
			signal: AbortSignal.timeout(5_000),
		});
		if (!response.ok) return { synced: false, offline: true };
		return (await response.json()) as CloudStatus;
	} catch {
		return { synced: false, offline: true };
	}
}

export async function checkAppUpdate(): Promise<AppUpdateInfo> {
	return invoke<AppUpdateInfo>("check_app_update");
}

export async function getStorageUsage(): Promise<StorageUsage> {
	return invoke<StorageUsage>("get_storage_usage");
}

export async function cleanStorage(
	targets: string[],
): Promise<StorageCleanupResult> {
	return invoke<StorageCleanupResult>("clean_storage", { targets });
}

export async function getSkuWatchlist(): Promise<SkuWatchlistResponse> {
	return invoke<SkuWatchlistResponse>("get_sku_watchlist");
}

export async function addSkuWatchlistItem(input: {
	title: string;
	url: string;
	unit: string;
	category: string;
}): Promise<SkuWatchlistResponse> {
	return invoke<SkuWatchlistResponse>("add_sku_watchlist_item", input);
}

export async function removeSkuWatchlistItem(
	seriesId: string,
): Promise<SkuWatchlistResponse> {
	return invoke<SkuWatchlistResponse>("remove_sku_watchlist_item", {
		seriesId,
	});
}

export async function resetSkuWatchlist(): Promise<SkuWatchlistResponse> {
	return invoke<SkuWatchlistResponse>("reset_sku_watchlist");
}

export async function ingestSkuWatchlist(): Promise<Record<string, unknown>> {
	return invoke<Record<string, unknown>>("ingest_sku_watchlist");
}

export async function runDataIngest(task: "pihps" | "trends" | "yahoo" | "financials" | "bps"): Promise<DataIngestResult> {
	return invoke<DataIngestResult>("run_data_ingest", { task });
}

export async function importCsvData(request: CsvImportInput): Promise<DataIngestResult> {
	return invoke<DataIngestResult>("import_csv_data", { request });
}

export async function pullRemoteSkuWatchlist(): Promise<{ added: number; total: number }> {
	return invoke<{ added: number; total: number }>("pull_remote_sku_watchlist");
}
