import { needsWebGL2 } from '../canvas/shader-source.js';
import type { ShaderBuffer } from './shader-content.js';

/** Language of every buffer of a shader, stored with it. */
export type ShaderLanguage = 'glsl' | 'wgsl';

/** What runs the shader, picked from its language and, in GLSL, from its `#version` line. */
export type GraphicsApi = 'webgl' | 'webgl2' | 'webgpu';

export const GRAPHICS_APIS: Readonly<Record<GraphicsApi, { label: string; shortLabel: string; title: string }>> = {
	webgl: { label: 'WebGL 1', shortLabel: 'GL 1', title: 'GLSL ES 1.00, runs everywhere' },
	webgl2: { label: 'WebGL 2', shortLabel: 'GL 2', title: 'GLSL ES 3.00: integers, bit operations, texelFetch, any loop' },
	webgpu: { label: 'WebGPU', shortLabel: 'GPU', title: 'WGSL and compute shaders, experimental: not every browser has it' },
};

export function graphicsApiOf(language: ShaderLanguage, buffers: ShaderBuffer[]): GraphicsApi {
	if (language === 'wgsl') return 'webgpu';
	return needsWebGL2(buffers) ? 'webgl2' : 'webgl';
}
