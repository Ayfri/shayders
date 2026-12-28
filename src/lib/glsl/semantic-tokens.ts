import type * as Monaco from 'monaco-editor/editor';
import { documentOf, type GlslDocument } from '#lib/glsl/analyze.js';
import type { GlslUnit } from '#lib/glsl/unit.js';
import { modelUnit } from '#lib/glsl/workspace.js';

const TOKEN_TYPES = ['type', 'function', 'parameter', 'variable', 'macro'] as const;
const TOKEN_MODIFIERS = ['uniform', 'readonly'] as const;

/** Token type index in the low byte, modifier bitset above it. */
type Classification = number;

const TYPE = 0;
const FUNCTION = 1;
const PARAMETER = 2;
const VARIABLE = 3;
const MACRO = 4;
const UNIFORM_MODIFIER = 1 << 8;
const READONLY_MODIFIER = 2 << 8;

/** `\b` keeps exponents and hex digits (`1e5`, `0xFF`) from being read as identifiers. */
const IDENTIFIER_RE = /\b[A-Za-z_]\w*/g;

/** Symbols visible from every function, the first declaration kind wins so a macro never gets recolored as a function. */
function collectGlobals(docs: GlslDocument[]): Map<string, Classification> {
	const globals = new Map<string, Classification>();
	const add = (name: string, classification: Classification) => {
		if (!globals.has(name)) globals.set(name, classification);
	};
	for (const doc of docs) for (const define of doc.defines) add(define.name, MACRO);
	for (const doc of docs) for (const struct of doc.structs) add(struct.name, TYPE);
	for (const doc of docs) for (const fn of doc.functions) add(fn.name, FUNCTION);
	for (const doc of docs) {
		/** A plain variable takes back the color of a built-in it is named after, like `float distance`. */
		for (const variable of doc.variables) add(variable.name, VARIABLE | (variable.qualifier === 'uniform' ? UNIFORM_MODIFIER : variable.qualifier === 'const' ? READONLY_MODIFIER : 0));
	}
	return globals;
}

/** Scans only `range`, on the comment-free source. Preprocessor lines are read too. */
function encodeTokens(model: Monaco.editor.ITextModel, range: Monaco.IRange, unit: GlslUnit): Uint32Array<ArrayBuffer> {
	const globals = collectGlobals([unit, ...unit.shared].map(documentOf));
	const endOffset = model.getOffsetAt({ column: model.getLineMaxColumn(range.endLineNumber), lineNumber: range.endLineNumber });
	const data: number[] = [];
	let previousLine = 0;
	let previousColumn = 0;
	const identifiers = new RegExp(IDENTIFIER_RE.source, 'g');
	identifiers.lastIndex = model.getOffsetAt({ column: 1, lineNumber: range.startLineNumber });

	for (let match = identifiers.exec(unit.clean); match && match.index < endOffset; match = identifiers.exec(unit.clean)) {
		if (unit.clean[match.index - 1] === '.') continue;
		const name = match[0];
		/** Half a character in, the offset no longer touches the token before. */
		const local = unit.resolveDeclaration(name, unit.tokenAt(match.index + 0.5));
		const classification = local?.fn ? (local.kind === 'param' ? PARAMETER : VARIABLE) : globals.get(name);
		if (classification === undefined) continue;

		const position = unit.position(match.index);
		const line = position.line - 1;
		const column = position.column - 1;
		data.push(line - previousLine, line === previousLine ? column - previousColumn : column, name.length, classification & 0xff, classification >> 8);
		previousLine = line;
		previousColumn = column;
	}

	return Uint32Array.from(data);
}

/**
 * Colors symbols the lexer cannot know about (structs, user functions, variables, macros and parameters), from the buffer and Common.
 * The Monarch grammar stays static, so edits never trigger a full retokenization.
 */
export function registerSemanticTokens(monaco: typeof Monaco): Monaco.IDisposable {
	/** Range provider because `register.all` only ships the viewport semantic tokens feature, it also keeps work to the visible lines. */
	return monaco.languages.registerDocumentRangeSemanticTokensProvider('glsl', {
		getLegend: () => ({ tokenModifiers: [...TOKEN_MODIFIERS], tokenTypes: [...TOKEN_TYPES] }),
		provideDocumentRangeSemanticTokens: (model, range) => ({ data: encodeTokens(model, range, modelUnit(monaco, model)) }),
	});
}
