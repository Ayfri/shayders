import { fail, redirect } from '@sveltejs/kit';
import { readFormField } from '#features/auth/server/auth-session.js';
import { createPocketBase } from '#lib/pocketbase.js';
import { describeFormError } from '../form-error.js';
import { getRedirectPath } from '../redirect-path.js';
import type { Actions, PageServerLoad } from './$types';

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
			return fail(400, { email, error: describeFormError(error, 'Sign up failed. Please try again.'), name });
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
