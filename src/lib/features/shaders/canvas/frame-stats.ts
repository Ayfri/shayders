/** Frames older than this leave the numbers: long enough to still read them after a hiccup, short enough to follow an edit. */
export const HISTORY_MS = 5000;
/** The compact counter averages this much. */
const RECENT_MS = 1000;
/** Room for `HISTORY_MS` on a 240 Hz screen. */
const CAPACITY = 1200;
/** Chromium rounds GPU timestamps to 0.1 ms, a light pass only reads right averaged over many frames. */
const PASS_SAMPLES = 60;
/** A few late frames are the system, this many within `HISTORY_MS` is the shader or the page. */
const MIN_STUTTERS = 4;
/** Rates screens are sold with, the gaps between frames are only measured to 0.1 ms or so. */
const COMMON_RATES = [50, 60, 72, 75, 90, 100, 120, 144, 165, 180, 200, 240, 360];

export type Grade = 'good' | 'uneven' | 'slow';

export type Diagnosis =
	| { kind: 'gpu'; ms: number; pass: string; share: number }
	| { kind: 'screen'; hz: number }
	| { kind: 'processor' | 'unclear'; gpuMs: number }
	| { kind: 'uneven'; stutters: number }
	| { kind: 'measuring' | 'noScreenRate' | 'noTimer' | 'still' };

export interface PassTime {
	id: string;
	/** Average GPU time of a frame. */
	ms: number;
}

export interface FrameSummary {
	average: number | null;
	diagnosis: Diagnosis;
	/** Over the last second, null before the first frames are measured. */
	fps: number | null;
	/** null when the picture only redraws on a change: the pace is the change's, not the shader's. */
	grade: Grade | null;
	/** No picture was drawn lately. */
	idle: boolean;
	/** Costliest first. */
	passes: PassTime[];
	screenHz: number | null;
	/** Average fps of the slowest 1% of the frames. */
	slowest: number | null;
	stutters: number;
}

/**
 * The screen refresh rate, read from the gaps between animation frames. A gap is one refresh or several, so even a heavy page shows
 * the single ones now and then: the shortest gap that keeps coming back is the screen's.
 */
export class ScreenRate {
	private readonly gaps = new Float32Array(32);
	private count = 0;
	private shortest = Infinity;

	public add(gap: number): void {
		this.gaps[this.count++] = gap;
		if (this.count < this.gaps.length) return;
		this.count = 0;
		this.gaps.sort();
		/** Not the very shortest, one odd gap must not set the rate. The average of the gaps close to it evens out the jitter. */
		const recurring = this.gaps[3];
		/**
		 * Browsers that time frames to 1 ms split one refresh in two values, like 2 and 3 ms at 360 Hz. A wider share of the short gap
		 * would take in the late frames of a busy page: at 1.5 times, a 180 Hz screen read as low as 154 Hz.
		 */
		const longest = Math.max(recurring * 1.2, recurring + 1);
		let total = 0;
		let close = 0;
		for (const gap of this.gaps) {
			if (gap < recurring * 0.8 || gap > longest) continue;
			total += gap;
			close += 1;
		}
		this.shortest = Math.min(this.shortest, total / close);
	}

	/** Watches a few frames of its own, as soon as the page is there and before a shader weighs on it. */
	public sample(): void {
		let frames = 64;
		let previous = 0;
		const step = (time: number): void => {
			if (previous > 0) this.add(time - previous);
			previous = time;
			if (frames-- > 0) requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}

	/** null until frames came often enough to tell: under 48 a second it is more likely a heavy page than the screen. */
	public get hz(): number | null {
		const measured = 1000 / this.shortest;
		if (measured < 48) return null;
		return COMMON_RATES.find((rate) => Math.abs(measured - rate) <= rate * 0.02) ?? Math.round(measured);
	}

	public reset(): void {
		this.count = 0;
		this.shortest = Infinity;
	}
}

/** Shared by every canvas, and learned while a shader still compiles, before it has any chance to slow the page down. */
const sharedScreen = new ScreenRate();
/** When the tab was last hidden or shown, the gap around it isn't a stutter. */
let visibilityChange = 0;

if (typeof document !== 'undefined') {
	sharedScreen.sample();
	document.addEventListener('visibilitychange', () => (visibilityChange = performance.now()));
	/** Chromium tells when the window moves to another screen, the DOM types don't know `Screen` sends events. */
	(screen as Screen & Partial<EventTarget>).addEventListener?.('change', () => {
		sharedScreen.reset();
		sharedScreen.sample();
	});
}

/** Averages the last GPU times of one pass. */
class PassSamples {
	private readonly values = new Float32Array(PASS_SAMPLES);
	private next = 0;
	public size = 0;

