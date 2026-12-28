import { GLSL_TYPES } from '#lib/wgsl/glsl-habits.js';
import { KEYWORD_DOCS } from '#lib/wgsl/vocabulary.js';

export interface Token {
	/** Source offsets, `end` exclusive. */
	end: number;
	kind: 'directive' | 'ident' | 'number' | 'punct';
	start: number;
	text: string;
}

/** Token indexes, `end` exclusive. */
export interface Range {
	end: number;
	start: number;
}

export interface NameExpr extends Range {
	/** The name is what a statement assigns: `x = 1;`, `x.y += 1;`, `x++;`. */
	assigned: boolean;
	kind: 'name';
	name: string;
	scope: Scope;
	templateArgs: Expr[] | null;
}

export interface CallExpr extends Range {
	args: Expr[];
	callee: NameExpr;
	/** Token of the `(`. */
	open: number;
	kind: 'call';
}

export interface MemberExpr extends Range {
	kind: 'member';
	/** Empty while it is being typed. */
	name: string;
	nameIndex: number;
	object: Expr;
}

export interface BinaryExpr extends Range {
	kind: 'binary';
	left: Expr;
	operator: string;
	operatorIndex: number;
	right: Expr;
}

/** `a ? b : c`, which WGSL doesn't have. */
export interface TernaryExpr extends Range {
	condition: Expr;
	kind: 'ternary';
	left: Expr;
	right: Expr;
}

export type Expr =
	| BinaryExpr
	| CallExpr
	| MemberExpr
	| NameExpr
	| TernaryExpr
	| (Range & { inner: Expr; kind: 'group' })
	| (Range & { index: Expr; kind: 'index'; object: Expr })
	| (Range & { kind: 'error' })
	| (Range & { kind: 'literal'; text: string })
	| (Range & { kind: 'unary'; operand: Expr; operator: string });

export interface Attribute extends Range {
	args: Expr[];
	name: string;
}

interface DeclarationBase extends Range {
	attributes: Attribute[];
	name: string;
	nameIndex: number;
	/** Where the name can be used from. */
	scope: Scope;
	/** First token that sees a local variable, `let x = x;` still reads the outer one. */
	visibleFrom: number;
}

/** Declaration written the GLSL way, `const float A = 1.0, B[2];`. */
export interface GlslGroup extends Range {
	arrays: (Range | null)[];
	declarations: VariableDeclaration[];
	qualifiers: string[];
	typeIndex: number;
}

export interface VariableDeclaration extends DeclarationBase {
	glsl: GlslGroup | null;
	init: Expr | null;
	kind: 'alias' | 'const' | 'let' | 'member' | 'override' | 'param' | 'var';
	/** Struct of a member. */
	owner: StructDeclaration | null;
	/** `storage` and `read_write` of `var<storage, read_write>`. */
	space: Expr[] | null;
	type: Expr | null;
}

export interface FunctionDeclaration extends DeclarationBase {
	/** Tokens of the braces, equal when the body is missing. */
	body: { close: number; open: number };
	/** Written the GLSL way, with the return type first. */
	glsl: boolean;
	kind: 'function';
	params: VariableDeclaration[];
	returnAttributes: Attribute[];
	returns: Expr | null;
}

export interface StructDeclaration extends DeclarationBase {
	kind: 'struct';
	members: VariableDeclaration[];
}

export type Declaration = FunctionDeclaration | StructDeclaration | VariableDeclaration;

/** Block of code with its own names, `end` exclusive. */
export interface Scope extends Range {
	declarations: Declaration[];
	fn: FunctionDeclaration | null;
	parent: Scope | null;
}

interface StatementBase extends Range {
	scope: Scope;
	/** Part of a `for` header, it can't be removed. */
	inHeader: boolean;
}

type StatementNode =
	| { kind: 'assign'; left: Expr | null; operator: string; operatorIndex: number; right: Expr }
	| { kind: 'call'; call: CallExpr }
	| { declaration: VariableDeclaration; kind: 'declaration' }
	| { kind: 'expression'; value: Expr }
	| { kind: 'increment'; operator: string; prefix: boolean; target: Expr }
	| { kind: 'return'; value: Expr | null };

export type Statement = StatementBase & StatementNode;

/** Code WGSL has no syntax for, understood anyway to keep analyzing what follows. */
export type Habit =
	| (Range & { kind: 'braceless' })
	| (Range & { kind: 'do' })
	| (Range & { fn: FunctionDeclaration; kind: 'function' })
	| (Range & { kind: 'precision' })
	| (Range & { group: GlslGroup; kind: 'variables' });

