<script lang="ts" module>
	import type { GraphicsApi } from '#features/shaders/model/graphics-api.js';
	import type { ChannelFilter, ChannelWrap } from '#features/shaders/model/shader-content.js';
	import { channelSamplerName } from '#lib/wgsl/inputs.js';

	const CHANNEL_FILTER_OPTIONS = [
		{ label: 'Linear', value: 'linear' },
		{ label: 'Mipmap', value: 'linear-mipmap' },
		{ label: 'Nearest', value: 'nearest' },
	] as const satisfies readonly { label: string; value: ChannelFilter }[];

	const CHANNEL_WRAP_OPTIONS = [
		{ label: 'Clamp', value: 'clamp' },
		{ label: 'Repeat', value: 'repeat' },
	] as const satisfies readonly { label: string; value: ChannelWrap }[];

	const TEXTURE_READS: Readonly<Record<GraphicsApi, (channel: string) => string>> = {
		webgl: (channel) => `texture2D(${channel}, uv)`,
		webgl2: (channel) => `texture(${channel}, uv)`,
		webgpu: (channel) => `textureSample(${channel}, ${channelSamplerName(channel)}, uv)`,
	};

	/** How a shader reads the left arrow, key code 37. WebGL 1 has no `texelFetch`. */
	const KEY_READS: Readonly<Record<GraphicsApi, (channel: string) => string>> = {
		webgl: (channel) => `texture2D(${channel}, vec2(37.5 / 256.0, 0.5 / 3.0)).x`,
		webgl2: (channel) => `texelFetch(${channel}, ivec2(37, 0), 0).x`,
		webgpu: (channel) => `textureLoad(${channel}, vec2i(37, 0), 0).x`,
	};
</script>

<script lang="ts">
	import { Check, Copy, Image, Keyboard, Layers, type LucideIcon, Upload, Webcam, X } from '@lucide/svelte';
	import { page } from '$app/state';
	import Button from '#components/ui/Button.svelte';
	import { formatBytes } from '#features/shaders/assets/shader-asset-policy.js';
	import ChannelPreview from '#features/shaders/editor/ChannelPreview.svelte';
	import type { ChannelEntry, ShaderBuffer } from '#features/shaders/model/shader-content.js';

	interface Props {
		api: GraphicsApi;
		buffers: ShaderBuffer[];
		channel: ChannelEntry;
		/** Name of the source, empty for an empty channel. */
		label: string;
		message: { error: boolean; text: string } | undefined;
		onAssignBuffer: (buffer: ShaderBuffer) => void;
		onClose: () => void;
		onPickFile: () => void;
		onRemove: () => void;
		onStartWebcam: () => void;
		onUpdateChannel: (channel: ChannelEntry) => void;
		onUseKeyboard: () => void;
		readByCode: boolean;
		stream: MediaStream | null;
		thumbnails: Record<string, string>;
	}

	let { api, buffers, channel, label, message, onAssignBuffer, onClose, onPickFile, onRemove, onStartWebcam, onUpdateChannel, onUseKeyboard, readByCode, stream, thumbnails }: Props = $props();

	let copied = $state('');

	const name = $derived(`uChannel${channel.id}`);
	const isFile = $derived(channel.type === 'image' || channel.type === 'video');
	const read = $derived((channel.type === 'keyboard' ? KEY_READS : TEXTURE_READS)[api](name));
	const details = $derived([
		label || (readByCode ? 'Empty, the code reads it' : 'Empty'),
		channel.width && channel.height ? `${channel.width} x ${channel.height}` : '',
		channel.size ? formatBytes(channel.size) : '',
	].filter(Boolean).join(', '));

	async function copy(text: string) {
		await navigator.clipboard.writeText(text);
		copied = text;
		window.setTimeout(() => (copied = ''), 1500);
	}

	function update(patch: Partial<ChannelEntry>) {
		onUpdateChannel({ ...channel, ...patch });
	}
</script>

