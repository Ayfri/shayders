import { fail, redirect } from '@sveltejs/kit';
import { readFormField } from '#features/auth/server/form-field.js';
import { createPocketBase } from '#lib/server/pocketbase.js';
import { describeFormError } from '#lib/server/pocketbase-errors.js';
import type { Actions } from './$types';

export const actions: Actions = {
	default: async ({ params, request }) => {
		const formData = await request.formData();
		const password = readFormField(formData, 'password');
		const passwordConfirm = readFormField(formData, 'passwordConfirm');
		if (password !== passwordConfirm) return fail(400, { error: 'Passwords do not match.' });

		try {
			await createPocketBase().collection('users').confirmPasswordReset(params.token, password, passwordConfirm);
		} catch (error) {
			return fail(400, { error: describeFormError(error, 'The password could not be changed. Try again in a moment.') });
		}

		redirect(303, '/login');
	},
};
