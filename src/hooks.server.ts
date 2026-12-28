import type { Handle } from '@sveltejs/kit/hooks';
import { Session } from '#features/auth/server/session.js';

/** No full CSP yet: Monaco workers, blob textures and the inline gtag snippet need a nonce setup, so only framing and sniffing are locked down. */
const SECURITY_HEADERS = [
	['content-security-policy', "frame-ancestors 'none'"],
	['referrer-policy', 'strict-origin-when-cross-origin'],
	['x-content-type-options', 'nosniff'],
	['x-frame-options', 'DENY'],
] as const;

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.session = new Session(event.cookies);

	const response = await resolve(event);
	for (const [name, value] of SECURITY_HEADERS) response.headers.set(name, value);
	return response;
};
