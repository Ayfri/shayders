import { ASSIGN_OPS, type Declaration, type FunctionInfo, GlslUnit, type Range, SCALARS, STATEMENT_KEYWORDS } from '#lib/glsl/unit.js';
import { declaresEs3 } from '#lib/glsl/version.js';

export interface ProbePoint {
	/** The value as the user reads it: `p.y`, `d`, `map()`. */
	name: string;
	type: string;
	kind: 'assignment' | 'declaration' | 'return';
	/** Token indices of the statement, `end` is its `;`. */
	start: number;
	end: number;
	/** What is shown: the assigned target, the declared name or the returned expression. */
	value: Range;
}

/** Types that read as a color. */
const SHOWN_TYPE_RE = /^(?:bool|int|uint|float|[biu]?vec[234])$/;

const points = new WeakMap<GlslUnit, ReadonlyMap<number, ProbePoint>>();
let instrumented: { code: string | null; line: number; source: string } | null = null;

/** What an index reads: the scalar of a vector, the column of a matrix. */
function elementType(type: string): string | null {
	const vector = /^([biu]?)vec[234]$/.exec(type);
	if (vector) return SCALARS[vector[1]];
	const matrix = /^mat([234])(?:x([234]))?$/.exec(type);
	return matrix ? `vec${matrix[2] ?? matrix[1]}` : null;
}

/** Type of an assigned target, through indexes and members. `chainType` keeps the type of the whole array, vector or matrix. */
function targetType(unit: GlslUnit, { end, start }: Range): string | null {
	const name = unit.text(start);
	const declaration = unit.resolveDeclaration(name, start);
	let type = declaration?.type ?? unit.identifierType(name, start);
	let array = declaration ? declaration.arrayOpen >= 0 : name === 'gl_FragData';
	for (let i = start + 1; i < end && type; i++) {
		if (unit.text(i) === '[' && unit.match[i] > i) {
			if (!array) type = elementType(type);
			array = false;
			i = unit.match[i];
		} else if (unit.text(i) === '.' && !array) {
			const member = unit.text(++i);
			for (const source of [unit, ...unit.shared]) {
				const field = source.structs.get(type)?.fields.get(member);
				array ||= !!field && (source.text(field.nameIndex + 1) === '[' || source.text(field.nameIndex - 1) === ']');
			}
			type = unit.memberType(type, member);
		} else return null;
	}
	return array ? null : type;
}

function pointOf(unit: GlslUnit, fn: FunctionInfo, start: number, end: number, declaration: Declaration | undefined): ProbePoint | null {
	let kind: ProbePoint['kind'];
	let type: string | null;
	let value: Range;
	if (unit.text(start) === 'return') {
		/** `return;` has no value, `return a, b;` can't be one argument, and `float[2] f()` returns an array. */
		if (end === start + 1 || unit.expressionEnd(start + 1) !== end || unit.text(fn.nameIndex - 1) === ']') return null;
		[kind, type, value] = ['return', fn.returnType, { end, start: start + 1 }];
	} else if (declaration) {
		/** The value is read in a second statement, outside the `if` or the loop. */
		if (unit.isControlBody(start)) return null;
		[kind, type, value] = ['declaration', declaration.type, { end: declaration.nameIndex + 1, start: declaration.nameIndex }];
	} else {
		if (STATEMENT_KEYWORDS.has(unit.text(start))) return null;
		let operator = start;
		while (operator < end && !ASSIGN_OPS.has(unit.text(operator))) {
			operator = (unit.text(operator) === '(' || unit.text(operator) === '[') && unit.match[operator] > operator ? unit.match[operator] + 1 : operator + 1;
		}
		/** The target is read a second time, it must not write anything, not even in a function it calls. */
		const writes = unit.tokens.slice(start, operator).some(({ text }) => text === '++' || text === '--' || ASSIGN_OPS.has(text)
			|| (unit.findFunctions(text).length > 0 && !unit.isPureFunction(text)));
		if (operator === end || writes) return null;
		value = { end: operator, start };
		[kind, type] = ['assignment', targetType(unit, value)];
	}
	if (!type || !SHOWN_TYPE_RE.test(type)) return null;
	const name = kind === 'return' ? `${fn.name}()` : unit.tokens.slice(value.start, value.end).map(({ text }) => text).join('');
	return { end, kind, name, start, type, value };
}

/** Statements whose value can be shown, by the 1-based line they start on. The last one of a line wins. */
export function probePoints(unit: GlslUnit): ReadonlyMap<number, ProbePoint> {
	const known = points.get(unit);
	if (known) return known;
	/** By statement, the last initialized declarator wins. */
	const declared = new Map(unit.declarations
		.filter((declaration) => declaration.initStart >= 0 && declaration.arrayOpen < 0)
		.map((declaration) => [declaration.statementStart, declaration]));
	const found = new Map<number, ProbePoint>();
	for (const fn of unit.functions) {
		for (let i = fn.bodyOpen + 1; i < fn.bodyClose; i++) {
			const text = unit.text(i);
			/** `for` headers and conditions have no statement of their own. */
			if ((text === '(' || text === '[') && unit.match[i] > i) i = unit.match[i];
			else if (unit.tokens[i].kind === 'ident' && unit.isStatementStart(i)) {
				const end = unit.statementEnd(i);
				const point = end < 0 ? null : pointOf(unit, fn, i, end, declared.get(i));
				if (point) found.set(unit.position(unit.tokens[i].start).line, point);
			}
		}
	}
	points.set(unit, found);
	return found;
}

