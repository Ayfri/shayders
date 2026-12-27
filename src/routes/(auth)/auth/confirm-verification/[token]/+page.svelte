<script lang="ts">
	import { MailCheck, MailExclamationPoint } from '@lucide/svelte';
	import SeoHead from '#components/SeoHead.svelte';
	import Button from '#components/ui/Button.svelte';
	import EmptyState from '#components/ui/EmptyState.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<SeoHead title="Email Verification - Shayders" description="Confirmation of your Shayders account's email address." robots="noindex, nofollow" />

{#if data.verified}
	<EmptyState icon={MailCheck} title="Your email is verified.">
		You can now publish public shaders.
		<Button href="/new" variant="primary">New shader</Button>
	</EmptyState>
{:else}
	<EmptyState icon={MailExclamationPoint} title="This link has expired or is incomplete.">
		Log in and ask for a new email from your profile.
		<Button href="/login" variant="primary">Log in</Button>
	</EmptyState>
{/if}