export interface Directive extends Range {
	keyword: string;
	/** Tokens of `f16` and `subgroups` in `enable f16, subgroups;`. */
	names: number[];
}

/** Every node of one buffer. */
export interface Syntax {
	calls: CallExpr[];
	comments: Range[];
	directives: Directive[];
	habits: Habit[];
	/** Index of the matching bracket, -1 for other tokens and unclosed ones. */
	match: Int32Array;
	members: MemberExpr[];
	/** Names inside code too broken to parse, they still count as used. */
	mentions: Set<string>;
	module: Scope;
	names: NameExpr[];
	scopes: Scope[];
	statements: Statement[];
	/** Index of the `<` of each `>` that closes a template list. */
	templates: Map<number, number>;
	ternaries: TernaryExpr[];
	tokens: Token[];
	attributes: Attribute[];
	declarations: Declaration[];
	binaries: BinaryExpr[];
}

const TOKEN_RE = new RegExp([
	String.raw`(?<space>\s+|\/\/[^\n]*)`,
	String.raw`(?<directive>(?<=^[ \t]*)#(?:\\\n|[^\n])*)`,
	String.raw`(?<number>0[xX](?:[\da-fA-F]+\.?[\da-fA-F]*|\.[\da-fA-F]+)(?:[pP][+-]?\d+[fh]?|[iu])?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[fhiu]?)`,
	String.raw`(?<ident>[\p{XID_Start}_]\p{XID_Continue}*)`,
	String.raw`(?<punct><<=|->|&&|\|\||==|!=|<=|<<|\+\+|--|[-+*/%&|^]=|\/\*|[^\s])`,
].join('|'), 'gmuy');

function tokenize(source: string): { comments: Range[]; tokens: Token[] } {
	const comments: Range[] = [];
	const tokens: Token[] = [];
	const scanner = new RegExp(TOKEN_RE);
	for (let match = scanner.exec(source); match; match = scanner.exec(source)) {
		const start = match.index;
		const text = match[0];
		if (text === '/*') {
			/** WGSL comments nest. */
			let depth = 1;
			let end = start + 2;
			for (; depth > 0 && end < source.length; end++) {
				if (source.startsWith('*/', end)) depth--;
				else if (source.startsWith('/*', end)) depth++;
				else continue;
				end++;
			}
			scanner.lastIndex = end;
			comments.push({ end, start });
			continue;
		}
		const { directive, ident, number, space } = match.groups!;
		if (space !== undefined) {
			if (text.startsWith('//')) comments.push({ end: start + text.length, start });
			continue;
		}
		tokens.push({ end: start + text.length, kind: directive !== undefined ? 'directive' : ident !== undefined ? 'ident' : number !== undefined ? 'number' : 'punct', start, text });
	}
	return { comments, tokens };
}

/** Pairs brackets, a `}` also closes the `(` and `[` left open inside it. */
function matchBrackets(tokens: Token[]): Int32Array {
	const match = new Int32Array(tokens.length).fill(-1);
	const stack: number[] = [];
	const pairs: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };
	for (const [index, { kind, text }] of tokens.entries()) {
		if (kind !== 'punct') continue;
		if (text === '(' || text === '[' || text === '{') stack.push(index);
		else if (pairs[text]) {
			const position = stack.findLastIndex((open) => tokens[open].text === pairs[text]);
			if (position < 0 || (text !== '}' && stack.slice(position).some((open) => tokens[open].text === '{'))) continue;
			match[stack[position]] = index;
			match[index] = stack[position];
			stack.length = position;
		}
	}
	return match;
}

/** Tells the `<` of `vec2<f32>` from a comparison, with the template list discovery of the WGSL spec. Maps the name's token to its `>`. */
function findTemplates(tokens: Token[]): Map<number, number> {
	const templates = new Map<number, number>();
	let pending: { depth: number; name: number }[] = [];
	let depth = 0;
	for (let i = 0; i < tokens.length; i++) {
		const { kind, text } = tokens[i];
		if (kind === 'ident') {
			if (tokens[i + 1]?.text === '<') pending.push({ depth, name: i++ });
		} else if (text === '>') {
			const last = pending.at(-1);
			if (last?.depth !== depth) continue;
			templates.set(last.name, i);
			pending.pop();
		} else if (text === '(' || text === '[') depth++;
		else if (text === ')' || text === ']') {
			pending = pending.filter((candidate) => candidate.depth < depth);
			depth = Math.max(0, depth - 1);
		} else if (text === '&&' || text === '||') pending = pending.filter((candidate) => candidate.depth < depth);
		else if (text === ';' || text === '{' || text === ':' || text === '=') {
			depth = 0;
			pending = [];
		}
	}
	return templates;
}

