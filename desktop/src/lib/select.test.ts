import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import Select from "./Select.svelte";

describe("Select", () => {
	it("renders a closed custom listbox trigger with the selected label", () => {
		const { body } = render(Select, {
			props: {
				value: "b",
				options: [
					{ value: "a", label: "Alpha" },
					{ value: "b", label: "Beta" },
				],
				onChange: () => {},
				ariaLabel: "Filter lensa",
			},
		});
		expect(body).toContain('aria-haspopup="listbox"');
		expect(body).toContain('aria-expanded="false"');
		expect(body).toContain('aria-label="Filter lensa"');
		expect(body).toContain("Beta");
		expect(body).not.toContain("Alpha");
	});

	it("renders compact width and disabled state", () => {
		const { body } = render(Select, {
			props: {
				value: ",",
				options: [{ value: ",", label: "Comma" }],
				onChange: () => {},
				compact: true,
				disabled: true,
				width: "52px",
			},
		});
		expect(body).toContain("select compact disabled");
		expect(body).toContain("width: 52px");
		expect(body).toContain("disabled");
	});
});
