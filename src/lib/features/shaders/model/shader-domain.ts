export const BUFFER_UNIFORM_NAMES = [
	'uBufferA',
	'uBufferB',
	'uBufferC',
	'uBufferD',
	'uBufferE',
	'uBufferF',
	'uBufferG',
	'uBufferH',
] as const;

export const CHANNEL_UNIFORM_NAMES = ['uChannel0', 'uChannel1', 'uChannel2', 'uChannel3'] as const;

export const FULLSCREEN_TOGGLE_KEY = 'f' as const;

/** Same caps as the `shaders` collection in PocketBase, checked by the API too so the error names the field. */
export const SHADER_CONTENT_MAX_BYTES = 300_000;
export const SHADER_DESCRIPTION_MAX_LENGTH = 5000;
export const SHADER_NAME_MAX_LENGTH = 100;

/** Longest side of a buffer preview in pixels, the other side follows the canvas aspect ratio. */
export const THUMB_MAX_SIZE = 128;
