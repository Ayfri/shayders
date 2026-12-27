import type * as Monaco from 'monaco-editor/editor';
import type { ColorPreviewListener } from '#lib/glsl/color-provider.js';
import { registerColors, registerSemanticTokens } from '#lib/wgsl/colors.js';
import { registerCompletion } from '#lib/wgsl/completion.js';
import { registerHover } from '#lib/wgsl/hover.js';
import { conf, language } from '#lib/wgsl/language.js';
import { registerNavigation } from '#lib/wgsl/navigation.js';
import { WGSL_LANGUAGE_ID } from '#lib/wgsl/workspace.js';

/**
 * Registers the language and everything the editor knows about it, except quick fixes, which `registerCodeActions` gives to both languages.
 * Dispose the result with the editor, a second registration would double every suggestion.
 * @param onColorPreview Gets the code of the buffer with the color being dragged.
 * @param onBufferEdit Gets the new code of the other buffers a rename changes. Without it, a name used in several buffers can't be renamed.
 */
export function registerWgsl(monaco: typeof Monaco, onColorPreview?: ColorPreviewListener, onBufferEdit?: ColorPreviewListener): Monaco.IDisposable {
	if (!monaco.languages.getLanguages().some(({ id }) => id === WGSL_LANGUAGE_ID)) monaco.languages.register({ id: WGSL_LANGUAGE_ID });
	const disposables = [
		monaco.languages.setLanguageConfiguration(WGSL_LANGUAGE_ID, conf),
		monaco.languages.setMonarchTokensProvider(WGSL_LANGUAGE_ID, language),
		registerColors(monaco, onColorPreview),
		registerCompletion(monaco),
		registerHover(monaco),
		registerSemanticTokens(monaco),
		...registerNavigation(monaco, onBufferEdit),
	];
	return { dispose: () => disposables.forEach((disposable) => disposable.dispose()) };
}
