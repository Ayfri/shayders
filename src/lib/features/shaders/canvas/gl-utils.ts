import { BUFFER_UNIFORM_NAMES, CHANNEL_UNIFORM_NAMES } from '#features/shaders/model/shader-domain.js';
import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';
import { dateUniform } from '#features/shaders/model/shader-inputs.js';
import type { ChannelTextureManager } from './channel-textures.js';
import type { GlPassTimer } from './gl-timer.js';

export interface ProgramLocs {
	aPosition: number;
	buffers: (WebGLUniformLocation | null)[];
	channels: (WebGLUniformLocation | null)[];
	uAspect: WebGLUniformLocation | null;
	uDate: WebGLUniformLocation | null;
	uDeltaTime: WebGLUniformLocation | null;
	uFrameCount: WebGLUniformLocation | null;
	uFrameRate: WebGLUniformLocation | null;
	uMouse: WebGLUniformLocation | null;
	uMouseDrag: WebGLUniformLocation | null;
	uMouseMove: WebGLUniformLocation | null;
	uMouseWheel: WebGLUniformLocation | null;
	uResolution: WebGLUniformLocation | null;
	uTime: WebGLUniformLocation | null;
}

export interface InternalBufState {
	fbo: [WebGLFramebuffer | null, WebGLFramebuffer | null];
	locs: ProgramLocs | null;
	prevIdx: number;
	program: WebGLProgram | null;
	texture: [WebGLTexture | null, WebGLTexture | null];
}

interface StandardUniformValues {
	deltaTime?: number;
	elapsed: number;
	fps?: number;
	frameCount: number;
	height: number;
	isMouseDown: boolean;
	mouseDrag: [number, number, number, number];
	mouseMove: [number, number, number, number];
	mouseWheel: number;
	mouseX: number;
	mouseY: number;
	now?: Date;
	width: number;
}

/** How the buffer textures are stored. */
export interface BufferFormat {
	internalFormat: number;
	type: number;
}

/** WebGL 1 rejects `#extension` directives for extensions the context never requested, so every shader-language extension is turned on up front. */
const SHADER_EXTENSIONS = ['OES_standard_derivatives', 'EXT_shader_texture_lod', 'EXT_frag_depth'] as const;

export function enableShaderExtensions(gl: WebGLRenderingContext): void {
	for (const extension of SHADER_EXTENSIONS) gl.getExtension(extension);
}

/** Reads that need every bit of what a buffer stored: data packed in pixels, or an explicit request for precision. */
const FULL_FLOAT_RE = /\bhighp\s+sampler2D\b|\btexelFetch\b/;

/**
 * Buffers store 16-bit floats, a feedback pass costs a third of what it does with 32-bit ones. Shaders reading buffers through
 * `highp sampler2D` or `texelFetch` get 32-bit floats where the GPU can also filter them, iPhones can't and sample them as black.
 */
export function pickBufferFormat(gl: WebGLRenderingContext, buffers: ShaderBuffer[]): BufferFormat {
	const fullFloat = buffers.some(({ code }) => FULL_FLOAT_RE.test(code)) && gl.getExtension('OES_texture_float_linear') !== null;
	if (gl instanceof WebGL2RenderingContext) {
		const renderFloat = gl.getExtension('EXT_color_buffer_float') !== null;
		if (fullFloat && renderFloat) return { internalFormat: gl.RGBA32F, type: gl.FLOAT };
		if (renderFloat || gl.getExtension('EXT_color_buffer_half_float')) return { internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT };
	} else {
		if (fullFloat && gl.getExtension('OES_texture_float') && gl.getExtension('WEBGL_color_buffer_float')) return { internalFormat: gl.RGBA, type: gl.FLOAT };
		const half = gl.getExtension('OES_texture_half_float');
		if (half && gl.getExtension('OES_texture_half_float_linear') && gl.getExtension('EXT_color_buffer_half_float')) return { internalFormat: gl.RGBA, type: half.HALF_FLOAT_OES };
	}
	return { internalFormat: gl.RGBA, type: gl.UNSIGNED_BYTE };
}

export const VERTEX_CODE = `attribute vec4 aPosition;
void main() {
	gl_Position = aPosition;
}`;

export function buildLocs(gl: WebGLRenderingContext, program: WebGLProgram): ProgramLocs {
	return {
		aPosition: gl.getAttribLocation(program, 'aPosition'),
		buffers: BUFFER_UNIFORM_NAMES.map((name) => gl.getUniformLocation(program, name)),
		channels: CHANNEL_UNIFORM_NAMES.map((name) => gl.getUniformLocation(program, name)),
		uAspect: gl.getUniformLocation(program, 'uAspect'),
		uDate: gl.getUniformLocation(program, 'uDate'),
		uDeltaTime: gl.getUniformLocation(program, 'uDeltaTime'),
		uFrameCount: gl.getUniformLocation(program, 'uFrameCount'),
		uFrameRate: gl.getUniformLocation(program, 'uFrameRate'),
		uMouse: gl.getUniformLocation(program, 'uMouse'),
		uMouseDrag: gl.getUniformLocation(program, 'uMouseDrag'),
		uMouseMove: gl.getUniformLocation(program, 'uMouseMove'),
		uMouseWheel: gl.getUniformLocation(program, 'uMouseWheel'),
		uResolution: gl.getUniformLocation(program, 'uResolution'),
		uTime: gl.getUniformLocation(program, 'uTime'),
	};
}

