import { FrameStats } from '#features/shaders/canvas/frame-stats.js';
import type { ShaderCanvasRuntime } from '#features/shaders/canvas/runtime.js';
import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';
import { BUFFER_UNIFORM_NAMES, CHANNEL_UNIFORM_NAMES } from '#features/shaders/model/shader-domain.js';
import { dateUniform, KeyboardState, MouseDrag, MouseMovement } from '#features/shaders/model/shader-inputs.js';
import { BUFFER_SAMPLER_NAME, channelSamplerName, UNIFORM_INPUTS } from '#lib/wgsl/inputs.js';
import { Blitter, FULLSCREEN_VERTEX } from './blitter.js';
import { ChannelSources, createChannelSampler } from './channel-sources.js';
import { GpuPassTimer } from './pass-timer.js';
import { BufferThumbnails } from './thumbnails.js';
import { BINDING_NAMES, BUFFER_FORMAT, buildWgslPass, passSource, type WgslPass } from './wgsl-pass.js';

/** The two runtimes take the same options and methods, so a canvas can use either one. */
type RuntimeOptions = ConstructorParameters<typeof ShaderCanvasRuntime>[0];

/** Requested whenever the GPU has them: the features a shader can turn on with `enable`, and the timer of the frame counter. */
const OPTIONAL_FEATURES = ['shader-f16', 'subgroups', 'timestamp-query'] as const satisfies GPUFeatureName[];
const THUMBNAIL_CAPTURE_INTERVAL_MS = 200;
const UNIFORM_READOUT_INTERVAL_MS = 100;
/** Bindings in one buffer must start on multiples of 256 bytes, the alignment every device supports. */
const UNIFORM_STRIDE = 256;
const UNIFORM_NAMES = Object.keys(UNIFORM_INPUTS) as (keyof typeof UNIFORM_INPUTS)[];

type Compiled = { pipeline: GPURenderPipeline; workgroup: null } | { pipeline: GPUComputePipeline; workgroup: NonNullable<WgslPass['workgroup']> };

interface Target {
	/** Second bind group of the compute passes, writes to this texture. */
	output: GPUBindGroup;
	texture: GPUTexture;
	view: GPUTextureView;
}

interface Pass {
	animated: boolean;
	compiled: Compiled | null;
	compiling: boolean;
	error: string;
	/** Source of the last finished compile. */
	finishedSource: string;
	label: string;
	/** Newest code, compiled as soon as the running compile ends. */
	next: WgslPass;
	/** Ping-pong pair of a user buffer, null for the image. */
	targets: [Target, Target] | null;
}

/** Everything that lives as long as one device. */
interface Gpu {
	blitter: Blitter;
	channels: ChannelSources;
	computeLayout: GPUPipelineLayout;
	context: GPUCanvasContext;
	device: GPUDevice;
	/** Shown by empty channels and buffers. */
	emptyView: GPUTextureView;
	format: GPUTextureFormat;
	inputLayout: GPUBindGroupLayout;
	outputLayout: GPUBindGroupLayout;
	renderLayout: GPUPipelineLayout;
	thumbnails: BufferThumbnails;
	uniforms: GPUBuffer;
	vertex: GPUShaderModule;
}

/**
 * Draws WGSL shaders with WebGPU, a drop-in for `ShaderCanvasRuntime`. Buffers are drawn by a `@fragment` function or filled by a
 * `@compute` one, and every pass reads what the buffers held at the end of the previous frame, its own buffer included.
 */
export class WebGpuCanvasRuntime implements Pick<ShaderCanvasRuntime, keyof ShaderCanvasRuntime> {
	public readonly keyboard = new KeyboardState();
	public readonly movement = new MouseMovement();
	public readonly stats = new FrameStats();
	private timer: GpuPassTimer | null = null;
	private animationId = 0;
	/** One per ping-pong side, dropped whenever a texture is replaced. */
	private bindGroups: (GPUBindGroup | undefined)[] = [];
	private canvas: HTMLCanvasElement | null = null;
	/** Something other than time changed the picture since the last draw. */
	private dirty = true;
	private readonly drag = new MouseDrag();
	private fps = 0;
	private readonly frameCaptures: (() => void)[] = [];
	private frameCount = 0;
	/** Side of the ping-pong pairs holding the previous frame. */
	private front: 0 | 1 = 0;
	private gpu: Gpu | null = null;
	private height = 0;
	private isMouseDown = false;
	private lastFrameTime = 0;
	private lastThumbTime = 0;
	private lastUniformReadoutTime = 0;
	/** Position from 0 to 1, starting at the top-left corner like every coordinate in WGSL. */
	private mouseX = 0;
	private mouseY = 1;
	private readonly passes = new Map<string, Pass>();
	/** Restarts the clock and clears the buffers once every compile ends, so new code always gets to see frame 1 and can fill its buffers. */
	private resetPending = false;
	private resizeObserver: ResizeObserver | null = null;
	private startTime = 0;
	private starting = false;
	private width = 0;

