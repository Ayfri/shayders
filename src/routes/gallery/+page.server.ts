import { redirect } from '@sveltejs/kit';
import { normalizeShaderSort } from '#features/shaders/model/shader-list.js';
import { listGalleryPage } from '#features/shaders/server/public-gallery.js';
import type { PageServerLoad } from './$types.js';

const SHADERS_PER_PAGE = 24;

export const load: PageServerLoad = async ({ url }) => {
	const selectedSort = normalizeShaderSort(url.searchParams.get('sort'));
	const pageNumber = Math.max(1, Math.trunc(Number(url.searchParams.get('page'))) || 1);
	const gallery = await listGalleryPage(pageNumber, SHADERS_PER_PAGE, selectedSort);
	/** An old link can point past the last page. */
	if (pageNumber > 1 && !gallery.loadFailed && pageNumber > gallery.totalPages) redirect(302, `/gallery?sort=${selectedSort}`);
	return { ...gallery, pageNumber, selectedSort };
};