{#snippet source(text: string, Icon: LucideIcon, active: boolean, onclick: () => void, title?: string)}
	<Button {onclick} {title} aria-pressed={active} variant={active ? 'accent' : 'ghost'} size="xs" class="pointer-coarse:min-h-9" mono>
		<Icon size={13} />
		{text}
	</Button>
{/snippet}

{#snippet setting(text: string, value: string, options: readonly { label: string; value: string }[], onchange: (value: string) => void)}
	<label class="flex items-center gap-1.5">
		{text}
		<select {value} onchange={(event) => onchange(event.currentTarget.value)} class="rounded border border-border bg-background px-1.5 py-0.5 text-foreground pointer-coarse:py-1.5">
			{#each options as option (option.value)}
				<option value={option.value}>{option.label}</option>
			{/each}
		</select>
	</label>
{/snippet}

<div class="flex flex-col gap-3.5 sm:flex-row">
	<div class="relative h-40 shrink-0 overflow-hidden rounded-md border border-border bg-background sm:size-52.5">
		{#if channel.type}
			<ChannelPreview {channel} {stream} {thumbnails} fit="contain" iconSize={32} />
			{#if isFile}
				<button type="button" onclick={onPickFile} class="absolute bottom-1.5 right-1.5 flex items-center gap-1.5 rounded bg-black/70 px-2 py-1 text-11 text-foreground transition-colors hover:text-accent pointer-coarse:py-2.5">
					<Upload size={13} />
					Replace
				</button>
			{/if}
		{:else}
			<button type="button" onclick={onPickFile} class="flex size-full flex-col items-center justify-center gap-2 text-xs text-muted transition-colors hover:text-accent">
				<Upload size={20} />
				Pick an image or video
			</button>
		{/if}
	</div>

	<div class="flex min-w-0 flex-1 flex-col items-start gap-3 text-xs">
		<div class="flex w-full items-center gap-1">
			<span class="font-mono text-13 font-semibold text-accent">{name}</span>
			<button type="button" onclick={() => copy(name)} class="rounded p-1 text-subtle transition-colors hover:text-accent pointer-coarse:p-2.5" title="Copy {name}" aria-label="Copy {name}">
				{#if copied === name}
					<Check size={13} />
				{:else}
					<Copy size={13} />
				{/if}
			</button>
			<button type="button" onclick={onClose} class="ml-auto rounded p-1 text-subtle transition-colors hover:text-foreground pointer-coarse:p-2.5" title="Close" aria-label="Close">
				<X size={15} />
			</button>
		</div>

		<p class="-mt-1.5 max-w-full truncate text-subtle" title={details}>{details}</p>

		{#if message}
			<p class={['leading-relaxed', message.error ? 'text-red-400' : 'text-accent']}>{message.text}</p>
		{/if}

		<div class="flex flex-wrap gap-1.5">
			{@render source('File', Image, isFile, onPickFile)}
			{@render source('Webcam', Webcam, channel.type === 'webcam', onStartWebcam, channel.type === 'webcam' ? 'Restart webcam' : undefined)}
			{@render source('Keyboard', Keyboard, channel.type === 'keyboard', onUseKeyboard)}
			{#each buffers as buffer (buffer.id)}
				{@render source(buffer.label, Layers, channel.type === 'buffer' && channel.bufferId === buffer.id, () => onAssignBuffer(buffer))}
			{/each}
		</div>

		{#if channel.type && channel.type !== 'buffer' && channel.type !== 'keyboard'}
			<div class="flex flex-wrap items-center gap-x-3.5 gap-y-2 text-muted">
				{@render setting('Filter', channel.filter ?? 'linear', CHANNEL_FILTER_OPTIONS, (value) => update({ filter: value as ChannelFilter }))}
				{@render setting('Wrap', channel.wrap ?? 'clamp', CHANNEL_WRAP_OPTIONS, (value) => update({ wrap: value as ChannelWrap }))}
				<label class="flex items-center gap-1.5 pointer-coarse:min-h-9" title={api === 'webgpu' ? 'Gives the picture upside down to the shader' : 'GLSL counts y from the bottom, this gives the picture upright to the shader'}>
					<input type="checkbox" checked={channel.vflip ?? false} onchange={(event) => update({ vflip: event.currentTarget.checked })} class="size-3.5 rounded" />
					Flip V
				</label>
			</div>
		{/if}

		{#if channel.type === 'keyboard'}
			<p class="-mb-1.5 text-muted">Click the canvas first. Left arrow:</p>
		{/if}
		<button type="button" onclick={() => copy(read)} class="flex max-w-full items-center gap-2 rounded bg-background px-2 py-1 text-left font-mono text-11 leading-relaxed text-foreground transition-colors hover:text-accent pointer-coarse:py-2.5" title="Copy">
			<code class="min-w-0 wrap-anywhere">{read}</code>
			{#if copied === read}
				<Check size={12} class="shrink-0" />
			{:else}
				<Copy size={12} class="shrink-0 text-subtle" />
			{/if}
		</button>

		{#if (isFile || !channel.type) && !page.data.sessionUser}
			<p class="leading-relaxed text-muted">Uploads stay local until you log in.</p>
		{/if}

		{#if channel.type || message?.error}
			<button type="button" onclick={onRemove} class="rounded py-0.5 text-red-400 transition-colors hover:text-red-300 pointer-coarse:py-2">Remove</button>
		{/if}
	</div>
</div>
