<script lang="ts">
	import { KeyRound } from '@lucide/svelte';
	import SeoHead from '#components/SeoHead.svelte';
	import AuthField from '#features/auth/AuthField.svelte';
	import AuthForm from '#features/auth/AuthForm.svelte';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
</script>

<SeoHead title="New Password - Shayders" description="Choose a new password for your Shayders account." robots="noindex, nofollow" />

<AuthForm title="Choose a new password" error={form?.error} submitIcon={KeyRound} submitLabel="Change password">
	<AuthField id="password" label="New password (at least 8 characters)" type="password" name="password" autocomplete="new-password" minlength={8} placeholder="••••••••" />
	<AuthField id="passwordConfirm" label="Confirm new password" type="password" name="passwordConfirm" autocomplete="new-password" minlength={8} placeholder="••••••••" />

	{#snippet footer()}
		<p class="mt-6 text-center text-sm text-muted">
			<a href="/forgot-password" class="font-medium text-accent transition-colors hover:text-accent-light">Ask for a new link</a>
		</p>
	{/snippet}
</AuthForm>