export const BINARY_PRECEDENCE: Readonly<Record<string, number>> = {
	'||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10,
};
/** Looked up with words of the shader: without a prototype, `toString` is not an operator. */
Object.setPrototypeOf(BINARY_PRECEDENCE, null);
const ASSIGN_RE = /^(?:[-+*/%&|^]|<<|>>)?=$/;
const GLSL_QUALIFIERS = new Set(['attribute', 'centroid', 'const', 'flat', 'highp', 'in', 'inout', 'lowp', 'mediump', 'out', 'smooth', 'uniform', 'varying']);
const KEYWORDS = new Set(Object.keys(KEYWORD_DOCS));
const RECOVERY_KEYWORDS = new Set(['break', 'const', 'continue', 'fn', 'for', 'if', 'let', 'loop', 'return', 'struct', 'switch', 'var', 'while']);

class Parser {
	readonly syntax: Syntax;
	private index = 0;
	/** Nothing is read past the end of the brackets being parsed, so a mistake inside them stays there. */
	private limit: number;
	private scope: Scope;
	private readonly templates: Map<number, number>;

	constructor(private readonly source: string) {
		const { comments, tokens } = tokenize(source);
		this.limit = tokens.length;
		this.templates = findTemplates(tokens);
		this.scope = { declarations: [], end: tokens.length, fn: null, parent: null, start: 0 };
		this.syntax = {
			attributes: [], binaries: [], calls: [], comments, declarations: [], directives: [], habits: [], match: matchBrackets(tokens), members: [], mentions: new Set(),
			module: this.scope, names: [], scopes: [this.scope], statements: [], templates: new Map(Array.from(this.templates, ([name, close]) => [close, name + 1])), ternaries: [], tokens,
		};
	}

	parse(): Syntax {
		while (this.index < this.limit) {
			const before = this.index;
			this.moduleItem();
			if (this.index === before) this.index++;
		}
		return this.syntax;
	}

	private text(index = this.index): string {
		return index < this.limit ? this.syntax.tokens[index].text : '';
	}

	/** An identifier that isn't a keyword. */
	private isName(index = this.index): boolean {
		return index < this.limit && this.syntax.tokens[index].kind === 'ident' && !KEYWORDS.has(this.syntax.tokens[index].text);
	}

	private accept(text: string): boolean {
		if (this.text() !== text) return false;
		this.index++;
		return true;
	}

	private startsLine(index: number): boolean {
		return index === 0 || this.source.slice(this.syntax.tokens[index - 1].end, this.syntax.tokens[index].start).includes('\n');
	}

	/** Parses the inside of the bracket at `open` and leaves the cursor after the closing one. */
	private inside(open: number, parse: () => void): number {
		const { limit } = this;
		const close = this.syntax.match[open] < 0 ? limit : Math.min(this.syntax.match[open], limit);
		this.index = open + 1;
		this.limit = close;
		parse();
		this.mention(this.index, close);
		this.limit = limit;
		this.index = Math.min(close + 1, limit);
		return close;
	}

	private withScope(end: number, parse: () => void): Scope {
		const parent = this.scope;
		const scope: Scope = { declarations: [], end, fn: parent.fn, parent, start: this.index };
		this.syntax.scopes.push(scope);
		this.scope = scope;
		parse();
		this.scope = parent;
		return scope;
	}

	private declare(declaration: Declaration): void {
		this.syntax.declarations.push(declaration);
		if (declaration.kind !== 'member') declaration.scope.declarations.push(declaration);
	}

	private mention(start: number, end: number): void {
		for (const { kind, text } of this.syntax.tokens.slice(start, end)) if (kind === 'ident') this.syntax.mentions.add(text);
	}

	/** Moves after the `;`. When something else is there, skips to the next place a statement can start. */
	private endStatement(): void {
		if (this.accept(';') || this.index >= this.limit || (this.index > 0 && this.startsLine(this.index))) return;
		const start = this.index;
		while (this.index < this.limit) {
			const text = this.text();
			if (this.index > start && this.startsLine(this.index) && (RECOVERY_KEYWORDS.has(text) || text === '@')) break;
			if (text === '{' && this.syntax.match[this.index] >= 0) this.index = this.syntax.match[this.index];
			this.index++;
			if (text === ';' || text === '{') break;
		}
		this.mention(start, this.index);
	}

