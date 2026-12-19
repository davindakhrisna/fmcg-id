import { invoke } from "@tauri-apps/api/core";
import type {
	AppInfo,
	CloudStatus,
	Dashboard,
	ForecastRun,
	PushResult,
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

export async function runForecastSidecar(
	seriesIds?: string[],
): Promise<ForecastRun> {
	return invoke<ForecastRun>("run_forecast", { seriesIds: seriesIds ?? null });
}

export async function pushSnapshotToCloud(): Promise<PushResult> {
	return invoke<PushResult>("push_snapshot");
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
