import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import SettingsPage from "./SettingsPage.svelte";
import type { AppInfo } from "./types";

function appInfo(overrides: Partial<AppInfo> = {}): AppInfo {
	return {
		version: "0.0.1",
		db_path: "/tmp/open-fmcg.duckdb",
		db_present: true,
		sync_url: "https://open-fmcg.demo.workers.dev",
		cloud_configured: true,
		mcp_url: "https://open-fmcg.demo.workers.dev/mcp",
		oauth_url: "https://open-fmcg.demo.workers.dev/oauth/authorize",
		owner_password: "owner-secret",
		account_id: "acc-1",
		database_id: "db-1",
		script_name: "open-fmcg",
		subdomain: "demo",
		api_token_saved: true,
		model_path: "/tmp/model.onnx",
		model_present: true,
		desktop_id: "desktop-test",
		sidecar_bundled: true,
		...overrides,
	};
}

function renderSettings(info: AppInfo | null) {
	return render(SettingsPage, {
		props: {
			locale: "id",
			appInfo: info,
			cloud: null,
			cloudState: "offline",
			busy: null,
			notice: null,
			error: null,
			cloudSetupResult: null,
			onSetupCloud: () => {},
			onRedeploy: () => {},
			onDisconnect: () => {},
			onPush: () => {},
			onDownloadModel: () => {},
		},
	});
}

describe("SettingsPage", () => {
	it("renders installation form when the Worker is not configured", () => {
		const { body } = renderSettings(appInfo({ cloud_configured: false }));
		expect(body).toContain("Pasang Worker, database D1");
		expect(body).toContain('type="password"');
		expect(body).toContain("Deploy Worker ke Cloudflare");
		expect(body).toContain("Belum terpasang");
	});

	it("renders connected service details and management actions when configured", () => {
		const { body } = renderSettings(appInfo());
		expect(body).toContain("https://open-fmcg.demo.workers.dev/mcp");
		expect(body).toContain(
			"https://open-fmcg.demo.workers.dev/oauth/authorize",
		);
		expect(body).toContain("owner-secret");
		expect(body).toContain("Deploy ulang Worker");
		expect(body).toContain("Putuskan Worker lokal");
		expect(body).not.toContain("Deploy Worker ke Cloudflare");
	});

	it("renders guide, update, and storage panels", () => {
		const { body } = renderSettings(appInfo());
		expect(body).toContain("Update aplikasi");
		expect(body).toContain("Cache dan penyimpanan");
		expect(body).not.toContain("SKU Watchlist");
		expect(body).toContain("Buka panduan lengkap");
	});

	it("renders the BPS API key form in Settings", () => {
		const { body } = renderSettings(appInfo({ bps_key_saved: true }));
		expect(body).toContain("BPS Web API key");
		expect(body).toContain("BPS API key");
		expect(body).toContain("Simpan BPS key");
		expect(body).toContain("Hapus BPS key");
	});

	it("renders local dev Worker metadata without dash placeholders", () => {
		const { body } = renderSettings(
			appInfo({
				sync_url: "http://127.0.0.1:8787",
				mcp_url: "http://127.0.0.1:8787/mcp",
				oauth_url: "http://127.0.0.1:8787/oauth/authorize",
				owner_password: "dev-owner",
				account_id: null,
				database_id: null,
				script_name: "open-fmcg",
				subdomain: "127.0.0.1:8787",
			}),
		);
		expect(body).toContain("open-fmcg");
		expect(body).toContain("127.0.0.1:8787");
		expect(body).toContain("Mode lokal (dev)");
		expect(body).toContain("D1 lokal (Wrangler)");
		expect(body).toContain("dev-owner");
	});

	it("renders model download action when the model is missing", () => {
		const { body } = renderSettings(
			appInfo({ model_present: false, model_path: "/tmp/missing.onnx" }),
		);
		expect(body).toContain("Belum diunduh");
		expect(body).toContain("Unduh model forecast");
	});
});
