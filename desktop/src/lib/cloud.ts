import { type Locale, t } from "./i18n";
import type { CloudStatus } from "./types";

export type CloudState = "online" | "offline" | "idle" | "stale";

export function computeCloudState(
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

export function cloudStateLabel(
	state: CloudState,
	locale: Locale = "id",
): string {
	return t(locale, `cloud.state.${state}`);
}