	public add(ms: number): void {
		this.values[this.next] = ms;
		this.next = (this.next + 1) % PASS_SAMPLES;
		this.size = Math.min(this.size + 1, PASS_SAMPLES);
	}

	public get mean(): number {
		let total = 0;
		for (let index = 0; index < this.size; index += 1) total += this.values[index];
		return total / this.size;
	}
}

/**
 * Frame times and GPU pass times of one canvas, fed by its runtime. `record` runs on every animation frame and allocates nothing,
 * the numbers are only worked out when `summary` is asked.
 */
export class FrameStats {
	/** Whether the runtime found GPU timers, null until it looked. */
	public gpuTimers: boolean | null = null;
	private gpuTiming = false;
	/** The picture changes on its own, so its frame rate says how fast the shader is. */
	private animated = false;
	private readonly times = new Float64Array(CAPACITY);
	private readonly durations = new Float32Array(CAPACITY);
	private readonly sorted = new Float32Array(CAPACITY);
	private next = 0;
	private size = 0;
	private lastFrame = 0;
	private lastDraw = 0;
	private lastDuration = 0;
	private readonly passes = new Map<string, PassSamples>();

	public constructor(private readonly screen = sharedScreen) {}

	/** Set while the panel is open, the runtimes only time the GPU then. */
	public get timing(): boolean {
		return this.gpuTiming;
	}

	public set timing(value: boolean) {
		this.gpuTiming = value;
		if (!value) this.passes.clear();
	}

	/**
	 * @param time the one `requestAnimationFrame` gives.
	 * @param drawn whether the picture was drawn in this frame.
	 */
	public record(time: number, drawn: boolean, animated: boolean): void {
		if (this.lastFrame > visibilityChange) this.screen.add(time - this.lastFrame);
		this.lastFrame = time;
		this.animated = animated;
		if (!drawn) return;

		const duration = time - this.lastDraw;
		/** A still picture redrawn now and then has long pauses that aren't slow frames. */
		if (this.lastDraw > visibilityChange && duration < (animated ? 2000 : 250)) {
			this.times[this.next] = time;
			this.durations[this.next] = duration;
			this.next = (this.next + 1) % CAPACITY;
			this.size = Math.min(this.size + 1, CAPACITY);
			this.lastDuration = duration;
		}
		this.lastDraw = time;
	}

	public addPassTime(id: string, ms: number): void {
		if (!this.gpuTiming) return;
		let samples = this.passes.get(id);
		if (!samples) this.passes.set(id, (samples = new PassSamples()));
		samples.add(ms);
	}

	public removePass(id: string): void {
		this.passes.delete(id);
	}

	/** Forgets the measures, a restart or a new canvas size makes another workload. */
	public clear(): void {
		this.next = 0;
		this.size = 0;
		this.passes.clear();
	}

	/** The canvas is gone, the next one has drawn nothing yet and may have other GPU timers. */
	public reset(): void {
		this.clear();
		this.lastFrame = this.lastDraw = 0;
		this.gpuTimers = null;
	}

	/** Frames of the last seconds, newest first, as `[ms ago, ms taken]`. */
	public history(now: number): [age: number, duration: number][] {
		const frames: [number, number][] = [];
		for (let back = 1; back <= this.size; back += 1) {
			const index = (this.next - back + CAPACITY) % CAPACITY;
			if (now - this.times[index] > HISTORY_MS) break;
			frames.push([now - this.times[index], this.durations[index]]);
		}
		return frames;
	}

