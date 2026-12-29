#version 300 es
precision highp float;
precision highp int;
out vec4 color;
uniform vec2 canvas;       // 描く大きさ
uniform vec2 dots, view;   // 絵のドットの数と、画面をドットで数えた大きさ
uniform vec4 calm;         // 文字のあるところ（中心と、半分の大きさ）
uniform vec2 pointer;
uniform float unit, time;  // unit：細かさ。2px のドットで 1
uniform vec4 waves[5];     // 中心、始まってからの秒、あるか
uniform sampler2D lake;
uniform vec3 mist, veil;
uniform float mistiness, veiling, keep;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float bayer(ivec2 q) {
  q &= 7;
  int x = q.x ^ q.y, y = q.y, v = 0;
  for (int i = 0; i < 3; i++) v |= ((x >> i & 1) << (5 - 2 * i)) | ((y >> i & 1) << (4 - 2 * i));
  return (float(v) + 0.5) / 64.0;
}
// xy：波紋の傾き、z：輪の強さ
vec3 ripple(vec2 p) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 5; i++) {
    vec4 w = waves[i];
    if (w.w <= 0.0) continue;
    vec2 d = (p - w.xy) / unit;
    float r = length(d) + 0.001, x = r - w.z * 215.0;
    float e = exp(-x * x / 3872.0) * exp(-w.z * 0.9) * smoothstep(0.0, 0.12, w.z);
    sum += vec3(d / r * cos(x * 0.124) * e, e);
  }
  return sum;
}
// すりガラス：まわりのドットを混ぜる
vec3 frosted(vec2 p) {
  vec3 sum = vec3(0.0);
  float turn = hash(gl_FragCoord.xy) * 6.283;
  for (int i = 0; i < 18; i++) {
    float f = float(i), d = sqrt((f + 0.5) / 18.0) * 18.0 * unit, a = turn + f * 2.39996;
    sum += textureLod(lake, (p + vec2(cos(a), sin(a)) * d) / dots, 3.1 + log2(unit)).rgb;
  }
  return mix(sum / 18.0, mist, mistiness);
}
// 1ドット分。くもりは、ドット単位でほどける
vec3 cell(ivec2 c, vec3 glass) {
  vec2 p = vec2(c) + 0.5, v = (p - pointer) / unit, z = (p - calm.xy) / (calm.zw + 30.0 * unit);
  vec3 w = ripple(p);
  float d = length(v) + 9.0 * sin(atan(v.y, v.x) * 3.0 + time * 0.7);
  float quiet = keep * smoothstep(1.35, 0.6, length(z));
  float open = max((1.0 - smoothstep(62.0, 152.0, d)) * (1.0 - quiet), min(1.0, w.z * 1.25) * (1.0 - quiet * 0.7));
  if (bayer(c) < open * 1.02)
    return texelFetch(lake, clamp(c + ivec2(round(w.xy * 6.0 * unit)), ivec2(0), ivec2(dots) - 1), 0).rgb;
  return glass * (0.95 + 0.085 * hash(p));
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, canvas.y - gl_FragCoord.y) / canvas * view;
  vec3 w = ripple(p), glass = frosted(p + w.xy * 9.0 * unit);
  // ドットの境目だけをなめらかにして、画面の細かさが変わってもむらを出さない
  float edge = view.x / canvas.x;
  ivec2 c = ivec2(floor(p));
  vec2 k = clamp((fract(p) - (1.0 - edge)) / edge, 0.0, 1.0);
  vec3 near = cell(c, glass);
  if (k.x > 0.0) near = mix(near, cell(c + ivec2(1, 0), glass), k.x);
  if (k.y > 0.0) {
    vec3 below = cell(c + ivec2(0, 1), glass);
    if (k.x > 0.0) below = mix(below, cell(c + 1, glass), k.x);
    near = mix(near, below, k.y);
  }
  // 文字のうしろは落ち着かせる
  vec2 z = (p - calm.xy) / (calm.zw + vec2(90.0, 60.0) * unit);
  near = mix(near, veil, exp(-dot(z, z) * 0.9) * veiling);
  color = vec4(near + dot(w.xy, vec2(-0.6, -0.8)) * 0.05, 1.0);
}
