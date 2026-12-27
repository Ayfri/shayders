const COMMENT_RE = /\/\/.*|\/\*[\s\S]*?\*\//g;
/** A type with its template arguments, `array<vec2<f32>, 4>` included. */
const TYPE = String.raw`[a-zA-Z_]\w*(?:\s*<(?:[^<>]|<[^<>]*>)*>)?`;
const ALIAS_RE = new RegExp(String.raw`\balias\s+(\w+)\s*=\s*${TYPE}`, 'g');
const FUNCTION_RE = /\bfn\s+(\w+)\s*\(([\s\S]*?)\)\s*(?:->[^{;]*)?(?=\{)/g;
const MEMBER_RE = new RegExp(String.raw`([a-zA-Z_]\w*)\s*:\s*${TYPE}`, 'g');
const STRUCT_RE = /\bstruct\s+(\w+)\s*\{([^}]*)\}/g;
const VARIABLE_RE = new RegExp(String.raw`\b(?:const|let|override|var(?:\s*<[^>]*>)?)\s+(\w+)(?:\s*:\s*${TYPE})?(?:\s*=[^;{]*)?`, 'g');

export interface WgslSymbol {
	kind: 'function' | 'member' | 'struct' | 'variable';
	name: string;
	/** Declaration as written, on one line. */
	signature: string;
}

/** Blanks comments with spaces, so every offset and line stays the same. */
export function maskComments(code: string): string {
	return code.replace(COMMENT_RE, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** Everything the code declares, function parameters count as variables. */
export function scanSymbols(code: string): WgslSymbol[] {
	const masked = maskComments(code);
	const collect = (source: string, pattern: RegExp, kind: WgslSymbol['kind']): WgslSymbol[] =>
		Array.from(source.matchAll(pattern), (match) => ({ kind, name: match[1], signature: match[0].replace(/\s+/g, ' ').trim() }));

	return [
		...collect(masked, FUNCTION_RE, 'function'),
		...collect(masked, STRUCT_RE, 'struct'),
		...collect(masked, ALIAS_RE, 'struct'),
		...collect(masked, VARIABLE_RE, 'variable'),
		...Array.from(masked.matchAll(FUNCTION_RE), (match) => collect(match[2], MEMBER_RE, 'variable')).flat(),
		...Array.from(masked.matchAll(STRUCT_RE), (match) => collect(match[2], MEMBER_RE, 'member')).flat(),
	];
}
