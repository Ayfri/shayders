<script lang="ts">
	import { GitFork, Info, Pencil } from '@lucide/svelte';
	import { page } from '$app/state';
	import { auth } from '#features/auth/auth-client.svelte.js';
	import { GRAPHICS_APIS, type GraphicsApi } from '#features/shaders/model/graphics-api.js';
	import { getShaderState } from '#features/shaders/model/shader-state.svelte.js';
	import { getUserProfilePath } from '#lib/site.js';

	const APIS = Object.keys(GRAPHICS_APIS) as GraphicsApi[];

	interface Props {
		api: GraphicsApi;
		authorId?: string;
		authorName?: string;
		isRecording: boolean;
		isSavingLocally?: boolean;
		onApiChange: (api: GraphicsApi) => void;
		onFork?: () => void;
		onOpenInfo: () => void;
		viewOnly?: boolean;
	}

	let { api, authorId, authorName, isRecording, isSavingLocally = false, onApiChange, onFork, onOpenInfo, viewOnly = false }: Props = $props();

	const shaderState = getShaderState();
	const TitleIcon = $derived(viewOnly ? Info : Pencil);
	const forkClass = 'flex shrink-0 items-center gap-1.5 rounded border border-border px-2 py-1 transition-colors hover:border-accent/40 hover:text-foreground disabled:opacity-40 pointer-coarse:min-h-8';
</script>

<!-- Labels follow the width of the bar and not of the window, the code panel takes half of it on desktop. -->
<div class="@container shrink-0 border-b border-border bg-panel text-xs text-muted">
	<div class="flex items-center gap-2 px-2 py-1.5 @2xl:gap-3 @2xl:px-3">
		<div class="mr-auto flex min-w-0 items-center gap-1.5">
			<button
				onclick={onOpenInfo}
				class="group/title flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1 text-sm font-semibold text-foreground transition-colors hover:bg-surface pointer-coarse:min-h-8"
				title={viewOnly ? 'Description and visibility' : 'Edit the name, description and visibility'}
			>
				<span class="truncate">{shaderState.name || 'Untitled Shader'}</span>
				<TitleIcon size={12} class="shrink-0 text-subtle transition-colors group-hover/title:text-accent" />
			</button>
			{#if authorId && authorName}
				<a href={getUserProfilePath(authorId)} class="hidden max-w-40 min-w-0 shrink-[4] truncate transition-colors hover:text-foreground @md:inline" title={authorName}>by {authorName}</a>
			{:else if isSavingLocally}
				<span class="shrink-0 text-yellow-400" title="Saved in this browser only, log in to save shaders to your account">Draft</span>
			{/if}
		</div>

		<fieldset class="flex shrink-0 overflow-hidden rounded border border-border bg-surface/70" disabled={isRecording}>
			<legend class="sr-only">Graphics API</legend>
			{#each APIS as id (id)}
				{const { label, shortLabel, title } = GRAPHICS_APIS[id]}
				<label
					{title}
					class={[
						'relative flex cursor-pointer items-center px-2 py-1 font-medium whitespace-nowrap transition-colors has-focus-visible:ring-1 has-focus-visible:ring-accent has-focus-visible:ring-inset has-disabled:cursor-default pointer-coarse:min-h-8',
						api === id ? 'bg-accent/15 text-accent-light' : 'text-subtle hover:text-foreground',
					]}
				>
					<input type="radio" name="graphics-api" value={id} checked={api === id} onchange={() => onApiChange(id)} aria-label={label} class="sr-only" />
					<span class="@lg:hidden">{shortLabel}</span><span class="hidden @lg:inline">{label}</span>
				</label>
			{/each}
		</fieldset>

		{#if auth.isLoggedIn && shaderState.currentShaderId}
			<button onclick={onFork} disabled={shaderState.activity !== null} class={forkClass} title={viewOnly ? 'Fork this shader into your account' : 'Fork this shader into a new copy'}>
				<GitFork size={12} />
				<span>{shaderState.activity === 'forking' ? 'Forking…' : 'Fork'}</span>
			</button>
		{:else if viewOnly}
			<a href="/login?redirect={encodeURIComponent(page.url.pathname)}" class={forkClass} title="Log in to fork this shader into your account" aria-label="Log in to fork">
				<GitFork size={12} />
				<span class="hidden @md:inline">Fork</span>
			</a>
		{/if}
	</div>
</div>
