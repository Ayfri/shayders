import { hydrateShaderContent, type ShaderSource } from '#features/shaders/model/shader-content.js';
import { getShaderListSort, type ShaderSort, sortShaders } from '#features/shaders/model/shader-list.js';
import { createPocketBase } from '#lib/server/pocketbase.js';
import type { ShadersResponse, UsersResponse } from '#lib/pocketbase-types.js';

export interface GalleryShader extends ShaderSource {
	authorId: string;
	authorName: string;
	created: string;
	description: string;
	id: string;
	name: string;
}

interface GalleryPage {
	loadFailed: boolean;
	shaders: GalleryShader[];
	totalPages: number;
	totalShaders: number;
}

/** A page of public shaders with their code, the cards draw them. */
export async function listGalleryPage(page: number, perPage: number, sort: ShaderSort): Promise<GalleryPage> {
	try {
		const { items, totalItems, totalPages } = await createPocketBase().collection('shaders').getList<ShadersResponse<unknown, { user_id?: UsersResponse }>>(page, perPage, {
			expand: 'user_id',
			filter: 'visiblity = "public"',
			sort: getShaderListSort(sort),
		});
		const shaders = items.map((shader) => ({
			...hydrateShaderContent(shader.content),
			authorId: shader.user_id,
			authorName: shader.expand?.user_id?.name || 'Unknown',
			created: shader.created,
			description: shader.description ?? '',
			id: shader.id,
			name: shader.name,
		}));
		return { loadFailed: false, shaders: sortShaders(shaders, sort), totalPages, totalShaders: totalItems };
	} catch (err) {
		console.error('Failed to load public shaders:', err);
		return { loadFailed: true, shaders: [], totalPages: 0, totalShaders: 0 };
	}
}
