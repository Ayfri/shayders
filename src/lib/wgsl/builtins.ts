import type { TypeDomain } from '#lib/wgsl/types.js';

export interface WgslDoc {
	description: string;
	/** Name of the `enable` directive the function needs, on a GPU that supports it. */
	enable?: string;
	example?: string;
	/** WGSL language feature it belongs to. It needs no directive, but older browsers don't have it. */
	feature?: string;
	/** Overloads separated by `\n`. Every `i32` a texture function asks for can also be a `u32`. */
	signature: string;
	/** What the `T` of the signature stands for. */
	type?: TypeDomain;
}

interface SamplingShape {
	/** Every overload also exists with a last argument that shifts the read by whole texels, except on cubes. */
	after?: string;
	before?: string;
	result: string;
	sampler?: string;
}

const COLOR_TEXTURES = ['1d', '2d', '2d_array', '3d', 'cube', 'cube_array'];
const DEPTH_TEXTURES = ['depth_2d', 'depth_2d_array', 'depth_cube', 'depth_cube_array'];

/** Overloads of a sampling function for each kind of texture, `component` is the `<f32>` of the color ones. */
function sampling(name: string, kinds: string[], { after = '', before = '', result, sampler = 'sampler' }: SamplingShape, component = ''): string[] {
	return kinds.flatMap((kind) => {
		const size = /3d|cube/.test(kind) ? 3 : kind === '1d' ? 1 : 2;
		const layer = kind.endsWith('_array') ? ', array_index: i32' : '';
		const coords = size === 1 ? 'f32' : `vec${size}f`;
		const call = `fn ${name}(${before}t: texture_${kind}${component}, s: ${sampler}, coords: ${coords}${layer}${after.replaceAll('vecNf', coords)}`;
		return [`${call}) -> ${result}`, ...(size === 1 || kind.includes('cube') ? [] : [`${call}, offset: vec${size}i) -> ${result}`])];
	});
}

const COMPARE: SamplingShape = { after: ', depth_ref: f32', result: 'f32', sampler: 'sampler_comparison' };
const SAMPLING = {
	textureGather: [
		...sampling('textureGather', ['2d', '2d_array', 'cube', 'cube_array'], { before: 'component: i32, ', result: 'vec4<T>' }, '<T>'),
		...sampling('textureGather', DEPTH_TEXTURES, { result: 'vec4f' }),
	].join('\n'),
	textureGatherCompare: sampling('textureGatherCompare', DEPTH_TEXTURES, { ...COMPARE, result: 'vec4f' }).join('\n'),
	textureSample: [...sampling('textureSample', COLOR_TEXTURES, { result: 'vec4f' }, '<f32>'), ...sampling('textureSample', DEPTH_TEXTURES, { result: 'f32' })].join('\n'),
	textureSampleBias: sampling('textureSampleBias', COLOR_TEXTURES.slice(1), { after: ', bias: f32', result: 'vec4f' }, '<f32>').join('\n'),
	textureSampleCompare: sampling('textureSampleCompare', DEPTH_TEXTURES, COMPARE).join('\n'),
	textureSampleCompareLevel: sampling('textureSampleCompareLevel', DEPTH_TEXTURES, COMPARE).join('\n'),
	textureSampleGrad: sampling('textureSampleGrad', COLOR_TEXTURES.slice(1), { after: ', ddx: vecNf, ddy: vecNf', result: 'vec4f' }, '<f32>').join('\n'),
	textureSampleLevel: [
		...sampling('textureSampleLevel', COLOR_TEXTURES, { after: ', level: f32', result: 'vec4f' }, '<f32>'),
		...sampling('textureSampleLevel', DEPTH_TEXTURES, { after: ', level: i32', result: 'f32' }),
	].join('\n'),
} as const;

