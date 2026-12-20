import { describe, expect, it } from "vitest";
import { BACKEND_ERROR_PREFIX, localizeBackendError } from "./backend-error";
import { backendMessages } from "./backend-messages";

function token(code: string, params: Record<string, unknown> = {}): string {
	return `${BACKEND_ERROR_PREFIX}${JSON.stringify({ code, params })}`;
}

describe("backend error localization", () => {
	it("keeps Indonesian and English message keys in sync", () => {
		expect(Object.keys(backendMessages.en).sort()).toEqual(
			Object.keys(backendMessages.id).sort(),
		);
	});

	it("leaves plain messages unchanged", () => {
		expect(localizeBackendError("plain failure", "en")).toBe("plain failure");
	});

	it("translates structured errors with translated task labels", () => {
		const raw = token("busy", { task: "model_download" });
		expect(localizeBackendError(raw, "en")).toBe(
			"Model download is still running.",
		);
		expect(localizeBackendError(raw, "id")).toBe(
			"Proses Unduh model masih berjalan.",
		);
	});

	it("translates nested command labels and parameters", () => {
		const raw = token("sidecar.failed", {
			command: "CSV import",
			detail: "boom",
		});
		expect(localizeBackendError(raw, "en")).toBe("CSV import failed: boom");
		expect(localizeBackendError(raw, "id")).toBe(
			"Perintah impor CSV gagal: boom",
		);
		const model = token("model.sizeMismatch", {
			path: "/tmp/model.onnx",
			size: 10,
			expected: 99,
		});
		expect(localizeBackendError(model, "en")).toContain(
			"/tmp/model.onnx has the wrong size (10 != 99)",
		);
	});

	it("falls back without leaking the raw token for unknown codes", () => {
		const raw = token("unknown.code", { detail: "technical detail" });
		expect(localizeBackendError(raw, "en")).toBe(
			"Unexpected backend error (unknown.code). technical detail",
		);
		expect(localizeBackendError(token("unknown.code"), "id")).toBe(
			"Terjadi kesalahan backend (unknown.code).",
		);
	});
});
