import { isLocalSyncUrl } from "./settings";
import { describe, expect, it } from "vitest";
import { t } from "./i18n";
import {
	resolveOwnerPassword,
	serviceStateClass,
	serviceStateKey,
} from "./settings";
import type { AppInfo, CloudSetupResult } from "./types";

function appInfo(overrides: Partial<AppInfo> = {}): AppInfo {
	return {
		version: "0.0.1",
		db_path: "/tmp/open-fmcg.duckdb",
		db_present: true,
		sync_url: "http://127.0.0.1:8787",
		cloud_configured: true,
		mcp_url: "http://127.0.0.1:8787/mcp",
		oauth_url: "http://127.0.0.1:8787/oauth/authorize",
		owner_password: "owner-from-info",
		account_id: "acc-1",
		database_id: "db-1",
		script_name: "open-fmcg",
		subdomain: "open-fmcg",
		api_token_saved: true,
		model_path: "/tmp/model.onnx",
		model_present: true,
		desktop_id: "desktop-test",
		sidecar_bundled: true,
		...overrides,
	};
}

describe("settings service state helpers", () => {
	it("maps unconfigured and each cloud state to translated keys", () => {
		const cases: Array<
			[boolean, "online" | "offline" | "idle" | "stale", string]
		> = [
			[false, "online", "settings.notConfigured"],
			[true, "online", "cloud.state.online"],
			[true, "offline", "cloud.state.offline"],
			[true, "idle", "cloud.state.idle"],
			[true, "stale", "cloud.state.stale"],
		];
		for (const [configured, state, key] of cases) {
			expect(serviceStateKey(configured, state)).toBe(key);
			expect(t("id", key)).not.toBe(key);
			expect(t("en", key)).not.toBe(key);
		}
	});

	it("uses unconfigured style class only when service is not connected", () => {
		expect(serviceStateClass(false, "online")).toBe("unconfigured");
		expect(serviceStateClass(true, "online")).toBe("online");
		expect(serviceStateClass(true, "stale")).toBe("stale");
	});

	it("prefers latest setup result password then stored app password", () => {
		const result = {
			owner_password: "owner-from-result",
		} as CloudSetupResult;
		expect(resolveOwnerPassword(result, appInfo())).toBe("owner-from-result");
		expect(resolveOwnerPassword(null, appInfo())).toBe("owner-from-info");
		expect(resolveOwnerPassword(null, appInfo({ owner_password: null }))).toBe(
			"-",
		);
		expect(resolveOwnerPassword(null, null)).toBe("-");
	});
});


describe("isLocalSyncUrl", () => {
	it("detects local Wrangler dev URLs only", () => {
		expect(isLocalSyncUrl("http://127.0.0.1:8787")).toBe(true);
		expect(isLocalSyncUrl("http://localhost:8787")).toBe(true);
		expect(isLocalSyncUrl("http://[::1]:8787")).toBe(true);
		expect(isLocalSyncUrl("https://open-fmcg.arpeggio-gns.workers.dev")).toBe(false);
		expect(isLocalSyncUrl(null)).toBe(false);
	});
});
