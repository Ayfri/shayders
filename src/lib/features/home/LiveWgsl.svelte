<script lang="ts">
	import WgslPreview from '#features/shaders/preview/WgslPreview.svelte';
	import { WebGpuCanvasRuntime } from '#features/shaders/webgpu/runtime.js';
	import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';

	interface Props {
		buffers: ShaderBuffer[];
		name: string;
	}

	let { buffers, name }: Props = $props();

	/** This component only ever loads in the browser, see ApiShowcase. */
	const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
	let failed = $state(false);
	let visible = $state(false);

	/** The GPU device only exists while the canvas is on screen. */
	function watch(element: HTMLElement) {
		const observer = new IntersectionObserver(([entry]) => (visible = entry.isIntersecting));
		observer.observe(element);
		return () => observer.disconnect();
	}

	function attachRuntime(canvas: HTMLCanvasElement) {
		const runtime = new WebGpuCanvasRuntime({
			getBufferPreviewsEnabled: () => false,
			getBuffers: () => buffers,
			getCanvas: () => canvas,
			getChannels: () => [],
			getPixelRatio: () => 1,
			isRecording: () => false,
			onContextChange: () => {},
			onWebcamError: () => {},
			updateBuildTime: () => {},
			updateError: (error) => (failed ||= error !== ''),
			updateThumbnails: () => {},
			updateUniformValues: () => {},
		});
		runtime.mount(canvas);
		return () => runtime.destroy();
	}
</script>

<div {@attach watch} class="h-full w-full bg-black">
	{#if reducedMotion}
		<WgslPreview {buffers} channels={[]} {name} />
	{:else if failed}
		<p class="flex h-full items-center justify-center bg-linear-to-br from-panel via-background to-panel p-6 text-center text-sm text-muted">
			This browser doesn't have WebGPU yet, an up-to-date Chrome or Edge does.
		</p>
	{:else if visible}
		<canvas {@attach attachRuntime} aria-hidden="true" class="block h-full w-full"></canvas>
	{/if}
</div>
