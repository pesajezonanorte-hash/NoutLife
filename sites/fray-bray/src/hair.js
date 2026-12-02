// The hero's living hair: thousands of strands growing from a dome (the top of a head, seen from the front).
// Density follows the scroll, from sparse to full, and the cursor or a finger combs through it.
// Raw WebGL2, one instanced draw for the hair and one for the scalp: no library, ~6 KB.

const VERT_HAIR = `#version 300 es
in vec2 a_base;      // x = position along the strand (0 root .. 1 tip), y = side of the ribbon (-1..1)
in vec3 a_root;
in vec3 a_normal;
in vec4 a_rand;      // x reveal threshold, y length, z tone, w phase
uniform mat4 u_viewProj;
uniform vec3 u_cam;
uniform float u_time, u_density, u_width;
uniform vec4 u_comb; // xyz comb point on the scalp, w strength
out float v_t;
out vec3 v_tan, v_pos;
out vec4 v_rand;
void main() {
  float t = a_base.x;
  float grow = smoothstep(a_rand.x, a_rand.x + 0.07, u_density);
  float len = mix(0.26, 0.6, a_rand.y) * (0.25 + 0.75 * grow);
  vec3 n = a_normal;
  // combed towards the right and back, with a slow breeze
  vec3 lean = normalize(vec3(0.62, -0.05, -0.3));
  float w = sin(u_time * 0.8 + a_root.x * 2.1 + a_rand.w * 6.2831) * 0.6 + sin(u_time * 1.6 + a_root.z * 3.3) * 0.25;
  vec3 wind = vec3(w * 0.16, 0.0, w * 0.05);
  vec3 dc = a_root - u_comb.xyz;
  float infl = u_comb.w * exp(-dot(dc, dc) * 9.0);
  vec3 comb = (dc - n * dot(dc, n));
  comb = comb / (length(comb) + 1e-4) * infl * 1.1;
  vec3 bend = lean * 0.6 + wind + comb;
  vec3 p = a_root + n * (len * t * 0.92) + bend * (len * t * t);
  vec3 tan = normalize(n * len * 0.92 + bend * (2.0 * len * t));
  vec3 side = normalize(cross(tan, normalize(u_cam - p)));
  float width = u_width * (1.0 - t * 0.82) * (0.65 + a_rand.z * 0.6);
  // hidden strands collapse to nothing
  width *= step(0.001, grow);
  p += side * a_base.y * width;
  v_t = t; v_tan = tan; v_pos = p; v_rand = a_rand;
  gl_Position = u_viewProj * vec4(p, 1.0);
}`;

const FRAG_HAIR = `#version 300 es
precision highp float;
in float v_t;
in vec3 v_tan, v_pos;
in vec4 v_rand;
uniform vec3 u_cam, u_key, u_back;
out vec4 o;
void main() {
  vec3 T = normalize(v_tan);
  vec3 V = normalize(u_cam - v_pos);
  vec3 L = normalize(u_key);
  float tl = dot(T, L);
  float diff = sqrt(max(0.0, 1.0 - tl * tl));
  vec3 H = normalize(L + V);
  float th = dot(T, H);
  float spec = pow(sqrt(max(0.0, 1.0 - th * th)), 90.0);
  // second, warmer and wider highlight shifted along the strand (Marschner-ish TRT)
  vec3 H2 = normalize(L + V + T * 0.25);
  float th2 = dot(T, H2);
  float spec2 = pow(sqrt(max(0.0, 1.0 - th2 * th2)), 24.0);
  float back = pow(max(0.0, dot(-V, normalize(u_back))), 3.0);
  vec3 root = vec3(0.045, 0.03, 0.024);
  vec3 tip = mix(vec3(0.17, 0.105, 0.065), vec3(0.29, 0.18, 0.105), v_rand.z);
  vec3 base = mix(root, tip, smoothstep(0.05, 1.0, v_t));
  vec3 col = base * (0.22 + 0.78 * diff)
    + vec3(1.0, 0.86, 0.68) * spec * (0.18 + 0.42 * v_t)
    + vec3(0.85, 0.52, 0.28) * spec2 * 0.24 * v_t
    + vec3(1.0, 0.7, 0.45) * back * v_t * 0.38;
  o = vec4(col, 1.0);
}`;

const VERT_SCALP = `#version 300 es
in vec3 a_pos;
uniform mat4 u_viewProj;
out vec3 v_n, v_p;
uniform vec3 u_center;
void main() { v_n = normalize(a_pos - u_center); v_p = a_pos; gl_Position = u_viewProj * vec4(a_pos, 1.0); }`;

