import type * as Monaco from 'monaco-editor/editor';
import { BUILTIN_FUNCTIONS } from '#lib/wgsl/builtins.js';
import { WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import { CONTROL_KEYWORDS, ENUMERANTS, KEYWORD_DOCS, TYPE_DOCS } from '#lib/wgsl/vocabulary.js';

/** Brackets, comments and indentation work the same in both languages. */
export { conf } from '#lib/glsl/language.js';

/**
 * Monaco's own WGSL grammar gives types, functions and constants a single color, misses the subgroup, quad and packed functions, and
 * reads `enabled` as an `enable` directive that swallows the code up to the next `;`.
 */
export const language = {
	tokenPostfix: '.wgsl',
	defaultToken: 'invalid',

	controlKeywords: CONTROL_KEYWORDS,
	keywords: Object.keys(KEYWORD_DOCS),
	constants: ['true', 'false', ...ENUMERANTS],
	types: Object.keys(TYPE_DOCS),
	builtins: Object.keys(BUILTIN_FUNCTIONS),
	inputs: Object.keys(WGSL_INPUTS),

	tokenizer: {
		root: [
			[/(@\s*builtin)(\s*\(\s*)([a-zA-Z_]\w*)/, ['annotation', 'delimiter', 'predefined']],
			[/@\s*[a-zA-Z_]\w*/, 'annotation'],
			[/(struct|alias)(\s+)([a-zA-Z_]\w*)/, ['keyword', 'white', 'keyword.type']],

			/** A name after `:` or `->` is always a type, which is how user structs get their color. */
			[/(:\s*|->\s*)([a-zA-Z_]\w*)/, ['operator', 'keyword.type']],
			[/(\.)([a-zA-Z_]\w*)/, ['delimiter', 'variable.property']],

			[/[a-zA-Z_]\w*(?=\s*\()/, {
				cases: {
					'@controlKeywords': 'keyword.control',
					'@keywords': 'keyword',
					'@types': 'keyword.type',
					'@builtins': 'predefined',
					'@default': 'entity.name.function',
				},
			}],
			[/[a-zA-Z_]\w*/, {
				cases: {
					'@controlKeywords': 'keyword.control',
					'@constants': 'constant.language',
					'@keywords': 'keyword',
					'@types': 'keyword.type',
					'@builtins': 'predefined',
					'@inputs': 'variable.uniform',
					'@default': 'identifier',
				},
			}],

			{ include: '@whitespace' },

			[/0[xX](?:[0-9a-fA-F]+\.?[0-9a-fA-F]*|\.[0-9a-fA-F]+)(?:[pP][+-]?\d+[fh]?|[iu])?/, 'number.hex'],
			[/(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?[fh]?/, 'number.float'],
			[/\d+(?:[eE][+-]?\d+[fh]?|[fh])/, 'number.float'],
			[/\d+[iu]?/, 'number'],

			[/[{}()[\]]/, '@brackets'],
			/** A `/` that opens a comment ends the run. */
			[/(?:[=><!~&|+\-*^%]|\/(?![/*]))+/, 'operator'],
			[/[;,.:]/, 'delimiter'],
		],

		whitespace: [
			[/[ \t\r\n]+/, 'white'],
			[/\/\*/, 'comment', '@blockComment'],
			[/\/\/.*$/, 'comment'],
		],

		blockComment: [
			[/[^/*]+/, 'comment'],
			[/\/\*/, 'comment', '@push'],
			[/\*\//, 'comment', '@pop'],
			[/[/*]/, 'comment'],
		],
	},
} satisfies Monaco.languages.IMonarchLanguage;
