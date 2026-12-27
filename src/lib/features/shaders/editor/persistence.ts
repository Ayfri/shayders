import { type ChannelEntry, deserializeShaderContent, hydrateChannels, isRecord, type ShaderBuffer, serializeShaderContent } from '#features/shaders/model/shader-content.js';
import { type ShaderVisibility, VISIBILITY_OPTIONS } from '#features/shaders/model/shader-visibility.js';
import { SHADER_NAME_MAX_LENGTH } from '#features/shaders/model/shader-domain.js';

interface ShaderMutationPayload {
	buffers: ShaderBuffer[];
	channels: ChannelEntry[];
	description: string;
	name: string;
	token: string;
	visiblity: string;
}

interface ForkShaderMutationPayload extends ShaderMutationPayload {
	/** Saved shader being forked, the server copies its assets instead of sharing them. */
	forkOf: string | null;
}

interface SaveShaderMutationPayload extends ShaderMutationPayload {
	cleanupKeys: string[];
	shaderId: string | null;
}

interface ShaderMutationResponse {
	record?: {
		id: string;
	};
}

export interface EditableShader {
	buffers: ShaderBuffer[];
	channels: ChannelEntry[];
	description: string;
	name: string;
	visiblity: ShaderVisibility;
}

export async function forkShaderRecord(payload: ForkShaderMutationPayload): Promise<Response> {
	return postShaderMutation(payload, {
		forkOf: payload.forkOf,
		name: `Fork of ${payload.name}`.slice(0, SHADER_NAME_MAX_LENGTH),
	});
}

export async function readShaderMutationId(response: Response): Promise<string | null> {
	return ((await response.json()) as ShaderMutationResponse).record?.id ?? null;
}

/** One draft for the unsaved new shader, plus one per saved shader whose session expired mid-edit. */
function draftKey(shaderId: string | null): string {
	return shaderId ? `shayders_draft:${shaderId}` : 'shayders_draft';
}

export function readShaderDraft(shaderId: string | null): EditableShader | null {
	const draft: unknown = JSON.parse(localStorage.getItem(draftKey(shaderId)) ?? 'null');
	if (!isRecord(draft)) return null;
	const { buffers } = deserializeShaderContent(draft);
	if (buffers.length === 0) return null;

	return {
		buffers,
		channels: hydrateChannels(draft),
		description: String(draft.description ?? ''),
		name: String(draft.name ?? 'Untitled Shader'),
		visiblity: VISIBILITY_OPTIONS.find((option) => option.value === draft.visiblity)?.value ?? 'private',
	};
}

export function removeShaderDraft(shaderId: string | null): void {
	localStorage.removeItem(draftKey(shaderId));
}

/** Images and videos that were never uploaded only exist as blob URLs of this tab, so they aren't part of the draft. */
export function saveShaderDraft(shaderId: string | null, { buffers, channels, ...details }: EditableShader): boolean {
	try {
		localStorage.setItem(draftKey(shaderId), JSON.stringify({ ...details, ...serializeShaderContent(buffers, channels) }));
		return true;
	} catch (error) {
		console.error('Error during local save', error);
		return false;
	}
}

export async function saveShaderRecord(payload: SaveShaderMutationPayload): Promise<Response> {
	return postShaderMutation(payload, {
		cleanupKeys: payload.cleanupKeys,
		shaderId: payload.shaderId,
	});
}

function postShaderMutation(payload: ShaderMutationPayload, extra: Record<string, unknown>): Promise<Response> {
	return fetch('/api/shaders', {
		body: JSON.stringify({
			content: serializeShaderContent(payload.buffers, payload.channels),
			description: payload.description,
			name: payload.name,
			visiblity: payload.visiblity,
			...extra,
		}),
		headers: {
			Authorization: `Bearer ${payload.token}`,
			'Content-Type': 'application/json',
		},
		method: 'POST',
	});
}
