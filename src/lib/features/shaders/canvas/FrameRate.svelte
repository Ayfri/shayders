<script lang="ts">
	import { CircleCheck, Gauge, Pause, TriangleAlert, Turtle, X } from '@lucide/svelte';
	import { type Diagnosis, type FrameStats, type FrameSummary, type Grade, HISTORY_MS } from '#features/shaders/canvas/frame-stats.js';
	import { editorSettings, RENDER_QUALITIES, renderPixelRatio } from '#features/shaders/editor/editor-settings.svelte.js';
	import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';

	interface Props {
		/** Name the passes of the GPU times. */
		buffers: ShaderBuffer[];
		buildTime: number;
		isRecording: boolean;
		/** Canvas size as the shader inputs show it. */
		resolution: string | undefined;
		stats: FrameStats;
	}

	let { buffers, buildTime, isRecording, resolution, stats }: Props = $props();

	/** Fast enough to follow, slow enough to read. */
	const REFRESH_MS = 500;
	const GRAPH_WIDTH = 100;
	const GRAPH_HEIGHT = 40;
	const GRADES = {
		good: { color: 'text-green-400', icon: CircleCheck, word: 'smooth' },
		slow: { color: 'text-red-400', icon: Turtle, word: 'slow' },
		uneven: { color: 'text-amber-400', icon: TriangleAlert, word: 'uneven' },
	} satisfies Record<Grade, { color: string; icon: typeof Gauge; word: string }>;

	const id = $props.id();
	let button: HTMLButtonElement;
	let panel: HTMLDivElement;
	let open = $state(false);
	let summary = $state.raw<FrameSummary>();
	let frames = $state.raw<[age: number, duration: number][]>([]);

	const counter = $derived.by(() => {
		if (summary?.idle) return { color: 'text-white/70', icon: Pause, text: 'idle', word: 'not redrawing' };
		const text = `${summary?.fps ? Math.round(summary.fps) : '...'} fps`;
		return summary?.grade ? { ...GRADES[summary.grade], text } : { color: 'text-white/70', icon: Gauge, text, word: summary?.fps ? 'measured' : 'measuring' };
	});

	const graph = $derived.by(() => {
		const interval = summary?.screenHz ? 1000 / summary.screenHz : null;
		/** Room for twice the screen's frame time, so one missed refresh shows without filling the graph. */
		const top = Math.max(interval ? interval * 2 : 1000 / 30, ...frames.map(([, duration]) => duration));
		const y = (duration: number) => GRAPH_HEIGHT - (duration / top) * GRAPH_HEIGHT;
		return {
			line: interval && y(interval),
			points: frames.map(([age, duration]) => `${(GRAPH_WIDTH * (1 - age / HISTORY_MS)).toFixed(1)},${y(duration).toFixed(1)}`).join(' '),
			top,
		};
	});

	function refresh(): void {
		const now = performance.now();
		summary = stats.summary(now);
		if (open) frames = stats.history(now);
	}

	function toggle(event: ToggleEvent): void {
		open = event.newState === 'open';
		stats.timing = open;
	}

	/** The panel stays open while the shader is played, so Escape is handled here. A captured mouse and a dialog take it first. */
	function closeOnEscape(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || !open || document.pointerLockElement || (event.target as Element).closest('dialog')) return;
		panel.hidePopover();
		button.focus();
	}

	/** Going fullscreen puts the picture above the open panel, showing it again puts it back on top. */
	function raise(): void {
		if (!open) return;
		panel.hidePopover();
		panel.showPopover();
	}

	function formatMs(ms: number): string {
		return ms < 0.1 ? '<0.1 ms' : `${ms.toFixed(1)} ms`;
	}

	function passName(passId: string): string {
		return buffers.find((buffer) => buffer.id === passId)?.label ?? passId;
	}

	function explain(diagnosis: Diagnosis, passCount: number): string {
		switch (diagnosis.kind) {
			case 'gpu':
				return passCount > 1
					? `Your graphics card is the limit: ${passName(diagnosis.pass)} takes ${Math.round(diagnosis.share * 100)}% of the frame.`
					: `Your graphics card is the limit: each frame keeps it busy for ${formatMs(diagnosis.ms)}.`;
			case 'screen':
				return `Runs at your screen's ${diagnosis.hz} Hz.`;
			case 'uneven':
				return `Uneven: most frames are on time, but ${diagnosis.stutters} were late in the last ${HISTORY_MS / 1000} seconds.`;
			case 'processor':
				return `The processor or the browser is the limit: frames are late, yet the graphics card only needs ${formatMs(diagnosis.gpuMs)} for each.`;
			case 'unclear':
				return `Frames are late, but the graphics card needs ${formatMs(diagnosis.gpuMs)} for each, not enough to say it's the cause.`;
			case 'noTimer':
				return `Frames are late. This browser can't time the graphics card, so the cause is unknown.`;
			case 'noScreenRate':
				return `Your screen's rate isn't known yet, so there's no telling what limits the frame rate.`;
			case 'measuring':
				return 'Measuring...';
			case 'still':
				return `This picture only redraws when something changes, so there's no speed to judge.`;
		}
	}

	$effect(() => {
		refresh();
		const timer = window.setInterval(refresh, REFRESH_MS);
		return () => window.clearInterval(timer);
	});
</script>

<svelte:document onfullscreenchange={raise} onkeydown={closeOnEscape} />

<button
	bind:this={button}
	popovertarget={id}
	class="flex w-21 items-center justify-end gap-1 rounded p-1.5 font-mono text-11 whitespace-nowrap tabular-nums transition-colors hover:bg-white/15 pointer-coarse:p-2.5 pointer-coarse:w-23"
	title="Frame rate: {counter.word}. Click for details"
	aria-label="Frame rate {counter.text}, {counter.word}. Show details"
