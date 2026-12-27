import type * as Monaco from 'monaco-editor/editor';
import { BUILTIN_FUNCTIONS } from '#lib/wgsl/builtins.js';
import { WGSL_INPUTS } from '#lib/wgsl/inputs.js';
import { conf, language } from '#lib/wgsl/language.js';
import { scanSymbols, type WgslSymbol } from '#lib/wgsl/symbols.js';
import { ATTRIBUTE_DOCS, BUILTIN_VALUE_DOCS, KEYWORD_DOCS, TYPE_DOCS } from '#lib/wgsl/vocabulary.js';

export const WGSL_LANGUAGE_ID = 'wgsl';

const COMPONENTS = ['x', 'y', 'z', 'w', 'xy', 'xyz', 'r', 'g', 'b', 'a', 'rgb', 'rgba'];

type Suggestion = Omit<Monaco.languages.CompletionItem, 'range'>;

/** Buffers share Common's declarations, so symbols come from every open WGSL model, the current one first. */
function workspaceSymbols(monaco: typeof Monaco, current: Monaco.editor.ITextModel): WgslSymbol[] {
	const models = monaco.editor.getModels().filter((model) => model !== current && model.getLanguageId() === WGSL_LANGUAGE_ID);
	return [current, ...models].flatMap((model) => scanSymbols(model.getValue()));
}

function codeBlock(code: string): string {
	return `\`\`\`${WGSL_LANGUAGE_ID}\n${code}\n\`\`\``;
}

function builtinFunctionDoc(name: string): string {
	const { description, needs } = BUILTIN_FUNCTIONS[name];
	return needs ? `${description}\n\nNeeds \`${needs}\` at the top of the shader.` : description;
}

function registerCompletion(monaco: typeof Monaco): Monaco.IDisposable {
	const { CompletionItemInsertTextRule, CompletionItemKind } = monaco.languages;
	const call = (name: string): Pick<Suggestion, 'insertText' | 'insertTextRules'> => ({ insertText: `${name}($0)`, insertTextRules: CompletionItemInsertTextRule.InsertAsSnippet });
	const words = (docs: Readonly<Record<string, string>>, kind: Monaco.languages.CompletionItemKind): Suggestion[] =>
		Object.entries(docs).map(([name, value]) => ({ documentation: { value }, insertText: name, kind, label: name }));

	const attributes = words(ATTRIBUTE_DOCS, CompletionItemKind.Property);
	const builtinValues = Object.entries(BUILTIN_VALUE_DOCS).map<Suggestion>(([name, { description, type }]) => ({
		detail: type, documentation: { value: description }, insertText: name, kind: CompletionItemKind.Value, label: name,
	}));
	const globals: Suggestion[] = [
		...words(KEYWORD_DOCS, CompletionItemKind.Keyword),
		...words(TYPE_DOCS, CompletionItemKind.Class),
		...Object.entries(WGSL_INPUTS).map<Suggestion>(([name, { description, type }]) => ({
			detail: type, documentation: { value: description }, insertText: name, kind: CompletionItemKind.Variable, label: name, sortText: `0${name}`,
		})),
		...Object.keys(BUILTIN_FUNCTIONS).map<Suggestion>((name) => ({
			detail: BUILTIN_FUNCTIONS[name].signature.split('\n')[0], documentation: { value: builtinFunctionDoc(name) }, kind: CompletionItemKind.Function, label: name, ...call(name),
		})),
	];
	const symbolKinds = {
		function: CompletionItemKind.Function,
		member: CompletionItemKind.Field,
		struct: CompletionItemKind.Struct,
		variable: CompletionItemKind.Variable,
	} as const;

	return monaco.languages.registerCompletionItemProvider(WGSL_LANGUAGE_ID, {
		triggerCharacters: ['@', '.', '('],
		provideCompletionItems(model, position, context) {
			const word = model.getWordUntilPosition(position);
			const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
			const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
			const symbols = () => [...new Map(workspaceSymbols(monaco, model).map((symbol) => [`${symbol.kind} ${symbol.name}`, symbol])).values()];
			const toSuggestion = ({ kind, name, signature }: WgslSymbol): Suggestion => ({
				detail: signature, insertText: name, kind: symbolKinds[kind], label: name, sortText: `0${name}`, ...(kind === 'function' && call(name)),
			});

			let suggestions: Suggestion[] = [];
			if (/@\s*builtin\s*\(\s*$/.test(before)) suggestions = builtinValues;
			else if (/@\s*$/.test(before)) suggestions = attributes;
			else if (/[\w)\]]\s*\.$/.test(before)) {
				/** `1.` starts a number. */
				if (!/(?:^|\W)\d+\.$/.test(before)) {
					suggestions = [
						...symbols().filter(({ kind }) => kind === 'member').map(toSuggestion),
						...COMPONENTS.map((name, index) => ({ insertText: name, kind: CompletionItemKind.Field, label: name, sortText: `1${String(index).padStart(2, '0')}` })),
					];
				}
			} else if (context.triggerCharacter !== '(') {
				suggestions = [...symbols().filter(({ kind }) => kind !== 'member').map(toSuggestion), ...globals];
			}
			return { suggestions: suggestions.map((suggestion) => ({ ...suggestion, range })) };
		},
	});
}