export function buildProgram(
	gl: WebGLRenderingContext,
	code: string,
	label: string,
): { err: string; program: WebGLProgram | null } {
	const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_CODE);
	if (!vertex) return { err: `[${label}] vertex compile error`, program: null };

	const fragment = compileShader(gl, gl.FRAGMENT_SHADER, code);
	if (!fragment) {
		const fallback = gl.createShader(gl.FRAGMENT_SHADER);
		if (!fallback) return { err: `[${label}] fragment compile error`, program: null };
		gl.shaderSource(fallback, code);
		gl.compileShader(fallback);
		const err = gl.getShaderInfoLog(fallback) ?? 'Unknown error';
		gl.deleteShader(fallback);
		return { err: `[${label}] ${err}`, program: null };
	}

	const program = gl.createProgram();
	if (!program) return { err: `[${label}] createProgram failed`, program: null };
	gl.attachShader(program, vertex);
	gl.attachShader(program, fragment);
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		return { err: `[${label}] ${gl.getProgramInfoLog(program) ?? 'link error'}`, program: null };
	}

	return { err: '', program };
}

export function createFbo(
	gl: WebGLRenderingContext,
	width: number,
	height: number,
	format: BufferFormat,
): { fbo: WebGLFramebuffer; texture: WebGLTexture } | null {
	const texture = gl.createTexture();
	if (!texture) return null;

	gl.bindTexture(gl.TEXTURE_2D, texture);
	gl.texImage2D(gl.TEXTURE_2D, 0, format.internalFormat, width, height, 0, gl.RGBA, format.type, null);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.bindTexture(gl.TEXTURE_2D, null);

	const fbo = gl.createFramebuffer();
	if (!fbo) {
		gl.deleteTexture(texture);
		return null;
	}

	gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
	gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	return { fbo, texture };
}

export function attachPingPong(gl: WebGLRenderingContext, state: InternalBufState, width: number, height: number, format: BufferFormat): void {
	for (const index of [0, 1] as const) {
		const target = createFbo(gl, width, height, format);
		if (!target) continue;
		state.fbo[index] = target.fbo;
		state.texture[index] = target.texture;
	}
}

export function createQuadBuffer(gl: WebGLRenderingContext): WebGLBuffer | null {
	const quadBuffer = gl.createBuffer();
	if (!quadBuffer) return null;

	gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
	return quadBuffer;
}

/** Every pass reads the previous frame of the buffers, its own included: it draws in the other texture of the pair. */
function bindBufferTextures(
	gl: WebGLRenderingContext,
	locs: ProgramLocs,
	order: string[],
	getBufferTexture: (id: string) => WebGLTexture | null,
): void {
	for (let index = 0; index < order.length && index < BUFFER_UNIFORM_NAMES.length; index += 1) {
		gl.activeTexture(gl.TEXTURE0 + index);
		const loc = locs.buffers[index];
		const texture = getBufferTexture(order[index]);
		gl.bindTexture(gl.TEXTURE_2D, texture);
		if (loc && texture) gl.uniform1i(loc, index);
	}
}

export function applyStandardUniforms(
	gl: WebGLRenderingContext,
	locs: ProgramLocs,
	values: StandardUniformValues,
): void {
	if (locs.uTime) gl.uniform1f(locs.uTime, values.elapsed);
	if (locs.uResolution) gl.uniform2f(locs.uResolution, values.width, values.height);
	if (locs.uMouse) gl.uniform3f(locs.uMouse, values.mouseX, values.mouseY, values.isMouseDown ? 1 : 0);
	if (locs.uMouseDrag) gl.uniform4f(locs.uMouseDrag, ...values.mouseDrag);
	if (locs.uMouseMove) gl.uniform4f(locs.uMouseMove, ...values.mouseMove);
	if (locs.uMouseWheel) gl.uniform1f(locs.uMouseWheel, values.mouseWheel);
	if (locs.uFrameCount) gl.uniform1i(locs.uFrameCount, values.frameCount);
	if (locs.uAspect) gl.uniform1f(locs.uAspect, values.width / values.height);
	if (locs.uFrameRate && values.fps !== undefined) gl.uniform1f(locs.uFrameRate, values.fps);
	if (locs.uDeltaTime && values.deltaTime !== undefined) gl.uniform1f(locs.uDeltaTime, values.deltaTime);

	if (locs.uDate && values.now) gl.uniform4f(locs.uDate, ...dateUniform(values.now));
}

