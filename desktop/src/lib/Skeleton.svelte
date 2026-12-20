<script lang="ts">
import { type Locale, t } from "./i18n";

type Variant = "price" | "chart" | "demand" | "analysis" | "data" | "guide" | "settings";

let {
	variant,
	locale = "id",
}: {
	variant: Variant;
	locale?: Locale;
} = $props();

let label = $derived(t(locale, `loading.${variant}`));
</script>

{#if variant === "chart"}
	<div class="sk-chart" role="status" aria-live="polite" aria-label={label}>
		<div class="sk-chart-toolbar">
			<div class="sk-block sk-tab"></div>
			<div class="sk-block sk-tab narrow"></div>
			<div class="sk-block sk-tab narrow"></div>
			<div class="sk-block sk-tab narrow"></div>
		</div>
		<div class="sk-plot" aria-hidden="true">
			<span class="sk-rule"></span>
			<span class="sk-rule"></span>
			<span class="sk-rule"></span>
			<span class="sk-rule"></span>
			<div class="sk-series">
				<span class="sk-block sk-bar b1"></span>
				<span class="sk-block sk-bar b2"></span>
				<span class="sk-block sk-bar b3"></span>
				<span class="sk-block sk-bar b4"></span>
				<span class="sk-block sk-bar b5"></span>
				<span class="sk-block sk-bar b6"></span>
				<span class="sk-block sk-bar b7"></span>
				<span class="sk-block sk-bar b8"></span>
				<span class="sk-block sk-bar b9"></span>
				<span class="sk-block sk-bar b10"></span>
				<span class="sk-block sk-bar b11"></span>
				<span class="sk-block sk-bar b12"></span>
			</div>
		</div>
		<span class="sr-only">{label}</span>
	</div>
{:else if variant === "price"}
	<aside class="sk-rail" role="status" aria-live="polite" aria-label={label}>
		<div class="sk-lens-list" aria-hidden="true">
			<div class="sk-lens active">
				<span class="sk-block sk-square"></span>
				<span class="sk-block sk-line w60"></span>
				<span class="sk-block sk-line w24 right"></span>
			</div>
			<div class="sk-lens">
				<span class="sk-block sk-square"></span>
				<span class="sk-block sk-line w48"></span>
				<span class="sk-block sk-line w24 right"></span>
			</div>
			<div class="sk-lens">
				<span class="sk-block sk-square"></span>
				<span class="sk-block sk-line w54"></span>
				<span class="sk-block sk-line w24 right"></span>
			</div>
		</div>
		<div class="sk-series-list" aria-hidden="true">
			<div class="sk-block sk-line sk-group-label"></div>
			{#each [78, 62, 70, 55, 66] as width, index (index)}
				<div class={["sk-series-row", { selected: index === 0 }]}>
					<span class="sk-block sk-line" style={`width: ${width}%`}></span>
					<span class="sk-block sk-line sk-meta"></span>
					<span class="sk-block sk-spark"></span>
				</div>
			{/each}
			<div class="sk-block sk-line sk-group-label second"></div>
			{#each [68, 58, 72] as width, index (index)}
				<div class="sk-series-row">
					<span class="sk-block sk-line" style={`width: ${width}%`}></span>
					<span class="sk-block sk-line sk-meta"></span>
					<span class="sk-block sk-spark"></span>
				</div>
			{/each}
		</div>
		<span class="sr-only">{label}</span>
	</aside>
	<section class="sk-sheet" aria-hidden="true">
		<header class="sk-sheet-head">
			<div class="sk-sheet-copy">
				<span class="sk-block sk-line w36"></span>
				<span class="sk-block sk-title"></span>
				<span class="sk-block sk-line w52"></span>
			</div>
			<div class="sk-quote">
				<span class="sk-block sk-quote-value"></span>
				<span class="sk-block sk-line w40 right"></span>
				<span class="sk-block sk-line w32 right"></span>
			</div>
		</header>
		<div class="sk-inline-chart">
			<div class="sk-chart-toolbar">
				<div class="sk-block sk-tab"></div>
				<div class="sk-block sk-tab narrow"></div>
				<div class="sk-block sk-tab narrow"></div>
			</div>
			<div class="sk-plot">
				<span class="sk-rule"></span>
				<span class="sk-rule"></span>
				<span class="sk-rule"></span>
				<span class="sk-rule"></span>
			</div>
		</div>
		<div class="sk-lower">
			<div class="sk-panel">
				<span class="sk-block sk-line w34"></span>
				<span class="sk-block sk-panel-value"></span>
				<span class="sk-block sk-line w70"></span>
				<span class="sk-block sk-line w54"></span>
			</div>
			<div class="sk-panel">
				<span class="sk-block sk-line w30"></span>
				<span class="sk-block sk-panel-value"></span>
				<div class="sk-actions">
					<span class="sk-block sk-button"></span>
					<span class="sk-block sk-button"></span>
				</div>
			</div>
		</div>
	</section>
{:else}
	<div class="sk-stage" role="status" aria-live="polite" aria-label={label}>
		<div class="sk-stage-head" aria-hidden="true">
			<span class="sk-block sk-line w18"></span>
			<span class="sk-block sk-stage-title"></span>
			<span class="sk-block sk-line w42"></span>
		</div>
		<div class="sk-fact-row" aria-hidden="true">
			{#each [1, 2, 3, 4] as item (item)}
				<div class="sk-fact">
					<span class="sk-block sk-line w58"></span>
					<span class="sk-block sk-fact-value"></span>
					<span class="sk-block sk-line w78"></span>
				</div>
			{/each}
		</div>
		<div class="sk-stage-grid" aria-hidden="true">
			<div class="sk-panel large">
				<span class="sk-block sk-line w28"></span>
				<span class="sk-block sk-panel-value"></span>
				<span class="sk-block sk-line w64"></span>
				<span class="sk-block sk-line w46"></span>
				<span class="sk-block sk-line w58"></span>
				<span class="sk-block sk-line w36"></span>
			</div>
			<div class="sk-panel large">
				<span class="sk-block sk-line w24"></span>
				<div class="sk-table-head">
					<span class="sk-block sk-line w18"></span>
					<span class="sk-block sk-line w22"></span>
					<span class="sk-block sk-line w20"></span>
				</div>
				{#each [84, 72, 66, 78, 60] as width, index (index)}
					<div class="sk-table-row">
						<span class="sk-block sk-line" style={`width: ${width}%`}></span>
						<span class="sk-block sk-line w16 right"></span>
						<span class="sk-block sk-line w16 right"></span>
					</div>
				{/each}
			</div>
		</div>
		<div class="sk-table-card" aria-hidden="true">
			<div class="sk-table-head">
				<span class="sk-block sk-line w14"></span>
				<span class="sk-block sk-line w14"></span>
				<span class="sk-block sk-line w14"></span>
				<span class="sk-block sk-line w14"></span>
				<span class="sk-block sk-line w14"></span>
			</div>
			{#each [88, 74, 80, 68, 77, 62] as width, index (index)}
				<div class="sk-table-row">
					<span class="sk-block sk-line" style={`width: ${width}%`}></span>
					<span class="sk-block sk-line w12 right"></span>
					<span class="sk-block sk-line w12 right"></span>
					<span class="sk-block sk-line w12 right"></span>
					<span class="sk-block sk-line w12 right"></span>
				</div>
			{/each}
		</div>
		<span class="sr-only">{label}</span>
	</div>
{/if}

<style>
	.sk-block {
		display: block;
		background: var(--surface-2);
		border: 1px solid var(--line);
		animation: sk-pulse 1.4s ease-in-out infinite;
	}

	.sk-line {
		height: 10px;
	}

	.sk-line.w12 {
		width: 12%;
	}
	.sk-line.w14 {
		width: 14%;
	}
	.sk-line.w16 {
		width: 16%;
	}
	.sk-line.w18 {
		width: 18%;
	}
	.sk-line.w20 {
		width: 20%;
	}
	.sk-line.w22 {
		width: 22%;
	}
	.sk-line.w24 {
		width: 24%;
	}
	.sk-line.w28 {
		width: 28%;
	}
	.sk-line.w30 {
		width: 30%;
	}
	.sk-line.w32 {
		width: 32%;
	}
	.sk-line.w34 {
		width: 34%;
	}
	.sk-line.w36 {
		width: 36%;
	}
	.sk-line.w40 {
		width: 40%;
	}
	.sk-line.w42 {
		width: 42%;
	}
	.sk-line.w46 {
		width: 46%;
	}
	.sk-line.w48 {
		width: 48%;
	}
	.sk-line.w52 {
		width: 52%;
	}
	.sk-line.w54 {
		width: 54%;
	}
	.sk-line.w58 {
		width: 58%;
	}
	.sk-line.w60 {
		width: 60%;
	}
	.sk-line.w64 {
		width: 64%;
	}
	.sk-line.w70 {
		width: 70%;
	}
	.sk-line.w78 {
		width: 78%;
	}

	.right {
		margin-left: auto;
	}

	.sk-rail {
		min-height: 0;
		display: flex;
		flex-direction: column;
		border-right: 1px solid var(--line);
		background: var(--surface);
		overflow: hidden;
	}

	.sk-lens-list {
		border-bottom: 1px solid var(--line);
	}

	.sk-lens {
		display: grid;
		grid-template-columns: 16px minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		min-height: 40px;
		padding: 0 14px 0 12px;
		border-left: 2px solid transparent;
		border-top: 1px solid transparent;
	}

	.sk-lens + .sk-lens {
		border-top-color: var(--line-soft);
	}

	.sk-lens.active {
		border-left-color: var(--amber);
		background: var(--amber-tint);
	}

	.sk-square {
		width: 10px;
		height: 10px;
	}

	.sk-series-list {
		display: flex;
		flex-direction: column;
		padding-top: 12px;
	}

	.sk-group-label {
		width: 38%;
		margin: 0 12px 10px;
	}

	.sk-group-label.second {
		margin-top: 18px;
	}

	.sk-series-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 64px 48px;
		align-items: center;
		gap: 10px;
		padding: 12px 12px;
		border-left: 2px solid transparent;
		border-bottom: 1px solid var(--line-soft);
	}

	.sk-series-row.selected {
		border-left-color: var(--amber);
		background: var(--amber-tint);
	}

	.sk-meta {
		width: 100%;
		height: 8px;
	}

	.sk-spark {
		width: 48px;
		height: 16px;
	}

	.sk-sheet {
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		background: var(--ink);
		overflow: hidden;
	}

	.sk-sheet-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 24px;
		padding: 20px 24px;
		border-bottom: 1px solid var(--line);
	}

	.sk-sheet-copy,
	.sk-quote {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.sk-sheet-copy {
		flex: 1;
		max-width: 520px;
	}

	.sk-quote {
		flex: 0 0 190px;
		align-items: flex-end;
	}

	.sk-title {
		width: 72%;
		height: 24px;
	}

	.sk-quote-value {
		width: 82%;
		height: 30px;
	}

	.sk-inline-chart {
		display: flex;
		flex-direction: column;
		padding: 4px 24px 14px;
		border-bottom: 1px solid var(--line);
	}

	.sk-chart {
		display: flex;
		flex-direction: column;
		padding: 4px 24px 14px;
		border-bottom: 1px solid var(--line);
	}

	.sk-chart-toolbar {
		display: flex;
		align-items: flex-end;
		gap: 18px;
		height: 35px;
		padding-bottom: 8px;
		border-bottom: 1px solid var(--line);
	}

	.sk-tab {
		width: 42px;
		height: 12px;
	}

	.sk-tab.narrow {
		width: 30px;
	}

	.sk-plot {
		position: relative;
		height: 340px;
		margin-top: 10px;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		overflow: hidden;
	}

	.sk-rule {
		display: block;
		height: 1px;
		background: var(--line);
		opacity: 0.55;
	}

	.sk-series {
		position: absolute;
		inset: 14px 4px 22px;
		display: flex;
		align-items: flex-end;
		gap: 8px;
		opacity: 0.5;
	}

	.sk-bar {
		flex: 1;
		background: var(--surface-2);
		border: 0;
		border-top: 2px solid var(--line-strong);
		animation: none;
	}

	.sk-bar.b1 {
		height: 32%;
	}
	.sk-bar.b2 {
		height: 43%;
	}
	.sk-bar.b3 {
		height: 39%;
	}
	.sk-bar.b4 {
		height: 54%;
	}
	.sk-bar.b5 {
		height: 48%;
	}
	.sk-bar.b6 {
		height: 62%;
	}
	.sk-bar.b7 {
		height: 58%;
	}
	.sk-bar.b8 {
		height: 71%;
	}
	.sk-bar.b9 {
		height: 65%;
	}
	.sk-bar.b10 {
		height: 77%;
	}
	.sk-bar.b11 {
		height: 72%;
	}
	.sk-bar.b12 {
		height: 84%;
	}

	.sk-lower {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		flex: 1;
	}

	.sk-panel {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 20px 24px;
		min-width: 0;
	}

	.sk-panel + .sk-panel {
		border-left: 1px solid var(--line);
	}

	.sk-panel-value {
		width: 44%;
		height: 26px;
		margin: 4px 0;
	}

	.sk-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 4px;
	}

	.sk-button {
		width: 112px;
		height: 30px;
	}

	.sk-stage {
		min-height: 100%;
		padding: 24px;
	}

	.sk-stage-head {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-bottom: 20px;
		border-bottom: 1px solid var(--line);
	}

	.sk-stage-title {
		width: min(420px, 64%);
		height: 26px;
	}

	.sk-fact-row {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		border-bottom: 1px solid var(--line);
	}

	.sk-fact {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 16px 20px;
		border-right: 1px solid var(--line);
	}

	.sk-fact:first-child {
		padding-left: 0;
	}

	.sk-fact:last-child {
		border-right: 0;
	}

	.sk-fact-value {
		width: 58%;
		height: 24px;
	}

	.sk-stage-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		border-bottom: 1px solid var(--line);
	}

	.sk-stage-grid .sk-panel:first-child {
		padding-left: 0;
	}

	.sk-stage-grid .sk-panel:last-child {
		padding-right: 0;
	}

	.sk-table-head,
	.sk-table-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.sk-table-head {
		padding-bottom: 8px;
		border-bottom: 1px solid var(--line);
		margin-bottom: 2px;
	}

	.sk-table-row {
		min-height: 34px;
		border-bottom: 1px solid var(--line-soft);
	}

	.sk-table-card {
		padding: 20px 0;
	}

	@keyframes sk-pulse {
		0%,
		100% {
			opacity: 0.45;
		}
		50% {
			opacity: 0.9;
		}
	}

	@media (max-width: 1200px) {
		.sk-lower {
			grid-template-columns: minmax(0, 1fr);
		}

		.sk-panel + .sk-panel {
			border-left: 0;
			border-top: 1px solid var(--line);
		}
	}

	@media (max-width: 900px) {
		.sk-sheet-head {
			flex-direction: column;
			gap: 16px;
			padding: 16px;
		}

		.sk-quote {
			flex: none;
			width: 100%;
			align-items: flex-start;
		}

		.sk-inline-chart,
		.sk-chart {
			padding: 4px 16px 12px;
		}

		.sk-plot {
			height: 280px;
		}

		.sk-panel {
			padding: 16px;
		}

		.sk-stage {
			padding: 16px;
		}

		.sk-fact-row {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.sk-fact:nth-child(2) {
			border-right: 0;
		}

		.sk-fact:nth-child(1),
		.sk-fact:nth-child(2) {
			border-bottom: 1px solid var(--line);
		}

		.sk-fact:nth-child(3) {
			padding-left: 0;
		}

		.sk-stage-grid {
			grid-template-columns: minmax(0, 1fr);
		}

		.sk-stage-grid .sk-panel + .sk-panel {
			border-left: 0;
			border-top: 1px solid var(--line);
			padding-left: 0;
		}
	}

	@media (max-width: 560px) {
		.sk-stage-grid,
		.sk-fact-row {
			grid-template-columns: minmax(0, 1fr);
		}

		.sk-fact,
		.sk-fact:first-child,
		.sk-fact:nth-child(3) {
			padding-left: 0;
			border-right: 0;
			border-bottom: 1px solid var(--line);
		}

		.sk-stage-grid .sk-panel:last-child {
			padding-right: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.sk-block {
			animation: none;
			opacity: 0.72;
		}
	}
</style>
