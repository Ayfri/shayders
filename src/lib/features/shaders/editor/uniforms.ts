import { UNIFORM_DOCS } from '#lib/glsl/builtins.js';
import { type Declaration, GlslUnit } from '#lib/glsl/unit.js';
import { WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import type { ShaderLanguage } from '#features/shaders/model/graphics-api.js';
import { BUFFER_UNIFORM_NAMES, CHANNEL_UNIFORM_NAMES } from '#features/shaders/model/shader-domain.js';
import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';

export interface UniformDescriptor {
	description?: string;
	name: string;
	type: string;
}

export const UNIFORM_CATALOG_BASE = [
	{ name: 'uAspect', type: 'float' },
	...CHANNEL_UNIFORM_NAMES.map((name) => ({ name, type: 'sampler2D' as const })),
	{ name: 'uDate', type: 'vec4' },
	{ name: 'uDeltaTime', type: 'float' },
	{ name: 'uFrameCount', type: 'int' },
	{ name: 'uFrameRate', type: 'float' },
	{ name: 'uMouse', type: 'vec3' },
	{ name: 'uMouseDrag', type: 'vec4' },
	{ name: 'uMouseMove', type: 'vec4' },
	{ name: 'uMouseWheel', type: 'float' },
	{ name: 'uResolution', type: 'vec2' },
	{ name: 'uTime', type: 'float' },
] as const satisfies readonly UniformDescriptor[];

const COMMENT_RE = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;

function uniformsOf(unit: GlslUnit): Declaration[] {
	return unit.declarations.filter(({ kind }) => kind === 'uniform');
}

/** @param common Code of Common, compiled above every pass: a uniform it declares can't be declared again. */
export function addUniformLine(code: string, name: string, type: string, common = ''): string {
	const unit = new GlslUnit(code);
	const uniforms = uniformsOf(unit);
	if ([...uniforms, ...parseUniforms(common)].some((uniform) => uniform.name === name)) return code;

	/** Below the last uniform, else below the last precision statement, else below `#version`. */
	const precision = unit.tokens.findLastIndex(({ text }) => text === 'precision');
	const anchor = uniforms.at(-1)?.statementEnd ?? (precision >= 0 ? unit.statementEnd(precision) : unit.codeStart > 0 ? 0 : -1);
	let insertAt = anchor < 0 ? 0 : unit.position(unit.tokens[anchor].end).line;
	/** A block comment opened on that line would swallow the new one. */
	for (const { 0: comment, index } of code.matchAll(COMMENT_RE)) {
		const last = unit.position(index + comment.length).line;
		if (unit.position(index).line <= insertAt && insertAt < last) insertAt = last;
	}

	const lines = code.split('\n');
	lines.splice(insertAt, 0, `uniform ${type} ${name};`);
	return lines.join('\n');
}

/** Lists every known uniform sorted by name, live values are looked up separately so this only reruns on code edits. */
export function buildUniformCatalog(buffers: ShaderBuffer[], code: string, language: ShaderLanguage): UniformDescriptor[] {
	const userBuffers = buffers.filter((buffer) => buffer.id !== 'common' && buffer.id !== 'image');
	if (language === 'wgsl') {
		const missing = new Set<string>(BUFFER_UNIFORM_NAMES.slice(userBuffers.length));
		return Object.entries(WGSL_INPUTS).filter(([name]) => !missing.has(name)).map(([name, input]) => ({ ...input, name })).sort((a, b) => a.name.localeCompare(b.name));
	}

	const catalog: UniformDescriptor[] = [...UNIFORM_CATALOG_BASE];
	const knownNames = new Set<string>(catalog.map(({ name }) => name));

	userBuffers.forEach((buffer, index) => {
		const name = BUFFER_UNIFORM_NAMES[index];
		if (!name) return;

		catalog.push({
			description: `Image drawn by "${buffer.label}", read it at \`gl_FragCoord.xy / uResolution\`.`,
			name,
			type: 'sampler2D',
		});
		knownNames.add(name);
	});

	for (const uniform of parseUniforms(code)) {
		if (knownNames.has(uniform.name)) continue;
		catalog.push(uniform);
		knownNames.add(uniform.name);
	}

	return catalog
		.map(({ description, name, type }) => ({ description: description ?? UNIFORM_DOCS[name]?.description, name, type }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

export function parseUniforms(code: string): UniformDescriptor[] {
	return uniformsOf(new GlslUnit(code));
}

/**
 * Buffers are bound by position, so the ones after the removed buffer take the previous name everywhere outside comments.
 * Leftover reads of the removed one become `uBufferRemoved`, a compile error instead of a silent read of its neighbor.
 */
export function removeBufferUniform(code: string, removedIndex: number): string {
	return removeUniformLine(code, BUFFER_UNIFORM_NAMES[removedIndex]).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|\buBuffer[A-H]\b/g, (match) => {
		const index = BUFFER_UNIFORM_NAMES.findIndex((name) => name === match);
		if (index < removedIndex) return match;
		return index === removedIndex ? 'uBufferRemoved' : BUFFER_UNIFORM_NAMES[index - 1];
	});
}

/** Takes `name` out of every declaration of it, a list keeps its other names. Comments stay. */
export function removeUniformLine(code: string, name: string): string {
	const unit = new GlslUnit(code);
	/** From the end, the offsets of the declarations above stay valid. */
	return uniformsOf(unit).filter((uniform) => uniform.name === name).reduceRight((text, uniform) => {
		const { declaratorEnd, declaratorStart, siblings, statementEnd, statementStart } = uniform;
		if (siblings.length > 1) {
			const next = siblings[siblings.indexOf(uniform) + 1];
			/** Up to the next name, or from the comma before the last one. */
			const from = unit.tokens[next ? declaratorStart : declaratorStart - 1].start;
			const to = next ? unit.tokens[next.declaratorStart].start : unit.tokens[declaratorEnd - 1].end;
			const comments = text.slice(from, to).match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*\n/g)?.join('') ?? '';
			return text.slice(0, from) + comments + text.slice(to);
		}
		const head = text.slice(0, unit.tokens[statementStart].start).replace(/[ \t]+$/, '');
		const tail = text.slice(unit.tokens[statementEnd].end).replace(/^[ \t]+/, '');
		/** The line break goes with the statement only when it was alone on its line. */
		return head + (/(?:^|\n)$/.test(head) ? tail.replace(/^\r?\n/, '') : tail);
	}, code);
}

