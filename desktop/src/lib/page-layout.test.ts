import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function pageSource(name: string): string {
	return readFileSync(
		fileURLToPath(new URL(`./${name}`, import.meta.url)),
		"utf8",
	);
}

describe("page layout contracts", () => {
	it("keeps Data, Settings, Guide, and analysis pages on the same 1280px sheet", () => {
		for (const file of [
			"DataPage.svelte",
			"SettingsPage.svelte",
			"GuidePage.svelte",
			"DemandBoard.svelte",
			"AnalysisBoard.svelte",
		]) {
			const source = pageSource(file);
			expect(source).toContain("max-width: 1280px;");
			expect(source).not.toContain("max-width: 1520px;");
			expect(source).not.toContain("max-width: 1360px;");
		}
	});

	it("keeps the Settings runtime action out of the fact-row grid", () => {
		const source = pageSource("SettingsPage.svelte");
		expect(source).toContain(".runtime-facts > div:not(.runtime-action)");
		expect(source).toContain(".runtime-action .btn {");
		expect(source).toContain("white-space: normal;");
	});
});
