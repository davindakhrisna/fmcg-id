import type { CloudState } from "./cloud";
import type { AppInfo, CloudSetupResult } from "./types";

export function serviceStateKey(
	configured: boolean,
	cloudState: CloudState,
): string {
	if (!configured) return "settings.notConfigured";
	if (cloudState === "online") return "cloud.state.online";
	if (cloudState === "stale") return "cloud.state.stale";
	if (cloudState === "idle") return "cloud.state.idle";
	return "cloud.state.offline";
}

export function serviceStateClass(
	configured: boolean,
	cloudState: CloudState,
): string {
	return configured ? cloudState : "unconfigured";
}

export function resolveOwnerPassword(
	result: CloudSetupResult | null | undefined,
	info: AppInfo | null | undefined,
): string {
	return result?.owner_password ?? info?.owner_password ?? "-";
}

export function isLocalSyncUrl(url: string | null | undefined): boolean {
	if (!url) return false;
	return /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/.test(url);
}
