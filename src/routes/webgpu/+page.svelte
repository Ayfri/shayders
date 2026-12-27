<script lang="ts">
	import { onMount } from 'svelte';
	import { Check, CircleAlert, CircleCheck, Loader, X } from '@lucide/svelte';
	import SeoHead from '#components/SeoHead.svelte';
	import { formatBytes } from '#features/shaders/assets/shader-asset-policy.js';
	import { type Capability, FEATURE_GROUPS, LANGUAGE_FEATURES, LIMITS, readWebGpuReport, type WebGpuReport } from '#features/shaders/webgpu/capabilities.js';
	import WebGpuDemo from '#features/shaders/webgpu/WebGpuDemo.svelte';
	import { plural } from '#lib/format.js';
	import { SITE_NAME } from '#lib/site.js';

	const STATUS = {
		checking: { text: 'Asking your browser what it supports.', title: 'Checking WebGPU' },
		insecure: { text: 'Browsers only turn WebGPU on for pages opened over HTTPS.', title: 'WebGPU needs a secure page' },
		'no-adapter': { text: 'Your browser has WebGPU but found no graphics card it can use. Turning on hardware acceleration in its settings usually fixes it.', title: 'No usable graphics card' },
		ready: { text: 'WGSL shaders run on this device, compute included.', title: 'WebGPU works here' },
		unsupported: { text: 'This browser has no WebGPU, or has it turned off. An up-to-date Chrome or Edge on a computer is the safest choice.', title: 'WebGPU is not available' },
	} as const;

	let report = $state.raw<WebGpuReport>({ status: 'checking' });

	const ready = $derived(report.status === 'ready' ? report : null);
	const status = $derived(STATUS[report.status]);
	const features = $derived<ReadonlySet<string> | undefined>(ready?.adapter.features);
	const knownFeatures = FEATURE_GROUPS.flatMap((group) => group.features);
	const supportedCount = $derived(knownFeatures.filter(({ name }) => features?.has(name)).length);
	/** Experimental or newer than the lists of this page. */
	const otherFeatures = $derived([...(features ?? [])].filter((name) => !knownFeatures.some((feature) => feature.name === name)));
	const otherLanguageFeatures = $derived([...(ready?.languageFeatures ?? [])].filter((name) => !LANGUAGE_FEATURES.some((feature) => feature.name === name)));

	const adapterInfo = $derived.by(() => {
		if (!ready) return [];
		const { architecture, description, device, isFallbackAdapter, subgroupMaxSize, subgroupMinSize, vendor } = ready.adapter.info;
		return [
			['Vendor', vendor],
			['Architecture', architecture],
			['Device', device],
			['Description', description],
			['Runs on', isFallbackAdapter ? 'the processor, much slower than a graphics card' : 'the graphics card'],
			['Subgroup size', features?.has('subgroups') ? `${subgroupMinSize} to ${subgroupMaxSize}` : ''],
		].filter(([, value]) => value);
	});

	/** `undefined` for limits the browser doesn't know yet, `maxImmediateSize` is newer than the TypeScript types. */
	function readLimit(name: string): number | undefined {
		return ready?.adapter.limits[name as keyof GPUSupportedLimits] as number | undefined;
	}

	onMount(() => {
		void readWebGpuReport().then((value) => (report = value));
	});
</script>

<SeoHead
	title="WebGPU support - {SITE_NAME}"
	description="Check whether WebGPU works in your browser, with every WebGPU and WGSL feature explained, the limits of your graphics card and a live compute shader."
/>

