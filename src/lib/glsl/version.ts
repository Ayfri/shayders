export const ES3_VERSION = '#version 300 es';
export const ES3_VERSION_RE = /^[ \t]*#[ \t]*version[ \t]+300[ \t]+es\b[^\n]*/gm;

/** True when the source asks for GLSL ES 3.00, the language of WebGL 2. */
export function declaresEs3(source: string): boolean {
	return source.search(ES3_VERSION_RE) >= 0;
}
