import type * as Monaco from 'monaco-editor/editor';
import { LANGUAGE_FEATURES } from '#features/shaders/webgpu/capabilities.js';
import { BUILTIN_FUNCTIONS } from '#lib/wgsl/builtins.js';
import { builtinDoc, codeBlock, declarationCode, declarationText, paragraphs } from '#lib/wgsl/describe.js';
import { OUTPUT_NAME, WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import { DERIVATIVE_RE } from '#lib/wgsl/lint.js';
import { resolveCall } from '#lib/wgsl/navigation.js';
import type { Declaration } from '#lib/wgsl/syntax.js';
import { canReturn, convertsTo, expandAlias, isNumericScalar, parseType, resultMembers, scalarOf, SWIZZLE_SETS, swizzleType, typeText, vectorSize, type WgslType } from '#lib/wgsl/types.js';
import { builtinOverloads, type Found, type Stage, type WgslUnit } from '#lib/wgsl/unit.js';
import {
	ACCESS_MODE_DOCS, ADDRESS_SPACE_DOCS, ATTRIBUTE_DOCS, BUILTIN_VALUE_DOCS, CONTROL_KEYWORDS, DIAGNOSTIC_RULE_DOCS, EXTENSION_DOCS, INTERPOLATION_DOCS, KEYWORD_DOCS, SEVERITY_DOCS,
	TEXEL_FORMATS, texelFormatDoc, TYPE_DOCS,
} from '#lib/wgsl/vocabulary.js';
import { enclosingBracket, modelUnit, WGSL_LANGUAGE_ID } from '#lib/wgsl/workspace.js';

type Suggestion = Omit<Monaco.languages.CompletionItem, 'range'>;
type Docs = Readonly<Record<string, string>>;

const FEATURE_DOCS: Docs = Object.fromEntries(LANGUAGE_FEATURES.map(({ description, name }) => [name, description]));
const FORMAT_DOCS: Docs = Object.fromEntries(TEXEL_FORMATS.map((format) => [format, texelFormatDoc(format)]));
const TEMPLATE_TYPES = new Set(['array', 'atomic', 'bitcast', 'mat2x2', 'mat2x3', 'mat2x4', 'mat3x2', 'mat3x3', 'mat3x4', 'mat4x2', 'mat4x3', 'mat4x4', 'vec2', 'vec3', 'vec4']);

/** What `@name` is followed by, when it takes something. */
const ATTRIBUTE_ARGUMENTS: Docs = {
	align: '(${1:16})', binding: '(${1:0})', blend_src: '(${1:0})', builtin: '($0)', diagnostic: '(${1:off}, ${2:derivative_uniformity})', group: '(${1:0})', id: '(${1:0})',
	interpolate: '($0)', location: '(${1:0})', size: '(${1:16})', subgroup_size: '(${1:16})', workgroup_size: '(${1:8}, ${2:8})',
};

interface Snippet {
	description: string;
	insertText: string;
	label: string;
}

const MODULE_SNIPPETS: Snippet[] = [
	{
		description: 'Function that gives the color of every pixel.',
		insertText: '@fragment\nfn main(@builtin(position) pos: vec4f) -> @location(0) vec4f {\n\tlet uv = pos.xy / uResolution;\n\t$0\n\treturn vec4f(uv, 0, 1);\n}',
		label: '@fragment main',
	},
	{
		description: 'Function that writes the pixels of a buffer, at any position.',
		insertText: '@compute @workgroup_size(8, 8)\nfn main(@builtin(global_invocation_id) id: vec3u) {\n\tlet uv = (vec2f(id.xy) + 0.5) / uResolution;\n\t$0\n\ttextureStore(uOutput, id.xy, vec4f(uv, 0, 1));\n}',
		label: '@compute main',
	},
	{ description: 'New function.', insertText: 'fn ${1:name}(${2:p}: ${3:vec2f}) -> ${4:f32} {\n\t$0\n}', label: 'fn …' },
	{ description: 'New type made of several values.', insertText: 'struct ${1:Name} {\n\t${2:origin}: ${3:vec3f},$0\n}', label: 'struct …' },
	{ description: 'Global variable, every pixel has its own.', insertText: 'var<private> ${1:name}: ${2:f32};$0', label: 'var<private> …' },
];

const STATEMENT_SNIPPETS: Snippet[] = [
	{ description: 'Loop with a counter.', insertText: 'for (var ${1:i} = 0; $1 < ${2:8}; $1++) {\n\t$0\n}', label: 'for …' },
	{ description: 'Loop that runs while the condition is true.', insertText: 'while (${1:condition}) {\n\t$0\n}', label: 'while …' },
	{ description: 'Loop that only stops with `break`.', insertText: 'loop {\n\tif (${1:condition}) { break; }\n\t$0\n}', label: 'loop …' },
	{ description: 'Runs a block when the condition is true.', insertText: 'if (${1:condition}) {\n\t$0\n}', label: 'if …' },
	{ description: 'Picks a branch from an integer.', insertText: 'switch (${1:value}) {\n\tcase ${2:0}: {\n\t\t$0\n\t}\n\tdefault: {}\n}', label: 'switch …' },
];

const MODULE_KEYWORDS = ['alias', 'const', 'const_assert', 'diagnostic', 'enable', 'fn', 'override', 'requires', 'struct', 'var'];
const STATEMENT_KEYWORDS = [...CONTROL_KEYWORDS, 'const', 'const_assert', 'let', 'var'];

/** Every swizzle of a vector, short and in order first: `x`, `y`, `xy`, `xyz`, then the rest. */
function swizzlesOf(value: WgslType): string[] {
	const size = vectorSize(value);
	return SWIZZLE_SETS.flatMap((set) => {
		const components = [...set.slice(0, size)];
		const combine = (length: number): string[] => (length === 0 ? [''] : combine(length - 1).flatMap((start) => components.map((component) => start + component)));
		const inOrder = (name: string) => set.includes(name);
		return [1, 2, 3, 4].flatMap(combine).sort((a, b) => Number(inOrder(b)) - Number(inOrder(a)) || a.length - b.length);
	});
}

interface Expected {
	accepts: (value: WgslType) => boolean;
	/** The one type that fits, null when several do. */
	type: WgslType | null;
}

/** What the code expects where the cursor is, null when anything goes. */
function expectedAt(unit: WgslUnit, last: number): Expected | null {
	const type = expectedType(unit, last);
	if (type) return { accepts: (value) => convertsTo(value, type), type };
	const bracket = /^[(,]$/.test(unit.text(last)) ? enclosingBracket(unit, last, '(') : null;
	const call = bracket && unit.syntax.calls.find(({ open }) => open === bracket.open);
	if (!call || unit.resolve(call.callee)) return null;
	if (BUILTIN_FUNCTIONS[call.callee.name]) return { accepts: (value) => resolveCall(unit, call, bracket.argument, value) !== null, type: resolveCall(unit, call, bracket.argument)?.parameters[bracket.argument] ?? null };
	const built = expandAlias(call.callee.name);
	const size = built && vectorSize(built);
	if (!built || !size) return null;
	const scalar = scalarOf(built);
	return { accepts: (value) => vectorSize(value) <= size && (vectorSize(value) > 0 || isNumericScalar(value)) && convertsTo(scalarOf(value), scalar), type: scalar };
}

/** Type written in the code for the value at the cursor. */
function expectedType(unit: WgslUnit, last: number): WgslType | null {
	const { calls, declarations, module, statements } = unit.syntax;
	const previous = unit.text(last);
	if (previous === 'return') {
		const fn = module.declarations.find((declaration) => declaration.kind === 'function' && declaration.body.open < last && last <= declaration.body.close);
		return fn?.kind === 'function' && fn.returns ? unit.namedType(fn.returns) : null;
	}
	if (/^[-+*/%&|^]?=$/.test(previous)) {
		const assignment = statements.find((statement) => statement.kind === 'assign' && statement.operatorIndex === last);
		if (assignment?.kind === 'assign') return assignment.left && unit.typeOf(assignment.left);
		const declaration = declarations.find((candidate) => 'type' in candidate && candidate.type?.end === last);
		return declaration ? unit.declarationType(declaration) : null;
	}
	/** After an operator the operands can have another shape, `vec3f * f32`. */
	if (previous !== '(' && previous !== ',') return null;
	const bracket = enclosingBracket(unit, last, '(');
	const call = bracket && calls.find(({ open }) => open === bracket.open);
	if (!call) return null;
	const found = unit.resolve(call.callee);
	if (!found) return null;
	const { declaration } = found;
	const target = declaration.kind === 'function' ? declaration.params[bracket.argument] : declaration.kind === 'struct' ? declaration.members[bracket.argument] : undefined;
	return target ? found.unit.declarationType(target) : null;
}

/** Stages running the code at a token, empty outside functions and in functions nothing calls. */
function stagesAt(unit: WgslUnit, index: number): ReadonlySet<Stage> {
	const { fn } = unit.scopeAt(index);
	return (fn && unit.stages().get(fn)) ?? new Set();
}

export function registerCompletion(monaco: typeof Monaco): Monaco.IDisposable {
	const { CompletionItemInsertTextRule, CompletionItemKind, CompletionItemTag } = monaco.languages;

	const snippetText = (insertText: string) => ({ insertText, insertTextRules: CompletionItemInsertTextRule.InsertAsSnippet });
	const words = (docs: Docs, kind: Monaco.languages.CompletionItemKind, order = ''): Suggestion[] =>
		Object.entries(docs).map(([name, value]) => ({ documentation: { value }, insertText: name, kind, label: name, sortText: `${order}${name}` }));
	const snippets = (list: Snippet[]): Suggestion[] => list.map(({ description, insertText, label }) => ({
		detail: 'Snippet', documentation: { value: paragraphs(codeBlock(insertText.replace(/\$\{\d+:([^}]*)\}|\$\d/g, '$1').replaceAll('\t', '  ')), description) },
		kind: CompletionItemKind.Snippet, label, sortText: `8${label}`, ...snippetText(insertText),
	}));
	const keywords = (names: readonly string[]): Suggestion[] => words(Object.fromEntries(names.map((name) => [name, KEYWORD_DOCS[name]])), CompletionItemKind.Keyword, '7');
	const call = (name: string, isCalled: boolean): Pick<Suggestion, 'command' | 'insertText' | 'insertTextRules'> => (
		isCalled ? { insertText: name } : { ...snippetText(`${name}($0)`), command: { id: 'editor.action.triggerParameterHints', title: 'Show the parameters' } }
	);

	const attributes = Object.entries(ATTRIBUTE_DOCS).map<Suggestion>(([name, value]) => ({
		documentation: { value }, kind: CompletionItemKind.Property, label: name, ...snippetText(`${name}${ATTRIBUTE_ARGUMENTS[name] ?? ''}`),
		...(ATTRIBUTE_ARGUMENTS[name] === '($0)' && { command: { id: 'editor.action.triggerSuggest', title: 'Show the values' } }),
	}));
	const builtinValues = Object.entries(BUILTIN_VALUE_DOCS).map<Suggestion>(([name, { description, enable, type }]) => ({
		documentation: { value: paragraphs(description, enable && `Needs \`enable ${enable};\`.`) }, insertText: name, kind: CompletionItemKind.Value, label: { description: type, label: name },
	}));

	const symbolKinds = {
		alias: CompletionItemKind.Struct, const: CompletionItemKind.Constant, function: CompletionItemKind.Function, let: CompletionItemKind.Variable, member: CompletionItemKind.Field,
		override: CompletionItemKind.Constant, param: CompletionItemKind.Variable, struct: CompletionItemKind.Struct, var: CompletionItemKind.Variable,
	} as const;

	const symbol = (found: Found, isCalled: boolean, order: string): Suggestion => {
		const { declaration, unit } = found;
		const { kind, name } = declaration;
		const value = kind === 'function' ? declaration.returns && unit.namedType(declaration.returns) : kind === 'struct' || kind === 'alias' ? null : unit.declarationType(declaration);
		return {
			detail: declarationText(found), documentation: { value: paragraphs(codeBlock(declarationCode(found)), found.unit.comment(found.declaration)) }, insertText: name, kind: symbolKinds[kind],
			label: { description: value ? typeText(value) : undefined, label: name }, sortText: `${order}${name}`, ...(kind === 'function' && call(name, isCalled)),
		};
	};

	const members = (unit: WgslUnit, dot: number): Suggestion[] => {
		const member = unit.syntax.members.find(({ nameIndex }) => nameIndex === dot + 1);
		const owner = member && unit.pointedType(member.object);
		if (!owner) return [];
		const struct = unit.findStruct(owner.name);
		if (struct?.declaration.kind === 'struct') {
			return struct.declaration.members.map((declaration, index) => symbol({ declaration, unit: struct.unit }, false, String(index).padStart(3, '0')));
		}
		const fields = Object.entries(resultMembers(owner) ?? {}).map(([name, value]) => ({ name, value }));
		const swizzles = swizzlesOf(owner).map((name) => ({ name, value: swizzleType(owner, name)! }));
		return [...fields, ...swizzles].map(({ name, value }, index) => ({
			detail: `${typeText(owner)}.${name}: ${typeText(value)}`, insertText: name, kind: CompletionItemKind.Field, label: { description: typeText(value), label: name }, sortText: String(index).padStart(3, '0'),
		}));
	};

	const types = (unit: WgslUnit, last: number): Suggestion[] => [
		...unit.visibleAt(last + 1).filter(({ declaration }) => declaration.kind === 'struct' || declaration.kind === 'alias').map((found) => symbol(found, false, '0')),
		...words(TYPE_DOCS, CompletionItemKind.Class, '1'),
	];

	/** What goes between `<` and `>`, null when the bracket is a comparison. */
	const templateArguments = (unit: WgslUnit, last: number): Suggestion[] | null => {
		const bracket = enclosingBracket(unit, last, '<');
		if (!bracket) return null;
		const { argument, open } = bracket;
		const owner = unit.text(open - 1);
		const spaces = words(ADDRESS_SPACE_DOCS, CompletionItemKind.EnumMember);
		const modes = words(ACCESS_MODE_DOCS, CompletionItemKind.EnumMember);
		if (owner === 'var') return argument === 0 ? spaces : modes;
		if (owner === 'ptr') return argument === 0 ? spaces : argument === 1 ? types(unit, last) : modes;
		if (owner.startsWith('texture_storage_')) return argument === 0 ? words(FORMAT_DOCS, CompletionItemKind.EnumMember) : modes;
		if (owner.startsWith('texture_')) return words({ f32: TYPE_DOCS.f32, i32: TYPE_DOCS.i32, u32: TYPE_DOCS.u32 }, CompletionItemKind.Class);
		return TEMPLATE_TYPES.has(owner) && argument === 0 ? types(unit, last) : null;
	};

	const values = (unit: WgslUnit, last: number, isCalled: boolean): Suggestion[] => {
		const expected = expectedAt(unit, last);
		const stages = stagesAt(unit, last);
		/** Things of the expected type come first, the others stay reachable: `v.x` starts from a vector. */
		const rank = (fits: boolean, order: number) => `${!expected || fits ? order : order + 4}`;
		const fits = (value: WgslType | null) => expected !== null && value !== null && expected.accepts(value);
		const { fn } = unit.scopeAt(last + 1);
		/** WGSL has no recursion, and only the GPU calls entry points. */
		const isCallable = (declaration: Declaration) => declaration !== fn && !declaration.attributes.some(({ name }) => /^(?:compute|fragment|vertex)$/.test(name));
		const seen = new Set<string>();
		const symbols = unit.visibleAt(last + 1).filter(({ declaration }) => isCallable(declaration) && !seen.has(declaration.name) && seen.add(declaration.name)).map((found) => {
			const { declaration } = found;
			const value = declaration.kind === 'function' ? declaration.returns && found.unit.namedType(declaration.returns) : found.unit.declarationType(declaration);
			return symbol(found, isCalled, rank(fits(value), declaration.scope.parent ? 0 : 1));
		});
		const inputs = Object.entries(WGSL_INPUTS)
			.filter(([name]) => !seen.has(name) && (name !== OUTPUT_NAME || !stages.has('fragment')))
			.map<Suggestion>(([name, { description, type }]) => ({
				documentation: { value: paragraphs(codeBlock(`${name}: ${type}`), description) }, insertText: name, kind: CompletionItemKind.Variable, label: { description: type, label: name },
				sortText: `${rank(fits(parseType(type)), 1)}${name}`,
			}));
		const builtins = Object.entries(BUILTIN_FUNCTIONS).filter(([name]) => !seen.has(name)).map<Suggestion>(([name, { type }]) => {
			const overloads = builtinOverloads(name);
			const isWrongStage = stages.has('compute') && DERIVATIVE_RE.test(name);
			const result = overloads[0].result;
			return {
				detail: overloads[0].label, documentation: { value: paragraphs(isWrongStage && 'Only works in @fragment functions.', codeBlock(...overloads.slice(0, 6).map(({ label }) => label)), builtinDoc(name)) },
				kind: CompletionItemKind.Function, label: { description: result ? typeText(result) : undefined, label: name },
				sortText: isWrongStage ? `9${name}` : `${rank(!expected?.type || canReturn(overloads, expected.type, type), 2)}${name}`, tags: isWrongStage ? [CompletionItemTag.Deprecated] : undefined,
				...call(name, isCalled),
			};
		});
		return [...symbols, ...inputs, ...builtins, ...words(TYPE_DOCS, CompletionItemKind.Class, '3').filter(({ insertText }) => !seen.has(insertText)), ...keywords(['false', 'true'])];
	};

	const suggest = (unit: WgslUnit, last: number, isCalled: boolean): Suggestion[] => {
		const { directives, match, tokens } = unit.syntax;
		const previous = unit.text(last);
		if (previous === '.') return members(unit, last);
		if (previous === '@') return attributes;
		if (/^(?:alias|fn|let|override|struct)$/.test(previous) || tokens[last]?.kind === 'number') return [];
		if ((previous === 'const' || previous === 'var') && unit.text(last - 1) !== '@') return [];

		const bracket = enclosingBracket(unit, last, '(');
		const owner = bracket ? unit.text(bracket.open - 1) : '';
		if (bracket && unit.text(bracket.open - 2) === '@' && owner === 'builtin') return builtinValues;
		if (bracket && unit.text(bracket.open - 2) === '@' && owner === 'interpolate') return words(INTERPOLATION_DOCS, CompletionItemKind.Value);
		if (bracket && owner === 'diagnostic') return words(bracket.argument === 0 ? SEVERITY_DOCS : DIAGNOSTIC_RULE_DOCS, CompletionItemKind.Value);
		const directive = directives.find(({ end, start }) => start <= last && last < end && unit.text(end - 1) !== ';')?.keyword ?? previous;
		if (directive === 'enable') return words(EXTENSION_DOCS, CompletionItemKind.Module);
		if (directive === 'requires') return words(FEATURE_DOCS, CompletionItemKind.Module);

		const templated = templateArguments(unit, last);
		if (templated) return templated;
		if (unit.syntax.templates.get(last) !== undefined && unit.text(unit.syntax.templates.get(last)! - 1) === 'var') return [];
		const isCaseLabel = previous === ':' && /^(?:case|default)$/.test(unit.text(tokens.slice(0, last).findLastIndex(({ text }) => /^(?:case|default|[;{}])$/.test(text))));
		if ((previous === ':' && !isCaseLabel) || previous === '->') return types(unit, last);
		/** `-> @location(0) ` is waiting for the return type. */
		if (previous === ')' && match[last] >= 2 && unit.text(match[last] - 2) === '@' && unit.text(match[last] - 3) === '->') return types(unit, last);

		const startsStatement = last < 0 || /^[;{}]$/.test(previous);
		const { declarations } = unit.syntax.module;
		const isModule = !declarations.some((declaration) => declaration.kind === 'function' && declaration.body.open <= last && last < declaration.body.close);
		if (isModule && startsStatement) {
			const isInStruct = previous === '{' || declarations.some((declaration) => declaration.kind === 'struct' && declaration.start <= last && last < declaration.end - 1);
			return isInStruct ? [] : [...keywords(MODULE_KEYWORDS), ...snippets(MODULE_SNIPPETS)];
		}
		return startsStatement ? [...values(unit, last, isCalled), ...keywords(STATEMENT_KEYWORDS), ...snippets(STATEMENT_SNIPPETS)] : values(unit, last, isCalled);
	};

	return monaco.languages.registerCompletionItemProvider(WGSL_LANGUAGE_ID, {
		triggerCharacters: ['@', '.', '<'],
		provideCompletionItems(model, position) {
			const unit = modelUnit(monaco, model);
			const word = model.getWordAtPosition(position);
			const startColumn = model.getWordUntilPosition(position).startColumn;
			const start = model.getOffsetAt({ column: startColumn, lineNumber: position.lineNumber });
			if (unit.isInComment(start)) return { suggestions: [] };

			const next = unit.tokenFrom(start);
			const last = unit.syntax.tokens[next]?.end === start ? next : next - 1;
			const range = new monaco.Range(position.lineNumber, startColumn, position.lineNumber, word?.endColumn ?? position.column);
			const isCalled = model.getValueInRange({ ...range, endColumn: range.endColumn + 1, startColumn: range.endColumn }) === '(';
			return { suggestions: suggest(unit, last, isCalled).map((suggestion) => ({ ...suggestion, range })) };
		},
	});
}
