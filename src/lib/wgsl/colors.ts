import type * as Monaco from 'monaco-editor/editor';
import type { ColorPreviewListener } from '#lib/glsl/color-provider.js';
import { WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import type { CallExpr, Declaration } from '#lib/wgsl/syntax.js';
import type { WgslUnit } from '#lib/wgsl/unit.js';
import { modelUnit, tokenRange, WGSL_LANGUAGE_ID } from '#lib/wgsl/workspace.js';

/** Same legend as GLSL, Monaco's theme rules are written for it. */
const TOKEN_TYPES = ['type', 'function', 'parameter', 'variable'];
const TOKEN_MODIFIERS = ['uniform', 'readonly'];
const UNIFORM_MODIFIER = 1;
const READONLY_MODIFIER = 2;

/** Token type and modifiers, null for names the grammar already colors well. */
function classify({ kind }: Declaration): [number, number] | null {
	switch (kind) {
		case 'alias':
		case 'struct': return [0, 0];
		case 'function': return [1, 0];
		case 'param': return [2, 0];
		case 'const':
		case 'override': return [3, READONLY_MODIFIER];
		case 'let':
		case 'var': return [3, 0];
		default: return null;
	}
}

/** Colors names by what they refer to: structs, functions, parameters, constants and inputs, Common's included. */
export function registerSemanticTokens(monaco: typeof Monaco): Monaco.IDisposable {
	const changed = new monaco.Emitter<void>();
	let lastSignature: string | null = null;

	/** Range provider because `register.all` only ships the viewport semantic tokens feature. */
	const provider = monaco.languages.registerDocumentRangeSemanticTokensProvider(WGSL_LANGUAGE_ID, {
		getLegend: () => ({ tokenModifiers: TOKEN_MODIFIERS, tokenTypes: TOKEN_TYPES }),
		onDidChange: changed.event,
		provideDocumentRangeSemanticTokens(model, range) {
			const unit = modelUnit(monaco, model);
			/** Common gaining or losing a name recolors the pass that uses it. */
			const signature = unit.shared.flatMap(({ syntax }) => syntax.module.declarations.map(({ kind, name }) => `${kind} ${name}`)).join();
			if (lastSignature !== null && signature !== lastSignature) queueMicrotask(() => changed.fire());
			lastSignature = signature;

			const { declarations, names, tokens } = unit.syntax;
			const colored = [
				...declarations.map((declaration) => ({ color: classify(declaration), index: declaration.nameIndex })),
				...names.map((name) => {
					const found = unit.resolve(name);
					return { color: found ? classify(found.declaration) : WGSL_INPUTS[name.name] ? [3, UNIFORM_MODIFIER] as [number, number] : null, index: name.start };
				}),
			].sort((a, b) => a.index - b.index);

			const data: number[] = [];
			let previousColumn = 1;
			let previousLine = 1;
			for (const { color, index } of colored) {
				if (!color) continue;
				const { column, line } = unit.position(tokens[index].start);
				if (line < range.startLineNumber || line > range.endLineNumber) continue;
				data.push(line - previousLine, line === previousLine ? column - previousColumn : column - 1, tokens[index].text.length, ...color);
				previousColumn = column;
				previousLine = line;
			}
			return { data: Uint32Array.from(data) };
		},
	});

	return {
		dispose() {
			provider.dispose();
			changed.dispose();
		},
	};
}

const COLOR_CALLEE_RE = /^vec([34])(?:f|h|<(?:f32|f16)>)?$/;

/** Components of a fully literal color with every one in [0, 1], `vec3f(uv, 1)` is not a color. */
function colorOf(unit: WgslUnit, { args, callee }: CallExpr): number[] | null {
	const size = Number(COLOR_CALLEE_RE.exec(unit.shape(callee).replaceAll(' ', ''))?.[1]);
	if (args.length !== size || unit.resolve(callee)) return null;
	const components = args.map((arg) => (arg.kind === 'literal' && !/^0x/i.test(arg.text) ? Number.parseFloat(arg.text) : Number.NaN));
	return components.every((component) => component >= 0 && component <= 1) ? components : null;
}

function formatFloat(value: number): string {
	const text = String(Math.round(value * 1000) / 1000);
	return text.includes('.') ? text : `${text}.0`;
}

/** Color picker next to `vec3f(r, g, b)` and `vec4f(r, g, b, a)`. `onPreview` gets the code with the dragged color, Monaco only writes it on mouse up. */
export function registerColors(monaco: typeof Monaco, onPreview?: ColorPreviewListener): Monaco.IDisposable {
	return monaco.languages.registerColorProvider(WGSL_LANGUAGE_ID, {
		provideColorPresentations(model, { color, range }) {
			const [callee] = model.getValueInRange(range).split('(');
			const parts = [color.red, color.green, color.blue, ...(callee.startsWith('vec4') ? [color.alpha] : [])].map(formatFloat);
			const label = `${callee}(${parts.join(', ')})`;
			if (onPreview) {
				const code = model.getValue();
				const start = model.getOffsetAt({ column: range.startColumn, lineNumber: range.startLineNumber });
				const end = model.getOffsetAt({ column: range.endColumn, lineNumber: range.endLineNumber });
				onPreview(model, code.slice(0, start) + label + code.slice(end));
			}
			return [{ label }];
		},
		provideDocumentColors(model) {
			const unit = modelUnit(monaco, model);
			return unit.syntax.calls.flatMap((call) => {
				const components = colorOf(unit, call);
				if (!components) return [];
				const [red, green, blue, alpha = 1] = components;
				return [{ color: { alpha, blue, green, red }, range: tokenRange(monaco, unit, call) }];
			});
		},
	});
}