	public summary(now: number): FrameSummary {
		let count = 0;
		let total = 0;
		let recent = 0;
		let recentTotal = 0;
		for (let back = 1; back <= this.size; back += 1) {
			const index = (this.next - back + CAPACITY) % CAPACITY;
			const age = now - this.times[index];
			if (age > HISTORY_MS) break;
			const duration = this.durations[index];
			this.sorted[count++] = duration;
			total += duration;
			if (age <= RECENT_MS) {
				recent += 1;
				recentTotal += duration;
			}
		}
		const sorted = this.sorted.subarray(0, count).sort();
		const median = sorted[count >> 1] ?? 0;
		/** Late enough to be seen: on a fast screen a single missed refresh of a few ms isn't. */
		const lateAbove = Math.max(median * 1.5, median + 8);
		let stutters = 0;
		while (stutters < count && sorted[count - 1 - stutters] > lateAbove) stutters += 1;
		const worst = Math.ceil(count / 100);
		let worstTotal = 0;
		for (let index = count - worst; index < count; index += 1) worstTotal += sorted[index];

		const screenHz = this.screen.hz;
		const average = count > 0 ? (count * 1000) / total : null;
		/** A shader slower than one frame a second has nothing recent, its last frame stands for it. */
		const fps = recent > 0 ? (recent * 1000) / recentTotal : average && 1000 / this.lastDuration;
		/** A good average for this screen: late frames stand out on it, under it what limits the pace matters more. */
		const goodAbove = screenHz ? screenHz * 0.75 : 45;
		/** Fast screens don't make a pace the eye finds fluid slow, 100 fps of 144 is fine. */
		const slowBelow = Math.min(goodAbove, 55);
		const irregular = stutters >= MIN_STUTTERS;
		const passes = [...this.passes]
			.filter(([, samples]) => samples.size >= 10)
			.map(([id, samples]) => ({ id, ms: samples.mean }))
			.sort((a, b) => b.ms - a.ms);

		return {
			average,
			diagnosis: this.diagnose(count, total, irregular && average !== null && average >= goodAbove ? stutters : 0, passes, screenHz),
			fps,
			grade: !this.animated || fps === null ? null : fps < slowBelow ? 'slow' : irregular ? 'uneven' : 'good',
			/**
			 * Before the first picture nothing is still, it is on its way. A still picture takes a steady stream of redraws to have a
			 * pace, like under a moving mouse: two of them close together say nothing.
			 */
			idle: this.lastDraw > 0 && (now - this.lastDraw > Math.max(600, this.lastDuration * 2) || (!this.animated && recent < 10)),
			passes,
			screenHz,
			slowest: count > 0 ? (worst * 1000) / worstTotal : null,
			stutters,
		};
	}

	/** @param stutters 0 unless the pace is uneven. */
	private diagnose(count: number, total: number, stutters: number, passes: PassTime[], screenHz: number | null): Diagnosis {
		/** Until the first picture, the runtime can't tell whether it moves. */
		if (this.lastDraw === 0) return { kind: 'measuring' };
		if (!this.animated) return { kind: 'still' };
		if (count < 10 || total < 1000) return { kind: 'measuring' };
		if (stutters > 0) return { kind: 'uneven', stutters };
		if (this.gpuTiming && this.gpuTimers !== false && passes.length === 0) return { kind: 'measuring' };

		const frameMs = total / count;
		const gpuMs = passes.length > 0 ? passes.reduce((sum, { ms }) => sum + ms, 0) : null;
		const onTime = screenHz !== null && 1000 / frameMs >= screenHz * 0.9;
		/**
		 * The graphics card is the limit when its work fills a screen refresh and explains most of the frame. A frame on time needs
		 * it nearly full, and without the screen rate only the share of the frame is left to judge.
		 */
		const gpuFull = gpuMs !== null && (screenHz === null
			? gpuMs >= frameMs * 0.8
			: gpuMs >= frameMs * 0.6 && gpuMs >= (1000 / screenHz) * (onTime ? 0.95 : 0.85));
		if (gpuFull) return { kind: 'gpu', ms: gpuMs, pass: passes[0].id, share: passes[0].ms / gpuMs };
		if (screenHz === null) return { kind: 'noScreenRate' };
		/** Without GPU times, a rate under 55 could as well be a heavy shader as the screen. */
		if (onTime) return gpuMs !== null || screenHz >= 55 ? { kind: 'screen', hz: screenHz } : { kind: 'noScreenRate' };
		if (gpuMs === null) return { kind: 'noTimer' };
		return { kind: gpuMs < (1000 / screenHz) * 0.6 ? 'processor' : 'unclear', gpuMs };
	}
}
