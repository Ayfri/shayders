<script lang="ts">
	import Button from '#components/ui/Button.svelte';
	import { WGSL_EXAMPLES } from '#features/shaders/webgpu/default-shaders.js';
	import { WebGpuCanvasRuntime } from '#features/shaders/webgpu/runtime.js';

	let canvas: HTMLCanvasElement | null = null;
	let error = $state('');
	let example = $state.raw(WGSL_EXAMPLES[0]);
	let frameRate = $state('');

	const runtime = new WebGpuCanvasRuntime({
		getBufferPreviewsEnabled: () => false,
		getBuffers: () => example.buffers,
		getCanvas: () => canvas,
		getChannels: () => [],
		getPixelRatio: () => window.devicePixelRatio,
		isRecording: () => false,
		onContextChange: () => {},
		onWebcamError: () => {},
		updateBuildTime: () => {},
		updateError: (value) => (error = value),
		updateThumbnails: () => {},
		updateUniformValues: ({ uFrameRate, uResolution }) => (frameRate = `${uResolution}, ${uFrameRate}`),
	});

	function attachRuntime(element: HTMLCanvasElement) {
		canvas = element;
		runtime.mount(element);
		return () => runtime.destroy();
	}

	function movePointer(event: PointerEvent & { currentTarget: HTMLCanvasElement }) {
		const { height, left, top, width } = event.currentTarget.getBoundingClientRect();
		runtime.setMouse({ x: (event.clientX - left) / width, y: 1 - (event.clientY - top) / height });
	}
</script>

<div class="overflow-hidden rounded-xl border border-border bg-surface">
	<canvas
		{@attach attachRuntime}
		aria-label="Live WebGPU shader: {example.name}"
		class="block aspect-video w-full touch-pan-y bg-black"
		onpointercancel={() => runtime.setMouseDown(false)}
		onpointerdown={(event) => {
			movePointer(event);
			runtime.setMouseDown(true);
		}}
		onpointerleave={() => runtime.setMouseDown(false)}
		onpointermove={movePointer}
		onpointerup={() => runtime.setMouseDown(false)}
	></canvas>

	{#if error}
		<pre class="alert-error m-3 whitespace-pre-wrap p-3 font-mono text-xs">{error}</pre>
	{/if}

	<div class="flex flex-wrap items-center gap-2 border-t border-border p-3">
		{#each WGSL_EXAMPLES as candidate (candidate.name)}
			<Button
				aria-pressed={candidate === example}
				onclick={() => {
					example = candidate;
					runtime.run();
				}}
				size="sm"
				variant={candidate === example ? 'accent' : 'ghost'}
			>
				{candidate.name}
			</Button>
		{/each}
		<span class="ml-auto font-mono text-xs text-subtle">{frameRate}</span>
	</div>

	<div class="border-t border-border p-3 text-sm text-muted">
		<p>{example.description}</p>
		<details class="mt-2">
			<summary class="w-fit cursor-pointer text-accent transition-colors hover:text-accent-light">Show the WGSL</summary>
			{#each example.buffers as buffer (buffer.id)}
				<h3 class="mt-3 text-xs font-semibold text-foreground">{buffer.label}</h3>
				<pre class="mt-1 max-h-80 overflow-auto rounded-lg bg-background p-3 font-mono text-xs leading-5 text-foreground">{buffer.code}</pre>
			{/each}
		</details>
	</div>
</div>
