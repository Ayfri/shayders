/** Words of the WGSL editor's draft of December 21, 2026 (gpuweb/gpuweb@865201d), documented for fragment and compute shaders. */

export const CONTROL_KEYWORDS = ['break', 'case', 'continue', 'continuing', 'default', 'discard', 'else', 'for', 'if', 'loop', 'return', 'switch', 'while'] as const;

export const KEYWORD_DOCS: Readonly<Record<string, string>> = {
	alias: 'Gives a type another name: `alias Color = vec4f;`.',
	break: 'Leaves the innermost loop or `switch`.',
	case: 'Branch of a `switch`, it never falls through to the next one: `case 1, 2: { … }`.',
	const: 'Value computed when the shader compiles: `const TAU = 6.2831853;`.',
	const_assert: 'Stops compilation when a constant condition is false: `const_assert SIZE > 0;`.',
	continue: 'Skips to the next iteration of the innermost loop.',
	continuing: 'Block of a `loop` that runs at the end of every iteration, even after a `continue`.',
	default: 'Branch of a `switch` taken when no `case` matches, every `switch` needs one.',
	diagnostic: 'Changes how the compiler reports a rule: `diagnostic(off, derivative_uniformity);`.',
	discard: 'Throws the current pixel away, nothing gets written for it. Fragment shaders only.',
	else: 'Runs when the `if` condition is false.',
	enable: 'Turns on an optional GPU feature, before any other code: `enable f16;`.',
	false: 'Boolean value.',
	fn: 'Declares a function: `fn wave(x: f32) -> f32 { return sin(x); }`.',
	for: 'Loop with a counter: `for (var i = 0; i < 8; i++) { … }`.',
	if: 'Runs a block when the condition is true. The braces are required, the parentheses are not.',
	let: 'Names a value that never changes: `let uv = pos.xy / uResolution;`.',
	loop: 'Loop that only stops with `break`.',
	override: 'Constant the app can set when it builds the pipeline. Shayders sets none, so it needs a default value.',
	requires: 'States that the shader needs a WGSL language feature, before any other code: `requires pointer_composite_access;`.',
	return: 'Leaves the function, with a value when it has a return type.',
	struct: 'Groups values into a new type: `struct Ray { origin: vec3f, dir: vec3f }`.',
	switch: 'Picks a branch from an integer.',
	true: 'Boolean value.',
	var: 'Variable that can change: `var color = vec3f(0);`. Outside functions it needs an address space, like `var<private>`.',
	while: 'Loop that runs while the condition is true.',
};

const VECTOR_COMPONENTS = { f: 'f32', h: 'f16', i: 'i32', u: 'u32' } as const;

const VECTOR_AND_MATRIX_DOCS: Record<string, string> = {};
for (const size of [2, 3, 4]) {
	VECTOR_AND_MATRIX_DOCS[`vec${size}`] = `${size} values of one type: \`vec${size}<f32>\`, or \`vec${size}f\` for short.`;
	for (const [suffix, type] of Object.entries(VECTOR_COMPONENTS)) {
		VECTOR_AND_MATRIX_DOCS[`vec${size}${suffix}`] = `${size} \`${type}\` values, short for \`vec${size}<${type}>\`.${suffix === 'h' ? ' Needs `enable f16;`.' : ''}`;
	}
	for (const rows of [2, 3, 4]) {
		const name = `mat${size}x${rows}`;
		VECTOR_AND_MATRIX_DOCS[name] = `Matrix of ${size} columns and ${rows} rows, \`m[column][row]\`.`;
		VECTOR_AND_MATRIX_DOCS[`${name}f`] = `Matrix of ${size} columns and ${rows} rows of \`f32\`, short for \`${name}<f32>\`.`;
		VECTOR_AND_MATRIX_DOCS[`${name}h`] = `Matrix of ${size} columns and ${rows} rows of \`f16\`, short for \`${name}<f16>\`. Needs \`enable f16;\`.`;
	}
}

export const TYPE_DOCS: Readonly<Record<string, string>> = {
	bool: '`true` or `false`.',
	f16: '16-bit float, faster on some GPUs but with about 3 correct digits. Needs `enable f16;`.',
	f32: '32-bit float, the usual number type.',
	i32: '32-bit signed integer.',
	u32: '32-bit unsigned integer.',
	...VECTOR_AND_MATRIX_DOCS,
	array: 'List of values of one type: `array<vec3f, 4>`.',
	atomic: 'Integer several invocations can change at the same time, only through the `atomic…` functions: `atomic<u32>`.',
	binding_array: 'Several textures or samplers in one binding. Shayders never binds any.',
	buffer: 'Untyped memory read through `bufferView`.',
	ptr: 'Pointer to a variable, lets a function change it: `fn add(p: ptr<function, f32>) { *p += 1; }`.',
	sampler: 'How a texture is filtered and repeated.',
	sampler_comparison: 'Sampler that compares depth values.',
	texture_1d: '1D texture.',
	texture_2d: '2D texture, the type of every Shayders buffer and channel.',
	texture_2d_array: 'Stack of 2D textures.',
	texture_3d: '3D texture.',
	texture_cube: 'Cube texture, read with a direction.',
	texture_cube_array: 'Stack of cube textures.',
	texture_depth_2d: '2D depth texture.',
	texture_depth_2d_array: 'Stack of 2D depth textures.',
	texture_depth_cube: 'Cube depth texture.',
	texture_depth_cube_array: 'Stack of cube depth textures.',
	texture_depth_multisampled_2d: '2D depth texture with several samples per texel.',
	texture_external: 'Video frame read without a copy.',
	texture_multisampled_2d: '2D texture with several samples per texel.',
	texture_storage_1d: '1D texture a shader can write to.',
	texture_storage_2d: '2D texture a shader can write to, the type of `uOutput`.',
	texture_storage_2d_array: 'Stack of 2D textures a shader can write to.',
	texture_storage_3d: '3D texture a shader can write to.',
};

