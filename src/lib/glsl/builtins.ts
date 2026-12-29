import { BUFFER_UNIFORM_NAMES, CHANNEL_UNIFORM_NAMES } from '#features/shaders/model/shader-domain.js';

export interface GlslDoc {
	/** Overloads separated by `\n`. */
	signature: string;
	/** One short sentence, also shown in the Built-ins panel. */
	description: string;
	/** Edge cases and tips, shown in hovers and in the expanded panel entry. */
	details?: string;
	params?: Record<string, string>;
	examples?: string[];
	/** Why a fragment shader of this GLSL version can't use it, reported by the linter. */
	unavailable?: string;
	/** Name this GLSL version uses instead. */
	renamed?: string;
	/** `#extension` the function needs, the linter offers to add it. */
	extension?: string;
}

/** Documentation of a name across both GLSL versions, `builtinDocs` turns it into what one version has. */
interface BuiltinSource extends Omit<GlslDoc, 'renamed' | 'unavailable'> {
	es1Unavailable?: string;
	/** What GLSL ES 3.00 calls it. */
	es3Name?: string;
	/** Overloads GLSL ES 3.00 adds. */
	es3Signature?: string;
	es3Unavailable?: string;
}

/** Functions grouped by what they do, in the order the Built-ins panel lists them. It leaves out the ones the shader's GLSL version doesn't have. */
export const BUILTIN_CATEGORIES = [
	{ label: 'Angles', names: ['radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh'] },
	{ label: 'Powers', names: ['pow', 'exp', 'log', 'exp2', 'log2', 'sqrt', 'inversesqrt'] },
	{ label: 'Rounding and limits', names: ['abs', 'sign', 'floor', 'ceil', 'trunc', 'round', 'roundEven', 'fract', 'mod', 'modf', 'min', 'max', 'clamp', 'isnan', 'isinf'] },
	{ label: 'Blending', names: ['mix', 'step', 'smoothstep'] },
	{ label: 'Vectors', names: ['length', 'distance', 'dot', 'cross', 'normalize', 'faceforward', 'reflect', 'refract'] },
	{ label: 'Matrices', names: ['matrixCompMult', 'outerProduct', 'transpose', 'determinant', 'inverse'] },
	{ label: 'Comparisons', names: ['lessThan', 'lessThanEqual', 'greaterThan', 'greaterThanEqual', 'equal', 'notEqual', 'any', 'all', 'not'] },
	{
		label: 'Textures',
		names: [
			'texture2D', 'textureCube', 'texture2DProj', 'texture2DLodEXT', 'texture2DProjLodEXT', 'textureCubeLodEXT', 'texture2DGradEXT', 'texture2DProjGradEXT', 'textureCubeGradEXT',
			'texture', 'texelFetch', 'textureSize', 'textureLod', 'textureGrad', 'textureProj', 'textureProjLod', 'textureProjGrad',
			'textureOffset', 'texelFetchOffset', 'textureLodOffset', 'textureGradOffset', 'textureProjOffset', 'textureProjLodOffset', 'textureProjGradOffset',
		],
	},
	{ label: 'Pixel derivatives', names: ['dFdx', 'dFdy', 'fwidth'] },
	{
		label: 'Bits and packing',
		names: ['floatBitsToInt', 'floatBitsToUint', 'intBitsToFloat', 'uintBitsToFloat', 'packHalf2x16', 'unpackHalf2x16', 'packUnorm2x16', 'unpackUnorm2x16', 'packSnorm2x16', 'unpackSnorm2x16'],
	},
] as const;

const ES3_ONLY = 'Only exists in WebGL 2 shaders, the ones that start with `#version 300 es`.';
const VERTEX_ONLY = 'Only exists in vertex shaders, Shayders runs fragment shaders.';
const VERTEX_LOD = 'Only works in vertex shaders, use the `EXT` version instead (`texture2DLodEXT`, `textureCubeLodEXT`).';
const DERIVATIVES = 'GL_OES_standard_derivatives';
const TEXTURE_LOD = 'GL_EXT_shader_texture_lod';

const INTEGER_TEXTURES = 'Integer textures (`isampler2D`, `usampler2D`) work too and give an `ivec4` or a `uvec4`.';
const TEXTURE_PARAMS = {
	bias: 'Positive values give a blurrier read.',
	coord: 'Position in the texture, from 0 to 1.',
	dPdx: 'Change of *coord* from one pixel to the next horizontally.',
	dPdy: 'Change of *coord* from one pixel to the next vertically.',
	lod: 'Blur level, 0 is the sharpest.',
	offset: 'Shift in texels, a constant from -8 to 7.',
	sampler: 'Texture to read: a channel or a buffer.',
};

/** Each overload, then the same one with the optional `bias` at the end. */
function withBias(...overloads: string[]): string {
	return overloads.flatMap((overload) => [overload, overload.replace(/\)$/, ', float bias)')]).join('\n');
}

