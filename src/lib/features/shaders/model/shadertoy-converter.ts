import { UNIFORM_DOCS } from '#lib/glsl/builtins.js';
import { GlslUnit, stripComments } from '#lib/glsl/unit.js';
import { ES3_VERSION } from '#lib/glsl/version.js';

/** What Shadertoy gives a shader, written with the uniforms Shayders feeds. Its frames start at 0, its months too, and `iMouse.zw` is only set while a button is held. */
const SHADERTOY_INPUTS: Readonly<Record<string, string>> = {
	/** Shaders compare it with 0 to lower their quality on slow devices. `[hide]` keeps it out of the sliders. */
	HW_PERFORMANCE: '1 // [hide]',
	iChannel0: 'uChannel0',
	iChannel1: 'uChannel1',
	iChannel2: 'uChannel2',
	iChannel3: 'uChannel3',
	iChannelResolution: `vec3[4](${[0, 1, 2, 3].map((id) => `vec3(textureSize(uChannel${id}, 0), 1.0)`).join(', ')})`,
	iChannelTime: 'float[4](uTime, uTime, uTime, uTime)',
	iDate: 'vec4(uDate.x, uDate.y - 1.0, uDate.zw)',
	iFrame: '(uFrameCount - 1)',
	iFrameRate: 'uFrameRate',
	/** Old name of `iTime`, found in shaders of the WebGL 1 days like the functions below. */
	iGlobalTime: 'uTime',
	iMouse: 'vec4(uMouse.xy, uMouse.z > 0.5 ? uMouse.xy : vec2(0.0))',
	iResolution: 'vec3(uResolution, 1.0)',
	iSampleRate: '44100.0 // [hide]',
	iTime: 'uTime',
	iTimeDelta: 'uDeltaTime',
	texture2D: 'texture',
	texture2DLodEXT: 'textureLod',
};

export function isShadertoyShader(code: string): boolean {
	return /void\s+mainImage\s*\(/.test(code) && !/void\s+main\s*\(/.test(code);
}

/**
 * Wraps Shadertoy code so it runs here untouched. Shadertoy is WebGL 2 too, so its integers, bit operations and loops work as they are.
 * @param common Code of Common, compiled above the pass: its macros read the same inputs, and a uniform it declares can't be declared again.
 * @example convertFromShadertoy('void mainImage(out vec4 c, in vec2 p) { c = vec4(p / iResolution.xy, 0, 1); }')
 */
export function convertFromShadertoy(code: string, common = ''): string {
	const body = code.replace(/^[ \t]*uniform\s+\S+\s+i[A-Z]\w*(?:\[\d+\])?\s*;[^\n]*\n?/gm, '').trim();
	const words = new Set(stripComments(`${common}\n${body}`).match(/\w+/g));
	const inputs = Object.entries(SHADERTOY_INPUTS).filter(([name]) => words.has(name));
	const uniforms = new Set(inputs.flatMap(([, value]) => value.match(/\bu[A-Z]\w*/g) ?? []));
	for (const { kind, name } of new GlslUnit(common).declarations) if (kind === 'uniform') uniforms.delete(name);

	return [
		ES3_VERSION,
		'precision highp float;',
		'precision highp int;',
		...[...uniforms].sort().map((name) => `${UNIFORM_DOCS[name].signature};`),
		'out vec4 outColor;',
		'',
		...inputs.map(([name, value]) => `#define ${name} ${value}`),
		'',
		body,
		'',
		'void main() {',
		'  mainImage(outColor, gl_FragCoord.xy);',
		'}',
	].join('\n');
}
