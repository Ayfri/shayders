import { createContext } from 'svelte';
import type { ShaderVisibility } from '#features/shaders/model/shader-visibility.js';

/** Metadata of the shader open in the editor, one instance per editor so SSR renders the real name and requests never share it. */
export class ShaderState {
	/** Request in flight, saving and forking never overlap. */
	public activity = $state<'forking' | 'saving' | null>(null);
	public currentShaderId = $state<string | null>(null);
	public description = $state('');
	public name = $state('');
	/** The upload that owns each channel slot. Held here to outlive the Channels panel, whatever else takes the slot clears it. */
	public uploads = $state<(symbol | null)[]>([]);
	public visiblity = $state<ShaderVisibility>('public');

	public constructor(init: { description?: string; id?: string; name?: string; visiblity?: ShaderVisibility }) {
		this.currentShaderId = init.id ?? null;
		this.description = init.description ?? '';
		this.name = init.name ?? 'Untitled Shader';
		this.visiblity = init.visiblity ?? 'public';
	}
}

export const [getShaderState, setShaderState] = createContext<ShaderState>();
