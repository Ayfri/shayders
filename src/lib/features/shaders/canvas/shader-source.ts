import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';
import { declaresEs3, ES3_VERSION, ES3_VERSION_RE } from '#lib/glsl/version.js';

/**
 * WebGL 2 is only used when a buffer opens with `#version 300 es`. It isn't faster, and it drops the WebGL 1 `#extension`s that
 * shaders written in GLSL ES 1.00 may rely on.
 */
export function needsWebGL2(buffers: ShaderBuffer[]): boolean {
	return buffers.some(({ code }) => declaresEs3(code));
}

export function isEs3Source(source: string): boolean {
	return source.startsWith(ES3_VERSION);
}

const LOW_PRECISION_RE = /\bprecision(\s+)(?:mediump|lowp)(?=\s+float\b)/g;

/**
 * Computers run `mediump` with 32 bits, so authors never see what its 16 bits do on phones: rings on raymarched shapes, choppy time.
 * `highp` draws the same picture everywhere. Padding keeps the columns of compile errors.
 */
function raisePrecision(source: string): string {
	return source.replace(LOW_PRECISION_RE, (match, space: string) => `precision${space}highp`.padEnd(match.length));
}

/**
 * Source compiled for a pass: Common, then the buffer. `#version` must be the very first line, so it moves there from whichever of the
 * two declares it, and `#line` keeps the error lines of the original code.
 */
export function buildPassSource(buffers: ShaderBuffer[], buffer: ShaderBuffer): string {
	const common = buffers.find((candidate) => candidate.id === 'common')?.code;
	const source = raisePrecision(common ? `${common}\n${buffer.code}` : buffer.code);
	return declaresEs3(source) ? `${ES3_VERSION}\n#line 1\n${source.replace(ES3_VERSION_RE, '')}` : source;
}
