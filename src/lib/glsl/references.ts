import type * as Monaco from 'monaco-editor/editor';
import { isShadertoyShader } from '#features/shaders/model/shadertoy-converter.js';
import { builtinDocs, UNIFORM_DOCS } from '#lib/glsl/builtins.js';
import { keywordDoc, PREDEFINED_MACRO_DOCS } from '#lib/glsl/keywords.js';
import { modelLabels } from '#lib/glsl/providers.js';
import { TYPE_DOCS } from '#lib/glsl/types.js';
import { type Declaration, GlslUnit, PARAM_QUALIFIERS, STATEMENT_KEYWORDS, SWIZZLE_SETS, type Token } from '#lib/glsl/unit.js';
import { chainStart, chainType, isCommon, modelUnit, type Reference, renameEdits, workspaceModels } from '#lib/glsl/workspace.js';

type Model = Monaco.editor.ITextModel;

/** What a word names, `owner` tells apart two symbols of the same name. `unknown` is a member whose struct the code doesn't tell. */
type Binding =
	| { kind: 'field'; owner: string }
	| { kind: 'global'; owner: null }
	| { kind: 'local'; owner: Declaration }
	| { kind: 'macroParam'; owner: Token }
	| { kind: 'unknown'; owner: null };

/** `rank` puts declarations first: 0 for a declaration, 1 for a prototype, 2 for a use. */
type Word = Binding & { offset: number; rank: number };

export type GlslSymbol = Exclude<Binding, { kind: 'unknown' }> & {
	name: string;
	/** Buffers the symbol is visible in. */
	models: Model[];
	/** Declarations first, the ones of the asked buffer before the others. */
	references: (Reference & { rank: number })[];
	/** `models` and Common, whose code is in front of them. */
	visible: Model[];
};

/** What tells the struct of a member apart, for one member name. */
interface Members {
	/** Names of the locals and parameters of the shader. */
	locals: string[];
	/** Names of its macros, their type isn't the one of a declaration of the same name. */
	macros: string[];
	/** Structs with a field of that name, null standing for the anonymous ones. */
	owners: Set<string | null>;
}

interface Macro {
	/** Names the body reads after a `.`. */
	members: string[];
	name: string;
	params: string[];
	/** Other names the body reads, parameters apart. */
	reads: string[];
	/** Offset of the `#define`. */
	start: number;
}

/** Directives whose words the preprocessor reads as macros, the others hold no name of the shader. */
const DIRECTIVE_RE = /^#\s*(?:define|undef|if|ifdef|ifndef|elif)\b/;
const BRANCH_RE = /^#\s*(?:if|else|elif|endif)/;
const SWIZZLE_RE = new RegExp(`^(?:${SWIZZLE_SETS.map((set) => `[${set}]{1,4}`).join('|')})$`);
/** Reserved by GLSL ES 1.00 or 3.00 without being a keyword or a type of ours, from the lists of the reference compiler. */
const RESERVED_WORDS = new Set((
	'active asm atomic_uint cast class coherent common double dvec2 dvec3 dvec4 enum extern external filter fixed fvec2 fvec3 fvec4 goto half hvec2 hvec3 hvec4 '
	+ 'inline input interface long namespace noinline noperspective output packed partition patch public readonly resource restrict sample short sizeof static '
	+ 'subroutine superp template this typedef union unsigned using volatile writeonly'
).split(' '));
const UNDECLARED = 'Only names declared in the shader can be renamed, and fields from an access that tells their struct.';

const directives = new WeakMap<Token, GlslUnit>();

/** A directive is a single token, its words are read on their own, at the same offsets minus the `#`. */
function directiveUnit(unit: GlslUnit, token: Token): GlslUnit | null {
	if (token.kind !== 'directive' || !DIRECTIVE_RE.test(token.text)) return null;
	let code = directives.get(token);
	if (!code) directives.set(token, code = new GlslUnit(token.text.slice(1).replace(/\\(?=\r?\n)/g, ' '), [unit, ...unit.shared]));
	return code;
}

