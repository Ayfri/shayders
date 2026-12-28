<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import type * as Monaco from 'monaco-editor/editor';
	import type { Probe } from '#features/shaders/canvas/probe.js';
	import { editorSettings, settingsToMonaco } from '#features/shaders/editor/editor-settings.svelte.js';
	import { ProbeEye } from '#features/shaders/editor/probe-eye.js';
	import type { ShaderLanguage } from '#features/shaders/model/graphics-api.js';
	import type { ShaderBuffer } from '#features/shaders/model/shader-content.js';
	import { conf, language as glslLanguage } from '#lib/glsl/language.js';
	import { applyErrors, applyLint } from '#lib/glsl/markers.js';
	import { modelLabels, registerGlslProviders } from '#lib/glsl/providers.js';
	import { registerMaterialDarkerTheme } from '#lib/themes/material-darker.js';
	import { registerWgsl } from '#lib/wgsl/providers.js';

	interface Props {
		activeBufferId: string;
		buffers: ShaderBuffer[];
		value: string;
		errors?: string;
		/** Also the Monaco language id. */
		language: ShaderLanguage;
		/** New code of a buffer that is not on screen, from a rename that reaches it. */
		onBufferEdit: (id: string, code: string) => void;
		onBufferFocus?: (id: string) => void;
		onPreview?: (bufferId: string, code: string) => void;
		onRun?: () => void;
		/** Line whose value the canvas shows. */
		probe: Probe | null;
		onProbeChange: (probe: Probe | null) => void;
		onProbeMove: (probe: Probe) => void;
	}

	let { activeBufferId, buffers, value = $bindable(), errors = '', language, onBufferEdit, onBufferFocus, onPreview, onRun, probe, onProbeChange, onProbeMove }: Props = $props();

	const ACTIVE_EDITOR_KEY = '__glslActiveEditor';
	const ANALYSIS_DEBOUNCE_MS = 120;
	const COMMON_BUFFER_ID = 'common';
	const GOTO_POSITION_COMMAND_ID = '__glslGotoPosition';
	/** The group keeps the numbers in the result of `split`. */
	const NUMBER_RE = /([\d.]+(?:[eE][+-]?\d+)?)/;
	const WORKSPACE_SCHEME = 'glsl-buffer';

	/** Phones get their few columns back in both orientations, these override the user settings only there. */
	const COMPACT_OPTIONS: Monaco.editor.IEditorOptions = {
		folding: false,
		glyphMargin: false,
		lineDecorationsWidth: 10,
		lineNumbersMinChars: 2,
		minimap: { enabled: false },
		stickyScroll: { enabled: false },
	};
	const compact = new MediaQuery('(width < 40rem) or (height < 32rem)');

	function monacoOptions(): Monaco.editor.IEditorOptions {
		/** The margin holds the eyes, which only GLSL has. */
		return { glyphMargin: language === 'glsl', ...settingsToMonaco(editorSettings), ...(compact.current ? COMPACT_OPTIONS : {}) };
	}

	let editor = $state.raw<Monaco.editor.IStandaloneCodeEditor | null>(null);
	let monacoApi = $state.raw<typeof Monaco | null>(null);
	let analysisTimer = 0;
	/** Models whose last change came from outside of the editor, like a slider. */
	const replacedModels = new WeakSet<Monaco.editor.ITextModel>();
	let eye: ProbeEye | null = null;
	/** Set while the component writes in the models, so their listeners only report what the editor changed. */
	let settingExternalValue = false;
	let workspaceId = '';

	function bufferIdFromPath(path: string): string {
		return path.startsWith('/') ? path.slice(1) : path;
	}

	function getWorkspaceModels(monaco: typeof Monaco): Monaco.editor.ITextModel[] {
		return monaco.editor.getModels().filter((model) => model.uri.scheme === WORKSPACE_SCHEME && model.uri.authority === workspaceId);
	}

	function getWorkspaceModel(monaco: typeof Monaco, bufferId: string): Monaco.editor.ITextModel | null {
		return getWorkspaceModels(monaco).find((model) => model.uri.path === `/${bufferId}`) ?? null;
	}

	function ensureWorkspaceModel(monaco: typeof Monaco, buffer: ShaderBuffer): Monaco.editor.ITextModel {
		const uri = monaco.Uri.from({ authority: workspaceId, path: `/${buffer.id}`, scheme: WORKSPACE_SCHEME });
		let model = monaco.editor.getModel(uri);
		if (!model) {
			const created = monaco.editor.createModel(buffer.code, language, uri);
			created.onDidChangeContent(() => {
				eye?.contentChanged(created);
				if (settingExternalValue) return;
				replacedModels.delete(created);
				if (editor?.getModel() !== created) onBufferEdit(buffer.id, created.getValue());
			});
			model = created;
		}
		modelLabels.set(model, buffer.label);
		return model;
	}

	/** Lints every buffer, Common shares its scope with every pass and each pass only with Common. */
	function refreshAnalysis(monaco: typeof Monaco): void {
		const models = getWorkspaceModels(monaco);
		const common = getWorkspaceModel(monaco, COMMON_BUFFER_ID);
		for (const model of models) {
			const shared = model === common ? models.filter((other) => other !== model) : common ? [common] : [];
			applyLint(monaco, model, shared.map((other) => other.getValue()));
		}
	}

	/**
	 * Sliders and color pickers only change numbers, so only those are replaced. Monaco drops the inlay hints, the color swatches
	 * and the undo history of a text replaced as a whole, which made every hint blink during a drag.
	 */
	function replaceCode(monaco: typeof Monaco, model: Monaco.editor.ITextModel, code: string): void {
		const parts = model.getValue().split(NUMBER_RE);
		const nextParts = code.split(NUMBER_RE);
		if (parts.length !== nextParts.length) {
			model.setValue(code);
			return;
		}
		let end = 0;
		const edits = parts.flatMap((part, index) => {
			const start = end;
			end += part.length;
			if (part === nextParts[index]) return [];
			const [from, to] = [model.getPositionAt(start), model.getPositionAt(end)];
			/** Inserted then deleted: Monaco also drops the hint of a number that one edit covers entirely. */
			return [{ range: monaco.Range.fromPositions(to), text: nextParts[index] }, { range: monaco.Range.fromPositions(from, to), text: '' }];
		});
		/** A whole drag is one undo step, apart from the typing before it. */
		if (!replacedModels.has(model)) model.pushStackElement();
		model.pushEditOperations(null, edits, () => null);
		replacedModels.add(model);
	}

	function refreshErrors(monaco: typeof Monaco): void {
		const targets = buffers.flatMap((buffer) => {
			const model = buffer.id === COMMON_BUFFER_ID ? null : getWorkspaceModel(monaco, buffer.id);
			return model ? [{ label: buffer.label, model }] : [];
		});
		applyErrors(monaco, targets, getWorkspaceModel(monaco, COMMON_BUFFER_ID), errors);
	}

	function scheduleAnalysis(monaco: typeof Monaco): void {
		window.clearTimeout(analysisTimer);
		analysisTimer = window.setTimeout(() => refreshAnalysis(monaco), ANALYSIS_DEBOUNCE_MS);
	}

	/** Everything reactive is read after the first `await`, so the attachment never reruns and Monaco lives as long as its container. */
	function attachMonaco(container: HTMLElement) {
		let cancelled = false;
		const disposables: Monaco.IDisposable[] = [];
		const globals = globalThis as Record<string, unknown>;

		void (async () => {
			const [monaco, , { default: EditorWorker }] = await Promise.all([
				import('monaco-editor/editor'),
				import('monaco-editor/features/register.all'),
				import('monaco-editor/editor/editor.worker?worker'),
			]);
			if (cancelled) return;

			self.MonacoEnvironment = { getWorker: () => new EditorWorker() };
			workspaceId = crypto.randomUUID();
			if (!monaco.languages.getLanguages().some((language) => language.id === 'glsl')) {
				monaco.languages.register({ id: 'glsl' });
			}
			monaco.languages.setLanguageConfiguration('glsl', conf);
			monaco.languages.setMonarchTokensProvider('glsl', glslLanguage);
			registerMaterialDarkerTheme(monaco);
			const previewColor = (model: Monaco.editor.ITextModel, code: string) => {
				if (model.uri.scheme === WORKSPACE_SCHEME && model.uri.authority === workspaceId) onPreview?.(bufferIdFromPath(model.uri.path), code);
			};
			registerGlslProviders(monaco, previewColor);
			disposables.push(registerWgsl(monaco, previewColor));

			for (const buffer of buffers) ensureWorkspaceModel(monaco, buffer);
			const initialModel = getWorkspaceModel(monaco, activeBufferId) ?? getWorkspaceModels(monaco)[0] ?? null;
			if (initialModel?.uri.path === `/${activeBufferId}` && initialModel.getValue() !== value) {
				settingExternalValue = true;
				initialModel.setValue(value);
				settingExternalValue = false;
			}

			const instance = monaco.editor.create(container, {
				automaticLayout: true,
				fixedOverflowWidgets: true,
				language,
				model: initialModel,
				padding: { top: 16 },
				scrollbar: { horizontalScrollbarSize: 10, useShadows: false, verticalScrollbarSize: 10 },
				'semanticHighlighting.enabled': true,
				theme: 'material-darker',
				wordBasedSuggestions: 'off',
				...monacoOptions(),
			});
			globals[ACTIVE_EDITOR_KEY] = instance;

			const wrapGutter = instance.createDecorationsCollection();
			/** One whole-document decoration tags every gutter row, only continuation rows of wrapped lines are empty and get the CSS arrow. */
			const updateWrapGutter = () => {
				const lineCount = instance.getModel()?.getLineCount() ?? 0;
				if (wrapGutter.length > 0 && wrapGutter.getRange(0)?.endLineNumber === lineCount) return;
				wrapGutter.set(lineCount > 0 ? [{ options: { isWholeLine: true, lineNumberClassName: 'glsl-wrap-gutter' }, range: new monaco.Range(1, 1, lineCount, 1) }] : []);
			};
			updateWrapGutter();
			eye = new ProbeEye(monaco, instance, { onChange: onProbeChange, onMove: onProbeMove });

			disposables.push(
				eye,
				instance,
				monaco.editor.addKeybindingRule({
					command: 'editor.action.quickFix',
					keybinding: monaco.KeyMod.Alt | monaco.KeyCode.Enter,
					when: 'textInputFocus && !editorReadonly',
				}),
				instance.addAction({
					id: 'glsl.toggleWordWrap',
					keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.KeyZ],
					label: 'Toggle Word Wrap',
					run: () => {
						editorSettings.wordWrap = editorSettings.wordWrap === 'on' ? 'off' : 'on';
					},
				}),
				instance.onDidChangeModel(() => {
					wrapGutter.clear();
					updateWrapGutter();
				}),
				monaco.editor.registerEditorOpener({
					openCodeEditor(source, resource, selectionOrPosition) {
						if (source !== instance || resource.scheme !== WORKSPACE_SCHEME || resource.authority !== workspaceId) return false;
						const targetModel = monaco.editor.getModel(resource);
						if (!targetModel) return false;
						onBufferFocus?.(bufferIdFromPath(resource.path));
						instance.setModel(targetModel);
						instance.focus();

						if (selectionOrPosition && 'startLineNumber' in selectionOrPosition) {
							instance.setSelection(selectionOrPosition);
							instance.revealRangeInCenter(selectionOrPosition);
						} else if (selectionOrPosition) {
							instance.setPosition(selectionOrPosition);
							instance.revealPositionInCenter(selectionOrPosition);
						}

						globals[ACTIVE_EDITOR_KEY] = instance;
						return true;
					},
				}),
				monaco.editor.registerCommand(
					GOTO_POSITION_COMMAND_ID,
					(_accessor, target?: { lineNumber?: number; column?: number; uri?: string }) => {
						if (globals[ACTIVE_EDITOR_KEY] !== instance) return;
						const model = instance.getModel();
						if (target?.uri && model && model.uri.toString() !== target.uri) {
							/** Hover links to a symbol of another buffer switch tabs first. */
							const targetModel = getWorkspaceModels(monaco).find((candidate) => candidate.uri.toString() === target.uri);
							if (!targetModel) return;
							onBufferFocus?.(bufferIdFromPath(targetModel.uri.path));
							instance.setModel(targetModel);
						}
						const position = {
							column: target?.column && target.column > 0 ? target.column : 1,
							lineNumber: target?.lineNumber && target.lineNumber > 0 ? target.lineNumber : 1,
						};
						instance.focus();
						instance.revealPositionInCenter(position);
						instance.setPosition(position);
					},
				),
				instance.onDidFocusEditorWidget(() => (globals[ACTIVE_EDITOR_KEY] = instance)),
				instance.onDidChangeCursorPosition(() => (globals[ACTIVE_EDITOR_KEY] = instance)),
				instance.onDidChangeModelContent(() => {
					updateWrapGutter();
					if (settingExternalValue) return;
					const model = instance.getModel();
					if (!model) return;
					value = model.getValue();
					scheduleAnalysis(monaco);
				}),
			);

			if (onRun) instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, onRun);

			refreshErrors(monaco);
			refreshAnalysis(monaco);

			monacoApi = monaco;
			editor = instance;
		})();

		return () => {
			cancelled = true;
			window.clearTimeout(analysisTimer);
			if (globals[ACTIVE_EDITOR_KEY] === editor) delete globals[ACTIVE_EDITOR_KEY];
			for (const disposable of disposables) disposable.dispose();
			for (const model of monacoApi ? getWorkspaceModels(monacoApi) : []) model.dispose();
			eye = null;
			editor = null;
			monacoApi = null;
		};
	}

	/** Comes before the effects that replace the code, so nothing reads it in the previous language. */
	$effect(() => {
		const monaco = monacoApi;
		if (monaco) for (const model of getWorkspaceModels(monaco)) monaco.editor.setModelLanguage(model, language);
	});

	/** Pushes external value changes (tab switch, uniform toggles, Shadertoy conversion) into the active model. */
	$effect(() => {
		const incoming = value;
		const monaco = monacoApi;
		if (!monaco || !editor) return;
		const activeModel = getWorkspaceModel(monaco, activeBufferId);
		if (!activeModel) return;
		if (editor.getModel() !== activeModel) editor.setModel(activeModel);
		if (activeModel.getValue() === incoming) return;
		settingExternalValue = true;
		replaceCode(monaco, activeModel, incoming);
		settingExternalValue = false;
		scheduleAnalysis(monaco);
	});

	/** Mirrors the buffer list into Monaco models, the active buffer's content is owned by the value effect above. */
	$effect(() => {
		const monaco = monacoApi;
		if (!monaco || !editor) return;
		const ids = new Set(buffers.map((buffer) => buffer.id));
		for (const model of getWorkspaceModels(monaco)) {
			if (!ids.has(bufferIdFromPath(model.uri.path))) model.dispose();
		}
		settingExternalValue = true;
		for (const buffer of buffers) {
			const model = ensureWorkspaceModel(monaco, buffer);
			/** `setValue` would drop the decoration the eye follows, a slider of a tab off screen would stop the probe. */
			if (buffer.id !== activeBufferId && model.getValue() !== buffer.code) replaceCode(monaco, model, buffer.code);
		}
		settingExternalValue = false;
		const activeModel = getWorkspaceModel(monaco, activeBufferId);
		if (activeModel && editor.getModel() !== activeModel) editor.setModel(activeModel);
		scheduleAnalysis(monaco);
	});

	/** Comes after the effect above, which creates the model of the probed tab. */
	$effect(() => {
		const monaco = monacoApi;
		if (monaco && editor) eye?.show(probe, probe && getWorkspaceModel(monaco, probe.bufferId));
	});

	/** `refreshErrors` reads `errors` and every buffer id and label, a new compile result or an added/renamed buffer reroutes the markers. */
	$effect(() => {
		const monaco = monacoApi;
		if (monaco && editor) refreshErrors(monaco);
	});

	$effect(() => {
		editor?.updateOptions(monacoOptions());
	});
</script>

<div class="relative flex min-h-0 w-full flex-1">
	<div {@attach attachMonaco} class="min-h-0 w-full flex-1"></div>
</div>

<style>
	:global(.monaco-editor .line-numbers.glsl-wrap-gutter:empty::before) {
		content: '↪';
		opacity: 0.4;
	}

	/* The Lucide eye as a mask, so it takes the colors of the theme. */
	:global(.monaco-editor :is(.glsl-eye, .glsl-eye-active)) {
		cursor: pointer;
		mask: url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0'/><circle cx='12' cy='12' r='3'/></svg>") center / 14px no-repeat;
	}

	:global(.monaco-editor .glsl-eye) {
		background-color: var(--color-muted);
		opacity: 0.45;
	}

	:global(.monaco-editor .glsl-eye-active) {
		background-color: var(--color-accent);
	}
</style>
