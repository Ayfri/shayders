import type { ChannelEntry } from '#features/shaders/model/shader-content.js';
import { KEYBOARD_HEIGHT, KEYBOARD_WIDTH, KeyboardState } from '#features/shaders/model/shader-inputs.js';

interface ChannelTexState {
	stream: MediaStream | null;
	texture: WebGLTexture;
	/** Video time or keyboard version of the last upload. */
	uploaded: number;
	url: string;
	vflip: boolean | undefined;
	videoEl: HTMLVideoElement | null;
}

interface ChannelUniformLocs {
	channels: (WebGLUniformLocation | null)[];
}

interface ChannelTextureManagerOptions {
	autoplayVideos?: boolean;
	/** Without one, keyboard channels show no key. */
	keyboard?: KeyboardState;
	/** Called once an image texture is uploaded, lets on-demand renderers draw a fresh frame. */
	onTextureLoad?: () => void;
	/** Called when the browser refuses the webcam or finds none. */
	onWebcamError?: () => void;
}

export class ChannelTextureManager {
	private readonly channelsById = new Map<number, ChannelTexState>();
	private readonly keyboard: KeyboardState;
	private pendingLoads = 0;

	public constructor(
		private readonly getChannels: () => ChannelEntry[],
		private readonly getGl: () => WebGLRenderingContext | null,
		private readonly options: ChannelTextureManagerOptions = {},
	) {
		this.keyboard = options.keyboard ?? new KeyboardState();
	}

	/** True while an image or video channel still waits for its first decodable frame. */
	public get loading(): boolean {
		return this.pendingLoads > 0;
	}

	public bind(
		locs: ChannelUniformLocs,
		getBufferTexture: (channel: ChannelEntry) => WebGLTexture | null,
		maxChannels: number,
	): void {
		const gl = this.getGl();
		if (!gl) return;

		for (const [id, state] of this.channelsById.entries()) {
			if (id >= maxChannels) continue;

			const loc = locs.channels[id];
			if (!loc) continue;

			const unit = 8 + id;
			gl.activeTexture(gl.TEXTURE0 + unit);
			gl.bindTexture(gl.TEXTURE_2D, state.texture);
			gl.uniform1i(loc, unit);
		}

		for (const channel of this.getChannels()) {
			if (channel.type !== 'buffer' || !channel.bufferId || channel.id >= maxChannels) continue;

			const loc = locs.channels[channel.id];
			const texture = getBufferTexture(channel);
			const unit = 8 + channel.id;
			gl.activeTexture(gl.TEXTURE0 + unit);
			gl.bindTexture(gl.TEXTURE_2D, texture);
			if (loc && texture) gl.uniform1i(loc, unit);
		}
	}

	public destroy(): void {
		for (const id of Array.from(this.channelsById.keys())) {
			this.cleanup(id);
		}
	}

	public sync(): void {
		const gl = this.getGl();
		if (!gl) return;

		for (const channel of this.getChannels()) {
			if (channel.type === 'buffer') {
				this.cleanup(channel.id);
				continue;
			}

			const key = this.getStateKey(channel);
			const existing = this.channelsById.get(channel.id);
			if (existing && existing.url === key) continue;
			if (!key || !channel.type) {
				this.cleanup(channel.id);
				continue;
			}

			const filter = channel.filter ?? 'linear';
			const wrap = channel.wrap ?? 'clamp';
			const magFilter = filter === 'nearest' ? gl.NEAREST : gl.LINEAR;
			const minFilter = filter === 'nearest'
				? gl.NEAREST
				: filter === 'linear-mipmap'
					? gl.LINEAR_MIPMAP_LINEAR
					: gl.LINEAR;
			const wrapMode = wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;

			/** Only a webcam texture is reused, a slot can turn into the webcam straight from another source when a draft is discarded. */
			if (channel.type === 'webcam' && existing?.url.startsWith('webcam|')) {
				this.updateTextureParams(existing.texture, minFilter, magFilter, wrapMode);
				existing.url = key;
				existing.vflip = channel.vflip;
				continue;
			}

			this.cleanup(channel.id);
			const texture = gl.createTexture();
			if (!texture) continue;

			if (channel.type === 'image') {
				this.createImageTexture(channel, texture, minFilter, magFilter, wrapMode);
				continue;
			}

			if (channel.type === 'video') {
				this.createVideoTexture(channel, texture, minFilter, magFilter, wrapMode);
				continue;
			}

			if (channel.type === 'keyboard') {
				this.createKeyboardTexture(channel, texture);
				continue;
			}

			this.createWebcamTexture(channel, texture, minFilter, magFilter, wrapMode);
		}

		for (const id of Array.from(this.channelsById.keys())) {
			const active = this.getChannels().find((channel) => channel.id === id);
			if (!active || active.type === 'buffer' || !this.getStateKey(active)) this.cleanup(id);
		}
	}

