import type * as Monaco from 'monaco-editor/editor';
import type { ColorPreviewListener } from '#lib/glsl/color-provider.js';
import { BUILTIN_FUNCTIONS } from '#lib/wgsl/builtins.js';
import { builtinDoc, parameterList, parametersOf } from '#lib/wgsl/describe.js';
import { RESERVED_WORDS } from '#lib/wgsl/glsl-habits.js';
import type { CallExpr, Range } from '#lib/wgsl/syntax.js';
import { constructorsOf, type Parameter, type ResolvedCall, resolveOverload, SWIZZLE_SETS, typeText, vectorSize, type WgslType } from '#lib/wgsl/types.js';
import { builtinOverloads, type WgslUnit } from '#lib/wgsl/unit.js';
import { KEYWORD_DOCS } from '#lib/wgsl/vocabulary.js';
import { declarationAt, enclosingBracket, findReferences, identifierAt, modelUnit, type Reference, tokenRange, WGSL_LANGUAGE_ID } from '#lib/wgsl/workspace.js';

/** `sin(x: …)` or `min(a: …)` would only add noise. */
const VAGUE_NAMES = new Set(['a', 'b', 'c', 'e', 'p', 's', 't', 'v', 'x', 'y', 'z']);

function registerDefinition(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerDefinitionProvider(WGSL_LANGUAGE_ID, {
		provideDefinition(model, position) {
			const unit = modelUnit(monaco, model);
			const found = declarationAt(monaco, model, unit, identifierAt(model, unit, position));
			return found && { range: tokenRange(monaco, found.unit, { end: found.declaration.nameIndex + 1, start: found.declaration.nameIndex }), uri: found.model.uri };
		},
	});
}

function registerReferences(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerReferenceProvider(WGSL_LANGUAGE_ID, {
		provideReferences(model, position, { includeDeclaration }) {
			const unit = modelUnit(monaco, model);
			const found = declarationAt(monaco, model, unit, identifierAt(model, unit, position));
			return found && findReferences(monaco, found).slice(includeDeclaration ? 0 : 1).map((reference) => ({ range: reference.range, uri: reference.model.uri }));
		},
	});
}

function replaceReferences(model: Monaco.editor.ITextModel, references: Reference[], name: string): string {
	return references
		.map(({ range }) => ({ end: model.getOffsetAt(range.getEndPosition()), start: model.getOffsetAt(range.getStartPosition()) }))
		.sort((a, b) => b.start - a.start)
		.reduce((code, { end, start }) => code.slice(0, start) + name + code.slice(end), model.getValue());
}

function registerRename(monaco: typeof Monaco, onBufferEdit?: ColorPreviewListener): Monaco.IDisposable {
	return monaco.languages.registerRenameProvider(WGSL_LANGUAGE_ID, {
		provideRenameEdits(model, position, newName) {
			const unit = modelUnit(monaco, model);
			const found = declarationAt(monaco, model, unit, identifierAt(model, unit, position));
			const reject = (rejectReason: string) => ({ edits: [], rejectReason });
			if (!found) return reject('Only names declared in the shader can be renamed.');
			if (!/^(?!__)(?!_$)[\p{XID_Start}_]\p{XID_Continue}*$/u.test(newName) || KEYWORD_DOCS[newName] || RESERVED_WORDS.has(newName)) return reject(`'${newName}' can't be a name in WGSL.`);

			const byModel = Map.groupBy(findReferences(monaco, found), (reference) => reference.model);
			const others = [...byModel].filter(([other]) => other !== model);
			if (others.length > 0 && !onBufferEdit) return reject('This name is used in several buffers.');
			for (const [other, references] of others) onBufferEdit!(other, replaceReferences(other, references, newName));
			return {
				edits: (byModel.get(model) ?? []).map(({ range }) => ({ resource: model.uri, textEdit: { range, text: newName }, versionId: model.getVersionId() })),
			};
		},
		resolveRenameLocation(model, position) {
			const unit = modelUnit(monaco, model);
			const index = identifierAt(model, unit, position);
			const word = model.getWordAtPosition(position);
			const range = new monaco.Range(position.lineNumber, word?.startColumn ?? position.column, position.lineNumber, word?.endColumn ?? position.column);
			if (declarationAt(monaco, model, unit, index)) return { range, text: word!.word };
			return { range, rejectReason: 'Only names declared in the shader can be renamed.', text: word?.word ?? '' };
		},
	});
}

interface Signature {
	documentation: string | null;
	label: string;
	parameters: string[];
}

