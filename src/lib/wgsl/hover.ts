import type * as Monaco from 'monaco-editor/editor';
import { LANGUAGE_FEATURES } from '#features/shaders/webgpu/capabilities.js';
import { signatureList } from '#lib/glsl/providers.js';
import { BUILTIN_FUNCTIONS } from '#lib/wgsl/builtins.js';
import { builtinDoc, codeBlock, declarationCode, GOTO_POSITION_COMMAND_ID, locationLine, paragraphs, parameterList } from '#lib/wgsl/describe.js';
import { WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import { concreteLabel, constructorsOf, DOMAIN_DOCS, expandAlias, isAbstract, matrixSize, SWIZZLE_SETS, type, typeText, vectorSize } from '#lib/wgsl/types.js';
import { builtinOverloads, type WgslUnit } from '#lib/wgsl/unit.js';
import {
	ACCESS_MODE_DOCS, ADDRESS_SPACE_DOCS, ATTRIBUTE_DOCS, BUILTIN_VALUE_DOCS, DIAGNOSTIC_RULE_DOCS, ENUMERANTS, EXTENSION_DOCS, INTERPOLATION_DOCS, KEYWORD_DOCS, SEVERITY_DOCS,
	TEXEL_FORMATS, texelFormatDoc, TYPE_DOCS,
} from '#lib/wgsl/vocabulary.js';
import { declarationAt, identifierAt, type Located, modelUnit, tokenRange, WGSL_LANGUAGE_ID } from '#lib/wgsl/workspace.js';

/** Markdown sections, Monaco draws a separator between them. */
type Sections = string[];

function builtinHover(unit: WgslUnit, name: string, index: number): Sections {
	const { example, type: domain } = BUILTIN_FUNCTIONS[name];
	const overloads = builtinOverloads(name);
	const call = unit.syntax.calls.find(({ callee }) => callee.start === index);
	const resolved = call && unit.resolveBuiltin(call);
	const labels = overloads.map((overload, position) => (position === resolved?.index ? concreteLabel(overload, resolved) : overload.label));
	const signatures = signatureList(labels, resolved?.index ?? -1, (lines) => codeBlock(...lines));
	return [
		signatures.first,
		paragraphs(builtinDoc(name), domain && labels.some((label) => /\bT\b/.test(label)) && DOMAIN_DOCS[domain]),
		...(example ? [`**Example**\n${codeBlock(example)}`] : []),
		...signatures.all,
	];
}

function typeHover(unit: WgslUnit, name: string, index: number): Sections {
	const call = unit.syntax.calls.find(({ callee }) => callee.start === index);
	const node = unit.syntax.names.find(({ start }) => start === index);
	const built = (call && unit.typeOf(call)) ?? expandAlias(name) ?? type(name, ...(node?.templateArgs?.map((arg) => unit.namedType(arg)) ?? []));
	const isShaped = vectorSize(built) > 0 || matrixSize(built) !== null;
	const text = isAbstract(built) ? name : typeText(built);
	const constructors = isShaped ? constructorsOf(isAbstract(built) ? type(built.name) : built) : [];
	const sizes = call?.args.map((arg) => {
		const value = unit.typeOf(arg);
		return value && (vectorSize(value) || 1);
	});
	const used = constructors.findIndex((parameters) => parameters.length === sizes?.length && parameters.every((parameter, position) => sizes[position] === null || sizes[position] === (vectorSize(parameter.type) || 1)));
	const labels = constructors.map((parameters) => `${text}(${parameterList(parameters)})`);
	const signatures = used < 0 ? null : signatureList(labels, used, (lines) => codeBlock(...lines));
	return [
		signatures?.first ?? codeBlock(text),
		paragraphs(TYPE_DOCS[name], vectorSize(built) > 0 && `Components ${SWIZZLE_SETS.map((set) => `\`${set.slice(0, vectorSize(built))}\``).join(' or ')}, mixed freely within one set: \`v.yx\`, \`v.rrr\`.`),
		...(signatures?.all ?? (labels.length > 0 ? [`**Constructors**\n${codeBlock(...labels)}`] : [])),
	];
}

