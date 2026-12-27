import type * as Monaco from 'monaco-editor/editor';
import { modelLabels } from '#lib/glsl/providers.js';
import { BUILTIN_FUNCTIONS } from '#lib/wgsl/builtins.js';
import type { Declaration, FunctionDeclaration, VariableDeclaration } from '#lib/wgsl/syntax.js';
import { type Parameter, typeText } from '#lib/wgsl/types.js';
import { type Found, WgslUnit } from '#lib/wgsl/unit.js';
import { type Located, WGSL_LANGUAGE_ID } from '#lib/wgsl/workspace.js';

export const GOTO_POSITION_COMMAND_ID = '__glslGotoPosition';

export function codeBlock(...lines: string[]): string {
	return `\`\`\`${WGSL_LANGUAGE_ID}\n${lines.join('\n')}\n\`\`\``;
}

export function paragraphs(...parts: (string | null | undefined | false)[]): string {
	return parts.filter(Boolean).join('\n\n');
}

export function builtinDoc(name: string): string {
	const { description, enable, feature } = BUILTIN_FUNCTIONS[name];
	return paragraphs(description, enable && `Needs \`enable ${enable};\` at the top of the shader, on a GPU that has it.`, feature && `Part of \`${feature}\`, which older browsers don't have.`);
}

export function parameterList(parameters: Parameter[]): string {
	return parameters.map(({ name, type }) => `${name}: ${typeText(type)}`).join(', ');
}

function typeOf({ declaration, unit }: Found): string {
	const type = unit.declarationType(declaration);
	return type ? `: ${typeText(type)}` : '';
}

export function parametersOf(fn: FunctionDeclaration, unit: WgslUnit): string[] {
	return fn.params.map((param) => `${param.name}${typeOf({ declaration: param, unit })}`);
}

function variableText(variable: VariableDeclaration, unit: WgslUnit): string {
	const { init, kind, name, owner, space } = variable;
	const type = typeOf({ declaration: variable, unit });
	if (kind === 'alias') return `alias ${name} = ${variable.type ? unit.slice(variable.type) : ''}`;
	if (kind === 'member') return `${owner!.name}.${name}${type}`;
	if (kind === 'param') return `${name}${type}`;
	const spaces = space ? `<${space.map((item) => unit.slice(item)).join(', ')}>` : '';
	const value = init ? unit.slice(init) : '';
	return `${kind}${spaces} ${name}${type.includes('Abstract') ? '' : type}${value && value.length <= 80 && !value.includes('\n') ? ` = ${value}` : ''}`;
}

/** Declaration on one line, with the type worked out from its value when the code leaves it out. */
export function declarationText({ declaration, unit }: Found): string {
	if (declaration.kind === 'struct') return `struct ${declaration.name}`;
	if (declaration.kind !== 'function') return variableText(declaration, unit);
	return `fn ${declaration.name}(${parametersOf(declaration, unit).join(', ')})${declaration.returns ? ` -> ${unit.slice(declaration.returns)}` : ''}`;
}

/** The code shown in hovers, structs come with their members. */
export function declarationCode({ declaration, unit }: Found): string {
	if (declaration.kind !== 'struct') return declarationText({ declaration, unit });
	const members = declaration.members.map((member) => {
		const comment = unit.comment(member)?.replace(/ {2}\n/g, ' ');
		return `  ${member.name}${typeOf({ declaration: member, unit })},${comment ? ` // ${comment}` : ''}`;
	});
	return [`struct ${declaration.name} {`, ...members, '}'].join('\n');
}

function kindLabel(declaration: Declaration): string {
	const { kind, scope } = declaration;
	const owner = scope.fn ? ` in ${scope.fn.name}()` : '';
	switch (kind) {
		case 'alias': return 'Alias';
		case 'const': return `Constant${owner}`;
		case 'function': {
			const stage = declaration.attributes.find(({ name }) => /^(?:compute|fragment|vertex)$/.test(name));
			return stage ? `Entry point, @${stage.name}` : 'Function';
		}
		case 'let': return `Value${owner}`;
		case 'member': return `Member of ${declaration.owner!.name}`;
		case 'override': return 'Constant the app can set';
		case 'param': return `Parameter of ${scope.fn!.name}()`;
		case 'struct': return 'Struct';
		case 'var': return scope.fn ? `Variable${owner}` : 'Global variable';
	}
}

/** "*Kind* · Buffer · [line 12]" with a link that jumps to the declaration, across buffers too. */
export function locationLine({ declaration, model, unit }: Located, from: Monaco.editor.ITextModel): string {
	const { column, line } = unit.position(unit.syntax.tokens[declaration.nameIndex].start);
	const isElsewhere = model !== from;
	const target = encodeURIComponent(JSON.stringify([{ column, lineNumber: line, uri: isElsewhere ? model.uri.toString() : undefined }]));
	const buffer = isElsewhere ? ` · ${modelLabels.get(model) ?? model.uri.path.slice(1)}` : '';
	return `*${kindLabel(declaration)}*${buffer} · [line ${line}](command:${GOTO_POSITION_COMMAND_ID}?${target})`;
}
