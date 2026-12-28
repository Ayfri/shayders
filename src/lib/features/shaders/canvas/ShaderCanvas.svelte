<script lang="ts">
	import { untrack } from 'svelte';
	import { CircleAlert, X } from '@lucide/svelte';
	import type { Probe } from '#features/shaders/canvas/probe.js';
	import ShaderCanvasControls from '#features/shaders/canvas/ShaderCanvasControls.svelte';
	import ShaderCanvasToolbar from '#features/shaders/canvas/ShaderCanvasToolbar.svelte';
	import { editorSettings, renderPixelRatio } from '#features/shaders/editor/editor-settings.svelte.js';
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
		onProbeStop: () => void;
		onWebcamError: () => void;
		/** Line whose value `buffers` draw, for the badge. */
		probe: Probe | null;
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
		onProbeStop,
		onWebcamError,
		probe,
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
	/** The canvas only takes the focus and the keys when a channel reads them. */
	const usesKeyboard = $derived(channels.some(({ type }) => type === 'keyboard'));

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

	/** Shadertoy shaders name keys by the deprecated `keyCode`, its texture has one column for each. */
	function handleCanvasKeydown(event: KeyboardEvent): void {
		if (!usesKeyboard || event.key === 'Tab' || event.key === 'Escape') return;
		/** macOS sends no `keyup` for a key released while Cmd is held, it would stay pressed. */
		if (event.metaKey) return runtime.keyboard.releaseAll();
		/** Shortcuts stay the browser's, Ctrl or Alt pressed alone are keys a shader can read. */
		if ((event.ctrlKey && event.key !== 'Control') || (event.altKey && event.key !== 'Alt')) return;
		/** Arrows and space scroll the page, `/` and Alt move the focus in Firefox. F5 or F12 keep working. */
		if (!/^F\d+$/.test(event.key)) event.preventDefault();
		runtime.keyboard.keyDown(event.keyCode, event.repeat);
	}

	function handleDocumentKeydown(event: KeyboardEvent): void {
		if (!canFullscreen || event.ctrlKey || event.metaKey || event.altKey || (usesKeyboard && event.target === canvas)) return;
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
			isRecording={recorder.isRecording}
			{isSavingLocally}
			{onApiChange}
			{onFork}
			{onOpenInfo}
			{viewOnly}
		/>
	{/if}

	<div class="relative min-h-0 min-w-0 flex-1 overflow-hidden">
		{#key contextKey}
			<canvas
				{@attach attachRuntime}
				class={['peer block h-full w-full touch-none', usesKeyboard && 'focus:outline-2 focus:-outline-offset-2 focus:outline-accent']}
				height={600}
				width={800}
				tabindex={usesKeyboard ? 0 : undefined}
				aria-label={usesKeyboard ? 'Shader preview, reads the keyboard while focused' : undefined}
				onblur={() => runtime.keyboard.releaseAll()}
				onkeydown={handleCanvasKeydown}
				onkeyup={(event) => runtime.keyboard.keyUp(event.keyCode)}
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

		{#if usesKeyboard}
			<p class="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-black/55 px-2.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm peer-focus:hidden pointer-coarse:hidden">Click to use the keyboard</p>
		{/if}

		{#if probe}
			<div class="absolute top-3 left-3 flex max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-lg bg-black/55 p-1 pl-2.5 text-xs font-medium text-white backdrop-blur-sm">
				<span class="truncate" role="status">Showing <code class="font-mono">{probe.name}</code>, line {probe.line}</span>
				<button onclick={onProbeStop} class="rounded p-1.5 transition-colors hover:bg-white/15 pointer-coarse:p-2.5" title="Back to the picture" aria-label="Back to the picture">
					<X size={14} />
				</button>
			</div>
		{/if}

		<ShaderCanvasControls
			{buildTime}
			{canFullscreen}
			{canRecordVideo}
			{captureScreenshot}
			{isFullscreen}
			{recorder}
			{toggleFullscreen}
			{toggleRecording}
		/>
	</div>

	{#if error}
		<div class="absolute inset-x-0 bottom-0 flex max-h-1/2 items-start gap-2 overflow-y-auto border-t border-red-500 bg-red-950/90 px-4 py-1.5">
			<CircleAlert size={11} class="mt-1 shrink-0 text-red-400" />
			<pre class="m-0 whitespace-pre-wrap font-mono text-xs leading-normal text-red-300">{error}</pre>
		</div>
	{/if}
</div>