export const ATTRIBUTE_DOCS: Readonly<Record<string, string>> = {
	align: 'Alignment in bytes of a struct member.',
	binding: 'Binding number of a resource. Shayders binds its own inputs, shaders never need it.',
	blend_src: 'Which blending input a fragment output feeds. Needs `enable dual_source_blending;`.',
	builtin: 'Value the GPU gives or expects: `@builtin(position) pos: vec4f`.',
	compute: 'Marks the function a compute buffer runs, together with `@workgroup_size`.',
	const: 'Marks built-in functions that can run at compile time, your own functions can\'t use it.',
	diagnostic: 'Changes how a rule is reported for one function or block: `@diagnostic(off, derivative_uniformity)`.',
	fragment: 'Marks the function that runs for every pixel. It returns the color: `-> @location(0) vec4f`.',
	group: 'Bind group of a resource. Shayders binds its own inputs, shaders never need it.',
	id: 'Number the app uses to set an `override` constant.',
	interpolate: 'How a value is blended between vertices: `@interpolate(flat)`.',
	invariant: 'Makes the vertex position come out identical in every shader.',
	location: 'Slot of an input or output. `@location(0)` is the output color of a fragment shader, and as an input the `uv` of the pixel from 0 to 1.',
	must_use: 'Reports an error when the result of the function is ignored.',
	size: 'Size in bytes reserved for a struct member.',
	subgroup_size: 'Subgroup size of a compute shader. Needs `enable subgroup_size_control;`.',
	vertex: 'Marks a vertex function. Shayders draws its own full-screen triangle, so shaders have none.',
	workgroup_size: 'Block of pixels handled together by a compute buffer: `@workgroup_size(8, 8)`. Shayders divides the canvas by it, so it must use plain numbers.',
};

export interface BuiltinValueDoc {
	description: string;
	/** Name of the `enable` directive the value needs. */
	enable?: string;
	type: string;
}

/** Type and meaning of every `@builtin(…)` value. */
export const BUILTIN_VALUE_DOCS: Readonly<Record<string, BuiltinValueDoc>> = {
	clip_distances: { description: 'Vertex output, distances to custom clip planes.', enable: 'clip_distances', type: 'array<f32, N>' },
	frag_depth: { description: 'Fragment output, depth of the pixel.', type: 'f32' },
	front_facing: { description: 'Fragment input, true on the front side of a triangle.', type: 'bool' },
	global_invocation_id: { description: 'Compute input, `.xy` is the pixel this invocation handles.', type: 'vec3u' },
	global_invocation_index: { description: 'Compute input, `global_invocation_id` as one number.', type: 'u32' },
	instance_index: { description: 'Vertex input, number of the instance.', type: 'u32' },
	local_invocation_id: { description: 'Compute input, position inside the workgroup.', type: 'vec3u' },
	local_invocation_index: { description: 'Compute input, position inside the workgroup as one number.', type: 'u32' },
	num_subgroups: { description: 'Compute input, number of subgroups in the workgroup.', enable: 'subgroups', type: 'u32' },
	num_workgroups: { description: 'Compute input, number of workgroups on each axis.', type: 'vec3u' },
	position: { description: 'Fragment input, `.xy` is the center of the pixel, counted from the top-left corner. In GLSL y starts at the bottom.', type: 'vec4f' },
	primitive_index: { description: 'Fragment input, number of the triangle.', enable: 'primitive_index', type: 'u32' },
	sample_index: { description: 'Fragment input, number of the sample with multisampling.', type: 'u32' },
	sample_mask: { description: 'Fragment input or output, samples covered by the pixel.', type: 'u32' },
	subgroup_id: { description: 'Compute input, number of the subgroup.', enable: 'subgroups', type: 'u32' },
	subgroup_invocation_id: { description: 'Position inside the subgroup.', enable: 'subgroups', type: 'u32' },
	subgroup_size: { description: 'Number of invocations in the subgroup.', enable: 'subgroups', type: 'u32' },
	vertex_index: { description: 'Vertex input, number of the vertex.', type: 'u32' },
	workgroup_id: { description: 'Compute input, position of the workgroup.', type: 'vec3u' },
	workgroup_index: { description: 'Compute input, `workgroup_id` as one number.', type: 'u32' },
};

