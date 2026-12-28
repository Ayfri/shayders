import type * as Monaco from 'monaco-editor/editor';
import { builtinDocs, type GlslDoc, UNIFORM_DOCS } from '#lib/glsl/builtins.js';
import { TYPE_DOCS, GLSL_TYPES, getSwizzles, type GlslTypeDoc } from '#lib/glsl/types.js';
import { GLSL_PREPROCESSOR, glslKeywords, keywordDoc, PREDEFINED_MACRO_DOCS, preprocessorDoc } from '#lib/glsl/keywords.js';
import { documentOf, type GlslFunction, type GlslVariable, variableOf } from '#lib/glsl/analyze.js';
import { registerCodeActions } from '#lib/glsl/code-actions.js';
import { type ColorPreviewListener, registerColorProvider } from '#lib/glsl/color-provider.js';
import { registerSemanticTokens } from '#lib/glsl/semantic-tokens.js';
import { acceptsType, GlslUnit, overloadParamTypes, type Range, SCALARS, STATEMENT_KEYWORDS, stripComments } from '#lib/glsl/unit.js';
import { enclosingCall, modelOf, modelUnit } from '#lib/glsl/workspace.js';

const DISPOSABLES_KEY = '__glslProviderDisposables';
const GOTO_POSITION_COMMAND_ID = '__glslGotoPosition';

export function registerGlslProviders(monaco: typeof Monaco, onColorPreview?: ColorPreviewListener): void {
	const g = globalThis as Record<string, unknown>;
	const prev = g[DISPOSABLES_KEY] as Monaco.IDisposable[] | undefined;
	if (prev) for (const d of prev) d.dispose();

	g[DISPOSABLES_KEY] = [
		registerCompletion(monaco),
		registerHover(monaco),
		registerDefinition(monaco),
		registerSignatureHelp(monaco),
		registerInlayHints(monaco),
		registerSemanticTokens(monaco),
		registerColorProvider(monaco, onColorPreview),
		registerCodeActions(monaco),
	];
}

// Abstract GLSL genType aliases used in builtin signatures → their scalar family
const GENTYPE_FAMILY: Record<string, string> = {
	genType:  'float',
	genIType: 'int',
	genUType: 'uint',
	genBType: 'bool',
	// Abstract return-type shorthands used in builtin signatures
	vecN:     'float',
	ivecN:    'int',
	uvecN:    'uint',
	bvecN:    'bool',
	matN:     'float',
	matNxM:   'float',
};
/** Looked up with type names of the shader, a struct may be called `constructor`. */
Object.setPrototypeOf(GENTYPE_FAMILY, null);

// Returns the scalar component family for a concrete GLSL type
function getScalarFamily(type: string): 'float' | 'int' | 'uint' | 'bool' | null {
	if (type === 'float' || /^vec\d$/.test(type) || /^mat\d/.test(type) || /^mat\dx\d$/.test(type)) return 'float';
	if (type === 'int'   || /^ivec\d$/.test(type)) return 'int';
	if (type === 'uint'  || /^uvec\d$/.test(type)) return 'uint';
	if (type === 'bool'  || /^bvec\d$/.test(type)) return 'bool';
	return null; // sampler2D, void, etc. → exact match only
}

// Returns the set of acceptable types for the n-th argument of a call (null = no restriction)
function getCallArgTypes(fnName: string, argIndex: number, unit: GlslUnit): Set<string> | null {
	// Vector constructors: accept the scalar component type and shorter same-family vectors
	const vecMatch = fnName.match(/^([biu]?vec)(\d)$/);
	if (vecMatch) {
		const prefix = vecMatch[1];
		const n = parseInt(vecMatch[2], 10);
		const scalar = prefix === 'ivec' ? 'int' : prefix === 'uvec' ? 'uint' : prefix === 'bvec' ? 'bool' : 'float';
		const types = new Set<string>([scalar]);
		for (let k = 2; k <= n; k++) types.add(`${prefix}${k}`);
		return types;
	}
	// Matrix constructors: accept float scalars and all float vectors/matrices
	if (/^mat\d/.test(fnName)) {
		return new Set(['float', 'vec2', 'vec3', 'vec4', 'mat2', 'mat3', 'mat4',
			'mat2x2', 'mat2x3', 'mat2x4', 'mat3x2', 'mat3x3', 'mat3x4', 'mat4x2', 'mat4x3', 'mat4x4']);
	}
	// Scalar constructors: accept any scalar type (implicit cast)
	if (fnName === 'float' || fnName === 'int' || fnName === 'uint' || fnName === 'bool') {
		return new Set(['float', 'int', 'uint', 'bool']);
	}
	// Struct constructors: accept the type of each field in declaration order
	const struct = unit.findStruct(fnName);
	if (struct) {
		const field = [...struct.fields.values()][argIndex];
		return field ? new Set([field.type]) : null;
	}
	/** Every overload of the user function, else of the built-in. */
	const user = unit.findFunctions(fnName).flatMap(({ fn }) => fn.params[argIndex]?.type ?? []);
	const types = user.length > 0 ? user : (builtinDocs(unit.es3)[fnName]?.signature.split('\n') ?? []).flatMap((overload) => overloadParamTypes(overload)[argIndex] || []);
	return types.length > 0 ? new Set(types) : null;
}

