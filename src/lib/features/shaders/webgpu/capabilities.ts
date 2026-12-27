/** Lists of the WebGPU and WGSL editor's drafts of December 21, 2026 (gpuweb/gpuweb@865201d), newer than the types of TypeScript 7.1. */

export interface Capability {
	description: string;
	name: string;
}

export const FEATURE_GROUPS: readonly { features: readonly Capability[]; title: string }[] = [
	{
		features: [
			{ description: 'Gives the full WebGPU, as opposed to the reduced version made for older graphics cards.', name: 'core-features-and-limits' },
		],
		title: 'Base',
	},
	{
		features: [
			{ description: 'Computes with 16-bit floats, which take half the memory and run faster on many GPUs.', name: 'shader-f16' },
			{ description: 'Lets neighboring shader invocations share values directly, which speeds up sums, sorting and blurs.', name: 'subgroups' },
			{ description: 'Chooses how many invocations work together in a subgroup.', name: 'subgroup-size-control' },
			{ description: 'Keeps the smallest or largest 64-bit value from many invocations, for drawing triangles or points in a compute shader.', name: 'atomic-vec2u-min-max' },
			{ description: 'Tells a fragment shader which triangle it is drawing.', name: 'primitive-index' },
			{ description: 'Cuts geometry along custom planes from the vertex shader.', name: 'clip-distances' },
			{ description: 'Blends two colors from one fragment shader, for example to render sharp text.', name: 'dual-source-blending' },
		],
		title: 'Shaders',
	},
	{
		features: [
			{ description: 'Smoothly samples textures stored with 32-bit floats.', name: 'float32-filterable' },
			{ description: 'Blends colors into textures stored with 32-bit floats.', name: 'float32-blendable' },
			{ description: 'Draws into a compact HDR format that takes 4 bytes per pixel.', name: 'rg11b10ufloat-renderable' },
			{ description: 'Lets compute shaders write straight to the format most screens use.', name: 'bgra8unorm-storage' },
			{ description: 'Adds 16-bit normalized formats, and lets shaders draw and write to many more small formats.', name: 'texture-formats-tier1' },
			{ description: 'Lets a compute shader read and write the same texture in common formats.', name: 'texture-formats-tier2' },
			{ description: 'Swaps or replaces the color channels of a texture when a shader reads it.', name: 'texture-component-swizzle' },
			{ description: 'Stores 32-bit depth and a stencil mask in one texture.', name: 'depth32float-stencil8' },
		],
		title: 'Textures',
	},
	{
		features: [
			{ description: 'Loads BC compressed textures, the usual formats on desktop.', name: 'texture-compression-bc' },
			{ description: 'Uses BC compression for 3D textures.', name: 'texture-compression-bc-sliced-3d' },
			{ description: 'Loads ETC2 compressed textures, common on phones.', name: 'texture-compression-etc2' },
			{ description: 'Loads ASTC compressed textures, the best quality for their size on recent phones.', name: 'texture-compression-astc' },
			{ description: 'Uses ASTC compression for 3D textures.', name: 'texture-compression-astc-sliced-3d' },
			{ description: 'Accepts compressed textures of any size, not only multiples of the compression block.', name: 'texture-compression-unaligned' },
		],
		title: 'Compressed textures',
	},
	{
		features: [
			{ description: 'Measures how long the GPU spends on each pass.', name: 'timestamp-query' },
			{ description: 'Lets the GPU choose the first instance of the draws it prepares itself.', name: 'indirect-first-instance' },
			{ description: 'Keeps geometry outside the depth range instead of cutting it, useful for shadows.', name: 'depth-clip-control' },
		],
		title: 'Drawing and measuring',
	},
];