/** Functions grouped by what they do, in the order the Built-ins panel lists them. */
export const BUILTIN_CATEGORIES = [
	{ label: 'Logic', names: ['select', 'all', 'any'] },
	{ label: 'Angles', names: ['radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh'] },
	{ label: 'Powers', names: ['pow', 'exp', 'log', 'exp2', 'log2', 'sqrt', 'inverseSqrt'] },
	{ label: 'Rounding and limits', names: ['abs', 'sign', 'floor', 'ceil', 'trunc', 'round', 'fract', 'modf', 'min', 'max', 'clamp', 'saturate', 'fma', 'quantizeToF16'] },
	{ label: 'Blending', names: ['mix', 'step', 'smoothstep'] },
	{ label: 'Vectors', names: ['length', 'distance', 'dot', 'cross', 'normalize', 'faceForward', 'reflect', 'refract'] },
	{ label: 'Matrices', names: ['transpose', 'determinant'] },
	{ label: 'Textures', names: ['textureSample', 'textureLoad', 'textureStore', 'textureDimensions', 'textureSampleLevel', 'textureSampleBias', 'textureSampleGrad', 'textureSampleBaseClampToEdge', 'textureSampleCompare', 'textureSampleCompareLevel', 'textureGather', 'textureGatherCompare', 'textureNumLayers', 'textureNumLevels', 'textureNumSamples'] },
	{ label: 'Pixel derivatives', names: ['dpdx', 'dpdy', 'fwidth', 'dpdxCoarse', 'dpdyCoarse', 'fwidthCoarse', 'dpdxFine', 'dpdyFine', 'fwidthFine'] },
	{ label: 'Bits', names: ['bitcast', 'countOneBits', 'countLeadingZeros', 'countTrailingZeros', 'firstLeadingBit', 'firstTrailingBit', 'extractBits', 'insertBits', 'reverseBits', 'frexp', 'ldexp', 'dot4U8Packed', 'dot4I8Packed'] },
	{ label: 'Packing', names: ['pack4x8snorm', 'pack4x8unorm', 'pack4xI8', 'pack4xU8', 'pack4xI8Clamp', 'pack4xU8Clamp', 'pack2x16snorm', 'pack2x16unorm', 'pack2x16float', 'unpack4x8snorm', 'unpack4x8unorm', 'unpack4xI8', 'unpack4xU8', 'unpack2x16snorm', 'unpack2x16unorm', 'unpack2x16float'] },
	{ label: 'Arrays and memory', names: ['arrayLength', 'workgroupUniformLoad', 'bufferView', 'bufferArrayView', 'bufferLength'] },
	{ label: 'Atomics', names: ['atomicLoad', 'atomicStore', 'atomicAdd', 'atomicSub', 'atomicMax', 'atomicMin', 'atomicAnd', 'atomicOr', 'atomicXor', 'atomicExchange', 'atomicCompareExchangeWeak', 'atomicStoreMin', 'atomicStoreMax'] },
	{ label: 'Barriers', names: ['workgroupBarrier', 'storageBarrier', 'textureBarrier'] },
	{ label: 'Subgroups', names: ['subgroupAdd', 'subgroupExclusiveAdd', 'subgroupInclusiveAdd', 'subgroupAll', 'subgroupAnd', 'subgroupAny', 'subgroupBallot', 'subgroupBroadcast', 'subgroupBroadcastFirst', 'subgroupElect', 'subgroupMax', 'subgroupMin', 'subgroupMul', 'subgroupExclusiveMul', 'subgroupInclusiveMul', 'subgroupOr', 'subgroupShuffle', 'subgroupShuffleDown', 'subgroupShuffleUp', 'subgroupShuffleXor', 'subgroupXor', 'quadBroadcast', 'quadSwapDiagonal', 'quadSwapX', 'quadSwapY'] },
] as const;