	private attributes(): Attribute[] {
		const attributes: Attribute[] = [];
		while (this.text() === '@') {
			const start = this.index++;
			const name = this.syntax.tokens[this.index]?.kind === 'ident' && this.index < this.limit ? this.syntax.tokens[this.index++].text : '';
			const args: Expr[] = [];
			if (this.text() === '(' && name) {
				/** `position` in `@builtin(position)` is no variable. */
				if (/^(?:builtin|diagnostic|interpolate)$/.test(name)) this.index = this.syntax.match[this.index] < 0 ? this.limit : this.syntax.match[this.index] + 1;
				else this.inside(this.index, () => args.push(...this.list()));
			}
			attributes.push({ args, end: this.index, name, start });
		}
		this.syntax.attributes.push(...attributes);
		return attributes;
	}

	/** Expressions between commas, up to the end of the current brackets. */
	private list(): Expr[] {
		const items: Expr[] = [];
		while (this.index < this.limit) {
			const item = this.expression();
			items.push(item);
			if (this.text() !== ',' && this.index < this.limit) {
				const start = this.index;
				while (this.index < this.limit && this.text() !== ',') this.index = Math.max(this.syntax.match[this.index], this.index) + 1;
				this.mention(start, this.index);
			}
			this.index++;
		}
		this.index = Math.min(this.index, this.limit);
		return items;
	}

	private moduleItem(): void {
		if (this.accept(';')) return;
		const start = this.index;
		const { kind, text } = this.syntax.tokens[start];
		if (kind === 'directive') {
			this.index++;
			return;
		}
		if (text === 'enable' || text === 'requires' || text === 'diagnostic') {
			const names: number[] = [];
			while (this.index < this.limit && this.text() !== ';' && !(this.index > start && RECOVERY_KEYWORDS.has(this.text()))) {
				if (this.isName()) names.push(this.index);
				this.index++;
			}
			this.accept(';');
			this.syntax.directives.push({ end: this.index, keyword: text, names, start });
			return;
		}
		const attributes = this.attributes();
		if (this.text() === 'precision') {
			while (this.index < this.limit && !this.accept(';')) this.index++;
			this.syntax.habits.push({ end: this.index, kind: 'precision', start });
		} else if (this.isGlslDeclaration()) this.glslDeclaration(start, attributes);
		else if (this.accept('fn')) this.functionDeclaration(start, attributes);
		else if (this.accept('struct')) this.structDeclaration(start, attributes);
		else if (this.accept('const_assert')) {
			this.expression();
			this.endStatement();
		} else if (/^(?:alias|const|let|override|var)$/.test(this.text())) this.variableDeclaration(start, attributes);
		else if (!this.isModuleItemStart()) this.endStatement();
	}

	private isModuleItemStart(): boolean {
		return /^(?:@|;|alias|const|const_assert|diagnostic|enable|fn|let|override|requires|struct|var)$/.test(this.text());
	}

	private variableDeclaration(start: number, attributes: Attribute[]): VariableDeclaration {
		const kind = this.syntax.tokens[this.index].text as 'alias' | 'const' | 'let' | 'override' | 'var';
		let space: Expr[] | null = null;
		const template = this.templates.get(this.index++);
		if (template !== undefined) space = this.templateArgs(template);
		const { scope } = this;
		const nameIndex = this.index;
		const name = this.isName() ? this.syntax.tokens[this.index++].text : '';
		let type: Expr | null = null;
		let init: Expr | null = null;
		if (kind !== 'alias' && this.accept(':')) type = this.typeExpression();
		if (this.accept('=')) {
			if (kind === 'alias') type = this.typeExpression();
			else init = this.expression();
		}
		const declaration: VariableDeclaration = { attributes, end: this.index, glsl: null, init, kind, name, nameIndex, owner: null, scope, space, start, type, visibleFrom: scope.parent ? this.index : 0 };
		this.endStatement();
		declaration.end = this.index;
		if (name) this.declare(declaration);
		return declaration;
	}

	/** Reads `<…>`, the cursor is on the `<`. */
	private templateArgs(close: number): Expr[] {
		const { limit } = this;
		this.index++;
		this.limit = close;
		const args = this.list();
		this.limit = limit;
		this.index = close + 1;
		return args;
	}

