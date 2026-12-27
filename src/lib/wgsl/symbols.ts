const COMMENT_RE = /\/\/.*|\/\*[\s\S]*?\*\//g;

/** Blanks comments with spaces, so every offset and line stays the same. */
export function maskComments(code: string): string {
	return code.replace(COMMENT_RE, (comment) => comment.replace(/[^\n]/g, ' '));
}
