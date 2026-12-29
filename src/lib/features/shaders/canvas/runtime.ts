import { BUFFER_UNIFORM_NAMES, THUMB_MAX_SIZE } from '#features/shaders/model/shader-domain.js';
import type { ChannelEntry, ShaderBuffer } from '#features/shaders/model/shader-content.js';
import { KeyboardState, MouseDrag, MouseMovement } from '#features/shaders/model/shader-inputs.js';
import { ChannelTextureManager } from './channel-textures.js';
import { FrameStats } from './frame-stats.js';
import { GlPassTimer } from './gl-timer.js';
import {
	attachPingPong,
	type BufferFormat,
	buildLocs,
	buildProgram,
	createFbo,
	createQuadBuffer,
	enableShaderExtensions,
	type InternalBufState,
	listUserBufferIds,
	pickBufferFormat,
	type ProgramLocs,
	renderPasses,
	resizeBufferTextures,
} from './gl-utils.js';
import { analyzeLiterals, LITERAL_UNIFORM, type LiteralLayout } from './literal-layout.js';
import { ProgramCompiler } from './program-compiler.js';
import { buildPassSource, needsWebGL2 } from './shader-source.js';

interface RuntimeOptions {
	getBuffers: () => ShaderBuffer[];
	getCanvas: () => HTMLCanvasElement | null;
	getChannels: () => ChannelEntry[];
	getBufferPreviewsEnabled: () => boolean;
	/** Canvas pixels per CSS pixel. */
	getPixelRatio: () => number;
	isRecording: () => boolean;
	/** The code switched between WebGL 1 and 2, a canvas keeps its first context forever so it needs a new one. */
	onContextChange: () => void;
	onWebcamError: () => void;
	updateBuildTime: (value: number) => void;
	updateError: (value: string) => void;
	updateThumbnails: (value: Record<string, string>) => void;
	updateUniformValues: (value: Record<string, string>) => void;
}

const THUMBNAIL_CAPTURE_INTERVAL_MS = 200;
/** The uniform readout is for humans, refreshing it every frame only re-renders the panel 60 times a second. */
const UNIFORM_READOUT_INTERVAL_MS = 100;
/** Fragment uniform vectors kept free for user uniforms, channels and buffers when sizing the literal array. */
const RESERVED_UNIFORM_VECTORS = 64;

interface RealProgram {
	layout: LiteralLayout;
	locs: ProgramLocs;
	program: WebGLProgram;
}

interface LiteralProgram {
	key: string;
	locs: ProgramLocs;
	program: WebGLProgram;
	values: WebGLUniformLocation | null;
}

/**
 * A buffer pass drawing either its constant-folded `real` program or the `literal` variant fed new values through uniforms.
 * Every shown or failed compile takes a sequence number so a slow compile never replaces a newer result.
 */
interface Pass extends InternalBufState {
	/** Only one real compile runs per pass, newer sources wait in `queuedSource` so drags and typing never pile up compiles. */
	compiling: boolean;
	error: { message: string; seq: number; source: string } | null;
	/** Tab `latestSource` comes from, the `image` pass runs another one while probing. */
	label: string;
	latestSource: string;
	literal: LiteralProgram | null;
	literalPendingKey: string;
	queuedSource: string;
	real: RealProgram | null;
	requestedSource: string;
	shownSeq: number;
	shownSource: string;
}