	private functionDeclaration(start: number, attributes: Attribute[]): void {
		const nameIndex = this.index;
		const name = this.isName() ? this.syntax.tokens[this.index++].text : '';
		this.finishFunction({ attributes, body: { close: start, open: start }, end: start, glsl: false, kind: 'function', name, nameIndex, params: [], returnAttributes: [], returns: null, scope: this.scope, start, visibleFrom: 0 });
	}

	/** From the parameters to the closing brace. */
	private finishFunction(fn: FunctionDeclaration): void {
		if (fn.name) this.declare(fn);
		const parent = this.scope;
		const scope: Scope = { declarations: [], end: this.limit, fn, parent, start: this.index };
		this.syntax.scopes.push(scope);
		this.scope = scope;
		if (this.text() === '(') {
			this.inside(this.index, () => {
				while (this.index < this.limit) {
					const before = this.index;
					const param = this.parameter();
					if (param) fn.params.push(param);
					while (this.index < this.limit && !this.accept(',')) this.index++;
					if (this.index === before) this.index++;
				}
			});
			/** In `fn f(a: a)` the type is the outer `a`. */
			for (const param of fn.params) param.visibleFrom = this.index;
		}
		if (this.accept('->')) {
			fn.returnAttributes = this.attributes();
			fn.returns = this.typeExpression();
		}
		this.attributes();
		if (this.text() === '{') {
			const open = this.index;
			fn.body = { close: this.inside(open, () => this.statements()), open };
			scope.end = this.index;
		} else {
			scope.end = this.index;
			this.accept(';');
		}
		fn.end = this.index;
		this.scope = parent;
	}

	private parameter(): VariableDeclaration | null {
		const start = this.index;
		const attributes = this.attributes();
		if (!this.isName(this.index + 1) && this.text(this.index + 1) !== '[' && this.isName()) {
			const nameIndex = this.index++;
			const type = this.accept(':') ? this.typeExpression() : null;
			const declaration: VariableDeclaration = { attributes, end: this.index, glsl: null, init: null, kind: 'param', name: this.syntax.tokens[nameIndex].text, nameIndex, owner: null, scope: this.scope, space: null, start, type, visibleFrom: 0 };
			this.declare(declaration);
			return declaration;
		}
		const qualifiers = this.qualifiers();
		return this.isName() ? this.glslVariables(start, qualifiers, 'param', attributes).declarations[0] ?? null : null;
	}

	private structDeclaration(start: number, attributes: Attribute[]): void {
		const nameIndex = this.index;
		const name = this.isName() ? this.syntax.tokens[this.index++].text : '';
		const struct: StructDeclaration = { attributes, end: start, kind: 'struct', members: [], name, nameIndex, scope: this.scope, start, visibleFrom: 0 };
		if (name) this.declare(struct);
		if (this.text() === '{') {
			this.inside(this.index, () => {
				while (this.index < this.limit) {
					const memberStart = this.index;
					const memberAttributes = this.attributes();
					if (this.isName() && this.text(this.index + 1) !== ':' && (this.isName(this.index + 1) || this.text(this.index + 1) === '[')) {
						struct.members.push(...this.glslVariables(memberStart, this.qualifiers(), 'member', memberAttributes, struct).declarations);
					} else if (this.isName()) {
						const memberName = this.index++;
						const type = this.accept(':') ? this.typeExpression() : null;
						const member: VariableDeclaration = { attributes: memberAttributes, end: this.index, glsl: null, init: null, kind: 'member', name: this.syntax.tokens[memberName].text, nameIndex: memberName, owner: struct, scope: this.scope, space: null, start: memberStart, type, visibleFrom: 0 };
						struct.members.push(member);
						this.declare(member);
					}
					const rest = this.index;
					while (this.index < this.limit && !/^[,;]$/.test(this.text()) && !(this.index > rest && this.startsLine(this.index))) this.index++;
					this.mention(rest, this.index);
					if (!this.accept(',')) this.accept(';');
					if (this.index === memberStart) this.index++;
				}
			});
		}
		this.accept(';');
		struct.end = this.index;
	}

	private qualifiers(): string[] {
		const qualifiers: string[] = [];
		while (GLSL_QUALIFIERS.has(this.text()) || (this.text() === 'layout' && this.text(this.index + 1) === '(')) {
			qualifiers.push(this.text());
			this.index++;
			if (qualifiers.at(-1) === 'layout') this.index = Math.max(this.syntax.match[this.index], this.index) + 1;
		}
		return qualifiers;
	}

