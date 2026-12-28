import type { GlslDiagnostic, GlslFix, GlslSeverity, GlslTextEdit } from '#lib/glsl/lint.js';
import { BUILTIN_FUNCTIONS } from '#lib/wgsl/builtins.js';
import {
	COMPARISON_FUNCTIONS, GLSL_TYPES, MISSING_FUNCTIONS, RENAMED_FUNCTIONS, RESERVED_WORDS, SHADERTOY_INPUTS, TEXTURE_FUNCTIONS,
} from '#lib/wgsl/glsl-habits.js';
import { BUFFER_SAMPLER_NAME, channelSamplerName, OUTPUT_NAME, WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import {
	BINARY_PRECEDENCE, type BinaryExpr, type CallExpr, type Declaration, type Expr, type FunctionDeclaration, type GlslGroup, type NameExpr, type Range, type VariableDeclaration,
} from '#lib/wgsl/syntax.js';
import { isAbstract, isNumericScalar, sameType, scalarOf, SWIZZLE_SETS, typeText, vectorSize } from '#lib/wgsl/types.js';
import { childrenOf, rootName, WgslUnit } from '#lib/wgsl/unit.js';
import { BUILTIN_VALUE_DOCS, TYPE_DOCS } from '#lib/wgsl/vocabulary.js';
import { fieldOf } from '#lib/wgsl/workspace.js';

const IDEMPOTENT_FUNCTIONS = new Set(['abs', 'ceil', 'floor', 'fract', 'normalize', 'round', 'saturate', 'sign', 'trunc']);
/** Functions that compare neighboring pixels, a compute shader has none. */
export const DERIVATIVE_RE = /^(?:dpd[xy]|fwidth)(?:Coarse|Fine)?$|^textureSample(?:Bias|Compare)?$/;
const HALF_TYPE_RE = /^(?:f16|vec[234]h|mat[234]x[234]h)$/;
const DECLARATION_LABELS: Readonly<Record<VariableDeclaration['kind'], string>> = {
	alias: 'Alias', const: 'Constant', let: 'Value', member: 'Member', override: 'Constant', param: 'Parameter', var: 'Variable',
};

/** Optimal string alignment distance, a swapped pair of letters (`sni` → `sin`) costs 1. */
function editDistance(a: string, b: string): number {
	const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
	for (let i = 1; i <= a.length; i++) {
		for (let j = 1; j <= b.length; j++) {
			rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
		}
	}
	return rows[a.length][b.length];
}

function literalValue(expr: Expr): number | null {
	if (expr.kind === 'group') return literalValue(expr.inner);
	if (expr.kind === 'unary' && expr.operator === '-') {
		const value = literalValue(expr.operand);
		return value === null ? null : -value;
	}
	if (expr.kind !== 'literal' || !/^\d*\.?\d/.test(expr.text) || /^0x/i.test(expr.text)) return null;
	return Number.parseFloat(expr.text);
}

/** Cheap to write twice: `x`, `ray.dir`, `v[0]`. */
function isSimple(expr: Expr): boolean {
	if (expr.kind === 'name') return expr.templateArgs === null;
	if (expr.kind === 'member') return isSimple(expr.object);
	return expr.kind === 'literal' || (expr.kind === 'index' && isSimple(expr.object) && isSimple(expr.index));
}

/** Extensions a buffer uses, with the first token that needs each. */
function usedExtensions(unit: WgslUnit): Map<string, number> {
	const used = new Map<string, number>();
	const add = (extension: string | undefined, index: number) => {
		if (extension && !used.has(extension)) used.set(extension, index);
	};
	for (const name of unit.syntax.names) {
		const extension = HALF_TYPE_RE.test(name.name) ? 'f16' : BUILTIN_FUNCTIONS[name.name]?.enable;
		if (extension && !unit.resolve(name)) add(extension, name.start);
	}
	for (const [index, { kind, text }] of unit.syntax.tokens.entries()) if (kind === 'number' && text.endsWith('h')) add('f16', index);
	for (const { name, start } of unit.syntax.attributes) {
		if (name === 'builtin') add(BUILTIN_VALUE_DOCS[unit.text(start + 3)]?.enable, start + 3);
		else if (name === 'blend_src') add('dual_source_blending', start + 1);
		else if (name === 'subgroup_size') add('subgroup_size_control', start + 1);
	}
	return used;
}

class WgslLinter {
	private readonly diagnostics: GlslDiagnostic[] = [];
	private readonly calls: ReadonlyMap<NameExpr, CallExpr>;
	/** Tokens a rewrite of the whole declaration already covers. */
	private readonly covered = new Set<number>();
	private readonly sharedNames: ReadonlySet<string>;
	private readonly unit: WgslUnit;

	constructor(source: string, shared: readonly string[]) {
		this.unit = new WgslUnit(source, shared.map((other) => new WgslUnit(other)));
		this.calls = new Map(this.unit.syntax.calls.map((call) => [call.callee, call]));
		this.sharedNames = new Set(this.unit.shared.flatMap(({ syntax }) => [...syntax.mentions, ...syntax.names.map(({ name }) => name)]));
	}

	run(): GlslDiagnostic[] {
		this.checkHabits();
		this.checkNames();
		this.checkExtensions();
		this.checkEntryPoints();
		this.checkDeclarations();
		this.checkStatements();
		for (const call of this.unit.syntax.calls) if (!this.unit.resolve(call.callee)) this.checkCall(call);
		for (const binary of this.unit.syntax.binaries) this.checkArithmetic(binary);
		return this.diagnostics.sort((a, b) => a.start - b.start);
	}

	private report(code: string, severity: GlslSeverity, range: Range, message: string, fixes: GlslFix[] = [], unnecessary = false): void {
		const { tokens } = this.unit.syntax;
		this.diagnostics.push({ code, end: tokens[range.end - 1].end, fixes, message, severity, start: tokens[range.start].start, ...(unnecessary && { unnecessary }) });
	}

	private at(index: number): Range {
		return { end: index + 1, start: index };
	}

	private fix(title: string, ...edits: GlslTextEdit[]): GlslFix {
		return { edits, preferred: true, title };
	}

	private replace({ end, start }: Range, text: string): GlslTextEdit {
		const { tokens } = this.unit.syntax;
		return { end: tokens[end - 1].end, start: tokens[start].start, text };
	}

	private insertBefore(index: number, text: string): GlslTextEdit {
		const { start } = this.unit.syntax.tokens[index];
		return { end: start, start, text };
	}

	private insertAfter(index: number, text: string): GlslTextEdit {
		const { end } = this.unit.syntax.tokens[index];
		return { end, start: end, text };
	}

	/** Removes a range with the lines it fills, so no blank line is left behind. */
	private remove(range: Range): GlslTextEdit {
		const { source, syntax: { tokens } } = this.unit;
		const start = tokens[range.start].start;
		const { end } = tokens[range.end - 1];
		const lineStart = source.lastIndexOf('\n', start - 1) + 1;
		const newline = source.indexOf('\n', end);
		const lineEnd = newline < 0 ? source.length : newline;
		const trailing = /^[ \t]*/.exec(source.slice(end, lineEnd))![0].length;
		if (source.slice(lineStart, start).trim() !== '' || end + trailing !== lineEnd) return { end: end + trailing, start, text: '' };
		let removeEnd = newline < 0 ? lineEnd : lineEnd + 1;
		const blankAfter = /^[ \t]*\n/.exec(source.slice(removeEnd))?.[0].length ?? 0;
		if (blankAfter > 0 && (lineStart === 0 || /\n[ \t]*\n$/.test(source.slice(0, lineStart)))) removeEnd += blankAfter;
		return { end: removeEnd, start: lineStart, text: '' };
	}

	private indentAt(index: number): string {
		const { source, syntax: { tokens } } = this.unit;
		return /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', tokens[index].start - 1) + 1))![0];
	}

	/** Wraps `text` when the operators around the range bind as tightly as its own. */
	private inContext({ end, start }: Range, text: string, precedence: number): string {
		const { tokens } = this.unit.syntax;
		const previous = this.unit.text(start - 1);
		const isUnary = /^[-!~*&]$/.test(previous) && !(tokens[start - 2]?.kind !== 'punct' || /^[)\]]$/.test(this.unit.text(start - 2)));
		const before = isUnary ? 11 : BINARY_PRECEDENCE[previous] ?? 0;
		const next = this.unit.text(end);
		const after = next === '.' || next === '[' ? 11 : BINARY_PRECEDENCE[next] ?? 0;
		return before >= precedence || after > precedence ? `(${text})` : text;
	}

	/** GLSL syntax, each with the WGSL way to write it. */
	private checkHabits(): void {
		const { habits, ternaries, tokens } = this.unit.syntax;
		for (const habit of habits) {
			if (habit.kind === 'precision') this.report('glsl-precision', 'error', habit, 'WGSL has no precision qualifiers, every f32 is highp.', [this.fix('Remove this line', this.remove(habit))]);
			else if (habit.kind === 'variables') this.checkGlslVariables(habit.group);
			else if (habit.kind === 'function') this.checkGlslFunction(habit.fn);
			else if (habit.kind === 'do') {
				const close = this.unit.syntax.match[habit.start + 1];
				const condition = this.unit.slice({ end: habit.end - (this.unit.text(habit.end - 1) === ';' ? 1 : 0), start: close + 2 });
				const indent = this.indentAt(habit.start);
				const fixes = this.unit.text(close + 1) === 'while' ? [this.fix('Change to a loop', this.replace(this.at(habit.start), 'loop'), this.replace({ end: habit.end, start: close }, `\n${indent}  continuing { break if !${condition}; }\n${indent}}`))] : [];
				this.report('glsl-do', 'error', this.at(habit.start), 'WGSL has no do-while, a loop can test its condition at the end with continuing { break if …; }.', fixes);
			} else if (!habits.some((other) => other !== habit && other.kind === 'braceless' && other.start >= habit.start && other.end <= habit.end)) {
				const onNewLine = this.unit.source.slice(tokens[habit.start - 1].end, tokens[habit.start].start).includes('\n');
				const edits = onNewLine
					? [this.insertAfter(habit.start - 1, ' {'), this.insertAfter(habit.end - 1, `\n${this.indentAt(habit.start - 1)}}`)]
					: [this.insertBefore(habit.start, '{ '), this.insertAfter(habit.end - 1, ' }')];
				this.report('braces', 'error', habit, 'WGSL always wants braces around the body of if, else, for and while.', [this.fix('Add braces', ...edits)]);
			}
		}

		for (const ternary of ternaries) {
			const isNested = ternaries.some((other) => other !== ternary && other.start >= ternary.start && other.end <= ternary.end);
			const canFix = !isNested && this.unit.isPure(ternary.left) && this.unit.isPure(ternary.right);
			const text = `select(${this.unit.slice(ternary.right)}, ${this.unit.slice(ternary.left)}, ${this.unit.slice(ternary.condition)})`;
			this.report('ternary', 'error', ternary, `WGSL has no '? :'. select(falseValue, trueValue, condition) picks a value, it computes both.`, canFix ? [this.fix('Change to select()', this.replace(ternary, text))] : []);
		}

		for (const [index, { kind, text }] of tokens.entries()) if (kind === 'directive') this.checkDirective(index, text);
	}

	private checkDirective(index: number, text: string): void {
		const define = /^#\s*define\s+(\w+)(\()?\s*(.*)$/s.exec(text.replace(/\\\n/g, ' '));
		if (!define) {
			const isObsolete = /^#\s*(?:version|extension|pragma)\b/.test(text);
			this.report('preprocessor', 'error', this.at(index), 'WGSL has no preprocessor.', isObsolete ? [this.fix('Remove this line', this.remove(this.at(index)))] : []);
			return;
		}
		const [, name, isFunction, rest] = define;
		const value = rest.replace(/\/\/.*|\/\*.*?\*\//g, '').trim();
		const unit = new WgslUnit(`const ${name} = ${value};`);
		const declaration = unit.syntax.module.declarations[0];
		const constants = new Set([...this.unit.syntax.tokens.flatMap(({ kind, text: other }) => (kind === 'directive' ? /^#\s*define\s+(\w+)/.exec(other)?.[1] ?? [] : [])), ...this.unit.syntax.module.declarations.filter(({ kind }) => kind === 'const').map((constant) => constant.name)]);
		const isConstant = !isFunction && declaration?.kind === 'const' && declaration.init?.kind !== 'error' && declaration.end === unit.syntax.tokens.length && unit.syntax.mentions.size === 0
			&& unit.syntax.names.every((used) => used.name !== name && (constants.has(used.name) || (TYPE_DOCS[used.name] ?? BUILTIN_FUNCTIONS[used.name])));
		this.report(
			'preprocessor', 'error', this.at(index),
			isFunction ? 'WGSL has no preprocessor, write a function instead of this macro.' : 'WGSL has no preprocessor, a constant does the same.',
			isConstant ? [this.fix(`Change to 'const ${name}'`, this.replace(this.at(index), `const ${name} = ${value};`))] : [],
		);
	}

	private wgslType(group: GlslGroup, index: number): string {
		const declared = this.unit.text(group.typeIndex);
		const base = GLSL_TYPES[declared] ?? declared;
		const array = group.arrays[index];
		return array ? `array<${base}${array.end > array.start ? `, ${this.unit.slice(array)}` : ''}>` : base;
	}

	/** Rewrites every declarator in place, what they are initialized with keeps its own fixes. */
	private glslEdits(group: GlslGroup, write: (declaration: VariableDeclaration, type: string) => string, separator: string): GlslTextEdit[] {
		return group.declarations.map((declaration, index) => {
			const open = declaration.nameIndex + 1;
			/** An array still being typed has no `]`, the rewrite then stops at the name. */
			const close = this.unit.text(open) === '[' ? this.unit.syntax.match[open] : -1;
			const end = close < 0 ? open : close + 1;
			const start = index === 0 ? group.start : declaration.nameIndex - 1;
			return this.replace({ end, start }, (index === 0 ? '' : separator) + write(declaration, this.wgslType(group, index)));
		});
	}

	private isConstant(expr: Expr): boolean {
		if (expr.kind === 'error') return false;
		if (expr.kind === 'name') {
			const found = this.unit.resolve(expr);
			return found ? found.declaration.kind === 'const' : Boolean(TYPE_DOCS[expr.name] ?? GLSL_TYPES[expr.name] ?? BUILTIN_FUNCTIONS[expr.name]);
		}
		return childrenOf(expr).every((child) => this.isConstant(child));
	}

	private cover({ end, start }: Range): void {
		for (let index = start; index < end; index++) this.covered.add(index);
	}

	private checkGlslVariables(group: GlslGroup): void {
		const [first] = group.declarations;
		if (!first) return;
		const { qualifiers } = group;
		this.cover({ end: first.nameIndex, start: group.start });
		const range = { end: first.nameIndex + 1, start: group.start };
		if (qualifiers.includes('uniform')) {
			const areInputs = group.declarations.every(({ name }) => WGSL_INPUTS[name]);
			this.report('glsl-declaration', 'error', range, areInputs ? `WGSL shaders read '${first.name}' without declaring it.` : 'Shayders has no input with this name, WGSL shaders read the existing ones without declaring them.', areInputs ? [this.fix('Remove this declaration', this.remove(group))] : []);
			return;
		}
		if (qualifiers.includes('out')) {
			this.report('glsl-declaration', 'error', range, 'WGSL has no output variables, the @fragment function returns the color.');
			return;
		}
		if (qualifiers.some((qualifier) => qualifier === 'in' || qualifier === 'varying' || qualifier === 'attribute')) {
			this.report('glsl-declaration', 'error', range, 'WGSL has no input variables, they are parameters of the entry point, like @location(0) uv: vec2f.');
			return;
		}
		const isLocal = first.scope.parent !== null;
		const inHeader = this.unit.text(group.start - 1) === '(';
		const keywordOf = (declaration: VariableDeclaration) => {
			if (!isLocal) return qualifiers.includes('const') ? 'const' : 'var<private>';
			if (qualifiers.includes('const') && declaration.init && this.isConstant(declaration.init)) return 'const';
			return declaration.init && !this.unit.references(declaration).some(({ assigned }) => assigned) ? 'let' : 'var';
		};
		const write = (declaration: VariableDeclaration, type: string) => `${keywordOf(declaration)} ${declaration.name}: ${type}`;
		const canFix = !(inHeader && group.declarations.length > 1);
		const example = write(first, this.wgslType(group, 0));
		this.report('glsl-declaration', 'error', range, `WGSL writes the name first: '${example}'.`, canFix ? [this.fix(`Change to '${example}'`, ...this.glslEdits(group, write, `;\n${this.indentAt(group.start)}`))] : []);
	}

	private checkGlslFunction(fn: FunctionDeclaration): void {
		const { params } = fn;
		const open = fn.nameIndex + 1;
		const close = this.unit.syntax.match[open];
		this.cover({ end: fn.nameIndex, start: fn.start });
		for (const param of params) this.cover(param);
		const range = { end: fn.nameIndex + 1, start: fn.start };
		if (close < 0) return;
		const isEmpty = params.length === 0 || (params.length === 1 && params[0].name === 'void');
		if (fn.name === 'main' && isEmpty && !fn.returns) {
			const header = '@fragment\nfn main(@builtin(position) pos: vec4f) -> @location(0) vec4f';
			this.report('glsl-function', 'error', range, 'A WGSL image shader is a @fragment function that takes the pixel position and returns the color.', [this.fix('Change to a @fragment function', this.replace({ end: close + 1, start: fn.start }, header))]);
			return;
		}
		if (params.some((param) => param.glsl?.qualifiers.some((qualifier) => qualifier === 'out' || qualifier === 'inout'))) {
			this.report('glsl-function', 'error', range, `WGSL functions start with fn. Instead of an 'out' or 'inout' parameter, return the value or take a pointer: p: ptr<function, vec3f>.`);
			return;
		}
		const returns = fn.returns ? this.wgslName(this.unit.slice(fn.returns)) : '';
		const edits = [
			this.replace({ end: fn.nameIndex + 1, start: fn.start }, `fn ${fn.name}`),
			...(isEmpty && params.length ? [this.replace(params[0], '')] : params.flatMap((param) => (param.glsl ? this.glslEdits(param.glsl, ({ name }, type) => `${name}: ${type}`, ', ') : []))),
			...(returns ? [this.insertAfter(close, ` -> ${returns}`)] : []),
		];
		this.report('glsl-function', 'error', range, `WGSL functions start with fn and give their type at the end: 'fn ${fn.name}(…)${returns && ` -> ${returns}`}'.`, [this.fix('Change to a WGSL function', ...edits)]);
	}

	private wgslName(name: string): string {
		return GLSL_TYPES[name] ?? name;
	}

	/** GLSL variables, types and functions that nothing in the shader declares. */
	private checkNames(): void {
		const { declarations, names } = this.unit.syntax;
		for (const declaration of declarations) {
			if ((declaration.kind !== 'member' && declaration.kind !== 'param') || !declaration.glsl || declaration.glsl.declarations[0] !== declaration || this.covered.has(declaration.start)) continue;
			const group = declaration.glsl;
			this.cover(group);
			const isMember = declaration.kind === 'member';
			const edits = this.glslEdits(group, ({ name }, type) => `${name}: ${type}`, ', ');
			if (isMember && this.unit.text(group.end) === ';') edits.push(this.replace(this.at(group.end), ','));
			this.report('glsl-declaration', 'error', { end: declaration.nameIndex + 1, start: group.start }, `WGSL writes the name first: '${declaration.name}: ${this.wgslType(group, 0)}'.`, group.qualifiers.length ? [] : [this.fix(`Change to '${declaration.name}: ${this.wgslType(group, 0)}'`, ...edits)]);
		}

		for (const name of names) {
			if (this.covered.has(name.start) || this.unit.resolve(name)) continue;
			const call = this.calls.get(name);
			if (call ? this.checkGlslCall(call) : this.checkGlslVariable(name)) continue;
			const type = GLSL_TYPES[name.name];
			if (!type || name.templateArgs || name.name === 'bool') continue;
			const isConstructor = /^(?:vec[234]|mat[234]x[234])$/.test(name.name);
			if (isConstructor && call) continue;
			/** `mat3(1.0)` fills the diagonal in GLSL, WGSL matrices want every column. */
			const canFix = !(call && name.name.startsWith('mat') && call.args.length < 2);
			this.report('glsl-type', 'error', this.at(name.start), isConstructor ? `${name.name} needs the type of its values here, like ${type}.` : `WGSL calls this type ${type}.`, canFix ? [this.fix(`Change to '${type}'`, this.replace(this.at(name.start), type))] : []);
		}
	}

	private checkGlslVariable(name: NameExpr): boolean {
		const range = this.at(name.start);
		const input = SHADERTOY_INPUTS[name.name];
		if (input) {
			this.report('glsl-name', 'error', range, `Shayders calls this ${input}.`, [this.fix(`Change to '${input}'`, this.replace(range, input))]);
			return true;
		}
		if (!name.name.startsWith('gl_')) return false;
		const { fn } = name.scope;
		if (name.name === 'gl_FragCoord') {
			const isEntry = fn?.attributes.some((attribute) => attribute.name === 'fragment');
			const position = fn?.params.find((param) => param.attributes.some((attribute) => attribute.name === 'builtin' && this.unit.text(attribute.start + 3) === 'position'));
			const fixes: GlslFix[] = [];
			if (position) fixes.push(this.fix(`Change to '${position.name}'`, this.replace(range, position.name)));
			else if (isEntry) fixes.push(this.fix(`Add a 'pos' parameter`, this.insertAfter(fn!.nameIndex + 1, `@builtin(position) pos: vec4f${fn!.params.length ? ', ' : ''}`), this.replace(range, 'pos')));
			this.report('glsl-name', 'error', range, 'In WGSL the pixel position is a parameter of the @fragment function, @builtin(position) pos: vec4f. Its y starts at the top.', fixes);
		} else if (name.name === 'gl_FragColor' || name.name === 'gl_FragData') {
			const write = this.unit.syntax.statements.find((statement) => statement.kind === 'assign' && statement.left === name && statement.operator === '=');
			const isLast = write && fn?.returns && write.end === fn.body.close;
			this.report('glsl-name', 'error', range, 'WGSL has no output variable, the @fragment function returns the color.', isLast ? [this.fix(`Change to 'return'`, this.replace({ end: name.end + 1, start: name.start }, 'return'))] : []);
		} else this.report('glsl-name', 'error', range, `${name.name} doesn't exist in WGSL, built-in values are parameters marked @builtin.`);
		return true;
	}

	/** @returns true when the function is a GLSL one, reported here. */
	private checkGlslCall(call: CallExpr): boolean {
		const { args, callee } = call;
		const { name } = callee;
		const range = this.at(callee.start);
		const text = args.map((arg) => this.unit.slice(arg));
		const operand = (index: number) => (args[index].kind === 'binary' || args[index].kind === 'ternary' || args[index].kind === 'unary' ? `(${text[index]})` : text[index]);
		const rewrite = (message: string, replacement: string | null) => {
			this.report('glsl-function-name', 'error', range, message, replacement ? [this.fix(replacement.length <= 48 ? `Change to '${replacement}'` : 'Change to WGSL', this.replace(call, replacement))] : []);
			return true;
		};

		if (name === 'atan' && args.length === 2) {
			this.report('glsl-function-name', 'error', range, 'With two arguments WGSL calls it atan2(y, x).', [this.fix(`Change to 'atan2'`, this.replace(range, 'atan2'))]);
			return true;
		}
		if (BUILTIN_FUNCTIONS[name]) return false;
		const renamed = RENAMED_FUNCTIONS[name];
		if (renamed) {
			this.report('glsl-function-name', 'error', range, `WGSL calls it ${renamed}().`, [this.fix(`Change to '${renamed}'`, this.replace(range, renamed))]);
			return true;
		}
		const comparison = COMPARISON_FUNCTIONS[name];
		if (comparison) return rewrite(`WGSL uses the ${comparison} operator${comparison === '*' ? '' : ' on vectors too'}.`, args.length === 2 ? `(${operand(0)} ${comparison} ${operand(1)})` : null);
		if (name === 'not') return rewrite('WGSL uses the ! operator on vectors too.', args.length === 1 ? `!${operand(0)}` : null);
		if (name === 'mod') {
			const canRepeat = args.length === 2 && isSimple(args[1]);
			const replacement = canRepeat ? (literalValue(args[1]) === 1 ? `fract(${text[0]})` : this.inContext(call, `fract(${operand(0)} / ${text[1]}) * ${text[1]}`, BINARY_PRECEDENCE['*'])) : null;
			return rewrite('WGSL has no mod(). Its % keeps the sign of the first number, fract(x / y) * y gives the same result as mod(x, y).', replacement);
		}
		const sampling = TEXTURE_FUNCTIONS[name];
		if (sampling) {
			const [texture, ...rest] = text;
			const sampler = /^uBuffer[A-H]$/.test(texture ?? '') ? BUFFER_SAMPLER_NAME : /^uChannel[0-3]$/.test(texture ?? '') ? channelSamplerName(texture) : null;
			const { fn } = callee.scope;
			const isCompute = fn && this.unit.stages().get(fn)?.has('compute');
			const target = sampling === 'textureSample' && args.length === 3 ? 'textureSampleBias' : sampling === 'textureSample' && isCompute ? 'textureSampleLevel' : sampling;
			const extra = target === 'textureSampleLevel' && sampling === 'textureSample' ? ', 0' : '';
			return rewrite(`WGSL calls it ${target}() and also wants a sampler: ${target}(${texture ?? 't'}, ${sampler ?? 's'}, …).`, sampler && rest.length ? `${target}(${texture}, ${sampler}, ${rest.join(', ')}${extra})` : null);
		}
		return MISSING_FUNCTIONS[name] ? rewrite(MISSING_FUNCTIONS[name], null) : false;
	}

	private checkExtensions(): void {
		const units = [this.unit, ...this.unit.shared];
		const enabled = new Set(units.flatMap((unit) => unit.syntax.directives.filter(({ keyword }) => keyword === 'enable').flatMap(({ names }) => names.map((index) => unit.text(index)))));
		if (enabled.has('subgroup_size_control')) enabled.add('subgroups');
		for (const [extension, index] of usedExtensions(this.unit)) {
			if (enabled.has(extension)) continue;
			this.report('missing-enable', 'error', this.at(index), `'${this.unit.text(index)}' needs 'enable ${extension};' at the top of the shader.`, [this.fix(`Add 'enable ${extension};'`, { end: 0, start: 0, text: `enable ${extension};\n` })]);
		}
		const used = new Set(units.flatMap((unit) => [...usedExtensions(unit).keys()]));
		const known = new Set(['dual_source_blending', 'f16', 'subgroup_size_control', ...[...Object.values(BUILTIN_FUNCTIONS), ...Object.values(BUILTIN_VALUE_DOCS)].flatMap(({ enable }) => enable ?? [])]);
		for (const directive of this.unit.syntax.directives) {
			if (directive.keyword !== 'enable') continue;
			for (const index of directive.names) {
				const extension = this.unit.text(index);
				if (used.has(extension) || !known.has(extension)) continue;
				this.report('unused-enable', 'hint', directive.names.length === 1 ? directive : this.at(index), `Nothing in this shader uses '${extension}'.`, directive.names.length === 1 ? [this.fix(`Remove 'enable ${extension};'`, this.remove(directive))] : [], true);
			}
		}
	}

	/** Mistakes on the functions the GPU starts, and code their stage can't run. */
	private checkEntryPoints(): void {
		const stages = this.unit.stages();
		const entryStage = (fn: Declaration) => fn.attributes.find(({ name }) => name === 'compute' || name === 'fragment');
		const taken = new Set(this.unit.shared.flatMap(({ syntax }) => syntax.module.declarations.flatMap((fn) => (fn.kind === 'function' ? entryStage(fn)?.name ?? [] : []))));
		const isCommon = this.unit.shared.length > 1;
		for (const fn of stages.keys()) {
			const stage = entryStage(fn);
			if (!stage) continue;
			if (taken.has(stage.name) && !isCommon) this.report('entry-point', 'error', this.at(fn.nameIndex), `A buffer runs a single @${stage.name} function, this one is one too many.`);
			taken.add(stage.name);
			if (stage.name !== 'compute') continue;
			const size = fn.attributes.find(({ name }) => name === 'workgroup_size');
			if (!size) this.report('workgroup-size', 'error', stage, 'A @compute function needs the size of its blocks of pixels, @workgroup_size(8, 8) is a good start.', [this.fix('Add @workgroup_size(8, 8)', this.insertAfter(stage.end - 1, ' @workgroup_size(8, 8)'))]);
			else if (size.args.some((arg) => arg.kind !== 'literal')) this.report('workgroup-size', 'error', size, 'Shayders divides the canvas by the workgroup size, so it needs plain numbers like @workgroup_size(8, 8).');
		}

		for (const name of this.unit.syntax.names) {
			const isOutput = name.name === OUTPUT_NAME;
			if (!isOutput && !DERIVATIVE_RE.test(name.name)) continue;
			const { fn } = name.scope;
			const reached = fn && stages.get(fn);
			if (!reached || this.unit.resolve(name)) continue;
			if (isOutput) {
				if (reached.has('fragment')) this.report('compute-only', 'error', this.at(name.start), `Only @compute functions write to ${OUTPUT_NAME}, a @fragment function returns its color.`);
			} else if (reached.has('compute')) {
				const call = this.calls.get(name);
				const canFix = call?.args.length === 3 && this.unit.typeOf(call.args[0])?.name === 'texture_2d' && name.name === 'textureSample';
				this.report('fragment-only', 'error', this.at(name.start), name.name.startsWith('texture') ? `${name.name}() compares neighboring pixels to pick a mip level, which only works in @fragment functions. Use textureSampleLevel().` : `${name.name}() compares neighboring pixels, which only works in @fragment functions.`, canFix ? [this.fix('Change to textureSampleLevel() on level 0', this.replace(this.at(name.start), 'textureSampleLevel'), this.insertAfter(call.args[2].end - 1, ', 0'))] : []);
			}
		}
	}

	/** Uses the references don't list: code too broken to parse, and for module names the buffers sharing the scope. */
	private isUsedElsewhere({ name, scope }: Declaration): boolean {
		return this.unit.syntax.mentions.has(name) || (!scope.parent && this.sharedNames.has(name));
	}

	private checkReservedName(declaration: Declaration): void {
		const { kind, name, nameIndex } = declaration;
		if (!RESERVED_WORDS.has(name)) return;
		const range = this.at(nameIndex);
		/** A member is read as `value.name`, which is not a name in scope. */
		const isMember = kind === 'member';
		const uses = isMember
			? this.unit.syntax.members.filter((member) => fieldOf(this.unit, member)?.declaration === declaration).map(({ nameIndex }) => nameIndex)
			: this.unit.references(declaration).map(({ start }) => start);
		const canRename = !this.isUsedElsewhere(declaration) && !(isMember && this.unit.shared.some(({ syntax }) => syntax.members.some((member) => member.name === name)));
		const rename = () => this.fix(`Rename to '${name}_'`, ...[nameIndex, ...uses].map((index) => this.replace(this.at(index), `${name}_`)));
		this.report('reserved-word', 'error', range, `'${name}' is reserved by WGSL, pick another name.`, canRename ? [rename()] : []);
	}

	private checkDeclarations(): void {
		/** Variables a pointer is taken from, they can change through it. */
		const addressed = new Set<Declaration>();
		const visit = (expr: Expr): void => {
			if (expr.kind === 'unary' && expr.operator === '&') {
				const root = rootName(expr.operand);
				const found = root && this.unit.resolve(root);
				if (found) addressed.add(found.declaration);
			}
			for (const child of childrenOf(expr)) visit(child);
		};
		const { attributes, declarations, statements } = this.unit.syntax;
		for (const attribute of attributes) attribute.args.forEach(visit);
		for (const declaration of declarations) if ('init' in declaration && declaration.init) visit(declaration.init);
		for (const { args } of this.unit.syntax.calls) args.forEach(visit);
		for (const statement of statements) {
			if (statement.kind === 'assign') [statement.left, statement.right].forEach((side) => side && visit(side));
			else if (statement.kind === 'return' && statement.value) visit(statement.value);
		}

		for (const declaration of declarations) {
			const { name, nameIndex } = declaration;
			this.checkReservedName(declaration);
			if (declaration.kind === 'member') continue;
			const references = this.unit.references(declaration);
			if (declaration.kind === 'function' || declaration.kind === 'struct') {
				const isEntry = declaration.kind === 'function' && declaration.attributes.some((attribute) => /^(?:compute|fragment|vertex)$/.test(attribute.name));
				const isRead = references.some(({ start }) => start < declaration.start || start >= declaration.end);
				if (isEntry || isRead || name.startsWith('_') || (name === 'main' && declaration.kind === 'function') || this.isUsedElsewhere(declaration)) continue;
				const label = declaration.kind === 'function' ? 'Function' : 'Struct';
				this.report(`unused-${declaration.kind}`, declaration.kind === 'function' ? 'warning' : 'hint', this.at(nameIndex), `${label} '${name}' is never ${declaration.kind === 'function' ? 'called' : 'used'}.`, [this.fix(`Remove unused ${label.toLowerCase()} '${name}'`, this.remove(declaration))], true);
				continue;
			}
			this.checkVariable(declaration, references, addressed.has(declaration));
		}
	}

	private checkVariable(declaration: VariableDeclaration, references: readonly NameExpr[], isAddressed: boolean): void {
		const { glsl, init, kind, name, nameIndex, scope, space } = declaration;
		const range = this.at(nameIndex);
		const isLocal = scope.parent !== null;
		const type = this.unit.declarationType(declaration);
		const isPointer = type?.name === 'ptr';
		let keywordIndex = declaration.start;
		while (keywordIndex < nameIndex && this.unit.text(keywordIndex) !== kind) keywordIndex++;

		const writes = isPointer ? [] : references.filter(({ assigned }) => assigned);
		if (writes.length > 0 && kind !== 'var' && !glsl) {
			const fixes: GlslFix[] = [];
			if (kind === 'param' && scope.fn) {
				const copy = `${name}_`;
				const { body } = scope.fn;
				fixes.push(this.fix(`Copy '${name}' into a variable`, this.insertAfter(body.open, `\n${this.indentAt(body.open + 1) || '  '}var ${copy} = ${name};`), ...references.map((reference) => this.replace(this.at(reference.start), copy))));
			} else if (isLocal && (kind === 'let' || kind === 'const')) fixes.push(this.fix(`Change '${kind}' to 'var'`, this.replace(this.at(keywordIndex), 'var')));
			for (const write of writes) this.report('assign-constant', 'error', this.at(write.start), kind === 'param' ? `'${name}' is a parameter, WGSL can't change those.` : `'${name}' can't change, only 'var' variables can.`, fixes);
		}
		if (!isLocal && !glsl && kind === 'let') this.report('module-scope', 'error', this.at(keywordIndex), `'let' only works inside functions, use 'const' here.`, init && this.isConstant(init) ? [this.fix(`Change to 'const'`, this.replace(this.at(keywordIndex), 'const'))] : []);
		if (!isLocal && !glsl && kind === 'var' && !space && type && !/^(?:binding_array|sampler|texel_buffer|texture_)/.test(type.name)) {
			this.report('module-scope', 'error', this.at(keywordIndex), `A 'var' outside functions says where it lives, var<private> gives each pixel its own.`, [this.fix(`Change to 'var<private>'`, this.replace(this.at(keywordIndex), 'var<private>'))]);
		}
		if (name.startsWith('_') || this.isUsedElsewhere(declaration)) return;

		const label = DECLARATION_LABELS[kind];
		const isRead = references.length > writes.length;
		if (kind === 'param') {
			if (references.length === 0) this.report('unused-parameter', 'hint', range, `Parameter '${name}' is never used.`, [], true);
			return;
		}
		if (!isLocal) {
			if (references.length > 0) return;
			const isResource = declaration.attributes.length > 0;
			this.report('unused-variable', isResource || kind === 'alias' ? 'hint' : 'warning', range, `${label} '${name}' is never used.`, glsl ? [] : [this.fix(`Remove unused ${label.toLowerCase()} '${name}'`, this.remove(declaration))], true);
			return;
		}
		if (!isRead) {
			const statement = this.unit.syntax.statements.find((candidate) => candidate.kind === 'declaration' && candidate.declaration === declaration);
			const removals = writes.map((write) => this.removeWrite(write));
			const canRemove = !glsl && statement && !statement.inHeader && removals.every((edit): edit is GlslTextEdit => edit !== null);
			const fixes: GlslFix[] = [];
			if (canRemove && (!init || this.unit.isPure(init))) fixes.push(this.fix(writes.length ? `Remove '${name}' and its ${writes.length} assignment${writes.length > 1 ? 's' : ''}` : `Remove unused ${label.toLowerCase()} '${name}'`, this.remove(declaration), ...removals));
			else if (canRemove && init && !isAddressed && writes.length === 0) fixes.push(this.fix('Keep the call, drop its result', this.replace({ end: init.start, start: declaration.start }, '_ = ')));
			this.report(writes.length ? 'write-only-variable' : 'unused-variable', 'warning', range, writes.length ? `Variable '${name}' is assigned but its value is never read.` : `${label} '${name}' is never used.`, fixes, true);
			return;
		}
		/** Some compilers copy a `let` array on every dynamic index, a `var` one is read in place. */
		if (kind === 'var' && !glsl && init && writes.length === 0 && !isAddressed && !space && type?.name !== 'array') {
			this.report('prefer-let', 'hint', this.at(keywordIndex), `'${name}' never changes, 'let' says so.`, [this.fix(`Change to 'let'`, this.replace({ end: nameIndex, start: keywordIndex }, 'let'))]);
		}
	}

	/** Removes a write to a variable nobody reads, null when computing the value does something else. */
	private removeWrite(write: NameExpr): GlslTextEdit | null {
		const statement = this.unit.syntax.statements.find((candidate) => (candidate.kind === 'assign' && candidate.left && rootName(candidate.left) === write) || (candidate.kind === 'increment' && rootName(candidate.target) === write));
		if (!statement || statement.inHeader || (statement.kind === 'assign' && !(this.unit.isPure(statement.right) && this.unit.isPure(statement.left!)))) return null;
		return this.remove(statement);
	}

	private checkStatements(): void {
		for (const statement of this.unit.syntax.statements) {
			const removal = statement.inHeader ? [] : [{ edits: [this.remove(statement)], title: 'Remove statement' }];
			if (statement.kind === 'call') {
				const { call } = statement;
				const isGlsl = !this.unit.resolve(call.callee) && !BUILTIN_FUNCTIONS[call.callee.name] && !TYPE_DOCS[call.callee.name];
				if (!isGlsl && this.unit.isPure(call)) this.report('no-effect', 'warning', statement, 'Statement has no effect, its value is discarded.', removal, true);
			} else if (statement.kind === 'assign' && statement.left && statement.operator === '=' && this.unit.isPure(statement.left) && this.unit.shape(statement.left) === this.unit.shape(statement.right)) {
				this.report('no-effect', 'warning', statement, 'This assigns a value to itself.', removal, true);
			} else if (statement.kind === 'increment' && /^f(?:16|32)$/.test(this.unit.typeOf(statement.target)?.name ?? '')) {
				const text = `${this.unit.slice(statement.target)} ${statement.operator[0]}= 1`;
				const operands = statement.prefix ? { end: statement.target.end, start: statement.start } : { end: statement.target.end + 1, start: statement.start };
				this.report('glsl-increment', 'error', statement, `'${statement.operator}' only works on integers.`, [this.fix(`Change to '${text}'`, this.replace(operands, text))]);
			} else if (statement.kind === 'increment' && statement.prefix) {
				const target = this.unit.slice(statement.target);
				this.report('glsl-increment', 'error', statement, `WGSL only has the '${target}${statement.operator}' form.`, [this.fix(`Change to '${target}${statement.operator}'`, this.replace({ end: statement.target.end, start: statement.start }, `${target}${statement.operator}`))]);
			} else if (statement.kind === 'expression') {
				const { value } = statement;
				const fixes: GlslFix[] = [];
				if (value.kind === 'binary' && isSimple(value.left)) {
					if (value.operator === '==') fixes.push(this.fix(`Change '==' to '='`, this.replace(this.at(value.operatorIndex), '=')));
					else if (/^[-+*/]$/.test(value.operator) && value.left.kind !== 'literal') fixes.push(this.fix(`Change '${value.operator}' to '${value.operator}='`, this.replace(this.at(value.operatorIndex), `${value.operator}=`)));
				}
				if (value.kind !== 'ternary') this.report('no-effect', 'error', statement, 'A statement has to declare, assign or call something, this value is discarded.', [...fixes, ...removal], true);
			}
		}
	}

	private suggest(code: string, severity: GlslSeverity, range: Range, message: string, text: string, title = `Change to '${text}'`): void {
		this.report(code, severity, range, message, [this.fix(text.length <= 48 ? `Change to '${text}'` : title, this.replace(range, text))]);
	}

	/** Slower or longer ways to call a built-in function. */
	private checkCall(call: CallExpr): void {
		const { unit } = this;
		const { args, callee } = call;
		const { name } = callee;
		const text = args.map((arg) => unit.slice(arg));
		const same = (a: Expr, b: Expr) => unit.shape(a) === unit.shape(b) && unit.isPure(a);
		const nested = (index: number, inner: string) => {
			const arg = args[index];
			return arg?.kind === 'call' && arg.callee.name === inner && !unit.resolve(arg.callee) ? arg : null;
		};

		switch (name) {
			case 'pow': {
				if (args.length !== 2) return;
				const exponent = literalValue(args[1]);
				if (literalValue(args[0]) === 2 && exponent === null) this.suggest('pow-constant', 'info', call, 'pow(2, x) is exp2(x), a single hardware instruction.', `exp2(${text[1]})`, 'Change to exp2()');
				else if (exponent === 1) this.suggest('pow-constant', 'info', call, 'pow(x, 1) is just x.', isSimple(args[0]) ? text[0] : `(${text[0]})`, 'Replace with the base');
				else if ((exponent === 2 || exponent === 3) && isSimple(args[0]) && args[0].kind !== 'literal') {
					this.suggest('pow-constant', 'info', call, `pow(x, ${exponent}) is slower than multiplying and undefined for negative x.`, this.inContext(call, Array(exponent).fill(text[0]).join(' * '), BINARY_PRECEDENCE['*']), `Change to ${Array(exponent).fill('x').join(' * ')}`);
				} else if (exponent === 0.5) this.suggest('pow-constant', 'info', call, 'pow(x, 0.5) is sqrt(x).', `sqrt(${text[0]})`, 'Change to sqrt()');
				else if (exponent === -0.5) this.suggest('pow-constant', 'info', call, 'pow(x, -0.5) is inverseSqrt(x), a single hardware instruction.', `inverseSqrt(${text[0]})`, 'Change to inverseSqrt()');
				return;
			}
			case 'sqrt': {
				const dot = nested(0, 'dot');
				if (dot?.args.length === 2 && same(dot.args[0], dot.args[1])) this.suggest('length', 'info', call, 'sqrt(dot(v, v)) is length(v).', `length(${unit.slice(dot.args[0])})`, 'Change to length()');
				return;
			}
			case 'length': {
				const [arg] = args;
				if (arg?.kind !== 'binary' || arg.operator !== '-') return;
				const [left, right] = [unit.typeOf(arg.left), unit.typeOf(arg.right)];
				if (left && right && sameType(left, right)) this.suggest('distance', 'hint', call, 'length(a - b) is distance(a, b).', `distance(${unit.slice(arg.left)}, ${unit.slice(arg.right)})`, 'Change to distance()');
				return;
			}
			case 'min':
			case 'max': {
				const inner = name === 'min' ? 'max' : 'min';
				const position = args.length !== 2 ? -1 : nested(0, inner) ? 0 : nested(1, inner) ? 1 : -1;
				const innerCall = position < 0 ? null : nested(position, inner);
				if (innerCall?.args.length !== 2) return;
				const outer = args[1 - position];
				const [value, bound] = innerCall.args;
				/** With two literals the order of the bounds is known, otherwise clamp() could get them the wrong way around. */
				const [low, high] = name === 'min' ? [bound, outer] : [outer, bound];
				const [lowValue, highValue] = [literalValue(low), literalValue(high)];
				if (lowValue === null || highValue === null || lowValue > highValue) return;
				this.suggest('clamp', 'hint', call, `${name}(${inner}(x, a), b) is clamp(x, a, b).`, `clamp(${unit.slice(value)}, ${unit.slice(low)}, ${unit.slice(high)})`, 'Change to clamp()');
				return;
			}
			case 'clamp': {
				const value = args.length === 3 && unit.typeOf(args[0]);
				if (value && /^f(?:16|32)$/.test(scalarOf(value).name) && literalValue(args[1]) === 0 && literalValue(args[2]) === 1) this.suggest('saturate', 'hint', call, 'clamp(x, 0, 1) is saturate(x).', `saturate(${text[0]})`, 'Change to saturate()');
				return;
			}
		}

		if (IDEMPOTENT_FUNCTIONS.has(name) && args.length === 1 && nested(0, name)) {
			this.suggest('idempotent-call', 'hint', call, `${name}(${name}(x)) is ${name}(x).`, text[0], `Remove the outer ${name}()`);
			return;
		}
		this.checkConstructor(call, text);
	}

	private checkConstructor(call: CallExpr, text: string[]): void {
		const { unit } = this;
		const { args, callee } = call;
		const type = TYPE_DOCS[callee.name] ? unit.typeOf(call) : null;
		if (!type) return;
		const size = vectorSize(type);
		if (args.length === 1) {
			const value = unit.typeOf(args[0]);
			if ((size || isNumericScalar(type) || type.name === 'bool') && value && !isAbstract(value) && sameType(value, type) && (isSimple(args[0]) || args[0].kind === 'call')) {
				this.report('redundant-constructor', 'hint', this.at(callee.start), `'${text[0]}' is already a ${typeText(type)}, the constructor does nothing.`, [this.fix(`Replace with '${text[0]}'`, this.replace(call, text[0]))], true);
			}
			return;
		}
		if (!size || args.length !== size) return;
		if (isSimple(args[0]) && args.every((arg) => unit.shape(arg) === unit.shape(args[0]))) {
			this.suggest('splat-constructor', 'hint', call, 'A single argument fills every component.', `${unit.slice(callee)}(${text[0]})`);
			return;
		}
		/** `vec3f(v.x, v.y, v.z)` is `v.xyz`, `vec2f(p.y, p.x)` is `p.yx`. */
		const [first] = args;
		if (first.kind !== 'member' || !isSimple(first.object)) return;
		const base = first.object;
		if (!args.every((arg) => arg.kind === 'member' && arg.name.length === 1 && unit.shape(arg.object) === unit.shape(base))) return;
		const swizzle = args.map((arg) => (arg.kind === 'member' ? arg.name : '')).join('');
		const baseType = unit.pointedType(base);
		const set = SWIZZLE_SETS.find((candidate) => [...swizzle].every((component) => candidate.includes(component)));
		if (!set || !baseType || !vectorSize(baseType) || !sameType(scalarOf(baseType), scalarOf(type)) || unit.typeOf(base)?.name === 'ptr') return;
		const whole = vectorSize(baseType) === size && swizzle === set.slice(0, size);
		const replacement = whole ? unit.slice(base) : `${unit.slice(base)}.${swizzle}`;
		this.suggest('swizzle-constructor', 'hint', call, whole ? `This constructor rebuilds '${replacement}' unchanged.` : `This constructor only reorders components, the swizzle ${replacement} does it.`, replacement);
	}

	/** `x * 1.0`, `x + 0.0`, `x - floor(x)`, `log(x) / log(2)`. */
	private checkArithmetic(binary: BinaryExpr): void {
		const { unit } = this;
		const { left, operator, right } = binary;
		const isBuiltinCall = (expr: Expr, name: string): expr is CallExpr => expr.kind === 'call' && expr.callee.name === name && expr.args.length === 1 && !unit.resolve(expr.callee);
		if (operator === '-' && isBuiltinCall(right, 'floor') && isSimple(left) && unit.shape(left) === unit.shape(right.args[0])) {
			this.suggest('fract', 'hint', binary, 'x - floor(x) is fract(x).', `fract(${unit.slice(left)})`);
			return;
		}
		if (operator === '/' && isBuiltinCall(left, 'log') && isBuiltinCall(right, 'log') && literalValue(right.args[0]) === 2) {
			this.suggest('log2', 'info', binary, 'log(x) / log(2) is log2(x).', `log2(${unit.slice(left.args[0])})`, 'Change to log2()');
			return;
		}
		const neutral = operator === '*' || operator === '/' ? 1 : operator === '+' || operator === '-' ? 0 : null;
		if (neutral === null) return;
		const kept = literalValue(right) === neutral ? left : literalValue(left) === neutral && (operator === '*' || operator === '+') ? right : null;
		const keptType = kept && unit.typeOf(kept);
		const type = unit.typeOf(binary);
		/** `2 * 1.0` turns an integer into a float, that isn't nothing. */
		if (!kept || !keptType || !type || isAbstract(keptType) || !sameType(keptType, type)) return;
		const range = kept === left ? { end: binary.end, start: left.end } : { end: right.start, start: binary.start };
		const { tokens } = unit.syntax;
		const edit = kept === left ? { end: tokens[binary.end - 1].end, start: tokens[left.end - 1].end, text: '' } : { end: tokens[right.start].start, start: tokens[binary.start].start, text: '' };
		const verb = { '*': 'Multiplying by 1', '+': 'Adding 0', '-': 'Subtracting 0', '/': 'Dividing by 1' }[operator];
		this.report('redundant-arithmetic', 'hint', range, `${verb} has no effect.`, [this.fix('Remove the no-op operation', edit)], true);
	}
}

/**
 * Lints one buffer: GLSL written by habit, unused symbols, statements without effect, code the shader stage can't run and simplifications.
 * Every finding with one safe rewrite carries it.
 * @param shared Buffers compiled in the same scope: Common for a pass, every pass for Common.
 * @example lintWgsl('@fragment fn main() -> @location(0) vec4f { float x = 1.0; return vec4f(x); }') // Change to 'let x: f32'
 */
export function lintWgsl(source: string, shared: readonly string[] = []): GlslDiagnostic[] {
	return new WgslLinter(source, shared).run();
}

/** What a compiler message is about, in the wording of Chrome (Tint), Safari and Firefox (Naga). */
const UNRESOLVED_RE = /unresolved|undeclared|no definition in scope|unknown (?:type|function|identifier)|not found/i;

/**
 * Narrows a compile error on `line` (1-based) to the code it names, and suggests close names for an unknown one.
 * @example wgslCompilerDiagnostic(src, [], 4, "unresolved value 'uTiem'") // fix: Change to 'uTime'
 */
export function wgslCompilerDiagnostic(source: string, shared: readonly string[], line: number, message: string): GlslDiagnostic {
	const unit = new WgslUnit(source, shared.map((other) => new WgslUnit(other)));
	const { calls, module, tokens } = unit.syntax;
	let lineStart = 0;
	for (let current = 1; current < line; current++) lineStart = source.indexOf('\n', lineStart) + 1;
	const lineEnd = source.indexOf('\n', lineStart) < 0 ? source.length : source.indexOf('\n', lineStart);
	const indent = /^\s*/.exec(source.slice(lineStart, lineEnd))![0].length;
	const diagnostic: GlslDiagnostic = { code: 'compiler', end: lineEnd, fixes: [], message, severity: 'error', start: lineStart + (lineStart + indent < lineEnd ? indent : 0) };

	/** Errors of the pipeline come without a line, they are about the function the GPU starts. */
	if (/entry.?point|fragment (?:module|stage)|color target/i.test(message)) {
		const entry = module.declarations.find((declaration) => declaration.kind === 'function' && declaration.attributes.some(({ name }) => name === 'fragment' || name === 'compute'));
		const text = /color target has no/i.test(message) ? 'The @fragment function gives no color, its first line should end with -> @location(0) vec4f.' : message;
		if (entry) return { ...diagnostic, end: tokens[entry.nameIndex].end, message: text, start: tokens[entry.nameIndex].start };
	}

	const subject = /['`]([\p{L}_][\p{L}\p{N}_]*)/u.exec(message)?.[1];
	const index = subject ? tokens.findIndex(({ end, start, text }) => start >= lineStart && end <= lineEnd && text === subject) : -1;
	if (!subject || index < 0) return diagnostic;
	diagnostic.start = tokens[index].start;
	diagnostic.end = tokens[index].end;
	if (!UNRESOLVED_RE.test(message)) return diagnostic;

	const isCall = calls.some(({ callee }) => callee.start === index);
	const candidates = new Set([
		...unit.visibleAt(index).filter(({ declaration }) => !isCall || /^(?:alias|function|struct)$/.test(declaration.kind)).map(({ declaration }) => declaration.name),
		...(isCall ? Object.keys(BUILTIN_FUNCTIONS) : Object.keys(WGSL_INPUTS)),
		...Object.keys(TYPE_DOCS),
	]);
	const limit = subject.length <= 4 ? 1 : 2;
	diagnostic.fixes = [...candidates]
		.map((name) => ({ distance: name.toLowerCase() === subject.toLowerCase() ? 0 : editDistance(name, subject), name }))
		.filter(({ distance, name }) => name !== subject && distance <= limit)
		.sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name))
		.slice(0, 3)
		.map(({ name }, position) => ({ edits: [{ end: diagnostic.end, start: diagnostic.start, text: name }], preferred: position === 0, title: `Change to '${name}'` }));
	return diagnostic;
}
