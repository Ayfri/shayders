<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import ShaderEditorPage from '#features/shaders/editor/ShaderEditorPage.svelte';
	import SeoHead from '#components/SeoHead.svelte';

	/** "New shader" clicked from this page keeps the same route, counting visits remounts the editor instead of leaving the old shader open. */
	let visit = $state(0);
	afterNavigate(({ from }) => {
		if (from?.route.id === '/new') visit += 1;
	});
</script>

<SeoHead
	title="Create New Shader - Shayders"
	description="Create a new GLSL or WGSL shader with our modern editor. Experiment with WebGL and WebGPU shaders in real-time."
/>

{#key visit}
	<ShaderEditorPage />
{/key}