	public constructor(private readonly options: RuntimeOptions) {}

	/** True while the device opens, and while a channel still waits for its first picture. */
	public get loading(): boolean {
		return this.gpu?.channels.loading ?? true;
	}

	/** See `ShaderCanvasRuntime.captureFrame`. */
	public captureFrame(type: string, quality?: number): Promise<Blob | null> {
		const { promise, resolve } = Promise.withResolvers<Blob | null>();
		const { canvas } = this;
		if (canvas && this.gpu) this.frameCaptures.push(() => canvas.toBlob(resolve, type, quality));
		else resolve(null);
		return promise;
	}

	public destroy(): void {
		this.canvas = null;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.release();
	}

	/** @returns true when the code is already on screen or compiling, WGSL has no way to swap numbers without a compile. */
	public hotUpdate(buffers: ShaderBuffer[]): boolean {
		return [...this.passes].every(([id, pass]) => {
			const buffer = buffers.find((candidate) => candidate.id === id);
			return buffer !== undefined && passSource(buffers, buffer) === pass.next.source;
		});
	}

	/** The device takes a moment to open, the first frame and any error come later. */
	public mount(canvas: HTMLCanvasElement): void {
		this.canvas = canvas;
		this.resizeObserver = new ResizeObserver(() => this.syncCanvasSize());
		this.resizeObserver.observe(canvas);
		this.syncCanvasSize();
		void this.start(canvas);
	}

	/** Compiles every buffer whose code changed, see `ShaderCanvasRuntime.run`. Also opens a new device after a lost one. */
	public run(resetTime = true, buffers = this.options.getBuffers()): void {
		const { canvas, gpu } = this;
		if (!canvas || this.starting) return;
		if (!gpu) {
			void this.start(canvas);
			return;
		}

		this.dirty = true;
		this.resetPending ||= resetTime;

		const order = [...listUserBuffers(buffers), ...buffers.filter(({ id }) => id === 'image')];
		for (const [id, pass] of this.passes) {
			if (order.some((buffer) => buffer.id === id)) continue;
			this.passes.delete(id);
			this.stats.removePass(id);
			pass.targets?.forEach(({ texture }) => texture.destroy());
			gpu.thumbnails.remove(id);
		}
		for (const buffer of order) {
			const next = buildWgslPass(buffers, buffer);
			let pass = this.passes.get(buffer.id);
			if (!pass) {
				pass = { animated: false, compiled: null, compiling: false, error: '', finishedSource: '', label: buffer.label, next, targets: null };
				this.passes.set(buffer.id, pass);
			}
			pass.label = buffer.label;
			pass.next = next;
			void this.compile(gpu, buffer.id, pass);
		}
		this.resizeTargets(gpu, true);
		this.publishErrors();
	}

	/** @param position from 0 to 1, starting at the bottom-left corner. */
	public setMouse(position: { x: number; y: number }): void {
		this.dirty = true;
		this.mouseX = position.x;
		this.mouseY = 1 - position.y;
		this.drag.move(this.mouseX, this.mouseY);
	}

	public setMouseDown(value: boolean): void {
		this.dirty = true;
		this.isMouseDown = value;
		if (value) this.drag.press(this.mouseX, this.mouseY);
		else this.drag.release();
	}

	public syncCanvasSize(): void {
		const { canvas } = this;
		if (!canvas) return;
		const pixelRatio = this.options.getPixelRatio();
		const width = Math.round(canvas.offsetWidth * pixelRatio);
		const height = Math.round(canvas.offsetHeight * pixelRatio);
		if (width === 0 || height === 0 || (canvas.width === width && canvas.height === height)) return;
		canvas.height = height;
		canvas.width = width;
		this.dirty = true;
		this.stats.clear();
		if (!this.gpu) return;
		/** Resizing clears the canvas after this frame's rAF already ran, drawing right away keeps the next paint from going black. */
		cancelAnimationFrame(this.animationId);
		this.renderFrame(this.gpu, canvas);
	}