/** GLSL ES 3.00 signatures come from sections 8.1 to 8.9 of the specification. */
const BUILTINS: Record<string, BuiltinSource> = {
	// Angles
	radians: {
		signature: 'genType radians(genType degrees)',
		description: 'Turns degrees into radians.',
		examples: ['float a = radians(90.0);  // 1.5708'],
	},
	degrees: {
		signature: 'genType degrees(genType radians)',
		description: 'Turns radians into degrees.',
	},
	sin: {
		signature: 'genType sin(genType angle)',
		description: 'Sine of an angle in radians, between -1 and 1.',
		details: 'With `mediump`, big angles lose precision: if an animation starts to stutter after a while, keep the angle small with `mod(uTime, 6.2832)`.',
		examples: ['float wave = 0.5 + 0.5 * sin(uTime);  // goes back and forth between 0 and 1'],
	},
	cos: {
		signature: 'genType cos(genType angle)',
		description: 'Cosine of an angle in radians, between -1 and 1.',
		examples: ['vec3 rainbow = 0.5 + 0.5 * cos(uTime + uv.xyx + vec3(0.0, 2.0, 4.0));'],
	},
	tan: {
		signature: 'genType tan(genType angle)',
		description: 'Tangent of an angle in radians.',
	},
	asin: {
		signature: 'genType asin(genType x)',
		description: 'Angle whose sine is *x*, between -π/2 and π/2.',
		details: 'Gives garbage when *x* is outside -1..1.',
	},
	acos: {
		signature: 'genType acos(genType x)',
		description: 'Angle whose cosine is *x*, between 0 and π.',
		details: 'Gives garbage when *x* is outside -1..1, `acos(clamp(dot(a, b), -1.0, 1.0))` stays safe.',
	},
	atan: {
		signature: 'genType atan(genType y, genType x)\ngenType atan(genType y_over_x)',
		description: 'Angle of the point *(x, y)*, between -π and π.',
		details: 'With a single argument (`y / x`) it only goes from -π/2 to π/2. Gives garbage when *x* and *y* are both 0.',
		params: { x: 'Horizontal position.', y: 'Vertical position.', y_over_x: 'The ratio `y / x`.' },
		examples: ['float angle = atan(uv.y, uv.x);  // angle around the center'],
	},
	sinh: { signature: 'genType sinh(genType x)', description: 'Hyperbolic sine: `(exp(x) - exp(-x)) / 2`.', es1Unavailable: ES3_ONLY },
	cosh: { signature: 'genType cosh(genType x)', description: 'Hyperbolic cosine: `(exp(x) + exp(-x)) / 2`.', es1Unavailable: ES3_ONLY },
	tanh: { signature: 'genType tanh(genType x)', description: 'Hyperbolic tangent: `sinh(x) / cosh(x)`.', es1Unavailable: ES3_ONLY },
	asinh: { signature: 'genType asinh(genType x)', description: 'Inverse of `sinh`.', es1Unavailable: ES3_ONLY },
	acosh: { signature: 'genType acosh(genType x)', description: 'Inverse of `cosh`.', es1Unavailable: ES3_ONLY },
	atanh: { signature: 'genType atanh(genType x)', description: 'Inverse of `tanh`.', es1Unavailable: ES3_ONLY },

	// Powers
	pow: {
		signature: 'genType pow(genType x, genType y)',
		description: '*x* to the power *y*.',
		details: 'Gives garbage when *x* is negative. For small fixed powers, `x * x` is faster than `pow(x, 2.0)`.',
		params: { x: 'Base, 0 or more.', y: 'Power.' },
		examples: ['vec3 corrected = pow(color, vec3(1.0 / 2.2));  // gamma correction'],
	},
	exp: { signature: 'genType exp(genType x)', description: 'The number *e* (2.718…) to the power *x*.', examples: ['float fog = exp(-distance * 0.1);  // fades with distance'] },
	log: { signature: 'genType log(genType x)', description: 'Natural logarithm, the inverse of `exp`.', details: '*x* must be above 0.' },
	exp2: { signature: 'genType exp2(genType x)', description: '2 to the power *x*, very fast.' },
	log2: { signature: 'genType log2(genType x)', description: 'Base 2 logarithm, the inverse of `exp2`.', details: '*x* must be above 0.' },
	sqrt: { signature: 'genType sqrt(genType x)', description: 'Square root.', details: '*x* must be 0 or more.' },
	inversesqrt: { signature: 'genType inversesqrt(genType x)', description: '`1.0 / sqrt(x)` in one fast step.', details: '*x* must be above 0.' },

	// Rounding and limits
	abs: { signature: 'genType abs(genType x)', es3Signature: 'genIType abs(genIType x)', description: 'Removes the minus sign.', examples: ['float d = abs(p.x) - 0.5;  // mirrors the shape around the vertical axis'] },
	sign: { signature: 'genType sign(genType x)', es3Signature: 'genIType sign(genIType x)', description: '-1.0, 0.0 or 1.0 depending on the sign of *x*.' },
	floor: { signature: 'genType floor(genType x)', description: 'Rounds down.', examples: ['vec2 cell = floor(uv * 10.0);  // which cell of a 10×10 grid'] },
	ceil: { signature: 'genType ceil(genType x)', description: 'Rounds up.' },
	fract: {
		signature: 'genType fract(genType x)',
		description: 'Part after the decimal point, between 0 and 1.',
		details: 'Same as `x - floor(x)`, so `fract(-0.25)` gives 0.75.',
		examples: ['vec2 local = fract(uv * 10.0);  // position inside each grid cell'],
	},
	trunc: { signature: 'genType trunc(genType x)', description: 'Rounds toward zero.', es1Unavailable: ES3_ONLY },
	round: { signature: 'genType round(genType x)', description: 'Rounds to the nearest whole number.', es1Unavailable: ES3_ONLY },
	roundEven: { signature: 'genType roundEven(genType x)', description: 'Rounds to the nearest whole number, halves go to the even one.', es1Unavailable: ES3_ONLY },
	mod: {
		signature: 'genType mod(genType x, float y)\ngenType mod(genType x, genType y)',
		description: 'Remainder of *x* / *y*, with the sign of *y*.',
		details: 'Unlike `%` in C, `mod(-1.0, 3.0)` gives 2.0. The `%` operator only takes integers, and only exists in WebGL 2 shaders.',
		examples: ['vec2 tile = mod(p, 2.0) - 1.0;  // repeats space every 2 units'],
	},
	modf: { signature: 'genType modf(genType x, out genType i)', description: 'Splits *x* into its whole part (stored in *i*) and the rest (returned).', es1Unavailable: ES3_ONLY },
	min: {
		signature: 'genType min(genType x, genType y)\ngenType min(genType x, float y)',
		es3Signature: 'genIType min(genIType x, genIType y)\ngenIType min(genIType x, int y)\ngenUType min(genUType x, genUType y)\ngenUType min(genUType x, uint y)',
		description: 'Smaller of *x* and *y*, for each component.',
		examples: ['float d = min(sdSphere(p), sdBox(p));  // merges two shapes'],
	},
	max: {
		signature: 'genType max(genType x, genType y)\ngenType max(genType x, float y)',
		es3Signature: 'genIType max(genIType x, genIType y)\ngenIType max(genIType x, int y)\ngenUType max(genUType x, genUType y)\ngenUType max(genUType x, uint y)',
		description: 'Larger of *x* and *y*, for each component.',
		examples: ['float light = max(dot(normal, lightDir), 0.0);'],
	},
	clamp: {
		signature: 'genType clamp(genType x, genType minVal, genType maxVal)\ngenType clamp(genType x, float minVal, float maxVal)',
		es3Signature: 'genIType clamp(genIType x, genIType minVal, genIType maxVal)\ngenIType clamp(genIType x, int minVal, int maxVal)\ngenUType clamp(genUType x, genUType minVal, genUType maxVal)\ngenUType clamp(genUType x, uint minVal, uint maxVal)',
		description: 'Keeps *x* between *minVal* and *maxVal*.',
		details: 'Same as `min(max(x, minVal), maxVal)`. Gives garbage when *minVal* is bigger than *maxVal*.',
		params: { maxVal: 'Highest allowed value.', minVal: 'Lowest allowed value.', x: 'Value to limit.' },
		examples: ['float v = clamp(2.5, 0.0, 1.0);  // 1.0', 'vec3 c = clamp(color, 0.0, 1.0);'],
	},
	isnan: { signature: 'genBType isnan(genType x)', description: 'True when *x* is not a number (NaN).', es1Unavailable: ES3_ONLY },
	isinf: { signature: 'genBType isinf(genType x)', description: 'True when *x* is infinite.', es1Unavailable: ES3_ONLY },

	// Blending
	mix: {
		signature: 'genType mix(genType x, genType y, genType a)\ngenType mix(genType x, genType y, float a)',
		es3Signature: 'genType mix(genType x, genType y, genBType a)',
		description: 'Blends from *x* to *y*: 0 gives *x*, 1 gives *y*, 0.5 the middle.',
		details: 'Computes `x * (1.0 - a) + y * a`.',
		params: { a: 'How far to go from *x* to *y*, from 0 to 1. A boolean picks one or the other.', x: 'Start value.', y: 'End value.' },
		examples: ['float v = mix(2.0, 4.0, 0.25);  // 2.5', 'vec3 sky = mix(bottomColor, topColor, uv.y);'],
	},
	step: {
		signature: 'genType step(genType edge, genType x)\ngenType step(float edge, genType x)',
		description: '0.0 when *x* is below *edge*, 1.0 otherwise.',
		params: { edge: 'Limit.', x: 'Value compared to the limit.' },
		examples: ['float inside = step(length(uv), 0.5);  // sharp disc'],
	},
	smoothstep: {
		signature: 'genType smoothstep(genType edge0, genType edge1, genType x)\ngenType smoothstep(float edge0, float edge1, genType x)',
		description: 'Goes smoothly from 0 to 1 while *x* goes from *edge0* to *edge1*.',
		details: 'Gives garbage when *edge0* is not smaller than *edge1*. For a curve going down, write `1.0 - smoothstep(a, b, x)`.',
		params: { edge0: 'Where the curve starts going up.', edge1: 'Where the curve reaches 1.', x: 'Input value.' },
		examples: ['float disc = 1.0 - smoothstep(0.49, 0.5, length(uv));  // disc with soft edges'],
	},

	// Vectors
	length: { signature: 'float length(genType x)', description: 'Length of a vector.', examples: ['float d = length(p) - radius;  // distance to a sphere'] },
	distance: {
		signature: 'float distance(genType p0, genType p1)',
		description: 'Distance between two points, same as `length(p0 - p1)`.',
		examples: ['float d = distance(vec2(0.0), vec2(3.0, 4.0));  // 5.0'],
	},
	dot: {
		signature: 'float dot(genType x, genType y)',
		description: 'Multiplies the components one by one and adds the results.',
		details: 'For two vectors of length 1 it gives the cosine of the angle between them. `dot(v, v)` is the length squared, faster than `length(v)` when you only compare distances.',
		examples: ['float light = max(dot(normal, lightDir), 0.0);'],
	},
	cross: { signature: 'vec3 cross(vec3 x, vec3 y)', description: 'Vector perpendicular to both *x* and *y*.' },
	normalize: {
		signature: 'genType normalize(genType x)',
		description: 'Same direction as *x*, with a length of 1.',
		details: 'Gives garbage for a vector of length 0.',
		examples: ['vec3 rayDir = normalize(vec3(uv, 1.0));'],
	},
	faceforward: {
		signature: 'genType faceforward(genType N, genType I, genType Nref)',
		description: 'Flips *N* so it faces the viewer: *N* when `dot(Nref, I) < 0`, otherwise `-N`.',
		params: { I: 'Direction of the incoming ray.', N: 'Normal to flip.', Nref: 'Normal used for the test.' },
	},
	reflect: {
		signature: 'genType reflect(genType I, genType N)',
		description: 'Bounces *I* off a surface like a mirror.',
		params: { I: 'Direction of the incoming ray.', N: 'Surface normal, length 1.' },
		examples: ['vec3 bounce = reflect(rayDir, normal);'],
	},
	refract: {
		signature: 'genType refract(genType I, genType N, float eta)',
		description: 'Bends *I* as it goes through a surface like glass or water.',
		details: 'Returns a zero vector when the ray can\'t get through the surface.',
		params: { eta: 'Ratio between the two materials, `1.0 / 1.33` from air into water.', I: 'Direction of the incoming ray, length 1.', N: 'Surface normal, length 1.' },
	},
	matrixCompMult: { signature: 'matN matrixCompMult(matN x, matN y)', description: 'Multiplies two matrices cell by cell, `x * y` is the real matrix product.' },
	outerProduct: { signature: 'matNxM outerProduct(vecM c, vecN r)', description: 'Matrix built from a column and a row vector.', es1Unavailable: ES3_ONLY },
	transpose: { signature: 'matMxN transpose(matNxM m)', description: 'Swaps the rows and columns of a matrix.', es1Unavailable: ES3_ONLY },
	determinant: { signature: 'float determinant(matN m)', description: 'Determinant of a matrix.', es1Unavailable: ES3_ONLY },
	inverse: { signature: 'matN inverse(matN m)', description: 'Inverse of a matrix, `inverse(m) * m` gives the identity.', details: 'Gives garbage when the determinant is 0.', es1Unavailable: ES3_ONLY },

	// Comparisons
	lessThan: { es3Signature: 'bvecN lessThan(uvecN x, uvecN y)', signature: 'bvecN lessThan(vecN x, vecN y)\nbvecN lessThan(ivecN x, ivecN y)', description: '`x < y` for each component.' },
	lessThanEqual: { es3Signature: 'bvecN lessThanEqual(uvecN x, uvecN y)', signature: 'bvecN lessThanEqual(vecN x, vecN y)\nbvecN lessThanEqual(ivecN x, ivecN y)', description: '`x <= y` for each component.' },
	greaterThan: { es3Signature: 'bvecN greaterThan(uvecN x, uvecN y)', signature: 'bvecN greaterThan(vecN x, vecN y)\nbvecN greaterThan(ivecN x, ivecN y)', description: '`x > y` for each component.' },
	greaterThanEqual: { es3Signature: 'bvecN greaterThanEqual(uvecN x, uvecN y)', signature: 'bvecN greaterThanEqual(vecN x, vecN y)\nbvecN greaterThanEqual(ivecN x, ivecN y)', description: '`x >= y` for each component.' },
	equal: { es3Signature: 'bvecN equal(uvecN x, uvecN y)', signature: 'bvecN equal(vecN x, vecN y)\nbvecN equal(ivecN x, ivecN y)\nbvecN equal(bvecN x, bvecN y)', description: '`x == y` for each component.' },
	notEqual: { es3Signature: 'bvecN notEqual(uvecN x, uvecN y)', signature: 'bvecN notEqual(vecN x, vecN y)\nbvecN notEqual(ivecN x, ivecN y)\nbvecN notEqual(bvecN x, bvecN y)', description: '`x != y` for each component.' },
	any: { signature: 'bool any(bvecN x)', description: 'True when at least one component is true.' },
	all: { signature: 'bool all(bvecN x)', description: 'True when every component is true.' },
	not: { signature: 'bvecN not(bvecN x)', description: 'Flips each component, true becomes false.' },

	// Textures
	texture2D: {
		es3Name: 'texture',
		signature: 'vec4 texture2D(sampler2D sampler, vec2 coord)\nvec4 texture2D(sampler2D sampler, vec2 coord, float bias)',
		description: 'Reads a color from a 2D texture.',
		details: '`(0, 0)` is the bottom-left corner and `(1, 1)` the top-right one, outside of that the wrap mode of the channel decides.',
		params: TEXTURE_PARAMS,
		examples: ['vec2 uv = gl_FragCoord.xy / uResolution;', 'vec4 previous = texture2D(uBufferA, uv);'],
	},
	textureCube: {
		es3Name: 'texture',
		signature: 'vec4 textureCube(samplerCube sampler, vec3 coord)\nvec4 textureCube(samplerCube sampler, vec3 coord, float bias)',
		description: 'Reads a color from a cube map, in a direction.',
		params: { bias: 'Positive values give a blurrier read.', coord: 'Direction to look at, its length doesn\'t matter.', sampler: 'Cube map to read.' },
	},
	texture2DProj: {
		es3Name: 'textureProj',
		signature: 'vec4 texture2DProj(sampler2D sampler, vec3 coord)\nvec4 texture2DProj(sampler2D sampler, vec4 coord)\nvec4 texture2DProj(sampler2D sampler, vec3 coord, float bias)\nvec4 texture2DProj(sampler2D sampler, vec4 coord, float bias)',
		description: 'Like `texture2D`, but divides *coord.xy* by the last component of *coord* first.',
	},
	texture2DLod: { signature: 'vec4 texture2DLod(sampler2D sampler, vec2 coord, float lod)', description: 'Reads a 2D texture at a chosen blur level.', es1Unavailable: VERTEX_LOD, es3Name: 'textureLod' },
	textureCubeLod: { signature: 'vec4 textureCubeLod(samplerCube sampler, vec3 coord, float lod)', description: 'Reads a cube map at a chosen blur level.', es1Unavailable: VERTEX_LOD, es3Name: 'textureLod' },
	texture2DProjLod: { signature: 'vec4 texture2DProjLod(sampler2D sampler, vec3 coord, float lod)', description: 'Like `texture2DProj`, at a chosen blur level.', es1Unavailable: VERTEX_LOD, es3Name: 'textureProjLod' },
	texture2DLodEXT: {
		es3Name: 'textureLod',
		signature: 'vec4 texture2DLodEXT(sampler2D sampler, vec2 coord, float lod)',
		description: 'Reads a 2D texture at a chosen blur level (mipmap).',
		extension: TEXTURE_LOD,
		params: TEXTURE_PARAMS,
	},
	texture2DProjLodEXT: {
		es3Name: 'textureProjLod',
		signature: 'vec4 texture2DProjLodEXT(sampler2D sampler, vec3 coord, float lod)\nvec4 texture2DProjLodEXT(sampler2D sampler, vec4 coord, float lod)',
		description: 'Like `texture2DProj`, at a chosen blur level.',
		extension: TEXTURE_LOD,
	},
	textureCubeLodEXT: {
		es3Name: 'textureLod',
		signature: 'vec4 textureCubeLodEXT(samplerCube sampler, vec3 coord, float lod)',
		description: 'Reads a cube map at a chosen blur level.',
		extension: TEXTURE_LOD,
	},
	texture2DGradEXT: {
		es3Name: 'textureGrad',
		signature: 'vec4 texture2DGradEXT(sampler2D sampler, vec2 coord, vec2 dPdx, vec2 dPdy)',
		description: 'Reads a 2D texture, you give how fast the position changes per pixel and the GPU picks the blur level from it.',
		extension: TEXTURE_LOD,
		params: TEXTURE_PARAMS,
	},
	texture2DProjGradEXT: {
		es3Name: 'textureProjGrad',
		signature: 'vec4 texture2DProjGradEXT(sampler2D sampler, vec3 coord, vec2 dPdx, vec2 dPdy)\nvec4 texture2DProjGradEXT(sampler2D sampler, vec4 coord, vec2 dPdx, vec2 dPdy)',
		description: 'Like `texture2DGradEXT`, but divides *coord.xy* by the last component of *coord* first.',
		extension: TEXTURE_LOD,
	},
	textureCubeGradEXT: {
		es3Name: 'textureGrad',
		signature: 'vec4 textureCubeGradEXT(samplerCube sampler, vec3 coord, vec3 dPdx, vec3 dPdy)',
		description: 'Like `texture2DGradEXT`, for a cube map.',
		extension: TEXTURE_LOD,
	},
	texture: {
		signature: `${withBias(
			'vec4 texture(sampler2D sampler, vec2 coord)',
			'vec4 texture(samplerCube sampler, vec3 coord)',
			'vec4 texture(sampler3D sampler, vec3 coord)',
			'vec4 texture(sampler2DArray sampler, vec3 coord)',
			'float texture(sampler2DShadow sampler, vec3 coord)',
			'float texture(samplerCubeShadow sampler, vec4 coord)',
		)}\nfloat texture(sampler2DArrayShadow sampler, vec4 coord)`,
		description: 'Reads a color from a texture.',
		details: `\`(0, 0)\` is the bottom-left corner and \`(1, 1)\` the top-right one, outside of that the wrap mode of the channel decides. ${INTEGER_TEXTURES}`,
		es1Unavailable: ES3_ONLY,
		params: TEXTURE_PARAMS,
		examples: ['vec2 uv = gl_FragCoord.xy / uResolution;', 'vec4 previous = texture(uBufferA, uv);'],
	},
	texelFetch: {
		signature: 'vec4 texelFetch(sampler2D sampler, ivec2 coord, int lod)\nvec4 texelFetch(sampler3D sampler, ivec3 coord, int lod)\nvec4 texelFetch(sampler2DArray sampler, ivec3 coord, int lod)',
		description: 'Reads one exact texel, without any blending between neighbors.',
		details: `Gives 0 outside the texture. Handy to read back data a buffer stored. ${INTEGER_TEXTURES}`,
		es1Unavailable: ES3_ONLY,
		params: { ...TEXTURE_PARAMS, coord: 'Position in texels, `(0, 0)` is the bottom-left one.' },
		examples: ['vec4 previous = texelFetch(uBufferA, ivec2(gl_FragCoord.xy), 0);'],
	},
	textureSize: {
		signature: 'ivec2 textureSize(sampler2D sampler, int lod)\nivec2 textureSize(samplerCube sampler, int lod)\nivec3 textureSize(sampler3D sampler, int lod)\nivec3 textureSize(sampler2DArray sampler, int lod)\nivec2 textureSize(sampler2DShadow sampler, int lod)\nivec2 textureSize(samplerCubeShadow sampler, int lod)\nivec3 textureSize(sampler2DArrayShadow sampler, int lod)',
		description: 'Width and height of a texture in texels.',
		es1Unavailable: ES3_ONLY,
		params: TEXTURE_PARAMS,
		examples: ['vec2 size = vec2(textureSize(uChannel0, 0));', 'float aspect = size.x / size.y;'],
	},
	textureLod: {
		signature: 'vec4 textureLod(sampler2D sampler, vec2 coord, float lod)\nvec4 textureLod(samplerCube sampler, vec3 coord, float lod)\nvec4 textureLod(sampler3D sampler, vec3 coord, float lod)\nvec4 textureLod(sampler2DArray sampler, vec3 coord, float lod)\nfloat textureLod(sampler2DShadow sampler, vec3 coord, float lod)',
		description: 'Like `texture`, at a chosen blur level (mipmap).',
		details: 'The channel needs the `Mipmap` filter for levels above 0. Unlike `texture`, it is safe inside an `if` or a loop.',
		es1Unavailable: ES3_ONLY,
		params: TEXTURE_PARAMS,
	},
	textureGrad: {
		signature: 'vec4 textureGrad(sampler2D sampler, vec2 coord, vec2 dPdx, vec2 dPdy)\nvec4 textureGrad(samplerCube sampler, vec3 coord, vec3 dPdx, vec3 dPdy)\nvec4 textureGrad(sampler3D sampler, vec3 coord, vec3 dPdx, vec3 dPdy)\nvec4 textureGrad(sampler2DArray sampler, vec3 coord, vec2 dPdx, vec2 dPdy)\nfloat textureGrad(sampler2DShadow sampler, vec3 coord, vec2 dPdx, vec2 dPdy)\nfloat textureGrad(samplerCubeShadow sampler, vec4 coord, vec3 dPdx, vec3 dPdy)\nfloat textureGrad(sampler2DArrayShadow sampler, vec4 coord, vec2 dPdx, vec2 dPdy)',
		description: 'Like `texture`, you give how fast the position changes per pixel and the GPU picks the blur level from it.',
		details: 'Removes the seams `fract` or `mod` leave on a repeated texture.',
		es1Unavailable: ES3_ONLY,
		params: TEXTURE_PARAMS,
		examples: ['vec4 tile = textureGrad(uChannel0, fract(uv * 4.0), dFdx(uv * 4.0), dFdy(uv * 4.0));'],
	},
	textureProj: {
		signature: withBias('vec4 textureProj(sampler2D sampler, vec3 coord)', 'vec4 textureProj(sampler2D sampler, vec4 coord)', 'vec4 textureProj(sampler3D sampler, vec4 coord)', 'float textureProj(sampler2DShadow sampler, vec4 coord)'),
		description: 'Like `texture`, but divides *coord* by its last component first.',
		es1Unavailable: ES3_ONLY,
	},
	textureProjLod: {
		signature: 'vec4 textureProjLod(sampler2D sampler, vec3 coord, float lod)\nvec4 textureProjLod(sampler2D sampler, vec4 coord, float lod)\nvec4 textureProjLod(sampler3D sampler, vec4 coord, float lod)\nfloat textureProjLod(sampler2DShadow sampler, vec4 coord, float lod)',
		description: 'Like `textureProj`, at a chosen blur level.',
		es1Unavailable: ES3_ONLY,
	},
	textureProjGrad: {
		signature: 'vec4 textureProjGrad(sampler2D sampler, vec3 coord, vec2 dPdx, vec2 dPdy)\nvec4 textureProjGrad(sampler2D sampler, vec4 coord, vec2 dPdx, vec2 dPdy)\nvec4 textureProjGrad(sampler3D sampler, vec4 coord, vec3 dPdx, vec3 dPdy)\nfloat textureProjGrad(sampler2DShadow sampler, vec4 coord, vec2 dPdx, vec2 dPdy)',
		description: 'Like `textureProj`, with the change per pixel of `textureGrad`.',
		es1Unavailable: ES3_ONLY,
	},
	textureOffset: {
		signature: withBias('vec4 textureOffset(sampler2D sampler, vec2 coord, ivec2 offset)', 'vec4 textureOffset(sampler3D sampler, vec3 coord, ivec3 offset)', 'vec4 textureOffset(sampler2DArray sampler, vec3 coord, ivec2 offset)', 'float textureOffset(sampler2DShadow sampler, vec3 coord, ivec2 offset)'),
		description: 'Like `texture`, shifted by a few whole texels. Faster than computing the neighbor\'s position yourself.',
		es1Unavailable: ES3_ONLY,
		params: TEXTURE_PARAMS,
		examples: ['vec4 right = textureOffset(uBufferA, uv, ivec2(1, 0));'],
	},
	texelFetchOffset: {
		signature: 'vec4 texelFetchOffset(sampler2D sampler, ivec2 coord, int lod, ivec2 offset)\nvec4 texelFetchOffset(sampler3D sampler, ivec3 coord, int lod, ivec3 offset)\nvec4 texelFetchOffset(sampler2DArray sampler, ivec3 coord, int lod, ivec2 offset)',
		description: 'Like `texelFetch`, shifted by a few texels.',
		es1Unavailable: ES3_ONLY,
		params: { ...TEXTURE_PARAMS, coord: 'Position in texels, `(0, 0)` is the bottom-left one.' },
	},
	textureLodOffset: {
		signature: 'vec4 textureLodOffset(sampler2D sampler, vec2 coord, float lod, ivec2 offset)\nvec4 textureLodOffset(sampler3D sampler, vec3 coord, float lod, ivec3 offset)\nvec4 textureLodOffset(sampler2DArray sampler, vec3 coord, float lod, ivec2 offset)\nfloat textureLodOffset(sampler2DShadow sampler, vec3 coord, float lod, ivec2 offset)',
		description: 'Like `textureLod`, shifted by a few texels.',
		es1Unavailable: ES3_ONLY,
	},
	textureGradOffset: {
		signature: 'vec4 textureGradOffset(sampler2D sampler, vec2 coord, vec2 dPdx, vec2 dPdy, ivec2 offset)\nvec4 textureGradOffset(sampler3D sampler, vec3 coord, vec3 dPdx, vec3 dPdy, ivec3 offset)\nvec4 textureGradOffset(sampler2DArray sampler, vec3 coord, vec2 dPdx, vec2 dPdy, ivec2 offset)\nfloat textureGradOffset(sampler2DShadow sampler, vec3 coord, vec2 dPdx, vec2 dPdy, ivec2 offset)\nfloat textureGradOffset(sampler2DArrayShadow sampler, vec4 coord, vec2 dPdx, vec2 dPdy, ivec2 offset)',
		description: 'Like `textureGrad`, shifted by a few texels.',
		es1Unavailable: ES3_ONLY,
	},
	textureProjOffset: {
		signature: withBias('vec4 textureProjOffset(sampler2D sampler, vec3 coord, ivec2 offset)', 'vec4 textureProjOffset(sampler2D sampler, vec4 coord, ivec2 offset)', 'vec4 textureProjOffset(sampler3D sampler, vec4 coord, ivec3 offset)', 'float textureProjOffset(sampler2DShadow sampler, vec4 coord, ivec2 offset)'),
		description: 'Like `textureProj`, shifted by a few texels.',
		es1Unavailable: ES3_ONLY,
	},
	textureProjLodOffset: {
		signature: 'vec4 textureProjLodOffset(sampler2D sampler, vec3 coord, float lod, ivec2 offset)\nvec4 textureProjLodOffset(sampler2D sampler, vec4 coord, float lod, ivec2 offset)\nvec4 textureProjLodOffset(sampler3D sampler, vec4 coord, float lod, ivec3 offset)\nfloat textureProjLodOffset(sampler2DShadow sampler, vec4 coord, float lod, ivec2 offset)',
		description: 'Like `textureProjLod`, shifted by a few texels.',
		es1Unavailable: ES3_ONLY,
	},
	textureProjGradOffset: {
		signature: 'vec4 textureProjGradOffset(sampler2D sampler, vec3 coord, vec2 dPdx, vec2 dPdy, ivec2 offset)\nvec4 textureProjGradOffset(sampler2D sampler, vec4 coord, vec2 dPdx, vec2 dPdy, ivec2 offset)\nvec4 textureProjGradOffset(sampler3D sampler, vec4 coord, vec3 dPdx, vec3 dPdy, ivec3 offset)\nfloat textureProjGradOffset(sampler2DShadow sampler, vec4 coord, vec2 dPdx, vec2 dPdy, ivec2 offset)',
		description: 'Like `textureProjGrad`, shifted by a few texels.',
		es1Unavailable: ES3_ONLY,
	},

	// Bits and packing
	floatBitsToInt: { signature: 'genIType floatBitsToInt(genType value)', description: 'The raw bits of a float, as an int.', es1Unavailable: ES3_ONLY },
	floatBitsToUint: {
		signature: 'genUType floatBitsToUint(genType value)',
		description: 'The raw bits of a float, as a uint.',
		details: 'A good start for a random hash: two floats that look alike have different bits.',
		es1Unavailable: ES3_ONLY,
		examples: ['uvec2 seed = floatBitsToUint(gl_FragCoord.xy);'],
	},
	intBitsToFloat: { signature: 'genType intBitsToFloat(genIType value)', description: 'The float stored in the raw bits of an int, the inverse of `floatBitsToInt`.', es1Unavailable: ES3_ONLY },
	uintBitsToFloat: { signature: 'genType uintBitsToFloat(genUType value)', description: 'The float stored in the raw bits of a uint, the inverse of `floatBitsToUint`.', es1Unavailable: ES3_ONLY },
	packHalf2x16: {
		signature: 'uint packHalf2x16(vec2 v)',
		description: 'Stores two floats in one uint, as 16-bit floats.',
		details: 'To keep the uint in a buffer, store `uintBitsToFloat(packed)` and read it back with `texelFetch`.',
		es1Unavailable: ES3_ONLY,
	},
	unpackHalf2x16: { signature: 'vec2 unpackHalf2x16(uint v)', description: 'Reads back the two floats of `packHalf2x16`.', es1Unavailable: ES3_ONLY },
	packUnorm2x16: { signature: 'uint packUnorm2x16(vec2 v)', description: 'Stores two numbers from 0 to 1 in one uint, 16 bits each.', es1Unavailable: ES3_ONLY },
	unpackUnorm2x16: { signature: 'vec2 unpackUnorm2x16(uint p)', description: 'Reads back the two numbers of `packUnorm2x16`.', es1Unavailable: ES3_ONLY },
	packSnorm2x16: { signature: 'uint packSnorm2x16(vec2 v)', description: 'Stores two numbers from -1 to 1 in one uint, 16 bits each.', es1Unavailable: ES3_ONLY },
	unpackSnorm2x16: { signature: 'vec2 unpackSnorm2x16(uint p)', description: 'Reads back the two numbers of `packSnorm2x16`.', es1Unavailable: ES3_ONLY },

	// Pixel derivatives
	dFdx: {
		signature: 'genType dFdx(genType p)',
		description: 'How much *p* changes from this pixel to the next one horizontally.',
		extension: DERIVATIVES,
		details: 'Pixels are computed in 2×2 groups, so it can give garbage inside an `if` that only some of them take.',
	},
	dFdy: {
		signature: 'genType dFdy(genType p)',
		description: 'How much *p* changes from this pixel to the next one vertically.',
		extension: DERIVATIVES,
	},
	fwidth: {
		signature: 'genType fwidth(genType p)',
		description: 'How much *p* changes over one pixel, `abs(dFdx(p)) + abs(dFdy(p))`.',
		extension: DERIVATIVES,
		examples: ['float edge = fwidth(d);', 'float alpha = 1.0 - smoothstep(-edge, edge, d);  // smooth edges at any zoom'],
	},

	// Built-in variables
	gl_Position: { signature: 'vec4 gl_Position', description: 'Output position of the vertex.', es1Unavailable: VERTEX_ONLY, es3Unavailable: VERTEX_ONLY },
	gl_PointSize: { signature: 'float gl_PointSize', description: 'Size of a point in pixels.', es1Unavailable: VERTEX_ONLY, es3Unavailable: VERTEX_ONLY },
	gl_VertexID: { signature: 'int gl_VertexID', description: 'Number of the current vertex.', es1Unavailable: VERTEX_ONLY, es3Unavailable: VERTEX_ONLY },
	gl_InstanceID: { signature: 'int gl_InstanceID', description: 'Number of the current instance.', es1Unavailable: VERTEX_ONLY, es3Unavailable: VERTEX_ONLY },
	gl_FragCoord: {
		signature: 'vec4 gl_FragCoord',
		description: '*(read-only)* Position of the current pixel: `.xy` in pixels from the bottom-left corner, at the pixel center (0.5, 1.5, …).',
		details: '`.z` and `.w` hold depth values, not useful for a fullscreen shader.',
		examples: ['vec2 uv = gl_FragCoord.xy / uResolution;  // 0 to 1 across the canvas', 'vec2 p = (2.0 * gl_FragCoord.xy - uResolution) / uResolution.y;  // centered, not stretched'],
	},
	gl_FragColor: {
		signature: 'vec4 gl_FragColor',
		description: 'Color of the current pixel, as red, green, blue, alpha from 0 to 1.',
		details: 'Buffers keep values outside 0..1 between frames when the GPU supports float textures.',
		es3Unavailable: 'WebGL 2 shaders declare their own output, `out vec4 outColor;`, and write the color to it.',
	},
	gl_FrontFacing: { signature: 'bool gl_FrontFacing', description: '*(read-only)* Always true here, Shayders draws one flat rectangle.' },
	gl_PointCoord: { signature: 'vec2 gl_PointCoord', description: '*(read-only)* Only works when drawing points, so it has no meaning here.' },
	gl_FragData: { signature: 'vec4 gl_FragData[gl_MaxDrawBuffers]', description: 'Several outputs at once, only `gl_FragData[0]` works without `GL_EXT_draw_buffers`.', es3Unavailable: 'WebGL 2 shaders declare their own output, `out vec4 outColor;`, and write the color to it.' },
	gl_FragDepthEXT: { signature: 'float gl_FragDepthEXT', description: 'Depth of the current pixel. Shayders has no depth buffer, so it changes nothing here.', es3Name: 'gl_FragDepth', extension: 'GL_EXT_frag_depth' },
	gl_FragDepth: { signature: 'float gl_FragDepth', description: 'Depth of the current pixel. Shayders has no depth buffer, so it changes nothing here.', es1Unavailable: ES3_ONLY },
	gl_MaxDrawBuffers: { signature: 'int gl_MaxDrawBuffers', description: '*(constant)* Number of outputs a shader can write.' },
	gl_MaxFragmentUniformVectors: { signature: 'int gl_MaxFragmentUniformVectors', description: '*(constant)* Room for uniforms, in `vec4`: at least 16 in WebGL 1 and 224 in WebGL 2.' },
	gl_MaxTextureImageUnits: { signature: 'int gl_MaxTextureImageUnits', description: '*(constant)* Number of textures a shader can read, at least 8 in WebGL 1 and 16 in WebGL 2.' },
	gl_MinProgramTexelOffset: { signature: 'int gl_MinProgramTexelOffset', description: '*(constant)* Smallest *offset* of `textureOffset`, -8 or lower.', es1Unavailable: ES3_ONLY },
	gl_MaxProgramTexelOffset: { signature: 'int gl_MaxProgramTexelOffset', description: '*(constant)* Largest *offset* of `textureOffset`, 7 or higher.', es1Unavailable: ES3_ONLY },
};