	/** `vec3 color`, `const float PI`: two names in a row are never valid WGSL. On two lines it is more likely a name being typed. */
	private isGlslDeclaration(): boolean {
		const start = this.index;
		this.qualifiers();
		const type = this.index;
		let name = type + 1;
		if (this.text(name) === '[' && this.syntax.match[name] > 0) name = this.syntax.match[name] + 1;
		this.index = start;
		return this.isName(type) && this.isName(name) && (GLSL_TYPES[this.text(type)] !== undefined || !this.startsLine(name));
	}

	private glslDeclaration(start: number, attributes: Attribute[]): GlslGroup | null {
		const qualifiers = this.qualifiers();
		if (!this.scope.parent && this.text(this.index + 2) === '(') {
			const returns = this.text() === 'void' ? null : this.typeExpression();
			if (!returns) this.index++;
			const nameIndex = this.index++;
			const fn: FunctionDeclaration = { attributes, body: { close: start, open: start }, end: start, glsl: true, kind: 'function', name: this.syntax.tokens[nameIndex].text, nameIndex, params: [], returnAttributes: [], returns, scope: this.scope, start, visibleFrom: 0 };
			this.syntax.habits.push({ end: nameIndex + 1, fn, kind: 'function', start });
			this.finishFunction(fn);
			return null;
		}
		const group = this.glslVariables(start, qualifiers, qualifiers.includes('const') ? 'const' : 'var', attributes);
		this.endStatement();
		group.end = this.index;
		for (const declaration of group.declarations) declaration.end = this.index;
		this.syntax.habits.push({ end: group.end, group, kind: 'variables', start });
		return group;
	}

	/** Type and names, the cursor is after the qualifiers. A parameter stops at its `,`. */
	private glslVariables(start: number, qualifiers: string[], kind: VariableDeclaration['kind'], attributes: Attribute[], owner: StructDeclaration | null = null): GlslGroup {
		const group: GlslGroup = { arrays: [], declarations: [], end: start, qualifiers, start, typeIndex: this.index };
		const { scope } = this;
		/** Not always a name: the qualifiers can be all there is, like the `in out` of a struct being typed. */
		const name = this.typeExpression();
		const typeArray = this.text() === '[' ? this.bracketRange() : null;
		do {
			if (!this.isName()) break;
			const nameIndex = this.index++;
			const array = this.text() === '[' ? this.bracketRange() : typeArray;
			const init = this.accept('=') ? this.expression() : null;
			const declaration: VariableDeclaration = { attributes, end: this.index, glsl: group, init, kind, name: this.syntax.tokens[nameIndex].text, nameIndex, owner, scope, space: null, start, type: array ? null : name, visibleFrom: scope.parent && kind !== 'param' ? this.index : 0 };
			group.arrays.push(array);
			group.declarations.push(declaration);
			this.declare(declaration);
		} while (kind !== 'param' && this.accept(','));
		group.end = this.index;
		return group;
	}

	/** Reads what is between square brackets, for the names in it. */
	private bracketRange(): Range {
		const open = this.index;
		const close = this.inside(open, () => void this.expression());
		/** Without its `]` the brackets run to the end of the block, which is no array length. */
		return { end: this.syntax.match[open] < 0 ? open + 1 : close, start: open + 1 };
	}

	private statements(): void {
		while (this.index < this.limit) {
			const before = this.index;
			this.statement();
			if (this.index === before) this.index++;
		}
	}

	private block(): void {
		this.attributes();
		if (this.text() !== '{') return;
		const close = this.syntax.match[this.index] < 0 ? this.limit : this.syntax.match[this.index];
		this.withScope(close + 1, () => this.inside(this.index, () => this.statements()));
	}

	/** Body of `if`, `else`, `for` and `while`, GLSL lets a single statement go without braces. */
	private body(): void {
		if (this.text() === '{' || this.text() === '@' || this.index >= this.limit) {
			this.block();
			return;
		}
		const start = this.index;
		if (this.text() === ';') return;
		this.withScope(this.limit, () => this.statement());
		this.syntax.scopes.at(-1)!.end = this.index;
		this.syntax.habits.push({ end: this.index, kind: 'braceless', start });
	}