	/** @returns true when a video, the webcam or the keyboard had a new frame. */
	public uploadLiveFrames(): boolean {
		const gl = this.getGl();
		if (!gl) return false;

		let uploaded = false;
		for (const state of this.channelsById.values()) {
			if (state.url === 'keyboard') {
				if (state.uploaded === this.keyboard.version) continue;
				this.uploadKeyboard(gl, state);
				uploaded = true;
				continue;
			}
			if (!state.videoEl || state.videoEl.readyState < 2) continue;
			if (state.videoEl.currentTime === state.uploaded) continue;
			gl.bindTexture(gl.TEXTURE_2D, state.texture);
			this.uploadPicture(gl, state.videoEl, state.vflip);
			gl.bindTexture(gl.TEXTURE_2D, null);
			state.uploaded = state.videoEl.currentTime;
			uploaded = true;
		}
		return uploaded;
	}

	public pauseVideos(): void {
		for (const state of this.channelsById.values()) {
			state.videoEl?.pause();
		}
	}

	public playVideos(): void {
		for (const state of this.channelsById.values()) {
			if (!state.videoEl) continue;
			void state.videoEl.play().catch(() => {});
		}
	}

	private cleanup(id: number): void {
		const gl = this.getGl();
		const existing = this.channelsById.get(id);
		if (!gl || !existing) return;

		gl.deleteTexture(existing.texture);
		if (existing.videoEl) {
			existing.videoEl.pause();
			existing.videoEl.src = '';
		}
		existing.stream?.getTracks().forEach((track) => track.stop());
		this.channelsById.delete(id);
	}

	private createImageTexture(
		channel: ChannelEntry,
		texture: WebGLTexture,
		minFilter: number,
		magFilter: number,
		wrapMode: number,
	): void {
		const gl = this.getGl();
		if (!gl || !channel.url) return;

		const image = new window.Image();
		image.crossOrigin = 'anonymous';
		image.onload = () => {
			const currentGl = this.getGl();
			if (!currentGl) return;
			currentGl.bindTexture(currentGl.TEXTURE_2D, texture);
			this.uploadPicture(currentGl, image, channel.vflip);
			if (channel.filter === 'linear-mipmap') currentGl.generateMipmap(currentGl.TEXTURE_2D);
			this.updateTextureParams(texture, minFilter, magFilter, wrapMode);
			this.options.onTextureLoad?.();
		};
		this.trackLoad(image, 'load');
		image.src = channel.url;
		this.initTexture(texture, minFilter, magFilter, wrapMode);
		this.channelsById.set(channel.id, {
			stream: null,
			texture,
			uploaded: -1,
			url: this.getStateKey(channel),
			vflip: channel.vflip,
			videoEl: null,
		});
	}

	/** Nearest and clamped whatever the channel says: texels are keys, and 256x3 allows nothing else in WebGL 1. */
	private createKeyboardTexture(channel: ChannelEntry, texture: WebGLTexture): void {
		const gl = this.getGl();
		if (!gl) return;

		const state: ChannelTexState = { stream: null, texture, uploaded: -1, url: this.getStateKey(channel), vflip: false, videoEl: null };
		this.channelsById.set(channel.id, state);
		this.uploadKeyboard(gl, state);
		this.updateTextureParams(texture, gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE);
	}