/** Offset the prelude goes to: the top, or below the `#version` and `#extension` lines, which must come before any code. */
function preludeOffset(unit: GlslUnit): number {
	let after = -1;
	let depth = 0;
	let open = false;
	for (let i = 0; unit.tokens[i]?.kind === 'directive'; i++) {
		const text = unit.text(i);
		const word = /^#\s*(\w*)/.exec(text)![1];
		if (word.startsWith('if')) depth++;
		else if (word === 'endif') depth--;
		/** `buildPassSource` moves `#version 300 es` to the very top itself. Inside an `#if`, the prelude goes after its `#endif`. */
		if (word === 'extension' || (word === 'version' && !declaresEs3(text)) || (open && word === 'endif')) {
			after = i;
			open = depth > 0;
		}
	}
	return after < 0 ? 0 : unit.source.indexOf('\n', unit.tokens[after].end) + 1;
}

/**
 * What the tap writes from the value it gets. Alpha stays 0 until the line runs, negative numbers show in red.
 * `#extension` lines can push the prelude below macros of Common, so it only names keywords and its own variables: no swizzle, no `mod`.
 */
function tapBody(type: string, probe: string): string {
	const size = /vec([234])$/.exec(type)?.[1];
	const value = `${probe}V`;
	const scalar = `${probe}S`;
	if (!size) return `highp float ${scalar} = float(${value}); ${probe} = ${scalar} < 0.0 ? vec4(-${scalar}, 0.0, 0.0, 1.0) : vec4(vec3(${scalar}), 1.0);`;
	return `${probe} = ${size === '2' ? `vec4(vec2(${value}), 0.0, 1.0)` : `vec4(vec3(${value}), 1.0)`};`;
}

/** The color on screen: the probed value, or a gray checkerboard where the line never ran. A smaller output takes the first components. */
function colorBody(output: string, probe: string): string {
	const cell = `${probe}N`;
	return `int ${cell} = int(gl_FragCoord[0] / 8.0) + int(gl_FragCoord[1] / 8.0); return ${output}(${probe}[3] > 0.0 ? ${probe} : vec4(vec3(0.08 + 0.06 * float(${cell} - ${cell} / 2 * 2)), 1.0));`;
}

function build(source: string, line: number): string | null {
	const unit = new GlslUnit(source);
	const point = probePoints(unit).get(line);
	const mains = unit.tokens.filter(({ text }, i) => text === 'main' && unit.text(i - 1) === 'void' && unit.text(i + 1) === '(');
	const outs = unit.es3 ? unit.declarations.filter((declaration) => declaration.kind === 'global' && declaration.qualifier === 'out') : [];
	/** The canvas shows location 0. */
	const out = outs.find(({ nameIndex, statementStart }) => /\blocation = 0\b/.test(unit.shape(statementStart, nameIndex))) ?? outs.at(0);
	if (!point || mains.length === 0 || (unit.es3 && !out)) return null;
	/** WebGL 1 rejects a shader writing both `gl_FragColor` and `gl_FragData`. */
	const output = out?.name ?? (unit.macroWords.has('gl_FragData') || unit.tokens.some(({ text }) => text === 'gl_FragData') ? 'gl_FragData[0]' : 'gl_FragColor');

	let probe = '_shyProbe';
	while (source.includes(probe)) probe += 'x';
	const tap = `${probe}Tap`;
	const { end, kind, type, value } = point;
	const semicolon = unit.tokens[end];
	const edits: [start: number, end: number, text: string][] = mains.map((main) => [main.start, main.end, `${probe}Main`]);

	/** Every edit stays on its line, so compile errors keep the line numbers of the code. */
	if (kind === 'return') {
		const from = unit.tokens[value.start].start;
		edits.push([from, from, `${tap}(`], [semicolon.start, semicolon.start, ')']);
	} else {
		const call = `${tap}(${unit.shape(value.start, value.end)})`;
		/** The comma keeps `if (x) y = 1.0; else y = 2.0;` one statement per branch. */
		edits.push(kind === 'assignment' ? [semicolon.start, semicolon.start, `, ${call}`] : [semicolon.end, semicolon.end, ` ${call};`]);
	}
	/** Returning instead of discarding keeps on screen a value reached before. */
	for (const fn of unit.functions) {
		if (fn.name !== 'main' && fn.name !== 'mainImage') continue;
		for (const token of unit.tokens.slice(fn.bodyOpen, fn.bodyClose)) {
			if (token.text === 'discard') edits.push([token.start, token.end, 'return']);
		}
	}
	const offset = preludeOffset(unit);
	/** The prelude sits above the `precision` of the code. */
	const precision = type.startsWith('b') ? '' : 'highp ';
	const outputType = out?.type ?? 'vec4';
	/** The color is computed here too: macros and globals of the code would apply to it after them. */
	const prelude = [
		`highp vec4 ${probe} = vec4(0.0);`,
		`${precision}${type} ${tap}(${precision}${type} ${probe}V) { ${tapBody(type, probe)} return ${probe}V; }`,
		`highp ${outputType} ${probe}Color() { ${colorBody(outputType, probe)} }`,
	].join(' ');
	edits.push([offset, offset, `${prelude}\n#line ${unit.position(offset).line}\n`]);

	const code = edits.sort(([a], [b]) => b - a).reduce((text, [from, to, replacement]) => text.slice(0, from) + replacement + text.slice(to), source);
	return `${code}\nvoid main() { ${probe}Main(); ${output} = ${probe}Color(); }`;
}

/**
 * `source`, Common then the tab, drawing the value of the statement on `line` instead of the picture. Null when there is nothing to show.
 * The last result is kept, a slider tick asks up to three times for the same one.
 */
export function instrument(source: string, line: number): string | null {
	if (instrumented?.source !== source || instrumented.line !== line) instrumented = { code: build(source, line), line, source };
	return instrumented.code;
}