export class ShaderCanvasRuntime {
	/** The canvas feeds it, keyboard channels read it. */
	public readonly keyboard = new KeyboardState();
	/** The canvas feeds it too, only for shaders naming `uMouseMove` or `uMouseWheel`. */
	public readonly movement = new MouseMovement();
	/** Frame and GPU times, for the counter. */
	public readonly stats = new FrameStats();
	private timer: GlPassTimer | null = null;
	private animationId = 0;
	private readonly passes = new Map<string, Pass>();
	private readonly channelTextures: ChannelTextureManager;
	private compiler: ProgramCompiler | null = null;
	private compileSeq = 0;
	private literalBudget = 0;
	private thumbFbo: WebGLFramebuffer | null = null;
	private thumbLocPosition = -1;
	private thumbLocSize: WebGLUniformLocation | null = null;
	private thumbProgram: WebGLProgram | null = null;
	private thumbTexture: WebGLTexture | null = null;
	/** Something other than time changed the picture since the last draw. */
	private dirty = true;
	private readonly drag = new MouseDrag();
	private fboHeight = 0;
	private fboWidth = 0;
	private gl: WebGLRenderingContext | null = null;
	private lastFrameTime = 0;
	private lastThumbTime = 0;
	private lastUniformReadoutTime = 0;
	private frameCount = 0;
	private format: BufferFormat | null = null;
	private fps = 0;
	private readonly thumbnailCache: Record<string, string> = {};
	private thumbnailGenerationPending = false;
	private thumbnailContext: OffscreenCanvasRenderingContext2D | null = null;
	private quadBuffer: WebGLBuffer | null = null;
	private readonly frameCaptures: (() => void)[] = [];
	private resizeObserver: ResizeObserver | null = null;
	private startTime = Date.now();
	private isMouseDown = false;
	/** Position from 0 to 1, so it stays right when the render quality changes. */
	private mouseX = 0;
	private mouseY = 0;
	private webgl2 = false;

	public constructor(private readonly options: RuntimeOptions) {
		this.channelTextures = new ChannelTextureManager(
			() => this.options.getChannels(),
			() => this.gl,
			{ keyboard: this.keyboard, onTextureLoad: () => (this.dirty = true), onWebcamError: () => this.options.onWebcamError() },
		);
	}

	public destroy(): void {
		cancelAnimationFrame(this.animationId);
		if (this.gl) {
			if (this.thumbProgram) this.gl.deleteProgram(this.thumbProgram);
			if (this.thumbFbo) this.gl.deleteFramebuffer(this.thumbFbo);
			if (this.thumbTexture) this.gl.deleteTexture(this.thumbTexture);
		}
		this.thumbProgram = null;
		this.thumbFbo = null;
		this.thumbTexture = null;
		this.thumbLocPosition = -1;
		this.thumbLocSize = null;
		this.revokeThumbnailUrls();
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.channelTextures.destroy();
		for (const [id, pass] of this.passes) this.destroyPass(id, pass);
		this.compiler?.destroy();
		this.compiler = null;
		this.timer?.destroy();
		this.timer = null;
		this.stats.reset();
		if (!this.gl) return;
		if (this.quadBuffer) this.gl.deleteBuffer(this.quadBuffer);
		this.quadBuffer = null;
		/** Browsers cap live contexts, one waiting for garbage collection still counts. */
		this.gl.getExtension('WEBGL_lose_context')?.loseContext();
		this.gl = null;
	}

	/**
	 * Encodes the canvas right after the next draw, the drawing buffer isn't preserved so encoding later can read a cleared frame.
	 * Unsupported types fall back to PNG, check `blob.type`.
	 */
	public captureFrame(type: string, quality?: number): Promise<Blob | null> {
		const { promise, resolve } = Promise.withResolvers<Blob | null>();
		const canvas = this.options.getCanvas();
		if (canvas && this.gl) this.frameCaptures.push(() => canvas.toBlob(resolve, type, quality));
		else resolve(null);
		return promise;
	}