/** Name, parameters and first body token of a `#define` read by `directiveUnit`, null for the other directives. */
function macroOf(code: GlslUnit): { body: number; name: string; params: string[] } | null {
	if (code.text(0) !== 'define') return null;
	/** A space before the `(` makes it the body of an object-like macro. */
	const close = code.text(2) === '(' && code.tokens[2].start === code.tokens[1].end ? code.match[2] : -1;
	return { body: close < 0 ? 2 : close + 1, name: code.text(1), params: code.tokens.slice(3, Math.max(3, close)).filter(({ kind }) => kind === 'ident').map(({ text }) => text) };
}

const macros = new WeakMap<GlslUnit, Macro[]>();

/** Each `#define` of a buffer, redefinitions included. */
function macrosOf(unit: GlslUnit): Macro[] {
	let known = macros.get(unit);
	if (!known) macros.set(unit, known = unit.tokens.flatMap((token) => {
		const code = directiveUnit(unit, token);
		const macro = code && macroOf(code);
		if (!macro) return [];
		const words = code.tokens.flatMap(({ kind, text }, index) => (index >= macro.body && kind === 'ident' ? [{ member: code.text(index - 1) === '.', text }] : []));
		return [{
			members: words.filter(({ member }) => member).map(({ text }) => text),
			name: macro.name,
			params: macro.params,
			reads: words.filter(({ member, text }) => !member && !macro.params.includes(text)).map(({ text }) => text),
			start: token.start,
		}];
	}));
	return known;
}

/** Names each macro of `units` reads once expanded, by macro name. */
function macroBodies(units: readonly GlslUnit[]): Map<string, string[]> {
	const bodies = new Map<string, string[]>();
	for (const macro of units.flatMap(macrosOf)) bodies.set(macro.name, [...(bodies.get(macro.name) ?? []), ...macro.reads]);
	return bodies;
}

/** The macro reading `name` when `word` is expanded, itself or one it uses. */
function readerOf(bodies: Map<string, string[]>, word: string, name: string): string | null {
	if (!bodies.has(word)) return null;
	const expanded = new Set([word]);
	/** A set also visits what gets added while it is walked. */
	for (const macro of expanded) {
		const reads = bodies.get(macro)!;
		if (reads.includes(name)) return macro;
		for (const read of reads) if (bodies.has(read)) expanded.add(read);
	}
	return null;
}

/** First macro expanded by tokens [start, end) of `unit` that ends up reading `name`, and where it is expanded. */
function macroReading(unit: GlslUnit, start: number, end: number, name: string): { macro: string; offset: number } | undefined {
	const bodies = macroBodies([unit, ...unit.shared]);
	for (const token of unit.tokens.slice(start, end)) {
		const macro = readerOf(bodies, token.text, name);
		if (macro) return { macro, offset: token.start };
	}
}

function localReader(unit: GlslUnit, { declaratorEnd, fn, kind, name, scopeEnd }: Declaration): string | undefined {
	return macroReading(unit, kind === 'param' ? fn!.bodyOpen : declaratorEnd, scopeEnd, name)?.macro;
}

const outlines = new WeakMap<GlslUnit, { declarations: Set<number>; ignored: Set<number>; prototypes: Set<number> }>();

/** Name tokens the unit doesn't record: prototypes, their parameters and `layout(…)` words name nothing else, macros apart. */
function outlineOf(unit: GlslUnit) {
	const known = outlines.get(unit);
	if (known) return known;
	const declarations = new Set([...unit.declarations, ...unit.functions].map(({ nameIndex }) => nameIndex));
	const ignored = new Set<number>();
	const prototypes = new Set<number>();
	for (const [index, { kind, text }] of unit.tokens.entries()) {
		const open = index + 1;
		const close = unit.text(open) === '(' ? unit.match[open] : -1;
		if (close < 0) continue;
		if (text === 'layout') {
			for (let i = open + 1; i < close; i++) if (!unit.isMacro(unit.text(i))) ignored.add(i);
			continue;
		}
		const type = unit.text(index - 1);
		if (kind !== 'ident' || unit.text(close + 1) !== ';' || !(type === 'void' || type === ']' || unit.isType(type))) continue;
		prototypes.add(index);
		for (const { end, start } of unit.callArgs(open)) {
			let at = start;
			while (at < end && PARAM_QUALIFIERS.has(unit.text(at))) at++;
			const name = unit.text(at + 1) === '[' ? unit.match[at + 1] + 1 : at + 1;
			if (name < end) ignored.add(name);
		}
	}
	const outline = { declarations, ignored, prototypes };
	outlines.set(unit, outline);
	return outline;
}

