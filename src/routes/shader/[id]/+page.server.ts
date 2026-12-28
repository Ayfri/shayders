import type { PageServerLoad } from './$types';
import type { ShadersResponse, UsersResponse } from '#lib/pocketbase-types.js';
import { failRecordLoad } from '#lib/server/pocketbase-errors.js';
import { hydrateShaderContent } from '#features/shaders/model/shader-content.js';
import { toIsoDate } from '#lib/site.js';

export const load: PageServerLoad = async ({ locals, params }) => {
	const shader = await locals.session.pb
		.collection('shaders')
		.getOne<ShadersResponse<unknown, { user_id?: UsersResponse }>>(params.id, { expand: 'user_id' })
		.catch(failRecordLoad('Shader not found'));

	const isOwner = (await locals.session.owner(shader.user_id)) !== null;
	const visiblity = shader.visiblity ?? 'public';
	if (visiblity === 'private' && !isOwner) {
		return { isOwner: false, private: true as const };
	}

	return {
		isOwner,
		private: false as const,
		shader: {
			id: shader.id,
			name: shader.name,
			created: toIsoDate(shader.created),
			description: shader.description ?? '',
			updated: toIsoDate(shader.updated),
			...hydrateShaderContent(shader.content),
			visiblity,
			authorId: shader.user_id,
			authorName: shader.expand?.user_id?.name || 'Unknown',
		},
	};
};
