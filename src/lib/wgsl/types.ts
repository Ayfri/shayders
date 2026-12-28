/** `vec3f` is `{ name: 'vec3', args: [f32] }`. Numbers, formats and address spaces are types without arguments. */
export interface WgslType {
	readonly args: readonly WgslType[];
	readonly name: string;
}

export function type(name: string, ...args: WgslType[]): WgslType {
	return { args, name };
}

export const ABSTRACT_FLOAT = type('AbstractFloat');
export const ABSTRACT_INT = type('AbstractInt');
export const BOOL = type('bool');
export const F16 = type('f16');
export const F32 = type('f32');
export const I32 = type('i32');
export const U32 = type('u32');

const SUFFIX_TYPES: Readonly<Record<string, WgslType>> = { f: F32, h: F16, i: I32, u: U32 };
const SHORT_NAME_RE = /^(vec[234]|mat[234]x[234])([fhiu])$/;
const VECTOR_RE = /^vec([234])$/;
const MATRIX_RE = /^mat([234])x([234])$/;

/** @example expandAlias('vec3f') // vec3<f32> */
export function expandAlias(name: string): WgslType | null {
	const match = SHORT_NAME_RE.exec(name);
	return match && (match[1].startsWith('vec') || /[fh]/.test(match[2])) ? type(match[1], SUFFIX_TYPES[match[2]]) : null;
}

