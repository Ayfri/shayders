<script lang="ts">
	import { X } from '@lucide/svelte';
	import type { Snippet } from 'svelte';

	interface Props {
		children: Snippet;
		open: boolean;
		onClose?: () => void;
		title?: string;
	}

	let { children, open = false, onClose, title }: Props = $props();

	/** A text selection dragged out of the modal also ends with a click on the backdrop, only one that started there closes. */
	let pressedBackdrop = false;
</script>

<dialog
	{@attach (dialog) => {
		if (open) dialog.showModal();
		else if (dialog.open) dialog.close();
	}}
	aria-label={title}
	onpointerdown={(event) => (pressedBackdrop = event.target === event.currentTarget)}
	onclick={(event) => pressedBackdrop && event.target === event.currentTarget && onClose?.()}
	oncancel={(event) => {
		event.preventDefault();
		onClose?.();
	}}
	class="m-auto max-h-none max-w-none border-none bg-transparent p-0 backdrop:bg-black/60 backdrop:backdrop-blur-sm"
>
	<div class="flex max-h-[95dvh] w-140 max-w-[95vw] flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-2xl">
		{#if title}
			<div class="flex shrink-0 items-center justify-between border-b border-border bg-background px-5 py-3">
				<h2 class="text-sm font-semibold text-foreground">{title}</h2>
				<button onclick={onClose} aria-label="Close" class="rounded p-1 text-subtle transition-colors hover:bg-panel hover:text-foreground">
					<X size={14} />
				</button>
			</div>
		{/if}
		<div class="min-h-0 overflow-y-auto">{@render children()}</div>
	</div>
</dialog>