	private statement(): void {
		const start = this.index;
		if (this.syntax.tokens[start].kind === 'directive') {
			this.index++;
			return;
		}
		if (this.text() === '@') this.attributes();
		const text = this.text();
		switch (text) {
			case ';':
				this.index++;
				return;
			case '{':
				this.block();
				return;
			case 'if':
				this.index++;
				this.expression();
				this.body();
				if (!this.accept('else')) return;
				if (this.text() === 'if') this.statement();
				else this.body();
				return;
			case 'while':
				this.index++;
				this.expression();
				this.body();
				return;
			case 'loop':
			case 'continuing':
				this.index++;
				this.block();
				return;
			case 'for':
				this.index++;
				this.forLoop();
				return;
			case 'switch':
				this.index++;
				this.expression();
				this.attributes();
				if (this.text() === '{') this.inside(this.index, () => this.cases());
				return;
			case 'do':
				this.index++;
				if (this.text() !== '{') break;
				this.block();
				if (this.accept('while')) this.expression();
				this.endStatement();
				this.syntax.habits.push({ end: this.index, kind: 'do', start });
				return;
			case 'return': {
				this.index++;
				const value = this.text() === ';' || this.index >= this.limit || RECOVERY_KEYWORDS.has(this.text()) ? null : this.expression();
				this.endStatement();
				this.push({ kind: 'return', value }, start);
				return;
			}
			case 'break':
				this.index++;
				if (this.accept('if')) this.expression();
				this.endStatement();
				return;
			case 'const_assert':
				this.index++;
				this.expression();
				this.endStatement();
				return;
			case 'continue':
			case 'discard':
				this.index++;
				this.endStatement();
				return;
		}
		this.simpleStatement(false);
	}

	private push(node: StatementNode, start: number, inHeader = false): void {
		this.syntax.statements.push({ ...node, end: this.index, inHeader, scope: this.scope, start });
	}

