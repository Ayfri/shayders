import { listGalleryPage } from '#features/shaders/server/public-gallery.js';
import type { PageServerLoad } from './$types.js';

/** Two rows of four cards. */
const LATEST_SHADERS = 8;

export const load: PageServerLoad = () => listGalleryPage(1, LATEST_SHADERS, 'newest');
