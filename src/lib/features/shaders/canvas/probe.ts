import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';
import { instrument } from '#lib/glsl/probe.js';

/** The line of a tab whose value the canvas shows instead of the picture. */
export interface Probe {
	bufferId: string;
	line: number;
	name: string;
}

/**
 * The buffers the canvas draws while probing: an instrumented copy of the probed tab as Image, in front of the real passes.
 * Common is probed through Image. The runtime draws the first entry of an id but picks WebGL 2 and the buffer format from all of them,
 * so the real Image stays in the list: probing never replaces the canvas nor clears the buffers.
 */
export function withProbe(buffers: ShaderBuffer[], probe: Probe | null): ShaderBuffer[] {
	if (!probe) return buffers;
	const common = buffers.find(({ id }) => id === 'common')?.code;
	/** Common written into each pass gives `buildPassSource` the same text as before, so the other passes don't recompile. */
	const passes = buffers
		.filter(({ id }) => id !== 'common')
		.map((buffer) => (common ? { ...buffer, code: `${common}\n${buffer.code}` } : buffer));
	const host = passes.find(({ id }) => id === (probe.bufferId === 'common' ? 'image' : probe.bufferId));
	if (!host) return buffers;
	const code = instrument(host.code, probe.bufferId === 'common' || !common ? probe.line : common.split('\n').length + probe.line);
	return code === null ? buffers : [{ ...host, code, id: 'image' }, ...passes];
}
