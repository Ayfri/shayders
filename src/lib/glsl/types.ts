export interface GlslTypeDoc {
	description: string;
	/** Components of a vector, each with its name in the three swizzle sets. */
	components?: readonly (readonly [string, string, string])[];
	/** Missing from WebGL 1 (GLSL ES 1.00). */
	es3Only?: true;
}

const COMPONENTS = [['x', 'r', 's'], ['y', 'g', 't'], ['z', 'b', 'p'], ['w', 'a', 'q']] as const;
const VECTORS = [{ of: '`float`', prefix: '' }, { of: '`int`', prefix: 'i' }, { es3Only: true, of: '`uint`', prefix: 'u' }, { of: '`bool`', prefix: 'b' }] as const;

const SAMPLERS: Readonly<Record<string, string>> = {
	'2D': '2D texture',
	'2DArray': 'stack of 2D textures',
	'3D': '3D texture',
	Cube: 'cube map',
};
const INTEGER_SAMPLER = 'Channels and buffers hold colors, so they need the `sampler2D` version.';
const NO_TEXTURE = 'Shayders only has 2D textures to give, so nothing fills it.';

export const TYPE_DOCS: Record<string, GlslTypeDoc> = {
	bool: { description: '`true` or `false`.' },
	float: { description: 'Decimal number, written with a dot: `1.0`.' },
	int: { description: 'Whole number, written without a dot: `1`. Mixing it with a `float` is an error, convert it first: `float(i)`.' },
	uint: {
		description: 'Whole number from 0, written with a `u`: `5u`. It wraps around instead of overflowing, which makes it the type of choice for random hashes. It only has 16 bits on phones until you write `precision highp int;`.',
		es3Only: true,
	},
	void: { description: 'Return type of a function that returns nothing.' },
	sampler2DArrayShadow: { description: `Stack of depth textures. ${NO_TEXTURE}`, es3Only: true },
	sampler2DShadow: { description: `Depth texture. ${NO_TEXTURE}`, es3Only: true },
	samplerCubeShadow: { description: `Depth cube map. ${NO_TEXTURE}`, es3Only: true },
};
for (const size of [2, 3, 4]) {
	for (const { of, prefix, ...version } of VECTORS) TYPE_DOCS[`${prefix}vec${size}`] = { components: COMPONENTS.slice(0, size), description: `${size} ${of} values.`, ...version };
	TYPE_DOCS[`mat${size}`] = { description: `Matrix of ${size} columns and ${size} rows, \`m[column][row]\`. Its values are written column after column.` };
	for (const rows of [2, 3, 4]) TYPE_DOCS[`mat${size}x${rows}`] = { description: `Matrix of ${size} columns and ${rows} rows, \`m[column][row]\`. Its values are written column after column.`, es3Only: true };
}
for (const [shape, name] of Object.entries(SAMPLERS)) {
	TYPE_DOCS[`sampler${shape}`] = { description: shape === '2D' ? 'Texture to read with `texture2D`, or `texture` in WebGL 2: a channel or a buffer.' : `${name[0].toUpperCase()}${name.slice(1)}. ${NO_TEXTURE}`, ...(/2DArray|3D/.test(shape) ? { es3Only: true } : {}) };
	for (const [prefix, numbers] of [['i', 'whole numbers'], ['u', 'whole numbers from 0']]) {
		TYPE_DOCS[`${prefix}sampler${shape}`] = { description: `${name[0].toUpperCase()}${name.slice(1)} of ${numbers}. ${shape === '2D' ? INTEGER_SAMPLER : NO_TEXTURE}`, es3Only: true };
	}
}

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
