import type { ChannelEntry } from '#features/shaders/model/shader-content.js';
import { KEYBOARD_HEIGHT, KEYBOARD_WIDTH, type KeyboardState } from '#features/shaders/model/shader-inputs.js';
import type { Blitter } from './blitter.js';

interface ChannelSource {
	key: string;
	/** Still waiting for its first picture. */
	loading: boolean;
	stream: MediaStream | null;
	texture: GPUTexture | null;
	/** Video time or keyboard version of the last upload. */
	uploaded: number;
	video: HTMLVideoElement | null;
}

interface ChannelSourcesOptions {
	getChannels: () => ChannelEntry[];
	keyboard: KeyboardState;
	/** A texture was created, replaced or dropped. */
	onChange: () => void;
	/** The browser refused the webcam or found none. */
	onWebcamError: () => void;
}

/** Filter and wrap live in the sampler, so changing them never reloads the source. */
export function createChannelSampler(device: GPUDevice, channel: ChannelEntry | undefined): GPUSampler {
	/** A keyboard is read texel by texel, settings left over from another source don't apply to it. */
	const settings: Pick<ChannelEntry, 'filter' | 'wrap'> | undefined = channel?.type === 'keyboard' ? { filter: 'nearest' } : channel;
	const addressMode = settings?.wrap === 'repeat' ? 'repeat' : 'clamp-to-edge';
	const filter = settings?.filter === 'nearest' ? 'nearest' : 'linear';
	const mipmaps = settings?.filter === 'linear-mipmap';
	return device.createSampler({
		addressModeU: addressMode,
		addressModeV: addressMode,
		lodMaxClamp: mipmaps ? 32 : 0,
		magFilter: filter,
		minFilter: filter,
		mipmapFilter: mipmaps ? 'linear' : 'nearest',
	});
}

/** Loads the image, video, webcam and keyboard channels into textures, the top row of the picture is at `uv.y = 0`. */
export class ChannelSources {
	private readonly sources = new Map<number, ChannelSource>();

	public constructor(
		private readonly device: GPUDevice,
		private readonly blitter: Blitter,
		private readonly options: ChannelSourcesOptions,
	) {}

	public get loading(): boolean {
		return this.sources.values().some((source) => source.loading);
	}

	/** The textures are freed with the device. */
	public destroy(): void {
		for (const id of [...this.sources.keys()]) this.remove(id);
	}

	public sync(): void {
		for (const channel of this.options.getChannels()) {
			const key = this.sourceKey(channel);
			if (key === (this.sources.get(channel.id)?.key ?? '')) continue;
			this.remove(channel.id);
			if (key) this.load(channel, key);
		}
	}

	public textureOf(id: number): GPUTexture | null {
		return this.sources.get(id)?.texture ?? null;
	}

	/** @returns true when a video, the webcam or the keyboard had a new frame. */
	public uploadLiveFrames(): boolean {
		let uploaded = false;
		for (const channel of this.options.getChannels()) {
			const source = this.sources.get(channel.id);
			if (source?.key === 'keyboard') {
				if (source.uploaded === this.options.keyboard.version) continue;
				this.uploadKeyboard(source, source.texture!);
				uploaded = true;
				continue;
			}
			if (!source?.video || source.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || source.video.currentTime === source.uploaded) continue;
			source.uploaded = source.video.currentTime;
			this.upload(source, source.video, source.video.videoWidth, source.video.videoHeight, channel.vflip);
			uploaded = true;
		}
		return uploaded;
	}

	private load(channel: ChannelEntry, key: string): void {
		const source: ChannelSource = { key, loading: true, stream: null, texture: null, uploaded: -1, video: null };
		this.sources.set(channel.id, source);

		if (channel.type === 'keyboard') {
			source.loading = false;
			source.texture = this.device.createTexture({ format: 'rgba8unorm', label: key, size: [KEYBOARD_WIDTH, KEYBOARD_HEIGHT], usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
			this.uploadKeyboard(source, source.texture);
			this.options.onChange();
			return;
		}

		if (channel.type === 'image') {
			const image = new Image();
			image.crossOrigin = 'anonymous';
			image.src = channel.url!;
			/** A broken link leaves the channel black. */
			image.decode().then(() => {
				if (this.sources.get(channel.id) === source) this.upload(source, image, image.naturalWidth, image.naturalHeight, channel.vflip);
			}, () => {
				source.loading = false;
			});
			return;
		}

		const video = document.createElement('video');
		video.crossOrigin = 'anonymous';
		video.loop = true;
		video.muted = true;
		video.playsInline = true;
		source.video = video;
		if (channel.type === 'video') {
			video.src = channel.url!;
			video.play().catch(() => {});
			return;
		}

		navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user' } }).then((stream) => {
			/** The channel can change while the permission prompt is open, the camera must not stay on. */
			if (this.sources.get(channel.id) !== source) return stream.getTracks().forEach((track) => track.stop());
			source.stream = stream;
			video.srcObject = stream;
			return video.play();
		}).catch((error: unknown) => {
			console.error('Webcam error:', error);
			this.options.onWebcamError();
		});
	}

	private remove(id: number): void {
		const source = this.sources.get(id);
		if (!source) return;
		this.sources.delete(id);
		source.stream?.getTracks().forEach((track) => track.stop());
		source.video?.pause();
		source.video?.removeAttribute('src');
		source.texture?.destroy();
		this.options.onChange();
	}

	/** Identity of what is loaded, empty when the channel has nothing of its own. */
	private sourceKey({ type, url, vflip }: ChannelEntry): string {
		if (type === 'keyboard') return 'keyboard';
		if (type === 'webcam') return `webcam|${vflip}`;
		return (type === 'image' || type === 'video') && url ? `${type}|${url}|${vflip}` : '';
	}

	private uploadKeyboard(source: ChannelSource, texture: GPUTexture): void {
		const { pixels, version } = this.options.keyboard;
		this.device.queue.writeTexture({ texture }, pixels, { bytesPerRow: KEYBOARD_WIDTH * 4 }, [KEYBOARD_WIDTH, KEYBOARD_HEIGHT]);
		source.uploaded = version;
	}

	private upload(source: ChannelSource, element: HTMLImageElement | HTMLVideoElement, width: number, height: number, flipY = false): void {
		if (source.texture?.width !== width || source.texture.height !== height) {
			source.texture?.destroy();
			source.texture = this.device.createTexture({
				format: 'rgba8unorm',
				label: source.key,
				/** Images get their mip levels once, a video would need them again on every frame. */
				mipLevelCount: source.video ? 1 : Math.floor(Math.log2(Math.max(width, height))) + 1,
				size: [width, height],
				usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
			});
			this.options.onChange();
		}
		source.loading = false;
		this.device.queue.copyExternalImageToTexture({ flipY, source: element }, { texture: source.texture }, [width, height]);
		if (source.texture.mipLevelCount === 1) return;
		const encoder = this.device.createCommandEncoder();
		this.blitter.generateMips(encoder, source.texture);
		this.device.queue.submit([encoder.finish()]);
	}
}