/** `#ifdef` branches can declare a local twice in one scope, both are one symbol. */
function firstBranch(unit: GlslUnit, declaration: Declaration): Declaration {
	return unit.declarations.find((other) => other === declaration || (other.name === declaration.name && other.fn === declaration.fn && other.scopeEnd === declaration.scopeEnd
		&& unit.tokens.slice(other.nameIndex, declaration.nameIndex).some(({ text }) => BRANCH_RE.test(text))))!;
}

/**
 * Type a member is read from, `chainType` that also reads through parentheses. Null when it can't be told, always for the
 * names of `opaque`, which stand for something else once a macro is expanded.
 */
function ownerType(unit: GlslUnit, index: number, opaque: Set<string>): string | null {
	const open = unit.match[index];
	if (unit.text(index) === ']') return open > 0 ? ownerType(unit, open - 1, opaque) : null;
	if (unit.text(index - 1) === '.') return unit.memberType(ownerType(unit, index - 2, opaque), unit.text(index));
	const callee = unit.tokens[open - 1];
	const isCall = callee?.kind === 'ident' && !STATEMENT_KEYWORDS.has(callee.text);
	if (unit.text(index) !== ')' || open < 0 || isCall) return opaque.has(isCall ? callee.text : unit.text(index)) ? null : chainType(unit, index);
	/** `(lights[i])` keeps the type `expressionType` loses on indexing. */
	return chainStart(unit, index - 1) === open + 1 ? ownerType(unit, index - 1, opaque) : unit.expressionType({ end: index, start: open + 1 });
}

/** What the member at token `index` names, null for a swizzle. `macroParams` is null outside of a `#define`. */
function memberBinding(code: GlslUnit, index: number, { locals, macros, owners }: Members, macroParams: string[] | null): Binding | null {
	const name = code.text(index);
	/** An object-like macro replaces members too. */
	if (owners.size === 0 && [code, ...code.shared].some((unit) => unit.defines.get(name)?.params === null)) return { kind: 'global', owner: null };
	/** A macro body reads whatever its user has under a parameter or a local name. */
	const type = ownerType(code, index - 2, new Set(macroParams ? [...macros, ...macroParams, ...locals] : macros));
	/** An anonymous struct. */
	if (type === 'struct') return null;
	if (type !== null && owners.has(type)) return { kind: 'field', owner: type };
	if (type !== null && SWIZZLE_RE.test(name) && !code.findStruct(type)) return null;
	const [only] = owners;
	return type === null && owners.size === 1 && typeof only === 'string' && !SWIZZLE_RE.test(name) ? { kind: 'field', owner: only } : { kind: 'unknown', owner: null };
}

/** What the word at token `index` names, null for a swizzle or a method. */
function bindingOf(code: GlslUnit, index: number, members: Members, macroParams: string[] | null): Binding | null {
	const name = code.text(index);
	const field = code.fieldNames.get(index);
	if (field !== undefined) return field === null ? null : { kind: 'field', owner: field };
	if (code.text(index - 1) === '.') return code.text(index + 1) === '(' ? null : memberBinding(code, index, members, macroParams);
	const declaration = code.resolveDeclaration(name, index);
	return declaration?.fn ? { kind: 'local', owner: firstBranch(code, declaration) } : { kind: 'global', owner: null };
}

function directiveWords(code: GlslUnit, directive: Token, name: string, members: Members): Word[] {
	const macro = macroOf(code);
	return code.tokens.flatMap((token, index): Word[] => {
		/** Token 0 is the directive itself. */
		if (index === 0 || token.text !== name) return [];
		const offset = directive.start + 1 + token.start;
		if (!macro) return code.isMacro(name) ? [{ kind: 'global', offset, owner: null, rank: 2 }] : [];
		if (index === 1) return [{ kind: 'global', offset, owner: null, rank: 0 }];
		/** A parameter is replaced after a `.` too. */
		if (macro.params.includes(name)) return [{ kind: 'macroParam', offset, owner: directive, rank: index < macro.body ? 0 : 2 }];
		const binding = bindingOf(code, index, members, macro.params);
		return binding ? [{ ...binding, offset, rank: 2 }] : [];
	});
}