	public mount(canvas: HTMLCanvasElement): void {
		this.webgl2 = needsWebGL2(this.options.getBuffers());
		this.gl = canvas.getContext(this.webgl2 ? 'webgl2' : 'webgl', {
			alpha: false,
			antialias: false,
			depth: false,
			powerPreference: 'high-performance',
			preserveDrawingBuffer: false,
			stencil: false,
		}) as WebGLRenderingContext | null;
		if (!this.gl) {
			this.options.updateError(`${this.webgl2 ? 'WebGL 2, which this shader needs,' : 'WebGL'} is not available, turn on hardware acceleration in your browser settings to see the preview.`);
			return;
		}

		enableShaderExtensions(this.gl);
		this.compiler = new ProgramCompiler(this.gl);
		this.literalBudget = this.gl.getParameter(this.gl.MAX_FRAGMENT_UNIFORM_VECTORS) - RESERVED_UNIFORM_VECTORS;

		this.resizeObserver = new ResizeObserver(() => this.syncCanvasSize());
		this.resizeObserver.observe(canvas);
		this.syncCanvasSize();
		this.channelTextures.sync();
		this.run();
	}

	/**
	 * Compiles every buffer whose source changed, the last working program stays on screen until its replacement links.
	 * `resetTime` also restarts the clock and clears the feedback buffers.
	 */
	public run(resetTime = true, buffers = this.options.getBuffers()): void {
		if (!this.gl || !this.compiler) return;
		if (needsWebGL2(buffers) !== this.webgl2) {
			this.options.onContextChange();
			return;
		}

		cancelAnimationFrame(this.animationId);
		this.dirty = true;
		const format = pickBufferFormat(this.gl, buffers);
		if (format.type !== this.format?.type) {
			this.format = format;
			this.fboHeight = 0;
			this.fboWidth = 0;
		}
		if (resetTime) {
			this.movement.reset();
			this.startTime = Date.now();
			this.frameCount = 0;
			this.fps = 0;
			this.lastFrameTime = 0;
			this.fboHeight = 0;
			this.fboWidth = 0;
			this.stats.clear();
		}

		const renderOrder = [...listUserBufferIds(buffers), 'image'];
		for (const [id, pass] of this.passes) {
			if (!renderOrder.includes(id)) this.destroyPass(id, pass);
		}
		for (const id of renderOrder) {
			const buffer = buffers.find((candidate) => candidate.id === id);
			if (!buffer) continue;
			const source = buildPassSource(buffers, buffer);
			const pass = this.passes.get(id) ?? this.createPass(id);
			pass.latestSource = source;
			pass.label = buffer.label;
			if (pass.compiling) pass.queuedSource = source;
			else if (pass.requestedSource !== source) void this.compileReal(id, pass, source);
		}

		this.publishErrors();
		if (!this.quadBuffer) this.quadBuffer = createQuadBuffer(this.gl);
		this.animationId = requestAnimationFrame((time) => this.renderFrame(time));
	}

	/**
	 * Applies edits touching only function-body float literals, comments or whitespace without compiling anything.
	 * @returns false when some buffer needs a real compile.
	 */
	public hotUpdate(buffers: ShaderBuffer[]): boolean {
		const start = performance.now();
		let hot = true;
		let swapped = false;
		for (const [id, pass] of this.passes) {
			const buffer = buffers.find((candidate) => candidate.id === id);
			if (!buffer) {
				hot = false;
				continue;
			}
			const source = buildPassSource(buffers, buffer);
			const previous = pass.latestSource;
			pass.latestSource = source;
			if (source === pass.shownSource) {
				if (previous !== source) pass.shownSeq = ++this.compileSeq;
			} else if (source !== previous && this.applyHot(pass, source)) {
				swapped = true;
			} else {
				hot = false;
			}
		}

		if (swapped) this.options.updateBuildTime(performance.now() - start);
		this.publishErrors();
		return hot;
	}

	/** @param position from 0 to 1, starting at the bottom-left corner. */
	public setMouse(position: { x: number; y: number }): void {
		this.dirty = true;
		this.mouseX = position.x;
		this.mouseY = position.y;
		this.drag.move(this.mouseX, this.mouseY);
	}

	public setMouseDown(value: boolean): void {
		this.dirty = true;
		this.isMouseDown = value;
		if (value) this.drag.press(this.mouseX, this.mouseY);
		else this.drag.release();
	}

