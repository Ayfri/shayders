import { fail, redirect } from '@sveltejs/kit';
import { readFormField } from '#features/auth/server/form-field.js';
import { createPocketBase } from '#lib/server/pocketbase.js';
import { getRedirectPath } from '../redirect-path.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (await locals.session.user()) redirect(303, getRedirectPath(url));
};

export const actions: Actions = {
	/** The form posts to the current URL, so `?redirect=` is still there after a failed attempt. */
	default: async ({ locals, request, url }) => {
		const formData = await request.formData();
		const email = readFormField(formData, 'email');
		const password = readFormField(formData, 'password');
		if (!email || !password) return fail(400, { email, error: 'Email and password are required.' });

		try {
			const authData = await createPocketBase().collection('users').authWithPassword(email, password);
			locals.session.start(authData.token);
		} catch (error) {
			return fail(400, { email, error: error instanceof Error ? error.message : 'Login failed. Please try again.' });
		}

		redirect(303, getRedirectPath(url));
	},
};
