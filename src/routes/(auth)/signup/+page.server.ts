import { fail, redirect } from '@sveltejs/kit';
import { ClientResponseError } from 'pocketbase';
import { readFormField } from '#features/auth/server/auth-session.js';
import { createPocketBase } from '#lib/pocketbase.js';
import { getRedirectPath } from '../redirect-path.js';
import type { Actions, PageServerLoad } from './$types';

const FIELD_LABELS: Record<string, string> = { email: 'Email', name: 'Username', password: 'Password', passwordConfirm: 'Password confirmation' };

/** PocketBase's own message is only "Failed to create record.", the reasons are in its per-field errors. */
function describeSignupError(error: unknown): string {
	const fields: Record<string, { code: string; message: string }> = error instanceof ClientResponseError ? (error.response.data ?? {}) : {};
	const reasons = Object.entries(fields).map(([field, { code, message }]) =>
		field === 'email' && code === 'validation_not_unique' ? 'This email already has an account.' : `${FIELD_LABELS[field] ?? field}: ${message}`,
	);
	return reasons.join(' ') || (error instanceof Error ? error.message : 'Sign up failed. Please try again.');
}

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.user) redirect(303, getRedirectPath(url));
};

export const actions: Actions = {
	default: async ({ request }) => {
		const formData = await request.formData();
		const email = readFormField(formData, 'email');
		const name = readFormField(formData, 'name');
		const password = readFormField(formData, 'password');
		const passwordConfirm = readFormField(formData, 'passwordConfirm');

		if (!email || !name || !password || !passwordConfirm) return fail(400, { email, error: 'All fields are required.', name });
		if (password !== passwordConfirm) return fail(400, { email, error: 'Passwords do not match.', name });

		const users = createPocketBase().collection('users');
		try {
			await users.create({ email, emailVisibility: false, name, password, passwordConfirm });
		} catch (error) {
			return fail(400, { email, error: describeSignupError(error), name });
		}

		const params = new URLSearchParams({ email });
		/** The account exists from here on, so a failed email goes to the page that can resend it instead of back to the form. */
		try {
			await users.requestVerification(email);
		} catch (error) {
			console.error('Failed to send the verification email:', error);
			params.set('unsent', '1');
		}

		redirect(303, `/verify-email?${params}`);
	},
};
