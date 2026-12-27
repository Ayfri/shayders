<script lang="ts">
	import { ArrowLeft, ArrowRight, CloudOff, CodeXml } from '@lucide/svelte';
	import SeoHead from '#components/SeoHead.svelte';
	import Button from '#components/ui/Button.svelte';
	import EmptyState from '#components/ui/EmptyState.svelte';
	import ShaderCard from '#features/shaders/preview/ShaderCard.svelte';
	import ShaderSortNav from '#features/shaders/preview/ShaderSortNav.svelte';
	import { plural } from '#lib/format.js';
	import { buildSiteUrl, getShaderPath, getUserProfilePath, SITE_URL } from '#lib/site.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<SeoHead
	title="Shader Gallery - Shayders"
	description="Browse public WebGL and WebGPU shaders from the community, play them live and open any of them to read and tweak its code."
	jsonLd={{
		'@type': 'CollectionPage',
		about: 'GLSL and WGSL shaders',
		isPartOf: { '@id': `${SITE_URL}/#website` },
		mainEntity: {
			'@type': 'ItemList',
			itemListElement: data.shaders.map((shader, index) => ({
				'@type': 'ListItem',
				name: shader.name,
				position: index + 1,
				url: buildSiteUrl(getShaderPath(shader.id)),
			})),
			numberOfItems: data.totalShaders,
		},
		name: 'Shader gallery',
		url: `${SITE_URL}/gallery`,
	}}
/>

{#snippet pageLink(label: string, target: number)}
	<Button href="?sort={data.selectedSort}&page={target}" size="lg">
		{#if target < data.pageNumber}<ArrowLeft size={14} />{/if}
		{label}
		{#if target > data.pageNumber}<ArrowRight size={14} />{/if}
	</Button>
{/snippet}

<div class="mx-auto max-w-6xl px-6 py-12 text-foreground lg:px-10">
	<div class="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight text-white sm:text-4xl">Shader gallery</h1>
			<p class="mt-3 text-sm leading-6 text-muted">
				{#if !data.loadFailed}{plural(data.totalShaders, 'public shader')}.{/if}
				Hover a card to play it, open it to read the code and tweak it live.
			</p>
		</div>
		<ShaderSortNav label="Sort public shaders" selected={data.selectedSort} />
	</div>

	{#if data.loadFailed}
		<EmptyState icon={CloudOff} title="The gallery could not be loaded.">The database is not answering, reload the page in a moment.</EmptyState>
	{:else if data.shaders.length === 0}
		<EmptyState icon={CodeXml} title="No public shaders yet.">Publish the first shader and start the gallery.</EmptyState>
	{:else}
		<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
			{#each data.shaders as shader (shader.id)}
				<ShaderCard {shader} author={{ href: getUserProfilePath(shader.authorId), name: shader.authorName }} />
			{/each}
		</div>
	{/if}

	{#if data.totalPages > 1}
		<nav aria-label="Gallery pages" class="mt-10 flex items-center justify-center gap-4 text-sm text-muted">
			{#if data.pageNumber > 1}{@render pageLink('Previous', data.pageNumber - 1)}{/if}
			<span>Page {data.pageNumber} of {data.totalPages}</span>
			{#if data.pageNumber < data.totalPages}{@render pageLink('Next', data.pageNumber + 1)}{/if}
		</nav>
	{/if}
</div>
