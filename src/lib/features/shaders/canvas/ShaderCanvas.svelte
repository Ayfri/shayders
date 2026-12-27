<script lang="ts">
	import { untrack } from 'svelte';
	import { CircleAlert, Maximize2, Minimize2 } from '@lucide/svelte';
	import ShaderCanvasToolbar from '#features/shaders/canvas/ShaderCanvasToolbar.svelte';
	import { editorSettings, RENDER_QUALITIES, renderPixelRatio } from '#features/shaders/editor/editor-settings.svelte.js';
	import { FULLSCREEN_TOGGLE_KEY } from '#features/shaders/model/shader-domain.js';
	import { CanvasRecorder, captureFileName, downloadBlob } from '#features/shaders/canvas/canvas-capture.svelte.js';
	import { ShaderCanvasRuntime } from '#features/shaders/canvas/runtime.js';
	import { type GraphicsApi, graphicsApiOf, type ShaderLanguage } from '#features/shaders/model/graphics-api.js';
	import { WebGpuCanvasRuntime } from '#features/shaders/webgpu/runtime.js';
	import { getShaderState } from '#features/shaders/model/shader-state.svelte.js';
	import type { ChannelEntry, ShaderBuffer } from '#features/shaders/model/shader-content.js';

	interface Props {
		authorId?: string;
		authorName?: string;
		buffers: ShaderBuffer[];
		channels?: ChannelEntry[];
		error?: string;
		isSavingLocally?: boolean;
		/** Read once, a canvas can't leave WebGL for WebGPU: the page remounts this component with `{#key}`. */
		language: ShaderLanguage;
		onApiChange: (api: GraphicsApi) => void;
		onFork?: () => void;
		onOpenInfo: () => void;
		onWebcamError: () => void;
		thumbnails?: Record<string, string>;
		uniformValues?: Record<string, string>;
		viewOnly?: boolean;
	}

	let {
		authorId,
		authorName,
		buffers,
		channels = [],
		error = $bindable(''),
		isSavingLocally = false,
		language,
		onApiChange,
		onFork,
		onOpenInfo,
		onWebcamError,
		thumbnails =$bindable({}),
		uniformValues = $bindable({}),
		viewOnly = false,
	}: Props = $props();

	let buildTime = $state(0);
	/** Resolved on mount like `canRecordVideo`, SSR has no browser to ask. iPhones only allow fullscreen on videos. */
	let canFullscreen = $state(false);
	let canRecordVideo = $state(false);
	/** A new key replaces the canvas, which can't switch between WebGL 1 and 2. */
	let contextKey = $state(0);
	let isFullscreen = $state(false);
	let canvas: HTMLCanvasElement | null = null;
	let wrapper: HTMLDivElement | null = null;

	const recorder = new CanvasRecorder();
	const shaderState = getShaderState();

	const Runtime = untrack(() => language) === 'wgsl' ? WebGpuCanvasRuntime : ShaderCanvasRuntime;
	const runtime = new Runtime({
		getBuffers: () => buffers,
		getCanvas: () => canvas,
		getChannels: () => channels,
		getBufferPreviewsEnabled: () => editorSettings.bufferPreviews,
		getPixelRatio: () => renderPixelRatio(editorSettings.renderQuality),
		isRecording: () => recorder.isRecording,
		onContextChange: () => (contextKey += 1),
		onWebcamError: () => onWebcamError(),
		updateBuildTime: (value) => (buildTime = value),
		updateError: (value) => (error = value),
		updateThumbnails: (value) => (thumbnails = value),
		updateUniformValues: (value) => (uniformValues = value),
	});

	function isEditingField(element: Element | null): boolean {
		return element instanceof HTMLElement
			&& (element.isContentEditable || element.closest('input, select, textarea, dialog, .monaco-editor') !== null);
	}

	async function captureScreenshot(): Promise<void> {
		const blob = await runtime.captureFrame('image/webp', 0.95);
		if (blob) downloadBlob(blob, captureFileName(shaderState.name, blob.type === 'image/webp' ? 'webp' : 'png'));
	}

	function toggleRecording(): void {
		if (recorder.isRecording) recorder.stop();
		else if (canvas) recorder.start(canvas, (blob, extension) => downloadBlob(blob, captureFileName(shaderState.name, extension)));
	}

	function handleDocumentKeydown(event: KeyboardEvent): void {
		if (!canFullscreen || event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key.toLowerCase() !== FULLSCREEN_TOGGLE_KEY || isEditingField(document.activeElement)) return;
		event.preventDefault();
		void toggleFullscreen();
	}

	function handlePointerMove(event: PointerEvent): void {
		if (!canvas) return;
		const rect = canvas.getBoundingClientRect();
		runtime.setMouse({
			x: (event.clientX - rect.left) / rect.width,
			y: 1 - (event.clientY - rect.top) / rect.height,
		});
	}

	async function toggleFullscreen(): Promise<void> {
		if (!wrapper) return;
		if (!document.fullscreenElement) await wrapper.requestFullscreen();
		else await document.exitFullscreen();
	}

	export function run(resetTime = true, sourceBuffers = buffers): void {
		runtime.run(resetTime, sourceBuffers);
	}

	export function hotUpdate(nextBuffers: ShaderBuffer[]): boolean {
		return runtime.hotUpdate(nextBuffers);
	}

	$effect(() => {
		void channels;
		runtime.syncChannels();
	});

	$effect(() => {
		void editorSettings.renderQuality;
		untrack(() => runtime.syncCanvasSize());
	});

	/** Mounting reads buffers, channels and settings, untracked so editing them never remounts the runtime. */
	function attachRuntime(element: HTMLCanvasElement) {
		canvas = element;
		canFullscreen = document.fullscreenEnabled;
		canRecordVideo = CanvasRecorder.mimeType !== undefined;
		untrack(() => runtime.mount(element));
		return () => {
			recorder.stop(false);
			runtime.destroy();
			canvas = null;
		};
	}