// Check whether a concrete candidate type satisfies a set of expected types
function isTypeAcceptable(candidateType: string, expected: Set<string>): boolean {
	if (expected.has(candidateType) || [...expected].some((type) => acceptsType(type, candidateType))) return true;
	// If the candidate is itself an abstract alias (e.g. genType return type of sin)
	const candidateFamily = GENTYPE_FAMILY[candidateType] ?? getScalarFamily(candidateType);
	if (candidateFamily === null) return false; // sampler/void → exact match only
	for (const et of expected) {
		const etFamily = GENTYPE_FAMILY[et] ?? getScalarFamily(et);
		if (etFamily === candidateFamily) return true;
	}
	return false;
}

// Extract the return type from a builtin signature: "vec4 texture2D(...)" or "vec4 gl_FragCoord"
function builtinReturnType(signature: string): string | null {
	const firstLine = signature.split('\n')[0];
	const m = firstLine.match(/^([a-zA-Z_]\w*)\s+[a-zA-Z_]/);
	return m ? m[1] : null;
}

interface Overload {
	params: { type: string; name: string }[];
}

interface BuiltinOverload extends Overload {
	raw: string;
	returnType: string;
	functionName: string;
}

/**
 * Overloads fitting the argument types best, in declaration order. GLSL ES converts no argument: a known type has to be the parameter's
 * or one of its generic family, an unknown one fits anything.
 */
function fittingOverloads<T extends Overload>(overloads: T[], types: (string | null)[]): T[] {
	const scored = overloads.flatMap((overload) => {
		let score = 0;
		for (const [index, type] of types.entries()) {
			if (type === null) continue;
			/** Built-in parameters keep their qualifier, like `out genType`. */
			const expected = overload.params[index].type.split(' ').at(-1)!;
			if (!acceptsType(expected, type)) return [];
			score += type === expected ? 2 : 1;
		}
		return [{ overload, score }];
	});
	const best = Math.max(...scored.map(({ score }) => score));
	return scored.filter(({ score }) => score === best).map(({ overload }) => overload);
}

/** Name of each argument of the call to `name`, empty where it would be a guess. */
function parameterNames(unit: GlslUnit, name: string, args: Range[]): string[] {
	const struct = unit.findStruct(name);
	if (struct) return [...struct.fields.keys()];
	/** A macro replaces whatever shares its name. */
	if (unit.isMacro(name)) return [];
	const size = Number(/^[ibu]?vec([234])$/.exec(name)?.[1]);
	if (size) {
		/** `vec4(uv, 0.0, 1.0)` gets `xy:`, `z:` and `w:`. An argument of unknown size counts as NaN, which slices to no name from there on. */
		let filled = 0;
		return args.map((arg) => {
			const type = unit.expressionType(arg);
			const count = (type && componentCount(type)) || NaN;
			const start = filled;
			/** A single scalar fills every component. */
			filled += args.length === 1 && count === 1 ? size : count;
			return 'xyzw'.slice(0, size).slice(start, filled);
		});
	}
	const user = unit.findFunctions(name).map(({ fn }) => fn);
	const overloads: Overload[] = user.length > 0 ? user : parseBuiltinOverloads(builtinDocs(unit.es3)[name]?.signature ?? '');
	/** The one-argument form of a built-in that also takes more is `atan(y / x)`, naming it adds nothing. */
	if (user.length === 0 && args.length === 1 && overloads.some(({ params }) => params.length > 1)) return [];
	const sized = overloads.filter(({ params }) => params.length === args.length);
	const fitting = sized.length > 1 ? fittingOverloads(sized, args.map((arg) => unit.expressionType(arg))) : sized;
	return fitting[0]?.params.map((param, index) => (fitting.every((overload) => overload.params[index].name === param.name) ? param.name : '')) ?? [];
}

/** Markdown link running the editor's goto command, `uri` switches to another buffer first. */
function buildGotoPositionLink(line: number, column: number, label: string, uri?: string): string {
	const args = encodeURIComponent(JSON.stringify([{ column, lineNumber: line, uri }]));
	return `[${label}](command:${GOTO_POSITION_COMMAND_ID}?${args})`;
}

interface Constructor extends Overload {
	raw: string;
}

/** Ways to convert a number or build a vector: `vec3` takes `(float value)`, `(float x, float y, float z)`, `(vec2 xy, float z)`… */
function constructorsOf(name: string, es3: boolean): Constructor[] {
	const partitions = (prefix: string, size: number, from: number): Overload['params'][] => (from === size ? [[]] : Array.from({ length: size - from }, (_, extra) => extra + 1).flatMap((length) => (
		partitions(prefix, size, from + length).map((rest) => [{ name: 'xyzw'.slice(from, from + length), type: length === 1 ? SCALARS[prefix] : `${prefix}vec${length}` }, ...rest])
	)));
	const scalars = Object.values(SCALARS);
	const vector = /^([biu]?)vec([234])$/.exec(name);
	const lists = vector
		? [[{ name: 'value', type: SCALARS[vector[1]] }], ...partitions(vector[1], Number(vector[2]), 0)]
		: scalars.includes(name) ? scalars.filter((type) => type !== name && (es3 || type !== 'uint')).map((type) => [{ name: 'value', type }]) : [];
	return lists.map((params) => ({ params, raw: `${name}(${params.map((param) => `${param.type} ${param.name}`).join(', ')})` }));
}

