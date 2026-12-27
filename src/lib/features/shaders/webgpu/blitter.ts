/** Full-screen triangle, `uv` goes from 0 to 1 starting at the top-left corner like every WebGPU texture. */
export const FULLSCREEN_VERTEX = `struct Vertex {
	@builtin(position) position: vec4f,
	@location(0) uv: vec2f,
}

@vertex fn fullscreen(@builtin(vertex_index) index: u32) -> Vertex {
	let uv = vec2f(vec2u((index << 1) & 2, index & 2));
	return Vertex(vec4f(uv.x * 2 - 1, 1 - uv.y * 2, 0, 1), uv);
}`;

const BLIT_CODE = `${FULLSCREEN_VERTEX}

@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var smooth_sampler: sampler;

@fragment fn blit(@location(0) uv: vec2f) -> @location(0) vec4f {
	return textureSampleLevel(source, smooth_sampler, uv, 0);
}`;

/** Draws a texture into another one of any size, the scaling copy WebGPU doesn't have. */
export class Blitter {
	private readonly module: GPUShaderModule;
	private readonly pipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
	private readonly sampler: GPUSampler;

	public constructor(private readonly device: GPUDevice) {
		this.module = device.createShaderModule({ code: BLIT_CODE, label: 'blit' });
		this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
	}

	/** @param viewport part of the target to fill as `[x, y, width, height]`, all of it by default. */
	public blit(encoder: GPUCommandEncoder, source: GPUTextureView, target: GPUTextureView, format: GPUTextureFormat, viewport?: [number, number, number, number]): void {
		let pipeline = this.pipelines.get(format);
		if (!pipeline) {
			pipeline = this.device.createRenderPipeline({
				fragment: { module: this.module, targets: [{ format }] },
				label: 'blit',
				layout: 'auto',
				vertex: { module: this.module },
			});
			this.pipelines.set(format, pipeline);
		}
		const pass = encoder.beginRenderPass({ colorAttachments: [{ loadOp: 'load', storeOp: 'store', view: target }] });
		pass.setPipeline(pipeline);
		pass.setBindGroup(0, this.device.createBindGroup({
			entries: [{ binding: 0, resource: source }, { binding: 1, resource: this.sampler }],
			layout: pipeline.getBindGroupLayout(0),
		}));
		if (viewport) pass.setViewport(...viewport, 0, 1);
		pass.draw(3);
		pass.end();
	}

	/** Fills every mip level of a texture from its first one, WebGPU has no `generateMipmap`. */
	public generateMips(encoder: GPUCommandEncoder, texture: GPUTexture): void {
		const level = (baseMipLevel: number) => texture.createView({ baseMipLevel, mipLevelCount: 1 });
		for (let mip = 1; mip < texture.mipLevelCount; mip += 1) this.blit(encoder, level(mip - 1), level(mip), texture.format);
	}
}