const FRAG_SCALP = `#version 300 es
precision highp float;
in vec3 v_n, v_p;
uniform vec3 u_cam, u_key;
out vec4 o;
void main() {
  vec3 N = normalize(v_n);
  vec3 V = normalize(u_cam - v_p);
  float d = max(0.0, dot(N, normalize(u_key)));
  float rim = pow(1.0 - max(0.0, dot(N, V)), 3.0);
  vec3 col = vec3(0.16, 0.115, 0.095) * (0.35 + 0.65 * d) + vec3(0.55, 0.36, 0.24) * rim * 0.35;
  o = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- tiny matrix helpers
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
function lookAt(eye, target, up = [0, 1, 0]) {
  const z = norm(sub(eye, target)), x = norm(cross(up, z)), y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function invert(m) {
  const inv = new Array(16);
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
  const det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  return inv.map((v) => v / det);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

// ---------------------------------------------------------------- mount
export function mountHair(canvas, { density = 1 } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('no webgl2');
  const coarse = matchMedia('(pointer: coarse)').matches;
  const STRANDS = coarse ? 7000 : 13000, SEG = 7;

  // dome: the top of a head, seen from the front
  const C = [0, -3.32, -0.5], R = 2.62;

  // per-vertex base strip
  const base = [], idx = [];
  for (let i = 0; i <= SEG; i++) { base.push(i / SEG, -1, i / SEG, 1); }
  for (let i = 0; i < SEG; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }

  // instances: roots on the visible front of the dome
  const roots = new Float32Array(STRANDS * 3), normals = new Float32Array(STRANDS * 3), rand = new Float32Array(STRANDS * 4);
  let s = 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  for (let i = 0; i < STRANDS; i++) {
    let n;
    do {
      const u = rnd(), v = rnd();
      const theta = Math.acos(1 - u * (1 - Math.cos(1.0))); // polar angle from the top, up to ~57 deg
      const phi = v * Math.PI * 2;
      n = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
    } while (n[2] < -0.35);
    roots.set([C[0] + n[0] * R, C[1] + n[1] * R, C[2] + n[2] * R], i * 3);
    normals.set(n, i * 3);
    rand.set([rnd() * 0.93, rnd(), rnd(), rnd()], i * 4);
  }

  const hairProg = program(gl, VERT_HAIR, FRAG_HAIR);
  const scalpProg = program(gl, VERT_SCALP, FRAG_SCALP);

  const vaoHair = gl.createVertexArray();
  gl.bindVertexArray(vaoHair);
  const buf = (data, loc, size, divisor = 0) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, divisor);
  };
  buf(new Float32Array(base), gl.getAttribLocation(hairProg, 'a_base'), 2);
  buf(roots, gl.getAttribLocation(hairProg, 'a_root'), 3, 1);
  buf(normals, gl.getAttribLocation(hairProg, 'a_normal'), 3, 1);
  buf(rand, gl.getAttribLocation(hairProg, 'a_rand'), 4, 1);
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);

  // scalp: a sphere cap mesh
  const cap = [], capIdx = [], RINGS = 40, SEGS = 96;
  for (let r = 0; r <= RINGS; r++) {
    const th = (r / RINGS) * 1.35;
    for (let k = 0; k <= SEGS; k++) {
      const ph = (k / SEGS) * Math.PI * 2;
      cap.push(C[0] + R * 0.995 * Math.sin(th) * Math.cos(ph), C[1] + R * 0.995 * Math.cos(th), C[2] + R * 0.995 * Math.sin(th) * Math.sin(ph));
    }
  }
  for (let r = 0; r < RINGS; r++) for (let k = 0; k < SEGS; k++) {
    const a = r * (SEGS + 1) + k, b = a + SEGS + 1;
    capIdx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const vaoScalp = gl.createVertexArray();
  gl.bindVertexArray(vaoScalp);
  const cb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, cb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cap), gl.STATIC_DRAW);
  const locPos = gl.getAttribLocation(scalpProg, 'a_pos');
  gl.enableVertexAttribArray(locPos);
  gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, 0, 0);
  const cib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(capIdx), gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  const U = (p, n) => gl.getUniformLocation(p, n);
  const uh = { vp: U(hairProg, 'u_viewProj'), cam: U(hairProg, 'u_cam'), time: U(hairProg, 'u_time'), density: U(hairProg, 'u_density'), width: U(hairProg, 'u_width'), comb: U(hairProg, 'u_comb'), key: U(hairProg, 'u_key'), back: U(hairProg, 'u_back') };
  const us = { vp: U(scalpProg, 'u_viewProj'), cam: U(scalpProg, 'u_cam'), key: U(scalpProg, 'u_key'), center: U(scalpProg, 'u_center') };

  const state = { density, target: density, comb: [0, 0, 0, 0], combTarget: 0, eye: [0, 0.05, 3.3], viewProj: null, inv: null };
  const KEY = [-0.5, 0.9, 0.7], BACK = [0.2, 0.35, -1];

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.25 : 1.5);
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    const aspect = w / h;
    // wide screens: the dome sits low on the right, leaving the left side dark for the text.
    // narrow screens: it steps back and sinks to the bottom so the copy above stays clean.
    const wide = aspect > 1.15;
    const dist = aspect < 1 ? 3.4 + (1 - aspect) * 3.4 : 3.3;
    state.eye = wide ? [-0.5, 0.18, dist] : [0, 0.32 + (aspect < 1 ? (1 - aspect) * 0.5 : 0), dist];
    const target = wide ? [-0.98, -0.3, 0] : [0, 0.08 + (aspect < 1 ? (1 - aspect) * 0.5 : 0), 0];
    const proj = perspective((34 * Math.PI) / 180, aspect, 0.1, 30);
    const view = lookAt(state.eye, target);
    state.viewProj = mul(proj, view);
    state.inv = invert(state.viewProj);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  // pointer: project onto the dome and comb there
  function onMove(e) {
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 2 - 1, y = -((e.clientY - r.top) / r.height) * 2 + 1;
    const m = state.inv;
    const unproj = (z) => {
      const v = [x, y, z, 1];
      const o = [0, 1, 2, 3].map((i) => m[i] * v[0] + m[4 + i] * v[1] + m[8 + i] * v[2] + m[12 + i] * v[3]);
      return [o[0] / o[3], o[1] / o[3], o[2] / o[3]];
    };
    const p0 = unproj(-1), p1 = unproj(1), d = norm(sub(p1, p0));
    const oc = sub(p0, C), b = dot(oc, d), c = dot(oc, oc) - R * R, disc = b * b - c;
    if (disc < 0) { state.combTarget = 0; return; }
    const t = -b - Math.sqrt(disc);
    state.comb[0] = p0[0] + d[0] * t; state.comb[1] = p0[1] + d[1] * t; state.comb[2] = p0[2] + d[2] * t;
    state.combTarget = 1;
  }
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', () => { state.combTarget = 0; });

  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);
  let raf = 0, visible = true, last = performance.now(), time = 0;

  function draw() {
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(scalpProg);
    gl.uniformMatrix4fv(us.vp, false, state.viewProj);
    gl.uniform3fv(us.cam, state.eye); gl.uniform3fv(us.key, KEY); gl.uniform3fv(us.center, C);
    gl.bindVertexArray(vaoScalp);
    gl.drawElements(gl.TRIANGLES, capIdx.length, gl.UNSIGNED_SHORT, 0);
    gl.useProgram(hairProg);
    gl.uniformMatrix4fv(uh.vp, false, state.viewProj);
    gl.uniform3fv(uh.cam, state.eye); gl.uniform3fv(uh.key, KEY); gl.uniform3fv(uh.back, BACK);
    gl.uniform1f(uh.time, time); gl.uniform1f(uh.density, state.density);
    gl.uniform1f(uh.width, (coarse ? 0.0042 : 0.0034) * (canvas.height < 700 ? 1.25 : 1));
    gl.uniform4fv(uh.comb, state.comb);
    gl.bindVertexArray(vaoHair);
    gl.drawElementsInstanced(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0, STRANDS);
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    time += dt;
    state.density += (state.target - state.density) * Math.min(1, dt * 6);
    state.comb[3] += (state.combTarget - state.comb[3]) * Math.min(1, dt * (state.combTarget ? 5 : 1.5));
    draw();
  }
  const start = () => { if (!raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(loop); } };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible ? start() : stop(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  draw();
  start();

  return {
    setDensity(d) { state.target = Math.max(0, Math.min(1, d)); },
    jumpDensity(d) { state.target = state.density = d; },
    dispose() { stop(); ro.disconnect(); },
  };
}