/** Every place a buffer writes `name`, in code and directives, with what it names there. */
function wordsNamed(unit: GlslUnit, name: string, members: Members): Word[] {
	const { declarations, ignored, prototypes } = outlineOf(unit);
	return unit.tokens.flatMap((token, index): Word[] => {
		if (token.text === name) {
			const binding = ignored.has(index) ? null : bindingOf(unit, index, members, null);
			const rank = prototypes.has(index) ? 1 : declarations.has(index) || unit.fieldNames.has(index) || unit.text(index - 1) === 'struct' ? 0 : 2;
			return binding ? [{ ...binding, offset: token.start, rank }] : [];
		}
		const code = directiveUnit(unit, token);
		return code ? directiveWords(code, token, name, members) : [];
	});
}

/** A macro of one buffer can be expanded in another, both lists span all of them. */
function membersNamed(monaco: typeof Monaco, model: Model, name: string): Members {
	const units = workspaceModels(monaco, model).map((other) => modelUnit(monaco, other));
	return {
		locals: units.flatMap(({ declarations }) => declarations.filter(({ fn }) => fn).map((declaration) => declaration.name)),
		macros: units.flatMap(({ defines }) => [...defines.keys()]),
		owners: new Set(units.flatMap((unit) => [...unit.fieldNames].flatMap(([at, struct]) => (unit.text(at) === name ? [struct] : [])))),
	};
}

/** The symbol under the cursor with all the places naming it, null when the shader doesn't declare it. */
export function resolveSymbol(monaco: typeof Monaco, model: Model, position: Monaco.IPosition): GlslSymbol | null {
	const word = model.getWordAtPosition(position);
	if (!word) return null;
	const name = word.word;
	const offset = model.getOffsetAt({ column: word.startColumn, lineNumber: position.lineNumber });
	const members = membersNamed(monaco, model, name);
	const target = wordsNamed(modelUnit(monaco, model), name, members).find((candidate) => candidate.offset === offset);
	if (!target || target.kind === 'unknown') return null;
	const isTarget = (other: Word) => other.kind === target.kind && other.owner === target.owner;
	const all = workspaceModels(monaco, model);
	const common = all.find(isCommon);
	/** Common is put in front of every pass, its names reach all of them. Passes don't see each other. */
	const shared = common && (target.kind === 'global' || target.kind === 'field') && wordsNamed(modelUnit(monaco, common), name, members).some((other) => other.rank < 2 && isTarget(other));
	const models = shared ? [...new Set([model, common, ...all])] : [model];
	const references = models.flatMap((other) => {
		const unit = modelUnit(monaco, other);
		return wordsNamed(unit, name, members).filter(isTarget).map(({ offset, rank }) => {
			const { column, line } = unit.position(offset);
			return { model: other, range: new monaco.Range(line, column, line, column + name.length), rank };
		});
	}).sort((a, b) => a.rank - b.rank);
	const visible = common && !models.includes(common) ? [...models, common] : models;
	return references[0].rank < 2 ? { ...target, models, name, references, visible } : null;
}

/** Where `find` first gives an offset, like "line 4 of Common", the buffer left out when it is `current`. */
function locate(monaco: typeof Monaco, current: Model, models: Model[], find: (unit: GlslUnit, model: Model) => number | undefined): string | null {
	for (const model of models) {
		const unit = modelUnit(monaco, model);
		const offset = find(unit, model);
		if (offset !== undefined) return `line ${unit.position(offset).line}${model === current ? '' : ` of ${modelLabels.get(model) ?? model.uri.path.slice(1)}`}`;
	}
	return null;
}

/**
 * Offset of the first `name` written in tokens [start, end) of `unit`, directives included. Members, field declarations,
 * prototype parameters and `layout(…)` words only count with `everywhere`: a macro replaces them too.
 */
function findWritten(unit: GlslUnit, name: string, start: number, end: number, everywhere: boolean): number | undefined {
	const { ignored } = outlineOf(unit);
	for (let index = start; index < end; index++) {
		const token = unit.tokens[index];
		if (token.text === name && (everywhere || (unit.text(index - 1) !== '.' && !unit.fieldNames.has(index) && !ignored.has(index)))) return token.start;
		const code = directiveUnit(unit, token);
		const offset = code ? findWritten(code, name, 1, code.tokens.length, everywhere) : undefined;
		if (offset !== undefined) return token.start + 1 + offset;
	}
}

