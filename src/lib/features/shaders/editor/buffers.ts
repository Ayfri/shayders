import { defaultBufferShader, defaultCommonCode, defaultImageShader } from '#features/shaders/model/default-shaders.js';
import { BUFFER_UNIFORM_NAMES } from '#features/shaders/model/shader-domain.js';
import { createEmptyChannels, type ChannelEntry, type ShaderBuffer } from '#features/shaders/model/shader-content.js';
import { type GraphicsApi, graphicsApiOf, type ShaderLanguage } from '#features/shaders/model/graphics-api.js';
import { defaultWgslBufferShader, defaultWgslCommonCode, defaultWgslComputeShader, defaultWgslImageShader } from '#features/shaders/webgpu/default-shaders.js';
import { convertToEs1, convertToEs3 } from '#lib/glsl/lint.js';
import { addUniformLine, removeBufferUniform, removeUniformLine } from './uniforms';

/** What a new shader starts from in each language. */
export function starterBuffers(language: ShaderLanguage): ShaderBuffer[] {
	return [{ code: language === 'wgsl' ? defaultWgslImageShader : defaultImageShader, id: 'image', label: 'Image' }];
}

/** Rewrites every buffer for the other WebGL version. Common goes first to WebGL 2, the passes reuse the output it may declare. */
export function convertBuffers(buffers: ShaderBuffer[], api: Exclude<GraphicsApi, 'webgpu'>): ShaderBuffer[] {
	const common = buffers.find((buffer) => buffer.id === 'common');
	if (api === 'webgl') {
		return buffers.map((buffer) => {
			const shared = buffer === common ? buffers.filter((other) => other !== common) : common ? [common] : [];
			return { ...buffer, code: convertToEs1(buffer.code, shared.map(({ code }) => code)) };
		});
	}
	const commonCode = common && convertToEs3(common.code);
	return buffers.map((buffer) => ({ ...buffer, code: buffer === common ? commonCode! : convertToEs3(buffer.code, commonCode ? [commonCode] : []) }));
}

export function addCommonBuffer(buffers: ShaderBuffer[], language: ShaderLanguage): ShaderBuffer[] {
	const nextBuffers = [...buffers];
	nextBuffers.splice(nextBuffers.findIndex((buffer) => buffer.id === 'image'), 0, {
		code: language === 'wgsl' ? defaultWgslCommonCode : defaultCommonCode,
		id: 'common',
		label: 'Common',
	});
	return nextBuffers;
}

/** Each user buffer is bound to one of the `uBufferA`..`uBufferH` uniforms, so there can't be more buffers than names. */
export function canAddUserBuffer(buffers: ShaderBuffer[]): boolean {
	return listUserBuffers(buffers).length < BUFFER_UNIFORM_NAMES.length;
}

const NEW_BUFFER_CODE: Readonly<Record<GraphicsApi, () => string>> = {
	webgl: () => defaultBufferShader,
	webgl2: () => convertToEs3(defaultBufferShader),
	webgpu: () => defaultWgslBufferShader,
};

export function findCommonCode(buffers: ShaderBuffer[]): string {
	return buffers.find((buffer) => buffer.id === 'common')?.code ?? '';
}

/** @param compute Fill it with a compute shader, WGSL only. */
export function addUserBuffer(buffers: ShaderBuffer[], language: ShaderLanguage, compute = false): { activeBufferId: string; buffers: ShaderBuffer[] } {
	const nextIndex = findNextBufferIndex(buffers);
	const nextId = `buf${nextIndex}`;
	const newUniformName = BUFFER_UNIFORM_NAMES[listUserBuffers(buffers).length];
	const common = findCommonCode(buffers);

	return {
		activeBufferId: nextId,
		buffers: [
			...buffers.map((buffer) => (
				buffer.id === 'common' || language === 'wgsl'
					? buffer
					: { ...buffer, code: addUniformLine(buffer.code, newUniformName, 'sampler2D', common) }
			)),
			{ code: compute ? defaultWgslComputeShader : NEW_BUFFER_CODE[graphicsApiOf(language, buffers)](), id: nextId, label: `Buffer ${nextIndex}` },
		],
	};
}

export function applyChannelUniform(buffers: ShaderBuffer[], channelId: number, isActive: boolean): ShaderBuffer[] {
	const uniformName = `uChannel${channelId}`;
	const common = findCommonCode(buffers);
	return buffers.map((buffer) => {
		if (buffer.id === 'common') return buffer;
		return {
			...buffer,
			code: isActive
				? addUniformLine(buffer.code, uniformName, 'sampler2D', common)
				: removeUniformLine(buffer.code, uniformName),
		};
	});
}

/** The copy goes last, anywhere else it would shift the `uBufferX` name of every buffer after it. */
export function duplicateUserBuffer(buffers: ShaderBuffer[], id: string): { activeBufferId: string; buffers: ShaderBuffer[] } {
	const source = buffers.find((buffer) => buffer.id === id);
	if (!source) return { activeBufferId: id, buffers };

	const activeBufferId = `buf${findNextBufferIndex(buffers)}`;
	return { activeBufferId, buffers: [...buffers, { code: source.code, id: activeBufferId, label: `${source.label} copy` }] };
}

export function resolveInitialBuffers(initialBuffers?: ShaderBuffer[]): ShaderBuffer[] {
	return initialBuffers?.length ? initialBuffers : starterBuffers('glsl');
}

export function resolveInitialChannels(initialChannels?: ChannelEntry[]): ChannelEntry[] {
	return initialChannels?.length ? initialChannels.map((channel) => ({ ...channel })) : createEmptyChannels();
}

export function removeUserBuffer(
	buffers: ShaderBuffer[],
	activeBufferId: string,
	id: string,
): { activeBufferId: string; buffers: ShaderBuffer[] } {
	const removedIndex = listUserBuffers(buffers).findIndex((buffer) => buffer.id === id);
	const remaining = buffers.filter((buffer) => buffer.id !== id);

	return {
		activeBufferId: activeBufferId === id ? 'image' : activeBufferId,
		buffers: removedIndex < 0 ? remaining : remaining.map((buffer) => ({ ...buffer, code: removeBufferUniform(buffer.code, removedIndex) })),
	};
}

export function withLatestBufferCode(
	buffers: ShaderBuffer[],
	activeBufferId: string,
	editorValue: string,
): ShaderBuffer[] {
	return buffers.map((buffer) => (
		buffer.id === activeBufferId ? { ...buffer, code: editorValue } : buffer
	));
}

function findNextBufferIndex(buffers: ShaderBuffer[]): number {
	let nextIndex = 1;
	while (buffers.some((buffer) => buffer.id === `buf${nextIndex}`)) nextIndex += 1;
	return nextIndex;
}

function listUserBuffers(buffers: ShaderBuffer[]): ShaderBuffer[] {
	return buffers.filter((buffer) => buffer.id !== 'common' && buffer.id !== 'image');
}


