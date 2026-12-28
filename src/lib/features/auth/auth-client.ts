import { invalidate } from '$app/navigation';
import { SESSION_DEPENDENCY } from './auth-shared.js';

export class SessionExpiredError extends Error {
	constructor(message = 'Session expired. You have been logged out. Log in again to continue.') {
		super(message);
		this.name = 'SessionExpiredError';
	}
}

/** Also drops the service worker's offline copies of `/` and `/new`, their HTML embeds the signed-in user. `caches` only exists over HTTPS. */
export function endClientSession(): Promise<void> {
	void globalThis.caches?.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))));
	return invalidate(SESSION_DEPENDENCY);
}

/** API routes fail through SvelteKit's `error()`, whose JSON body is `{ message }`. */
function readApiErrorMessage(payload: unknown, fallback: string): string {
	return typeof payload === 'object' && payload !== null && 'message' in payload && typeof payload.message === 'string' ? payload.message : fallback;
}

export async function throwIfAuthenticatedApiError(response: Response, fallback: string): Promise<void> {
	if (response.ok) return;

	const payload = await response.json().catch(() => null);
	if (response.status === 401) {
		await endClientSession();
		throw new SessionExpiredError();
	}

	throw new Error(readApiErrorMessage(payload, fallback));
}
