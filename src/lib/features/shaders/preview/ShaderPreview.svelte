<script lang="ts">
	import { untrack } from 'svelte';
	import type { ShaderSource } from '#features/shaders/model/shader-content.js';
	import { renderPreviewSnapshot, ShaderPreviewRenderer } from './preview-renderer.js';

	interface Props extends ShaderSource {
		name: string;
	}

	let { buffers, channels, language, name }: Props = $props();

	let isHovered = $state(false);
	let live = $state(false);
	let renderer: ShaderPreviewRenderer | null = null;
	let stillCanvas = $state.raw<HTMLCanvasElement>();
	let time = 0;

	function showStill(bitmap: ImageBitmap) {
		stillCanvas?.getContext('bitmaprenderer')?.transferFromImageBitmap(bitmap);
	}

	/** Cards get a still frame one screen before they scroll into view, only the hovered card holds a live WebGL context. */
	function snapshot(element: HTMLElement) {
		const controller = new AbortController();
		/** Read here and not in the observer, so new props take a new still. */
		const shader = { buffers, channels };
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some((entry) => entry.isIntersecting)) return;
			observer.disconnect();
			const { height, width } = element.getBoundingClientRect();
			renderPreviewSnapshot(shader.buffers, shader.channels, width, height, controller.signal).then(showStill, () => {});
		}, { root: element.closest('main'), rootMargin: '100% 0px' });
		observer.observe(element);
		return () => {
			observer.disconnect();
			controller.abort();
		};
	}

	function attachRenderer(canvas: HTMLCanvasElement) {
		const instance = new ShaderPreviewRenderer(canvas, buffers, channels, canvas.clientWidth, canvas.clientHeight, time);
		renderer = instance;
		if (untrack(() => isHovered)) instance.setHovered(true);
		return () => {
			time = instance.time;
			instance.destroy();
			if (renderer === instance) renderer = null;
		};
	}

	/** On leave the live frame is frozen into the still canvas, then the live context is released. */
	function setHovered(hovered: boolean) {
		isHovered = hovered;
		if (hovered) live = true;
		const current = renderer;
		if (!current) return;
		current.setHovered(hovered);
		if (hovered) return;
		current.captureFrame(0).then((bitmap) => {
			if (isHovered || renderer !== current) return bitmap.close();
			showStill(bitmap);
			live = false;
		}, () => {});
	}

	function handlePointerMove(event: PointerEvent) {
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		renderer?.setMouse(event.clientX - rect.left, rect.height - (event.clientY - rect.top));
	}
</script>

{#if language === 'wgsl'}
	<!-- Loaded on demand, pages with only GLSL shaders never download the WebGPU code. -->
	{#await import('./WgslPreview.svelte') then { default: WgslPreview }}
		<WgslPreview {buffers} {channels} {name} />
	{/await}
{:else}
	<div
		{@attach snapshot}
		class="relative block h-full w-full rounded bg-black"
		role="img"
		aria-label={name}
		title={name}
		onpointerenter={() => setHovered(true)}
		onpointerleave={() => setHovered(false)}
		onpointermove={handlePointerMove}
	>
		<canvas bind:this={stillCanvas} class="block h-full w-full rounded"></canvas>
		{#if live}
			<canvas {@attach attachRenderer} class="absolute inset-0 block h-full w-full rounded"></canvas>
		{/if}
	</div>
{/if}
