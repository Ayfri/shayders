import { SESSION_DEPENDENCY, toAuthUser } from '#features/auth/auth-shared.js';
import type { LayoutServerLoad } from './$types';

/** Reads no `url`, so client navigations skip this load and its session refresh, only invalidating the session reruns it. */
export const load: LayoutServerLoad = async ({ depends, locals }) => {
	depends(SESSION_DEPENDENCY);
	/** During an outage the page renders signed out, the cookie stays and the session is back on the next load. */
	return { sessionUser: toAuthUser(await locals.session.renew().catch(() => null)) };
};
