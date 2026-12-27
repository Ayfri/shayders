<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { ChevronDown, CircleQuestionMark, Link, RotateCcw, SlidersHorizontal } from '@lucide/svelte';
	import Button from '#components/ui/Button.svelte';
	import type { ShaderLanguage } from '#features/shaders/model/graphics-api.js';
	import SlidersHelp from '#features/shaders/tweaks/SlidersHelp.svelte';
	import type { Tweak } from '#features/shaders/tweaks/tweaks.js';

	interface Props {
		language: ShaderLanguage;
		onChange: (id: string, numbers: number[]) => void;
		/** Missing when the code no longer matches the published shader, a link couldn't find the same numbers. */
		onCopyLink?: () => Promise<void>;
		onReset: () => void;
		tweaks: Tweak[];
		values: Readonly<Record<string, number[]>>;
		viewOnly: boolean;
	}

	/** More would bury the useful ones, the rest is one click away. */
	const SHOWN_AT_FIRST = 8;

	let { language, onChange, onCopyLink, onReset, tweaks, values, viewOnly }: Props = $props();

	let copied = $state(false);
	let helpOpen = $state(false);
	/** On phones the panel takes its room from the picture and the code, authors open it when they need it. */
	let open = $state(untrack(() => viewOnly));
	let showAll = $state(false);

	const shown = $derived(showAll ? tweaks : tweaks.slice(0, Math.max(SHOWN_AT_FIRST, tweaks.filter(({ annotated }) => annotated).length)));
	const changed = $derived(Object.keys(values).length > 0);

	onMount(() => {
		if (matchMedia('(width >= 64rem)').matches) open = true;
	});

	function toHex(numbers: number[]): string {
		return `#${numbers.map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join('')}`;
	}

	function fromHex(hex: string): number[] {
		return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
	}

	async function copyLink() {
		await onCopyLink?.();
		copied = true;
		window.setTimeout(() => (copied = false), 2000);
	}
</script>

<!-- Over the picture when there is room, under it on phones where it would hide everything. -->
<section
	aria-label="Shader controls"
	class="flex max-h-[38svh] shrink-0 flex-col border-t border-border bg-panel text-sm wide:absolute wide:top-13 wide:right-3 wide:max-h-[calc(100%-8rem)] wide:w-64 wide:rounded-xl wide:border wide:bg-panel/90 wide:backdrop-blur-sm"
>
	<div class="flex shrink-0 items-center gap-2 px-4 py-2.5">
		<button onclick={() => (open = !open)} aria-expanded={open} class="flex min-w-0 flex-1 items-center gap-2 text-left font-semibold text-foreground">
			<SlidersHorizontal size={14} class="shrink-0 text-accent" />
			{viewOnly ? 'Play with it' : 'Sliders'}
			<ChevronDown size={14} class={['shrink-0 text-subtle transition-transform', !open && '-rotate-90']} />
		</button>
		{#if changed}
			<button onclick={onReset} class="flex items-center gap-1 text-xs text-muted transition-colors hover:text-foreground"><RotateCcw size={12} /> Reset</button>
		{/if}
		{#if !viewOnly}
			<button onclick={() => (helpOpen = true)} aria-label="How sliders work" title="How sliders work" class="text-subtle transition-colors hover:text-foreground"><CircleQuestionMark size={14} /></button>
		{/if}
	</div>

	{#if open}
		<div class="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pb-4">
			{#each shown as { id, kind, label, max, min, step, values: initial } (id)}
				{const numbers = $derived(values[id] ?? initial)}
				{#if kind === 'color'}
					<label class="flex items-center justify-between gap-3">
						<span class="truncate" title={label}>{label}</span>
						<input type="color" value={toHex(numbers)} oninput={(event) => onChange(id, fromHex(event.currentTarget.value))} class="h-6 w-10 shrink-0 cursor-pointer rounded border border-border bg-transparent" />
					</label>
				{:else}
					<label class="flex flex-col gap-1">
						<span class="flex justify-between gap-3">
							<span class="truncate" title={label}>{label}</span>
							<span class="font-mono text-xs text-muted">{Number(numbers[0].toPrecision(3))}</span>
						</span>
						<input type="range" {max} {min} {step} value={numbers[0]} oninput={(event) => onChange(id, [event.currentTarget.valueAsNumber])} class="w-full cursor-pointer accent-accent" />
					</label>
				{/if}
			{:else}
				<p class="text-xs leading-5 text-subtle">No number to change here yet.</p>
			{/each}

			{#if shown.length < tweaks.length}
				<button onclick={() => (showAll = true)} class="text-left text-xs text-muted transition-colors hover:text-foreground">Show {tweaks.length - shown.length} more</button>
			{/if}

			{#if onCopyLink && changed}
				<Button onclick={copyLink} variant="accent" size="sm"><Link size={12} /> <span aria-live="polite">{copied ? 'Link copied' : 'Copy link to my version'}</span></Button>
			{/if}
		</div>
	{/if}
</section>

{#if !viewOnly}
	<SlidersHelp {language} onClose={() => (helpOpen = false)} open={helpOpen} />
{/if}
