import type * as Monaco from 'monaco-editor/editor';
import type { Probe } from '#features/shaders/canvas/probe.js';
import { probePoints } from '#lib/glsl/probe.js';
import { modelUnit } from '#lib/glsl/workspace.js';

const CONTEXT_KEY = 'glslCanProbe';
/** A half-typed line has no value for a moment, the probe waits that long before giving up. */
const UNREADABLE_DELAY_MS = 1500;

interface ProbeEyeOptions {
	onChange: (probe: Probe | null) => void;
	/** The probed statement moved to another line, or writes something else. */
	onMove: (probe: Probe) => void;
}

/** The eye of the glyph margin: it shows on the lines that have a value, and follows the probed statement while the code changes. */
export class ProbeEye {
	/** Invisible decoration over the probed statement, Monaco moves it with the edits and keeps it across tab switches. */
	private anchor: { id: string; model: Monaco.editor.ITextModel } | null = null;
	private readonly canProbe: Monaco.editor.IContextKey<boolean>;
	private readonly disposables: Monaco.IDisposable[];
	private hoveredLine: number | undefined;
	/** Kept apart from the anchor, Monaco draws a glyph on every line a decoration covers. */
	private readonly icons: Monaco.editor.IEditorDecorationsCollection;
	private probe: Probe | null = null;
	private timer = 0;

	public constructor(
		private readonly monaco: typeof Monaco,
		private readonly editor: Monaco.editor.IStandaloneCodeEditor,
		private readonly options: ProbeEyeOptions,
	) {
		this.canProbe = editor.createContextKey<boolean>(CONTEXT_KEY, false);
		this.icons = editor.createDecorationsCollection();
		this.disposables = [
			editor.addAction({
				contextMenuGroupId: 'navigation',
				id: 'glsl.toggleProbe',
				keybindings: [monaco.KeyCode.F9],
				label: 'Show This Value on the Canvas',
				precondition: CONTEXT_KEY,
				run: () => this.toggle(editor.getPosition()!.lineNumber),
			}),
			editor.onMouseDown(({ event, target }) => {
				if (event.leftButton && target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) this.toggle(target.position.lineNumber);
			}),
			editor.onMouseMove(({ target }) => this.hover(target.position?.lineNumber)),
			editor.onMouseLeave(() => this.hover(undefined)),
			editor.onDidChangeCursorPosition(() => this.draw()),
			editor.onDidChangeModel(() => this.draw()),
			editor.onDidChangeConfiguration(() => this.draw()),
		];
	}

	/** @param model Holds the probed tab. */
	public show(probe: Probe | null, model: Monaco.editor.ITextModel | null): void {
		this.probe = probe;
		if (!probe || !model || this.anchoredLine(model) !== probe.line) this.setAnchor(probe, model);
		this.draw();
	}

	/** Meant for every change of every model, on screen or not. */
	public contentChanged(model: Monaco.editor.ITextModel): void {
		this.follow(model);
		if (model === this.editor.getModel()) this.draw();
	}

	public dispose(): void {
		window.clearTimeout(this.timer);
		for (const disposable of this.disposables) disposable.dispose();
	}

	private anchoredLine(model: Monaco.editor.ITextModel): number | undefined {
		return this.anchor?.model === model ? model.getDecorationRange(this.anchor.id)?.startLineNumber : undefined;
	}

	private setAnchor(probe: Probe | null, model: Monaco.editor.ITextModel | null): void {
		window.clearTimeout(this.timer);
		if (this.anchor && !this.anchor.model.isDisposed()) this.anchor.model.deltaDecorations([this.anchor.id], []);
		this.anchor = null;
		if (!probe || !model) return;
		const unit = modelUnit(this.monaco, model);
		const point = probePoints(unit).get(probe.line);
		if (!point) return;
		const range = this.monaco.Range.fromPositions(model.getPositionAt(unit.tokens[point.start].start), model.getPositionAt(unit.tokens[point.end].end));
		const [id] = model.deltaDecorations([], [{ options: { stickiness: this.monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges }, range }]);
		this.anchor = { id, model };
	}

	private follow(model: Monaco.editor.ITextModel): void {
		if (!this.probe || this.anchor?.model !== model) return;
		window.clearTimeout(this.timer);
		const range = model.getDecorationRange(this.anchor.id);
		const gone = !range || range.isEmpty();
		const point = gone ? undefined : probePoints(modelUnit(this.monaco, model)).get(range.startLineNumber);
		if (!point) {
			/** A removed statement also waits for a timer, a content listener of Monaco is no place to redraw the page. */
			this.timer = window.setTimeout(() => this.options.onChange(null), gone ? 0 : UNREADABLE_DELAY_MS);
		} else if (range!.startLineNumber !== this.probe.line || point.name !== this.probe.name) {
			this.probe = { ...this.probe, line: range!.startLineNumber, name: point.name };
			this.options.onMove(this.probe);
		}
	}

	private hover(line: number | undefined): void {
		if (line === this.hoveredLine) return;
		this.hoveredLine = line;
		this.draw();
	}

	private toggle(line: number): void {
		const model = this.editor.getModel();
		if (!model) return;
		if (line === this.anchoredLine(model)) {
			this.options.onChange(null);
			return;
		}
		const point = probePoints(modelUnit(this.monaco, model)).get(line);
		if (point) this.options.onChange({ bufferId: model.uri.path.slice(1), line, name: point.name });
	}

	private draw(): void {
		const model = this.editor.getModel();
		/** The margin is only there for GLSL outside of phones, F9 and the context menu entry go with it. */
		if (!model || !this.editor.getOption(this.monaco.editor.EditorOption.glyphMargin)) {
			this.canProbe.set(false);
			this.icons.clear();
			return;
		}
		const points = probePoints(modelUnit(this.monaco, model));
		const cursor = this.editor.getPosition()?.lineNumber;
		const active = this.anchoredLine(model);
		this.canProbe.set(cursor !== undefined && (cursor === active || points.has(cursor)));
		const lines = new Set([active, cursor, this.hoveredLine].filter((line) => line !== undefined));
		this.icons.set([...lines].filter((line) => line === active || points.has(line)).map((line) => ({
			options: {
				glyphMarginClassName: line === active ? 'glsl-eye-active' : 'glsl-eye',
				glyphMarginHoverMessage: { value: line === active ? 'Back to the picture (F9)' : 'Show this value on the canvas (F9)' },
			},
			range: new this.monaco.Range(line, 1, line, 1),
		})));
	}
}