/** Offsets and texts of the names written after a `.`, directives included. */
function memberWords(unit: GlslUnit): { start: number; text: string }[] {
	return unit.tokens.flatMap((token, index) => {
		if (unit.text(index - 1) === '.') return [token];
		const code = directiveUnit(unit, token);
		return code ? memberWords(code).map(({ start, text }) => ({ start: token.start + 1 + start, text })) : [];
	});
}

/** Why a field can't be renamed: some place may read it without saying which struct it is from. */
function fieldRefusal(monaco: typeof Monaco, model: Model, symbol: Extract<GlslSymbol, { kind: 'field' }>): string | null {
	const { models, name, owner, visible } = symbol;
	const members = membersNamed(monaco, model, name);
	/** Common is left out of the references of a pass struct, its macros can still read it. */
	const unsure = locate(monaco, model, visible, (unit, other) => wordsNamed(unit, name, members)
		.find((word) => word.kind === 'unknown' || (!models.includes(other) && word.kind === 'field' && word.owner === owner))?.offset);
	if (unsure) return `Can't tell which struct .${name} belongs to ${unsure}, renaming could miss it.`;

	const units = visible.map((other) => modelUnit(monaco, other));
	const bodies = macroBodies(units);
	let reader: string | null = null;
	const used = locate(monaco, model, visible, (unit) => memberWords(unit).find(({ text }) => (reader = readerOf(bodies, text, name)))?.start);
	if (used) return `The macro ${reader} puts ${name} after a '.' ${used}, renaming would miss it.`;

	/** `GET(color)` with `#define GET(f) light.f` names the field where nothing tells it is one. */
	const taker = units.flatMap(macrosOf).find(({ members, params }) => members.some((member) => params.includes(member)));
	const written = taker && locate(monaco, model, visible, (unit) => findWritten(unit, name, 0, unit.tokens.length, false));
	return written ? `The macro ${taker.name} takes a member name, ${name} ${written} could be one.` : null;
}

/** Why a symbol can't be renamed whatever the new name, null when it can. */
function refusal(monaco: typeof Monaco, model: Model, symbol: GlslSymbol): string | null {
	const { name } = symbol;
	if (symbol.kind === 'macroParam') return 'Macro parameters can\'t be renamed.';
	if (symbol.kind === 'field') return fieldRefusal(monaco, model, symbol);
	const unit = modelUnit(monaco, model);
	if (symbol.kind === 'local') {
		const macro = localReader(unit, symbol.owner);
		return macro ? `The macro ${macro} reads ${name}, renaming would miss it.` : null;
	}
	if (name === 'main') return 'The shader starts at main, it has to keep its name.';
	if (UNIFORM_DOCS[name]) return `Shayders fills ${name} by its name.`;
	if (name === 'mainImage' && isShadertoyShader(symbol.references[0].model.getValue())) return 'The Shadertoy conversion looks for mainImage.';
	/** A macro reading a local of the same name would follow the global. */
	for (const other of symbol.models.map((candidate) => modelUnit(monaco, candidate))) {
		for (const local of other.declarations.filter((declaration) => declaration.fn && declaration.name === name)) {
			const macro = localReader(other, local);
			if (macro) return `The macro ${macro} reads a local ${name}, renaming would break it.`;
		}
	}
	/** Common's macros can read a name the passes declare, a rename stays in one pass. */
	const common = symbol.models.some(isCommon) ? undefined : unit.shared[0];
	return common && macrosOf(common).some(({ reads }) => reads.includes(name)) ? `A macro of Common reads ${name}, renaming would miss it.` : null;
}

/**
 * Offset of what keeps a local from taking `newName`, undefined when nothing does. It has to be free in its own scope only:
 * not declared twice there, not hiding a use of the renamed local or of an outer name.
 */
