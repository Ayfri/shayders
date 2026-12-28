import type * as Monaco from 'monaco-editor/editor';
import { builtinDocs, type GlslDoc, UNIFORM_DOCS } from '#lib/glsl/builtins.js';
import { TYPE_DOCS, GLSL_TYPES, getSwizzles, type GlslTypeDoc } from '#lib/glsl/types.js';
import { GLSL_PREPROCESSOR, glslKeywords, keywordDoc, PREDEFINED_MACRO_DOCS, preprocessorDoc } from '#lib/glsl/keywords.js';
import { documentOf, type GlslFunction, type GlslVariable, variableOf } from '#lib/glsl/analyze.js';
import { registerCodeActions } from '#lib/glsl/code-actions.js';
import { type ColorPreviewListener, registerColorProvider } from '#lib/glsl/color-provider.js';
import { registerSemanticTokens } from '#lib/glsl/semantic-tokens.js';
import { acceptsType, GlslUnit, overloadParamTypes, type Range, STATEMENT_KEYWORDS, stripComments } from '#lib/glsl/unit.js';
import { enclosingCall, modelOf, modelUnit } from '#lib/glsl/workspace.js';

const DISPOSABLES_KEY = '__glslProviderDisposables';
const ACTIVE_EDITOR_KEY = '__glslActiveEditor';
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

