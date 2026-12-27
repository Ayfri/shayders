import { VERTEX_CODE } from './gl-utils.js';
import { isEs3Source } from './shader-source.js';

const ES3_VERTEX_CODE = `#version 300 es
${VERTEX_CODE.replace('attribute', 'in')}`;

export type CompileResult = { error: string; program: null } | { error: ''; program: WebGLProgram };

interface PendingCompile {
	fragment: WebGLShader;
	program: WebGLProgram;
	resolve: (result: CompileResult) => void;
}

/**
 * Compiles fragment programs without stalling the page when `KHR_parallel_shader_compile` is available (ANGLE compiles HLSL
 * on a worker thread), any status query before `COMPLETION_STATUS_KHR` reports done would block until the driver finishes.
 */
export class ProgramCompiler {
	private readonly parallel: KHR_parallel_shader_compile | null;
	private readonly pending = new Set<PendingCompile>();
	/** Both shaders of a program must use the same GLSL version, so each version has its vertex shader. */
	private readonly vertexShaders = new Map<string, WebGLShader>();

	public constructor(private readonly gl: WebGLRenderingContext) {
		this.parallel = gl.getExtension('KHR_parallel_shader_compile');
	}

	public compile(source: string): Promise<CompileResult> {
		const { gl } = this;
		const { promise, resolve } = Promise.withResolvers<CompileResult>();
		const vertex = this.vertexShader(isEs3Source(source) ? ES3_VERTEX_CODE : VERTEX_CODE);
		const fragment = gl.createShader(gl.FRAGMENT_SHADER);
		const program = gl.createProgram();
		if (!vertex || !fragment || !program) {
			resolve({ error: 'WebGL could not allocate a shader program', program: null });
			return promise;
		}

		gl.shaderSource(fragment, source);
		gl.compileShader(fragment);
		gl.attachShader(program, vertex);
		gl.attachShader(program, fragment);
		gl.linkProgram(program);
		this.pending.add({ fragment, program, resolve });
		if (!this.parallel) this.poll();
		return promise;
	}

	/** Settles every finished compile, meant to run once per frame. */
	public poll(): void {
		const { gl } = this;
		for (const job of this.pending) {
			if (this.parallel && !gl.getProgramParameter(job.program, this.parallel.COMPLETION_STATUS_KHR)) continue;
			this.pending.delete(job);
			if (gl.getProgramParameter(job.program, gl.LINK_STATUS)) {
				gl.deleteShader(job.fragment);
				job.resolve({ error: '', program: job.program });
				continue;
			}
			const error = (gl.getShaderInfoLog(job.fragment) || gl.getProgramInfoLog(job.program) || 'Unknown error').trim();
			gl.deleteShader(job.fragment);
			gl.deleteProgram(job.program);
			job.resolve({ error, program: null });
		}
	}

	/** Pending promises never settle after this, their callers are torn down with the context. */
	public destroy(): void {
		for (const job of this.pending) {
			this.gl.deleteShader(job.fragment);
			this.gl.deleteProgram(job.program);
		}
		this.pending.clear();
		for (const shader of this.vertexShaders.values()) this.gl.deleteShader(shader);
		this.vertexShaders.clear();
	}

	private vertexShader(code: string): WebGLShader | null {
		const cached = this.vertexShaders.get(code);
		if (cached) return cached;
		const shader = this.gl.createShader(this.gl.VERTEX_SHADER);
		if (!shader) return null;
		this.gl.shaderSource(shader, code);
		this.gl.compileShader(shader);
		this.vertexShaders.set(code, shader);
		return shader;
	}
}