	private uploadKeyboard(gl: WebGLRenderingContext, state: ChannelTexState): void {
		gl.bindTexture(gl.TEXTURE_2D, state.texture);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, KEYBOARD_WIDTH, KEYBOARD_HEIGHT, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.keyboard.pixels);
		gl.bindTexture(gl.TEXTURE_2D, null);
		state.uploaded = this.keyboard.version;
	}

	/** Pictures go in from their top row while GLSL counts `y` from the bottom, so the flipped ones are those that show upright. */
	private uploadPicture(gl: WebGLRenderingContext, picture: HTMLImageElement | HTMLVideoElement, vflip = false): void {
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, vflip);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
	}

	private createVideoTexture(
		channel: ChannelEntry,
		texture: WebGLTexture,
		minFilter: number,
		magFilter: number,
		wrapMode: number,
	): void {
		if (!channel.url) return;

		const videoEl = document.createElement('video');
		videoEl.autoplay = true;
		videoEl.crossOrigin = 'anonymous';
		videoEl.loop = true;
		videoEl.muted = true;
		videoEl.playsInline = true;
		videoEl.preload = 'auto';
		this.trackLoad(videoEl, 'loadeddata');
		videoEl.src = channel.url;
		if (this.options.autoplayVideos !== false) {
			videoEl.play().catch(() => {});
		}

		this.initTexture(texture, minFilter, magFilter, wrapMode);
		this.channelsById.set(channel.id, {
			stream: null,
			texture,
			uploaded: -1,
			url: this.getStateKey(channel),
			vflip: channel.vflip,
			videoEl,
		});
	}

	private createWebcamTexture(
		channel: ChannelEntry,
		texture: WebGLTexture,
		minFilter: number,
		magFilter: number,
		wrapMode: number,
	): void {
		const videoEl = document.createElement('video');
		videoEl.autoplay = true;
		videoEl.muted = true;
		videoEl.playsInline = true;

		const state: ChannelTexState = {
			stream: null,
			texture,
			uploaded: -1,
			url: this.getStateKey(channel),
			vflip: channel.vflip,
			videoEl,
		};
		this.channelsById.set(channel.id, state);
		navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user' } })
			.then((stream) => {
				state.stream = stream;
				videoEl.srcObject = stream;
				if (this.options.autoplayVideos !== false) {
					videoEl.play().catch(() => {});
				}
			})
			.catch((error) => {
				console.error('Webcam error:', error);
				this.options.onWebcamError?.();
			});
		this.initTexture(texture, minFilter, magFilter, wrapMode);
	}

	private getStateKey(channel: ChannelEntry): string {
		if (channel.type === 'keyboard') return 'keyboard';
		const base = channel.type === 'webcam' ? 'webcam' : (channel.url ?? '');
		if (!base) return '';
		return `${base}|${channel.filter ?? 'linear'}|${channel.wrap ?? 'clamp'}|${channel.vflip ? '1' : '0'}`;
	}

	private trackLoad(element: HTMLImageElement | HTMLVideoElement, loadEvent: 'load' | 'loadeddata'): void {
		this.pendingLoads += 1;
		const controller = new AbortController();
		const settle = () => {
			this.pendingLoads -= 1;
			controller.abort();
		};
		element.addEventListener(loadEvent, settle, { signal: controller.signal });
		element.addEventListener('error', settle, { signal: controller.signal });
	}

	private initTexture(texture: WebGLTexture, minFilter: number, magFilter: number, wrapMode: number): void {
		const gl = this.getGl();
		if (!gl) return;

		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
		this.updateTextureParams(texture, minFilter, magFilter, wrapMode);
	}

	private updateTextureParams(texture: WebGLTexture, minFilter: number, magFilter: number, wrapMode: number): void {
		const gl = this.getGl();
		if (!gl) return;

		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magFilter);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
		gl.bindTexture(gl.TEXTURE_2D, null);
	}
}
