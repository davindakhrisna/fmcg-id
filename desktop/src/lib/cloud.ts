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

export function cloudStateLabel(state: CloudState): string {
	if (state === "offline") return "Worker offline";
	if (state === "stale") return "Cloud perlu push";
	if (state === "online") return "Cloud tersinkron";
	return "Cloud belum sinkron";
}
