import { BUFFER_UNIFORM_NAMES, THUMB_MAX_SIZE } from '#features/shaders/model/shader-domain.js';
import type { Blitter } from './blitter.js';

const BYTES_PER_ROW = THUMB_MAX_SIZE * 4;
const FORMAT = 'rgba8unorm';

/** Tab previews of the buffers as blob URLs. Every buffer is drawn into its own row of one texture, read back without blocking the page. */
export class BufferThumbnails {
	private readonly atlas: GPUTexture;
	private readonly context = new OffscreenCanvas(1, 1).getContext('2d')!;
	private readonly readback: GPUBuffer;
	private destroyed = false;
	private pending = false;
	private readonly urls = new Map<string, string>();

	public constructor(private readonly device: GPUDevice, private readonly blitter: Blitter) {
		const rows = THUMB_MAX_SIZE * BUFFER_UNIFORM_NAMES.length;
		this.atlas = device.createTexture({ format: FORMAT, label: 'thumbnails', size: [THUMB_MAX_SIZE, rows], usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT });
		this.readback = device.createBuffer({ label: 'thumbnails', size: BYTES_PER_ROW * rows, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
	}

	/** @returns the previews by buffer id, or null while the previous capture is still running. */
	public async capture(buffers: { id: string; view: GPUTextureView }[], aspect: number): Promise<Record<string, string> | null> {
		if (this.pending) return null;
		this.pending = true;
		const width = aspect >= 1 ? THUMB_MAX_SIZE : Math.max(1, Math.round(THUMB_MAX_SIZE * aspect));
		const height = aspect >= 1 ? Math.max(1, Math.round(THUMB_MAX_SIZE / aspect)) : THUMB_MAX_SIZE;

		const encoder = this.device.createCommandEncoder();
		const target = this.atlas.createView();
		buffers.forEach(({ view }, row) => this.blitter.blit(encoder, view, target, FORMAT, [0, row * THUMB_MAX_SIZE, width, height]));
		encoder.copyTextureToBuffer({ texture: this.atlas }, { buffer: this.readback, bytesPerRow: BYTES_PER_ROW }, [THUMB_MAX_SIZE, THUMB_MAX_SIZE * buffers.length]);
		this.device.queue.submit([encoder.finish()]);
		await this.readback.mapAsync(GPUMapMode.READ);
		const pixels = new Uint8ClampedArray(this.readback.getMappedRange()).slice();
		this.readback.unmap();

		const { canvas } = this.context;
		canvas.width = width;
		canvas.height = height;
		/** `convertToBlob` snapshots the canvas when called, so one small canvas is reused for every row. */
		await Promise.all(buffers.map(async ({ id }, row) => {
			const start = row * THUMB_MAX_SIZE * BYTES_PER_ROW;
			this.context.putImageData(new ImageData(pixels.subarray(start, start + height * BYTES_PER_ROW), THUMB_MAX_SIZE, height), 0, 0);
			const blob = await canvas.convertToBlob({ quality: 0.8, type: 'image/jpeg' });
			if (this.destroyed) return;
			this.remove(id);
			this.urls.set(id, URL.createObjectURL(blob));
		}));
		this.pending = false;
		return Object.fromEntries(this.urls);
	}

	public destroy(): void {
		this.destroyed = true;
		for (const id of [...this.urls.keys()]) this.remove(id);
	}

	public remove(id: string): void {
		const url = this.urls.get(id);
		if (url) URL.revokeObjectURL(url);
		this.urls.delete(id);
	}
}