function docsOf(es3: boolean): Record<string, GlslDoc> {
	return Object.fromEntries(Object.entries(BUILTINS).map(([name, { es1Unavailable, es3Name, es3Signature, es3Unavailable, extension, ...doc }]) => [
		name,
		es3
			? {
				...doc,
				renamed: es3Name,
				signature: es3Signature ? `${doc.signature}\n${es3Signature}` : doc.signature,
				unavailable: es3Name ? `WebGL 2 shaders call it \`${es3Name}\`.` : es3Unavailable,
			}
			: { ...doc, extension, unavailable: es1Unavailable },
	]));
}

const ES1_DOCS = docsOf(false);
const ES3_DOCS = docsOf(true);

/** Built-in names of GLSL ES 3.00 (WebGL 2) or 1.00 (WebGL 1). Both lists have every name, `unavailable` marks the ones the version doesn't have. */
export function builtinDocs(es3: boolean): Readonly<Record<string, GlslDoc>> {
	return es3 ? ES3_DOCS : ES1_DOCS;
}

/** Uniforms Shayders feeds every frame, a shader only needs to declare the ones it reads. */
export const UNIFORM_DOCS: Record<string, { signature: string; description: string }> = {
	uTime: { signature: 'uniform float uTime', description: 'Seconds since the shader started, reset by Run.' },
	uResolution: { signature: 'uniform vec2 uResolution', description: 'Canvas size in pixels (width, height).' },
	uMouse: { signature: 'uniform vec3 uMouse', description: 'Mouse position in pixels from the bottom-left corner, like `gl_FragCoord`. `z` is 1.0 while a button is held.' },
	uMouseDrag: { signature: 'uniform vec4 uMouseDrag', description: 'Shadertoy\'s `iMouse`, in pixels from the bottom-left corner. `xy` follows the pointer while a button is held and stays after. `abs(zw)` is where the last press happened, `z` is positive while held, `w` only on the first frame. All 0 before the first press.' },
	uMouseMove: { signature: 'uniform vec4 uMouseMove', description: 'Total mouse movement in CSS pixels since the shader started, y up. `z` and `w` are 1.0 while the left and right buttons are held. Naming it makes a click on the picture capture the mouse until Escape, without the browser menu. Keep the previous value in a buffer to get the movement of a frame. A finger dragged on a touch screen moves it too, a tap sets `z`.' },
	uMouseWheel: { signature: 'uniform float uMouseWheel', description: 'Total wheel movement since the shader started, in notches, positive away from you. Naming it lets the canvas take the wheel once clicked, without scrolling the page.' },
	uDate: { signature: 'uniform vec4 uDate', description: 'Today\'s date: year, month (1-12), day (1-31), seconds since midnight with milliseconds.' },
	uFrameRate: { signature: 'uniform float uFrameRate', description: 'Frames per second, averaged over the last frames.' },
	uDeltaTime: { signature: 'uniform float uDeltaTime', description: 'Seconds since the previous frame.' },
	uFrameCount: { signature: 'uniform int uFrameCount', description: 'Frames drawn since the shader started, 1 on the first one. Handy to set up a buffer on the first frame.' },
	uAspect: { signature: 'uniform float uAspect', description: 'Width divided by height of the canvas.' },
	...Object.fromEntries(CHANNEL_UNIFORM_NAMES.map((name, id) => [name, {
		signature: `uniform sampler2D ${name}`,
		description: `Texture of channel ${id}: an image, a video, the webcam, the keyboard or a buffer.`,
	}])),
	...Object.fromEntries(BUFFER_UNIFORM_NAMES.map((name) => [name, {
		signature: `uniform sampler2D ${name}`,
		description: `Previous frame of Buffer ${name.at(-1)}, which can read itself to build on its own past. Read it at \`gl_FragCoord.xy / uResolution\`.`,
	}])),
};

/** Looked up with names typed in the shader: without a prototype, `constructor` is not a built-in. */
for (const table of [ES1_DOCS, ES3_DOCS, UNIFORM_DOCS]) Object.setPrototypeOf(table, null);