	public syncChannels(): void {
		this.dirty = true;
		if (this.gl) this.channelTextures.sync();
	}

	private applyHot(pass: Pass, source: string): boolean {
		if (!this.gl) return false;
		const layout = analyzeLiterals(source);
		const { literal, real } = pass;
		if (real && layout.key === real.layout.key && layout.values.every((value, index) => value === real.layout.values[index])) {
			this.show(pass, real, source, ++this.compileSeq);
			return true;
		}
		if (!literal || layout.key !== literal.key) return false;

		this.gl.useProgram(literal.program);
		if (literal.values) this.gl.uniform4fv(literal.values, layout.values);
		this.show(pass, literal, source, ++this.compileSeq);
		return true;
	}

	private async compileReal(id: string, pass: Pass, source: string): Promise<void> {
		if (!this.gl || !this.compiler) return;
		const { gl } = this;
		/** The tab `source` comes from, `run` may change it before the compile ends. */
		const { label } = pass;
		pass.compiling = true;
		pass.queuedSource = '';
		pass.requestedSource = source;
		const seq = ++this.compileSeq;
		const start = performance.now();
		const { error, program } = await this.compiler.compile(source);
		pass.compiling = false;
		const queued = pass.queuedSource;
		if (queued && queued !== source && this.passes.get(id) === pass) void this.compileReal(id, pass, queued);
		if (this.passes.get(id) !== pass || (source !== pass.latestSource && seq < pass.shownSeq)) {
			if (program) gl.deleteProgram(program);
			return;
		}
		if (!program) {
			pass.error = { message: `[${label}] ${error}`, seq, source };
			this.publishErrors();
			return;
		}

		this.options.updateBuildTime(performance.now() - start);
		if (pass.real) gl.deleteProgram(pass.real.program);
		pass.real = { layout: analyzeLiterals(source), locs: buildLocs(gl, program), program };
		this.show(pass, pass.real, source, seq);
		this.publishErrors();

		const { layout } = pass.real;
		if (layout.vectorCount === 0 || layout.vectorCount > this.literalBudget) return;
		if (layout.key !== pass.literal?.key && layout.key !== pass.literalPendingKey) void this.compileLiteral(id, pass, layout);
	}

	/** A failed literal variant only disables hot swaps for that structure, the real program already compiled fine. */
	private async compileLiteral(id: string, pass: Pass, layout: LiteralLayout): Promise<void> {
		if (!this.gl || !this.compiler) return;
		const { gl } = this;
		pass.literalPendingKey = layout.key;
		const { program } = await this.compiler.compile(layout.patched);
		if (pass.literalPendingKey === layout.key) pass.literalPendingKey = '';
		if (!program) return;
		/** The drawn literal program still matches the structure being edited. */
		if (this.passes.get(id) !== pass || (pass.literal && pass.program === pass.literal.program)) {
			gl.deleteProgram(program);
			return;
		}

		const values = gl.getUniformLocation(program, LITERAL_UNIFORM);
		gl.useProgram(program);
		if (values) gl.uniform4fv(values, layout.values);
		if (pass.literal) gl.deleteProgram(pass.literal.program);
		pass.literal = { key: layout.key, locs: buildLocs(gl, program), program, values };
		if (pass.latestSource !== pass.shownSource && this.applyHot(pass, pass.latestSource)) this.publishErrors();
	}

	private createPass(id: string): Pass {
		const pass: Pass = {
			compiling: false,
			error: null,
			fbo: [null, null],
			label: '',
			latestSource: '',
			literal: null,
			literalPendingKey: '',
			locs: null,
			prevIdx: 0,
			program: null,
			queuedSource: '',
			real: null,
			requestedSource: '',
			shownSeq: 0,
			shownSource: '',
			texture: [null, null],
		};
		const canvas = this.options.getCanvas();
		if (this.gl && this.format && id !== 'image') {
			attachPingPong(this.gl, pass, this.fboWidth || (canvas?.width ?? 800), this.fboHeight || (canvas?.height ?? 600), this.format);
		}
		this.passes.set(id, pass);
		return pass;
	}