function parseBuiltinOverloads(signature: string): BuiltinOverload[] {
	return signature
		.split('\n')
		.map((raw) => {
			const match = raw.match(/^(\S+)\s+(\w+)\s*\((.*)\)$/);
			if (!match) return null;

			const returnType = match[1];
			const functionName = match[2];
			const paramsString = match[3];
			const params = paramsString.trim()
				? paramsString.split(',').map((part) => {
					const trimmed = part.trim();
					const tokens = trimmed.split(/\s+/).filter(Boolean);
					const name = tokens[tokens.length - 1] ?? '';
					const type = tokens.slice(0, -1).join(' ');
					return { type, name };
				})
				: [];

			return { raw, returnType, functionName, params };
		})
		.filter((overload): overload is BuiltinOverload => overload !== null);
}

/** A `#define` is a single token, the code inside one is read on its own, with the buffer as shared scope. */
function codeAt(unit: GlslUnit, offset: number): { offset: number; unit: GlslUnit } {
	const token = unit.tokens.findLast((candidate) => candidate.start < offset);
	if (token?.kind !== 'directive' || offset > token.end) return { offset, unit };
	return { offset: offset - token.start - 1, unit: new GlslUnit(unit.source.slice(token.start + 1, token.end), [unit, ...unit.shared]) };
}

/** `GlslUnit.typeBefore` reading through indexing, `lights[i].color`: an index keeps the declared type, the element type of an array. */
function chainType(unit: GlslUnit, index: number): string | null {
	if (unit.text(index) === ']') return unit.match[index] > 0 ? chainType(unit, unit.match[index] - 1) : null;
	if (unit.text(index - 1) === '.') return unit.memberType(chainType(unit, index - 2), unit.text(index));
	return unit.resolveDeclaration(unit.text(index), index)?.type ?? unit.typeBefore(index);
}

/** First token of the member chain ending at token `index`: `a.b[i].c`, `map(p).d`. */
function chainStart(unit: GlslUnit, index: number): number {
	if (unit.text(index) === ']' || unit.text(index) === ')') return chainStart(unit, unit.match[index] - 1);
	return unit.text(index - 1) === '.' ? chainStart(unit, index - 2) : index;
}

function formatGlslCodeBlock(lines: string[]): string {
	return ['```glsl', ...lines, '```'].join('\n');
}

/** Gives a generic type the size of the call's arguments: `genType` is `vec3` for 3, `float` for 1. */
function concreteType(type: string, size: number): string {
	return type
		.replace(/\bgen([BIU]?)Type\b/, (_, family: string) => (size === 1 ? SCALARS[family.toLowerCase()] : `${family.toLowerCase()}vec${size}`))
		.replace(/(?<=\b(?:[biu]?vec|mat))N\b/, String(size));
}

// Completion range: start = word start, end = end of full word at position (for mid-word replace)
function completionRange(
	monaco: typeof Monaco,
	model: Monaco.editor.ITextModel,
	position: Monaco.Position,
): Monaco.IRange {
	const wordUntil = model.getWordUntilPosition(position);
	const wordAt    = model.getWordAtPosition(position);
	return {
		startLineNumber: position.lineNumber,
		endLineNumber:   position.lineNumber,
		startColumn:     wordUntil.startColumn,
		endColumn:       wordAt?.endColumn ?? position.column,
	};
}

