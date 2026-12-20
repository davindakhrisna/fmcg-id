import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import DataPage from "./DataPage.svelte";

function renderData(props: { bpsKeySaved?: boolean; isTauri?: boolean } = {}) {
	return render(DataPage, {
		props: {
			locale: "id",
			isTauri: props.isTauri ?? true,
			bpsKeySaved: props.bpsKeySaved ?? false,
			onOpenSettings: () => {},
			onRefreshData: () => {},
		},
	});
}

describe("DataPage", () => {
	it("renders five fetch sources including BPS", () => {
		const { body } = renderData({ bpsKeySaved: true });
		expect(body).toContain("Harga pangan Bank Indonesia");
		expect(body).toContain("Tren pencarian Google");
		expect(body).toContain("Saham, kurs, dan komoditas");
		expect(body).toContain("Laporan keuangan emiten");
		expect(body).toContain("Inflasi BPS");
		expect(body).not.toContain("Key belum diatur");
		expect(body.match(/>Ambil data<\/button>/g)?.length).toBe(5);
	});

	it("routes BPS to Settings when the API key is not saved", () => {
		const { body } = renderData({ bpsKeySaved: false });
		expect(body).toContain("Key belum diatur");
		expect(body).toContain("Buka Pengaturan");
		expect(body.match(/>Ambil data<\/button>/g)?.length).toBe(4);
	});

	it("renders CSV file picker and SKU form with list columns", () => {
		const { body } = renderData();
		expect(body).toContain("Pilih file");
		expect(body).toContain("Format file: kolom ts (YYYY-MM-DD) dan value");
		expect(body).toContain("Tambah SKU");
		expect(body).toContain("Nama SKU");
		expect(body).toContain("URL produk");
		expect(body).toContain("Kategori");
		expect(body).toContain("Satuan");
	});
});
