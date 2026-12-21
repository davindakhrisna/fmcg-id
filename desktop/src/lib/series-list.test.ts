import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import type { SeriesBundle } from "./data";
import SeriesList from "./SeriesList.svelte";
import type { SeriesMeta } from "./types";

const meta: SeriesMeta = {
	id: "c:sku:indomie-goreng-85g",
	lens: "C",
	frequency: "daily",
	title: "Indomie Goreng Spesial 85g",
	unit: "IDR/pcs",
	source: "Meta produk | www.tokopedia.com",
	category: "makanan & minuman",
	updated_at: "2026-12-21T04:12:49Z",
};

const bundle: SeriesBundle = {
	meta,
	observations: [{ ts: "2026-12-21", value: 4200 }],
	forecast: [],
};

describe("SeriesList", () => {
	it("shows the latest value and a point when only one observation exists", () => {
		const { body } = render(SeriesList, {
			props: {
				series: [meta],
				bundles: new Map([[meta.id, bundle]]),
				selectedId: meta.id,
				accent: "#ffb000",
				onSelect: () => {},
				locale: "id",
			},
		});
		expect(body).toContain("Indomie Goreng Spesial 85g");
		expect(body).toContain("Rp 4.200");
		expect(body).toContain("<circle");
	});
});
