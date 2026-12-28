import { env, waitUntil } from 'cloudflare:workers';
import type { RequestHandler } from './$types';
import { deleteR2Prefix, getUserAssetPrefix } from '#lib/server/r2.js';

/** `shaders.user_id` cascades in PocketBase, so the user and their shaders go in one transaction, then every asset under their R2 prefix. */
export const DELETE: RequestHandler = async ({ locals: { session } }) => {
	const user = await session.require();

	await session.pb.collection('users').delete(user.id);
	session.end();
	waitUntil(deleteR2Prefix(env.ASSETS_STORAGE, getUserAssetPrefix(user.id)).catch((err) => console.error('Failed to delete account assets from R2:', err)));

	return Response.json({ success: true });
};
