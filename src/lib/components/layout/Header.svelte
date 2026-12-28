<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { LogOut, Plus, Search, X } from '@lucide/svelte';
	import { endClientSession } from '#features/auth/auth-client.js';
	import { getAvatarUrl } from '#features/auth/auth-shared.js';
	import logo from '#lib/assets/logo.png';
	import Button from '#components/ui/Button.svelte';
	import UserAvatar from '#components/ui/UserAvatar.svelte';
	import SiteSearch from '#features/search/SiteSearch.svelte';
	import { getUserProfilePath } from '#lib/site.js';

	let searchOpen = $state(false);

	const currentUser = $derived(page.data.sessionUser);
	const isEditor = $derived(page.url.pathname === '/new');
	const isGallery = $derived(page.url.pathname === '/gallery');

	afterNavigate(() => (searchOpen = false));

	async function handleLogout() {
		const response = await fetch('/api/session', { method: 'DELETE' }).catch(() => null);
		/** Only the server can drop the cookie, without its answer the user is still signed in. */
		if (!response?.ok) return window.alert('Logout failed, you are still signed in. Try again.');

		/** Before leaving, the editor may cancel the navigation and has to show the user as signed out. */
		await endClientSession();
		await goto('/login');
	}
</script>

<header class="shrink-0 border-b border-border bg-surface">
	<div class="flex h-12 items-center gap-2 px-3 sm:gap-4 sm:px-6">
		<a href="/" class="flex shrink-0 items-center gap-2 font-semibold tracking-wide text-foreground transition-colors hover:text-white">
			<img src={logo} alt="Shayders Logo" class="size-6" />
			<span class="hidden min-[400px]:inline">Shayders</span>
		</a>

		<nav class="flex items-center gap-3 text-sm sm:ml-4">
			<a
				href="/gallery"
				aria-current={isGallery ? 'page' : undefined}
				class={['rounded-md px-2 py-1.5 transition-colors hover:bg-panel hover:text-foreground sm:px-3', isGallery ? 'text-foreground' : 'text-muted']}
			>
				Gallery
			</a>
			<a
				href="/new"
				aria-current={isEditor ? 'page' : undefined}
				class={[
					'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-accent transition-colors',
					isEditor ? 'border-accent/60 bg-accent/15' : 'border-accent/30 hover:bg-accent/10',
				]}
			>
				<Plus size={14} />
				<span>New<span class="hidden sm:inline">&nbsp;shader</span></span>
			</a>
		</nav>

		<div class="ml-auto hidden w-full max-w-sm md:block">
			<SiteSearch />
		</div>

		<button
			onclick={() => (searchOpen = !searchOpen)}
			aria-label={searchOpen ? 'Close search' : 'Search'}
			aria-expanded={searchOpen}
			class="ml-auto flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel hover:text-foreground md:hidden"
		>
			{#if searchOpen}<X size={16} />{:else}<Search size={16} />{/if}
		</button>

		<nav class="flex min-w-0 shrink-0 items-center gap-1 text-sm">
			{#if currentUser}
				<a
					href={getUserProfilePath(currentUser.id)}
					class="flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-muted transition-colors hover:bg-panel hover:text-foreground"
				>
					<UserAvatar src={getAvatarUrl(currentUser)} size={6} />
					<span class="hidden max-w-32 truncate sm:inline">{currentUser.name || currentUser.username}</span>
				</a>
				<button
					onclick={handleLogout}
					aria-label="Logout"
					title="Logout"
					class="flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-red-950/40 hover:text-red-400"
				>
					<LogOut size={15} />
				</button>
			{:else}
				<a href="/login" class="rounded-md px-2.5 py-1 text-muted transition-colors hover:bg-panel hover:text-foreground">Login</a>
				<Button href="/signup" variant="primary">Sign up</Button>
			{/if}
		</nav>
	</div>

	{#if searchOpen}
		<div {@attach (element) => element.querySelector('input')?.focus()} class="border-t border-border px-3 py-2 md:hidden">
			<SiteSearch />
		</div>
	{/if}
</header>