function registerCompletion(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerCompletionItemProvider('glsl', {
		triggerCharacters: ['.', '#'],

		provideCompletionItems(model, position, context) {
			const CIK  = monaco.languages.CompletionItemKind;
			const CITR = monaco.languages.CompletionItemInsertTextRule;
			const unit = modelUnit(monaco, model);
			const es3 = unit.es3;
			const word = model.getWordUntilPosition(position);

			// Preprocessor completions after #
			if (context.triggerCharacter === '#') {
				const range: Monaco.IRange = {
					startLineNumber: position.lineNumber,
					endLineNumber:   position.lineNumber,
					startColumn:     word.startColumn - 1, // include '#'
					endColumn:       word.endColumn,
				};
				return {
					suggestions: GLSL_PREPROCESSOR.map((pp) => ({
						label:         pp,
						kind:          CIK.Keyword,
						insertText:    pp,
						documentation: { value: preprocessorDoc(pp.match(/\w+/)![0], es3) ?? '' },
						range,
					})),
				};
			}

			// Member access, also when triggerCharacter is not '.' (e.g. Ctrl+Space mid-word)
			const member = codeAt(unit, model.getOffsetAt({ column: word.startColumn, lineNumber: position.lineNumber }));
			const dot = member.unit.tokens.findLastIndex((token) => token.start < member.offset);
			const afterDot = member.unit.text(dot) === '.';
			if (afterDot || context.triggerCharacter === '.') {
				const type = afterDot ? chainType(member.unit, dot - 1) : null;
				const struct = type ? member.unit.findStruct(type) : null;
				const members: [string, string][] = struct
					? [...struct.fields].map(([name, field]) => [name, field.type])
					: getSwizzles(type ?? '').map((swizzle) => [swizzle, member.unit.memberType(type, swizzle)!]);
				if (members.length > 0 || context.triggerCharacter === '.') {
					const range = context.triggerCharacter === '.' ? new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column) : completionRange(monaco, model, position);
					return {
						suggestions: members.map(([name, memberType], i) => ({
							label:      { label: name, description: memberType },
							kind:       CIK.Field,
							insertText: name,
							sortText:   String(i).padStart(6, '0'),
							detail:     `${type}.${name}${struct ? ':' : ' →'} ${memberType}`,
							range,
						})),
					};
				}
			}

			// General completions - range spans the full word so mid-word replace works
			const range = completionRange(monaco, model, position);
			const suggestions: Monaco.languages.CompletionItem[] = [];

			// Detect if cursor is inside a function/constructor call argument
			const code = codeAt(unit, model.getOffsetAt(position));
			const call = enclosingCall(code.unit, code.offset);
			const expected = call && getCallArgTypes(call.name, call.args.length - 1, code.unit);

			// Types and keywords are always shown (they define structure / constructors)
			for (const t of GLSL_TYPES) {
				const { description, es3Only } = TYPE_DOCS[t];
				suggestions.push({
					label:         t,
					kind:          CIK.TypeParameter,
					insertText:    t,
					documentation: { value: description },
					/** Struck through and sorted last like the built-ins the GLSL version doesn't have. */
					tags:          es3Only && !es3 ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
					sortText:      es3Only && !es3 ? `~${t}` : undefined,
					range,
				});
			}

			for (const kw of glslKeywords(es3)) {
				suggestions.push({ label: kw, kind: CIK.Keyword, insertText: kw, documentation: { value: keywordDoc(kw, es3) ?? '' }, range });
			}

			// Builtins: filter by return type (or variable type for gl_* vars) when in a call context
			for (const [name, doc] of Object.entries(builtinDocs(es3))) {
				const isVar = name.startsWith('gl_');
				const retType = builtinReturnType(doc.signature);
				if (expected && retType && (isVar || retType !== 'void') && !isTypeAcceptable(retType, expected)) continue;
				suggestions.push({
					label:           { label: name, description: retType ?? '' },
					kind:            isVar ? CIK.Variable : CIK.Function,
					insertText:      isVar ? name : `${name}($0)`,
					insertTextRules: isVar ? undefined : CITR.InsertAsSnippet,
					detail:          doc.signature.split('\n')[0],
					documentation:   { value: hoverBody(doc.unavailable && `⚠️ ${doc.unavailable}`, doc.extension && `Needs \`#extension ${doc.extension} : enable\`.`, doc.description, doc.examples && formatGlslCodeBlock(doc.examples)) },
					/** Struck through and sorted last, the linter reports them as compile errors. */
					tags:            doc.unavailable ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
					sortText:        doc.unavailable ? `~${name}` : undefined,
					range,
				});
			}

			/** Locals in scope first, then this buffer's globals, then Common's. */
			const seen = new Set<string>();
			/** Between the tokens around the cursor, where a declaration has to be visible. */
			const cursor = unit.tokens.findLastIndex((token) => token.start < model.getOffsetAt(position)) + 0.5;
			const locals = unit.declarations.filter((declaration) => declaration.fn && unit.resolveDeclaration(declaration.name, cursor) === declaration).reverse();
			const documentation = (text: string, comment: string | null) => ({ value: hoverBody(formatGlslCodeBlock([text]), comment) });
			/** Sort key of a user symbol, null to hide it. A struct of the wrong type only ranks lower, one of its fields can fit. */
			const rank = (type: string, name: string, prefix: string): string | null => {
				if (!expected || isTypeAcceptable(type, expected)) return `${prefix}${name}`;
				return unit.findStruct(type) ? `2${name}` : null;
			};
			const addVariable = (variable: GlslVariable, kind: Monaco.languages.CompletionItemKind, sortPrefix: string) => {
				const sortText = rank(variable.type, variable.name, sortPrefix);
				if (seen.has(variable.name) || sortText === null) return;
				seen.add(variable.name);
				suggestions.push({ detail: declarationLine(variable), documentation: documentation(`${declarationLine(variable)};`, variable.comment), insertText: variable.name, kind, label: { description: variable.type, label: variable.name }, range, sortText });
			};
			for (const local of locals) addVariable(variableOf(unit, local), CIK.Variable, '0');
			for (const doc of [unit, ...unit.shared].map(documentOf)) {
				for (const variable of doc.variables) addVariable(variable, variable.qualifier === 'uniform' || variable.qualifier === 'const' ? CIK.Constant : CIK.Variable, '1');
				for (const fn of doc.functions) {
					const sortText = rank(fn.returnType, fn.name, '1');
					if (seen.has(fn.name) || sortText === null) continue;
					seen.add(fn.name);
					suggestions.push({ detail: functionSignature(fn), documentation: documentation(functionSignature(fn), fn.comment), insertText: `${fn.name}($0)`, insertTextRules: CITR.InsertAsSnippet, kind: CIK.Function, label: { description: fn.returnType, label: fn.name }, range, sortText });
				}
				for (const struct of doc.structs) {
					if (seen.has(struct.name)) continue;
					seen.add(struct.name);
					suggestions.push({ detail: `struct ${struct.name}`, documentation: documentation(`struct ${struct.name} {\n${struct.fields.map((field) => `  ${field.type} ${field.name};`).join('\n')}\n};`, struct.comment), insertText: struct.name, kind: CIK.Struct, label: struct.name, range });
				}
				/** Macros are always offered, their type is unknown until expansion. */
				for (const define of doc.defines) {
					if (seen.has(define.name)) continue;
					seen.add(define.name);
					const signature = `#define ${define.name}${define.params ? `(${define.params.join(', ')})` : ''} ${define.value}`;
					suggestions.push({ detail: signature, documentation: documentation(signature, define.comment), insertText: define.name, kind: CIK.Constant, label: define.name, range });
				}
			}

			return { suggestions };
		},
	});
}