/** Every way to call what comes before the `(` at `open`, and the one the arguments fit. */
export function signaturesAt(unit: WgslUnit, call: CallExpr, argument: number): { active: number; signatures: Signature[] } | null {
	const { args, callee } = call;
	const { name } = callee;
	const found = unit.resolve(callee);
	if (found?.declaration.kind === 'function') {
		const { declaration } = found;
		const parameters = parametersOf(declaration, found.unit);
		return { active: 0, signatures: [{ documentation: found.unit.comment(declaration), label: `fn ${name}(${parameters.join(', ')})${declaration.returns ? ` -> ${found.unit.slice(declaration.returns)}` : ''}`, parameters }] };
	}
	if (found?.declaration.kind === 'struct') {
		const members = found.declaration.members.map((member) => `${member.name}: ${typeText(found.unit.declarationType(member)!)}`);
		return { active: 0, signatures: [{ documentation: found.unit.comment(found.declaration), label: `${name}(${members.join(', ')})`, parameters: members }] };
	}
	if (!found && BUILTIN_FUNCTIONS[name]) {
		const overloads = builtinOverloads(name);
		const active = resolveCall(unit, call, argument)?.index ?? overloads.findIndex(({ parameters }) => parameters.length > argument);
		return {
			active: Math.max(0, active),
			signatures: overloads.map(({ label, parameters }) => ({ documentation: builtinDoc(name), label, parameters: parameters.map((parameter) => parameterList([parameter])) })),
		};
	}
	const built = unit.typeOf(call) ?? unit.namedType(callee);
	const constructors = constructorsOf(built);
	if (constructors.length === 0) return null;
	const sizes = args.map((arg) => {
		const value = unit.typeOf(arg);
		return value && (vectorSize(value) || 1);
	});
	const fits = (parameters: Parameter[]) => parameters.length > argument && sizes.every((size, index) => index === argument || size === null || size === (vectorSize(parameters[index]?.type ?? built) || 1));
	return {
		/** The last fitting one has the fewest vectors to split, `(x, y, z)` comes first. */
		active: Math.max(0, constructors.findIndex((parameters) => (argument > 0 || args.length > 1 || constructors.length === 1 ? parameters.length > 1 : true) && fits(parameters))),
		signatures: constructors.map((parameters) => ({ documentation: null, label: `${unit.slice(callee)}(${parameterList(parameters)})`, parameters: parameters.map((parameter) => parameterList([parameter])) })),
	};
}

/** Overload of a built-in function for a call being written, `value` takes the place of the argument under the cursor. */
export function resolveCall(unit: WgslUnit, { args, callee }: CallExpr, argument: number, value: WgslType | null = null): ResolvedCall | null {
	const template = callee.templateArgs?.[0];
	const types = Array.from({ length: Math.max(args.length, argument + 1) }, (_, index) => (index === argument ? value : args[index] ? unit.typeOf(args[index]) : null));
	return resolveOverload(builtinOverloads(callee.name), types, BUILTIN_FUNCTIONS[callee.name].type, template && unit.namedType(template));
}

function registerSignatureHelp(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerSignatureHelpProvider(WGSL_LANGUAGE_ID, {
		provideSignatureHelp(model, position) {
			const unit = modelUnit(monaco, model);
			const offset = model.getOffsetAt(position);
			if (unit.isInComment(offset)) return null;
			const next = unit.tokenFrom(offset);
			const last = unit.syntax.tokens[next]?.end === offset ? next : next - 1;
			const bracket = enclosingBracket(unit, last, '(');
			const call = bracket && unit.syntax.calls.find(({ open }) => open === bracket.open);
			const help = call && signaturesAt(unit, call, bracket.argument);
			return help && {
				dispose() {},
				value: {
					activeParameter: bracket.argument,
					activeSignature: help.active,
					signatures: help.signatures.map(({ documentation, label, parameters }) => ({ documentation: { value: documentation ?? '' }, label, parameters: parameters.map((parameter) => ({ label: parameter })) })),
				},
			};
		},
		signatureHelpRetriggerCharacters: [')'],
		signatureHelpTriggerCharacters: ['(', ','],
	});
}

function parameterNames(unit: WgslUnit, call: CallExpr): string[] {
	const { args, callee } = call;
	const found = unit.resolve(callee);
	if (found) {
		const { declaration } = found;
		return declaration.kind === 'function' ? declaration.params.map(({ name }) => name) : declaration.kind === 'struct' ? declaration.members.map(({ name }) => name) : [];
	}
	if (BUILTIN_FUNCTIONS[callee.name]) {
		/** No overload fits the arguments: any names would be a guess. */
		const resolved = unit.resolveBuiltin(call);
		return resolved ? builtinOverloads(callee.name)[resolved.index].parameters.map(({ name }) => (VAGUE_NAMES.has(name) ? '' : name)) : [];
	}
	const built = unit.typeOf(call);
	if (!built || !vectorSize(built)) return [];
	/** `vec4f(uv, 0, 1)` gets `xy:`, `z:` and `w:`. An argument of unknown size counts as NaN, which slices to no name from there on. */
	let filled = 0;
	return args.map((arg) => {
		const value = unit.typeOf(arg);
		const start = filled;
		filled += value ? vectorSize(value) || 1 : NaN;
		return SWIZZLE_SETS[0].slice(start, filled);
	});
}

function registerInlayHints(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerInlayHintsProvider(WGSL_LANGUAGE_ID, {
		provideInlayHints(model, range) {
			const unit = modelUnit(monaco, model);
			const { tokens } = unit.syntax;
			const from = model.getOffsetAt(range.getStartPosition());
			const to = model.getOffsetAt(range.getEndPosition());
			const isVisible = ({ end, start }: Range) => tokens[end - 1].end >= from && tokens[start].start <= to;
			const hints = unit.syntax.calls.filter((call) => call.args.length > 1 && isVisible(call)).flatMap((call) => {
				const names = parameterNames(unit, call);
				return call.args.flatMap((arg, index): Monaco.languages.InlayHint[] => {
					const name = names[index];
					const text = arg.kind === 'error' ? '' : unit.slice(arg);
					if (!name || !text || text === name || text.endsWith(`.${name}`)) return [];
					const { column, line } = unit.position(tokens[arg.start].start);
					return [{ kind: monaco.languages.InlayHintKind.Parameter, label: `${name}:`, paddingRight: true, position: { column, lineNumber: line } }];
				});
			});
			return { dispose() {}, hints };
		},
	});
}

export function registerNavigation(monaco: typeof Monaco, onBufferEdit?: ColorPreviewListener): Monaco.IDisposable[] {
	return [registerDefinition(monaco), registerInlayHints(monaco), registerReferences(monaco), registerRename(monaco, onBufferEdit), registerSignatureHelp(monaco)];
}
