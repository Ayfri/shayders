export interface GlslTypeDoc {
	description: string;
	/** Shown as "struct equivalent" in hover */
	struct: string;
	/** Component sets for swizzle generation. Each inner array is one component
	 *  written as [xyzw-alias, rgba-alias, stpq-alias]. */
	components?: readonly (readonly [string, string, string])[];
	/** Missing from WebGL 1 (GLSL ES 1.00). */
	es3Only?: true;
}

const INTEGER_SAMPLER = 'Reads whole numbers. Channels and buffers hold colors, so they need the `sampler2D` version.';
const NO_TEXTURE = 'Shayders only has 2D textures to give, so nothing fills it.';

export const TYPE_DOCS: Record<string, GlslTypeDoc> = {
	// Scalars
	float: {
		description: '32-bit floating-point scalar.',
		struct: 'float',
	},
	int: {
		description: '32-bit signed integer scalar.',
		struct: 'int',
	},
	uint: {
		description: 'Unsigned integer scalar, written with a `u`: `5u`. It wraps around instead of overflowing, which makes it the type of choice for random hashes. It only has 16 bits on phones until you write `precision highp int;`.',
		es3Only: true,
		struct: 'uint',
	},
	bool: {
		description: 'Boolean scalar (`true` / `false`).',
		struct: 'bool',
	},
	void: {
		description: 'No value (used as function return type).',
		struct: 'void',
	},

	// Float vectors
	vec2: {
		description: '2-component floating-point vector.',
		struct: 'struct vec2 {\n  float x, y;  // or .r .g / .s .t\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't']],
	},
	vec3: {
		description: '3-component floating-point vector.',
		struct: 'struct vec3 {\n  float x, y, z;  // or .r .g .b / .s .t .p\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p']],
	},
	vec4: {
		description: '4-component floating-point vector.',
		struct: 'struct vec4 {\n  float x, y, z, w;  // or .r .g .b .a / .s .t .p .q\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p'], ['w', 'a', 'q']],
	},

	// Integer vectors
	ivec2: {
		description: '2-component signed integer vector.',
		struct: 'struct ivec2 {\n  int x, y;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't']],
	},
	ivec3: {
		description: '3-component signed integer vector.',
		struct: 'struct ivec3 {\n  int x, y, z;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p']],
	},
	ivec4: {
		description: '4-component signed integer vector.',
		struct: 'struct ivec4 {\n  int x, y, z, w;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p'], ['w', 'a', 'q']],
	},

	// Unsigned integer vectors
	uvec2: {
		description: '2-component unsigned integer vector.',
		es3Only: true,
		struct: 'struct uvec2 {\n  uint x, y;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't']],
	},
	uvec3: {
		description: '3-component unsigned integer vector.',
		es3Only: true,
		struct: 'struct uvec3 {\n  uint x, y, z;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p']],
	},
	uvec4: {
		description: '4-component unsigned integer vector.',
		es3Only: true,
		struct: 'struct uvec4 {\n  uint x, y, z, w;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p'], ['w', 'a', 'q']],
	},

	// Boolean vectors
	bvec2: {
		description: '2-component boolean vector.',
		struct: 'struct bvec2 {\n  bool x, y;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't']],
	},
	bvec3: {
		description: '3-component boolean vector.',
		struct: 'struct bvec3 {\n  bool x, y, z;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p']],
	},
	bvec4: {
		description: '4-component boolean vector.',
		struct: 'struct bvec4 {\n  bool x, y, z, w;\n}',
		components: [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p'], ['w', 'a', 'q']],
	},

	// Matrices (column-major)
	mat2: {
		description: '2×2 column-major floating-point matrix.',
		struct: 'struct mat2 {\n  vec2 col0, col1;\n  // Access: m[col][row]\n}',
	},
	mat3: {
		description: '3×3 column-major floating-point matrix.',
		struct: 'struct mat3 {\n  vec3 col0, col1, col2;\n  // Access: m[col][row]\n}',
	},
	mat4: {
		description: '4×4 column-major floating-point matrix.',
		struct: 'struct mat4 {\n  vec4 col0, col1, col2, col3;\n  // Access: m[col][row]\n}',
	},
	mat2x2: { description: '2 columns × 2 rows matrix.', es3Only: true, struct: 'mat2x2' },
	mat2x3: { description: '2 columns × 3 rows matrix.', es3Only: true, struct: 'mat2x3' },
	mat2x4: { description: '2 columns × 4 rows matrix.', es3Only: true, struct: 'mat2x4' },
	mat3x2: { description: '3 columns × 2 rows matrix.', es3Only: true, struct: 'mat3x2' },
	mat3x3: { description: '3 columns × 3 rows matrix.', es3Only: true, struct: 'mat3x3' },
	mat3x4: { description: '3 columns × 4 rows matrix.', es3Only: true, struct: 'mat3x4' },
	mat4x2: { description: '4 columns × 2 rows matrix.', es3Only: true, struct: 'mat4x2' },
	mat4x3: { description: '4 columns × 3 rows matrix.', es3Only: true, struct: 'mat4x3' },
	mat4x4: { description: '4 columns × 4 rows matrix.', es3Only: true, struct: 'mat4x4' },

	// Samplers
	sampler2D:       { description: 'Handle to a 2D texture unit.', struct: 'sampler2D' },
	sampler3D:       { description: `Handle to a 3D texture unit. ${NO_TEXTURE}`, es3Only: true, struct: 'sampler3D' },
	samplerCube:     { description: `Handle to a cube-map texture unit. ${NO_TEXTURE}`, struct: 'samplerCube' },
	sampler2DArray:  { description: `Handle to a stack of 2D textures. ${NO_TEXTURE}`, es3Only: true, struct: 'sampler2DArray' },
	sampler2DShadow: { description: `Handle to a 2D depth/shadow texture. ${NO_TEXTURE}`, es3Only: true, struct: 'sampler2DShadow' },
	samplerCubeShadow: { description: `Handle to a cube-map shadow texture. ${NO_TEXTURE}`, es3Only: true, struct: 'samplerCubeShadow' },
	sampler2DArrayShadow: { description: `Handle to a stack of shadow textures. ${NO_TEXTURE}`, es3Only: true, struct: 'sampler2DArrayShadow' },
	isampler2D:      { description: `Handle to a 2D texture of signed integers. ${INTEGER_SAMPLER}`, es3Only: true, struct: 'isampler2D' },
	isampler3D:      { description: `Handle to a 3D texture of signed integers. ${NO_TEXTURE}`, es3Only: true, struct: 'isampler3D' },
	isamplerCube:    { description: `Handle to a cube map of signed integers. ${NO_TEXTURE}`, es3Only: true, struct: 'isamplerCube' },
	isampler2DArray: { description: `Handle to a stack of 2D textures of signed integers. ${NO_TEXTURE}`, es3Only: true, struct: 'isampler2DArray' },
	usampler2D:      { description: `Handle to a 2D texture of unsigned integers. ${INTEGER_SAMPLER}`, es3Only: true, struct: 'usampler2D' },
	usampler3D:      { description: `Handle to a 3D texture of unsigned integers. ${NO_TEXTURE}`, es3Only: true, struct: 'usampler3D' },
	usamplerCube:    { description: `Handle to a cube map of unsigned integers. ${NO_TEXTURE}`, es3Only: true, struct: 'usamplerCube' },
	usampler2DArray: { description: `Handle to a stack of 2D textures of unsigned integers. ${NO_TEXTURE}`, es3Only: true, struct: 'usampler2DArray' },
};

