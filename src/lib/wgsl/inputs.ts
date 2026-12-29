import { BUFFER_UNIFORM_NAMES, CHANNEL_UNIFORM_NAMES } from '#features/shaders/model/shader-domain.js';

export interface WgslInput {
	description: string;
	type: string;
}

/** Values every WGSL shader can read without declaring them, the WebGPU runtime binds them in this order. */
export const UNIFORM_INPUTS = {
	uAspect: { description: 'Width of the canvas divided by its height.', type: 'f32' },
	uDate: { description: 'Year, month (1 to 12), day and seconds since midnight with milliseconds.', type: 'vec4f' },
	uDeltaTime: { description: 'Seconds since the previous frame.', type: 'f32' },
	uFrameCount: { description: 'Number of the current frame. The first one is 1, the moment to fill a buffer that reads itself.', type: 'i32' },
	uFrameRate: { description: 'Average frames per second.', type: 'f32' },
	uMouse: { description: 'Pointer position in pixels from the top-left corner like `@builtin(position)`, `z` is 1 while pressed.', type: 'vec3f' },
	uMouseDrag: { description: 'Shadertoy\'s `iMouse`, in pixels from the top-left corner. `xy` follows the pointer while a button is held and stays after. `abs(zw)` is where the last press happened, `z` is positive while held, `w` only on the first frame. All 0 before the first press.', type: 'vec4f' },
	uMouseMove: { description: 'Total mouse movement in CSS pixels since the shader started, y down. `z` and `w` are 1 while the left and right buttons are held. Naming it makes a click on the picture capture the mouse until Escape, without the browser menu. Keep the previous value in a buffer to get the movement of a frame. A finger dragged on a touch screen moves it too, a tap sets `z`.', type: 'vec4f' },
	uMouseWheel: { description: 'Total wheel movement since the shader started, in notches, positive away from you. Naming it lets the canvas take the wheel once clicked, without scrolling the page.', type: 'f32' },
	uResolution: { description: 'Size of the canvas in pixels.', type: 'vec2f' },
	uTime: { description: 'Seconds since the shader started.', type: 'f32' },
} as const satisfies Record<string, WgslInput>;

export const BUFFER_SAMPLER_NAME = 'uSampler';
export const OUTPUT_NAME = 'uOutput';

export function channelSamplerName(channel: string): string {
	return `${channel}Sampler`;
}

const TEXTURE_INPUTS: Record<string, WgslInput> = {
	...Object.fromEntries(BUFFER_UNIFORM_NAMES.map((name) => [name, {
		description: `Previous frame of buffer ${name.at(-1)}, which can read itself to build on its own past.\n\n\`textureSample(${name}, ${BUFFER_SAMPLER_NAME}, uv)\` or \`textureLoad(${name}, vec2i(pos.xy), 0)\`.`,
		type: 'texture_2d<f32>',
	}])),
	...Object.fromEntries(CHANNEL_UNIFORM_NAMES.map((name, index) => [name, {
		description: `Image, video, webcam, keyboard or buffer of channel ${index}, black when empty.\n\n\`textureSample(${name}, ${channelSamplerName(name)}, uv)\`.`,
		type: 'texture_2d<f32>',
	}])),
	[BUFFER_SAMPLER_NAME]: { description: 'Smooth sampler that stops at the edges, made for reading buffers.', type: 'sampler' },
	...Object.fromEntries(CHANNEL_UNIFORM_NAMES.map((name, index) => [channelSamplerName(name), {
		description: `Sampler with the filter and wrap settings of channel ${index}.`,
		type: 'sampler',
	}])),
	[OUTPUT_NAME]: {
		description: `Texture a compute buffer writes to, cleared to transparent black before each frame. Only exists in \`@compute\` buffers.\n\n\`textureStore(${OUTPUT_NAME}, id.xy, color)\`.`,
		type: 'texture_storage_2d<rgba16float, write>',
	},
};

export const WGSL_INPUTS: Readonly<Record<string, WgslInput>> = { ...UNIFORM_INPUTS, ...TEXTURE_INPUTS };
/** Looked up with names typed in the shader: without a prototype, `constructor` is not an input. */
Object.setPrototypeOf(WGSL_INPUTS, null);
