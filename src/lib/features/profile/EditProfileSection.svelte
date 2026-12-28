<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { Camera, Check, Eye, EyeOff, KeyRound, RefreshCw } from '@lucide/svelte';
	import Button from '#components/ui/Button.svelte';
	import UserAvatar from '#components/ui/UserAvatar.svelte';
	import { endClientSession } from '#features/auth/auth-client.js';
	import { getAvatarUrl, SESSION_DEPENDENCY } from '#features/auth/auth-shared.js';

	interface Props {
		initialName?: string;
	}

	let { initialName = '' }: Props = $props();

	/** One per settings form, each posts to its own action of the profile page. */
	class SettingsForm {
		error = $state('');
		pending = $state(false);
		saved = $state(false);
		readonly #onSaved: () => void;
		readonly #savedMs: number;

		constructor(savedMs = 2000, onSaved: () => void = () => {}) {
			this.#savedMs = savedMs;
			this.#onSaved = onSaved;
		}

		readonly submit: SubmitFunction<undefined, { error: string }> = () => {
			this.pending = true;
			this.error = '';
			this.saved = false;

			return async ({ result }) => {
				if (result.type === 'success') {
					/** Not `update()`, which would reload the whole page. */
					await invalidate(SESSION_DEPENDENCY);
					this.#onSaved();
					this.saved = true;
					window.setTimeout(() => (this.saved = false), this.#savedMs);
				} else if (result.type === 'failure') {
					this.error = result.data?.error ?? '';
				} else if (result.type === 'error') {
					if (result.status === 401) await endClientSession();
					/** No status means the request never got an answer, its message is only "Internal Error". */
					this.error = result.status ? result.error.message : 'The request could not be sent. Try again in a moment.';
				}
				this.pending = false;
			};
		};
	}

	/** Follows the saved name, typing overrides it until the next save reloads the session. */
	let name = $derived(page.data.sessionUser?.name ?? initialName);
	const nameForm = new SettingsForm();

	let avatarInput = $state<HTMLInputElement | null>(null);
	const avatarForm = new SettingsForm();

	let oldPassword = $state('');
	let newPassword = $state('');
	let newPasswordConfirm = $state('');
	let showOld = $state(false);
	let showNew = $state(false);
	const passwordForm = new SettingsForm(3000, () => {
		oldPassword = '';
		newPassword = '';
		newPasswordConfirm = '';
	});
</script>

{#snippet revealToggle(shown: boolean, toggle: () => void)}
	<button
		type="button"
		onclick={toggle}
		tabindex="-1"
		aria-label={shown ? 'Hide password' : 'Show password'}
		class="absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle transition-colors hover:text-muted"
	>
		{#if shown}<EyeOff size={14} />{:else}<Eye size={14} />{/if}
	</button>
{/snippet}

<div class="space-y-8 rounded-xl border border-border bg-surface p-5 sm:p-6">
	<h3 class="text-sm font-medium text-foreground">Profile</h3>

	<div class="flex items-start gap-6">
		<form method="POST" action="?/avatar" enctype="multipart/form-data" {@attach enhance(avatarForm.submit)} class="flex shrink-0 flex-col items-center gap-1">
			<button
				type="button"
				onclick={() => avatarInput?.click()}
				disabled={avatarForm.pending}
				title="Change avatar"
				aria-label="Change avatar"
				class="group relative overflow-hidden rounded-full disabled:opacity-60"
			>
				<UserAvatar src={page.data.sessionUser && getAvatarUrl(page.data.sessionUser)} alt="Avatar" size={16} />
				<div class="absolute inset-0 flex items-center justify-center bg-black/60 opacity-0 transition-opacity group-hover:opacity-100">
					{#if avatarForm.pending}
						<RefreshCw size={16} class="animate-spin text-white" />
					{:else}
						<Camera size={16} class="text-white" />
					{/if}
				</div>
			</button>
			{#if avatarForm.error}
				<p class="max-w-20 text-center text-xs text-red-300">{avatarForm.error}</p>
			{/if}
			<input bind:this={avatarInput} type="file" name="avatar" accept="image/*" class="sr-only" onchange={(event) => event.currentTarget.form?.requestSubmit()} />
		</form>

		<form method="POST" action="?/name" {@attach enhance(nameForm.submit)} class="flex-1 space-y-1.5">
			<label for="profile-name" class="block text-xs text-muted">Display name</label>
			<div class="flex gap-2">
				<input id="profile-name" bind:value={name} type="text" name="name" placeholder="Display name" class="field flex-1 px-3 py-1.5" />
				<Button type="submit" disabled={nameForm.pending || !name.trim()} class="min-w-16">
					{#if nameForm.pending}
						<RefreshCw size={13} class="animate-spin" />
					{:else if nameForm.saved}
						<Check size={13} class="text-green-400" />
					{:else}
						Save
					{/if}
				</Button>
			</div>
			{#if nameForm.error}
				<p class="text-xs text-red-300">{nameForm.error}</p>
			{/if}
		</form>
	</div>

	<form method="POST" action="?/password" {@attach enhance(passwordForm.submit)} class="space-y-3 border-t border-border pt-6">
		<h4 class="text-xs font-medium uppercase tracking-wide text-muted">Change password</h4>
		<div class="max-w-xs space-y-2">
			<input type="text" name="username" autocomplete="username" value={page.data.sessionUser?.email ?? ''} hidden />
			<div class="relative">
				<input bind:value={oldPassword} type={showOld ? 'text' : 'password'} name="oldPassword" autocomplete="current-password" placeholder="Current password" aria-label="Current password" class="field px-3 py-1.5 pr-9" />
				{@render revealToggle(showOld, () => (showOld = !showOld))}
			</div>
			<div class="relative">
				<input bind:value={newPassword} type={showNew ? 'text' : 'password'} name="password" autocomplete="new-password" placeholder="New password" aria-label="New password" class="field px-3 py-1.5 pr-9" />
				{@render revealToggle(showNew, () => (showNew = !showNew))}
			</div>
			<input bind:value={newPasswordConfirm} type="password" name="passwordConfirm" autocomplete="new-password" placeholder="Confirm new password" aria-label="Confirm new password" class="field px-3 py-1.5" />
			{#if passwordForm.error}
				<p class="text-xs text-red-300">{passwordForm.error}</p>
			{/if}
			{#if passwordForm.saved}
				<p class="flex items-center gap-1.5 text-xs text-green-400"><Check size={12} /> Password updated.</p>
			{/if}
			<Button type="submit" disabled={passwordForm.pending || !oldPassword || !newPassword || !newPasswordConfirm}>
				{#if passwordForm.pending}
					<RefreshCw size={13} class="animate-spin" />
					Updating…
				{:else}
					<KeyRound size={14} />
					Update password
				{/if}
			</Button>
		</div>
	</form>
</div>