/** Looked up with words typed in the shader: without a prototype, `constructor` and `toString` are not types. */
Object.setPrototypeOf(TYPE_DOCS, null);

export const GLSL_TYPES = Object.keys(TYPE_DOCS);

// Swizzle generation

/**
 * Returns all valid swizzle strings for the given GLSL vector type.
 * Results are ordered: single-component first, then multi, using xyzw set
 * primarily, with rgba / stpq aliases appended.
 */
export function getSwizzles(type: string): string[] {
	const doc = TYPE_DOCS[type];
	if (!doc?.components) return [];
	const comps = doc.components;

	const result: string[] = [];

	for (let setIdx = 0; setIdx < 3; setIdx++) {
		const set = comps.map((c) => c[setIdx]);

		// 1-component
		for (const c of set) result.push(c);

		// 2-component
		for (const a of set) {
			for (const b of set) {
				result.push(a + b);
			}
		}

		// 3-component (repeat components allowed, output can have more components than source)
		for (const a of set) {
			for (const b of set) {
				for (const c of set) {
					result.push(a + b + c);
				}
			}
		}

		// 4-component
		for (const a of set) {
			for (const b of set) {
				for (const c of set) {
					for (const d of set) {
						result.push(a + b + c + d);
					}
				}
			}
		}
	}

	// Deduplicate
	return [...new Set(result)];
}
