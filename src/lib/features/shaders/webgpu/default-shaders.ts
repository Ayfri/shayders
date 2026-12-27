import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';

export const defaultWgslImageShader = `@fragment
fn main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / uResolution;
  let mouse = uMouse.xy / uResolution;
  let dist = length(uv - mouse);
  var col = 0.5 + 0.5 * cos(uTime + uv.xyx + vec3f(0, 2, 4));
  col += 0.3 * (1.0 - dist * 3.0);
  return vec4f(col, 1.0);
}`;

export const defaultWgslBufferShader = `// Buffers are available as uBufferA, uBufferB, etc. with what they held on the previous frame.
// Sample with: textureSample(uBufferA, uSampler, pos.xy / uResolution)

@fragment
fn main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / uResolution;
  return vec4f(uv, 0.5 + 0.5 * sin(uTime), 1.0);
}`;

export const defaultWgslComputeShader = `// Runs once per pixel and writes the image of this buffer with textureStore, at any position.
// Compute shaders read textures with textureLoad or textureSampleLevel.

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + 0.5) / uResolution;
  textureStore(uOutput, id.xy, vec4f(uv, 0.5 + 0.5 * sin(uTime), 1.0));
}`;

export const defaultWgslCommonCode = `// Common -- code prepended to every shader
// const PI = 3.14159265359;
`;

const PARTICLES_MOVE = `// Buffer A: one particle per pixel, position in xy and speed in zw.

fn hash(p: vec2f) -> vec2f {
  let q = vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)));
  return fract(sin(q) * 43758.5453);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  var particle = textureLoad(uBufferA, id.xy, 0);
  if (uFrameCount == 1) {
    particle = vec4f(hash(vec2f(id.xy)), 0, 0);
  }
  var position = particle.xy;
  var speed = particle.zw;

  // 1 at 60 frames per second, so the speed is the same on every screen.
  let step = min(uDeltaTime, 0.05) * 60;
  let drift = 0.12 * vec2f(cos(uTime * 0.7), sin(uTime * 1.1));
  let center = select(0.5 + drift, uMouse.xy / uResolution, uMouse.z > 0);
  let toCenter = (center - position) * vec2f(uAspect, 1);
  let pull = 0.0009 / (length(toCenter) + 0.4 * hash(vec2f(id.yx)).x + 0.05);
  speed += (toCenter + 0.35 * vec2f(-toCenter.y, toCenter.x)) * pull * step;
  speed += (hash(position + uTime) - 0.5) * 0.0006 * step;
  speed *= pow(0.985, step);
  position = fract(position + speed / vec2f(uAspect, 1) * step);

  textureStore(uOutput, id.xy, vec4f(position, speed));
}`;

const PARTICLES_SPLAT = `// Buffer B: every particle lights the pixel it is on. A fragment shader can only write its own pixel.

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let particle = textureLoad(uBufferA, id.xy, 0);
  let heat = saturate(length(particle.zw) * 110);
  let color = mix(vec3f(0.05, 0.35, 0.9), vec3f(1, 0.55, 0.25), heat);
  textureStore(uOutput, vec2u(particle.xy * uResolution), vec4f(color, 1));
}`;

const PARTICLES_TRAIL = `// Buffer C: keeps a fading trail of Buffer B by reading its own past.

@fragment
fn main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(pos.xy);
  let past = textureLoad(uBufferC, pixel, 0).rgb;
  let fresh = textureLoad(uBufferB, pixel, 0).rgb;
  return vec4f(max(past * pow(0.9, uDeltaTime * 60), fresh), 1);
}`;

const PARTICLES_IMAGE = `@fragment
fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let glow = textureSample(uBufferC, uSampler, uv).rgb;
  return vec4f(pow(glow, vec3f(0.8)), 1);
}`;

export interface WgslExample {
	buffers: ShaderBuffer[];
	description: string;
	name: string;
}

export const WGSL_EXAMPLES: readonly WgslExample[] = [
	{
		buffers: [
			{ code: PARTICLES_MOVE, id: 'buffer-a', label: 'Buffer A' },
			{ code: PARTICLES_SPLAT, id: 'buffer-b', label: 'Buffer B' },
			{ code: PARTICLES_TRAIL, id: 'buffer-c', label: 'Buffer C' },
			{ code: PARTICLES_IMAGE, id: 'image', label: 'Image' },
		],
		description: 'One particle per pixel, moved then drawn by compute shaders. Hold the pointer down to attract them.',
		name: 'Compute particles',
	},
	{
		buffers: [{ code: defaultWgslImageShader, id: 'image', label: 'Image' }],
		description: 'The usual starter shader, written in WGSL. It follows the pointer.',
		name: 'Fragment only',
	},
];