	public syncChannels(): void {
		this.dirty = true;
		this.bindGroups = [];
		this.gpu?.channels.sync();
	}

	private async compile(gpu: Gpu, id: string, pass: Pass): Promise<void> {
		if (pass.compiling) return;
		pass.compiling = true;
		while (pass.finishedSource !== pass.next.source || (!pass.compiled && !pass.error)) {
			const { next } = pass;
			const start = performance.now();
			const { compiled, error } = await this.createPipeline(gpu, id, next);
			if (this.gpu !== gpu || this.passes.get(id) !== pass) return;
			pass.finishedSource = next.source;
			pass.error = error && `[${pass.label}] ${error}`;
			if (compiled) {
				pass.animated = next.animated;
				pass.compiled = compiled;
				this.dirty = true;
				this.options.updateBuildTime(performance.now() - start);
			}
		}
		pass.compiling = false;
		this.publishErrors();
	}

	private createBindGroup({ channels, device, emptyView, inputLayout, uniforms }: Gpu, front: 0 | 1): GPUBindGroup {
		const buffers = listUserBuffers(this.options.getBuffers());
		const entries = this.options.getChannels();
		const bufferView = (id: string | null | undefined) => (id ? this.passes.get(id)?.targets?.[front].view : undefined) ?? emptyView;
		const resources: Record<string, GPUBindingResource> = {
			[BUFFER_SAMPLER_NAME]: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
		};
		UNIFORM_NAMES.forEach((name, index) => (resources[name] = { buffer: uniforms, offset: index * UNIFORM_STRIDE, size: 16 }));
		BUFFER_UNIFORM_NAMES.forEach((name, index) => (resources[name] = bufferView(buffers[index]?.id)));
		CHANNEL_UNIFORM_NAMES.forEach((name, index) => {
			const channel = entries.find(({ id }) => id === index);
			resources[name] = channel?.type === 'buffer' ? bufferView(channel.bufferId) : channels.textureOf(index)?.createView() ?? emptyView;
			resources[channelSamplerName(name)] = createChannelSampler(device, channel);
		});
		return device.createBindGroup({ entries: BINDING_NAMES.map((name, binding) => ({ binding, resource: resources[name] })), layout: inputLayout });
	}

	/** Errors come as `ERROR: 0:<line>: <message>`, lines counted in Common then the buffer. */
	private async createPipeline(gpu: Gpu, id: string, pass: WgslPass): Promise<{ compiled: Compiled | null; error: string }> {
		if (pass.problem) return { compiled: null, error: `ERROR: 0:${pass.bufferLine}: ${pass.problem}` };
		const { device } = gpu;
		/** Invalid code is reported through `getCompilationInfo`, the scope keeps it out of the console. */
		device.pushErrorScope('validation');
		const module = device.createShaderModule({ code: pass.code, label: id });
		void device.popErrorScope();

		const pipeline: Promise<Compiled> = pass.workgroup
			? device.createComputePipelineAsync({ compute: { module }, layout: gpu.computeLayout }).then((created) => ({ pipeline: created, workgroup: pass.workgroup! }))
			: device.createRenderPipelineAsync({
				fragment: { module, targets: [{ format: id === 'image' ? gpu.format : BUFFER_FORMAT }] },
				layout: gpu.renderLayout,
				vertex: { module: gpu.vertex },
			}).then((created) => ({ pipeline: created, workgroup: null }));
		const [result, { messages }] = await Promise.all([pipeline.catch((error: GPUPipelineError) => error), module.getCompilationInfo()]);
		if (!(result instanceof Error)) return { compiled: result, error: '' };

		const errors = messages.filter(({ type }) => type === 'error').map(({ lineNum, message }) => `ERROR: 0:${pass.toSourceLine(lineNum)}: ${message.replaceAll('\n', ' ')}`);
		/** Valid code can still make an invalid pipeline, like a fragment function that returns no color. */
		return { compiled: null, error: errors.join('\n') || `ERROR: 0:${pass.bufferLine}: ${result.message.split('\n')[0]}` };
	}