</script>

<svelte:document onfullscreenchange={() => (isFullscreen = !!document.fullscreenElement)} onkeydown={handleDocumentKeydown} />

<div bind:this={wrapper} role="application" class="group relative flex h-full w-full min-w-0 flex-col bg-black outline-none">
	{#if !isFullscreen}
		<ShaderCanvasToolbar
			api={graphicsApiOf(language, buffers)}
			{authorId}
			{authorName}
			{buildTime}
			{canRecordVideo}
			{captureScreenshot}
			{isSavingLocally}
			{recorder}
			{onApiChange}
			{onFork}
			{onOpenInfo}
			{toggleRecording}
			{viewOnly}
		/>
	{/if}

	<div class="relative min-h-0 min-w-0 flex-1 overflow-hidden">
		{#key contextKey}
			<canvas
				{@attach attachRuntime}
				class="block h-full w-full touch-none"
				height={600}
				width={800}
				onpointerdown={(event) => {
					handlePointerMove(event);
					runtime.setMouseDown(true);
				}}
				onpointermove={handlePointerMove}
				onpointerup={() => runtime.setMouseDown(false)}
				onpointercancel={() => runtime.setMouseDown(false)}
				onpointerleave={() => runtime.setMouseDown(false)}
			></canvas>
		{/key}

		<div class="absolute bottom-3 right-3 flex items-center gap-1 text-white drop-shadow-[0_1px_4px_rgb(0_0_0/0.95)] *:rounded *:opacity-10 *:transition-opacity *:duration-200 group-hover:*:opacity-50 *:hover:opacity-80! *:focus-visible:opacity-80 pointer-coarse:*:opacity-60">
			<select
				bind:value={editorSettings.renderQuality}
				disabled={recorder.isRecording}
				class="appearance-none bg-transparent p-1.5 text-xs font-medium pointer-coarse:p-2.5"
				title="Render quality, a lower one makes heavy shaders faster"
				aria-label="Render quality"
			>
				{#each RENDER_QUALITIES as [value, label] (value)}
					<option {value} class="bg-panel text-foreground">{label}</option>
				{/each}
			</select>
			{#if canFullscreen}
				<button
					onclick={toggleFullscreen}
					class="p-1.5 pointer-coarse:p-2.5"
					title={isFullscreen ? 'Quit fullscreen (F)' : 'Fullscreen (F)'}
					aria-label={isFullscreen ? 'Quit fullscreen' : 'Fullscreen'}
				>
					{#if isFullscreen}
						<Minimize2 size={18} />
					{:else}
						<Maximize2 size={18} />
					{/if}
				</button>
			{/if}
		</div>
	</div>

	{#if error}
		<div class="absolute inset-x-0 bottom-0 flex max-h-1/2 items-start gap-2 overflow-y-auto border-t border-red-500 bg-red-950/90 px-4 py-1.5">
			<CircleAlert size={11} class="mt-1 shrink-0 text-red-400" />
			<pre class="m-0 whitespace-pre-wrap font-mono text-xs leading-normal text-red-300">{error}</pre>
		</div>
	{/if}
</div>
