/** GLSL names people type out of habit, with what WGSL writes instead. */

const GLSL_MATRICES: Record<string, string> = {};
for (const columns of [2, 3, 4]) {
	GLSL_MATRICES[`mat${columns}`] = `mat${columns}x${columns}f`;
	for (const rows of [2, 3, 4]) GLSL_MATRICES[`mat${columns}x${rows}`] = `mat${columns}x${rows}f`;
}

/** `vec3` and `mat2x2` also exist in WGSL as constructors, they only mean GLSL in front of a declared name. */
export const GLSL_TYPES: Readonly<Partial<Record<string, string>>> = {
	...GLSL_MATRICES,
	bool: 'bool',
	bvec2: 'vec2<bool>',
	bvec3: 'vec3<bool>',
	bvec4: 'vec4<bool>',
	double: 'f32',
	float: 'f32',
	int: 'i32',
	ivec2: 'vec2i',
	ivec3: 'vec3i',
	ivec4: 'vec4i',
	sampler2D: 'texture_2d<f32>',
	samplerCube: 'texture_cube<f32>',
	uint: 'u32',
	uvec2: 'vec2u',
	uvec3: 'vec3u',
	uvec4: 'vec4u',
	vec2: 'vec2f',
	vec3: 'vec3f',
	vec4: 'vec4f',
	void: '',
};

/** Functions that only changed name, their arguments stay the same. */
export const RENAMED_FUNCTIONS: Readonly<Partial<Record<string, string>>> = {
	dFdx: 'dpdx',
	dFdxCoarse: 'dpdxCoarse',
	dFdxFine: 'dpdxFine',
	dFdy: 'dpdy',
	dFdyCoarse: 'dpdyCoarse',
	dFdyFine: 'dpdyFine',
	faceforward: 'faceForward',
	floatBitsToInt: 'bitcast<i32>',
	floatBitsToUint: 'bitcast<u32>',
	imageLoad: 'textureLoad',
	imageStore: 'textureStore',
	intBitsToFloat: 'bitcast<f32>',
	inversesqrt: 'inverseSqrt',
	packHalf2x16: 'pack2x16float',
	packSnorm2x16: 'pack2x16snorm',
	packSnorm4x8: 'pack4x8snorm',
	packUnorm2x16: 'pack2x16unorm',
	packUnorm4x8: 'pack4x8unorm',
	roundEven: 'round',
	texelFetch: 'textureLoad',
	textureSize: 'textureDimensions',
	uintBitsToFloat: 'bitcast<f32>',
	unpackHalf2x16: 'unpack2x16float',
	unpackSnorm2x16: 'unpack2x16snorm',
	unpackSnorm4x8: 'unpack4x8snorm',
	unpackUnorm2x16: 'unpack2x16unorm',
	unpackUnorm4x8: 'unpack4x8unorm',
};

/** Component-wise comparisons, WGSL compares vectors with the operators. */
export const COMPARISON_FUNCTIONS: Readonly<Partial<Record<string, string>>> = {
	equal: '==',
	greaterThan: '>',
	greaterThanEqual: '>=',
	lessThan: '<',
	lessThanEqual: '<=',
	matrixCompMult: '*',
	notEqual: '!=',
};

/** Texture functions, by the WGSL one that takes the same arguments plus a sampler. */
export const TEXTURE_FUNCTIONS: Readonly<Partial<Record<string, 'textureSample' | 'textureSampleGrad' | 'textureSampleLevel'>>> = {
	texture: 'textureSample',
	texture2D: 'textureSample',
	texture2DGradEXT: 'textureSampleGrad',
	texture2DLod: 'textureSampleLevel',
	texture2DLodEXT: 'textureSampleLevel',
	textureCube: 'textureSample',
	textureGrad: 'textureSampleGrad',
	textureLod: 'textureSampleLevel',
};

/** Functions without a direct replacement. */
export const MISSING_FUNCTIONS: Readonly<Partial<Record<string, string>>> = {
	inverse: 'WGSL has no inverse(), write it for your matrix size or transpose() a pure rotation.',
	isinf: 'WGSL has no isinf(), GPUs may assume infinity never happens. Compare with a large number instead.',
	isnan: 'WGSL has no isnan(), GPUs may assume NaN never happens. Avoid the division or root that makes it.',
	outerProduct: 'WGSL has no outerProduct(), build the matrix from its columns: mat3x3f(a * b.x, a * b.y, a * b.z).',
	texture2DProj: 'WGSL has no projected read, divide the coordinates yourself: textureSample(t, s, uv.xy / uv.z).',
	textureProj: 'WGSL has no projected read, divide the coordinates yourself: textureSample(t, s, uv.xy / uv.z).',
};

/** Shadertoy inputs and the Shayders ones that hold the same thing. */
export const SHADERTOY_INPUTS: Readonly<Partial<Record<string, string>>> = {
	iChannel0: 'uChannel0',
	iChannel1: 'uChannel1',
	iChannel2: 'uChannel2',
	iChannel3: 'uChannel3',
	iDate: 'uDate',
	iFrame: 'uFrameCount',
	iFrameRate: 'uFrameRate',
	iGlobalTime: 'uTime',
	iMouse: 'uMouseDrag',
	iResolution: 'uResolution',
	iTime: 'uTime',
	iTimeDelta: 'uDeltaTime',
};

/** These are looked up with names typed in the shader: without a prototype, `constructor` and `toString` find nothing. */
for (const table of [COMPARISON_FUNCTIONS, GLSL_TYPES, MISSING_FUNCTIONS, RENAMED_FUNCTIONS, SHADERTOY_INPUTS, TEXTURE_FUNCTIONS]) Object.setPrototypeOf(table, null);

/** Words WGSL keeps for later, a declaration can't use them. */
export const RESERVED_WORDS: ReadonlySet<string> = new Set((
	'NULL Self abstract active alignas alignof as asm asm_fragment async attribute auto await become cast catch class co_await co_return co_yield coherent '
	+ 'column_major common compile compile_fragment concept const_cast consteval constexpr constinit crate debugger decltype delete demote demote_to_helper do '
	+ 'dynamic_cast enum explicit export extends extern external fallthrough filter final finally friend from fxgroup get goto groupshared highp impl implements '
	+ 'import inline instanceof interface layout lowp macro macro_rules match mediump meta mod module move mut mutable namespace new nil noexcept noinline '
	+ 'nointerpolation non_coherent noncoherent noperspective null nullptr of operator package packoffset partition pass patch pixelfragment precise precision '
	+ 'premerge priv protected pub public readonly ref regardless register reinterpret_cast require resource restrict self set shared sizeof smooth snorm static '
	+ 'static_assert static_cast std subroutine super target template this thread_local throw trait try type typedef typeid typename typeof union unless unorm '
	+ 'unsafe unsized use using varying virtual volatile wgsl where with writeonly yield'
).split(' '));
