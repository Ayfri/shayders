import { fail } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { getAvatarUrl } from '#features/auth/auth-shared.js';
import { readFormField } from '#features/auth/server/form-field.js';
import type { Session } from '#features/auth/server/session.js';
import { describeFormError, failRecordLoad, failUnavailable, hasStatus } from '#lib/server/pocketbase-errors.js';
import { collectAssetKeys, listUserAssets, measureAssetStorage } from '#lib/server/shader-assets.js';
import { countStoredAssets, hydrateShaderContent, sumStoredAssetBytes } from '#features/shaders/model/shader-content.js';
import { getShaderListSort, normalizeShaderSort } from '#features/shaders/model/shader-list.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, url }) => {
	const { pb } = locals.session;
	const selectedSort = normalizeShaderSort(url.searchParams.get('sort'));
	/** The session refresh already returns the owner's own record. */
	const owner = await locals.session.owner(params.userId);
	const isOwner = owner !== null;
	const profileUser = owner ?? await pb.collection('users').getOne(params.userId).catch(failRecordLoad("This user doesn't exist or may have been removed."));

	const [shaders, assets] = await Promise.all([
		pb.collection('shaders')
			.getFullList({
				fields: 'id,name,description,created,visiblity,content',
				filter: isOwner
					? pb.filter('user_id = {:userId}', { userId: profileUser.id })
					: pb.filter("user_id = {:userId} && visiblity = 'public'", { userId: profileUser.id }),
				sort: getShaderListSort(selectedSort),
			})
			.catch((err: unknown) => {
				console.error("Failed to load a profile's shaders:", err);
				return null;
			}),
		isOwner ? listUserAssets(env.ASSETS_STORAGE, profileUser.id) : null,
	]);
	/** Read from R2 like the upload quota, so the owner sees the same usage the server enforces. */
	const storage = shaders && assets ? measureAssetStorage(assets, collectAssetKeys(shaders)) : null;

	return {
		isOwner,
		loadFailed: !shaders,
		profileUser: {
			avatarUrl: getAvatarUrl(profileUser),
			created: profileUser.created,
			id: profileUser.id,
			name: profileUser.name ?? '',
			verified: profileUser.verified ?? false,
		},
		selectedSort,
		shaders: (shaders ?? []).map((shader) => ({
			assetBytes: sumStoredAssetBytes(shader.content),
			id: shader.id,
			name: shader.name,
			description: shader.description ?? '',
			created: shader.created,
			visiblity: shader.visiblity ?? 'public',
			mediaCount: countStoredAssets(shader.content),
			...hydrateShaderContent(shader.content),
		})),
		storage: storage && { mediaCount: storage.mediaCount, usedBytes: storage.usedBytes },
	};
};

/** A refused write is either an expired session, which `require` turns into a 401, or a reason to show in the form. */
async function failWrite(session: Session, err: unknown, fallback: string) {
	if (hasStatus(err, 401, 403, 404)) await session.require();
	else if (!hasStatus(err, 400, 413, 429)) failUnavailable(err);
	return fail(400, { error: describeFormError(err, fallback) });
}

/** PocketBase's `id = @request.auth.id` rule guards these writes, so the session is only checked after a refusal. */
export const actions: Actions = {
	name: async ({ locals: { session }, params, request }) => {
		const name = readFormField(await request.formData(), 'name');
		if (!name) return fail(400, { error: 'Display name is required.' });

		try {
			await session.pb.collection('users').update(params.userId, { name });
		} catch (err) {
			return failWrite(session, err, 'Failed to update name.');
		}
	},
	avatar: async ({ locals: { session }, params, request }) => {
		const avatar = (await request.formData()).get('avatar');
		if (!(avatar instanceof File) || avatar.size === 0) return fail(400, { error: 'Choose an image to upload.' });

		try {
			await session.pb.collection('users').update(params.userId, { avatar });
		} catch (err) {
			return failWrite(session, err, 'Failed to upload avatar.');
		}
	},
	password: async ({ locals: { session }, params, request }) => {
		const formData = await request.formData();
		/** Trimmed like on the login and signup pages, or the new password could not be typed there. */
		const oldPassword = readFormField(formData, 'oldPassword');
		const password = readFormField(formData, 'password');
		const passwordConfirm = readFormField(formData, 'passwordConfirm');
		if (password !== passwordConfirm) return fail(400, { error: 'Passwords do not match.' });
		if (password.length < 8) return fail(400, { error: 'New password must be at least 8 characters.' });

		const users = session.pb.collection('users');
		let email: string;
		try {
			({ email } = await users.update(params.userId, { oldPassword, password, passwordConfirm }));
		} catch (err) {
			return failWrite(session, err, 'Failed to update password.');
		}

		/** PocketBase revokes every token of the account on a password change, this one included. */
		const auth = await users.authWithPassword(email, password).catch(() => null);
		/** The change is made at this point, the message must not suggest trying it again. */
		if (!auth) return fail(503, { error: 'Password updated, but signing back in failed. Log in with the new password.' });
		session.start(auth.token);
	},
};
