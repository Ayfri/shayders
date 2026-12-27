import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';
import { OUTPUT_NAME, UNIFORM_INPUTS, WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import { maskComments } from '#lib/wgsl/symbols.js';

/** Buffer textures are stored with 16-bit floats, every WebGPU device can filter, render to and write them from compute. */
export const BUFFER_FORMAT = 'rgba16float';

/** Every resource name in binding order, `uOutput` sits alone in the second group because only compute passes have it. */
export const BINDING_NAMES = Object.keys(WGSL_INPUTS).filter((name) => name !== OUTPUT_NAME);

/** On a single line, so mapping an error back to the user's code only subtracts whole lines. */
const PRELUDE = [
	...BINDING_NAMES.map((name, index) => `@group(0) @binding(${index}) var${name in UNIFORM_INPUTS ? '<uniform>' : ''} ${name}: ${WGSL_INPUTS[name].type};`),
	`@group(1) @binding(0) var ${OUTPUT_NAME}: ${WGSL_INPUTS[OUTPUT_NAME].type};`,
].join(' ');

const ANIMATED_INPUT_RE = /\bu(?:Date|DeltaTime|FrameCount|FrameRate|Time)\b/;
const DIRECTIVE_RE = /(?<!@\s*)\b(?:diagnostic|enable|requires)\b[^;{}]*;/g;
const WORKGROUP_SIZE_RE = /@\s*workgroup_size\s*\(\s*(\d+)[iu]?\s*(?:,\s*(\d+)[iu]?\s*)?(?:,\s*\d+[iu]?\s*)?,?\s*\)/;

export interface WgslPass {
	/** The code reads an input that changes on its own, like `uTime`. */
	animated: boolean;
	/** First line of the buffer in `source`, where errors without a position are shown. */
	bufferLine: number;
	code: string;
	/** Mistake found before compiling, with a clearer message than the browser's. */
	problem: string;
	source: string;
	/** Line of `source` behind a line of `code`. */
	toSourceLine: (line: number) => number;
	/** Pixels each compute workgroup covers, null for a fragment pass. */
	workgroup: { height: number; width: number } | null;
}

/** Code a pass is made from: Common, then the buffer, the lines `applyErrors` counts. */
export function passSource(buffers: ShaderBuffer[], buffer: ShaderBuffer): string {
	const common = buffers.find(({ id }) => id === 'common')?.code;
	return common ? `${common}\n${buffer.code}` : buffer.code;
}

/** WGSL wants `enable`, `requires` and `diagnostic` before any declaration, so they move above the prelude and leave blanks behind. */
export function buildWgslPass(buffers: ShaderBuffer[], buffer: ShaderBuffer): WgslPass {
	const source = passSource(buffers, buffer);
	const masked = maskComments(source);
	const lineAt = (index: number): number => source.slice(0, index).split('\n').length;
	const directives = Array.from(masked.matchAll(DIRECTIVE_RE), ({ 0: text, index }) => ({ index, line: lineAt(index), text }));
	const headerLines = directives.length + 1;
	const body = directives.reduce((code, { index, text }) => code.slice(0, index) + text.replace(/[^\n]/g, ' ') + code.slice(index + text.length), source);

	const isCompute = /@\s*compute\b/.test(maskComments(buffer.code));
	const size = isCompute ? WORKGROUP_SIZE_RE.exec(masked) : null;
	let problem = '';
	if (isCompute && buffer.id === 'image') problem = 'the image is drawn by a @fragment function, move the @compute one to its own buffer';
	else if (isCompute && !size) problem = 'the @compute function needs a @workgroup_size with plain numbers, like @workgroup_size(8, 8)';
	else if (!isCompute && !/@\s*fragment\b/.test(masked)) problem = 'missing entry point, add a function starting with @fragment';

	return {
		animated: ANIMATED_INPUT_RE.test(masked),
		bufferLine: lineAt(source.length - buffer.code.length),
		code: [...directives.map(({ text }) => text.replace(/\s+/g, ' ')), PRELUDE, body].join('\n'),
		problem,
		source,
		toSourceLine: (line) => (line > headerLines ? line - headerLines : directives[line - 1]?.line ?? 1),
		workgroup: size && { height: Number(size[2] ?? 1), width: Number(size[1]) },
	};
}
