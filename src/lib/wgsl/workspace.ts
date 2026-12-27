import type * as Monaco from 'monaco-editor/editor';
import type { MemberExpr, Range } from '#lib/wgsl/syntax.js';
import { type Found, WgslUnit } from '#lib/wgsl/unit.js';

export const WGSL_LANGUAGE_ID = 'wgsl';

type Model = Monaco.editor.ITextModel;

const units = new WeakMap<Model, { unit: WgslUnit; version: number }>();

function isCommon(model: Model): boolean {
	return model.uri.path === '/common';
}

/** Parses a buffer once per version of its text. */
function ownUnit(model: Model): WgslUnit {
	const version = model.getVersionId();
	const known = units.get(model);
	if (known?.version === version) return known.unit;
	const unit = new WgslUnit(model.getValue());
	units.set(model, { unit, version });
	return unit;
}

/** WGSL buffers of the same shader, the model itself included. */
export function workspaceModels(monaco: typeof Monaco, model: Model): Model[] {
	return monaco.editor.getModels().filter((other) => other.getLanguageId() === WGSL_LANGUAGE_ID && other.uri.scheme === model.uri.scheme && other.uri.authority === model.uri.authority);
}

/** A buffer with what it can use: its own code, and Common's. */
export function modelUnit(monaco: typeof Monaco, model: Model): WgslUnit {
	const common = isCommon(model) ? undefined : workspaceModels(monaco, model).find(isCommon);
	return ownUnit(model).link(common ? [ownUnit(common).link([])] : []);
}

export interface Located extends Found {
	model: Model;
}

/** Adds the model a declaration found from `model` lives in, which is Common's when it isn't its own. */
export function locate(monaco: typeof Monaco, model: Model, { declaration, unit }: Found): Located {
	return { declaration, model: ownUnit(model) === unit ? model : workspaceModels(monaco, model).find(isCommon)!, unit };
}

export function tokenRange(monaco: typeof Monaco, unit: WgslUnit, { end, start }: Range): Monaco.Range {
	const { tokens } = unit.syntax;
	const from = unit.position(tokens[start].start);
	const to = unit.position(tokens[end - 1].end);
	return new monaco.Range(from.line, from.column, to.line, to.column);
}

/** Index of the identifier under the cursor, -1 in a comment or on anything else. */
export function identifierAt(model: Model, unit: WgslUnit, position: Monaco.IPosition): number {
	const word = model.getWordAtPosition(position);
	if (!word) return -1;
	const offset = model.getOffsetAt({ column: word.startColumn, lineNumber: position.lineNumber });
	const index = unit.tokenFrom(offset + 1);
	const token = unit.syntax.tokens[index];
	return token?.kind === 'ident' && token.start === offset ? index : -1;
}

/** Struct field a `value.name` reads, null for a swizzle. */
export function fieldOf(unit: WgslUnit, { name, object }: MemberExpr): Found | null {
	const owner = unit.pointedType(object);
	const struct = owner && unit.findStruct(owner.name);
	const field = struct?.declaration.kind === 'struct' ? struct.declaration.members.find((member) => member.name === name) : undefined;
	return struct && field ? { declaration: field, unit: struct.unit } : null;
}

/** Declaration behind an identifier, or the one it is the name of. */
export function declarationAt(monaco: typeof Monaco, model: Model, unit: WgslUnit, index: number): Located | null {
	const { declarations, members, names } = unit.syntax;
	const name = names.find(({ start }) => start === index);
	const member = members.find(({ nameIndex }) => nameIndex === index);
	const declaration = declarations.find(({ nameIndex }) => nameIndex === index);
	const found = name ? unit.resolve(name) : member ? fieldOf(unit, member) : declaration ? { declaration, unit } : null;
	return found && locate(monaco, model, found);
}

export interface Reference {
	model: Model;
	range: Monaco.Range;
}

/** Every place a declaration is named, its own included. Common's are searched in every buffer. */
export function findReferences(monaco: typeof Monaco, { declaration, model, unit }: Located): Reference[] {
	const isTarget = (found: Found | null) => found?.declaration === declaration;
	return [
		{ model, range: tokenRange(monaco, unit, { end: declaration.nameIndex + 1, start: declaration.nameIndex }) },
		...(isCommon(model) ? workspaceModels(monaco, model) : [model]).flatMap((other) => {
			const user = modelUnit(monaco, other);
			const { members, names } = user.syntax;
			const uses = declaration.kind === 'member'
				? members.filter((member) => member.name === declaration.name && isTarget(fieldOf(user, member))).map(({ nameIndex }) => nameIndex)
				: names.filter((name) => name.name === declaration.name && isTarget(user.resolve(name))).map(({ start }) => start);
			return uses.map((start) => ({ model: other, range: tokenRange(monaco, user, { end: start + 1, start }) }));
		}),
	];
}

export interface EnclosingCall {
	/** Position of the argument being written. */
	argument: number;
	/** Token of the `(` or `<`. */
	open: number;
}

/** Bracket still open right after token `last`, looking no further than the current statement. */
export function enclosingBracket(unit: WgslUnit, last: number, bracket: '(' | '<'): EnclosingCall | null {
	const { match, templates } = unit.syntax;
	let argument = 0;
	for (let index = last; index >= 0; index--) {
		const text = unit.text(index);
		if (text === bracket) return { argument, open: index };
		if (/^[;{}([<]$/.test(text) && !(text === '<' && bracket === '(')) return null;
		if (text === ',') argument++;
		else index = templates.get(index) ?? (/^[)\]]$/.test(text) && match[index] >= 0 ? match[index] : index);
	}
	return null;
}