interface BuiltinOverload {
	raw: string;
	returnType: string;
	functionName: string;
	params: { raw: string; type: string; name: string }[];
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

interface TypeConstructorOverload {
	raw: string;
	params: { type: string; name: string }[];
}

/** Markdown link running the editor's goto command, `uri` switches to another buffer first. */
function buildGotoPositionLink(line: number, column: number, label: string, uri?: string): string {
	const args = encodeURIComponent(JSON.stringify([{ column, lineNumber: line, uri }]));
	return `[${label}](command:${GOTO_POSITION_COMMAND_ID}?${args})`;
}

function buildTypeConstructorOverloads(typeName: string): TypeConstructorOverload[] | null {
	const scalarConstructors: Record<string, string[]> = {
		float: ['float(float x)', 'float(int x)', 'float(uint x)', 'float(bool x)'],
		int:   ['int(int x)', 'int(float x)', 'int(uint x)', 'int(bool x)'],
		uint:  ['uint(uint x)', 'uint(float x)', 'uint(int x)', 'uint(bool x)'],
		bool:  ['bool(bool x)', 'bool(float x)', 'bool(int x)', 'bool(uint x)'],
	};
	const scalar = scalarConstructors[typeName];
	if (scalar) {
		return scalar.map((raw) => ({
			raw,
			params: raw.slice(raw.indexOf('(') + 1, raw.lastIndexOf(')')).split(',').map((part) => {
				const tokens = part.trim().split(/\s+/).filter(Boolean);
				return {
					type: tokens.slice(0, -1).join(' '),
					name: tokens[tokens.length - 1] ?? '',
				};
			}),
		}));
	}

	const vecMatch = typeName.match(/^([biu]?vec)(\d)$/);
	if (!vecMatch) return null;

	const prefix = vecMatch[1];
	const size = parseInt(vecMatch[2], 10);
	const scalarType = prefix === 'ivec' ? 'int' : prefix === 'uvec' ? 'uint' : prefix === 'bvec' ? 'bool' : 'float';
	const overloads = new Map<string, TypeConstructorOverload>();

	const addOverload = (params: { type: string; name: string }[]): void => {
		const raw = `${typeName}(${params.map((param) => `${param.type} ${param.name}`).join(', ')})`;
		/** Keyed by parameter types, the single-part partition repeats the copy constructor under another parameter name. */
		const key = params.map((param) => param.type).join(',');
		if (!overloads.has(key)) overloads.set(key, { raw, params });
	};

	addOverload([{ type: scalarType, name: 'x' }]);
	addOverload([{ type: typeName, name: 'v' }]);

	const buildPartitions = (remaining: number, current: number[]): void => {
		if (remaining === 0) {
			const params = current.map((part, index) => ({
				type: part === 1 ? scalarType : `${prefix}${part}`,
				name: String.fromCharCode(97 + index),
			}));
			addOverload(params);
			return;
		}

		for (let part = 1; part <= remaining; part++) {
			current.push(part);
			buildPartitions(remaining - part, current);
			current.pop();
		}
	};

	buildPartitions(size, []);
	return [...overloads.values()];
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
					return { raw: trimmed, type, name };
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

function isStandaloneCodeEditor(value: unknown): value is Monaco.editor.IStandaloneCodeEditor {
	if (!value || typeof value !== 'object') return false;
	const candidate = value as {
		getModel?: unknown;
		getPosition?: unknown;
	};
	return typeof candidate.getModel === 'function' && typeof candidate.getPosition === 'function';
}

function getActiveCursorPositionForModel(
	model: Monaco.editor.ITextModel,
	fallback: Monaco.Position,
): Monaco.Position {
	const activeEditor = (globalThis as Record<string, unknown>)[ACTIVE_EDITOR_KEY];
	if (!isStandaloneCodeEditor(activeEditor)) return fallback;

	const activeModel = activeEditor.getModel();
	const activePosition = activeEditor.getPosition();
	if (!activeModel || !activePosition) return fallback;
	if (activeModel.uri.toString() !== model.uri.toString()) return fallback;
	return activePosition;
}

const PARAMETER_FALLBACK_DOCS: Record<string, string> = {
	a: 'Interpolation or selector factor.',
	bias: 'Optional LOD bias added to the sampling level.',
	coord: 'Normalized texture coordinates/direction used for lookup.',
	edge: 'Threshold value.',
	edge0: 'Lower edge of the interpolation range.',
	edge1: 'Upper edge of the interpolation range.',
	eta: 'Ratio of refractive indices (n₁ / n₂).',
	I: 'Incident vector.',
	N: 'Surface normal vector.',
	Nref: 'Reference normal used for orientation tests.',
	maxVal: 'Upper bound.',
	minVal: 'Lower bound.',
	p0: 'First point/vector.',
	p1: 'Second point/vector.',
	sampler: 'Sampler bound to the source texture.',
	x: 'Input value.',
	y: 'Second input value.',
};

function formatGlslCodeBlock(lines: string[]): string {
	return ['```glsl', ...lines, '```'].join('\n');
}

function expandAbstractType(typeText: string, genericDim: number, n: number, m: number): string {
	const vectorSuffix = genericDim === 1 ? '' : String(genericDim);
	const genericReplacements: Array<[RegExp, string]> = [
		[/\bgenIType\b/g, genericDim === 1 ? 'int' : `ivec${vectorSuffix}`],
		[/\bgenUType\b/g, genericDim === 1 ? 'uint' : `uvec${vectorSuffix}`],
		[/\bgenBType\b/g, genericDim === 1 ? 'bool' : `bvec${vectorSuffix}`],
		[/\bgenType\b/g, genericDim === 1 ? 'float' : `vec${vectorSuffix}`],
	];

	const shapeReplacements: Array<[RegExp, string]> = [
		[/\bmatMxN\b/g, `mat${m}x${n}`],
		[/\bmatNxM\b/g, `mat${n}x${m}`],
		[/\bmatN\b/g, `mat${n}`],
		[/\bbvecN\b/g, `bvec${n}`],
		[/\bivecN\b/g, `ivec${n}`],
		[/\buvecN\b/g, `uvec${n}`],
		[/\bvecM\b/g, `vec${m}`],
		[/\bvecN\b/g, `vec${n}`],
	];

	let expanded = typeText;
	for (const [pattern, replacement] of genericReplacements) expanded = expanded.replace(pattern, replacement);
	for (const [pattern, replacement] of shapeReplacements) expanded = expanded.replace(pattern, replacement);
	return expanded;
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
				const td = TYPE_DOCS[t];
				suggestions.push({
					label:         t,
					kind:          CIK.TypeParameter,
					insertText:    t,
					detail:        td?.description ?? '',
					documentation: td?.struct ? { value: `\`\`\`glsl\n${td.struct}\n\`\`\`` } : undefined,
					/** Struck through and sorted last like the built-ins the GLSL version doesn't have. */
					tags:          td.es3Only && !es3 ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
					sortText:      td.es3Only && !es3 ? `~${t}` : undefined,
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
function concreteOverload(overload: BuiltinOverload, inferred: (string | null)[]): string | null {
	const generic = overload.params.findIndex((param, index) => /\b(?:gen[IBU]?Type|[ibu]?vecN|matN)\b/.test(param.type) && inferred[index] && /^(?:float|u?int|bool|[ibu]?vec[234]|mat[234])$/.test(inferred[index]!));
	if (generic < 0) return null;
	const size = Number(/\d/.exec(inferred[generic]!)?.[0] ?? 1);
	const concrete = (type: string) => expandAbstractType(type, size, size, size);
	return `${concrete(overload.returnType)} ${overload.functionName}(${overload.params.map((param) => `${concrete(param.type)} ${param.name}`).join(', ')})`;
}

/** `index` is the token of the hovered name, `cursor` the offset of the editor cursor in the unit. */
function builtinHover(builtin: GlslDoc, unit: GlslUnit, index: number, cursor: number): HoverSections {
	const overloads = parseBuiltinOverloads(builtin.signature);
	const unavailable = builtin.unavailable && `⚠️ **Not available in this shader.** ${builtin.unavailable}`;
	if (overloads.length === 0) return [formatGlslCodeBlock([`${builtin.signature};`]), hoverBody(unavailable, builtin.description, builtin.details), ...(builtin.examples ? ['**Examples**', formatGlslCodeBlock(builtin.examples)] : [])];

	const open = index + 1;
	const called = unit.text(open) === '(' && unit.match[open] > open;
	const args = called ? unit.callArgs(open) : [];
	const types = args.map((arg) => unit.expressionType(arg));
	const selected = fittingOverloads(overloads.filter((overload) => overload.params.length >= args.length), types)[0] ?? overloads[0];
	const concrete = concreteOverload(selected, types);
	/** `end` is the `,` or `)` after an argument. */
	const activeArg = called && cursor > unit.tokens[open].start ? args.findIndex(({ end }) => cursor <= unit.tokens[end].start) : -1;

	/** Every overload with its generic types spelled out, the selected one first and the line matching the call marked with an arrow. */
	const ordered = [selected, ...overloads.filter((overload) => overload !== selected)];
	const signatures = [...new Set(ordered.flatMap(expandBuiltinOverload))];
	const marked = called ? (concrete && signatures.includes(concrete) ? concrete : signatures[0]) : null;

	return [
		formatGlslCodeBlock(signatures.map((signature) => (signature === marked ? `→ ${signature}` : signature))),
		...[
			unavailable,
			builtin.extension && `🧩 Needs \`#extension ${builtin.extension} : enable\` at the top of the shader.`,
			formatBuiltinParameterDocs(builtin, selected, activeArg),
			builtin.returns && `**Returns**  \n${builtin.returns}`,
			hoverBody(builtin.description, builtin.details),
			...(builtin.examples ? ['**Examples**', formatGlslCodeBlock(builtin.examples)] : []),
		].filter((section): section is string => Boolean(section)),
	];
}

function expandBuiltinOverload(overload: BuiltinOverload): string[] {
	const generic = /\bgen[IBU]?Type\b/.test(overload.raw);
	const hasN = /\b(?:[iub]?vecN|matN|matNxM|matMxN)\b/.test(overload.raw);
	const hasM = /\b(?:vecM|matNxM|matMxN)\b/.test(overload.raw);
	const variants = new Set<string>();
	for (const dimension of generic ? [1, 2, 3, 4] : [2]) {
		for (const n of hasN ? [2, 3, 4] : [2]) {
			for (const m of hasM ? [2, 3, 4] : [2]) {
				const expand = (type: string) => expandAbstractType(type, dimension, n, m);
				variants.add(`${expand(overload.returnType)} ${overload.functionName}(${overload.params.map((param) => `${expand(param.type)} ${param.name}`).join(', ')})`);
			}
		}
	}
	return [...variants];
}

/** Parameter list of the overload, the argument under the cursor marked with an arrow. */
function formatBuiltinParameterDocs(builtin: GlslDoc, overload: BuiltinOverload, activeParamIndex: number): string | null {
	if (overload.params.length === 0) return null;
	const lines = overload.params.map((param, index) => {
		const detail = builtin.params?.[param.name] ?? PARAMETER_FALLBACK_DOCS[param.name];
		return `${activeParamIndex === index ? '**→** ' : '- '}\`${param.name}\` (\`${param.type}\`)${detail ? `: ${detail}` : ''}`;
	});
	return ['**Parameters**', ...lines].join('  \n');
}

/** Number of components and scalar family of a constructor argument type, `vec3` → 3. */
function componentCount(type: string): number | null {
	if (/^(?:float|u?int|bool)$/.test(type)) return 1;
	const size = /^[ibu]?vec([234])$/.exec(type)?.[1];
	return size ? Number(size) : null;
}

/**
 * Constructor overload matching the argument types of the call named by token `index`, constructors convert between float, int and bool so
 * only the component counts must line up. An argument of unknown type matches anything, the overload with the fewest unknowns wins.
 */
function activeConstructorIndex(unit: GlslUnit, index: number, name: string): number | null {
	if (unit.text(index + 1) !== '(') return null;
	const argTypes = unit.callArgs(index + 1).map((range) => unit.expressionType(range));
	let best: { index: number; unknowns: number } | null = null;
	buildTypeConstructorOverloads(name)?.forEach((overload, overloadIndex) => {
		if (overload.params.length !== argTypes.length) return;
		let unknowns = 0;
		for (const [argIndex, param] of overload.params.entries()) {
			const argType = argTypes[argIndex];
			if (argType === null || componentCount(argType) === null) unknowns++;
			else if (componentCount(argType) !== componentCount(param.type)) return;
		}
		if (!best || unknowns < best.unknowns) best = { index: overloadIndex, unknowns };
	});
	return (best as { index: number } | null)?.index ?? null;
}

function typeHover(name: string, typeDoc: GlslTypeDoc, es3: boolean, unit: GlslUnit, index: number): HoverSections {
	const activeConstructor = activeConstructorIndex(unit, index, name);
	/** The matched constructor goes first, long lists (vec4 has 10) would push it below the hover's scroll limit. */
	const constructors = buildTypeConstructorOverloads(name)
		?.map((overload, overloadIndex) => `${overloadIndex === activeConstructor ? '→ ' : '  '}${name}(${overload.params.map((param) => param.type).join(', ')})`)
		.sort((a, b) => Number(b.startsWith('→')) - Number(a.startsWith('→')));
	const swizzleSets = typeDoc.components ? [0, 1, 2].map((set) => `\`${typeDoc.components!.map((component) => component[set]).join('')}\``).join(' · ') : null;
	return [
		formatGlslCodeBlock([typeDoc.struct]),
		hoverBody(
			typeDoc.es3Only && !es3 && '⚠️ **Not available in this shader.** Only exists in WebGL 2 shaders, the ones that start with `#version 300 es`.',
			typeDoc.description,
			swizzleSets && `Components ${swizzleSets}, swizzles mix them freely within one set: \`v.zyx\`, \`v.rrr\`.`,
		),
		...(constructors ? [`**Constructors**\n${formatGlslCodeBlock(constructors)}`] : []),
	];
}

/** Hover of the identifier after a `.`: struct field or swizzle. */
function memberHover(monaco: typeof Monaco, model: Monaco.editor.ITextModel, unit: GlslUnit, index: number, name: string): HoverSections | null {
	if (unit.text(index - 1) !== '.') return null;
	const type = chainType(unit, index - 2);
	if (!type) return null;
	const owner = [unit, ...unit.shared].find((source) => source.structs.has(type));
	if (owner) {
		const field = documentOf(owner).structs.find((struct) => struct.name === type)!.fields.find((candidate) => candidate.name === name);
		return field ? [formatGlslCodeBlock([`${field.type} ${type}.${field.name}`]), hoverBody(field.comment, locationLine(`Field of ${type}`, model, modelOf(monaco, model, owner), field))] : null;
	}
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

				const builtin = builtinDocs(es3)[name];
				if (builtin) return builtinHover(builtin, code.unit, at, code.offset + model.getOffsetAt(getActiveCursorPositionForModel(model, position)) - offset);
				if (TYPE_DOCS[name]) return typeHover(name, TYPE_DOCS[name], es3, code.unit, at);

				for (const source of [unit, ...unit.shared]) {
					const doc = documentOf(source);
					const target = modelOf(monaco, model, source);
					const functions = doc.functions.filter((fn) => fn.name === name);
					if (functions.length > 0) {
						return [
							formatGlslCodeBlock(functions.map(functionSignature)),
							...(functions[0].params.length > 0 ? [['**Parameters**', ...functions[0].params.map((param) => `- \`${param.name}\` (\`${declarationLine({ ...param, initializer: undefined, name: '' }).trim()}\`)${param.comment ? `: ${param.comment}` : ''}`)].join('  \n')] : []),
							hoverBody(
								functions.find((fn) => fn.comment)?.comment,
								locationLine(functions.length > 1 ? `Function, ${functions.length} overloads` : 'Function', model, target, functions[0]),
							),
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

			if (/\.\s*$/.test(model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1))) return null;
			const unit = modelUnit(monaco, model);
			const offset = model.getOffsetAt({ column: word.startColumn, lineNumber: position.lineNumber });
			const local = unit.resolveDeclaration(word.word, unit.tokens.findLastIndex((token) => token.start <= offset));
			const candidates = local?.fn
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
				: parseBuiltinOverloads(builtin?.signature ?? '').map(({ params, raw }) => ({ documentation: builtin!.description, label: raw, parameters: params.map((param) => param.raw), params }));
			if (signatures.length === 0) return null;

			/** A closed call also counts what comes after the cursor. */
			const written = unit.text(unit.match[call.open]) === ')' ? unit.callArgs(call.open) : call.args;
			const count = Math.max(written.length, call.args.length);
			const candidates = signatures.filter(({ params }) => params.length >= count);
			const active = fittingOverloads(candidates, written.map((arg) => unit.expressionType(arg)))[0] ?? candidates[0];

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
