import type * as Monaco from 'monaco-editor/editor';
import { documentOf } from '#lib/glsl/analyze.js';
import { GlslUnit, type Range, STATEMENT_KEYWORDS } from '#lib/glsl/unit.js';
import { declaresEs3, ES3_VERSION } from '#lib/glsl/version.js';

type Model = Monaco.editor.ITextModel;

const units = new WeakMap<Model, { shared: GlslUnit | undefined; unit: GlslUnit; version: number }>();
/** Common reads no symbol of the passes, only their `#version 300 es`, which switches it too. This unit carries just that. */
const ES3_PASS = new GlslUnit(ES3_VERSION);

export function isCommon(model: Model): boolean {
	return model.uri.path === '/common';
}

/** GLSL buffers of the same shader, the model itself included. */
export function workspaceModels(monaco: typeof Monaco, model: Model): Model[] {
	return monaco.editor.getModels().filter((other) => other.getLanguageId() === 'glsl' && other.uri.scheme === model.uri.scheme && other.uri.authority === model.uri.authority);
}

/** A buffer with what it can use: its own code, and Common's. Parsed again when either one changes. */
export function modelUnit(monaco: typeof Monaco, model: Model): GlslUnit {
	const models = workspaceModels(monaco, model);
	const common = isCommon(model) ? undefined : models.find(isCommon);
	const shared = common ? modelUnit(monaco, common) : isCommon(model) && models.some((pass) => declaresEs3(pass.getValue())) ? ES3_PASS : undefined;
	const version = model.getVersionId();
	const known = units.get(model);
	if (known?.version === version && known.shared === shared) return known.unit;
	const unit = new GlslUnit(model.getValue(), shared ? [shared] : []);
	units.set(model, { shared, unit, version });
	return unit;
}

/** Model holding `source`, the unit of `model` or one it shares, which is Common's. */
export function modelOf(monaco: typeof Monaco, model: Model, source: GlslUnit): Model {
	return source === modelUnit(monaco, model) ? model : workspaceModels(monaco, model).find(isCommon)!;
}

/** A `#define` is a single token, the code inside one is read on its own, with the buffer as shared scope. */
export function codeAt(unit: GlslUnit, offset: number): { offset: number; unit: GlslUnit } {
	const token = unit.tokens.findLast((candidate) => candidate.start < offset);
	if (token?.kind !== 'directive' || offset > token.end) return { offset, unit };
	return { offset: offset - token.start - 1, unit: new GlslUnit(unit.source.slice(token.start + 1, token.end), [unit, ...unit.shared]) };
}

/** `GlslUnit.typeBefore` reading through indexing, `lights[i].color`: an index keeps the declared type, the element type of an array. */
export function chainType(unit: GlslUnit, index: number): string | null {
	if (unit.text(index) === ']') return unit.match[index] > 0 ? chainType(unit, unit.match[index] - 1) : null;
	if (unit.text(index - 1) === '.') return unit.memberType(chainType(unit, index - 2), unit.text(index));
	return unit.resolveDeclaration(unit.text(index), index)?.type ?? unit.typeBefore(index);
}

/** First token of the member chain ending at token `index`: `a.b[i].c`, `map(p).d`. */
export function chainStart(unit: GlslUnit, index: number): number {
	if (unit.text(index) === ']' || unit.text(index) === ')') return chainStart(unit, unit.match[index] - 1);
	return unit.text(index - 1) === '.' ? chainStart(unit, index - 2) : index;
}

export function findField(unit: GlslUnit, type: string, name: string) {
	const owner = [unit, ...unit.shared].find((source) => source.structs.has(type));
	const field = owner && documentOf(owner).structs.find((struct) => struct.name === type)?.fields.find((candidate) => candidate.name === name);
	return field ? { field, owner } : null;
}

/** Call still open at `offset`, looking no further than the statement, with its arguments up to the one being written. */
export function enclosingCall(unit: GlslUnit, offset: number): { args: Range[]; name: string; open: number } | null {
	const end = unit.tokens.findLastIndex((token) => token.start < offset) + 1;
	let commas: number[] = [];
	for (let index = end - 1; index >= 0; index--) {
		const text = unit.text(index);
		if (text === ',') commas.unshift(index);
		else if (text === ')' || text === ']') index = unit.match[index] >= 0 ? unit.match[index] : index;
		else if (text === ';' || text === '{' || text === '}' || text === '[') return null;
		else if (text === '(') {
			const callee = unit.tokens[index - 1];
			if (callee?.kind === 'ident') {
				if (STATEMENT_KEYWORDS.has(callee.text) || unit.text(index - 2) === '.') return null;
				return { args: [index, ...commas].map((before, position) => ({ end: commas[position] ?? end, start: before + 1 })), name: callee.text, open: index };
			}
			/** A grouping parenthesis, its commas are not the call's. */
			commas = [];
		}
	}
	return null;
}

/** A place a symbol is named, in GLSL and in WGSL. */
export interface Reference {
	model: Model;
	range: Monaco.Range;
}

/** Monaco applies the edits to every buffer, each one gets its own undo step. */
export function renameEdits(references: Reference[], name: string): Monaco.languages.WorkspaceEdit {
	return { edits: references.map(({ model, range }) => ({ resource: model.uri, textEdit: { range, text: name }, versionId: model.getVersionId() })) };
}
