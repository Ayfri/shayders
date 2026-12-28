import { fail } from '@sveltejs/kit';
import { readFormField } from '#features/auth/server/form-field.js';
import { createPocketBase } from '#lib/server/pocketbase.js';
import type { Actions } from './$types';

export const actions: Actions = {
	default: async ({ request }) => {
		const email = readFormField(await request.formData(), 'email');
		if (!email) return fail(400, { email, error: 'Email is required.' });

		/** PocketBase also accepts unknown emails, so a failure here (offline, rate limit) says nothing about the account. */
		try {
			await createPocketBase().collection('users').requestPasswordReset(email);
		} catch (error) {
			console.error('Failed to request a password reset:', error);
			return fail(503, { email, error: 'The request could not be sent. Try again in a moment.' });
		}

		return { email, sent: true };
	},
};
