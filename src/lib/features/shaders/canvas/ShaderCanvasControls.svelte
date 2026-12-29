<script lang="ts">
	import { Camera, Circle, Maximize2, Minimize2, Square } from '@lucide/svelte';
	import { CanvasRecorder } from '#features/shaders/canvas/canvas-capture.svelte.js';
	import FrameRate from '#features/shaders/canvas/FrameRate.svelte';
	import type { FrameStats } from '#features/shaders/canvas/frame-stats.js';
	import { editorSettings, RENDER_QUALITIES } from '#features/shaders/editor/editor-settings.svelte.js';
	import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';

	interface Props {
		buffers: ShaderBuffer[];
		buildTime: number;
		canFullscreen: boolean;
		canRecordVideo: boolean;
		captureScreenshot: () => void;
		isFullscreen: boolean;
		recorder: CanvasRecorder;
		resolution: string | undefined;
		stats: FrameStats;
		toggleFullscreen: () => void;
		toggleRecording: () => void;
	}

	let { buffers, buildTime, canFullscreen, canRecordVideo, captureScreenshot, isFullscreen, recorder, resolution, stats, toggleFullscreen, toggleRecording }: Props = $props();

	const buttonClass = 'rounded p-1.5 transition-colors hover:bg-white/15 pointer-coarse:p-2.5';

	function formatDuration(milliseconds: number): string {
		const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
		return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
	}
</script>

<!-- Faded until the pointer comes over the picture, and never while recording: its time and stop button stay readable. -->
<div
	class={[
		'absolute right-3 bottom-3 flex items-center gap-0.5 rounded-lg bg-black/55 p-1 text-xs font-medium text-white backdrop-blur-sm transition-opacity duration-200 [anchor-name:--frame-rate] group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
		!recorder.isRecording && 'opacity-40',
	]}
>
	<FrameRate {buffers} {buildTime} isRecording={recorder.isRecording} {resolution} {stats} />
	<select
		bind:value={editorSettings.renderQuality}
		disabled={recorder.isRecording}
		class={['appearance-none bg-transparent', buttonClass]}
		title="Render quality, a lower one makes heavy shaders faster"
		aria-label="Render quality"
	>
		{#each RENDER_QUALITIES as [value, label] (value)}
			<option {value} class="bg-panel text-foreground">{label}</option>
		{/each}
	</select>
	<button onclick={captureScreenshot} class={buttonClass} title="Save a screenshot as WebP" aria-label="Capture screenshot">
		<Camera size={16} />
	</button>
	{#if canRecordVideo}
		<button
			onclick={toggleRecording}
			class={['flex items-center gap-1.5', buttonClass, recorder.isRecording && 'text-red-400']}
			title={recorder.isRecording ? 'Stop recording' : `Record a video, up to ${CanvasRecorder.limitMs / 60_000} minutes`}
			aria-label={recorder.isRecording ? 'Stop recording' : 'Record video'}
		>
			{#if recorder.isRecording}
				<Square size={16} class="fill-current" />
				<span class="font-mono">{formatDuration(recorder.elapsedMs)} / {formatDuration(CanvasRecorder.limitMs)}</span>
			{:else}
				<Circle size={16} class="fill-red-500 text-red-500" />
			{/if}
		</button>
	{/if}
	{#if canFullscreen}
		<button onclick={toggleFullscreen} class={buttonClass} title={isFullscreen ? 'Quit fullscreen (F)' : 'Fullscreen (F)'} aria-label={isFullscreen ? 'Quit fullscreen' : 'Fullscreen'}>
			{#if isFullscreen}
				<Minimize2 size={16} />
			{:else}
				<Maximize2 size={16} />
			{/if}
		</button>
	{/if}
</div>
