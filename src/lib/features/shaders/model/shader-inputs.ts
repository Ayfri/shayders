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

/**
 * `uMouseMove`: how far the mouse went while captured, in CSS pixels with y down like the DOM, and its left and right buttons.
 * `uMouseWheel`: how far the wheel turned, in notches with up positive.
 */
export class MouseMovement {
	/** The next frame would show other values than the last one did. */
	public changed = false;
	public wheel = 0;
	/** One bit per `event.button`. `clicked` collects the presses since the last drawn frame, so a shorter click still shows. */
	private clicked = 0;
	private held = 0;
	/** Length of the last movement, to tell a jump from a fast gesture. */
	private speed = 0;
	private x = 0;
	private y = 0;

	/**
	 * One report of a captured mouse. Chrome and Edge on Windows now and then make up a huge one, mostly right after the capture and
	 * with fast polling mice. A real flick builds up over several reports, so only a jump of 300 pixels out of calm is dropped.
	 */
	public move(x: number, y: number): void {
		const length = Math.hypot(x, y);
		const jumped = length > 300 && length > 8 * this.speed;
		this.speed = length;
		if (!jumped) this.add(x, y);
	}

	/** Movement that is taken as it is, like a finger's. */
	public add(x: number, y: number): void {
		this.x += x;
		this.y += y;
		this.changed = true;
	}

	/** A few notches at most per event, a free-spinning wheel or a system set to fast scrolling would jump past everything. */
	public scroll(notches: number): void {
		this.wheel += Math.max(-3, Math.min(3, notches));
		this.changed = true;
	}

	public press(button: number): void {
		this.clicked |= 1 << button;
		this.held |= 1 << button;
		this.changed = true;
	}

	public release(button: number): void {
		this.held &= ~(1 << button);
		this.changed = true;
	}

	/** The canvas gets no `mouseup` once it loses the mouse. */
	public releaseAll(): void {
		this.held = this.speed = 0;
		this.changed = true;
	}

	/** Starts the movement and the wheel over, along with the clock. */
	public reset(): void {
		this.x = this.y = this.wheel = 0;
		this.changed = true;
	}

	/** @param yAxis 1 when y grows down like in WGSL, -1 when it grows up like in GLSL. */
	public uniform(yAxis: 1 | -1): [number, number, number, number] {
		const down = this.held | this.clicked;
		return [this.x, this.y * yAxis, down & 1, (down >> 2) & 1];
	}

	/** Call after drawing a frame. */
	public endFrame(): void {
		/** A click shorter than the frame showed as held, a still picture needs one more to show it released. */
		this.changed = (this.clicked & ~this.held) !== 0;
		this.clicked = 0;
	}
}

/** `uDate`: year, month from 1, day, seconds since midnight with milliseconds. */
export function dateUniform(date: Date): [number, number, number, number] {
	const seconds = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
	return [date.getFullYear(), date.getMonth() + 1, date.getDate(), seconds];
}
