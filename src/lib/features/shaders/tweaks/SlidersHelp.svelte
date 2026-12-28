<script lang="ts">
	import Modal from '#components/ui/Modal.svelte';
	import type { ShaderLanguage } from '#features/shaders/model/graphics-api.js';

	interface Props {
		language: ShaderLanguage;
		onClose: () => void;
		open: boolean;
	}

	let { language, onClose, open }: Props = $props();

	const EXAMPLES: Record<ShaderLanguage, { automatic: string[]; color: string; hide: string; integer: string; named: string; range: string }> = {
		glsl: {
			automatic: ['float petalSize = 0.5;', 'vec3 sky = vec3(0.1, 0.4, 0.8);'],
			color: 'vec3 sky = vec3(0.1, 0.4, 0.8); // Evening sky [color]',
			hide: 'float gamma = 2.2; // [hide]',
			integer: 'int petals = 6; // Petals [3, 12]',
			named: 'float s = 0.5; // Petal size [0, 2]',
			range: 'float drift = 0.2; // [-1, 1]',
		},
		wgsl: {
			automatic: ['let petalSize = 0.5;', 'let sky = vec3f(0.1, 0.4, 0.8);'],
			color: 'let sky = vec3f(0.1, 0.4, 0.8); // Evening sky [color]',
			hide: 'let gamma = 2.2; // [hide]',
			integer: 'let petals = 6; // Petals [3, 12]',
			named: 'let s = 0.5; // Petal size [0, 2]',
			range: 'let drift = 0.2; // [-1, 1]',
		},
	};

	const example = $derived(EXAMPLES[language]);
</script>

{#snippet entry(code: string, effect: string)}
	{const comment = $derived(code.indexOf('//'))}
	<div class="flex flex-col gap-1">
		<dt><code class="block overflow-x-auto whitespace-pre rounded bg-background px-3 py-2 text-xs text-muted">{code.slice(0, comment)}<span class="text-accent">{code.slice(comment)}</span></code></dt>
		<dd class="text-muted">{effect}</dd>
	</div>
{/snippet}

<Modal {onClose} {open} title="How sliders work">
	<div class="flex flex-col gap-5 p-5 text-sm leading-6">
		<section class="flex flex-col gap-2">
			<h3 class="font-semibold text-foreground">Without writing anything</h3>
			<p class="text-muted">Numbers of your code become sliders, and a vec3 of three numbers from 0 to 1 becomes a color. The variable gives the name.</p>
			<code class="block overflow-x-auto whitespace-pre rounded bg-background px-3 py-2 text-xs text-muted">{example.automatic.join('\n')}</code>
			<p class="text-muted">Moving a slider rewrites the number in the code. Visitors of a public shader get the same sliders, without changing your version.</p>
		</section>

		<section class="flex flex-col gap-3">
			<h3 class="font-semibold text-foreground">With a comment at the end of the line</h3>
			<dl class="flex flex-col gap-3">
				{@render entry(example.named, 'Sets the name, the lowest and the highest value, and moves the slider to the top of the list.')}
				{@render entry(example.range, 'Sets only the range, the variable still gives the name.')}
				{@render entry(example.integer, 'A number written without a dot or an f suffix moves by whole steps.')}
				{@render entry(example.color, 'Names a color.')}
				{@render entry(example.hide, 'Removes the sliders of this line.')}
			</dl>
		</section>

		<section class="flex flex-col gap-2">
			<h3 class="font-semibold text-foreground">A number is missing?</h3>
			<ul class="flex list-disc flex-col gap-1 pl-5 text-muted">
				<li>Zeros, common values inside a formula like 0.5 or 1.0, and numbers of random functions are left out. A comment with a range brings them back.</li>
				<li>A comment controls the first number of its line, give the others their own line.</li>
				<li>Loops and array sizes can't have a slider, because a wrong value there can freeze or break the shader.</li>
			</ul>
		</section>
	</div>
</Modal>
