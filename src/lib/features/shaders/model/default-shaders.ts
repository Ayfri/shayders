export const defaultImageShader = `precision highp float;
uniform float uAspect;
uniform float uDeltaTime;
uniform float uFrameRate;
uniform float uTime;
uniform int uFrameCount;
uniform vec2 uResolution;
uniform vec3 uMouse;
uniform vec4 uDate;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 mouse = uMouse.xy / uResolution;
  float dist = length(uv - mouse);
  vec3 col = 0.5 + 0.5 * cos(uTime + uv.xyx + vec3(0, 2, 4));
  col += 0.3 * (1.0 - dist * 3.0);
  gl_FragColor = vec4(col, 1.0);
}`;

export const defaultBufferShader = `precision highp float;
uniform float uTime;
uniform vec2 uResolution;
// Buffers are available as uBufferA, uBufferB, etc. (sampler2D) with what they held on the previous frame.
// A buffer can read itself too, at gl_FragCoord.xy / uResolution

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  gl_FragColor = vec4(uv, 0.5 + 0.5 * sin(uTime), 1.0);
}`;

export const defaultCommonCode = `// Common -- code prepended to every shader
// precision highp float;
// #define PI 3.14159265359
`;
