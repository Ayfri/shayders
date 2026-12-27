import type { GraphicsApi } from '#features/shaders/model/graphics-api.js';
import type { ShaderBuffer, ShaderSource } from '#features/shaders/model/shader-content.js';
import { WGSL_EXAMPLES } from '#features/shaders/webgpu/default-shaders.js';

const NEON_PETALS = `precision highp float;
uniform float uTime;
uniform vec2 uResolution;
uniform vec3 uMouse;

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uResolution) / uResolution.y;
  vec2 mouse = (uMouse.xy * 2.0 - uResolution) / uResolution.y;
  float r = length(uv);
  float a = atan(uv.y, uv.x);

  float petals = cos(a * 6.0 + sin(r * 8.0 - uTime) * 1.5);
  float d = abs(r - 0.6 - 0.18 * petals);
  float glow = 0.022 / (d + 0.004);

  vec3 tint = 0.5 + 0.5 * cos(uTime * 0.5 + r * 3.0 + vec3(0, 2, 4));
  vec3 col = tint * glow;
  col += 0.12 * tint * exp(-4.0 * length(uv - mouse));
  gl_FragColor = vec4(col, 1.0);
}`;

const TRUCHET_FLOW = `#version 300 es
precision highp float;
precision highp int;
uniform float uTime;
uniform vec2 uResolution;
uniform vec3 uMouse;
out vec4 outColor;

// Whole numbers and bit operations give the same random tiles on every GPU, WebGL 1 has neither.
uint hash(ivec2 p) {
  uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return h ^ (h >> 16);
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uResolution) / uResolution.y;
  vec2 mouse = (uMouse.xy * 2.0 - uResolution) / uResolution.y;
  vec2 grid = uv * 3.0 + uTime * vec2(0.2, 0.1);
  ivec2 cell = ivec2(floor(grid));
  vec2 p = fract(grid) - 0.5;

  bool turned = (hash(cell) & 1u) == 1u;
  if (turned) p.x = -p.x;
  vec2 q = p - (p.x + p.y > 0.0 ? 0.5 : -0.5);
  float d = abs(length(q) - 0.5);

  // Neighbor tiles run in opposite directions, so the light follows the pipes.
  float way = ((cell.x + cell.y) & 1) == 0 ? 1.0 : -1.0;
  float along = atan(q.y, q.x) * (turned ? -way : way);
  float pulse = pow(0.5 + 0.5 * sin(along * 4.0 + uTime * 3.0), 6.0);

  vec3 tint = mix(vec3(0.1, 0.75, 0.95), vec3(0.95, 0.25, 0.75), 0.5 + 0.5 * sin(uv.x + uv.y + uTime * 0.3));
  vec3 col = vec3(0.015, 0.02, 0.045);
  col = mix(col, tint * 0.28, 1.0 - smoothstep(0.15, 0.17, d));
  col += tint * (0.25 + pulse) * (1.0 - smoothstep(0.0, 0.06, d));
  col += tint * pulse * 0.012 / (d * d + 0.02);
  col += 0.15 * tint * exp(-3.0 * length(uv - mouse));
  outColor = vec4(col, 1.0);
}`;

function image(code: string): ShaderBuffer[] {
	return [{ code, id: 'image', label: 'Image' }];
}

export interface ShowcaseShader extends Omit<ShaderSource, 'channels'> {
	/** What this API is the right pick for. */
	description: string;
	languageLabel: string;
	name: string;
	strengths: string[];
}

/** One shader per API, live on the home page and opened in the editor by `/new?example=webgpu`. */
export const SHOWCASE: Readonly<Record<GraphicsApi, ShowcaseShader>> = {
	webgl: {
		buffers: image(NEON_PETALS),
		description: 'The one every tutorial uses. It runs on any device, old phones included.',
		language: 'glsl',
		languageLabel: 'GLSL ES 1.00',
		name: 'Neon petals',
		strengths: ['Runs everywhere', 'Best to learn'],
	},
	webgl2: {
		buffers: image(TRUCHET_FLOW),
		description: 'Same language with fewer limits. Paste Shadertoy code and it runs untouched.',
		language: 'glsl',
		languageLabel: 'GLSL ES 3.00',
		name: 'Truchet flow',
		strengths: ['Integers and bits', 'Shadertoy import'],
	},
	webgpu: {
		buffers: WGSL_EXAMPLES[0].buffers,
		description: 'The new generation. Compute shaders move one particle per pixel right here.',
		language: 'wgsl',
		languageLabel: 'WGSL',
		name: WGSL_EXAMPLES[0].name,
		strengths: ['Compute shaders', 'Experimental'],
	},
};
