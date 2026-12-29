import type { FrameStats } from '#features/shaders/canvas/frame-stats.js';
import { BUFFER_UNIFORM_NAMES } from '#features/shaders/model/shader-domain.js';

/** Every buffer, then the image. */
const MAX_PASSES = BUFFER_UNIFORM_NAMES.length + 1;
/** A start and an end of 8 bytes each. */
const BYTES_PER_PASS = 16;
/** Times come back a few frames late, this many can be on their way at once. */
const READBACKS = 4;

/** Times each pass of a frame with GPU timestamps, read back without waiting. A frame goes untimed while every buffer is being read. */
export class GpuPassTimer {
	private readonly free: GPUBuffer[];
	private ids: string[] = [];
	private readonly querySet: GPUQuerySet;
	private readonly resolved: GPUBuffer;
	private readback: GPUBuffer | undefined;

	public constructor(device: GPUDevice, private readonly stats: FrameStats) {
		const size = MAX_PASSES * BYTES_PER_PASS;
		this.querySet = device.createQuerySet({ count: MAX_PASSES * 2, type: 'timestamp' });
		this.resolved = device.createBuffer({ label: 'timestamps', size, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.QUERY_RESOLVE });
		this.free = Array.from({ length: READBACKS }, () => device.createBuffer({ label: 'timestamps', size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
	}

	public startFrame(): void {
		this.readback ??= this.free.pop();
		this.ids = [];
	}

	/** @returns where the pass writes its start and end. */
	public add(id: string): GPURenderPassTimestampWrites | undefined {
		if (!this.readback) return undefined;
		const index = this.ids.push(id) - 1;
		return { beginningOfPassWriteIndex: index * 2, endOfPassWriteIndex: index * 2 + 1, querySet: this.querySet };
	}

	/** Records the copy of this frame's times, before the commands are submitted. */
	public resolve(encoder: GPUCommandEncoder): void {
		if (!this.readback || this.ids.length === 0) return;
		encoder.resolveQuerySet(this.querySet, 0, this.ids.length * 2, this.resolved, 0);
		encoder.copyBufferToBuffer(this.resolved, 0, this.readback, 0, this.ids.length * BYTES_PER_PASS);
	}

	/** Hands the times to the statistics once the GPU is done with the submitted frame. */
	public read(): void {
		const { ids, readback } = this;
		if (!readback || ids.length === 0) return;
		this.readback = undefined;
		/** Rejects when the device is destroyed before the GPU answers. */
		readback.mapAsync(GPUMapMode.READ).then(() => {
			const stamps = new BigInt64Array(readback.getMappedRange());
			ids.forEach((id, index) => {
				/** Timestamps can go backwards when the GPU changes its clock. */
				const nanoseconds = Number(stamps[index * 2 + 1] - stamps[index * 2]);
				if (nanoseconds >= 0) this.stats.addPassTime(id, nanoseconds / 1e6);
			});
			readback.unmap();
			this.free.push(readback);
		}, () => {});
	}

	public destroy(): void {
		this.querySet.destroy();
		for (const buffer of [this.resolved, this.readback, ...this.free]) buffer?.destroy();
	}
}
