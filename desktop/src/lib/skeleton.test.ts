import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import Skeleton from "./Skeleton.svelte";

describe("Skeleton", () => {
	it("renders the localized price workspace skeleton", () => {
		const { body } = render(Skeleton, {
			props: { variant: "price", locale: "id" },
		});
		expect(body).toContain('role="status"');
		expect(body).toContain('aria-label="Memuat data harga..."');
		expect(body).toContain("sk-rail");
		expect(body).toContain("sk-sheet");
		expect(body).toContain("sk-series-row");
	});

	it("renders English price and chart labels", () => {
		const price = render(Skeleton, {
			props: { variant: "price", locale: "en" },
		}).body;
		expect(price).toContain('aria-label="Loading price data..."');
		const chart = render(Skeleton, {
			props: { variant: "chart", locale: "en" },
		}).body;
		expect(chart).toContain('aria-label="Loading chart..."');
		expect(chart).toContain("sk-chart");
		expect(chart).not.toContain("sk-rail");
	});

	it("renders a distinct skeleton for each lazy view", () => {
		for (const [variant, label] of [
			["demand", "Memuat analisis permintaan..."],
			["analysis", "Memuat lintas seri..."],
			["data", "Memuat halaman data..."],
			["guide", "Memuat panduan..."],
			["settings", "Memuat pengaturan..."],
		] as const) {
			const { body } = render(Skeleton, {
				props: { variant, locale: "id" },
			});
			expect(body).toContain('role="status"');
			expect(body).toContain(`aria-label="${label}"`);
			expect(body).toContain("sk-stage");
			expect(body).toContain(label);
		}
	});
});
