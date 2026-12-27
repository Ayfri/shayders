/**
 * Reads the `?redirect=` path to open after login, `/` when it is missing or points to another site.
 * @example getRedirectPath(new URL('https://shayders.ayfri.com/login?redirect=%2Fnew')) === '/new'
 */
export function getRedirectPath(url: URL): string {
	const path = url.searchParams.get('redirect') ?? '';
	const target = /^\/(?![/\\])/.test(path) ? URL.parse(path, url) : null;
	if (target?.origin !== url.origin) return '/';

	/** `/.//evil.com` stays on this origin but its normalized path is `//evil.com`, which browsers open as another site. */
	const normalized = target.pathname + target.search + target.hash;
	return normalized.startsWith('//') ? '/' : normalized;
}
