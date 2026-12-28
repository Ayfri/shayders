import type { Declaration, GlslUnit } from '#lib/glsl/unit.js';

export { stripComments } from '#lib/glsl/unit.js';

/** Storage / parameter qualifier on a variable declaration */
export type GlslQualifier = 'uniform' | 'const' | 'in' | 'out' | 'inout';

interface GlslSymbol {
	name: string;
	/** 1-based position of the name. */
	line: number;
	column: number;
	/** Doc comment above the declaration, or trailing on its line. */
	comment: string | null;
}

export interface GlslVariable extends GlslSymbol {
	type: string;
	qualifier?: GlslQualifier;
	/** Array length as written, e.g. `4` or `MAX_LIGHTS` for `float arr[MAX_LIGHTS]`. */
	arraySize?: string;
	/** Initializer source with whitespace collapsed. */
	initializer?: string;
}

export interface GlslFunction extends GlslSymbol {
	returnType: string;
	params: GlslVariable[];
}

export interface GlslDefine extends GlslSymbol {
	value: string;
	/** Parameter names of a function-like macro. */
	params: string[] | null;
}

export interface GlslStructField extends GlslSymbol {
	type: string;
}

export interface GlslStruct extends GlslSymbol {
	fields: GlslStructField[];
}

export interface GlslDocument {
	/** Globals, uniforms and constants. */
	variables: GlslVariable[];
	functions: GlslFunction[];
	defines: GlslDefine[];
	structs: GlslStruct[];
}

const MAX_INITIALIZER_LENGTH = 80;

/** Symbol named by token `nameIndex`, documented by the comment around tokens [first, last]. */
function symbolAt(unit: GlslUnit, name: string, nameIndex: number, first: number, last: number): GlslSymbol {
	const { column, line } = unit.position(unit.tokens[nameIndex].start);
	return { column, comment: unit.comment(first, last), line, name };
}

export function variableOf(unit: GlslUnit, declaration: Declaration): GlslVariable {
	const isParam = declaration.kind === 'param';
	const initializer = declaration.initStart >= 0 && declaration.initEnd > declaration.initStart
		? unit.slice(declaration.initStart, declaration.initEnd).replace(/\s+/g, ' ')
		: undefined;
	const { arrayOpen } = declaration;
	return {
		...symbolAt(unit, declaration.name, declaration.nameIndex, isParam ? declaration.nameIndex : declaration.statementStart, isParam ? declaration.nameIndex : declaration.statementEnd),
		arraySize: arrayOpen < 0 ? undefined : unit.source.slice(unit.tokens[arrayOpen].end, unit.tokens[unit.match[arrayOpen]].start).trim(),
		initializer: initializer && initializer.length > MAX_INITIALIZER_LENGTH ? `${initializer.slice(0, MAX_INITIALIZER_LENGTH - 1)}…` : initializer,
		qualifier: (isParam ? declaration.qualifier ?? 'in' : declaration.qualifier ?? undefined) as GlslQualifier | undefined,
		type: declaration.type,
	};
}

const documents = new WeakMap<GlslUnit, GlslDocument>();

/** Line-based symbol tables of a parsed buffer, built once per parse. */
export function documentOf(unit: GlslUnit): GlslDocument {
	const known = documents.get(unit);
	if (known) return known;
	const document: GlslDocument = {
		defines: [...unit.defines.values()].map((macro) => {
			const { column, line } = unit.position(macro.nameStart);
			return { column, comment: unit.comment(macro.tokenIndex, macro.tokenIndex), line, name: macro.name, params: macro.params, value: macro.value };
		}),
		functions: unit.functions.map((fn) => ({
			...symbolAt(unit, fn.name, fn.nameIndex, fn.start, fn.paramsClose),
			params: fn.params.map((param) => variableOf(unit, param)),
			returnType: fn.returnType,
		})),
		structs: [...unit.structs.values()].map((struct) => ({
			...symbolAt(unit, struct.name, struct.nameIndex, struct.start, struct.nameIndex),
			fields: [...struct.fields].map(([name, field]) => ({ ...symbolAt(unit, name, field.nameIndex, field.nameIndex - 1, field.nameIndex + 1), type: field.type })),
		})),
		variables: unit.declarations.filter((declaration) => declaration.kind === 'global' || declaration.kind === 'uniform').map((declaration) => variableOf(unit, declaration)),
	};
	documents.set(unit, document);
	return document;
}