/** Markdown sections of a hover, Monaco draws a separator between them. */
type HoverSections = string[];

/** Buffer names shown in hovers for symbols from another buffer, filled by the editor. */
export const modelLabels = new WeakMap<Monaco.editor.ITextModel, string>();

function declarationLine(variable: GlslVariable): string {
	const qualifier = variable.qualifier && variable.qualifier !== 'in' ? `${variable.qualifier} ` : '';
	const array = variable.arraySize !== undefined ? `[${variable.arraySize}]` : '';
	const initializer = variable.initializer ? ` = ${variable.initializer}` : '';
	return `${qualifier}${variable.type} ${variable.name}${array}${initializer}`;
}

function functionSignature(fn: GlslFunction): string {
	return `${fn.returnType} ${fn.name}(${fn.params.map(declarationLine).join(', ')})`;
}

/** "*Kind* · Buffer · [line 12]" with a link that jumps to the declaration, across buffers too. */
function locationLine(kind: string, hovered: Monaco.editor.ITextModel, target: Monaco.editor.ITextModel, symbol: { line: number; column: number }): string {
	const buffer = target === hovered ? '' : ` · ${modelLabels.get(target) ?? target.uri.path.slice(1)}`;
	return `*${kind}*${buffer} · ${buildGotoPositionLink(symbol.line, symbol.column, `line ${symbol.line}`, target === hovered ? undefined : target.uri.toString())}`;
}

function hoverBody(...parts: (string | null | undefined | false)[]): string {
	return parts.filter(Boolean).join('\n\n');
}

/** Replaces the generic types of a builtin overload with the ones the call arguments resolved to: `mix(a, b, 0.5)` with `vec3` arguments shows `vec3 mix(vec3 x, vec3 y, float a)`. */
function concreteSignature(overload: BuiltinOverload, inferred: (string | null)[]): string {
	const generic = overload.params.findIndex((param, index) => /\b(?:gen[IBU]?Type|[ibu]?vecN|matN)\b/.test(param.type) && inferred[index] && /^(?:float|u?int|bool|[ibu]?vec[234]|mat[234])$/.test(inferred[index]!));
	if (generic < 0) return overload.raw;
	const size = Number(/\d/.exec(inferred[generic]!)?.[0] ?? 1);
	return `${concreteType(overload.returnType, size)} ${overload.functionName}(${overload.params.map((param) => `${concreteType(param.type, size)} ${param.name}`).join(', ')})`;
}

const GENERIC_TYPE_RE = /\b(?:gen[BIU]?Type|(?:[biu]?vec|mat)N)\b/g;

/** Types a generic name stands for: `genBType` gives `bool`, `bvec2`, `bvec3` and `bvec4`. */
function genericTypes(name: string): string[] {
	return (name.endsWith('N') ? [2, 3, 4] : [1, 2, 3, 4]).map((size) => concreteType(name, size));
}

/** Signatures of a built-in, the called one with its real types. Generic types are explained on the right, once each: `// float, vec2 to vec4`. */
function builtinLabels(overloads: BuiltinOverload[], called: BuiltinOverload | undefined, types: (string | null)[]): string[] {
	const explained = new Set<string>();
	return overloads.map((overload) => {
		const label = overload === called ? concreteSignature(called, types) : overload.raw;
		if (label !== overload.raw) {
			if (overloads.length > 1) return label;
			const [generic] = overload.params.flatMap(({ type }) => type.match(GENERIC_TYPE_RE) ?? []);
			return `${label}  // or ${genericTypes(generic).filter((type) => !new RegExp(`\\b${type}\\b`).test(label)).join(', ')}`;
		}
		const generics = new Set(overload.raw.match(GENERIC_TYPE_RE));
		const notes = [...generics.difference(explained)].map((name) => {
			const names = genericTypes(name);
			return `${generics.size > 1 ? `${name}: ` : ''}${names.length > 3 ? `${names[0]}, ` : ''}${names.at(-3)} to ${names.at(-1)}`;
		});
		for (const name of generics) explained.add(name);
		return notes.length > 0 ? `${label}  // ${notes.join('; ')}` : label;
	});
}

/** Signatures a hover opens with. More would push the explanation below the 250 px Monaco shows without scrolling. */
const LISTED_SIGNATURES = 6;

/** Ways to call a function, `→` marks the one at `used`, -1 when the call doesn't tell. A long list opens the hover with the lines around it and closes it with all of them. */
export function signatureList(signatures: string[], used: number, codeBlock: (lines: string[]) => string): { all: string[]; first: string } {
	const lines = used < 0 || signatures.length === 1 ? signatures : signatures.map((signature, index) => `${index === used ? '→' : ' '} ${signature}`);
	const start = Math.max(0, Math.min(used - 2, lines.length - LISTED_SIGNATURES));
	return {
		all: lines.length > LISTED_SIGNATURES ? [`**All ${lines.length} signatures**\n${codeBlock(lines)}`] : [],
		first: codeBlock(lines.slice(start, start + LISTED_SIGNATURES)),
	};
}

