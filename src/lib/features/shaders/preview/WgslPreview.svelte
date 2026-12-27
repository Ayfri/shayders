<script lang="ts" module>
	import { SlotPool } from './slot-pool.js';

	/** Every canvas opens its own GPU device, so stills are taken one after the other. */
	const stillPool = new SlotPool(1);
	/** Frames given to buffers that build on their own past before the still is taken. */
	const SETTLE_FRAMES = 30;
	/** A channel that never loads doesn't hold back the still, or the cards waiting for their turn. */
	const LOAD_TIMEOUT_MS = 5000;
</script>

<script lang="ts">
	import { WebGpuCanvasRuntime } from '#features/shaders/webgpu/runtime.js';
	import type { ChannelEntry, ShaderBuffer } from '#features/shaders/model/shader-content.js';

	interface Props {
		buffers: ShaderBuffer[];
		channels: ChannelEntry[];
		name: string;
	}

	let { buffers, channels, name }: Props = $props();

	let hovered = $state(false);
	/** Holds the slot of the pool while the still is drawn. */
	let takingStill = $state(false);
	/** The live canvas stays hidden until its first real frame, the still shows meanwhile. */
	let ready = $state(false);
	let problem = $state('');
	let pointerInside = false;
	let runtime: WebGpuCanvasRuntime | null = null;
	let stillCanvas: HTMLCanvasElement;

	async function freeze(current: WebGpuCanvasRuntime): Promise<void> {
		const blob = await current.captureFrame('image/webp', 0.95);
		if (blob) stillCanvas?.getContext('bitmaprenderer')?.transferFromImageBitmap(await createImageBitmap(blob));
	}

	function releaseSlot() {
		if (!takingStill) return;
		takingStill = false;
		stillPool.release();
	}

	/** The still is taken one screen before the card scrolls into view. */
	function takeStill(element: HTMLElement) {
		let gone = false;
		const observer = new IntersectionObserver(async (entries) => {
			if (!entries.some((entry) => entry.isIntersecting)) return;
			observer.disconnect();
			await stillPool.acquire();
			if (gone) stillPool.release();
			else takingStill = true;
		}, { root: element.closest('main'), rootMargin: '100% 0px' });
		observer.observe(element);
		return () => {
			gone = true;
			observer.disconnect();
			releaseSlot();
		};
	}

	function attachRuntime(canvas: HTMLCanvasElement) {
		const passCount = buffers.filter(({ id }) => id !== 'common').length;
		const deadline = performance.now() + LOAD_TIMEOUT_MS;
		let compiled = 0;
		const instance = new WebGpuCanvasRuntime({
			getBufferPreviewsEnabled: () => false,
			getBuffers: () => buffers,
			getCanvas: () => canvas,
			/** Previews never open the webcam, a gallery page asking for camera access would be unexpected. */
			getChannels: () => channels.filter(({ type }) => type !== 'webcam'),
			getPixelRatio: () => 1,
			isRecording: () => false,
			onContextChange: () => {},
			onWebcamError: () => {},
			updateBuildTime: () => (compiled += 1),
			updateError: (error) => {
				if (!error) return;
				problem = error.startsWith('[') ? 'This shader has an error.' : error;
				releaseSlot();
			},
			updateThumbnails: () => {},
			/** The frame count restarts once every pass is compiled, the buffers are empty before that. */
			updateUniformValues: ({ uFrameCount }) => {
				if (ready || compiled < passCount || (passCount > 1 && Number(uFrameCount) < SETTLE_FRAMES) || (instance.loading && performance.now() < deadline)) return;
				ready = true;
				void freeze(instance).finally(releaseSlot);
			},
		});
		runtime = instance;
		instance.mount(canvas);
		return () => {
			instance.destroy();
			runtime = null;
			ready = false;
		};
	}

	/** On leave the live frame is frozen into the still canvas, then the GPU device is closed. */
	async function leave() {
		pointerInside = false;
		if (runtime && ready) await freeze(runtime);
		hovered = pointerInside;
	}

	function movePointer(event: PointerEvent & { currentTarget: HTMLElement }) {
		const { height, left, top, width } = event.currentTarget.getBoundingClientRect();
		runtime?.setMouse({ x: (event.clientX - left) / width, y: 1 - (event.clientY - top) / height });
	}
</script>

<div
	{@attach takeStill}
	class="@container relative block h-full w-full rounded bg-black"
	role="img"
	aria-label={name}
	title={name}
	onpointerenter={() => {
		pointerInside = true;
		hovered = true;
	}}
	onpointerleave={leave}
	onpointermove={movePointer}
>
	<canvas bind:this={stillCanvas} class="block h-full w-full rounded"></canvas>
	{#if problem}
		<p class="absolute inset-0 flex items-center justify-center overflow-hidden rounded bg-linear-to-br from-panel via-background to-panel p-4 text-center text-xs text-muted">
			<!-- A search result is too small for a sentence. -->
			<span class="hidden @min-[12rem]:inline">{problem}</span>
		</p>
	{:else if hovered || takingStill}
		<canvas {@attach attachRuntime} class={['absolute inset-0 block h-full w-full rounded', !ready && 'invisible']}></canvas>
	{/if}
</div>