>
	<counter.icon size={12} class={['shrink-0', counter.color]} />
	<span class={counter.color}>{counter.text}</span>
</button>

<div bind:this={panel} {id} popover="manual" ontoggle={toggle} role="dialog" aria-label="Frame rate details" class="w-72 overflow-y-auto rounded-lg border border-border bg-surface p-3 text-left font-normal text-foreground shadow-2xl">
	{#if open && summary}
		<div class="flex items-center justify-between gap-2">
			<h2 class="flex items-center gap-1.5 text-sm font-semibold">
				<counter.icon size={14} class={counter.color} />
				{counter.text}
				<span class="font-normal text-muted">{counter.word}</span>
			</h2>
			<button popovertarget={id} popovertargetaction="hide" class="-m-1 rounded p-1.5 text-subtle transition-colors hover:bg-panel hover:text-foreground" aria-label="Close">
				<X size={14} />
			</button>
		</div>

		{#if summary.idle}
			<p class="mt-2 leading-relaxed">The picture isn't changing, so it isn't redrawn and there's nothing to measure.</p>
		{:else}
			<p class="mt-2 leading-relaxed">{explain(summary.diagnosis, summary.passes.length)}</p>
			{#if summary.diagnosis.kind === 'gpu' && !isRecording}
				{const lower = $derived(RENDER_QUALITIES.find(([value]) => renderPixelRatio(value) < renderPixelRatio(editorSettings.renderQuality)))}
				{#if lower}
					<button onclick={() => (editorSettings.renderQuality = lower[0])} class="mt-2 rounded-md bg-accent px-2.5 py-1.5 font-medium text-background transition-colors hover:bg-accent-light">
						Lower quality to {lower[1]}
					</button>
				{/if}
			{/if}

			<figure class="mt-3">
				<figcaption class="flex justify-between text-11 text-muted">
					<span>Time per frame</span>
					<span class="tabular-nums">{summary.screenHz ? `dashed: ${summary.screenHz} Hz, ${formatMs(1000 / summary.screenHz)}` : 'screen rate unknown'}</span>
				</figcaption>
				<div class="relative mt-1 rounded bg-background">
					<svg viewBox="0 0 {GRAPH_WIDTH} {GRAPH_HEIGHT}" preserveAspectRatio="none" class="block h-16 w-full" role="img" aria-label="Time of each frame over the last {HISTORY_MS / 1000} seconds">
						{#if graph.line}
							<line x1="0" x2={GRAPH_WIDTH} y1={graph.line} y2={graph.line} class="stroke-muted" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" />
						{/if}
						<polyline points={graph.points} fill="none" class="stroke-accent" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
					</svg>
					<span class="absolute top-0.5 left-0.5 rounded bg-background/80 px-0.5 text-10 text-subtle tabular-nums">{formatMs(graph.top)}</span>
				</div>
			</figure>

			<dl class="mt-2 grid grid-cols-3 gap-2">
				{#each [['Average', summary.average ? `${Math.round(summary.average)} fps` : '...'], ['Slowest 1%', summary.slowest ? `${Math.round(summary.slowest)} fps` : '...'], ['Stutters', summary.stutters]] as [term, value] (term)}
					<div>
						<dt class="text-11 text-muted">{term}</dt>
						<dd class="mt-0.5 text-sm font-semibold tabular-nums">{value}</dd>
					</div>
				{/each}
			</dl>

			<h3 class="mt-3 text-11 text-muted">Graphics card time per pass</h3>
			{#if stats.gpuTimers === false}
				<p class="mt-1">Not available in this browser.</p>
			{:else if summary.passes.length === 0}
				<p class="mt-1">Measuring...</p>
			{:else}
				<ul class="mt-1 space-y-1">
					{#each summary.passes as pass (pass.id)}
						<li class="grid grid-cols-[5rem_1fr_3.5rem] items-center gap-2">
							<span class="truncate" title={passName(pass.id)}>{passName(pass.id)}</span>
							<span class="h-1.5"><span class="block h-full min-w-px rounded-r bg-accent" style:width="{(pass.ms / summary.passes[0].ms) * 100}%"></span></span>
							<span class="text-right tabular-nums">{formatMs(pass.ms)}</span>
						</li>
					{/each}
				</ul>
			{/if}
		{/if}

		<p class="mt-3 border-t border-border pt-2 text-11 leading-relaxed text-muted">
			Canvas {resolution ?? '...'}, {RENDER_QUALITIES.find(([value]) => value === editorSettings.renderQuality)?.[1]} quality<br />
			Last compile: {formatMs(buildTime)}
		</p>
	{/if}
</div>

<style>
	/* Without anchor positioning (before Safari 26, Firefox 147 and Chrome 125): mid-screen, short enough to clear a bar at the bottom. */
	[popover] {
		margin: auto;
		max-height: calc(100dvh - 8rem);
	}

	/* On phones the bar is higher up, a sheet at the bottom stays under it. */
	@media (width < 40rem) or (height < 32rem) {
		[popover] {
			inset: auto 0.5rem 0.5rem;
			margin: 0 0 0 auto;
			max-height: 50dvh;
		}
	}

	/* Above the controls bar, or under it when that side has more room, never over it. */
	@supports (position-area: top) {
		[popover] {
			position-anchor: --frame-rate;
			position-area: top span-left;
			position-try-fallbacks: flip-block;
			position-try-order: most-height;
			inset: auto;
			margin: 0 0 0.5rem;
			max-height: calc(100% - 0.5rem);
			/* Chrome keeps the side it chose while the panel fits, shrinking forever. This makes a cramped side overflow, so it flips. */
			min-height: min(12rem, 40dvh);
		}
	}
</style>
