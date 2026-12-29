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
	import { stripComments } from '#lib/glsl/unit.js';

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
	const code = $derived(buffers.map((buffer) => stripComments(buffer.code)).join('\n'));
	/** Naming `uMouseMove` is how a shader asks for the mouse: a press captures it and the browser menu stays closed. */
	const usesMouseMove = $derived(/\buMouseMove\b/.test(code));
	const usesWheel = $derived(/\buMouseWheel\b/.test(code));
	/** What a click on the picture gives to the shader, empty when it takes nothing. */
	const clickGives = $derived(new Intl.ListFormat('en-GB').format([usesKeyboard && 'keyboard', usesMouseMove && 'mouse', usesWheel && 'wheel'].filter((part) => part !== false)));
	let isCaptured = $state(false);
	/** A finger or pen on a mouse shader: nothing to capture, its own movement stands for the mouse's and a tap for a click. */
	let touch: { dragged: boolean; id: number; startX: number; startY: number; x: number; y: number } | null = null;
	/** CSS pixels a finger may slide and still tap. */
	const TAP_SLOP = 10;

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
		/**
		 * Shortcuts stay the browser's, Ctrl or Alt pressed alone are keys a shader can read. With the mouse captured, Ctrl can be held to
		 * run while other keys are pressed, so they all go to the shader. Browsers keep a few for themselves, like Ctrl + W.
		 */
		if ((event.ctrlKey && event.key !== 'Control' && !isCaptured) || (event.altKey && event.key !== 'Alt')) return;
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

	function updateMousePosition(event: PointerEvent): void {
		if (!canvas) return;
		const rect = canvas.getBoundingClientRect();
		runtime.setMouse({
			x: (event.clientX - rect.left) / rect.width,
			y: 1 - (event.clientY - rect.top) / rect.height,
		});
	}

	/**
	 * Raw movement where the system has it: no acceleration, and fewer of the jumps Chrome makes on Windows, `MouseMovement.move`
	 * drops those that still come. A refusal is ignored: Chrome won't capture again for a second after Escape, the next press will.
	 */
	function captureMouse(element: HTMLCanvasElement): void {
		/** iPhones have no pointer lock, and Firefox and Safari return no promise. */
		element.requestPointerLock?.({ unadjustedMovement: true })
			?.catch((error: DOMException) => (error.name === 'NotSupportedError' ? element.requestPointerLock() : undefined))
			.catch(() => {});
	}

	function handlePointerDown(event: PointerEvent & { currentTarget: HTMLCanvasElement }): void {
		/** A captured mouse belongs to `uMouseMove`, `uMouse` and `uMouseDrag` stay where they were. */
		if (isCaptured) return;
		updateMousePosition(event);
		runtime.setMouseDown(true);
		if (!usesMouseMove) return;
		/** This press only captures: the button reaches `uMouseMove` from the next one, so capturing never fires a shot. */
		if (event.pointerType === 'mouse') captureMouse(event.currentTarget);
		else if (event.isPrimary) touch = { dragged: false, id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY };
	}

	function handlePointerMove(event: PointerEvent): void {
		if (isCaptured) {
			/**
			 * One event sums the movement of a whole frame, on a slow shader a plain flick looks like a jump. The browser keeps the
			 * reports of the mouse behind it, except over plain HTTP and for events made by scripts.
			 */
			const reports = event.getCoalescedEvents?.() ?? [];
			for (const { movementX, movementY } of reports.length > 0 ? reports : [event]) runtime.movement.move(movementX, movementY);
			return;
		}
		updateMousePosition(event);
		if (touch?.id !== event.pointerId) return;
		runtime.movement.add(event.clientX - touch.x, event.clientY - touch.y);
		touch.x = event.clientX;
		touch.y = event.clientY;
		touch.dragged ||= Math.hypot(touch.x - touch.startX, touch.y - touch.startY) > TAP_SLOP;
	}

	function handlePointerUp(event: PointerEvent): void {
		runtime.setMouseDown(false);
		if (touch?.id !== event.pointerId) return;
		if (event.type === 'pointerup' && !touch.dragged) {
			runtime.movement.press(0);
			runtime.movement.release(0);
		}
		touch = null;
	}

	/** Mouse events report every button, pointer events only the first one down and the last one up. */
	function handleCapturedButton(event: MouseEvent): void {
		if (!isCaptured) return;
		if (event.type === 'mousedown') runtime.movement.press(event.button);
		else runtime.movement.release(event.button);
	}

	/** The shader only takes the wheel once the canvas is clicked, until then it scrolls the page. Ctrl + wheel stays the zoom while the mouse is free. */
	function handleWheel(event: WheelEvent): void {
		if (!usesWheel || (!isCaptured && (event.ctrlKey || document.activeElement !== canvas))) return;
		event.preventDefault();
		/** `wheelDelta` isn't in the DOM types: 120 per notch, whatever the display scaling and the scroll speed make of `deltaY`. */
		const { wheelDeltaX, wheelDeltaY } = event as WheelEvent & { wheelDeltaX: number; wheelDeltaY: number };
		/** Some systems turn Shift + wheel sideways, a shader often reads Shift while the wheel turns. */
		runtime.movement.scroll((wheelDeltaY || (event.shiftKey ? wheelDeltaX : 0)) / 120);
	}

	function handlePointerLock(element: Element | null): void {
		isCaptured = element !== null && element === canvas;
		if (!isCaptured) runtime.movement.releaseAll();
	}

	/** Keys and buttons stay held otherwise, and Tab would move the focus away with the mouse still captured. */
	function handleCanvasBlur(): void {
		runtime.keyboard.releaseAll();
		document.exitPointerLock?.();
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

<svelte:document
	bind:pointerLockElement={null, handlePointerLock}
	onfullscreenchange={() => (isFullscreen = !!document.fullscreenElement)}
	onkeydown={handleDocumentKeydown}
/>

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
				class={['peer block h-full w-full touch-none', clickGives && 'focus:outline-2 focus:-outline-offset-2 focus:outline-accent']}
				height={600}
				width={800}
				tabindex={clickGives ? 0 : undefined}
				aria-label={clickGives ? `Shader preview, click to use the ${clickGives}` : undefined}
				onblur={handleCanvasBlur}
				oncontextmenu={(event) => usesMouseMove && event.preventDefault()}
				onkeydown={handleCanvasKeydown}
				onkeyup={(event) => runtime.keyboard.keyUp(event.keyCode)}
				onmousedown={handleCapturedButton}
				onmouseup={handleCapturedButton}
				onpointerdown={handlePointerDown}
				onpointermove={handlePointerMove}
				onpointerup={handlePointerUp}
				onpointercancel={handlePointerUp}
				onpointerleave={() => runtime.setMouseDown(false)}
				onwheel={handleWheel}
			></canvas>
		{/key}

		<!-- The browser says itself how to get a captured mouse back. After Escape the canvas keeps the focus, the mouse still needs a click. -->
		{#if clickGives && !isCaptured}
			<p class={['pointer-events-none absolute bottom-3 left-3 rounded-lg bg-black/55 px-2.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm pointer-coarse:hidden', !usesMouseMove && 'peer-focus:hidden']}>Click to use the {clickGives}</p>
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
			{buffers}
			{buildTime}
			{canFullscreen}
			{canRecordVideo}
			{captureScreenshot}
			{isFullscreen}
			{recorder}
			resolution={uniformValues.uResolution}
			stats={runtime.stats}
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
