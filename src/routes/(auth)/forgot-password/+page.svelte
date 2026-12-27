<script lang="ts">
	import { page } from '$app/state';
	import { KeyRound } from '@lucide/svelte';
	import SeoHead from '#components/SeoHead.svelte';
	import AuthField from '#features/auth/AuthField.svelte';
	import AuthForm from '#features/auth/AuthForm.svelte';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
</script>

<SeoHead
	title="Forgot Password - Shayders"
	description="Get an email to reset the password of your Shayders account."
	robots="noindex, follow"
/>

<AuthForm title="Forgot your password?" error={form?.error} submitIcon={KeyRound} submitLabel="Send reset link">
	<p role="status" class="-mt-2 text-center text-sm text-muted wrap-anywhere">
		{#if form?.sent}
			If an account uses <span class="font-medium text-foreground">{form.email}</span>, a reset link is on its way. Check your spam folder too.
		{:else}
			Enter your account's email and we'll send you a link to choose a new one.
		{/if}
	</p>
	<AuthField id="email" label="Email address" type="email" name="email" autocomplete="email" value={form?.email ?? ''} placeholder="you@example.com" />

	{#snippet footer()}
		<p class="mt-6 text-center text-sm text-muted">
			<a href="/login{page.url.search}" class="font-medium text-accent transition-colors hover:text-accent-light">Back to sign in</a>
		</p>
	{/snippet}
</AuthForm>