	private createTarget({ device, outputLayout }: Gpu, label: string): Target {
		const texture = device.createTexture({
			format: BUFFER_FORMAT,
			label,
			size: [this.width, this.height],
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
		});
		const view = texture.createView();
		return { output: device.createBindGroup({ entries: [{ binding: 0, resource: view }], layout: outputLayout }), texture, view };
	}

	private draw(gpu: Gpu, order: string[]): void {
		const encoder = gpu.device.createCommandEncoder();
		const inputs = (this.bindGroups[this.front] ??= this.createBindGroup(gpu, this.front));
		this.timer?.startFrame();
		for (const id of [...order, 'image']) {
			const pass = this.passes.get(id);
			if (!pass?.compiled) continue;
			const { pipeline, workgroup } = pass.compiled;
			const target = pass.targets?.[1 - this.front];
			const view = target?.view ?? gpu.context.getCurrentTexture().createView();
			const times = this.timer?.add(id);
			/** A compute pass is timed from the clear before it. */
			const render = encoder.beginRenderPass({
				colorAttachments: [{ loadOp: 'clear', storeOp: 'store', view }],
				timestampWrites: times && workgroup ? { beginningOfPassWriteIndex: times.beginningOfPassWriteIndex, querySet: times.querySet } : times,
			});
			if (!workgroup) {
				render.setPipeline(pipeline);
				render.setBindGroup(0, inputs);
				render.draw(3);
			}
			render.end();
			if (!workgroup || !target) continue;
			/** The empty render pass above cleared the texture, pixels the function doesn't write never show an old frame. */
			const compute = encoder.beginComputePass(times && { timestampWrites: { endOfPassWriteIndex: times.endOfPassWriteIndex, querySet: times.querySet } });
			compute.setPipeline(pipeline);
			compute.setBindGroup(0, inputs);
			compute.setBindGroup(1, target.output);
			compute.dispatchWorkgroups(Math.ceil(this.width / workgroup.width), Math.ceil(this.height / workgroup.height));
			compute.end();
		}
		this.timer?.resolve(encoder);
		gpu.device.queue.submit([encoder.finish()]);
		this.timer?.read();
		this.front = this.front === 0 ? 1 : 0;
	}

	private publishErrors(): void {
		this.options.updateError([...this.passes.values()].map(({ error }) => error).filter(Boolean).join('\n'));
	}

	/** Destroying the device frees every texture, buffer and pipeline made from it. */
	private release(): void {
		cancelAnimationFrame(this.animationId);
		this.passes.clear();
		this.bindGroups = [];
		this.width = 0;
		this.height = 0;
		this.timer?.destroy();
		this.timer = null;
		this.stats.reset();
		const { gpu } = this;
		if (!gpu) return;
		this.gpu = null;
		gpu.channels.destroy();
		gpu.thumbnails.destroy();
		gpu.context.unconfigure();
		gpu.device.destroy();
	}

	/** GPU timers only exist while the panel is open. */
	private syncTimer({ device }: Gpu): void {
		if (!this.stats.timing) {
			this.timer?.destroy();
			this.timer = null;
		} else if (!this.timer && this.stats.gpuTimers !== false) {
			this.timer = device.features.has('timestamp-query') ? new GpuPassTimer(device, this.stats) : null;
			this.stats.gpuTimers = this.timer !== null;
		}
	}

