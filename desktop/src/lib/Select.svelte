<script lang="ts">
export interface SelectOption {
	value: string;
	label: string;
}

let {
	value,
	options,
	onChange,
	ariaLabel,
	disabled = false,
	compact = false,
	width = undefined,
	class: className = "",
}: {
	value: string;
	options: SelectOption[];
	onChange: (value: string) => void;
	ariaLabel?: string;
	disabled?: boolean;
	compact?: boolean;
	width?: string;
	class?: string;
} = $props();

let open = $state(false);
let root = $state<HTMLDivElement | null>(null);
let activeIndex = $state(-1);

let selected = $derived(
	options.find((option) => option.value === value) ?? options[0],
);

function openMenu() {
	if (disabled || options.length === 0) return;
	open = true;
	activeIndex = Math.max(
		0,
		options.findIndex((option) => option.value === value),
	);
}

function closeMenu() {
	open = false;
}

function toggleMenu() {
	if (open) closeMenu();
	else openMenu();
}

function choose(option: SelectOption) {
	onChange(option.value);
	closeMenu();
}

function onKeydown(event: KeyboardEvent) {
	if (disabled) return;
	if (!open) {
		if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
			event.preventDefault();
			openMenu();
		}
		return;
	}
	switch (event.key) {
		case "Escape":
			event.preventDefault();
			closeMenu();
			break;
		case "ArrowDown":
			event.preventDefault();
			activeIndex = Math.min(options.length - 1, activeIndex + 1);
			break;
		case "ArrowUp":
			event.preventDefault();
			activeIndex = Math.max(0, activeIndex - 1);
			break;
		case "Home":
			event.preventDefault();
			activeIndex = 0;
			break;
		case "End":
			event.preventDefault();
			activeIndex = options.length - 1;
			break;
		case "Enter":
		case " ": {
			event.preventDefault();
			const option = options[activeIndex];
			if (option) choose(option);
			break;
		}
		case "Tab":
			closeMenu();
			break;
	}
}

$effect(() => {
	if (!open) return;
	const onPointerDown = (event: PointerEvent) => {
		const target = event.target;
		if (target instanceof Node && root && !root.contains(target)) {
			closeMenu();
		}
	};
	window.addEventListener("pointerdown", onPointerDown);
	return () => window.removeEventListener("pointerdown", onPointerDown);
});
</script>

<div
	bind:this={root}
	class={["select", { compact, open, disabled }, className]}
	style:width={width}
>
	<button
		type="button"
		class="select-trigger"
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-label={ariaLabel}
		{disabled}
		onclick={toggleMenu}
		onkeydown={onKeydown}
	>
		<span class="select-value">{selected?.label ?? ""}</span>
		<svg class="select-chevron" viewBox="0 0 10 6" aria-hidden="true">
			<path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4" />
		</svg>
	</button>
	{#if open}
		<div class="select-menu" role="listbox" aria-label={ariaLabel}>
			{#each options as option, index (option.value)}
				<button
					type="button"
					role="option"
					class={[
						"select-option",
						{
							active: index === activeIndex,
							selected: option.value === value,
						},
					]}
					aria-selected={option.value === value}
					tabindex="-1"
					onclick={() => choose(option)}
					onpointerenter={() => (activeIndex = index)}
				>
					{option.label}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.select {
		position: relative;
		display: inline-block;
		width: 100%;
		min-width: 0;
		font-family: var(--mono);
		font-size: 12px;
	}

	.select-trigger {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		width: 100%;
		height: 34px;
		padding: 0 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-control);
		background: var(--surface);
		color: var(--text);
		font: inherit;
		line-height: 1.3;
		text-align: left;
		transition:
			background-color 120ms ease,
			border-color 120ms ease,
			color 120ms ease;
	}

	.select.compact .select-trigger {
		height: 30px;
		padding: 0 8px;
		font-size: 11px;
	}

	.select-trigger:hover:not(:disabled) {
		border-color: #555555;
	}

	.select-trigger:focus-visible {
		border-color: var(--amber);
		outline: 2px solid var(--amber);
		outline-offset: 1px;
	}

	.select.open .select-trigger {
		border-color: var(--amber);
	}

	.select-trigger:disabled {
		border-color: var(--line);
		background: #141414;
		color: var(--faint);
		cursor: not-allowed;
	}

	.select-value {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.select-chevron {
		flex: none;
		width: 10px;
		height: 6px;
		color: var(--muted);
	}

	.select-menu {
		position: absolute;
		z-index: 40;
		top: calc(100% + 4px);
		left: 0;
		min-width: 100%;
		max-height: 260px;
		overflow-y: auto;
		padding: 4px 0;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-control);
		background: var(--surface-2);
	}

	.select-option {
		display: block;
		width: 100%;
		padding: 7px 10px;
		border: 0;
		border-left: 2px solid transparent;
		border-radius: 0;
		background: transparent;
		color: var(--text-2);
		font-family: var(--sans);
		font-size: 12.5px;
		line-height: 1.3;
		text-align: left;
		white-space: nowrap;
		transition:
			background-color 120ms ease,
			border-color 120ms ease,
			color 120ms ease;
	}

	.select-option.active,
	.select-option:hover {
		background: var(--hover);
		color: var(--text);
	}

	.select-option.selected {
		border-left-color: var(--amber);
		background: var(--amber-tint);
		color: var(--amber);
	}
</style>