export const ADDRESS_SPACE_DOCS: Readonly<Record<string, string>> = {
	function: 'Local variable of a function, the default there. Mostly written in pointers: `ptr<function, f32>`.',
	immediate: 'Small values sent with the draw command. Shayders sends none.',
	private: 'Global variable, every pixel or invocation has its own.',
	storage: 'Large buffer bound by the app. Shayders binds none.',
	uniform: 'Read-only values bound by the app. Shayders declares its own.',
	workgroup: 'Memory shared by the invocations of a compute workgroup.',
};

export const ACCESS_MODE_DOCS: Readonly<Record<string, string>> = {
	read: 'The shader only reads.',
	read_write: 'The shader reads and writes.',
	write: 'The shader only writes.',
};

export const TEXEL_FORMATS = [
	'bgra8unorm','r16float', 'r16sint', 'r16snorm', 'r16uint', 'r16unorm', 'r32float', 'r32sint', 'r32uint', 'r8sint', 'r8snorm', 'r8uint', 'r8unorm',
	'rg11b10ufloat', 'rg16float', 'rg16sint', 'rg16snorm', 'rg16uint', 'rg16unorm', 'rg32float', 'rg32sint', 'rg32uint', 'rg8sint', 'rg8snorm', 'rg8uint', 'rg8unorm',
	'rgb10a2uint', 'rgb10a2unorm', 'rgba16float', 'rgba16sint', 'rgba16snorm', 'rgba16uint', 'rgba16unorm', 'rgba32float', 'rgba32sint', 'rgba32uint',
	'rgba8sint', 'rgba8snorm', 'rgba8uint', 'rgba8unorm',
] as const;

const CHANNEL_KINDS: Readonly<Record<string, string>> = {
	float: 'floats', sint: 'signed integers', snorm: 'numbers from -1 to 1', ufloat: 'positive floats', uint: 'positive integers', unorm: 'numbers from 0 to 1',
};

/** @example texelFormatDoc('rgba8unorm') // '4 channels (rgba) of 8 bits, numbers from 0 to 1.' */
export function texelFormatDoc(format: string): string {
	const [, channels, bits, kind] = /^([a-z]+)([\db]+?(?:a2)?)((?:u|s)?(?:float|int|norm))$/.exec(format.replace('rg11b10', 'rgb11').replace('rgb10a2', 'rgba10'))!;
	const depth = format.startsWith('rg11') ? '11, 11 and 10 bits' : format.startsWith('rgb10') ? '10 bits, 2 for alpha' : `${bits} bits`;
	return `${channels.length} channel${channels.length > 1 ? 's' : ''} (${channels}) of ${depth}, ${CHANNEL_KINDS[kind]}.`;
}

/** These are looked up with names typed in the shader: without a prototype, `constructor` and `toString` have no documentation. */
for (const table of [ATTRIBUTE_DOCS, BUILTIN_VALUE_DOCS, KEYWORD_DOCS, TYPE_DOCS]) Object.setPrototypeOf(table, null);

/** Words only used between `<` and `>`: address spaces, access modes and storage texture formats. */
export const ENUMERANTS: readonly string[] = [...Object.keys(ADDRESS_SPACE_DOCS), ...Object.keys(ACCESS_MODE_DOCS), ...TEXEL_FORMATS];

/** Names `enable` takes. The shader only compiles on GPUs that have the feature. */
export const EXTENSION_DOCS: Readonly<Record<string, string>> = {
	atomic_vec2u_min_max: 'Keeps the smallest or largest 64-bit value from many invocations.',
	clip_distances: 'Lets vertex shaders cut triangles with custom planes.',
	dual_source_blending: 'Lets a fragment shader output two colors to blend together.',
	f16: '16-bit floats: `f16`, `vec3h`, `mat4x4h` and numbers like `1.5h`.',
	primitive_index: 'Gives fragment shaders the number of the triangle.',
	subgroup_size_control: 'Lets a compute shader pick its subgroup size.',
	subgroups: 'Functions that share values between invocations running together.',
};

export const SEVERITY_DOCS: Readonly<Record<string, string>> = {
	error: 'Compilation fails.',
	info: 'Reported as information.',
	off: 'Not reported at all.',
	warning: 'Reported, the shader still compiles.',
};

export const DIAGNOSTIC_RULE_DOCS: Readonly<Record<string, string>> = {
	derivative_uniformity: '`textureSample` and `dpdx` inside branches that not every pixel takes.',
	subgroup_uniformity: 'Subgroup functions inside branches that not every invocation takes.',
};

export const INTERPOLATION_DOCS: Readonly<Record<string, string>> = {
	center: 'Computed at the center of the pixel.',
	centroid: 'Computed inside the part of the pixel the triangle covers.',
	either: 'With `flat`, takes the value of any vertex.',
	first: 'With `flat`, takes the value of the first vertex.',
	flat: 'No blending, the whole triangle gets the value of one vertex.',
	linear: 'Blended without perspective.',
	perspective: 'Blended with perspective, the default.',
	sample: 'Computed for each sample of the pixel.',
};