/** Every built-in function of the WGSL editor's draft of December 21, 2026 (gpuweb/gpuweb@865201d). */
export const BUILTIN_FUNCTIONS: Readonly<Record<string, WgslDoc>> = {
	select: { example: 'let color = select(bottomColor, topColor, uv.y < 0.5);  // no branch, both values are computed', signature: 'fn select(falseValue: T, trueValue: T, condition: bool) -> T\nfn select(falseValue: vecN<T>, trueValue: vecN<T>, condition: vecN<bool>) -> vecN<T>', description: 'Returns `trueValue` when `condition` is true, `falseValue` otherwise. The false value comes first, and both sides are always computed.' },
	all: { signature: 'fn all(v: vecN<bool>) -> bool\nfn all(v: bool) -> bool', description: 'True when every component is true.' },
	any: { signature: 'fn any(v: vecN<bool>) -> bool\nfn any(v: bool) -> bool', description: 'True when at least one component is true.' },
	radians: { signature: 'fn radians(degrees: T) -> T', type: 'float', description: 'Turns degrees into radians.' },
	degrees: { signature: 'fn degrees(radians: T) -> T', type: 'float', description: 'Turns radians into degrees.' },
	sin: { example: 'let wave = 0.5 + 0.5 * sin(uTime);  // goes back and forth between 0 and 1', signature: 'fn sin(x: T) -> T', type: 'float', description: 'Sine of an angle in radians, between -1 and 1.' },
	cos: { example: 'let rainbow = 0.5 + 0.5 * cos(uTime + uv.xyx + vec3f(0, 2, 4));', signature: 'fn cos(x: T) -> T', type: 'float', description: 'Cosine of an angle in radians.' },
	tan: { signature: 'fn tan(x: T) -> T', type: 'float', description: 'Tangent of an angle in radians.' },
	asin: { signature: 'fn asin(x: T) -> T', type: 'float', description: 'Arc sine in radians.' },
	acos: { signature: 'fn acos(x: T) -> T', type: 'float', description: 'Arc cosine in radians.' },
	atan: { signature: 'fn atan(x: T) -> T', type: 'float', description: 'Arc tangent in radians, between -π/2 and π/2.' },
	atan2: { example: 'let angle = atan2(uv.y, uv.x);  // angle around the center', signature: 'fn atan2(y: T, x: T) -> T', type: 'float', description: 'Angle of the point `(x, y)` in radians, between -π and π. This is the two-argument `atan` of GLSL.' },
	sinh: { signature: 'fn sinh(a: T) -> T', type: 'float', description: 'Hyperbolic sine.' },
	cosh: { signature: 'fn cosh(a: T) -> T', type: 'float', description: 'Hyperbolic cosine.' },
	tanh: { signature: 'fn tanh(a: T) -> T', type: 'float', description: 'Hyperbolic tangent, squeezes any number between -1 and 1.' },
	asinh: { signature: 'fn asinh(y: T) -> T', type: 'float', description: 'Inverse hyperbolic sine.' },
	acosh: { signature: 'fn acosh(x: T) -> T', type: 'float', description: 'Inverse hyperbolic cosine.' },
	atanh: { signature: 'fn atanh(t: T) -> T', type: 'float', description: 'Inverse hyperbolic tangent.' },
	pow: { example: 'let corrected = pow(col, vec3f(1.0 / 2.2));  // gamma correction', signature: 'fn pow(base: T, exponent: T) -> T', type: 'float', description: '`base` to the power `exponent`. The base can\'t be negative.' },
	exp: { example: 'let fog = exp(-d * 0.1);  // fades with distance', signature: 'fn exp(x: T) -> T', type: 'float', description: 'e to the power of the value.' },
	log: { signature: 'fn log(x: T) -> T', type: 'float', description: 'Natural logarithm.' },
	exp2: { signature: 'fn exp2(x: T) -> T', type: 'float', description: '2 to the power of the value.' },
	log2: { signature: 'fn log2(x: T) -> T', type: 'float', description: 'Base-2 logarithm.' },
	sqrt: { signature: 'fn sqrt(x: T) -> T', type: 'float', description: 'Square root.' },
	inverseSqrt: { signature: 'fn inverseSqrt(x: T) -> T', type: 'float', description: '1 divided by the square root.' },
	abs: { example: 'let d = abs(p.x) - 0.5;  // mirrors the shape around the vertical axis', signature: 'fn abs(x: T ) -> T', type: 'number', description: 'Absolute value.' },
	sign: { signature: 'fn sign(x: T) -> T', type: 'signed', description: '-1, 0 or 1 depending on the sign.' },
	floor: { example: 'let cell = floor(uv * 10.0);  // which cell of a 10×10 grid', signature: 'fn floor(x: T) -> T', type: 'float', description: 'Rounds down to a whole number.' },
	ceil: { signature: 'fn ceil(x: T) -> T', type: 'float', description: 'Rounds up to the next whole number.' },
	trunc: { signature: 'fn trunc(x: T) -> T', type: 'float', description: 'Drops the decimals, rounding toward zero.' },
	round: { signature: 'fn round(x: T) -> T', type: 'float', description: 'Rounds to the nearest whole number, halves go to the even one.' },
	fract: { example: 'let tile = fract(uv * 10.0);  // position inside each grid cell', signature: 'fn fract(x: T) -> T', type: 'float', description: 'Decimal part, `x - floor(x)`. Repeats space in tiles of 1.' },
	modf: { signature: 'fn modf(x: T) -> __modf_result<T>', type: 'float', description: 'Splits a number into its decimal and whole parts, read them with `.fract` and `.whole`.' },
	min: { example: 'let d = min(sphere, box);  // merges two shapes', signature: 'fn min(a: T, b: T) -> T', type: 'number', description: 'Smaller of the two values.' },
	max: { example: 'let light = max(dot(normal, lightDir), 0.0);', signature: 'fn max(a: T, b: T) -> T', type: 'number', description: 'Larger of the two values.' },
	clamp: { example: 'let color = clamp(col, vec3f(0), vec3f(1));', signature: 'fn clamp(x: T, low: T, high: T) -> T', type: 'number', description: 'Keeps the value between `low` and `high`.' },
	saturate: { example: 'let color = saturate(col);', signature: 'fn saturate(x: T) -> T', type: 'float', description: 'Keeps the value between 0 and 1.' },
	fma: { signature: 'fn fma(a: T, b: T, c: T) -> T', type: 'float', description: 'Computes `a * b + c`, in one step on GPUs that support it.' },
	quantizeToF16: { signature: 'fn quantizeToF16(x: T) -> T', type: 'float', description: 'Rounds a 32-bit float to what a 16-bit float can store.' },
	mix: { example: 'let sky = mix(topColor, bottomColor, uv.y);', signature: 'fn mix(from: T, to: T, amount: T) -> T\nfn mix(from: T2, to: T2, amount: T) -> T2', type: 'float', description: 'Blends `from` into `to`, `amount` goes from 0 to 1.' },
	step: { example: 'let inside = step(length(uv), 0.5);  // sharp disc', signature: 'fn step(edge: T, x: T) -> T', type: 'float', description: '0 when `x` is below `edge`, 1 otherwise.' },
	smoothstep: { example: 'let disc = 1.0 - smoothstep(0.49, 0.5, length(uv));  // disc with soft edges', signature: 'fn smoothstep(edge0: T, edge1: T, x: T) -> T', type: 'float', description: 'Smooth ramp from 0 to 1 while `x` goes from `edge0` to `edge1`. Swapped edges give the opposite ramp.' },
	length: { example: 'let d = length(p) - radius;  // distance to a sphere', signature: 'fn length(v: T) -> S', type: 'float', description: 'Length of a vector, or absolute value of a number.' },
	distance: { signature: 'fn distance(a: T, b: T) -> S', type: 'float', description: 'Distance between two points, same as `length(a - b)`.' },
	dot: { example: 'let light = max(dot(normal, lightDir), 0.0);', signature: 'fn dot(a: vecN<T>, b: vecN<T>) -> T', type: 'numberScalar', description: 'Dot product: how much two vectors point the same way.' },
	cross: { signature: 'fn cross(a: vec3<T>, b: vec3<T>) -> vec3<T>', type: 'floatScalar', description: 'Vector perpendicular to `a` and `b`.' },
	normalize: { example: 'let rayDir = normalize(vec3f(uv, 1.0));', signature: 'fn normalize(v: vecN<T> ) -> vecN<T>', type: 'floatScalar', description: 'Same direction with a length of 1.' },
	faceForward: { signature: 'fn faceForward(normal: T, incident: T, reference: T) -> T', type: 'floatVector', description: 'Returns `normal`, flipped when `incident` and `reference` point the same way.' },
	reflect: { example: 'let bounce = reflect(rayDir, normal);', signature: 'fn reflect(incident: T, normal: T) -> T', type: 'floatVector', description: 'Bounces the direction `incident` off a surface of normal `normal`.' },
	refract: { signature: 'fn refract(incident: T, normal: T, ratio: S) -> T', type: 'floatVector', description: 'Bends the direction `incident` through a surface of normal `normal`, `ratio` divides the two refraction indices.' },
	transpose: { signature: 'fn transpose(m: matRxC<T>) -> matCxR<T>', type: 'floatScalar', description: 'Swaps the rows and columns of a matrix.' },
	determinant: { signature: 'fn determinant(m: matCxC<T>) -> T', type: 'floatScalar', description: 'Determinant of a square matrix.' },
	textureSample: { signature: SAMPLING.textureSample, description: 'Reads a texture with filtering, `coords` go from 0 to 1 starting at the top-left. Fragment shaders only, and never inside a branch that depends on the pixel.' },
	textureLoad: { signature: 'fn textureLoad(t: texture_1d<T>, coords: i32, level: i32) -> vec4<T>\nfn textureLoad(t: texture_2d<T>, coords: vec2i, level: i32) -> vec4<T>\nfn textureLoad(t: texture_2d_array<T>, coords: vec2i, array_index: i32, level: i32) -> vec4<T>\nfn textureLoad(t: texture_3d<T>, coords: vec3i, level: i32) -> vec4<T>\nfn textureLoad(t: texture_multisampled_2d<T>, coords: vec2i, sample_index: i32) -> vec4<T>\nfn textureLoad(t: texture_depth_2d, coords: vec2i, level: i32) -> f32\nfn textureLoad(t: texture_depth_2d_array, coords: vec2i, array_index: i32, level: i32) -> f32\nfn textureLoad(t: texture_depth_multisampled_2d, coords: vec2i, sample_index: i32) -> f32\nfn textureLoad(t: texture_external, coords: vec2i) -> vec4f\nfn textureLoad(t: texture_storage_1d<F, AM>, coords: i32) -> vec4<CF>\nfn textureLoad(t: texture_storage_2d<F, AM>, coords: vec2i) -> vec4<CF>\nfn textureLoad(t: texture_storage_2d_array<F, AM>, coords: vec2i, array_index: i32) -> vec4<CF>\nfn textureLoad(t: texture_storage_3d<F, AM>, coords: vec3i) -> vec4<CF>', description: 'Reads one exact texel, without a sampler. Works in fragment and compute shaders.' },
	textureStore: { signature: 'fn textureStore(t: texture_storage_1d<F, AM>, coords: i32, value: vec4<CF>)\nfn textureStore(t: texture_storage_2d<F, AM>, coords: vec2i, value: vec4<CF>)\nfn textureStore(t: texture_storage_2d_array<F, AM>, coords: vec2i, array_index: i32, value: vec4<CF>)\nfn textureStore(t: texture_storage_3d<F, AM>, coords: vec3i, value: vec4<CF>)', description: 'Writes one texel. In a compute buffer, `textureStore(uOutput, id.xy, color)` sets a pixel, writes outside the texture are ignored.' },
	textureDimensions: { signature: 'fn textureDimensions(t: texture_1d<T>) -> u32\nfn textureDimensions(t: texture_1d<T>, level: i32) -> u32\nfn textureDimensions(t: texture_2d<T>) -> vec2u\nfn textureDimensions(t: texture_2d<T>, level: i32) -> vec2u\nfn textureDimensions(t: texture_3d<T>) -> vec3u\nfn textureDimensions(t: texture_3d<T>, level: i32) -> vec3u', description: 'Size in texels of any kind of texture, of one mip level when `level` is given.' },
	textureSampleLevel: { signature: SAMPLING.textureSampleLevel, description: 'Reads a texture with filtering at a given mip level. Works in compute shaders and inside any branch.' },
	textureSampleBias: { signature: SAMPLING.textureSampleBias, description: 'Like `textureSample`, with a sharper or blurrier mip level.' },
	textureSampleGrad: { signature: SAMPLING.textureSampleGrad, description: 'Like `textureSample`, with the derivatives given by hand.' },
	textureSampleBaseClampToEdge: { signature: 'fn textureSampleBaseClampToEdge(t: texture_2d<f32>, s: sampler, coords: vec2f) -> vec4f\nfn textureSampleBaseClampToEdge(t: texture_external, s: sampler, coords: vec2f) -> vec4f', description: 'Samples mip level 0 with coordinates kept half a texel away from the edges.' },
	textureSampleCompare: { signature: SAMPLING.textureSampleCompare, description: 'Samples a depth texture and compares it with a reference.' },
	textureSampleCompareLevel: { signature: SAMPLING.textureSampleCompareLevel, description: 'Like `textureSampleCompare`, always on mip level 0, so it works in any shader stage.' },
	textureGather: { signature: SAMPLING.textureGather, description: 'Reads one channel of the four texels a bilinear sample would blend.' },
	textureGatherCompare: { signature: SAMPLING.textureGatherCompare, description: 'Compares the four nearest depth texels with a reference.' },
	textureNumLayers: { signature: 'fn textureNumLayers(t: texture_2d_array<T>) -> u32', description: 'Number of layers of an array texture.' },
	textureNumLevels: { signature: 'fn textureNumLevels(t: texture_2d<T>) -> u32', description: 'Number of mip levels.' },
	textureNumSamples: { signature: 'fn textureNumSamples(t: texture_multisampled_2d<T>) -> u32', description: 'Number of samples per texel of a multisampled texture.' },
	dpdx: { signature: 'fn dpdx(x: T) -> T', type: 'float', description: 'How much a value changes to the next pixel on the right.' },
	dpdy: { signature: 'fn dpdy(x: T) -> T', type: 'float', description: 'How much a value changes to the next pixel below, y goes down in WebGPU.' },
	fwidth: { example: 'let alpha = 1.0 - smoothstep(-fwidth(d), fwidth(d), d);  // smooth edges at any zoom', signature: 'fn fwidth(x: T) -> T', type: 'float', description: 'Total change of a value between neighboring pixels, `abs(dpdx(x)) + abs(dpdy(x))`. Good for smooth edges.' },
	dpdxCoarse: { signature: 'fn dpdxCoarse(x: T) -> T', type: 'float', description: 'Like `dpdx`, computed once for each block of 2 by 2 pixels.' },
	dpdyCoarse: { signature: 'fn dpdyCoarse(x: T) -> T', type: 'float', description: 'Like `dpdy`, computed once for each block of 2 by 2 pixels.' },
	fwidthCoarse: { signature: 'fn fwidthCoarse(x: T) -> T', type: 'float', description: 'Like `fwidth`, from the coarse derivatives.' },
	dpdxFine: { signature: 'fn dpdxFine(x: T) -> T', type: 'float', description: 'Like `dpdx`, computed for each row of the 2 by 2 block.' },
	dpdyFine: { signature: 'fn dpdyFine(x: T) -> T', type: 'float', description: 'Like `dpdy`, computed for each column of the 2 by 2 block.' },
	fwidthFine: { signature: 'fn fwidthFine(x: T) -> T', type: 'float', description: 'Like `fwidth`, from the fine derivatives.' },
	bitcast: { signature: 'fn bitcast<T>(x: S) -> T', description: 'Reads the bits of a value as another type, without converting it.' },
	countOneBits: { signature: 'fn countOneBits(x: T) -> T', type: 'int', description: 'Number of bits set to 1.' },
	countLeadingZeros: { signature: 'fn countLeadingZeros(x: T) -> T', type: 'int', description: 'Number of zero bits before the first 1, from the highest bit.' },
	countTrailingZeros: { signature: 'fn countTrailingZeros(x: T) -> T', type: 'int', description: 'Number of zero bits after the last 1, from the lowest bit.' },
	firstLeadingBit: { signature: 'fn firstLeadingBit(x: T) -> T', type: 'int', description: 'Position of the highest significant bit, -1 when there is none.' },
	firstTrailingBit: { signature: 'fn firstTrailingBit(x: T) -> T', type: 'int', description: 'Position of the lowest bit set to 1, -1 when there is none.' },
	extractBits: { signature: 'fn extractBits(x: T, offset: u32, count: u32) -> T', type: 'int', description: 'Reads `count` bits starting at bit `offset`.' },
	insertBits: { signature: 'fn insertBits(x: T, newBits: T, offset: u32, count: u32) -> T', type: 'int', description: 'Replaces `count` bits starting at bit `offset` with the low bits of `newBits`.' },
	reverseBits: { signature: 'fn reverseBits(x: T) -> T', type: 'int', description: 'Reverses the order of the bits.' },
	frexp: { signature: 'fn frexp(x: T) -> __frexp_result<T>', type: 'float', description: 'Splits a number into a fraction and a power of two, read them with `.fract` and `.exp`.' },
	ldexp: { signature: 'fn ldexp(x: T, exponent: I) -> T', type: 'float', description: 'Computes `x * 2^exponent`.' },
	dot4U8Packed: { signature: 'fn dot4U8Packed(a: u32, b: u32) -> u32', description: 'Dot product of two vectors of four 8-bit unsigned integers packed in `u32` values.', feature: 'packed_4x8_integer_dot_product' },
	dot4I8Packed: { signature: 'fn dot4I8Packed(a: u32, b: u32) -> i32', description: 'Dot product of two vectors of four 8-bit signed integers packed in `u32` values.', feature: 'packed_4x8_integer_dot_product' },
	pack4x8snorm: { signature: 'fn pack4x8snorm(x: vec4f) -> u32', description: 'Packs four numbers from -1 to 1 into a `u32`, 8 bits each.' },
	pack4x8unorm: { signature: 'fn pack4x8unorm(x: vec4f) -> u32', description: 'Packs four numbers from 0 to 1 into a `u32`, 8 bits each. Good for storing a color.' },
	pack4xI8: { signature: 'fn pack4xI8(x: vec4i) -> u32', description: 'Packs the low 8 bits of four signed integers into a `u32`.', feature: 'packed_4x8_integer_dot_product' },
	pack4xU8: { signature: 'fn pack4xU8(x: vec4u) -> u32', description: 'Packs the low 8 bits of four unsigned integers into a `u32`.', feature: 'packed_4x8_integer_dot_product' },
	pack4xI8Clamp: { signature: 'fn pack4xI8Clamp(x: vec4i) -> u32', description: 'Packs four signed integers into a `u32`, kept between -128 and 127.', feature: 'packed_4x8_integer_dot_product' },
	pack4xU8Clamp: { signature: 'fn pack4xU8Clamp(x: vec4u) -> u32', description: 'Packs four unsigned integers into a `u32`, kept between 0 and 255.', feature: 'packed_4x8_integer_dot_product' },
	pack2x16snorm: { signature: 'fn pack2x16snorm(x: vec2f) -> u32', description: 'Packs two numbers from -1 to 1 into a `u32`, 16 bits each.' },
	pack2x16unorm: { signature: 'fn pack2x16unorm(x: vec2f) -> u32', description: 'Packs two numbers from 0 to 1 into a `u32`, 16 bits each.' },
	pack2x16float: { signature: 'fn pack2x16float(x: vec2f) -> u32', description: 'Packs two numbers into a `u32` as 16-bit floats.' },
	unpack4x8snorm: { signature: 'fn unpack4x8snorm(x: u32) -> vec4f', description: 'Reads four numbers from -1 to 1 out of a `u32`.' },
	unpack4x8unorm: { signature: 'fn unpack4x8unorm(x: u32) -> vec4f', description: 'Reads four numbers from 0 to 1 out of a `u32`.' },
	unpack4xI8: { signature: 'fn unpack4xI8(x: u32) -> vec4i', description: 'Reads four signed 8-bit integers out of a `u32`.', feature: 'packed_4x8_integer_dot_product' },
	unpack4xU8: { signature: 'fn unpack4xU8(x: u32) -> vec4u', description: 'Reads four unsigned 8-bit integers out of a `u32`.', feature: 'packed_4x8_integer_dot_product' },
	unpack2x16snorm: { signature: 'fn unpack2x16snorm(x: u32) -> vec2f', description: 'Reads two numbers from -1 to 1 out of a `u32`.' },
	unpack2x16unorm: { signature: 'fn unpack2x16unorm(x: u32) -> vec2f', description: 'Reads two numbers from 0 to 1 out of a `u32`.' },
	unpack2x16float: { signature: 'fn unpack2x16float(x: u32) -> vec2f', description: 'Reads two 16-bit floats out of a `u32`.' },
	arrayLength: { signature: 'fn arrayLength(p: ptr<AS, array<E>, AM>) -> u32', description: 'Number of elements in a runtime-sized array of a storage buffer.' },
	workgroupUniformLoad: { signature: 'fn workgroupUniformLoad(p: ptr<workgroup, T>) -> T\nfn workgroupUniformLoad(p: ptr<workgroup, atomic<T>, read_write>) -> T', description: 'Reads a workgroup variable and gives every invocation of the workgroup the same value.' },
	bufferView: { signature: 'fn bufferView<T>(p: ptr<AS, buffer, AM>, offset: i32) -> ptr<AS, T, AM>', description: 'Reads part of an untyped buffer as the type `T`.', feature: 'buffer_view' },
	bufferArrayView: { signature: 'fn bufferArrayView<T>(p: ptr<AS, buffer, AM>, offset: i32, size: i32) -> ptr<AS, T, AM>', description: 'Reads part of an untyped buffer as a runtime-sized array.', feature: 'buffer_view' },
	bufferLength: { signature: 'fn bufferLength(p: ptr<AS, buffer, AM>) -> u32', description: 'Size of an untyped buffer in bytes.', feature: 'buffer_view' },
	atomicLoad: { signature: 'fn atomicLoad(target: ptr<AS, atomic<T>, read_write>) -> T', type: 'intScalar', description: 'Reads an atomic value.' },
	atomicStore: { signature: 'fn atomicStore(target: ptr<AS, atomic<T>, read_write>, value: T)', type: 'intScalar', description: 'Writes an atomic value.' },
	atomicAdd: { signature: 'fn atomicAdd(target: ptr<AS, atomic<T>, read_write>, value: T) -> T', type: 'intScalar', description: 'Adds to an atomic value and returns what it was before.' },
	atomicSub: { signature: 'fn atomicSub(target: ptr<AS, atomic<T>, read_write>, value: T) -> T', type: 'intScalar', description: 'Subtracts from an atomic value and returns what it was before.' },
	atomicMax: { signature: 'fn atomicMax(target: ptr<AS, atomic<T>, read_write>, value: T) -> T', type: 'intScalar', description: 'Keeps the larger value and returns what it was before.' },
	atomicMin: { signature: 'fn atomicMin(target: ptr<AS, atomic<T>, read_write>, value: T) -> T', type: 'intScalar', description: 'Keeps the smaller value and returns what it was before.' },
	atomicAnd: { signature: 'fn atomicAnd(target: ptr<AS, atomic<T>, read_write>, value: T) -> T', type: 'intScalar', description: 'Bitwise AND on an atomic value, returns what it was before.' },
	atomicOr: { signature: 'fn atomicOr(target: ptr<AS, atomic<T>, read_write>, value: T) -> T', type: 'intScalar', description: 'Bitwise OR on an atomic value, returns what it was before.' },
	atomicXor: { signature: 'fn atomicXor(target: ptr<AS, atomic<T>, read_write>, value: T) -> T', type: 'intScalar', description: 'Bitwise XOR on an atomic value, returns what it was before.' },
	atomicExchange: { signature: 'fn atomicExchange(target: ptr<AS, atomic<T>, read_write>, value: T) -> T', type: 'intScalar', description: 'Replaces an atomic value and returns what it was before.' },
	atomicCompareExchangeWeak: { signature: 'fn atomicCompareExchangeWeak(target: ptr<AS, atomic<T>, read_write>, compare: T, value: T) -> __atomic_compare_exchange_result<T>', type: 'intScalar', description: 'Replaces an atomic value only when it equals `compare`. Read `.old_value` and `.exchanged`, it can fail at random so call it in a loop.' },
	atomicStoreMin: { signature: 'fn atomicStoreMin(target: ptr<storage, atomic<vec2u>, read_write>, value: vec2u)', description: 'Keeps the smaller of two 64-bit values stored as `vec2u`.', enable: 'atomic_vec2u_min_max' },
	atomicStoreMax: { signature: 'fn atomicStoreMax(target: ptr<storage, atomic<vec2u>, read_write>, value: vec2u)', description: 'Keeps the larger of two 64-bit values stored as `vec2u`.', enable: 'atomic_vec2u_min_max' },
	workgroupBarrier: { signature: 'fn workgroupBarrier()', description: 'Waits until every invocation of the workgroup gets here and finished its workgroup memory writes.' },
	storageBarrier: { signature: 'fn storageBarrier()', description: 'Waits until every invocation of the workgroup finished its storage buffer writes.' },
	textureBarrier: { signature: 'fn textureBarrier()', description: 'Waits until every invocation of the workgroup finished its storage texture writes.', feature: 'readonly_and_readwrite_storage_textures' },
	subgroupAdd: { signature: 'fn subgroupAdd(x: T) -> T', type: 'number', description: 'Sum over the subgroup.', enable: 'subgroups' },
	subgroupExclusiveAdd: { signature: 'fn subgroupExclusiveAdd(x: T) -> T', type: 'number', description: 'Sum over the invocations of the subgroup that come before this one.', enable: 'subgroups' },
	subgroupInclusiveAdd: { signature: 'fn subgroupInclusiveAdd(x: T) -> T', type: 'number', description: 'Sum over the invocations of the subgroup up to this one.', enable: 'subgroups' },
	subgroupAll: { signature: 'fn subgroupAll(x: bool) -> bool', description: 'True when the value is true for the whole subgroup.', enable: 'subgroups' },
	subgroupAnd: { signature: 'fn subgroupAnd(x: T) -> T', type: 'int', description: 'Bitwise AND over the subgroup.', enable: 'subgroups' },
	subgroupAny: { signature: 'fn subgroupAny(x: bool) -> bool', description: 'True when the value is true somewhere in the subgroup.', enable: 'subgroups' },
	subgroupBallot: { signature: 'fn subgroupBallot(pred: bool) -> vec4u', description: 'Bit mask of the invocations where `pred` is true.', enable: 'subgroups' },
	subgroupBroadcast: { signature: 'fn subgroupBroadcast(x: T, id: i32) -> T', type: 'number', description: 'Gives the whole subgroup the value of invocation `id`, a constant.', enable: 'subgroups' },
	subgroupBroadcastFirst: { signature: 'fn subgroupBroadcastFirst(x: T) -> T', type: 'number', description: 'Gives the whole subgroup the value of its first active invocation.', enable: 'subgroups' },
	subgroupElect: { signature: 'fn subgroupElect() -> bool', description: 'True for one invocation of the subgroup only.', enable: 'subgroups' },
	subgroupMax: { signature: 'fn subgroupMax(x: T) -> T', type: 'number', description: 'Largest value in the subgroup.', enable: 'subgroups' },
	subgroupMin: { signature: 'fn subgroupMin(x: T) -> T', type: 'number', description: 'Smallest value in the subgroup.', enable: 'subgroups' },
	subgroupMul: { signature: 'fn subgroupMul(x: T) -> T', type: 'number', description: 'Product over the subgroup.', enable: 'subgroups' },
	subgroupExclusiveMul: { signature: 'fn subgroupExclusiveMul(x: T) -> T', type: 'number', description: 'Product over the invocations of the subgroup that come before this one.', enable: 'subgroups' },
	subgroupInclusiveMul: { signature: 'fn subgroupInclusiveMul(x: T) -> T', type: 'number', description: 'Product over the invocations of the subgroup up to this one.', enable: 'subgroups' },
	subgroupOr: { signature: 'fn subgroupOr(x: T) -> T', type: 'int', description: 'Bitwise OR over the subgroup.', enable: 'subgroups' },
	subgroupShuffle: { signature: 'fn subgroupShuffle(x: T, id: i32) -> T', type: 'number', description: 'Reads the value of invocation `id`.', enable: 'subgroups' },
	subgroupShuffleDown: { signature: 'fn subgroupShuffleDown(x: T, delta: u32) -> T', type: 'number', description: 'Reads the value of the invocation `delta` places after this one.', enable: 'subgroups' },
	subgroupShuffleUp: { signature: 'fn subgroupShuffleUp(x: T, delta: u32) -> T', type: 'number', description: 'Reads the value of the invocation `delta` places before this one.', enable: 'subgroups' },
	subgroupShuffleXor: { signature: 'fn subgroupShuffleXor(x: T, mask: u32) -> T', type: 'number', description: 'Reads the value of the invocation whose id is this one XOR `mask`.', enable: 'subgroups' },
	subgroupXor: { signature: 'fn subgroupXor(x: T) -> T', type: 'int', description: 'Bitwise XOR over the subgroup.', enable: 'subgroups' },
	quadBroadcast: { signature: 'fn quadBroadcast(x: T, id: i32) -> T', type: 'number', description: 'Gives the 2 by 2 quad the value of invocation `id`, a constant.', enable: 'subgroups' },
	quadSwapDiagonal: { signature: 'fn quadSwapDiagonal(x: T) -> T', type: 'number', description: 'Reads the value of the diagonal neighbor in the 2 by 2 quad.', enable: 'subgroups' },
	quadSwapX: { signature: 'fn quadSwapX(x: T) -> T', type: 'number', description: 'Reads the value of the horizontal neighbor in the 2 by 2 quad.', enable: 'subgroups' },
	quadSwapY: { signature: 'fn quadSwapY(x: T) -> T', type: 'number', description: 'Reads the value of the vertical neighbor in the 2 by 2 quad.', enable: 'subgroups' },
};
/** Looked up with names typed in the shader: without a prototype, `constructor` is not a built-in function. */
Object.setPrototypeOf(BUILTIN_FUNCTIONS, null);
