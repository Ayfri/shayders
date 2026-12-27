<script lang="ts">
	import { page } from '$app/state';
	import { CloudOff, UserQuestionMark } from '@lucide/svelte';
	import ErrorPage from '#components/ui/ErrorPage.svelte';

	const notFound = $derived(page.status === 404);
</script>

<ErrorPage
	icon={notFound ? UserQuestionMark : CloudOff}
	status={page.status}
	title={notFound ? 'User Not Found' : 'Profile Unavailable'}
	message={page.error?.message ?? 'An unexpected error occurred.'}
/>