	/** Declaration, assignment or call, what a `for` header takes too. */
	private simpleStatement(inHeader: boolean): void {
		const start = this.index;
		if (this.isGlslDeclaration()) {
			const group = this.glslDeclaration(start, []);
			for (const declaration of group?.declarations ?? []) this.push({ declaration, kind: 'declaration' }, start, inHeader);
			return;
		}
		if (/^(?:const|let|override|var)$/.test(this.text())) {
			const declaration = this.variableDeclaration(start, []);
			this.push({ declaration, kind: 'declaration' }, start, inHeader);
			return;
		}
		const isStart = this.isName() || /^(?:[(*&]|\+\+|--)$/.test(this.text()) || this.syntax.tokens[start]?.kind === 'number' || /^(?:true|false|[-!~])$/.test(this.text());
		if (!isStart) {
			this.endStatement();
			return;
		}
		const prefix = /^(?:\+\+|--)$/.test(this.text()) ? this.syntax.tokens[this.index++].text : null;
		const isDiscard = this.text() === '_' && this.text(this.index + 1) === '=';
		if (isDiscard) this.index++;
		const target = isDiscard ? null : this.expression();
		const { length, text } = this.operator();
		const finish = () => (inHeader && this.index >= this.limit ? undefined : this.endStatement());
		if (target && (prefix || text === '++' || text === '--')) {
			if (!prefix) this.index++;
			this.assign(target);
			finish();
			this.push({ kind: 'increment', operator: prefix ?? text, prefix: prefix !== null, target }, start, inHeader);
		} else if (ASSIGN_RE.test(text)) {
			const operatorIndex = this.index;
			this.index += length;
			if (target) this.assign(target);
			const right = this.expression();
			finish();
			this.push({ kind: 'assign', left: target, operator: text, operatorIndex, right }, start, inHeader);
		} else if (target) {
			const closed = this.text() === ';' || this.index >= this.limit;
			finish();
			if (target.kind === 'call') this.push({ call: target, kind: 'call' }, start, inHeader);
			else if (closed && target.kind !== 'error') this.push({ kind: 'expression', value: target }, start, inHeader);
		}
	}

	private assign(target: Expr): void {
		let root = target;
		while (root.kind === 'member' || root.kind === 'index' || root.kind === 'group') root = root.kind === 'group' ? root.inner : root.object;
		if (root.kind === 'name') root.assigned = true;
	}

	private forLoop(): void {
		if (this.text() !== '(') return;
		this.withScope(this.limit, () => {
			this.inside(this.index, () => {
				if (!this.accept(';')) this.simpleStatement(true);
				if (this.text() !== ';' && this.index < this.limit) this.expression();
				this.accept(';');
				if (this.index < this.limit) this.simpleStatement(true);
			});
			this.body();
			this.scope.end = this.index;
		});
	}

	private cases(): void {
		while (this.index < this.limit) {
			const start = this.index;
			if (this.accept('case')) {
				do {
					if (/^(?::|\{)$/.test(this.text())) break;
					if (!this.accept('default')) this.expression();
				} while (this.accept(','));
			} else if (!this.accept('default')) {
				/** Statements right after `case 1:`, WGSL wants them in braces. */
				this.statement();
				if (this.index === start) this.index++;
				continue;
			}
			this.accept(':');
			this.block();
		}
	}

	private typeExpression(): Expr {
		return this.isName() ? this.name() : { end: this.index, kind: 'error', start: this.index };
	}

	private name(): NameExpr {
		const start = this.index++;
		const node: NameExpr = { assigned: false, end: this.index, kind: 'name', name: this.syntax.tokens[start].text, scope: this.scope, start, templateArgs: null };
		this.syntax.names.push(node);
		const close = this.templates.get(start);
		if (close !== undefined && close < this.limit) {
			node.templateArgs = this.templateArgs(close);
			node.end = this.index;
		}
		return node;
	}

	/** Operator at the cursor, `>>` and `>=` are separate tokens because `>` can also close a template. */
	private operator(): { length: number; text: string } {
		let text = this.text();
		let length = 1;
		while (text.startsWith('>') && length < 3 && /^[>=]$/.test(this.text(this.index + length)) && !text.endsWith('=') && this.syntax.tokens[this.index + length].start === this.syntax.tokens[this.index + length - 1].end) {
			text += this.text(this.index + length);
			length++;
		}
		return { length, text };
	}

	private expression(minimum = 0): Expr {
		let left = this.unary();
		for (;;) {
			const { length, text } = this.operator();
			const precedence = BINARY_PRECEDENCE[text];
			if (precedence === undefined || precedence <= minimum) break;
			const operatorIndex = this.index;
			this.index += length;
			const right = this.expression(precedence);
			left = { end: this.index, kind: 'binary', left, operator: text, operatorIndex, right, start: left.start };
			this.syntax.binaries.push(left);
		}
		if (minimum > 0 || this.text() !== '?') return left;
		this.index++;
		const whenTrue = this.expression();
		if (!this.accept(':')) return left;
		const whenFalse = this.expression();
		const ternary: TernaryExpr = { condition: left, end: this.index, kind: 'ternary', left: whenTrue, right: whenFalse, start: left.start };
		this.syntax.ternaries.push(ternary);
		return ternary;
	}

	private unary(): Expr {
		const start = this.index;
		const operator = this.text();
		if (/^[-!~*&+]$/.test(operator)) {
			this.index++;
			const operand = this.unary();
			return { end: this.index, kind: 'unary', operand, operator, start };
		}
		return this.postfix();
	}

	private postfix(): Expr {
		const start = this.index;
		let node = this.primary();
		while (this.index < this.limit) {
			const text = this.text();
			if (text === '.') {
				const nameIndex = this.index + 1;
				const named = nameIndex < this.limit && this.syntax.tokens[nameIndex].kind === 'ident' && !(this.startsLine(nameIndex) && KEYWORDS.has(this.text(nameIndex)));
				this.index = named ? nameIndex + 1 : nameIndex;
				node = { end: this.index, kind: 'member', name: named ? this.syntax.tokens[nameIndex].text : '', nameIndex, object: node, start };
				this.syntax.members.push(node);
			} else if (text === '[') {
				let index: Expr = { end: this.index, kind: 'error', start: this.index };
				this.inside(this.index, () => (index = this.expression()));
				node = { end: this.index, index, kind: 'index', object: node, start };
			} else if (text === '(') {
				const open = this.index;
				let args: Expr[] = [];
				this.inside(open, () => (args = this.list()));
				if (node.kind !== 'name') node = { end: this.index, kind: 'error', start };
				else {
					node = { args, callee: node, end: this.index, kind: 'call', open, start };
					this.syntax.calls.push(node);
				}
			} else break;
		}
		return node;
	}

	private primary(): Expr {
		const start = this.index;
		const token = this.syntax.tokens[start];
		if (start >= this.limit) return { end: start, kind: 'error', start };
		if (token.kind === 'number' || token.text === 'true' || token.text === 'false') {
			this.index++;
			return { end: this.index, kind: 'literal', start, text: token.text };
		}
		if (token.text === '(') {
			let inner: Expr = { end: start, kind: 'error', start };
			this.inside(start, () => (inner = this.expression()));
			return { end: this.index, inner, kind: 'group', start };
		}
		return this.isName() ? this.name() : { end: start, kind: 'error', start };
	}
}

/** Reads a buffer without ever failing: code that isn't WGSL is skipped, or understood as the GLSL it looks like. */
export function parse(source: string): Syntax {
	return new Parser(source).parse();
}