	/** @param time of the animation frame, none when a resize or the device opening draws right away. */
	private renderFrame(gpu: Gpu, canvas: HTMLCanvasElement, time?: number): void {
		const { height, width } = canvas;
		this.syncTimer(gpu);
		if (this.width !== width || this.height !== height) this.resizeTargets(gpu, true);

		const now = performance.now();
		if (this.resetPending && ![...this.passes.values()].some(({ compiling }) => compiling)) {
			this.resetPending = false;
			this.dirty = true;
			this.startTime = now;
			this.frameCount = 0;
			this.fps = 0;
			this.lastFrameTime = 0;
			this.movement.reset();
			this.resizeTargets(gpu, false);
			this.stats.clear();
		}
		const elapsed = (now - this.startTime) / 1000;
		const deltaTime = this.lastFrameTime > 0 ? (now - this.lastFrameTime) / 1000 : 0;
		this.lastFrameTime = now;
		this.frameCount += 1;
		if (deltaTime > 0) this.fps = this.fps * 0.9 + (1 / deltaTime) * 0.1;

		const values: Record<keyof typeof UNIFORM_INPUTS, number[]> = {
			uAspect: [width / height],
			uDate: dateUniform(new Date()),
			uDeltaTime: [deltaTime],
			uFrameCount: [this.frameCount],
			uFrameRate: [this.fps],
			uMouse: [this.mouseX * width, this.mouseY * height, this.isMouseDown ? 1 : 0],
			uMouseDrag: this.drag.uniform(width, height),
			uMouseMove: this.movement.uniform(1),
			uMouseWheel: [this.movement.wheel],
			uResolution: [width, height],
			uTime: [elapsed],
		};
		if (now - this.lastUniformReadoutTime >= UNIFORM_READOUT_INTERVAL_MS) {
			this.lastUniformReadoutTime = now;
			this.options.updateUniformValues({
				uAspect: values.uAspect[0].toFixed(2),
				uDate: values.uDate.slice(0, 3).map((part) => String(part).padStart(2, '0')).join('-'),
				uDeltaTime: `${(deltaTime * 1000).toFixed(2)}ms`,
				uFrameCount: this.frameCount.toString(),
				uFrameRate: `${this.fps.toFixed(1)} fps`,
				uMouse: values.uMouse.map((part) => part.toFixed(0)).join(', '),
				uMouseDrag: values.uMouseDrag.map((part) => part.toFixed(0)).join(', '),
				uMouseMove: values.uMouseMove.map((part) => part.toFixed(0)).join(', '),
				uMouseWheel: values.uMouseWheel[0].toFixed(2),
				uResolution: `${width} × ${height}`,
				uTime: `${elapsed.toFixed(2)}s`,
			});
		}

		const order = listUserBuffers(this.options.getBuffers()).map(({ id }) => id);
		const newChannelFrame = gpu.channels.uploadLiveFrames();
		const animated = order.length > 0 || this.options.isRecording() || !!this.passes.get('image')?.animated;
		const draws = this.dirty || this.movement.changed || newChannelFrame || this.frameCaptures.length > 0 || animated;
		if (draws) {
			this.dirty = false;
			const bytes = new ArrayBuffer(UNIFORM_NAMES.length * UNIFORM_STRIDE);
			UNIFORM_NAMES.forEach((name, index) => {
				const View = UNIFORM_INPUTS[name].type === 'i32' ? Int32Array : Float32Array;
				new View(bytes, index * UNIFORM_STRIDE, 4).set(values[name]);
			});
			gpu.device.queue.writeBuffer(gpu.uniforms, 0, bytes);
			this.draw(gpu, order);
			this.keyboard.endFrame();
			this.movement.endFrame();
			if (this.drag.endFrame()) this.dirty = true;
		}
		for (const capture of this.frameCaptures.splice(0)) capture();

		if (order.length > 0 && this.options.getBufferPreviewsEnabled() && now - this.lastThumbTime > THUMBNAIL_CAPTURE_INTERVAL_MS) {
			this.lastThumbTime = now;
			const buffers = order.slice(0, BUFFER_UNIFORM_NAMES.length).flatMap((id) => {
				const view = this.passes.get(id)?.targets?.[this.front].view;
				return view ? [{ id, view }] : [];
			});
			/** Rejects when the device goes away in the middle of a capture. */
			gpu.thumbnails.capture(buffers, width / height).then((thumbnails) => {
				if (thumbnails && this.gpu === gpu) this.options.updateThumbnails(thumbnails);
			}, () => {});
		}

		/** While the first compile runs there is no picture yet. */
		if (time !== undefined) this.stats.record(time, draws && !!this.passes.get('image')?.compiled, animated);
		this.animationId = requestAnimationFrame((next) => this.renderFrame(gpu, canvas, next));
	}