interface CopyProgram {
	position: number;
	program: WebGLProgram;
	quad: WebGLBuffer;
	texelSize: WebGLUniformLocation | null;
}

const copyPrograms = new WeakMap<WebGLRenderingContext, CopyProgram | null>();

function getCopyProgram(gl: WebGLRenderingContext): CopyProgram | null {
	if (copyPrograms.has(gl)) return copyPrograms.get(gl) ?? null;
	const { program } = buildProgram(gl, `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uSource;
uniform vec2 uTexelSize;
void main() {
	gl_FragColor = texture2D(uSource, gl_FragCoord.xy * uTexelSize);
}`, 'resize');
	const quad = program ? createQuadBuffer(gl) : null;
	const copy = program && quad
		? { position: gl.getAttribLocation(program, 'aPosition'), program, quad, texelSize: gl.getUniformLocation(program, 'uTexelSize') }
		: null;
	copyPrograms.set(gl, copy);
	return copy;
}

/**
 * Swaps every feedback texture for one of the new size, scaling the old content into it so a resize doesn't wipe accumulated frames.
 * `preserve: false` starts from empty textures, which is how a run with `resetTime` clears the buffers.
 */
export function resizeBufferTextures(
	gl: WebGLRenderingContext,
	bufferStates: ReadonlyMap<string, InternalBufState>,
	width: number,
	height: number,
	format: BufferFormat,
	preserve = true,
): void {
	const copy = preserve ? getCopyProgram(gl) : null;
	for (const [id, state] of bufferStates.entries()) {
		if (id === 'image') continue;

		for (const index of [0, 1] as const) {
			const previous = state.texture[index];
			const target = previous ? createFbo(gl, width, height, format) : null;
			if (!previous || !target) continue;
			if (copy) {
				gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
				gl.viewport(0, 0, width, height);
				gl.useProgram(copy.program);
				gl.activeTexture(gl.TEXTURE0);
				gl.bindTexture(gl.TEXTURE_2D, previous);
				gl.uniform2f(copy.texelSize, 1 / width, 1 / height);
				drawQuad(gl, copy.quad, copy.position);
			}
			if (state.fbo[index]) gl.deleteFramebuffer(state.fbo[index]);
			gl.deleteTexture(previous);
			state.fbo[index] = target.fbo;
			state.texture[index] = target.texture;
		}
	}
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

export function drawQuad(gl: WebGLRenderingContext, quadBuffer: WebGLBuffer | null, positionLocation: number): void {
	if (!quadBuffer || positionLocation < 0) return;
	gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
	gl.enableVertexAttribArray(positionLocation);
	gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

/** Draws every user buffer into its back FBO then the image pass to the screen, and swaps the ping-pong targets. */
export function renderPasses(
	gl: WebGLRenderingContext,
	bufferStates: ReadonlyMap<string, InternalBufState>,
	userOrder: string[],
	channelTextures: ChannelTextureManager,
	quadBuffer: WebGLBuffer | null,
	values: StandardUniformValues,
	timer?: GlPassTimer | null,
): void {
	const frontTexture = (bufferId: string) => {
		const state = bufferStates.get(bufferId);
		return state?.texture[state.prevIdx] ?? null;
	};

	for (const id of [...userOrder, 'image']) {
		const state = bufferStates.get(id);
		if (!state?.locs || !state.program) continue;

		gl.bindFramebuffer(gl.FRAMEBUFFER, id === 'image' ? null : state.fbo[1 - state.prevIdx]);
		gl.useProgram(state.program);
		gl.viewport(0, 0, values.width, values.height);
		bindBufferTextures(gl, state.locs, userOrder, frontTexture);
		channelTextures.bind(state.locs, (channel) => (channel.bufferId ? frontTexture(channel.bufferId) : null), CHANNEL_UNIFORM_NAMES.length);
		applyStandardUniforms(gl, state.locs, values);
		timer?.begin(id);
		drawQuad(gl, quadBuffer, state.locs.aPosition);
		timer?.end();
	}

	for (const id of userOrder) {
		const state = bufferStates.get(id);
		if (state) state.prevIdx = 1 - state.prevIdx;
	}
}

export function listUserBufferIds(buffers: ShaderBuffer[]): string[] {
	return buffers.filter((buffer) => buffer.id !== 'common' && buffer.id !== 'image').map((buffer) => buffer.id);
}

export function destroyBufferStates(gl: WebGLRenderingContext, bufferStates: Map<string, InternalBufState>): void {
	for (const state of bufferStates.values()) {
		if (state.program) gl.deleteProgram(state.program);
		for (let index = 0; index < 2; index += 1) {
			if (state.fbo[index]) gl.deleteFramebuffer(state.fbo[index]);
			if (state.texture[index]) gl.deleteTexture(state.texture[index]);
		}
	}
	bufferStates.clear();
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		gl.deleteShader(shader);
		return null;
	}
	return shader;
}
