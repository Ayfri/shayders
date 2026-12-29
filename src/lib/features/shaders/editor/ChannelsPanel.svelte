<script lang="ts">
	import { tick } from 'svelte';
	import { Plus } from '@lucide/svelte';
	import { page } from '$app/state';
	import { SessionExpiredError } from '#features/auth/auth-client.js';
	import {
		createLocalChannelEntry,
		createUploadedChannelEntry,
		getPreparationStatusLabel,
		getUploadStatusLabel,
		prepareChannelUpload,
		type PreparedChannelUpload,
		uploadPreparedChannelAsset,
	} from '#features/shaders/assets/channel-upload.js';
	import { formatBytes, SHADER_FILE_ACCEPT } from '#features/shaders/assets/shader-asset-policy.js';
	import ChannelCard from '#features/shaders/editor/ChannelCard.svelte';
	import ChannelPreview from '#features/shaders/editor/ChannelPreview.svelte';
	import type { GraphicsApi } from '#features/shaders/model/graphics-api.js';
	import { CHANNEL_SLOT_IDS, type ChannelEntry, type ShaderBuffer } from '#features/shaders/model/shader-content.js';
	import { getShaderState } from '#features/shaders/model/shader-state.svelte.js';

	interface Props {
		api: GraphicsApi;
		buffers: ShaderBuffer[];
		/** One entry per slot, at the index of its id. */
		channels: ChannelEntry[];
		onAllowWebcam: () => void;
		onChannelChange?: (channel: ChannelEntry) => void;
		thumbnails: Record<string, string>;
		webcamAllowed: boolean;
	}

	let { api, buffers, channels, onAllowWebcam, onChannelChange, thumbnails, webcamAllowed }: Props = $props();

	const EMPTY_BINARY_ASSET_FIELDS = {
		durationSeconds: null,
		height: null,
		mime: null,
		size: null,
		storageKey: null,
		width: null,
	} as const satisfies Pick<ChannelEntry, 'durationSeconds' | 'height' | 'mime' | 'size' | 'storageKey' | 'width'>;

	/** Only the last alternative captures. The others swallow what names a channel without reading it, like the macro a Shadertoy conversion writes for all four. */
	const CHANNEL_MENTION = /\/\/.*|\/\*[\s\S]*?\*\/|\buniform\b[^;]*;|#define iChannelResolution\b.*|\buChannel([0-7])\b/g;

	const cardId = $props.id();
	const shaderState = getShaderState();

	const assignableBuffers = $derived(buffers.filter((buffer) => buffer.id !== 'common' && buffer.id !== 'image'));
	/** `buffers` is replaced after a typing pause, and on every slider move: a single pass keeps that at 0.1 ms for 50 KB of code. */
	const readIds = $derived(new Set(buffers.flatMap(({ code }) => Array.from(code.matchAll(CHANNEL_MENTION), ([, id]) => id)).filter(Boolean).map(Number)));

	let webcamStreams = $state<(MediaStream | null)[]>(CHANNEL_SLOT_IDS.map(() => null));
	/** One message per slot, an upload status and an error never show together. */
	let slotMessages = $state.raw<Record<number, { error: boolean; text: string }>>({});
	/** Slot shown by the card, null while it is closed. */
	let selected = $state<number | null>(null);
	/** Slot a file dragged over the strip would fill. */
	let dropTarget = $state<number | null>(null);

	const tileIds = $derived(CHANNEL_SLOT_IDS.filter((id) => channels[id].type || readIds.has(id) || slotMessages[id]));
	const freeId = $derived(CHANNEL_SLOT_IDS.find((id) => !channels[id].type && !shaderState.uploads[id]));

	let card: HTMLDialogElement;
	let strip: HTMLDivElement;
	let fileInput: HTMLInputElement;
	let pickedId = 0;

	/** Slots with a `getUserMedia` call in flight, the stream only lands once it resolves and a rerun in between would open a second one. */
	const pendingWebcams = new Set<number>();
	let destroyed = false;

	function labelOf({ name, type }: ChannelEntry): string {
		if (type === 'webcam') return 'Webcam';
		if (type === 'keyboard') return 'Keyboard';
		return type ? (name ?? 'Buffer') : '';
	}

	function setMessage(id: number, text: string | null, error = false) {
		const { [id]: _previous, ...rest } = slotMessages;
		slotMessages = text ? { ...rest, [id]: { error, text } } : rest;
	}

	/** Clears a status after a delay, unless another message replaced it meanwhile. */
	function expireMessage(id: number, delay = 2500) {
		const message = slotMessages[id];
		window.setTimeout(() => slotMessages[id] === message && setMessage(id, null), delay);
	}

	function revokeObjectUrl(url: string | null | undefined) {
		if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
	}

	function stopWebcam(id: number) {
		webcamStreams[id]?.getTracks().forEach((track) => track.stop());
		webcamStreams[id] = null;
	}

	/** Swaps a slot's channel, voiding its running upload and releasing the previous blob URL and webcam. Sampler settings survive unless the slot is cleared. */
	function replaceChannel(id: number, next: Pick<ChannelEntry, 'bufferId' | 'name' | 'type' | 'url'>) {
		const existing = channels[id];
		shaderState.uploads[id] = null;
		revokeObjectUrl(existing.url);
		stopWebcam(id);
		setMessage(id, null);
		const settings = next.type ? { filter: existing.filter, vflip: existing.vflip, wrap: existing.wrap } : {};
		onChannelChange?.({ ...EMPTY_BINARY_ASSET_FIELDS, ...settings, ...next, id });
	}

	function keepLocalPreview(id: number, prepared: PreparedChannelUpload, message: string, delay: number) {
		const existing = channels[id];
		revokeObjectUrl(existing.url);
		onChannelChange?.(createLocalChannelEntry(id, existing, prepared, URL.createObjectURL(prepared.file)));
		setMessage(id, message);
		expireMessage(id, delay);
	}

	$effect(() => {
		if (!webcamAllowed) return;
		for (const id of CHANNEL_SLOT_IDS) {
			if (channels[id].type !== 'webcam' || webcamStreams[id] || pendingWebcams.has(id)) continue;
			pendingWebcams.add(id);
			navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user' } })
				.then((stream) => {
					if (destroyed || channels[id].type !== 'webcam') stream.getTracks().forEach((track) => track.stop());
					else webcamStreams[id] = stream;
				})
				.catch((error) => console.error('Webcam access denied:', error))
				.finally(() => pendingWebcams.delete(id));
		}
	});

	/** A discarded draft or a new file takes a slot from the webcam without going through `replaceChannel`. */
	$effect(() => {
		for (const id of CHANNEL_SLOT_IDS) if (channels[id].type !== 'webcam') stopWebcam(id);
	});

	$effect(() => () => {
		destroyed = true;
		CHANNEL_SLOT_IDS.forEach(stopWebcam);
	});

	/** A discarded draft drops every running upload, their status lines go with them. */
	$effect(() => {
		void shaderState.uploads;
		slotMessages = {};
	});

	/** Whatever takes the slot meanwhile voids the file: Remove, another source, another file or a discarded draft. */
	async function handleFile(id: number, file: File) {
		const token = Symbol();
		shaderState.uploads[id] = token;
		const voided = () => shaderState.uploads[id] !== token;
		let prepared: PreparedChannelUpload | null = null;

		try {
			setMessage(id, getPreparationStatusLabel(file));
			prepared = await prepareChannelUpload(file);
			if (voided()) return;
			if (!page.data.sessionUser) {
				keepLocalPreview(id, prepared, 'Local preview only. Log in to persist assets.', 4000);
				return;
			}

			setMessage(id, getUploadStatusLabel(prepared));
			const upload = await uploadPreparedChannelAsset(prepared, channels[id].storageKey);
			/** A file stored for nothing is left to the server, which deletes unreferenced assets. */
			if (voided()) return;
			/** Read again, the sampler settings may have changed meanwhile. */
			const existing = channels[id];
			revokeObjectUrl(existing.url);
			onChannelChange?.(createUploadedChannelEntry(id, existing, upload));
			setMessage(id, `Uploaded ${formatBytes(upload.asset.size)}. ${formatBytes(upload.quota.usedBytes)} / ${formatBytes(upload.quota.totalBytes)} used.`);
			expireMessage(id);
		} catch (err) {
			if (voided()) return;
			if (err instanceof SessionExpiredError && prepared) {
				keepLocalPreview(id, prepared, 'Session expired. Logged out. Asset kept as local preview only. Log in again to persist it.', 5000);
			} else {
				setMessage(id, err instanceof Error ? err.message : 'Failed to process asset.', true);
			}
		} finally {
			if (!voided()) shaderState.uploads[id] = null;
		}
	}

	function pickFile(id: number) {
		pickedId = id;
		/** The button that asked for the file may be gone once it loads, the focus stays in the card. */
		card.focus();
		fileInput.click();
	}

	/**
	 * `popovertarget` keeps a click on the open tile from dismissing the card before this runs, its own toggle is replaced by this one.
	 * The other tiles drop it while the card is open: Chrome reads every invoker of an open popover as expanded.
	 */
	async function toggleCard(event: MouseEvent, id: number) {
		event.preventDefault();
		if (selected === id) return card.hidePopover();
		selected = id;
		await tick();
		card.togglePopover(true);
		card.focus();
	}

	/** Focus inside the card would be lost with it, it goes back to the tile of its slot. */
	function returnFocus(event: ToggleEvent) {
		if (event.newState === 'closed' && card.contains(document.activeElement)) strip.querySelector<HTMLElement>(`[data-slot="${selected}"], [data-add]`)?.focus();
	}

	/** A file goes to the slot of the card or of the tile it is dropped on, and to the first free one elsewhere on the strip. */
	function slotUnder({ currentTarget, target }: DragEvent): number | undefined {
		if (currentTarget === card) return selected ?? undefined;
		const tile = (target as Element).closest<HTMLElement>('[data-slot]');
		return tile ? Number(tile.dataset.slot) : freeId;
	}

	function handleDrag(event: DragEvent & { currentTarget: HTMLElement }) {
		if (event.type === 'dragleave') {
			if (!event.currentTarget.contains(event.relatedTarget as Node | null)) dropTarget = null;
			return;
		}
		if (!event.dataTransfer?.types.includes('Files')) return;
		event.preventDefault();
		const id = slotUnder(event);
		if (event.type !== 'drop') {
			dropTarget = id ?? null;
			return;
		}
		dropTarget = null;
		const file = event.dataTransfer.files[0];
		if (file && id !== undefined) void handleFile(id, file);
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	bind:this={strip}
	class="channel-strip flex shrink-0 gap-2 overflow-x-auto overflow-y-hidden border-b border-border bg-panel px-3 py-2.5"
	ondragover={handleDrag}
	ondragleave={handleDrag}
	ondrop={handleDrag}
>
	{#each tileIds as id (id)}
		{const channel = $derived(channels[id])}
		{const message = $derived(slotMessages[id])}
		{const label = $derived(labelOf(channel))}
		{const live = $derived(channel.type === 'buffer' || channel.type === 'keyboard' || channel.type === 'webcam')}
		{const icon = $derived(channel.type === 'keyboard' || (channel.type === 'buffer' && !thumbnails[channel.bufferId ?? '']))}
		<button
			type="button"
			data-slot={id}
			popovertarget={selected === null || selected === id ? cardId : undefined}
			onclick={(event) => toggleCard(event, id)}
			aria-haspopup="dialog"
			aria-expanded={selected === id}
			aria-label="uChannel{id}: {label || (readIds.has(id) ? 'empty, read by the code' : 'empty')}{message ? `. ${message.text}` : ''}"
			title={message?.text ?? (label || undefined)}
			class={[
				'relative h-15 shrink-0 overflow-hidden rounded-md border bg-background transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
				message || (channel.type && !icon) ? 'w-26.5' : icon ? 'w-18' : 'w-21',
				!channel.type && 'border-dashed text-amber-300',
				selected === id || dropTarget === id ? 'border-accent ring-1 ring-accent' : message?.error ? 'border-red-500' : channel.type ? 'border-muted/25 hover:border-accent/60' : 'border-amber-500/70 hover:border-amber-300',
			]}
		>
			{#if channel.type}
				<span class={['absolute inset-0', icon && 'pb-3.5']}>
					<ChannelPreview {channel} stream={webcamStreams[id]} {thumbnails} fit="cover" iconSize={20} />
				</span>
				{#if !message}
					<span class="absolute inset-x-0 bottom-0 truncate bg-black/70 px-1.5 py-0.5 text-10 leading-3 text-foreground">{label}</span>
				{/if}
			{:else if !message}
				<span class="flex size-full flex-col items-center justify-center gap-1 text-10">
					<Plus size={16} />
					Read by code
				</span>
			{/if}
			{#if message}
				<span class="absolute inset-0 flex items-center justify-center bg-black/80 px-1 pt-4">
					<span class={['line-clamp-3 text-10 leading-3', message.error ? 'text-red-400' : 'text-accent']}>{message.text}</span>
				</span>
			{/if}
			<span class={['absolute left-1 top-1 min-w-4 rounded bg-black/70 px-1 font-mono text-10 font-semibold leading-4', live ? 'text-accent' : 'text-white']}>{id}</span>
		</button>
	{/each}

	{#if freeId !== undefined}
		<!-- An empty slot open in the card has no tile: the "+" stands for it and closes it like a tile would. -->
		{const slot = $derived(selected !== null && !tileIds.includes(selected) ? selected : freeId)}
		{const active = $derived(slot === selected || (dropTarget !== null && !tileIds.includes(dropTarget)))}
		<button
			type="button"
			data-add
			popovertarget={selected === null || selected === slot ? cardId : undefined}
			onclick={(event) => toggleCard(event, slot)}
			aria-haspopup="dialog"
			aria-expanded={slot === selected}
			aria-label={tileIds.length > 0 ? 'Add a channel' : undefined}
			title="Add a channel"
			class={[
				'flex h-15 shrink-0 items-center justify-center gap-2.5 rounded-md border border-dashed text-subtle transition-colors hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
				tileIds.length > 0 ? 'w-11' : 'px-4 text-left',
				active ? 'border-accent ring-1 ring-accent' : 'border-muted/40',
			]}
		>
			<Plus size={18} class="shrink-0" />
			{#if tileIds.length === 0}
				<span class="flex flex-col gap-0.5 text-xs">
					Add a channel
					<span class="text-11">Image, video, webcam or keyboard</span>
				</span>
			{/if}
		</button>
	{/if}
</div>

<p class="sr-only" aria-live="polite">{Object.entries(slotMessages).map(([id, { text }]) => `uChannel${id}: ${text}`).join(' ')}</p>

<dialog
	bind:this={card}
	id={cardId}
	popover="auto"
	tabindex="-1"
	aria-label={selected === null ? 'Channel' : `uChannel${selected}`}
	onbeforetoggle={returnFocus}
	ontoggle={(event) => {
		if (event.newState === 'closed') selected = null;
	}}
	ondragover={handleDrag}
	ondragleave={handleDrag}
	ondrop={handleDrag}
	class="channel-card border border-muted/30 bg-panel p-3 font-sans text-foreground shadow-2xl focus-visible:border-accent/60 focus-visible:outline-none"
>
	{#if selected !== null}
		{const id = $derived(selected)}
		<ChannelCard
			{api}
			buffers={assignableBuffers}
			channel={channels[id]}
			label={labelOf(channels[id])}
			message={slotMessages[id]}
			readByCode={readIds.has(id)}
			stream={webcamStreams[id]}
			{thumbnails}
			onAssignBuffer={(buffer) => replaceChannel(id, { bufferId: buffer.id, name: buffer.label, type: 'buffer', url: null })}
			onClose={() => card.hidePopover()}
			onPickFile={() => pickFile(id)}
			onRemove={() => {
				card.focus();
				replaceChannel(id, { bufferId: null, name: null, type: null, url: null });
			}}
			onStartWebcam={() => {
				replaceChannel(id, { bufferId: null, name: 'Webcam', type: 'webcam', url: 'webcam' });
				onAllowWebcam();
			}}
			onUpdateChannel={(channel) => onChannelChange?.(channel)}
			onUseKeyboard={() => replaceChannel(id, { bufferId: null, name: 'Keyboard', type: 'keyboard', url: null })}
		/>
	{/if}
</dialog>

<input
	bind:this={fileInput}
	type="file"
	accept={SHADER_FILE_ACCEPT}
	class="hidden"
	onchange={(event) => {
		const file = event.currentTarget.files?.[0];
		/** Lets the same file be picked again. */
		event.currentTarget.value = '';
		if (file) void handleFile(pickedId, file);
	}}
/>

<style>
	.channel-strip {
		anchor-name: --channel-strip;
	}

	/** A bottom sheet on phones, and where CSS anchor positioning is missing (before Safari 26, Firefox 147 and Chrome 125). */
	.channel-card {
		inset: auto 0 0;
		width: min(35rem, 100%);
		max-height: calc(100dvh - 1rem);
		margin: 0 auto;
		overflow-y: auto;
		border-radius: 0.75rem 0.75rem 0 0;
	}

	/** Same phone sizes as the `wide` variant of `layout.css` uses for a sideways one, plus narrow screens. */
	@media (width >= 40rem) and (height >= 32rem) {
		@supports (anchor-name: --a) {
			.channel-card {
				position-anchor: --channel-strip;
				/** Under the strip, pushed left over the canvas when the panel is narrower than the card. */
				inset: anchor(bottom) auto 0.5rem max(0.5rem, min(anchor(left) + 0.75rem, 100% - 35.5rem));
				/** As tall as its content up to the room beside the strip, then it scrolls. Above the strip when there is more room there. */
				height: auto;
				max-height: fit-content;
				/** The `auto` side takes the spare room, which keeps the card against the strip once `flip-block` swaps the two. */
				margin: 0.5rem 0 auto;
				position-try-fallbacks: flip-block;
				position-try-order: most-height;
				border-radius: 0.625rem;
			}
		}
	}
</style>
