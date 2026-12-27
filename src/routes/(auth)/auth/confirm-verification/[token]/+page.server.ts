import { createPocketBase } from '#lib/pocketbase.js';
import type { PageServerLoad } from './$types';

/** Verifying twice is harmless, so opening the link is enough, even when a mail scanner opened it first. */
export const load: PageServerLoad = async ({ params }) => {
	try {
		await createPocketBase().collection('users').confirmVerification(params.token);
		return { verified: true };
	} catch (error) {
		console.error('Failed to confirm an email verification:', error);
		return { verified: false };
	}
};
