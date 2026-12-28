import { env } from 'cloudflare:workers';
import { getAvatarUrl } from '#lib/pocketbase.js';
import { failRecordLoad } from '#lib/server/pocketbase-errors.js';
import { collectAssetKeys, listUserAssets, measureAssetStorage } from '#lib/server/shader-assets.js';
import { countStoredAssets, hydrateShaderContent, sumStoredAssetBytes } from '#features/shaders/model/shader-content.js';
import { getShaderListSort, normalizeShaderSort } from '#features/shaders/model/shader-list.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, url }) => {
	const { pb } = locals;
	const selectedSort = normalizeShaderSort(url.searchParams.get('sort'));
	/** The session refresh already returned the owner's own record. */
	const owner = locals.user?.id === params.userId ? locals.user : null;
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