function registerHover(monaco: typeof Monaco): Monaco.IDisposable {
	return monaco.languages.registerHoverProvider(WGSL_LANGUAGE_ID, {
		provideHover(model, position) {
			const word = model.getWordAtPosition(position);
			if (!word) return null;
			const { word: name } = word;
			const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
			const symbol = (isMember: boolean): string[] => {
				const found = workspaceSymbols(monaco, model).find((candidate) => candidate.name === name && (candidate.kind === 'member') === isMember);
				return found ? [codeBlock(found.signature)] : [];
			};

			let contents: string[];
			if (/@\s*$/.test(before)) contents = ATTRIBUTE_DOCS[name] ? [codeBlock(`@${name}`), ATTRIBUTE_DOCS[name]] : [];
			else if (/@\s*builtin\s*\(\s*$/.test(before)) contents = BUILTIN_VALUE_DOCS[name] ? [codeBlock(`${name}: ${BUILTIN_VALUE_DOCS[name].type}`), BUILTIN_VALUE_DOCS[name].description] : [];
			else if (before.endsWith('.')) contents = symbol(true);
			else if (WGSL_INPUTS[name]) contents = [codeBlock(`${name}: ${WGSL_INPUTS[name].type}`), WGSL_INPUTS[name].description];
			else if (BUILTIN_FUNCTIONS[name]) contents = [codeBlock(BUILTIN_FUNCTIONS[name].signature), builtinFunctionDoc(name)];
			else if (TYPE_DOCS[name] ?? KEYWORD_DOCS[name]) contents = [codeBlock(name), TYPE_DOCS[name] ?? KEYWORD_DOCS[name]];
			else contents = symbol(false);
			if (contents.length === 0) return null;

			return {
				contents: contents.map((value) => ({ value })),
				range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
			};
		},
	});
}

/** Registers the language, its colors, completion and hovers. Dispose the result with the editor, a second registration would double every suggestion. */
export function registerWgsl(monaco: typeof Monaco): Monaco.IDisposable {
	if (!monaco.languages.getLanguages().some(({ id }) => id === WGSL_LANGUAGE_ID)) monaco.languages.register({ id: WGSL_LANGUAGE_ID });
	const disposables = [
		monaco.languages.setLanguageConfiguration(WGSL_LANGUAGE_ID, conf),
		monaco.languages.setMonarchTokensProvider(WGSL_LANGUAGE_ID, language),
		registerCompletion(monaco),
		registerHover(monaco),
	];
	return { dispose: () => disposables.forEach((disposable) => disposable.dispose()) };
}
