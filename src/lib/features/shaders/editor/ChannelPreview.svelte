<script lang="ts">
	import { ImageOff, Keyboard, Layers } from '@lucide/svelte';
	import type { ChannelEntry } from '#features/shaders/model/shader-content.js';

	interface Props {
		channel: ChannelEntry;
		/** `cover` fills a tile, `contain` shows the whole picture. */
		fit: 'contain' | 'cover';
		iconSize: number;
		stream: MediaStream | null;
		thumbnails: Record<string, string>;
	}

	let { channel, fit, iconSize, stream, thumbnails }: Props = $props();

	/** Keyed by URL so picking a new file clears the error without any reset logic. */
	let failedUrl = $state<string | null>(null);

	const frame = $derived(['size-full', fit === 'cover' ? 'object-cover' : 'object-contain']);
	const fileFrame = $derived([frame, channel.vflip && '-scale-y-100']);
	const thumbnail = $derived(channel.bufferId ? thumbnails[channel.bufferId] : undefined);
</script>

{#if (channel.type === 'image' || channel.type === 'video') && channel.url && failedUrl === channel.url}
	<span class="flex size-full flex-col items-center justify-center gap-1 px-1 text-center text-10 text-red-400">
		<ImageOff size={iconSize} />
		Couldn't load {channel.type}
	</span>
{:else if channel.type === 'image' && channel.url}
	<!-- Not draggable, or nudging the picture drops it back on the strip as a new file. -->
	<img src={channel.url} alt="" draggable="false" onerror={() => (failedUrl = channel.url)} class={fileFrame} />
{:else if channel.type === 'video' && channel.url}
	<!-- Only the card plays it, the tiles show a still frame instead of decoding up to 8 more videos next to the canvas. -->
	<video src={channel.url} onerror={() => (failedUrl = channel.url)} class={fileFrame} autoplay={fit === 'contain'} preload="metadata" loop muted playsinline></video>
{:else if channel.type === 'webcam'}
	<video
		{@attach (video) => {
			video.srcObject = stream;
			if (stream) video.play().catch(() => {});
		}}
		class={frame}
		autoplay
		muted
		playsinline
	></video>
{:else if channel.type === 'buffer' && thumbnail}
	<img src={thumbnail} alt="" draggable="false" class={frame} />
{:else}
	<span class="flex size-full items-center justify-center text-accent">
		{#if channel.type === 'keyboard'}
			<Keyboard size={iconSize} />
		{:else}
			<Layers size={iconSize} />
		{/if}
	</span>
{/if}
