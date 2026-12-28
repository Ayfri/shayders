const SHARED_KEYWORDS: readonly string[] = [
	'const', 'uniform',
	'break', 'continue', 'do', 'for', 'while',
	'if', 'else', 'in', 'out', 'inout',
	'true', 'false',
	'lowp', 'mediump', 'highp', 'precision', 'invariant',
	'discard', 'return', 'struct',
];
const ES1_KEYWORDS = [...SHARED_KEYWORDS, 'attribute', 'varying'];
const ES3_KEYWORDS = [...SHARED_KEYWORDS, 'switch', 'case', 'default', 'layout', 'flat', 'smooth', 'centroid'];

/** Keywords completion offers in GLSL ES 3.00 (WebGL 2) or 1.00 (WebGL 1). */
export function glslKeywords(es3: boolean): readonly string[] {
	return es3 ? ES3_KEYWORDS : ES1_KEYWORDS;
}

export const GLSL_PREPROCESSOR: readonly string[] = [
	'#version 300 es',
	'#define', '#undef',
	'#if', '#ifdef', '#ifndef', '#else', '#elif', '#endif',
	'#extension', '#pragma', '#line', '#error',
];

const ES3_KEYWORD = 'Only exists in WebGL 2 shaders, WebGL 1 rejects it. Start the shader with `#version 300 es` to use it.';

/** Hover docs for keywords in WebGL 1 fragment shaders (the precision ranges are the GLSL ES 1.00 minimums, section 4.5.2). */
const KEYWORD_DOCS: Readonly<Record<string, string>> = {
	attribute: 'Per-vertex input, vertex shaders only.',
	break: 'Leaves the innermost loop.',
	case: ES3_KEYWORD,
	centroid: ES3_KEYWORD,
	const: 'Value that never changes, set once when declared. Constants can size arrays and limit loops.',
	continue: 'Skips to the next iteration of the innermost loop.',
	default: ES3_KEYWORD,
	discard: 'Throws the current pixel away, nothing gets written for it.',
	do: 'WebGL 1 only accepts `for` loops, write `for (int i = 0; i < MAX; i++) { …; if (done) break; }` instead.',
	else: 'Runs when the `if` condition is false.',
	false: 'Boolean value.',
	flat: ES3_KEYWORD,
	for: 'WebGL 1 only accepts simple loops: one `int` or `float` counter, a fixed start, a comparison with a constant and a fixed step, like `for (int i = 0; i < 64; i++)`. Use `break` to stop early.',
	highp: 'High precision, real 32-bit floats on almost every GPU. Use it for time, positions and random hashes.',
	if: 'Runs the next statement when the condition is true. On GPUs both sides often run anyway, `mix` or `step` can be faster for small choices.',
	in: 'Default for parameters: the function gets a copy of the value.',
	inout: 'The function gets the value and its changes are copied back to the caller.',
	invariant: 'Makes an output give exactly the same result in every shader, only useful in vertex shaders.',
	layout: ES3_KEYWORD,
	lowp: 'Low precision: values from -2 to 2 in steps of 1/256. Fine for colors, too rough for positions.',
	mediump: 'Medium precision: values up to ±16384 with about 3 correct digits. On phones `uTime` and pixel positions get choppy with it, so `precision mediump float;` runs as `highp` here.',
	out: 'The function writes this parameter and the value is copied back to the caller. Until then it holds garbage.',
	precision: 'Sets the default precision of a type: `precision highp float;`. WebGL 1 fragment shaders need this line before using any float.',
	return: 'Leaves the function, with a value unless it returns `void`.',
	smooth: ES3_KEYWORD,
	struct: 'Groups values into a new type: `struct Hit { float d; vec3 color; };`, its name also builds one: `Hit(1.0, vec3(0.0))`.',
	switch: ES3_KEYWORD,
	true: 'Boolean value.',
	uniform: 'Value given by the app, the same for every pixel of a frame. Shayders fills its own uniforms (`uTime`, `uResolution`, …) every frame.',
	varying: 'Value sent by the vertex shader, Shayders\' vertex shader sends none.',
	while: 'WebGL 1 only accepts `for` loops, write `for (int i = 0; i < MAX; i++) { if (!condition) break; … }` instead.',
};

const SHADER_INPUT = 'Per-vertex value blended across the triangle, Shayders\' vertex shader sends none.';

