import { describe, expect, it } from "vitest";
import { cloudStateLabel, computeCloudState } from "./cloud";

describe("computeCloudState", () => {
	it("classifies offline, idle, stale, and online states", () => {
		expect(computeCloudState({ synced: false, offline: true }, null)).toBe(
			"offline",
		);
		expect(computeCloudState(null, "2026-12-19T18:00:00Z")).toBe("idle");
		expect(computeCloudState({ synced: false }, "2026-12-19T18:00:00Z")).toBe(
			"idle",
		);
		expect(
			computeCloudState(
				{
					synced: true,
					snapshot_generated_at: "2026-12-19T18:00:00Z",
				},
				"2026-12-19T18:05:00Z",
			),
		).toBe("stale");
		expect(
			computeCloudState(
				{
					synced: true,
					snapshot_generated_at: "2026-12-19T18:10:00Z",
				},
				"2026-12-19T18:05:00Z",
			),
		).toBe("online");
		expect(
			computeCloudState(
				{ synced: true, snapshot_generated_at: "2026-12-19T18:00:00Z" },
				"2026-12-19T18:00:00Z",
			),
		).toBe("online");
		expect(computeCloudState({ synced: true }, "2026-12-19T18:05:00Z")).toBe(
			"online",
		);
	});

	it("produces user-facing labels", () => {
		expect(cloudStateLabel("offline")).toBe("Worker offline");
		expect(cloudStateLabel("idle")).toBe("Cloud belum sinkron");
		expect(cloudStateLabel("stale")).toBe("Cloud perlu push");
		expect(cloudStateLabel("online")).toBe("Cloud tersinkron");
	});
});