	private destroyPass(id: string, pass: Pass): void {
		this.passes.delete(id);
		this.stats.removePass(id);
		const thumbnail = this.thumbnailCache[id];
		if (thumbnail) URL.revokeObjectURL(thumbnail);
		delete this.thumbnailCache[id];
		if (!this.gl) return;
		if (pass.real) this.gl.deleteProgram(pass.real.program);
		if (pass.literal) this.gl.deleteProgram(pass.literal.program);
		for (const index of [0, 1] as const) {
			if (pass.fbo[index]) this.gl.deleteFramebuffer(pass.fbo[index]);
			if (pass.texture[index]) this.gl.deleteTexture(pass.texture[index]);
		}
	}

	private publishErrors(): void {
		const messages: string[] = [];
		for (const { error, latestSource, shownSeq } of this.passes.values()) {
			if (error && (error.source === latestSource || error.seq > shownSeq)) messages.push(error.message);
		}
		/** A broken buffer that is being probed fails as Image too, with the same message. */
		this.options.updateError([...new Set(messages)].join('\n'));
	}

	private show(pass: Pass, compiled: { locs: ProgramLocs; program: WebGLProgram }, source: string, seq: number): void {
		this.dirty = true;
		pass.program = compiled.program;
		pass.locs = compiled.locs;
		pass.shownSource = source;
		pass.shownSeq = Math.max(pass.shownSeq, seq);
	}