export const LANGUAGE_FEATURES: readonly Capability[] = [
	{ description: 'Reads storage textures, not only writes them.', name: 'readonly_and_readwrite_storage_textures' },
	{ description: 'Multiplies and adds small integers packed four by four, handy for machine learning.', name: 'packed_4x8_integer_dot_product' },
	{ description: 'Passes pointers to any memory, or to one part of a value, to your own functions.', name: 'unrestricted_pointer_parameters' },
	{ description: 'Writes `p.x` instead of `(*p).x` when `p` is a pointer.', name: 'pointer_composite_access' },
	{ description: 'Lays out uniform buffers like storage buffers, without extra padding.', name: 'uniform_buffer_standard_layout' },
	{ description: 'Gives the number of each subgroup in a workgroup.', name: 'subgroup_id' },
	{ description: 'Allows subgroup functions in more branches, as long as the whole subgroup takes the same one.', name: 'subgroup_uniformity' },
	{ description: 'Stores a texture or a sampler in a `let`.', name: 'texture_and_sampler_let' },
	{ description: 'Writes to many more texture formats.', name: 'texture_formats_tier1' },
	{ description: 'Gives the position of a compute invocation as one number.', name: 'linear_indexing' },
	{ description: 'Reads small values sent with the draw command, without a buffer.', name: 'immediate_address_space' },
	{ description: 'Promises that a shader only moves depth one way, so the GPU can still skip hidden pixels.', name: 'fragment_depth' },
	{ description: 'Reads one buffer as several types.', name: 'buffer_view' },
	{ description: 'Sets several components at once, like `v.xz = vec2f(1, 2)`.', name: 'swizzle_assignment' },
	{ description: 'Keeps the smallest or largest 64-bit value from many invocations.', name: 'atomic_vec2u_min_max' },
];

export interface Limit {
	bytes?: boolean;
	/** Value every WebGPU device offers at least. */
	default: number;
	label: string;
	name: string;
}

/** The limits a shader is most likely to hit, the spec has 36. */
export const LIMITS: readonly Limit[] = [
	{ default: 8192, label: 'Width and height of a 2D texture', name: 'maxTextureDimension2D' },
	{ default: 2048, label: 'Sides of a 3D texture', name: 'maxTextureDimension3D' },
	{ default: 256, label: 'Layers in a texture array', name: 'maxTextureArrayLayers' },
	{ default: 16, label: 'Textures a shader can sample', name: 'maxSampledTexturesPerShaderStage' },
	{ default: 16, label: 'Samplers per shader', name: 'maxSamplersPerShaderStage' },
	{ default: 4, label: 'Storage textures per shader', name: 'maxStorageTexturesPerShaderStage' },
	{ default: 12, label: 'Uniform buffers per shader', name: 'maxUniformBuffersPerShaderStage' },
	{ default: 8, label: 'Storage buffers per shader', name: 'maxStorageBuffersPerShaderStage' },
	{ bytes: true, default: 65_536, label: 'Size of a uniform buffer', name: 'maxUniformBufferBindingSize' },
	{ bytes: true, default: 134_217_728, label: 'Size of a storage buffer', name: 'maxStorageBufferBindingSize' },
	{ bytes: true, default: 268_435_456, label: 'Size of any buffer', name: 'maxBufferSize' },
	{ default: 4, label: 'Bind groups', name: 'maxBindGroups' },
	{ default: 8, label: 'Color outputs of a render pass', name: 'maxColorAttachments' },
	{ bytes: true, default: 64, label: 'Immediate data sent with a draw', name: 'maxImmediateSize' },
	{ default: 256, label: 'Compute invocations per workgroup', name: 'maxComputeInvocationsPerWorkgroup' },
	{ bytes: true, default: 16_384, label: 'Memory shared by a workgroup', name: 'maxComputeWorkgroupStorageSize' },
	{ default: 65_535, label: 'Workgroups on each axis of a dispatch', name: 'maxComputeWorkgroupsPerDimension' },
];

export type WebGpuReport =
	| { status: 'checking' | 'insecure' | 'no-adapter' | 'unsupported' }
	| { adapter: GPUAdapter; languageFeatures: ReadonlySet<string>; status: 'ready' };

/** Asks the browser what it supports, no device is opened and nothing is sent anywhere. */
export async function readWebGpuReport(): Promise<WebGpuReport> {
	if (!isSecureContext) return { status: 'insecure' };
	if (!navigator.gpu) return { status: 'unsupported' };
	const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
	return adapter ? { adapter, languageFeatures: navigator.gpu.wgslLanguageFeatures, status: 'ready' } : { status: 'no-adapter' };
}