/** Argument types of the call to the name at token `index`, empty when it isn't called. */
function argumentTypes(unit: GlslUnit, index: number): (string | null)[] {
	return unit.text(index + 1) === '(' ? unit.callArgs(index + 1).map((arg) => unit.expressionType(arg)) : [];
}

/** `index` is the token of the hovered name. */
function builtinHover(builtin: GlslDoc, unit: GlslUnit, index: number): HoverSections {
	const notes = [
		builtin.unavailable && `⚠️ **Not available in this shader.** ${builtin.unavailable}`,
		builtin.extension && `🧩 Needs \`#extension ${builtin.extension} : enable\` at the top of the shader.`,
		builtin.description,
		builtin.details,
	];
	const example = builtin.examples ? [`**Example**\n${formatGlslCodeBlock(builtin.examples)}`] : [];
	const overloads = parseBuiltinOverloads(builtin.signature);
	if (overloads.length === 0) return [formatGlslCodeBlock([`${builtin.signature};`]), hoverBody(...notes), ...example];

	const types = argumentTypes(unit, index);
	const called = types.length > 0 ? fittingOverloads(overloads.filter(({ params }) => params.length === types.length), types)[0] : undefined;
	const signatures = signatureList(builtinLabels(overloads, called, types), called ? overloads.indexOf(called) : -1, formatGlslCodeBlock);
	const names = [...new Set((called ? [called] : overloads).flatMap(({ params }) => params.map(({ name }) => name)))].filter((name) => builtin.params?.[name]);
	return [
		signatures.first,
		hoverBody(...notes, names.length > 0 && ['**Parameters**', ...names.map((name) => `\`${name}\`: ${builtin.params![name]}`)].join('  \n')),
		...example,
		...signatures.all,
	];
}

/** Number of components and scalar family of a constructor argument type, `vec3` → 3. */
function componentCount(type: string): number | null {
	if (/^(?:float|u?int|bool)$/.test(type)) return 1;
	const size = /^[ibu]?vec([234])$/.exec(type)?.[1];
	return size ? Number(size) : null;
}

/** Constructor a call with arguments of these types uses. Numbers convert, so only the component counts must line up, a known type of the same name wins. */
function calledConstructor<T extends Overload>(constructors: T[], types: (string | null)[]): T | undefined {
	const counts = types.map((type) => type && componentCount(type));
	const fitting = constructors.filter(({ params }) => params.every(({ type }, position) => !counts[position] || counts[position] === componentCount(type)));
	return fitting.find(({ params }) => params.every(({ type }, position) => type === types[position])) ?? fitting[0];
}

function typeHover(name: string, typeDoc: GlslTypeDoc, es3: boolean, unit: GlslUnit, index: number): HoverSections {
	const constructors = constructorsOf(name, es3);
	const types = argumentTypes(unit, index);
	const called = calledConstructor(constructors.filter(({ params }) => params.length === types.length), types);
	const labels = constructors.map(({ raw }) => raw);
	const signatures = called && signatureList(labels, constructors.indexOf(called), formatGlslCodeBlock);
	const swizzleSets = typeDoc.components ? [0, 1, 2].map((set) => `\`${typeDoc.components!.map((component) => component[set]).join('')}\``).join(', ') : null;
	return [
		signatures?.first ?? formatGlslCodeBlock([name]),
		hoverBody(
			typeDoc.es3Only && !es3 && '⚠️ **Not available in this shader.** Only exists in WebGL 2 shaders, the ones that start with `#version 300 es`.',
			typeDoc.description,
			swizzleSets && `Components ${swizzleSets}, mixed freely within one set: \`v.yx\`, \`v.rrr\`.`,
		),
		...(signatures?.all ?? (labels.length > 0 ? [`**Constructors**\n${formatGlslCodeBlock(labels)}`] : [])),
	];
}

function findField(unit: GlslUnit, type: string, name: string) {
	const owner = [unit, ...unit.shared].find((source) => source.structs.has(type));
	const field = owner && documentOf(owner).structs.find((struct) => struct.name === type)?.fields.find((candidate) => candidate.name === name);
	return field ? { field, owner } : null;
}

