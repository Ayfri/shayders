<script lang="ts">
	import { ArrowRight } from '@lucide/svelte';
	import { SHOWCASE } from '#features/home/showcase.js';
	import { GRAPHICS_APIS, type GraphicsApi } from '#features/shaders/model/graphics-api.js';
	import LiveShader from './LiveShader.svelte';

	const APIS = Object.keys(GRAPHICS_APIS) as GraphicsApi[];
</script>

<div class="grid grid-cols-1 gap-4 md:grid-cols-3">
	{#each APIS as api (api)}
		{const { buffers, description, language, languageLabel, name, strengths } = SHOWCASE[api]}
		<a
			href="/new?example={api}"
			class="group flex flex-col overflow-hidden rounded-xl border border-border bg-surface transition-all duration-300 hover:-translate-y-1 hover:border-accent/40 hover:shadow-[0_12px_40px_-12px_--alpha(var(--color-accent)/35%)]"
		>
			<div class="relative aspect-video overflow-hidden bg-black">
				{#if language === 'wgsl'}
					<!-- Loaded on demand, the WebGPU code doesn't delay the first paint. -->
					{#await import('./LiveWgsl.svelte') then { default: LiveWgsl }}
						<LiveWgsl {buffers} {name} />
					{/await}
				{:else}
					<LiveShader {buffers} />
				{/if}
				<span class="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-10 text-foreground/80">{name}</span>
			</div>

			<div class="flex flex-1 flex-col gap-3 p-5">
				<div class="flex items-baseline justify-between gap-3">
					<h3 class="text-xl font-bold text-white">{GRAPHICS_APIS[api].label}</h3>
					<span class="font-mono text-xs text-accent">{languageLabel}</span>
				</div>
				<p class="text-sm leading-6 text-muted">{description}</p>
				<div class="mt-auto flex flex-wrap items-center gap-2 pt-1 text-xs">
					{#each strengths as strength (strength)}
						<span class="rounded-full border border-border px-2.5 py-1 text-muted">{strength}</span>
					{/each}
					<span class="ml-auto flex items-center gap-1 text-accent transition-colors group-hover:text-accent-light">
						Open it <ArrowRight size={13} class="transition-transform group-hover:translate-x-0.5" />
					</span>
				</div>
			</div>
		</a>
	{/each}
</div>