/** Splits at the commas outside every bracket. */
function splitArguments(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		if ('<(['.includes(text[i])) depth++;
		else if (')]'.includes(text[i]) || (text[i] === '>' && text[i - 1] !== '-')) depth--;
		else if (text[i] === ',' && depth === 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	return [...parts, text.slice(start)].map((part) => part.trim()).filter(Boolean);
}

/** Reads a type written in the documentation tables. */
export function parseType(text: string): WgslType {
	const open = text.indexOf('<');
	if (open < 0) return expandAlias(text) ?? type(text);
	return type(text.slice(0, open), ...splitArguments(text.slice(open + 1, text.lastIndexOf('>'))).map(parseType));
}

/** Shortest way to write the type, `vec3f` rather than `vec3<f32>`. */
export function typeText({ args, name }: WgslType): string {
	if (args.length === 0) return name;
	const suffix = args.length === 1 && (VECTOR_RE.test(name) || MATRIX_RE.test(name)) ? Object.keys(SUFFIX_TYPES).find((letter) => SUFFIX_TYPES[letter].name === args[0].name) : undefined;
	return suffix ? `${name}${suffix}` : `${name}<${args.map(typeText).join(', ')}>`;
}

export function sameType(a: WgslType, b: WgslType): boolean {
	return a.name === b.name && a.args.length === b.args.length && a.args.every((arg, index) => sameType(arg, b.args[index]));
}

/** Number of components of a vector, 0 for anything else. */
export function vectorSize({ name }: WgslType): number {
	return Number(VECTOR_RE.exec(name)?.[1] ?? 0);
}

export function matrixSize({ name }: WgslType): { columns: number; rows: number } | null {
	const match = MATRIX_RE.exec(name);
	return match && { columns: Number(match[1]), rows: Number(match[2]) };
}

/** Component type of a vector or matrix, the type itself for a scalar. */
export function scalarOf(value: WgslType): WgslType {
	return vectorSize(value) || matrixSize(value) ? value.args[0] ?? value : value;
}

export function isNumericScalar({ name }: WgslType): boolean {
	return /^(?:Abstract(?:Int|Float)|[iu]32|f16|f32)$/.test(name);
}

export function isAbstract(value: WgslType): boolean {
	return value.name.startsWith('Abstract') || value.args.some(isAbstract);
}

/** Type a `let` or `var` gets from an untyped number: `1` becomes an `i32`, `1.0` an `f32`. */
export function concrete(value: WgslType): WgslType {
	if (value.name === 'AbstractInt') return I32;
	if (value.name === 'AbstractFloat') return F32;
	return isAbstract(value) ? type(value.name, ...value.args.map(concrete)) : value;
}

/** Whether a value of type `from` can be used where `to` is expected: only untyped numbers convert on their own. */
export function convertsTo(from: WgslType, to: WgslType): boolean {
	if (from.name === 'AbstractInt' && isNumericScalar(to)) return true;
	if (from.name === 'AbstractFloat' && /^(?:AbstractFloat|f16|f32)$/.test(to.name)) return true;
	return from.name === to.name && from.args.length === to.args.length && from.args.every((arg, index) => convertsTo(arg, to.args[index]));
}

/** Type two operands or arguments agree on, null when neither converts to the other. */
export function commonType(a: WgslType, b: WgslType): WgslType | null {
	return convertsTo(a, b) ? b : convertsTo(b, a) ? a : null;
}

/** What the `T` of a built-in function stands for. */
export type TypeDomain = 'float' | 'floatScalar' | 'floatVector' | 'int' | 'intScalar' | 'number' | 'numberScalar' | 'signed';

export const DOMAIN_DOCS: Readonly<Record<TypeDomain, string>> = {
	float: '`T` is a float or a vector of floats.',
	floatScalar: '`T` is `f32` or `f16`.',
	floatVector: '`T` is a vector of floats.',
	int: '`T` is `i32`, `u32` or a vector of them.',
	intScalar: '`T` is `i32` or `u32`.',
	number: '`T` is any number or a vector of numbers.',
	numberScalar: '`T` is any number type.',
	signed: '`T` is a number or vector that can be negative.',
};

const DOMAIN_SCALARS: Readonly<Record<TypeDomain, RegExp>> = {
	float: /^(?:f16|f32|AbstractFloat)$/,
	floatScalar: /^(?:f16|f32|AbstractFloat)$/,
	floatVector: /^(?:f16|f32|AbstractFloat)$/,
	int: /^(?:[iu]32|AbstractInt)$/,
	intScalar: /^(?:[iu]32|AbstractInt)$/,
	number: /./,
	numberScalar: /./,
	signed: /^(?!u32)/,
};

/** Fits a value into a domain, `sin(1)` turns its untyped integer into a float. Null when it can't. */
function intoDomain(value: WgslType, domain: TypeDomain): WgslType | null {
	const scalar = scalarOf(value);
	const size = vectorSize(value);
	if (!isNumericScalar(scalar) || matrixSize(value) || (size > 0 && domain.endsWith('Scalar')) || (size === 0 && domain === 'floatVector')) return null;
	if (DOMAIN_SCALARS[domain].test(scalar.name)) return value;
	return scalar.name === 'AbstractInt' ? (size ? type(value.name, ABSTRACT_FLOAT) : ABSTRACT_FLOAT) : null;
}

export interface Parameter {
	name: string;
	type: WgslType;
}

export interface Overload {
	/** The line of the documentation it comes from. */
	label: string;
	name: string;
	parameters: Parameter[];
	result: WgslType | null;
}

/** @example parseOverload('fn step(edge: T, x: T) -> T') */
export function parseOverload(label: string): Overload {
	const match = /^fn (\w+)(?:<T>)?\((.*)\)(?: -> (.+))?$/.exec(label)!;
	return {
		label,
		name: match[1],
		parameters: splitArguments(match[2]).map((parameter) => {
			const [name, value] = parameter.split(/:\s*/);
			return { name, type: parseType(value) };
		}),
		result: match[3] ? parseType(match[3]) : null,
	};
}

type Bindings = Map<string, WgslType>;

/** Functions that take any texture of the right dimension, their documentation lists one per dimension. */
const ANY_TEXTURE_RE = /^texture(?:Dimensions|Num(?:Layers|Levels|Samples))$/;

/** Matches one argument with the type its parameter is documented with, null when they don't fit, else how close they are. */
function unify(pattern: WgslType, value: WgslType, bindings: Bindings, domain: TypeDomain | undefined, functionName: string): number | null {
	if (/^(?:T2?|S|I|E|F|N|AM|AS)$/.test(pattern.name) && pattern.args.length === 0) {
		const wanted = pattern.name === 'T' && domain ? intoDomain(value, domain) : value;
		const bound = bindings.get(pattern.name);
		const agreed = wanted && bound ? commonType(bound, wanted) : wanted;
		if (!agreed) return null;
		bindings.set(pattern.name, agreed);
		return 2;
	}
	const size = pattern.name === 'vecN' ? vectorSize(value) : 0;
	const matrix = /^mat[CR]x[CR]$/.test(pattern.name) ? matrixSize(value) : null;
	if (size || matrix) {
		if (size) bindings.set('N', type(String(size)));
		if (matrix) {
			if (pattern.name === 'matCxC' && matrix.columns !== matrix.rows) return null;
			bindings.set(pattern.name[3], type(String(matrix.columns)));
			bindings.set(pattern.name[5], type(String(matrix.rows)));
		}
		return unify(pattern.args[0], value.args[0], bindings, domain, functionName);
	}
	if (ANY_TEXTURE_RE.test(functionName) && value.name.startsWith('texture_')) {
		const dimension = (name: string) => (name.includes('_1d') ? 1 : name.includes('_3d') ? 3 : 2);
		return dimension(pattern.name) === dimension(value.name) ? 1 : null;
	}
	/** A pointer can leave its access mode out. */
	if (pattern.name === value.name && (pattern.args.length <= value.args.length || pattern.name === 'ptr')) {
		let score = 3;
		for (const [index, arg] of pattern.args.slice(0, value.args.length).entries()) {
			const fit = unify(arg, value.args[index], bindings, domain, functionName);
			if (fit === null) return null;
			score = Math.min(score, fit);
		}
		return score;
	}
	if (convertsTo(value, pattern)) return 2;
	/** These functions take both kinds of integers, `vec4<CF>` depends on the texture format. */
	if (/^(?:buffer|quad|subgroup|texture)/.test(functionName) && ((pattern.name === 'i32' && value.name === 'u32') || pattern.name === 'CF')) return 1;
	return null;
}

function channelOf(format: WgslType | undefined): WgslType {
	return format?.name.endsWith('sint') ? I32 : format?.name.endsWith('uint') ? U32 : F32;
}

/** Replaces the letters of a documented type with what the arguments said they are, null when one is still unknown. */
function substitute(pattern: WgslType, bindings: Bindings): WgslType | null {
	if (pattern.args.length === 0) {
		const bound = bindings.get(pattern.name);
		if (bound) return bound;
		if (pattern.name === 'S' && bindings.has('T')) return scalarOf(bindings.get('T')!);
		if (pattern.name === 'T2') return null;
		if (pattern.name === 'CF') return channelOf(bindings.get('F'));
		return /^(?:T|S|I|E|F|N|AM|AS)$/.test(pattern.name) ? null : pattern;
	}
	const known = pattern.name === 'ptr' && !bindings.has('AM') ? pattern.args.filter(({ name }) => name !== 'AM') : pattern.args;
	const args = known.map((arg) => substitute(arg, bindings));
	const name = pattern.name.replace(/^vecN$/, () => `vec${bindings.get('N')?.name ?? 'N'}`)
		.replace(/^mat([CR])x([CR])$/, (_, columns: string, rows: string) => `mat${bindings.get(columns)?.name ?? columns}x${bindings.get(rows)?.name ?? rows}`);
	return args.every((arg) => arg !== null) && !/N$|^mat.*[CR]/.test(name) ? type(name, ...args) : null;
}

export interface ResolvedCall {
	index: number;
	/** Types with their letters replaced by the ones of this call, null where the arguments don't tell. */
	parameters: (WgslType | null)[];
	result: WgslType | null;
}

/**
 * Picks the overload whose parameters fit the arguments best. Unknown (null) arguments fit anything, and the call may still miss its last ones.
 * @param templateArgument The `u32` of `bitcast<u32>(x)`.
 */
export function resolveOverload(overloads: readonly Overload[], args: readonly (WgslType | null)[], domain?: TypeDomain, templateArgument?: WgslType | null): ResolvedCall | null {
	let best: { bindings: Bindings; index: number; score: number } | null = null;
	for (const [index, { name, parameters }] of overloads.entries()) {
		if (args.length > parameters.length) continue;
		const bindings: Bindings = new Map(templateArgument ? [['T', templateArgument]] : []);
		let score = parameters.length === args.length ? 1 : 0;
		const fits = args.every((arg, position) => {
			const fit = arg ? unify(parameters[position].type, arg, bindings, domain, name) : 0;
			if (fit !== null) score += fit * 2;
			return fit !== null;
		});
		if (fits && (!best || score > best.score)) best = { bindings, index, score };
	}
	if (!best) return null;
	const { bindings, index } = best;
	const { parameters, result } = overloads[index];
	return { index, parameters: parameters.map((parameter) => substitute(parameter.type, bindings)), result: result && substitute(result, bindings) };
}

/** Whether some overload can give a value of this type. */
export function canReturn(overloads: readonly Overload[], wanted: WgslType, domain?: TypeDomain): boolean {
	return overloads.some(({ name, result }) => result !== null && unify(result, wanted, new Map(), domain, name) !== null);
}

/** Signature with the letters replaced by the types of the call: `fn mix(from: vec3f, to: vec3f, amount: f32) -> vec3f`. */
export function concreteLabel({ label, name, parameters, result }: Overload, call: ResolvedCall): string {
	if (call.parameters.includes(null) || (result && !call.result)) return label;
	const returned = call.result && typeText(concrete(call.result));
	const template = label.startsWith(`fn ${name}<T>`) && returned ? `<${returned}>` : '';
	const list = parameters.map((parameter, index) => `${parameter.name}: ${typeText(concrete(call.parameters[index]!))}`).join(', ');
	return `fn ${name}${template}(${list})${returned ? ` -> ${returned}` : ''}`;
}

/** Ways to build a vector or a matrix, `vec3f` takes `(value)`, `(x, y, z)`, `(x, yz)` and `(xy, z)`. */
export function constructorsOf(built: WgslType): Parameter[][] {
	const scalar = built.args[0] ?? type('T');
	const matrix = matrixSize(built);
	if (matrix) return [Array.from({ length: matrix.columns }, (_, column) => ({ name: `column${column}`, type: type(`vec${matrix.rows}`, scalar) }))];
	const size = vectorSize(built);
	const partitions = (from: number): Parameter[][] => (from === size ? [[]] : Array.from({ length: size - from }, (_, extra) => extra + 1).flatMap((length) => (
		length === size ? [] : partitions(from + length).map((rest) => [{ name: SWIZZLE_SETS[0].slice(from, from + length), type: length === 1 ? scalar : type(`vec${length}`, scalar) }, ...rest])
	)));
	return size ? [[{ name: 'value', type: scalar }], ...partitions(0)] : [];
}

/** Component names of the two sets a vector can be read with. */
export const SWIZZLE_SETS = ['xyzw', 'rgba'] as const;

/** Type of `v.name`, null when the vector doesn't have these components. */
export function swizzleType(value: WgslType, name: string): WgslType | null {
	const size = vectorSize(value);
	if (!size || name.length > 4 || !SWIZZLE_SETS.some((set) => [...name].every((component) => set.slice(0, size).includes(component)))) return null;
	return name.length === 1 ? value.args[0] : type(`vec${name.length}`, value.args[0]);
}

/** Members of the values some built-in functions return. */
export function resultMembers({ args: [value], name }: WgslType): Readonly<Record<string, WgslType>> | null {
	if (name === '__atomic_compare_exchange_result') return { exchanged: BOOL, old_value: value };
	if (name === '__modf_result') return { fract: value, whole: value };
	if (name !== '__frexp_result') return null;
	const exponent = isAbstract(value) ? ABSTRACT_INT : I32;
	return { exp: vectorSize(value) ? type(value.name, exponent) : exponent, fract: value };
}

/** Type of an arithmetic, bit or comparison operator, null when the operands don't fit or one is unknown. */
export function binaryType(operator: string, left: WgslType | null, right: WgslType | null): WgslType | null {
	if (operator === '&&' || operator === '||') return BOOL;
	const shape = left ?? right;
	if (/^(?:==|!=|<=?|>=?)$/.test(operator)) return shape && (vectorSize(shape) ? type(shape.name, BOOL) : BOOL);
	if (operator === '<<' || operator === '>>') return left && right && !isAbstract(right) ? concrete(left) : left;
	if (!left || !right) return null;

	const leftMatrix = matrixSize(left);
	const rightMatrix = matrixSize(right);
	const scalar = commonType(scalarOf(left), scalarOf(right));
	if (!scalar) return null;
	if (operator === '*' && (leftMatrix || rightMatrix)) {
		if (leftMatrix && rightMatrix) return leftMatrix.columns === rightMatrix.rows ? type(`mat${rightMatrix.columns}x${leftMatrix.rows}`, scalar) : null;
		if (leftMatrix) return vectorSize(right) ? (vectorSize(right) === leftMatrix.columns ? type(`vec${leftMatrix.rows}`, scalar) : null) : type(left.name, scalar);
		return vectorSize(left) ? (vectorSize(left) === rightMatrix!.rows ? type(`vec${rightMatrix!.columns}`, scalar) : null) : type(right.name, scalar);
	}
	if (left.name === right.name && left.args.length === right.args.length) return left.args.length ? type(left.name, scalar) : scalar;
	if (vectorSize(left) && isNumericScalar(right)) return type(left.name, scalar);
	if (vectorSize(right) && isNumericScalar(left)) return type(right.name, scalar);
	return isNumericScalar(left) && isNumericScalar(right) ? scalar : null;
}
