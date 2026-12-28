import type * as Monaco from 'monaco-editor/editor';
import { GlslUnit, type Range, STATEMENT_KEYWORDS } from '#lib/glsl/unit.js';
import { declaresEs3, ES3_VERSION } from '#lib/glsl/version.js';

type Model = Monaco.editor.ITextModel;

const units = new WeakMap<Model, { shared: GlslUnit | undefined; unit: GlslUnit; version: number }>();
/** Common reads no symbol of the passes, only their `#version 300 es`, which switches it too. This unit carries just that. */
const ES3_PASS = new GlslUnit(ES3_VERSION);

function isCommon(model: Model): boolean {
	return model.uri.path === '/common';
}

/** GLSL buffers of the same shader, the model itself included. */
function workspaceModels(monaco: typeof Monaco, model: Model): Model[] {
	return monaco.editor.getModels().filter((other) => other.getLanguageId() === 'glsl' && other.uri.scheme === model.uri.scheme && other.uri.authority === model.uri.authority);
}

/** A buffer with what it can use: its own code, and Common's. Parsed again when either one changes. */
export function modelUnit(monaco: typeof Monaco, model: Model): GlslUnit {
	const models = workspaceModels(monaco, model);
	const common = isCommon(model) ? undefined : models.find(isCommon);
	const shared = common ? modelUnit(monaco, common) : isCommon(model) && models.some((pass) => declaresEs3(pass.getValue())) ? ES3_PASS : undefined;
	const version = model.getVersionId();
	const known = units.get(model);
	if (known?.version === version && known.shared === shared) return known.unit;
	const unit = new GlslUnit(model.getValue(), shared ? [shared] : []);
	units.set(model, { shared, unit, version });
	return unit;
}

/** Model holding `source`, the unit of `model` or one it shares, which is Common's. */
export function modelOf(monaco: typeof Monaco, model: Model, source: GlslUnit): Model {
	return source === modelUnit(monaco, model) ? model : workspaceModels(monaco, model).find(isCommon)!;
}

/** Call still open at `offset`, looking no further than the statement, with its arguments up to the one being written. */
export function enclosingCall(unit: GlslUnit, offset: number): { args: Range[]; name: string; open: number } | null {
	const end = unit.tokens.findLastIndex((token) => token.start < offset) + 1;
	let commas: number[] = [];
	for (let index = end - 1; index >= 0; index--) {
		const text = unit.text(index);
		if (text === ',') commas.unshift(index);
		else if (text === ')' || text === ']') index = unit.match[index] >= 0 ? unit.match[index] : index;
		else if (text === ';' || text === '{' || text === '}' || text === '[') return null;
		else if (text === '(') {
			const callee = unit.tokens[index - 1];
			if (callee?.kind === 'ident') {
				if (STATEMENT_KEYWORDS.has(callee.text) || unit.text(index - 2) === '.') return null;
				return { args: [index, ...commas].map((before, position) => ({ end: commas[position] ?? end, start: before + 1 })), name: callee.text, open: index };
			}
			/** A grouping parenthesis, its commas are not the call's. */
			commas = [];
		}
	}
	return null;
}