/** Keywords GLSL ES 3.00 adds, drops or relaxes. */
const ES3_KEYWORD_DOCS: Readonly<Record<string, string>> = {
	attribute: 'WebGL 2 shaders write `in` instead, in vertex shaders only.',
	case: 'One branch of a `switch`. Without a `break`, the next branch runs too.',
	centroid: 'Keeps a value sent by the vertex shader inside the triangle on its edges. Shayders\' vertex shader sends none.',
	default: 'Branch of a `switch` that runs when no `case` matches.',
	do: 'Runs the block, then again as long as the condition is true: `do { … } while (condition);`.',
	flat: 'Value sent by the vertex shader without blending it across the triangle. Shayders\' vertex shader sends none.',
	for: 'Loop with any start, condition and step. A loop that never ends freezes the page, so keep a fixed maximum.',
	in: `On a parameter it is the default: the function gets a copy of the value. On a global: ${SHADER_INPUT[0].toLowerCase()}${SHADER_INPUT.slice(1)}`,
	layout: 'Sets where an output goes: `layout(location = 0) out vec4 outColor;`. A single output doesn\'t need it.',
	out: 'On a global, the color this shader writes: `out vec4 outColor;`, which replaces `gl_FragColor`. On a parameter, the function writes it and the value is copied back to the caller.',
	precision: 'Sets the default precision of a type: `precision highp float;`. Fragment shaders need this line before using any float. Integers are `mediump` until you write `precision highp int;`, which bit operations need on phones.',
	smooth: 'Blends a value sent by the vertex shader across the triangle, already the default. Shayders\' vertex shader sends none.',
	switch: 'Picks a branch from an integer: `switch (mode) { case 0: …; break; default: …; }`.',
	varying: 'WebGL 2 shaders write `in` instead.',
	while: 'Loops as long as the condition is true. A loop that never ends freezes the page, so keep a fixed maximum.',
};

/** Hover text of a keyword, undefined for any other word. */
export function keywordDoc(name: string, es3: boolean): string | undefined {
	return (es3 ? ES3_KEYWORD_DOCS[name] : undefined) ?? KEYWORD_DOCS[name];
}

const PREPROCESSOR_DOCS: Readonly<Record<string, string>> = {
	define: 'Defines a macro, object-like (`#define PI 3.14159`) or function-like (`#define SAT(x) clamp(x, 0.0, 1.0)`).',
	elif: 'Else-if branch of a conditional block.',
	else: 'Else branch of a conditional block.',
	endif: 'Closes a conditional block.',
	error: 'Stops compilation with a message.',
	extension: 'Turns on a WebGL 1 extension when the GPU supports it: `GL_OES_standard_derivatives` (`dFdx`, `dFdy`, `fwidth`), `GL_EXT_shader_texture_lod` (`texture2DLodEXT`, `texture2DGradEXT`, …), `GL_EXT_frag_depth` (`gl_FragDepthEXT`).',
	if: 'Compiles the block when the constant expression is non-zero: `#if __VERSION__ == 100`.',
	ifdef: 'Compiles the block when the macro is defined.',
	ifndef: 'Compiles the block when the macro is not defined.',
	line: 'Changes the line number reported in compiler errors.',
	pragma: 'Compiler hint such as `#pragma optimize(off)`, unknown ones are ignored.',
	undef: 'Removes a macro definition.',
	version: '`#version 300 es` runs this buffer on WebGL 2: integers and bit operations, `texelFetch`, `while` and `switch`, arrays with initial values. In the Common buffer it switches every pass. Without it the shader runs on WebGL 1.',
};

const ES3_PREPROCESSOR_DOCS: Readonly<Record<string, string>> = {
	extension: 'Turns on an extension when the GPU supports it. The WebGL 1 ones (`GL_OES_standard_derivatives`, `GL_EXT_shader_texture_lod`, `GL_EXT_frag_depth`) are built into WebGL 2 and don\'t need this line.',
	if: 'Compiles the block when the constant expression is non-zero: `#if __VERSION__ == 300`.',
};

/** Hover text of the directive `#name`. */
export function preprocessorDoc(name: string, es3: boolean): string | undefined {
	return (es3 ? ES3_PREPROCESSOR_DOCS[name] : undefined) ?? PREPROCESSOR_DOCS[name];
}

/** Macros every GLSL ES compiler defines. */
export const PREDEFINED_MACRO_DOCS: Readonly<Record<string, string>> = {
	__FILE__: 'Source string number, always 0 in WebGL.',
	__LINE__: 'Current line number.',
	__VERSION__: 'GLSL version, `100` in WebGL 1 and `300` in WebGL 2.',
	GL_ES: 'Defined to 1 in every GLSL ES shader.',
	GL_FRAGMENT_PRECISION_HIGH: 'Defined to 1 when fragment shaders support `highp`.',
};

/** These are looked up with words typed in the shader: without a prototype, `constructor` and `toString` have no documentation. */
for (const table of [KEYWORD_DOCS, ES3_KEYWORD_DOCS, PREPROCESSOR_DOCS, ES3_PREPROCESSOR_DOCS, PREDEFINED_MACRO_DOCS]) Object.setPrototypeOf(table, null);
