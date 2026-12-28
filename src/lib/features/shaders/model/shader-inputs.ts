/** State of the inputs both canvas runtimes feed to shaders. */

export const KEYBOARD_WIDTH = 256;
export const KEYBOARD_HEIGHT = 3;

/**
 * Shadertoy's keyboard texture: one column per `event.keyCode`. Row 0 is 255 while the key is held, row 1 for one frame after a press,
 * row 2 flips on every press.
 */
export class KeyboardState {
	/** RGBA bytes of the texture, row 0 first. */
	public readonly pixels = new Uint8Array(KEYBOARD_WIDTH * KEYBOARD_HEIGHT * 4).map((_, index) => (index % 4 === 3 ? 255 : 0));
	/** Changes with `pixels`, textures upload them again when it does. */
	public version = 0;
	private pressed = false;

	/** @param repeat The system repeats a key held down, which isn't a new press. */
	public keyDown(code: number, repeat: boolean): void {
		if (repeat) return;
		this.write(0, code, 255);
		this.write(1, code, 255);
		this.write(2, code, this.pixels[2 * KEYBOARD_WIDTH * 4 + code * 4] ^ 255);
		this.pressed = true;
		this.version += 1;
	}

	public keyUp(code: number): void {
		this.write(0, code, 0);
		this.version += 1;
	}

	/** Releases every held key, the canvas gets no `keyup` once it loses the focus. */
	public releaseAll(): void {
		this.clearRow(0);
	}

	/** Call after drawing a frame, the presses it showed are over. */
	public endFrame(): void {
		if (!this.pressed) return;
		this.pressed = false;
		this.clearRow(1);
	}

	private clearRow(row: number): void {
		for (let code = 0; code < KEYBOARD_WIDTH; code += 1) this.write(row, code, 0);
		this.version += 1;
	}

	private write(row: number, code: number, value: number): void {
		const start = (row * KEYBOARD_WIDTH + code) * 4;
		this.pixels.fill(value, start, start + 3);
	}
}

/** Shadertoy's `iMouse`. Positions go from 0 to 1 in the coordinates of the runtime that feeds it, so they survive a resize. */
export class MouseDrag {
	/** Pressed since the last drawn frame, apart from `held` so a click released before that frame still shows. */
	private clicked = false;
	private held = false;
	private pressX = 0;
	private pressY = 0;
	private x = 0;
	private y = 0;

	public press(x: number, y: number): void {
		this.x = this.pressX = x;
		this.y = this.pressY = y;
		this.clicked = this.held = true;
	}

	public move(x: number, y: number): void {
		if (!this.held) return;
		this.x = x;
		this.y = y;
	}

	public release(): void {
		this.held = false;
	}

	/** Pointer position, then the last press with `z` positive while held and `w` positive on its first frame only. */
	public uniform(width: number, height: number): [number, number, number, number] {
		return [this.x * width, this.y * height, (this.held ? 1 : -1) * this.pressX * width, (this.clicked ? 1 : -1) * this.pressY * height];
	}

	/** Call after drawing a frame. @returns true when it showed a press, a still picture needs one more frame to turn `w` negative. */
	public endFrame(): boolean {
		const { clicked } = this;
		this.clicked = false;
		return clicked;
	}
}

/** `uDate`: year, month from 1, day, seconds since midnight with milliseconds. */
export function dateUniform(date: Date): [number, number, number, number] {
	const seconds = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
	return [date.getFullYear(), date.getMonth() + 1, date.getDate(), seconds];
}