/** Hover of the identifier after a `.`: struct field or swizzle. */
function memberHover(monaco: typeof Monaco, model: Monaco.editor.ITextModel, unit: GlslUnit, index: number, name: string): HoverSections | null {
	if (unit.text(index - 1) !== '.') return null;
	const type = chainType(unit, index - 2);
	if (!type) return null;
	const found = findField(unit, type, name);
	if (found) return [formatGlslCodeBlock([`${found.field.type} ${type}.${name}`]), hoverBody(found.field.comment, locationLine(`Field of ${type}`, model, modelOf(monaco, model, found.owner), found.field))];
	if (!getSwizzles(type).includes(name)) return null;
	const expression = unit.slice(chainStart(unit, index - 2), index - 1);
	const repeats = new Set(name).size !== name.length;
	return [
		formatGlslCodeBlock([`${unit.memberType(type, name)} ${expression}.${name}`]),
		hoverBody(
			`Swizzle of \`${type} ${expression}\`, picks ${[...name].map((component) => `\`${component}\``).join(', ')}.`,
			repeats && 'It repeats a component, so it can be read but not assigned.',
		),
	];
}

function variableHover(kind: string, variable: GlslVariable, hovered: Monaco.editor.ITextModel, target: Monaco.editor.ITextModel): HoverSections {
	const engine = variable.qualifier === 'uniform' ? UNIFORM_DOCS[variable.name] : undefined;
	return [
		formatGlslCodeBlock([`${declarationLine(variable)};`]),
		hoverBody(variable.comment, engine && `${engine.description} Set by Shayders every frame.`, locationLine(kind, hovered, target, variable)),
	];
}

function registerHover(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerHoverProvider('glsl', {
		provideHover(model, position): Monaco.languages.Hover | null {
			const word = model.getWordAtPosition(position);
			if (!word) return null;
			const name = word.word;
			const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
			const unit = modelUnit(monaco, model);
			const es3 = unit.es3;
			const offset = model.getOffsetAt({ column: word.startColumn, lineNumber: position.lineNumber });
			const code = codeAt(unit, offset);
			const found = code.unit.tokens.findLastIndex((token) => token.start <= code.offset);
			/** Token of the hovered word, -1 in a comment. */
			const at = code.unit.text(found) === name ? found : -1;
			const sections = ((): HoverSections | null => {
				const directive = /#\s*$/.test(before) ? preprocessorDoc(name, es3) : undefined;
				if (directive) return [formatGlslCodeBlock([`#${name}`]), directive];
				if (/\.\s*$/.test(before)) return memberHover(monaco, model, code.unit, at, name);

				/** In a comment, the locals of the code before it count. */
				const local = unit.resolveDeclaration(name, unit.tokens.findLastIndex((token) => token.start <= offset));
				if (local?.fn) return variableHover(`${local.kind === 'param' ? 'Parameter of' : 'Local variable in'} ${local.fn.name}()`, variableOf(unit, local), model, model);

				/** Before the built-ins: WebGL 1 shaders often write their own `round` or `inverse`. */
				for (const source of [unit, ...unit.shared]) {
					const doc = documentOf(source);
					const target = modelOf(monaco, model, source);
					const functions = doc.functions.filter((fn) => fn.name === name);
					if (functions.length > 0) {
						const types = argumentTypes(code.unit, at);
						const called = types.length > 0 ? fittingOverloads(functions.filter(({ params }) => params.length === types.length), types)[0] : undefined;
						const documented = (called ?? functions[0]).params.filter(({ comment }) => comment);
						const signatures = signatureList(functions.map(functionSignature), called ? functions.indexOf(called) : -1, formatGlslCodeBlock);
						return [
							signatures.first,
							hoverBody(
								called?.comment ?? functions.find((fn) => fn.comment)?.comment,
								documented.length > 0 && ['**Parameters**', ...documented.map((param) => `\`${param.name}\`: ${param.comment}`)].join('  \n'),
								locationLine(functions.length > 1 ? `Function, ${functions.length} overloads` : 'Function', model, target, called ?? functions[0]),
							),
							...signatures.all,
						];
					}
					const struct = doc.structs.find((candidate) => candidate.name === name);
					if (struct) {
						const fields = struct.fields.map((field) => `  ${field.type} ${field.name};${field.comment ? ` // ${field.comment.replace(/ {2}\n/g, ' ')}` : ''}`);
						return [formatGlslCodeBlock([`struct ${struct.name} {`, ...fields, '};']), hoverBody(struct.comment, `Its name is also its constructor: \`${struct.name}(${struct.fields.map((field) => field.type).join(', ')})\`.`, locationLine('Struct', model, target, struct))];
					}
					const variable = doc.variables.find((candidate) => candidate.name === name);
					if (variable) return variableHover(variable.qualifier === 'uniform' ? 'Uniform' : variable.qualifier === 'const' ? 'Constant' : variable.qualifier === 'out' ? 'Output' : 'Global variable', variable, model, target);
					const define = doc.defines.find((candidate) => candidate.name === name);
					if (define) {
						const params = define.params ? `(${define.params.join(', ')})` : '';
						return [formatGlslCodeBlock([`#define ${define.name}${params} ${define.value}`]), hoverBody(define.comment, locationLine(define.params ? 'Function-like macro' : 'Macro', model, target, define))];
					}
				}

				const builtin = builtinDocs(es3)[name];
				if (builtin) return builtinHover(builtin, code.unit, at);
				if (TYPE_DOCS[name]) return typeHover(name, TYPE_DOCS[name], es3, code.unit, at);
				const uniform = UNIFORM_DOCS[name];
				if (uniform) return [formatGlslCodeBlock([`${uniform.signature};`]), hoverBody(uniform.description, `⚠️ Not declared in this buffer, add \`${uniform.signature};\` to read it.`)];
				const keyword = keywordDoc(name, es3);
				if (keyword) return [formatGlslCodeBlock([name]), keyword];
				if (PREDEFINED_MACRO_DOCS[name]) return [formatGlslCodeBlock([`#define ${name}`]), hoverBody(PREDEFINED_MACRO_DOCS[name], '*Predefined macro*')];
				return null;
			})();
			if (!sections) return null;
			return {
				/** Hovers show comments written by the shader's author, only the go-to-position links may run a command. */
				contents: sections.map((value) => ({ isTrusted: { enabledCommands: [GOTO_POSITION_COMMAND_ID] }, supportThemeIcons: true, value })),
				range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
			};
		},
	});
}

