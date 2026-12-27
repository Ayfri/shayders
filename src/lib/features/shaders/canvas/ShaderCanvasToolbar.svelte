<script lang="ts">
	import { Camera, Circle, GitFork, Info, Square } from '@lucide/svelte';
	import { page } from '$app/state';
	import { auth } from '#features/auth/auth-client.svelte.js';
	import { CanvasRecorder } from '#features/shaders/canvas/canvas-capture.svelte.js';
	import { GRAPHICS_APIS, type GraphicsApi } from '#features/shaders/model/graphics-api.js';
	import { SHADER_NAME_MAX_LENGTH } from '#features/shaders/model/shader-domain.js';
	import { getShaderState } from '#features/shaders/model/shader-state.svelte.js';
	import { getUserProfilePath } from '#lib/site.js';

	const APIS = Object.keys(GRAPHICS_APIS) as GraphicsApi[];

	interface Props {
		api: GraphicsApi;
		authorId?: string;
		authorName?: string;
		buildTime: number;
		canRecordVideo?: boolean;
		captureScreenshot: () => void;
		isSavingLocally?: boolean;
		onApiChange: (api: GraphicsApi) => void;
		onFork?: () => void;
		onOpenInfo: () => void;
		recorder: CanvasRecorder;
		toggleRecording: () => void;
		viewOnly?: boolean;
	}

	let {
		api,
		authorId,
		authorName,
		buildTime,
		canRecordVideo = true,
		captureScreenshot,
		isSavingLocally = false,
		recorder,
		onApiChange,
		onFork,
		onOpenInfo,
		toggleRecording,
		viewOnly = false,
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

<!-- Labels follow the width of the bar and not of the window, the code panel takes half of it on desktop. The shader name comes before all of them. -->
<div class="@container shrink-0 border-b border-border bg-panel text-xs text-muted">
	<div class="flex items-center gap-2 px-2 py-1 @2xl:gap-3 @2xl:px-3 @2xl:py-2">
		<span class={['size-3 shrink-0 rounded-full', recorder.isRecording ? 'bg-red-400 shadow-[0_0_0_4px_rgb(248_113_113/0.12)]' : 'bg-green-400']}></span>
		<fieldset class="flex shrink-0 overflow-hidden rounded border border-border bg-surface/70" disabled={recorder.isRecording}>
			<legend class="sr-only">Graphics API</legend>
			{#each APIS as id (id)}
				{const { label, shortLabel, title } = GRAPHICS_APIS[id]}
				<label
					{title}
					class={[
						'relative flex cursor-pointer items-center px-1.5 py-0.5 font-medium whitespace-nowrap transition-colors has-focus-visible:ring-1 has-focus-visible:ring-accent has-focus-visible:ring-inset has-disabled:cursor-default pointer-coarse:min-h-8',
						api === id ? 'bg-accent/15 text-accent-light' : 'text-subtle hover:text-foreground',
					]}
				>
					<input type="radio" name="graphics-api" value={id} checked={api === id} onchange={() => onApiChange(id)} aria-label={label} class="sr-only" />
					<span class="@2xl:hidden">{shortLabel}</span><span class="hidden @2xl:inline">{label}</span>
				</label>
			{/each}
		</fieldset>
		<span class="hidden shrink-0 @2xl:inline" title="Time taken to compile the shader"><span class="hidden @5xl:inline">Build:&nbsp;</span>{buildTime.toFixed(2)}ms</span>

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
				<span class="hidden @5xl:inline">Screenshot</span>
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
					<span class="hidden @5xl:inline">Record</span>
				{/if}
			</button>

			<div class="flex min-w-0 items-center gap-1">
				{#if authorId && authorName}
					<a href={getUserProfilePath(authorId)} class="hidden max-w-32 min-w-0 shrink-[4] truncate transition-colors hover:text-foreground @md:inline" title={authorName}>{authorName}</a>
					<span class="hidden @md:inline">/</span>
				{/if}
				{#if viewOnly}
					<span class="max-w-64 min-w-0 truncate font-semibold text-foreground" title={shaderState.name}>{shaderState.name || 'Untitled Shader'}</span>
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
				<span class="hidden @5xl:inline">Info</span>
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
					aria-label="Log in to fork"
				>
					<GitFork size={11} />
					<span class="hidden @md:inline @5xl:hidden">Fork</span><span class="hidden @5xl:inline">Log in to fork</span>
				</a>
			{/if}
		</div>
	</div>
</div>