{#snippet capabilityList(capabilities: readonly Capability[], supported: ReadonlySet<string> | undefined)}
	<ul class="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
		{#each capabilities as { description, name } (name)}
			{const isSupported = $derived(supported?.has(name))}
			<li class="flex items-start gap-3 px-4 py-3">
				{#if supported}
					<span class={['mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full', isSupported ? 'bg-accent/15 text-accent' : 'bg-panel text-subtle']}>
						{#if isSupported}<Check size={13} />{:else}<X size={13} />{/if}
					</span>
				{/if}
				<div class="min-w-0 flex-1">
					<p class={['font-mono text-13 wrap-anywhere', isSupported === false ? 'text-muted' : 'text-foreground']}>{name}</p>
					<p class="mt-1 text-sm leading-5 text-muted">{description}</p>
				</div>
				{#if supported}
					<span class={['shrink-0 text-xs leading-5', isSupported ? 'text-accent' : 'text-subtle']}>{isSupported ? 'Supported' : 'Missing'}</span>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet otherNames(names: string[])}
	{#if names.length > 0}
		<p class="mt-3 text-sm leading-6 text-muted">
			This browser also reports
			{#each names as name, index (name)}{index > 0 ? ', ' : ''}<code class="font-mono text-13 wrap-anywhere text-foreground">{name}</code>{/each}, not part of the lists above.
		</p>
	{/if}
{/snippet}

<div class="min-h-full bg-background text-foreground">
	<section class="relative isolate overflow-hidden border-b border-border">
		<div class="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_70%_120%_at_15%_0%,--alpha(var(--color-accent)/12%),transparent_70%)]"></div>
		<div class="mx-auto max-w-5xl px-6 py-12 lg:px-10 lg:py-16">
			<h1 class="text-3xl font-bold tracking-tight text-white sm:text-4xl">WebGPU on this device</h1>
			<p class="mt-3 max-w-2xl text-sm leading-6 text-muted">
				WebGPU is the successor of WebGL. Its shaders are written in WGSL, and compute shaders can write anywhere in a texture instead of coloring one pixel at a time. What this page finds out about your device stays in your browser.
			</p>

			<div class="mt-8 rounded-xl border border-border bg-surface p-4 sm:p-5">
				<div role="status" class="flex items-start gap-3">
					{#if report.status === 'ready'}
						<CircleCheck size={20} class="mt-0.5 shrink-0 text-accent" />
					{:else if report.status === 'checking'}
						<Loader size={20} class="mt-0.5 shrink-0 text-muted" />
					{:else}
						<CircleAlert size={20} class="mt-0.5 shrink-0 text-red-300" />
					{/if}
					<div>
						<p class="font-semibold text-white">{status.title}</p>
						<p class="mt-1 text-sm leading-6 text-muted">{status.text}</p>
					</div>
				</div>
				{#if adapterInfo.length > 0}
					<dl class="mt-4 grid grid-cols-1 gap-x-8 gap-y-3 border-t border-border pt-4 text-sm min-[400px]:grid-cols-2 lg:grid-cols-3">
						{#each adapterInfo as [label, value] (label)}
							<div class="min-w-0">
								<dt class="text-xs text-subtle">{label}</dt>
								<dd class="mt-0.5 wrap-anywhere text-foreground">{value}</dd>
							</div>
						{/each}
					</dl>
				{/if}
			</div>
		</div>
	</section>

	<div class="mx-auto flex max-w-5xl flex-col gap-12 px-6 py-10 lg:px-10">
		{#if ready}
			<section>
				<h2 class="mb-4 text-xl font-semibold text-white">Live demo</h2>
				<WebGpuDemo />
			</section>
		{/if}

		<section>
			<h2 class="text-xl font-semibold text-white">
				Optional features
				{#if ready}<span class="ml-1 text-sm font-normal text-subtle">{supportedCount} of {plural(knownFeatures.length, 'feature')} supported</span>{/if}
			</h2>
			<p class="mt-2 max-w-2xl text-sm leading-6 text-muted">Extras a page can ask for, they depend on the graphics card, the system and the browser.</p>
			<div class="mt-6 flex flex-col gap-8">
				{#each FEATURE_GROUPS as group (group.title)}
					<div>
						<h3 class="mb-3 text-sm font-semibold text-foreground">{group.title}</h3>
						{@render capabilityList(group.features, features)}
					</div>
				{/each}
			</div>
			{@render otherNames(otherFeatures)}
		</section>

		<section>
			<h2 class="text-xl font-semibold text-white">WGSL language features</h2>
			<p class="mt-2 mb-6 max-w-2xl text-sm leading-6 text-muted">Additions to the shader language itself. They only depend on the browser and need nothing to turn on.</p>
			{@render capabilityList(LANGUAGE_FEATURES, ready?.languageFeatures)}
			{@render otherNames(otherLanguageFeatures)}
		</section>

		<section>
			<h2 class="text-xl font-semibold text-white">Main limits</h2>
			<p class="mt-2 mb-6 max-w-2xl text-sm leading-6 text-muted">The default is what every WebGPU device offers, a page has to ask to go higher.</p>
			<div class="overflow-hidden rounded-xl border border-border bg-surface">
				<table class="w-full text-left text-sm">
					<thead class="border-b border-border text-xs text-subtle">
						<tr>
							<th scope="col" class="px-4 py-2.5 font-medium">Limit</th>
							<th scope="col" class="px-2 py-2.5 text-right font-medium">Default</th>
							<th scope="col" class="px-4 py-2.5 text-right font-medium">Here</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-border">
						{#each LIMITS as limit (limit.name)}
							{const value = $derived(readLimit(limit.name))}
							{const format = (amount: number) => (limit.bytes ? formatBytes(amount) : amount.toLocaleString('en-US'))}
							<tr>
								<th scope="row" class="px-4 py-3 font-normal">
									<span class="text-foreground">{limit.label}</span>
									<span class="mt-0.5 block font-mono text-xs wrap-anywhere text-subtle">{limit.name}</span>
								</th>
								<td class="px-2 py-3 text-right whitespace-nowrap text-muted">{format(limit.default)}</td>
								<td class={['px-4 py-3 text-right whitespace-nowrap', value !== undefined && value > limit.default ? 'text-accent' : 'text-foreground']}>
									{#if value !== undefined}{format(value)}{:else if ready}<span class="text-subtle">Unknown</span>{:else}<span class="text-subtle">-</span>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>
	</div>
</div>
