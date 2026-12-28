/** A slider or a color picker made from numbers written in a shader, setting it rewrites those numbers in the code. */
export interface Tweak {
	/** Described by a comment of the author. */
	annotated: boolean;
	bufferId: string;
	/** Made from the names in the code, so a shared link survives edits made elsewhere in the shader. */
	id: string;
	integer: boolean;
	kind: 'color' | 'number';
	label: string;
	max: number;
	min: number;
	/** Where each number is written, its suffix left out so a rewrite keeps it. */
	spans: { end: number; start: number }[];
	step: number;
	values: number[];
}

interface Candidate {
	name: string;
	numbers: NumberToken[];
	/** Declared on its own, like `float size = 0.5;`, clearer to a visitor than a number inside a formula. */
	standalone: boolean;
}

interface NumberToken {
	decimals: number;
	end: number;
	integer: boolean;
	start: number;
	value: number;
}

interface CodeBuffer {
	code: string;
	id: string;
}

const NUMBER_RE = /(?<![\w.])(\d+\.\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+|\d+)([fFhiuU]?)(?![\w.])/g;
/** `float size = `, `size = `, `let size: f32 = `, `#define SIZE `, up to where the value starts. */
const ASSIGNED_NAME_RE = /(?:#[ \t]*define[ \t]+(\w+)[ \t]|\b(\w+)(?:\.\w+)?\s*(?::\s*[\w<>]+\s*)?[-+*/]?=(?!=))/;
const RANGE_RE = /\/\/[ \t]*(.*?)[ \t]*\[\s*(?:(color)|(hide)|(-?[\d.]+)\s*,\s*(-?[\d.]+))\s*\]/;
const VECTOR_RE = /^\s*vec3(?:f|<f32>)?\s*\(\s*[\d.]+[fh]?\s*,\s*[\d.]+[fh]?\s*,\s*[\d.]+[fh]?\s*\)\s*$/;
/** Their numbers are only there to look random, moving them turns the picture into other noise. */
const RANDOM_FUNCTION_RE = /hash|rand|noise/i;
const PLAIN_VALUES = new Set([0, 0.5, 1, 2]);

/**
 * Lists what a visitor can change in a shader, the most promising first. A comment at the end of a line names its control,
 * sets its range or hides it. `SlidersHelp.svelte` explains these comments to authors.
 * @example findTweaks([{ code: 'float size = 0.5; // Petal size [0, 2]', id: 'image' }])[0].label // 'Petal size'
 */
export function findTweaks(buffers: CodeBuffer[]): Tweak[] {
	const annotated: Tweak[] = [];
	const standalones: Tweak[] = [];
	const others: Tweak[] = [];
	const ids = new Map<string, number>();

	for (const { code, id: bufferId } of buffers) {
		const masked = code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
		const randomRanges = findRandomFunctions(masked);
		let lineStart = 0;
		for (const line of masked.split('\n')) {
			const start = lineStart;
			lineStart += line.length + 1;
			const range = RANGE_RE.exec(code.slice(start, start + line.length));
			if (range?.[3]) continue;
			for (const candidate of findCandidates(line, start)) {
				const { name, numbers, standalone } = candidate;
				const color = numbers.length === 3;
				const tweak: Tweak = {
					annotated: range !== null,
					bufferId,
					id: '',
					/** A color written `vec3(0, 0.5, 1)` still takes any shade. */
					integer: !color && numbers[0].integer,
					kind: color ? 'color' : 'number',
					label: humanize(name),
					...(color ? { max: 1, min: 0, step: 0.001 } : defaultRange(numbers[0])),
					spans: numbers.map(({ end, start: from }) => ({ end, start: from })),
					values: numbers.map(({ value }) => value),
				};
				if (range) {
					if (range[2] && !color) continue;
					if (range[1]) tweak.label = range[1];
					if (range[4] && !color) Object.assign(tweak, explicitRange(Number(range[4]), Number(range[5]), tweak.integer));
				} else if (!isWorthShowing(candidate, randomRanges)) {
					continue;
				}
				const key = `${bufferId}.${name}`;
				const count = (ids.get(key) ?? 0) + 1;
				ids.set(key, count);
				tweak.id = count === 1 ? key : `${key}.${count}`;
				if (!range && count > 1) tweak.label += ` ${count}`;
				(range ? annotated : standalone ? standalones : others).push(tweak);
				/** One comment describes one control: the first of its line. */
				if (range) break;
			}
		}
	}

	return [...annotated, ...standalones, ...others];
}

/** Writes new values into the code the tweaks were found in. Values outside of a range are brought back into it. */
export function applyTweaks<Buffer extends CodeBuffer>(buffers: Buffer[], tweaks: Tweak[], values: Readonly<Record<string, number[]>>): Buffer[] {
	return buffers.map((buffer) => {
		const edits = tweaks
			.filter(({ bufferId, id }) => bufferId === buffer.id && values[id])
			.flatMap((tweak) => tweak.spans.map((span, index) => ({ ...span, text: formatNumber(tweak, clampValue(tweak, values[tweak.id][index])) })))
			.sort((left, right) => right.start - left.start);
		if (edits.length === 0) return buffer;
		const code = edits.reduce((text, { end, start, text: number }) => {
			/** `a -0.5` turned negative would read as `a --0.5`, a decrement. */
			const space = number.startsWith('-') && /[-+]/.test(text[start - 1] ?? '') ? ' ' : '';
			return text.slice(0, start) + space + number + text.slice(end);
		}, buffer.code);
		return { ...buffer, code };
	});
}

/** @example encodeTweaks({ 'image.size': [0.5] }) // 'image.size=0.5' */
export function encodeTweaks(values: Readonly<Record<string, number[]>>): string {
	/** Significant digits, a fixed number of decimals zeroes small values. 9 hold any float of a shader and whole numbers up to a billion. */
	return new URLSearchParams(Object.entries(values).map(([id, numbers]) => [id, numbers.map((value) => Number(value.toPrecision(9))).join('_')])).toString();
}

/** Keeps the entries that match a tweak of this shader, a link can hold anything. */
export function decodeTweaks(text: string, tweaks: Tweak[]): Record<string, number[]> {
	const params = new URLSearchParams(text);
	return Object.fromEntries(tweaks.flatMap((tweak) => {
		const numbers = params.get(tweak.id)?.split('_').map(Number);
		if (numbers?.length !== tweak.values.length || !numbers.every(Number.isFinite)) return [];
		return [[tweak.id, numbers.map((value) => clampValue(tweak, value))]];
	}));
}

function clampValue({ integer, max, min }: Tweak, value: number): number {
	const clamped = Math.min(max, Math.max(min, value));
	return integer ? Math.round(clamped) : clamped;
}

function defaultRange({ integer, value }: NumberToken): Pick<Tweak, 'max' | 'min' | 'step'> {
	/** Whole numbers are often loop or array sizes: zero doesn't compile, and more than a large one can freeze the visitor's GPU. */
	if (integer) return { max: value > 32 ? value : Math.max(4, value * 2), min: Math.min(1, value), step: 1 };
	const size = Math.abs(value) || 1;
	return explicitRange(value < 0 ? -3 * size : 0, value < 0 ? 0 : 3 * size, false);
}

function explicitRange(from: number, to: number, integer: boolean): Pick<Tweak, 'max' | 'min' | 'step'> {
	const [min, max] = from <= to ? [from, to] : [to, from];
	const step = integer ? 1 : 10 ** Math.floor(Math.log10((max - min || 1) / 100));
	return { max: Number(max.toPrecision(6)), min: Number(min.toPrecision(6)), step };
}

function findCandidates(line: string, lineStart: number): Candidate[] {
	if (/^\s*(?:#(?!\s*define\b)|(?:layout|precision|struct)\b)|\bfor\s*\(|@/.test(line)) return [];
	const assigned = ASSIGNED_NAME_RE.exec(line);
	const name = assigned?.[1] ?? assigned?.[2] ?? /\breturn\b/.exec(line)?.[0];
	if (!name) return [];
	const valueStart = assigned ? assigned.index + assigned[0].length : 0;
	const value = line.slice(valueStart).replace(/;\s*$/, '');
	const numbers = Array.from(value.matchAll(NUMBER_RE)).flatMap((match) => {
		const before = value.slice(0, match.index);
		/** Array sizes and indexes need whole constants. */
		if (/\[\s*$/.test(before)) return [];
		const negative = /(?:^|[-+*/(,=<>?:]|\breturn)\s*-\s*$/.test(before);
		const start = negative ? before.lastIndexOf('-') : match.index;
		const token: NumberToken = {
			decimals: match[1].split('.')[1]?.length ?? 0,
			end: lineStart + valueStart + match.index + match[1].length,
			/** `1f` and `1h` are floats. */
			integer: /^\d+$/.test(match[1]) && !/[fh]/i.test(match[2]),
			start: lineStart + valueStart + start,
			value: Number(match[1]) * (negative ? -1 : 1),
		};
		return [token];
	});
	if (numbers.length === 3 && VECTOR_RE.test(value) && numbers.every(({ value: channel }) => channel >= 0 && channel <= 1)) return [{ name, numbers, standalone: true }];
	const standalone = numbers.length === 1 && /^[\s()]*-?\s*[\d.]+(?:[eE][+-]?\d+)?[fFhiuU]?[\s()]*$/.test(value);
	return numbers.map((number) => ({ name, numbers: [number], standalone }));
}

/** @returns the position of each function that makes random numbers. */
function findRandomFunctions(masked: string): { end: number; start: number }[] {
	return Array.from(masked.matchAll(/\b(\w+)\s*\([^(){};]*\)\s*(?:->\s*[^{;]*)?\{/g)).flatMap((match) => {
		if (!RANDOM_FUNCTION_RE.test(match[1])) return [];
		let depth = 1;
		let end = match.index + match[0].length;
		while (depth > 0 && end < masked.length) {
			if (masked[end] === '{') depth += 1;
			else if (masked[end] === '}') depth -= 1;
			end += 1;
		}
		return [{ end, start: match.index }];
	});
}

/** 4 decimals hold a color byte, a finer slider gets one more than its step. `toFixed` never writes `1e-7`. */
function formatNumber({ integer, step }: Tweak, value: number): string {
	if (integer) return String(value);
	return value.toFixed(Math.max(4, 1 - Math.round(Math.log10(step)))).replace(/(?<=\.\d+?)0+$/, '');
}

/** @example humanize('petalSize') // 'Petal size' */
function humanize(name: string): string {
	const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/_+/g, ' ').trim().toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

function isWorthShowing({ name, numbers, standalone }: Candidate, randomRanges: { end: number; start: number }[]): boolean {
	const [first] = numbers;
	if (numbers.length === 3) return true;
	if (/^(?:PI|TAU|TWO_?PI|HALF_?PI|EPS\w*|E)$/i.test(name)) return false;
	if (standalone) return first.value !== 0;
	if (first.integer || name === 'return' || first.decimals > 3 || Math.abs(first.value) >= 100 || PLAIN_VALUES.has(Math.abs(first.value))) return false;
	return !randomRanges.some(({ end, start }) => first.start >= start && first.start < end);
}
