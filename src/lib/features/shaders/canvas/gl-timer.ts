import type { FrameStats } from './frame-stats.js';

/** `EXT_disjoint_timer_query_webgl2`, which the DOM types don't describe. */
interface TimerExtension {
	GPU_DISJOINT_EXT: number;
	TIME_ELAPSED_EXT: number;
}

/** `EXT_disjoint_timer_query`, the WebGL 1 one, which brings its own query functions. */
interface Es2TimerExtension extends TimerExtension {
	QUERY_RESULT_AVAILABLE_EXT: number;
	QUERY_RESULT_EXT: number;
	beginQueryEXT(target: number, query: WebGLQuery): void;
	createQueryEXT(): WebGLQuery | null;
	deleteQueryEXT(query: WebGLQuery): void;
	endQueryEXT(target: number): void;
	getQueryObjectEXT(query: WebGLQuery, pname: number): number;
}

interface QueryApi {
	begin(query: WebGLQuery): void;
	create(): WebGLQuery | null;
	delete(query: WebGLQuery): void;
	/** Whether something disturbed the GPU clock since the last call, which spoils the results read now. */
	disjoint(): boolean;
	end(): void;
	/** @returns nanoseconds, null while the GPU hasn't finished. */
	result(query: WebGLQuery): number | null;
}

/** Past this many unread queries the GPU is far behind, further passes go untimed. */
const MAX_PENDING = 64;

function queryApi(gl: WebGLRenderingContext): QueryApi | null {
	if (gl instanceof WebGL2RenderingContext) {
		const timer: TimerExtension | null = gl.getExtension('EXT_disjoint_timer_query_webgl2');
		return timer && {
			begin: (query) => gl.beginQuery(timer.TIME_ELAPSED_EXT, query),
			create: () => gl.createQuery(),
			delete: (query) => gl.deleteQuery(query),
			disjoint: () => gl.getParameter(timer.GPU_DISJOINT_EXT),
			end: () => gl.endQuery(timer.TIME_ELAPSED_EXT),
			result: (query) => (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) ? gl.getQueryParameter(query, gl.QUERY_RESULT) : null),
		};
	}
	const timer: Es2TimerExtension | null = gl.getExtension('EXT_disjoint_timer_query');
	return timer && {
		begin: (query) => timer.beginQueryEXT(timer.TIME_ELAPSED_EXT, query),
		create: () => timer.createQueryEXT(),
		delete: (query) => timer.deleteQueryEXT(query),
		disjoint: () => gl.getParameter(timer.GPU_DISJOINT_EXT),
		end: () => timer.endQueryEXT(timer.TIME_ELAPSED_EXT),
		result: (query) => (timer.getQueryObjectEXT(query, timer.QUERY_RESULT_AVAILABLE_EXT) ? timer.getQueryObjectEXT(query, timer.QUERY_RESULT_EXT) : null),
	};
}

/** Times each WebGL pass on the GPU, the results come back a few frames after the draw. */
export class GlPassTimer {
	private active = false;
	private readonly free: WebGLQuery[] = [];
	private readonly pending: { id: string; query: WebGLQuery }[] = [];

	private constructor(private readonly api: QueryApi, private readonly stats: FrameStats) {}

	/** @returns null when the browser has no GPU timer. */
	public static create(gl: WebGLRenderingContext, stats: FrameStats): GlPassTimer | null {
		const api = queryApi(gl);
		return api && new GlPassTimer(api, stats);
	}

	public begin(id: string): void {
		if (this.pending.length >= MAX_PENDING) return;
		const query = this.free.pop() ?? this.api.create();
		if (!query) return;
		this.api.begin(query);
		this.pending.push({ id, query });
		this.active = true;
	}

	public end(): void {
		if (this.active) this.api.end();
		this.active = false;
	}

	/** Hands the finished times to the statistics, queries finish in the order they were made. */
	public collect(): void {
		if (this.pending.length === 0) return;
		const disjoint = this.api.disjoint();
		let done = 0;
		for (const { id, query } of this.pending) {
			const nanoseconds = this.api.result(query);
			if (nanoseconds === null) break;
			done += 1;
			this.free.push(query);
			if (!disjoint) this.stats.addPassTime(id, nanoseconds / 1e6);
		}
		this.pending.splice(0, done);
	}

	public destroy(): void {
		for (const query of [...this.free, ...this.pending.map(({ query }) => query)]) this.api.delete(query);
		this.free.length = 0;
		this.pending.length = 0;
	}
}