function memberHover(unit: WgslUnit, index: number): Sections | null {
	const member = unit.syntax.members.find(({ nameIndex }) => nameIndex === index);
	const owner = member && unit.pointedType(member.object);
	const result = member && unit.typeOf(member);
	if (!member || !owner || !result) return null;
	const object = unit.slice(member.object);
	const isSwizzle = vectorSize(owner) > 0;
	return [
		codeBlock(`${object.length <= 40 ? object : typeText(owner)}.${member.name}: ${typeText(result)}`),
		isSwizzle
			? paragraphs(`${member.name.length > 1 ? 'Swizzle' : 'Component'} of a \`${typeText(owner)}\`.`, new Set(member.name).size < member.name.length && 'It repeats a component, so it can be read but not assigned.')
			: `Member of the result of ${owner.name.includes('atomic') ? '`atomicCompareExchangeWeak`' : `\`${owner.name.slice(2, owner.name.indexOf('_result'))}\``}.`,
	];
}

function declarationHover(found: Located, model: Monaco.editor.ITextModel): Sections {
	const { declaration, unit } = found;
	const { kind } = declaration;
	const type = unit.declarationType(declaration);
	const isUntypedNumber = kind === 'const' && type !== null && isAbstract(type);
	const constructor = kind === 'struct' && `Its name is also its constructor: \`${declaration.name}(${declaration.members.map(({ name }) => name).join(', ')})\`.`;
	return [codeBlock(declarationCode(found)), paragraphs(found.unit.comment(found.declaration), isUntypedNumber && 'Its type adapts to where it is used.', constructor, locationLine(found, model))];
}

const FEATURE_DOCS = Object.fromEntries(LANGUAGE_FEATURES.map(({ description, name }) => [name, description]));

/** Words that mean something in one place only, like `position` in `@builtin(position)`. */
function contextualHover(unit: WgslUnit, name: string, index: number): Sections | null {
	const before = unit.text(index - 1);
	if (before === '@') return ATTRIBUTE_DOCS[name] ? [codeBlock(`@${name}`), ATTRIBUTE_DOCS[name]] : null;
	const attribute = unit.syntax.attributes.find(({ end, start }) => start < index && index < end)?.name;
	const directive = unit.syntax.directives.find(({ end, start }) => start < index && index < end)?.keyword;
	const word = (docs: Readonly<Record<string, string>>) => (Object.hasOwn(docs, name) ? [codeBlock(name), docs[name]] : null);
	if (attribute === 'builtin' && BUILTIN_VALUE_DOCS[name]) {
		const { description, enable, type: valueType } = BUILTIN_VALUE_DOCS[name];
		return [codeBlock(`@builtin(${name}): ${valueType}`), paragraphs(description, enable && `Needs \`enable ${enable};\` at the top of the shader.`)];
	}
	if (attribute === 'interpolate') return word(INTERPOLATION_DOCS);
	if (attribute === 'diagnostic' || directive === 'diagnostic') return word({ ...SEVERITY_DOCS, ...DIAGNOSTIC_RULE_DOCS });
	if (directive === 'enable') return word(EXTENSION_DOCS);
	return directive === 'requires' ? word(FEATURE_DOCS) : null;
}

export function registerHover(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerHoverProvider(WGSL_LANGUAGE_ID, {
		provideHover(model, position) {
			const unit = modelUnit(monaco, model);
			const index = identifierAt(model, unit, position);
			if (index < 0) return null;
			const name = unit.text(index);
			const found = declarationAt(monaco, model, unit, index);
			const input = WGSL_INPUTS[name];
			const sections = contextualHover(unit, name, index)
				?? (found ? declarationHover(found, model) : null)
				?? (unit.text(index - 1) === '.' ? memberHover(unit, index) : null)
				?? (input ? [codeBlock(`${name}: ${input.type}`), paragraphs(input.description, '*Set by Shayders, no declaration needed.*')] : null)
				?? (BUILTIN_FUNCTIONS[name] ? builtinHover(unit, name, index) : null)
				?? (TYPE_DOCS[name] ? typeHover(unit, name, index) : null)
				?? (KEYWORD_DOCS[name] ? [codeBlock(name), KEYWORD_DOCS[name]] : null)
				?? (ENUMERANTS.includes(name) ? [codeBlock(name), ADDRESS_SPACE_DOCS[name] ?? ACCESS_MODE_DOCS[name] ?? texelFormatDoc(TEXEL_FORMATS.find((format) => format === name)!)] : null);
			return sections && {
				/** Hovers show comments written by the shader's author, only the go-to-position links may run a command. */
				contents: sections.map((value) => ({ isTrusted: { enabledCommands: [GOTO_POSITION_COMMAND_ID] }, value })),
				range: tokenRange(monaco, unit, { end: index + 1, start: index }),
			};
		},
	});
}
