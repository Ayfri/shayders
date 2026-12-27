<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { SHOWCASE } from '#features/home/showcase.js';
	import type { GraphicsApi } from '#features/shaders/model/graphics-api.js';
	import ShaderEditorPage from '#features/shaders/editor/ShaderEditorPage.svelte';
	import SeoHead from '#components/SeoHead.svelte';

	/** "New shader" clicked from this page keeps the same route, counting visits remounts the editor instead of leaving the old shader open. */
	let visit = $state(0);
	const example = $derived(SHOWCASE[page.url.searchParams.get('example') as GraphicsApi]);
	afterNavigate(({ from }) => {
		if (from?.route.id === '/new') visit += 1;
	});
</script>

<SeoHead
	title="Create New Shader - Shayders"
	description="Create a new GLSL or WGSL shader with our modern editor. Experiment with WebGL and WebGPU shaders in real-time."
/>

{#key visit}
	<ShaderEditorPage initialBuffers={example?.buffers} initialLanguage={example?.language} initialName={example?.name} />
{/key}