	/** Gives every user buffer textures of the canvas size, `preserve` scales what they hold into the new ones instead of clearing them. */
	private resizeTargets(gpu: Gpu, preserve: boolean): void {
		const { canvas } = this;
		if (!canvas) return;
		const resized = this.width !== canvas.width || this.height !== canvas.height;
		this.width = canvas.width;
		this.height = canvas.height;
		const encoder = gpu.device.createCommandEncoder();
		const replaced: GPUTexture[] = [];
		for (const [id, pass] of this.passes) {
			if (id === 'image' || (pass.targets && preserve && !resized)) continue;
			const previous = pass.targets;
			pass.targets = [this.createTarget(gpu, id), this.createTarget(gpu, id)];
			if (!previous) continue;
			if (preserve) gpu.blitter.blit(encoder, previous[this.front].view, pass.targets[this.front].view, BUFFER_FORMAT);
			replaced.push(previous[0].texture, previous[1].texture);
		}
		gpu.device.queue.submit([encoder.finish()]);
		for (const texture of replaced) texture.destroy();
		this.bindGroups = [];
	}

	private async start(canvas: HTMLCanvasElement): Promise<void> {
		if (!navigator.gpu) {
			this.options.updateError('This shader needs WebGPU, which this browser doesn\'t have or has turned off. Try an up-to-date Chrome or Edge.');
			return;
		}
		this.starting = true;
		const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
		const device = await adapter?.requestDevice({
			requiredFeatures: OPTIONAL_FEATURES.filter((feature) => adapter.features.has(feature)),
			/** The default stops at 8192 pixels, less than a large screen drawn at twice its size. */
			requiredLimits: { maxTextureDimension2D: adapter.limits.maxTextureDimension2D },
		});
		/** Unmounted meanwhile, `starting` may already belong to the next canvas. */
		if (this.canvas !== canvas) {
			device?.destroy();
			return;
		}
		this.starting = false;
		if (!device) {
			this.options.updateError('WebGPU found no graphics card it can use, turn on hardware acceleration in your browser settings to see the preview.');
			return;
		}

		const gpu = this.setup(device, canvas);
		this.gpu = gpu;
		/** No restart on its own: a shader slow enough to reset the GPU would reset it again in a loop. */
		void device.lost.then(() => {
			if (this.gpu !== gpu) return;
			this.release();
			this.options.updateError('The graphics card stopped, often because a frame takes too long to draw. Make the shader lighter and run it again.');
		});
		gpu.channels.sync();
		this.run();
		this.renderFrame(gpu, canvas);
	}

	private setup(device: GPUDevice, canvas: HTMLCanvasElement): Gpu {
		const context = canvas.getContext('webgpu')!;
		const format = navigator.gpu.getPreferredCanvasFormat();
		context.configure({ alphaMode: 'opaque', device, format });

		const visibility = GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT;
		const inputLayout = device.createBindGroupLayout({
			entries: BINDING_NAMES.map<GPUBindGroupLayoutEntry>((name, binding) => {
				if (name in UNIFORM_INPUTS) return { binding, buffer: {}, visibility };
				return name.endsWith('Sampler') ? { binding, sampler: {}, visibility } : { binding, texture: {}, visibility };
			}),
		});
		const outputLayout = device.createBindGroupLayout({ entries: [{ binding: 0, storageTexture: { format: BUFFER_FORMAT }, visibility: GPUShaderStage.COMPUTE }] });

		const empty = device.createTexture({ format: 'rgba8unorm', label: 'empty', size: [1, 1], usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
		device.queue.writeTexture({ texture: empty }, new Uint8Array([0, 0, 0, 255]), {}, [1, 1]);

		const blitter = new Blitter(device);
		return {
			blitter,
			channels: new ChannelSources(device, blitter, {
				getChannels: () => this.options.getChannels(),
				keyboard: this.keyboard,
				onChange: () => {
					this.bindGroups = [];
					this.dirty = true;
				},
				onWebcamError: () => this.options.onWebcamError(),
			}),
			computeLayout: device.createPipelineLayout({ bindGroupLayouts: [inputLayout, outputLayout] }),
			context,
			device,
			emptyView: empty.createView(),
			format,
			inputLayout,
			outputLayout,
			renderLayout: device.createPipelineLayout({ bindGroupLayouts: [inputLayout] }),
			thumbnails: new BufferThumbnails(device, blitter),
			uniforms: device.createBuffer({ label: 'inputs', size: UNIFORM_NAMES.length * UNIFORM_STRIDE, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM }),
			vertex: device.createShaderModule({ code: FULLSCREEN_VERTEX, label: 'fullscreen' }),
		};
	}
}

function listUserBuffers(buffers: ShaderBuffer[]): ShaderBuffer[] {
	return buffers.filter(({ id }) => id !== 'common' && id !== 'image');
}