	/** Every buffer is drawn into its own row of one atlas, so a single `readPixels` (a GPU sync) refreshes all the tab previews. */
	private captureThumbnails(userOrder: string[]): void {
		if (!this.gl || userOrder.length === 0 || this.thumbnailGenerationPending || !this.options.getBufferPreviewsEnabled()) return;
		this.setupThumbPass();
		this.thumbnailContext ??= new OffscreenCanvas(1, 1).getContext('2d');
		const context = this.thumbnailContext;
		if (!this.thumbFbo || !this.thumbProgram || this.thumbLocPosition < 0 || !context) return;

		/** Previews keep the canvas aspect ratio, each display box crops them with `object-cover` instead of stretching. */
		const aspect = this.fboWidth / this.fboHeight || 1;
		const width = aspect >= 1 ? THUMB_MAX_SIZE : Math.max(1, Math.round(THUMB_MAX_SIZE * aspect));
		const height = aspect >= 1 ? Math.max(1, Math.round(THUMB_MAX_SIZE / aspect)) : THUMB_MAX_SIZE;
		if (context.canvas.width !== width || context.canvas.height !== height) {
			context.canvas.width = width;
			context.canvas.height = height;
		}

		const ids = userOrder.slice(0, BUFFER_UNIFORM_NAMES.length);
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.thumbFbo);
		this.gl.useProgram(this.thumbProgram);
		this.gl.uniform2f(this.thumbLocSize, width, height);
		this.gl.activeTexture(this.gl.TEXTURE0);
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.quadBuffer);
		this.gl.enableVertexAttribArray(this.thumbLocPosition);
		this.gl.vertexAttribPointer(this.thumbLocPosition, 2, this.gl.FLOAT, false, 0, 0);
		const drawnRows = ids.flatMap((id, row) => {
			const pass = this.passes.get(id);
			const texture = pass?.texture[pass.prevIdx] ?? null;
			if (!texture) return [];
			this.gl!.viewport(0, row * height, width, height);
			this.gl!.bindTexture(this.gl!.TEXTURE_2D, texture);
			this.gl!.drawArrays(this.gl!.TRIANGLE_STRIP, 0, 4);
			return [{ id, row }];
		});

		const pixels = new Uint8ClampedArray(width * height * 4 * ids.length);
		this.gl.readPixels(0, 0, width, height * ids.length, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixels);
		this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);

		this.thumbnailGenerationPending = true;
		const rowBytes = width * height * 4;
		/** `convertToBlob` snapshots the canvas when called, so one small canvas is reused for every row. */
		void Promise.all(drawnRows.map(({ id, row }) => {
			context.putImageData(new ImageData(pixels.subarray(row * rowBytes, (row + 1) * rowBytes), width, height), 0, 0);
			return context.canvas.convertToBlob({ quality: 0.8, type: 'image/jpeg' }).then((blob) => this.setThumbnailUrl(id, URL.createObjectURL(blob)));
		})).then(() => this.options.updateThumbnails({ ...this.thumbnailCache })).finally(() => {
			this.thumbnailGenerationPending = false;
		});
	}

	private setupThumbPass(): void {
		if (!this.gl || this.thumbFbo) return;

		const fbo = createFbo(this.gl, THUMB_MAX_SIZE, THUMB_MAX_SIZE * BUFFER_UNIFORM_NAMES.length, { internalFormat: this.gl.RGBA, type: this.gl.UNSIGNED_BYTE });
		if (!fbo) return;
		this.thumbFbo = fbo.fbo;
		this.thumbTexture = fbo.texture;

		/** `fract` maps every atlas row back to 0..1, flipped so the bottom-up `readPixels` rows come out top-down. */
		const { program } = buildProgram(
			this.gl,
			`precision mediump float;
uniform sampler2D uTex;
uniform vec2 uSize;
void main() {
	vec2 vUv = fract(gl_FragCoord.xy / uSize);
	vUv.y = 1.0 - vUv.y;
	gl_FragColor = texture2D(uTex, vUv);
}`,
			'thumb',
		);

		if (!program) return;
		this.thumbProgram = program;
		this.thumbLocPosition = this.gl.getAttribLocation(program, 'aPosition');
		this.thumbLocSize = this.gl.getUniformLocation(program, 'uSize');
	}

	private setThumbnailUrl(id: string, url: string): void {
		const previousUrl = this.thumbnailCache[id];
		this.thumbnailCache[id] = url;
		if (previousUrl && previousUrl !== url) {
			URL.revokeObjectURL(previousUrl);
		}
	}

	private revokeThumbnailUrls(): void {
		for (const url of Object.values(this.thumbnailCache)) {
			URL.revokeObjectURL(url);
		}
	}

	private ensureFboSize(width: number, height: number): void {
		if (!this.gl || !this.format || (this.fboWidth === width && this.fboHeight === height)) return;
		/** A zero width is how `run` asks for cleared buffers, any other change is a live resize that keeps their content. */
		const preserve = this.fboWidth > 0;
		this.fboHeight = height;
		this.fboWidth = width;
		resizeBufferTextures(this.gl, this.passes, width, height, this.format, preserve);
	}

	/** GPU timers only exist while the panel is open. */
	private syncTimer(gl: WebGLRenderingContext): void {
		if (!this.stats.timing) {
			this.timer?.destroy();
			this.timer = null;
		} else if (!this.timer && this.stats.gpuTimers !== false) {
			this.timer = GlPassTimer.create(gl, this.stats);
			this.stats.gpuTimers = this.timer !== null;
		}
	}

	/** @param time of the animation frame, none when a resize draws right away. */
	private renderFrame(time?: number): void {
		const canvas = this.options.getCanvas();
		if (!this.gl || !canvas) return;
		this.compiler?.poll();
		this.syncTimer(this.gl);
		this.timer?.collect();

		const width = canvas.width;
		const height = canvas.height;
		this.ensureFboSize(width, height);

		const currentTime = Date.now();
		const elapsed = (currentTime - this.startTime) / 1000;
		const deltaTime = this.lastFrameTime > 0 ? (currentTime - this.lastFrameTime) / 1000 : 0;
		this.lastFrameTime = currentTime;
		this.frameCount += 1;
		if (deltaTime > 0) this.fps = this.fps * 0.9 + (1 / deltaTime) * 0.1;

		const mouseX = this.mouseX * width;
		const mouseY = this.mouseY * height;
		const mouseDrag = this.drag.uniform(width, height);
		const mouseMove = this.movement.uniform(-1);
		const now = new Date();
		const userOrder = listUserBufferIds(this.options.getBuffers());
		if (currentTime - this.lastUniformReadoutTime >= UNIFORM_READOUT_INTERVAL_MS) {
			this.lastUniformReadoutTime = currentTime;
			this.options.updateUniformValues({
				uAspect: (width / height).toFixed(2),
				uDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
				uDeltaTime: `${(deltaTime * 1000).toFixed(2)}ms`,
				uFrameCount: this.frameCount.toString(),
				uFrameRate: `${this.fps.toFixed(1)} fps`,
				uMouse: `${mouseX.toFixed(0)}, ${mouseY.toFixed(0)}, ${this.isMouseDown ? 1 : 0}`,
				uMouseDrag: mouseDrag.map((part) => part.toFixed(0)).join(', '),
				uMouseMove: mouseMove.map((part) => part.toFixed(0)).join(', '),
				uMouseWheel: this.movement.wheel.toFixed(2),
				uResolution: `${width} × ${height}`,
				uTime: `${elapsed.toFixed(2)}s`,
			});
		}

		const newChannelFrame = this.channelTextures.uploadLiveFrames();
		const animated = this.isAnimated(userOrder);
		const draws = this.dirty || this.movement.changed || newChannelFrame || this.frameCaptures.length > 0 || animated;
		if (draws) {
			this.dirty = false;
			renderPasses(this.gl, this.passes, userOrder, this.channelTextures, this.quadBuffer, {
				deltaTime,
				elapsed,
				fps: this.fps,
				frameCount: this.frameCount,
				height,
				isMouseDown: this.isMouseDown,
				mouseDrag,
				mouseMove,
				mouseWheel: this.movement.wheel,
				mouseX,
				mouseY,
				now,
				width,
			}, this.timer);
			this.keyboard.endFrame();
			this.movement.endFrame();
			if (this.drag.endFrame()) this.dirty = true;
		}
		for (const capture of this.frameCaptures.splice(0)) capture();

		if (currentTime - this.lastThumbTime > THUMBNAIL_CAPTURE_INTERVAL_MS) {
			this.lastThumbTime = currentTime;
			this.captureThumbnails(userOrder);
		}

		/** While the first compile runs there is no picture yet. */
		if (time !== undefined) this.stats.record(time, draws && !!this.passes.get('image')?.program, animated);
		this.animationId = requestAnimationFrame((next) => this.renderFrame(next));
	}

	/**
	 * A picture that can't change stays on the canvas without being drawn again. Uniforms the shader never reads have no location.
	 * Buffers may feed on their own past, and a recording only gets the frames that are drawn.
	 */
	private isAnimated(userOrder: string[]): boolean {
		if (userOrder.length > 0 || this.options.isRecording()) return true;
		const locs = this.passes.get('image')?.locs;
		return !!locs && [locs.uDate, locs.uDeltaTime, locs.uFrameCount, locs.uFrameRate, locs.uTime].some(Boolean);
	}

	public syncCanvasSize(): void {
		const canvas = this.options.getCanvas();
		if (!canvas) return;
		const pixelRatio = this.options.getPixelRatio();
		const width = Math.round(canvas.offsetWidth * pixelRatio);
		const height = Math.round(canvas.offsetHeight * pixelRatio);
		if (width > 0 && height > 0 && (canvas.width !== width || canvas.height !== height)) {
			canvas.height = height;
			canvas.width = width;
			this.dirty = true;
			this.stats.clear();
			/** Resizing clears the canvas after this frame's rAF already ran, drawing right away keeps the next paint from going black. */
			if (!this.quadBuffer) return;
			cancelAnimationFrame(this.animationId);
			this.renderFrame();
		}
	}
}