function registerDefinition(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerDefinitionProvider('glsl', {
		provideDefinition(model, position): Monaco.languages.Definition | null {
			const word = model.getWordAtPosition(position);
			if (!word) return null;

			const unit = modelUnit(monaco, model);
			const offset = model.getOffsetAt({ column: word.startColumn, lineNumber: position.lineNumber });
			const code = codeAt(unit, offset);
			const at = code.unit.tokens.findLastIndex((token) => token.start <= code.offset);
			const owner = code.unit.text(at - 1) === '.' ? chainType(code.unit, at - 2) : null;
			const member = owner ? findField(code.unit, owner, word.word) : null;
			if (code.unit.text(at - 1) === '.' && !member) return null;
			const local = unit.resolveDeclaration(word.word, unit.tokens.findLastIndex((token) => token.start <= offset));
			const candidates = member ? [{ source: member.owner, symbol: member.field }] : local?.fn
				? [{ source: unit, symbol: variableOf(unit, local) }]
				: [unit, ...unit.shared].flatMap((source) => {
					const { defines, functions, structs, variables } = documentOf(source);
					return [...functions, ...structs, ...variables, ...defines].map((symbol) => ({ source, symbol }));
				});
			const found = candidates.find(({ symbol }) => symbol.name === word.word);
			if (!found) return null;
			const { column, line } = found.symbol;
			return {
				range: new monaco.Range(line, column, line, column + word.word.length),
				uri: modelOf(monaco, model, found.source).uri,
			};
		},
	});
}

interface Signature extends Overload {
	documentation: string;
	label: string;
	parameters: string[];
}

function registerSignatureHelp(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerSignatureHelpProvider('glsl', {
		signatureHelpTriggerCharacters: ['(', ','],

		provideSignatureHelp(model, position) {
			const buffer = modelUnit(monaco, model);
			const offset = model.getOffsetAt(position);
			/** The `_` gets blanked along with a comment around the cursor. */
			if (stripComments(`${buffer.source.slice(0, offset)}_${buffer.source.slice(offset)}`)[offset] === ' ') return null;
			const { offset: cursor, unit } = codeAt(buffer, offset);
			const call = enclosingCall(unit, cursor);
			if (!call) return null;

			const user = unit.findFunctions(call.name);
			const builtin = builtinDocs(unit.es3)[call.name];
			const signatures: Signature[] = user.length > 0
				? user.map(({ fn, unit: owner }) => {
					const symbol = documentOf(owner).functions[owner.functions.indexOf(fn)];
					return { documentation: symbol.comment ?? `User-defined at line ${symbol.line}`, label: functionSignature(symbol), parameters: symbol.params.map(declarationLine), params: fn.params };
				})
				: [...parseBuiltinOverloads(builtin?.signature ?? ''), ...constructorsOf(call.name, unit.es3)].map(({ params, raw }) => ({ documentation: builtin?.description ?? '', label: raw, parameters: params.map(({ name, type }) => `${type} ${name}`), params }));
			if (signatures.length === 0) return null;

			/** A closed call also counts what comes after the cursor. */
			const written = unit.text(unit.match[call.open]) === ')' ? unit.callArgs(call.open) : call.args;
			const count = Math.max(written.length, call.args.length);
			const candidates = signatures.filter(({ params }) => params.length >= count);
			const types = written.map((arg) => unit.expressionType(arg));
			const active = (TYPE_DOCS[call.name] ? calledConstructor(candidates, types) : fittingOverloads(candidates, types)[0]) ?? candidates[0];

			return {
				value: {
					signatures: signatures.map(({ documentation, label, parameters }) => ({ documentation: { value: documentation }, label, parameters: parameters.map((parameter) => ({ label: parameter })) })),
					activeSignature: Math.max(0, signatures.indexOf(active)),
					activeParameter: call.args.length - 1,
				},
				dispose: () => {},
			};
		},
	});
}

function registerInlayHints(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerInlayHintsProvider('glsl', {
		provideInlayHints(model, range) {
			const unit = modelUnit(monaco, model);
			const { tokens } = unit;
			const from = model.getOffsetAt(range.getStartPosition());
			const to = model.getOffsetAt(range.getEndPosition());
			const hints = tokens.flatMap(({ kind, start, text: name }, index): Monaco.languages.InlayHint[] => {
				const open = index + 1;
				if (kind !== 'ident' || unit.text(open) !== '(' || start > to || STATEMENT_KEYWORDS.has(name)) return [];
				const close = unit.match[open];
				if (close < 0 || tokens[close].end < from) return [];
				/** A type before the name declares a function, a `.` calls the `.length()` method. */
				const previous = tokens[index - 1];
				if (previous?.text === '.' || (previous?.kind === 'ident' && previous.text !== 'return' && previous.text !== 'else')) return [];
				const args = unit.callArgs(open);
				const names = parameterNames(unit, name, args);
				return args.flatMap((arg, argIndex): Monaco.languages.InlayHint[] => {
					const label = names[argIndex];
					const text = unit.slice(arg.start, arg.end);
					/** An argument starting with the name (`p.xy` for `p`) or reading it (`uv.xy` for `xy`) already says it. */
					if (!label || !text || unit.text(arg.start) === label || (unit.isSimple(arg) && text.endsWith(`.${label}`))) return [];
					const { column, line } = unit.position(tokens[arg.start].start);
					return [{ kind: monaco.languages.InlayHintKind.Parameter, label: `${label}:`, paddingRight: true, position: { column, lineNumber: line } }];
				});
			});

			return { hints, dispose: () => {} };
		},
	});
}
