import { BUILTIN_FUNCTIONS } from '#lib/wgsl/builtins.js';
import { GLSL_TYPES, SHADERTOY_INPUTS, TEXTURE_FUNCTIONS } from '#lib/wgsl/glsl-habits.js';
import { WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import { type CallExpr, type Declaration, type Expr, type FunctionDeclaration, type NameExpr, parse, type Range, type Scope, type Syntax } from '#lib/wgsl/syntax.js';
import {
	ABSTRACT_FLOAT, ABSTRACT_INT, binaryType, BOOL, commonType, concrete, expandAlias, F16, F32, I32, matrixSize, type Overload, parseOverload, parseType,
	type ResolvedCall, resolveOverload, resultMembers, scalarOf, swizzleType, type, U32, vectorSize, type WgslType,
} from '#lib/wgsl/types.js';

export type Stage = 'compute' | 'fragment' | 'vertex';

export interface Found<D extends Declaration = Declaration> {
	declaration: D;
	unit: WgslUnit;
}

const overloadCache = new Map<string, Overload[]>();

/** Overloads of a built-in function, the 2D textures first because Shayders has no other. */
export function builtinOverloads(name: string): Overload[] {
	const cached = overloadCache.get(name);
	if (cached) return cached;
	const is2D = ({ label }: Overload) => Number(/\btexture_(?:storage_)?2d</.test(label));
	const overloads = BUILTIN_FUNCTIONS[name].signature.split('\n').map(parseOverload).sort((a, b) => is2D(b) - is2D(a));
	overloadCache.set(name, overloads);
	return overloads;
}

/** Built-in functions whose call does something besides giving a value. */
const EFFECT_RE = /^(?:atomic|quad|subgroup|textureStore$|workgroupUniformLoad$)|Barrier$/;

function literalType(text: string): WgslType {
	if (text === 'true' || text === 'false') return BOOL;
	const isHex = /^0x/i.test(text);
	if (text.endsWith('u')) return U32;
	if (text.endsWith('i')) return I32;
	if (isHex ? /p.*f$/i.test(text) : text.endsWith('f')) return F32;
	if (isHex ? /p.*h$/i.test(text) : text.endsWith('h')) return F16;
	return (isHex ? /[.p]/i : /[.e]/i).test(text) ? ABSTRACT_FLOAT : ABSTRACT_INT;
}

export function childrenOf(expr: Expr): Expr[] {
	switch (expr.kind) {
		case 'binary': return [expr.left, expr.right];
		case 'call': return [expr.callee, ...expr.args];
		case 'group': return [expr.inner];
		case 'index': return [expr.object, expr.index];
		case 'member': return [expr.object];
		case 'name': return expr.templateArgs ?? [];
		case 'ternary': return [expr.condition, expr.left, expr.right];
		case 'unary': return [expr.operand];
		default: return [];
	}
}

/** Variable at the start of `a.b[c].d`, null for anything else. */
export function rootName(expr: Expr): NameExpr | null {
	if (expr.kind === 'name') return expr;
	if (expr.kind === 'member' || expr.kind === 'index') return rootName(expr.object);
	return expr.kind === 'group' ? rootName(expr.inner) : null;
}

/** Comment markers removed, lines joined with a markdown line break. */
function commentText(comments: string[]): string | null {
	const lines = comments
		.flatMap((comment) => comment.replace(/^\/\*\*?|\*\/$/g, '').replace(/^\/\/\/?/, '').split('\n'))
		.map((line) => line.replace(/^\s*\*?\s?/, '').trimEnd());
	const text = lines.join('\n').trim();
	return text ? text.replace(/\n/g, '  \n') : null;
}

/** Meaning of one WGSL buffer: what its names refer to, and the type of its expressions. */
export class WgslUnit {
	readonly syntax: Syntax;
	private readonly lineStarts: number[] = [0];
	/** Declarations of each scope and calls of each function, looked up once per name: scanning them each time is too slow while typing. */
	private readonly callsByFunction: ReadonlyMap<FunctionDeclaration | null, CallExpr[]>;
	private readonly namesByScope: ReadonlyMap<Scope, ReadonlyMap<string, Declaration[]>>;
	private readonly expressionTypes = new Map<Expr, WgslType | null>();
	/** Aliases `namedType` is in the middle of expanding. */
	private readonly expanding = new Set<Declaration>();
	private readonly purity = new Map<FunctionDeclaration, boolean>();
	private readonly resolved = new Map<NameExpr, Found | null>();
	private readonly uses = new Map<Declaration, NameExpr[]>();
	private stageMap: ReadonlyMap<FunctionDeclaration, ReadonlySet<Stage>> | null = null;
	private sharedUnits: readonly WgslUnit[];

	/** @param shared Buffers compiled in the same scope: Common for a pass, every pass for Common. */
	constructor(readonly source: string, shared: readonly WgslUnit[] = []) {
		this.syntax = parse(source);
		this.sharedUnits = shared;
		this.callsByFunction = Map.groupBy(this.syntax.calls, ({ callee }) => callee.scope.fn);
		this.namesByScope = new Map(this.syntax.scopes.map((scope) => [scope, Map.groupBy(scope.declarations, ({ name }) => name)]));
		for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) this.lineStarts.push(i + 1);
	}

	get shared(): readonly WgslUnit[] {
		return this.sharedUnits;
	}

	/** Changes the buffers sharing the scope, the parsed code is kept. */
	link(shared: readonly WgslUnit[]): this {
		if (shared.length !== this.sharedUnits.length || shared.some((unit, index) => unit !== this.sharedUnits[index])) {
			this.sharedUnits = shared;
			this.expressionTypes.clear();
			this.purity.clear();
			this.resolved.clear();
			this.uses.clear();
			this.stageMap = null;
		}
		return this;
	}

	text(index: number): string {
		return this.syntax.tokens[index]?.text ?? '';
	}

	/** Source of a token range, comments and spacing kept. */
	slice({ end, start }: Range): string {
		return end > start ? this.source.slice(this.syntax.tokens[start].start, this.syntax.tokens[end - 1].end) : '';
	}

	/** Whitespace-insensitive source of a token range, to compare expressions. */
	shape({ end, start }: Range): string {
		return this.syntax.tokens.slice(start, end).map((token) => token.text).join(' ');
	}

	/** 1-based line and column of a source offset. */
	position(offset: number): { column: number; line: number } {
		let low = 0;
		let high = this.lineStarts.length - 1;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (this.lineStarts[middle] <= offset) low = middle;
			else high = middle - 1;
		}
		return { column: offset - this.lineStarts[low] + 1, line: low + 1 };
	}

	/** Index of the first token ending at or after `offset`, the one under the cursor when it touches it. */
	tokenFrom(offset: number): number {
		let low = 0;
		let high = this.syntax.tokens.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (this.syntax.tokens[middle].end < offset) low = middle + 1;
			else high = middle;
		}
		return low;
	}

	isInComment(offset: number): boolean {
		return this.syntax.comments.some(({ end, start }) => offset > start && (offset < end || (offset === end && this.source.startsWith('//', start))));
	}

	/** Comment right above a declaration without a blank line in between, else the one ending its line. */
	comment(declaration: Declaration): string | null {
		const { comments, tokens } = this.syntax;
		const gapStart = tokens[declaration.start - 1]?.end ?? 0;
		let cursor = tokens[declaration.start].start;
		const leading: string[] = [];
		for (const { end, start } of comments.filter((comment) => comment.start >= gapStart && comment.end <= cursor).reverse()) {
			if (/\n[ \t]*\n/.test(this.source.slice(end, cursor)) || (gapStart > 0 && !this.source.slice(gapStart, start).includes('\n'))) break;
			leading.unshift(this.source.slice(start, end));
			cursor = start;
		}
		if (leading.length > 0) return commentText(leading);
		const last = tokens[declaration.kind === 'function' ? declaration.body.open : declaration.kind === 'struct' ? declaration.nameIndex : declaration.end - 1];
		const trailing = comments.find(({ start }) => start >= last.end && /^[ \t;,{]*$/.test(this.source.slice(last.end, start)));
		return trailing ? commentText([this.source.slice(trailing.start, trailing.end)]) : null;
	}

	/** Innermost block holding a token. One that is still open runs to the end of the code, where the cursor can be. */
	scopeAt(index: number): Scope {
		const { module, scopes, tokens } = this.syntax;
		return scopes.reduce((inner, scope) => (scope.start <= index && (index < scope.end || scope.end === tokens.length) && scope.end - scope.start <= inner.end - inner.start ? scope : inner), module);
	}

	/** Every declaration a token can use, closest first. The ones of the shared buffers come last. */
	visibleAt(index: number): Found[] {
		const found: Found[] = [];
		for (let scope: Scope | null = this.scopeAt(index); scope; scope = scope.parent) {
			/** Strictly before: in `let x = |;` the cursor takes the place of the `;` that makes `x` visible. */
			found.push(...scope.declarations.filter(({ visibleFrom }) => !scope!.parent || visibleFrom < index).reverse().map((declaration) => ({ declaration, unit: this })));
		}
		for (const unit of this.sharedUnits) found.push(...unit.syntax.module.declarations.map((declaration) => ({ declaration, unit })));
		return found;
	}

	/** Declaration a name refers to, null for built-in ones. */
	resolve(name: NameExpr): Found | null {
		const known = this.resolved.get(name);
		if (known !== undefined) return known;
		const found = this.findDeclaration(name);
		this.resolved.set(name, found);
		return found;
	}

	private findDeclaration({ name, scope, start }: NameExpr): Found | null {
		for (let current: Scope | null = scope; current; current = current.parent) {
			const declaration = this.namesByScope.get(current)!.get(name)?.findLast(({ visibleFrom }) => visibleFrom <= start);
			if (declaration) return { declaration, unit: this };
		}
		for (const unit of this.sharedUnits) {
			const declaration = unit.namesByScope.get(unit.syntax.module)!.get(name)?.[0];
			if (declaration) return { declaration, unit };
		}
		return null;
	}

	findStruct(name: string): Found | null {
		for (const unit of [this, ...this.sharedUnits]) {
			const declaration = unit.namesByScope.get(unit.syntax.module)!.get(name)?.find(({ kind }) => kind === 'struct');
			if (declaration) return { declaration, unit };
		}
		return null;
	}

	/** Type an expression names, `array<Ray, 4>` or the `Color` of `alias Color = vec4f;`. */
	namedType(expr: Expr): WgslType {
		if (expr.kind === 'literal') return type(expr.text.replace(/[iu]$/, ''));
		if (expr.kind !== 'name') return type(this.slice(expr));
		const found = this.resolve(expr);
		/** `alias A = A;`, or two aliases naming each other, stop at the name instead of looping forever. */
		if (found?.declaration.kind === 'alias' && found.declaration.type && !this.expanding.has(found.declaration)) {
			this.expanding.add(found.declaration);
			const aliased = found.unit.namedType(found.declaration.type);
			this.expanding.delete(found.declaration);
			return aliased;
		}
		if (found) return type(expr.name);
		if (expr.templateArgs) return type(expr.name, ...expr.templateArgs.map((arg) => this.namedType(arg)));
		const glsl = GLSL_TYPES[expr.name];
		return expandAlias(expr.name) ?? (glsl ? parseType(glsl) : type(expr.name));
	}

	declarationType(declaration: Declaration): WgslType | null {
		if (declaration.kind === 'function') return null;
		if (declaration.kind === 'struct') return type(declaration.name);
		const { glsl, init, kind } = declaration;
		if (glsl) {
			const array = glsl.arrays[glsl.declarations.indexOf(declaration)];
			const element = GLSL_TYPES[this.text(glsl.typeIndex)];
			const base = element ? parseType(element) : type(this.text(glsl.typeIndex));
			return array ? type('array', base, ...(array.end > array.start ? [type(this.slice(array))] : [])) : base;
		}
		if (declaration.type) return this.namedType(declaration.type);
		const value = init && this.typeOf(init);
		return value && kind !== 'const' ? concrete(value) : value;
	}

	/** Type of a value, null when it can't be told. */
	typeOf(expr: Expr): WgslType | null {
		const known = this.expressionTypes.get(expr);
		if (known !== undefined) return known;
		/** A constant that depends on itself has no type. */
		this.expressionTypes.set(expr, null);
		const value = this.computeType(expr);
		this.expressionTypes.set(expr, value);
		return value;
	}

	private computeType(expr: Expr): WgslType | null {
		switch (expr.kind) {
			case 'binary': return binaryType(expr.operator, this.typeOf(expr.left), this.typeOf(expr.right));
			case 'call': return this.callType(expr);
			case 'error': return null;
			case 'group': return this.typeOf(expr.inner);
			case 'index': {
				const object = this.pointedType(expr.object);
				if (!object) return null;
				const matrix = matrixSize(object);
				if (matrix) return type(`vec${matrix.rows}`, scalarOf(object));
				return object.name === 'array' || vectorSize(object) ? object.args[0] ?? null : null;
			}
			case 'literal': return literalType(expr.text);
			case 'member': return this.memberType(this.pointedType(expr.object), expr.name);
			case 'name': {
				const found = this.resolve(expr);
				if (found) return /^(?:alias|function|struct)$/.test(found.declaration.kind) ? null : found.unit.declarationType(found.declaration);
				const input = WGSL_INPUTS[expr.name] ?? WGSL_INPUTS[SHADERTOY_INPUTS[expr.name] ?? ''];
				return input ? parseType(input.type) : null;
			}
			case 'ternary': {
				const [left, right] = [this.typeOf(expr.left), this.typeOf(expr.right)];
				return left && right ? commonType(left, right) : left ?? right;
			}
			case 'unary': {
				const operand = this.typeOf(expr.operand);
				if (!operand) return null;
				if (expr.operator === '*') return operand.name === 'ptr' ? operand.args[1] : null;
				return expr.operator === '&' ? this.pointerTo(expr.operand, operand) : operand;
			}
		}
	}

	private pointerTo(target: Expr, pointee: WgslType): WgslType | null {
		const root = rootName(target);
		/** `&(*p).x` stays in the memory `p` points to. */
		if (!root) {
			let inner = target;
			while (inner.kind === 'member' || inner.kind === 'index' || inner.kind === 'group') inner = inner.kind === 'group' ? inner.inner : inner.object;
			const source = inner.kind === 'unary' ? this.typeOf(inner.operand) : null;
			return source?.name === 'ptr' ? type('ptr', source.args[0], pointee, ...source.args.slice(2)) : null;
		}
		const found = this.resolve(root);
		if (!found || found.declaration.kind === 'function' || found.declaration.kind === 'struct') return null;
		const base = this.typeOf(root);
		if (base?.name === 'ptr') return type('ptr', base.args[0], pointee, ...base.args.slice(2));
		const { declaration, unit } = found;
		return declaration.space?.length ? type('ptr', ...[declaration.space[0]].map((arg) => unit.namedType(arg)), pointee, ...declaration.space.slice(1).map((arg) => unit.namedType(arg)))
			: declaration.scope.parent ? type('ptr', type('function'), pointee) : null;
	}

	/** Type of a value read through a pointer or not, `p.x` works on both. */
	pointedType(expr: Expr): WgslType | null {
		const value = this.typeOf(expr);
		return value?.name === 'ptr' ? value.args[1] : value;
	}

	memberType(owner: WgslType | null, name: string): WgslType | null {
		if (!owner) return null;
		const struct = this.findStruct(owner.name);
		if (struct?.declaration.kind === 'struct') {
			const member = struct.declaration.members.find((candidate) => candidate.name === name);
			return member ? struct.unit.declarationType(member) : null;
		}
		const members = resultMembers(owner);
		return members && Object.hasOwn(members, name) ? members[name] : swizzleType(owner, name);
	}

	private callType(call: CallExpr): WgslType | null {
		const { args, callee } = call;
		const found = this.resolve(callee);
		if (found) {
			const { declaration, unit } = found;
			if (declaration.kind === 'function') return declaration.returns ? unit.namedType(declaration.returns) : null;
			return declaration.kind === 'struct' || declaration.kind === 'alias' ? this.namedType(callee) : null;
		}
		if (BUILTIN_FUNCTIONS[callee.name]) return this.resolveBuiltin(call)?.result ?? null;
		if (callee.templateArgs || expandAlias(callee.name)) return this.namedType(callee);
		const types = args.map((arg) => this.typeOf(arg));
		const scalars = types.map((value) => value && scalarOf(value));
		const common = (values: (WgslType | null)[]) => values.reduce((a, b) => a && b && commonType(a, b), values[0] ?? null);
		if (/^vec[234]$/.test(callee.name)) {
			const scalar = args.length ? common(scalars) : ABSTRACT_INT;
			return scalar && type(callee.name, scalar);
		}
		if (/^mat[234]x[234]$/.test(callee.name)) {
			const scalar = common(scalars);
			return scalar && type(callee.name, scalar.name === 'AbstractInt' ? ABSTRACT_FLOAT : scalar);
		}
		if (callee.name === 'array') {
			const element = common(types);
			return element && type('array', element, type(String(args.length)));
		}
		if (/^(?:bool|f16|f32|i32|u32)$/.test(callee.name)) return type(callee.name);
		if (GLSL_TYPES[callee.name]) return this.namedType(callee);
		if (TEXTURE_FUNCTIONS[callee.name]) return parseType('vec4f');
		return callee.name === 'mod' ? types[0] : null;
	}

	/** Overload of a built-in function that fits the arguments of a call. */
	resolveBuiltin({ args, callee }: CallExpr): ResolvedCall | null {
		const template = callee.templateArgs?.[0];
		return resolveOverload(builtinOverloads(callee.name), args.map((arg) => this.typeOf(arg)), BUILTIN_FUNCTIONS[callee.name].type, template && this.namedType(template));
	}

	/** Whether computing the expression changes nothing, so it can be removed or repeated. */
	isPure(expr: Expr): boolean {
		return expr.kind !== 'error' && (expr.kind !== 'call' || this.isPureCall(expr)) && childrenOf(expr).every((child) => this.isPure(child));
	}

	private isPureCall({ callee }: CallExpr): boolean {
		const found = this.resolve(callee);
		if (found) return found.declaration.kind !== 'function' || found.unit.isPureFunction(found.declaration);
		if (BUILTIN_FUNCTIONS[callee.name]) return !EFFECT_RE.test(callee.name);
		return callee.templateArgs !== null || expandAlias(callee.name) !== null || /^(?:vec[234]|mat[234]x[234]|array|bool|f16|f32|i32|u32)$/.test(callee.name);
	}

	private isPureFunction(fn: FunctionDeclaration): boolean {
		const known = this.purity.get(fn);
		if (known !== undefined) return known;
		this.purity.set(fn, true);
		const { statements, tokens } = this.syntax;
		const isLocal = (target: Expr | null) => {
			if (!target) return true;
			const root = rootName(target);
			const declaration = root && this.resolve(root)?.declaration;
			return Boolean(declaration?.scope.parent) && this.typeOf(root!)?.name !== 'ptr';
		};
		const pure = !tokens.slice(fn.body.open, fn.body.close).some(({ text }) => text === 'discard')
			&& statements.every((statement) => statement.scope.fn !== fn || (statement.kind === 'assign' ? isLocal(statement.left) : statement.kind !== 'increment' || isLocal(statement.target)))
			&& (this.callsByFunction.get(fn) ?? []).every((call) => this.isPureCall(call));
		this.purity.set(fn, pure);
		return pure;
	}

	/** Every use of a declaration, in this buffer only. */
	references(target: Declaration): readonly NameExpr[] {
		if (this.uses.size === 0) {
			for (const name of this.syntax.names) {
				const declaration = this.resolve(name)?.declaration;
				if (!declaration) continue;
				const uses = this.uses.get(declaration);
				if (uses) uses.push(name);
				else this.uses.set(declaration, [name]);
			}
		}
		return this.uses.get(target) ?? [];
	}

	/** Shader stages that run each function of this buffer, directly or through other functions. */
	stages(): ReadonlyMap<FunctionDeclaration, ReadonlySet<Stage>> {
		return (this.stageMap ??= this.findStages());
	}

	private findStages(): ReadonlyMap<FunctionDeclaration, ReadonlySet<Stage>> {
		const functions = this.syntax.module.declarations.filter((declaration) => declaration.kind === 'function');
		const stages = new Map(functions.map((fn) => [fn, new Set<Stage>()]));
		const visit = (fn: FunctionDeclaration, stage: Stage): void => {
			const known = stages.get(fn);
			if (!known || known.has(stage)) return;
			known.add(stage);
			for (const { callee } of this.callsByFunction.get(fn) ?? []) {
				const called = this.resolve(callee)?.declaration;
				if (called?.kind === 'function') visit(called, stage);
			}
		};
		for (const fn of functions) for (const { name } of fn.attributes) if (name === 'compute' || name === 'fragment' || name === 'vertex') visit(fn, name);
		return stages;
	}
}
