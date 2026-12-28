import { createPocketBase } from '#lib/server/pocketbase.js';
import { failUnavailable, hasStatus } from '#lib/server/pocketbase-errors.js';
import type { PageServerLoad } from './$types';

/** Verifying twice is harmless, so opening the link is enough, even when a mail scanner opened it first. */
export const load: PageServerLoad = async ({ params }) => {
	try {
		await createPocketBase().collection('users').confirmVerification(params.token);
		return { verified: true };
	} catch (err) {
		if (hasStatus(err, 400)) return { verified: false };
		failUnavailable(err);
	}
};
