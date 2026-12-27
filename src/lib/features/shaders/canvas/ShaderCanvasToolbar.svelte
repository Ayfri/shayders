<script lang="ts">
	import { Camera, Circle, GitFork, Info, Square } from '@lucide/svelte';
	import { page } from '$app/state';
	import { auth } from '#features/auth/auth-client.svelte.js';
	import { CanvasRecorder } from '#features/shaders/canvas/canvas-capture.svelte.js';
	import { SHADER_NAME_MAX_LENGTH } from '#features/shaders/model/shader-domain.js';
	import { getShaderState } from '#features/shaders/model/shader-state.svelte.js';
	import { getUserProfilePath } from '#lib/site.js';

	interface Props {
		authorId?: string;
		authorName?: string;
		buildTime: number;
		canRecordVideo?: boolean;
		captureScreenshot: () => void;
		isSavingLocally?: boolean;
		onFork?: () => void;
		onOpenInfo: () => void;
		recorder: CanvasRecorder;
		toggleRecording: () => void;
		viewOnly?: boolean;
		webgl2: boolean;
	}

	let {
		authorId,
		authorName,
		buildTime,
		canRecordVideo = true,
		captureScreenshot,
		isSavingLocally = false,
		recorder,
		onFork,
		onOpenInfo,
		toggleRecording,
		viewOnly = false,
		webgl2,
	}: Props = $props();

	const shaderState = getShaderState();

	function formatDuration(milliseconds: number): string {
		const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
		return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
	}

	const recordTitle = $derived.by(() => {
		if (!canRecordVideo) return 'Video recording is not supported in this browser';
		if (recorder.isRecording) return `Stop recording at ${formatDuration(recorder.elapsedMs)} / ${formatDuration(CanvasRecorder.limitMs)}`;
		return `Start video recording (${CanvasRecorder.limitMs / 60_000} minute limit)`;
	});
</script>

<!-- Labels follow the width of the bar and not of the window, the code panel takes half of it on desktop. -->
<div class="@container shrink-0 border-b border-border bg-panel text-xs text-muted">
	<div class="flex items-center gap-2 px-2 py-1 @2xl:gap-3 @2xl:px-3 @2xl:py-2">
		<span class={['size-3 shrink-0 rounded-full', recorder.isRecording ? 'bg-red-400 shadow-[0_0_0_4px_rgb(248_113_113/0.12)]' : 'bg-green-400']}></span>
		<span class="hidden shrink-0 font-medium tracking-wider @3xl:inline">Preview</span>
		{#if webgl2}
			<span class="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 font-medium text-accent-light" title="This shader starts with #version 300 es, so it runs on WebGL 2">WebGL 2</span>
		{/if}
		<span class="hidden shrink-0 @md:inline"><span class="hidden @3xl:inline">Build: </span>{buildTime.toFixed(2)}ms</span>

		<div class="ml-auto flex min-w-0 items-center gap-2">
			{#if isSavingLocally}
				<span class="shrink-0 rounded border border-yellow-600/60 bg-yellow-950/40 px-2 py-0.5 text-yellow-400" title="Log in to save shaders to your account">
					<span class="hidden @md:inline">Local draft</span><span class="@md:hidden">Draft</span>
				</span>
			{/if}

			<button
				onclick={captureScreenshot}
				class="flex shrink-0 items-center gap-1 rounded border border-border bg-surface/70 px-2 py-0.5 text-muted transition-colors hover:border-accent/40 hover:text-foreground pointer-coarse:min-h-8"
				title="Capture screenshot as WebP"
				aria-label="Capture screenshot"
			>
				<Camera size={11} />
				<span class="hidden @3xl:inline">Screenshot</span>
			</button>

			<button
				onclick={toggleRecording}
				disabled={!canRecordVideo}
				aria-label={recorder.isRecording ? 'Stop recording' : 'Record video'}
				class={[
					'flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 transition-colors disabled:opacity-40 pointer-coarse:min-h-8',
					recorder.isRecording
						? 'border-red-500/50 bg-red-950/35 text-red-300 hover:border-red-400 hover:text-red-200'
						: 'border-border bg-surface/70 text-muted hover:border-red-500/40 hover:text-foreground',
				]}
				title={recordTitle}
			>
				{#if recorder.isRecording}
					<Square size={11} />
					<span class="font-mono text-10">{formatDuration(recorder.elapsedMs)}<span class="hidden @2xl:inline">&nbsp;/ {formatDuration(CanvasRecorder.limitMs)}</span></span>
				{:else}
					<Circle size={11} />
					<span class="hidden @3xl:inline">Record</span>
				{/if}
			</button>

			<div class="flex min-w-0 items-center gap-1">
				{#if authorId && authorName}
					<a href={getUserProfilePath(authorId)} class="min-w-0 max-w-32 truncate transition-colors hover:text-foreground" title={authorName}>{authorName}</a>
					<span>/</span>
				{/if}
				{#if viewOnly}
					<span class="min-w-0 max-w-40 truncate font-semibold text-foreground" title={shaderState.name}>{shaderState.name || 'Untitled Shader'}</span>
				{:else}
					<input
						type="text"
						bind:value={shaderState.name}
						maxlength={SHADER_NAME_MAX_LENGTH}
						placeholder="Untitled Shader"
						aria-label="Shader name"
						class="w-40 min-w-0 rounded border-none bg-transparent px-2 py-0.5 text-right font-semibold text-ellipsis text-foreground outline-none transition-colors placeholder:text-subtle hover:bg-surface focus:bg-surface"
					/>
				{/if}
			</div>

			<button
				onclick={onOpenInfo}
				class="flex shrink-0 items-center gap-1 rounded border border-accent/40 bg-accent/5 px-2 py-0.5 text-accent/80 transition-colors hover:bg-accent/15 hover:text-accent pointer-coarse:min-h-8"
				title="Shader info"
				aria-label="Shader info"
			>
				<Info size={11} />
				<span class="hidden @3xl:inline">Info</span>
			</button>

			{#if auth.isLoggedIn}
				<button
					onclick={onFork}
					disabled={shaderState.activity !== null}
					class="flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-muted transition-colors hover:text-foreground disabled:opacity-40 pointer-coarse:min-h-8"
					title={viewOnly ? 'Fork this shader into your account' : 'Fork this shader into a new copy'}
				>
					<GitFork size={11} />
					<span>{shaderState.activity === 'forking' ? 'Forking…' : 'Fork'}</span>
				</button>
			{:else if viewOnly}
				<a
					href="/login?redirect={encodeURIComponent(page.url.pathname)}"
					class="flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-muted transition-colors hover:text-foreground pointer-coarse:min-h-8"
					title="Log in to fork this shader into your account"
				>
					<GitFork size={11} />
					<span><span class="hidden @3xl:inline">Log in to fork</span><span class="@3xl:hidden">Fork</span></span>
				</a>
			{/if}
		</div>
	</div>
</div>