function localClash(unit: GlslUnit, { declaratorEnd, fn, kind, name, nameIndex, scopeEnd }: Declaration, newName: string): number | undefined {
	const isSameScope = (declaration: Declaration) => declaration.fn === fn && declaration.scopeEnd === scopeEnd;
	/** A struct of the function isn't a declaration, its name clashes all the same. */
	const twin = unit.declarations.find((declaration) => isSameScope(declaration) && declaration.name === newName)?.nameIndex
		?? unit.tokens.findIndex(({ text }, index) => index > fn!.bodyOpen && index < scopeEnd && text === newName && unit.text(index - 1) === 'struct');
	if (twin >= 0) return unit.tokens[twin].start;
	const { ignored } = outlineOf(unit);
	const start = kind === 'param' ? fn!.paramsOpen : declaratorEnd;
	for (let index = start; index < scopeEnd; index++) {
		const word = unit.text(index);
		if ((word !== name && word !== newName) || unit.text(index - 1) === '.' || unit.fieldNames.has(index) || ignored.has(index)) continue;
		/** Declared after the renamed local, inside its scope: it stays in front of it. */
		const found = unit.resolveDeclaration(newName, index);
		const isInner = !!found?.fn && found.nameIndex > nameIndex;
		if (word === newName) {
			if (!isInner) return unit.tokens[index].start;
		} else {
			const own = unit.resolveDeclaration(name, index);
			if (isInner && own && isSameScope(own)) return unit.tokens[index].start;
		}
	}
	return macroReading(unit, start, scopeEnd, newName)?.offset;
}

/** Why `newName` can't replace the name of a symbol, null when it can. */
function newNameRefusal(monaco: typeof Monaco, model: Model, symbol: GlslSymbol, newName: string): string | null {
	if (!/^[A-Za-z_]\w*$/.test(newName) || newName.startsWith('gl_') || newName.includes('__') || keywordDoc(newName, true) || TYPE_DOCS[newName] || PREDEFINED_MACRO_DOCS[newName] || RESERVED_WORDS.has(newName)) {
		return `'${newName}' can't be a name in GLSL.`;
	}
	const { models, name, visible } = symbol;
	const units = visible.map((other) => modelUnit(monaco, other));
	const defined = locate(monaco, model, visible, (unit) => unit.defines.get(newName)?.nameStart);
	let used: string | null;
	if (symbol.kind === 'global') {
		const isBuiltin = units.some(({ es3 }) => {
			const builtin = builtinDocs(es3)[newName];
			return builtin && !builtin.unavailable;
		});
		if (isBuiltin) return `'${newName}' is a GLSL built-in.`;
		const renamesMacro = units.some((unit) => unit.isMacro(name));
		used = locate(monaco, model, visible, (unit) => findWritten(unit, newName, 0, unit.tokens.length, renamesMacro));
	} else if (symbol.kind === 'field') {
		const reader = locate(monaco, model, visible, (unit) => macrosOf(unit).find(({ members, params }) => params.includes(newName) && members.includes(name))?.start);
		if (reader) return `'${newName}' is a parameter of the macro reading .${name} ${reader}.`;
		used = defined ?? locate(monaco, model, models, (unit) => {
			const at = [...unit.fieldNames].find(([index, struct]) => struct === symbol.owner && unit.text(index) === newName)?.[0];
			return at === undefined ? undefined : unit.tokens[at].start;
		});
	} else {
		const { owner } = symbol;
		used = defined ?? locate(monaco, model, models, (unit) => localClash(unit, owner as Declaration, newName));
	}
	return used && `'${newName}' is already used ${used}.`;
}

export function registerReferences(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerReferenceProvider('glsl', {
		provideReferences(model, position, { includeDeclaration }) {
			return resolveSymbol(monaco, model, position)?.references.filter(({ rank }) => includeDeclaration || rank === 2).map((reference) => ({ range: reference.range, uri: reference.model.uri }));
		},
	});
}

export function registerRename(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerRenameProvider('glsl', {
		provideRenameEdits(model, position, newName) {
			const reject = (rejectReason: string) => ({ edits: [], rejectReason });
			const symbol = resolveSymbol(monaco, model, position);
			if (!symbol) return reject(UNDECLARED);
			if (newName === symbol.name) return { edits: [] };
			const reason = refusal(monaco, model, symbol) ?? newNameRefusal(monaco, model, symbol, newName);
			return reason ? reject(reason) : renameEdits(symbol.references, newName);
		},
		resolveRenameLocation(model, position) {
			const word = model.getWordAtPosition(position);
			const range = new monaco.Range(position.lineNumber, word?.startColumn ?? position.column, position.lineNumber, word?.endColumn ?? position.column);
			const symbol = resolveSymbol(monaco, model, position);
			const rejectReason = symbol ? refusal(monaco, model, symbol) : UNDECLARED;
			return { range, rejectReason: rejectReason ?? undefined, text: word?.word ?? '' };
		},
	});
}
