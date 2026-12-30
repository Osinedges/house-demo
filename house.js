// First-person walk round the house and the roads outside. Plain WebGL2, no libraries. Metres, z up, light baked into the corners.
const $ = id => document.getElementById(id), canvas = $('view'), go = $('go'), menu = $('menu');
const isTouch = matchMedia('(pointer: coarse)').matches; if (isTouch) { document.body.classList.add('touch'); $('touchhelp').hidden = false; }
const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
const fail = m => { go.textContent = m; go.disabled = true; };
const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec4 c; layout(location=2) in vec2 u;
uniform mat4 vp; uniform vec3 pMin; uniform float pSpan; uniform vec3 uvm; uniform float scale; uniform vec4 hinge; out vec4 col; out vec2 uv; out float dist; uniform vec3 eye;
void main(){ vec3 w = pMin + p * pSpan; vec2 d = w.xy - hinge.xy; w.xy = hinge.xy + vec2(d.x * hinge.z - d.y * hinge.w, d.x * hinge.w + d.y * hinge.z);
  gl_Position = vp * vec4(w, 1.); dist = distance(w, eye); col = vec4(c.rgb * c.rgb * scale, c.a); uv = uvm.xy + u * uvm.z; }`;
const FS = `#version 300 es
precision highp float; in vec4 col; in vec2 uv; in float dist; out vec4 o; uniform sampler2D tex; uniform int mode; uniform float exposure; uniform vec3 fog;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
vec3 agx(vec3 v){
  v = mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104) * v;
  v = (clamp(log2(max(v, 1e-10)), -12.47393, 4.026069) + 12.47393) / 16.5;
  vec3 a = v*v, b = a*a; v = 15.5*b*a - 40.14*b*v + 31.96*b - 6.868*a*v + .4298*a + .1191*v - .00232;
  return clamp(mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116) * v, 0., 1.); }
void main(){ vec3 k = col.rgb; if (mode == 1) k *= texture(tex, uv).rgb;
  if (mode == 2) { float w = clamp(1. - 60. * length(fwidth(uv)), 0., 1.); k *= mix(1., .55 + .9 * (.6 * n(uv * 110.) + .4 * n(uv * 260.)), w); }
  k = mix(k, fog, clamp((dist - 25.) / 160., 0., .55)); o = vec4(agx(k * exposure), mode == 3 ? col.a : 1.); }`;
const SKY = [.42 * .85, .62 * .85, .95 * .85];
let meta, solid, land, groups = [], U = {}, dirty = true, playing = false, ready = false, expo = null;
const me = { x: 0, y: 0, z: 0, vz: 0, eye: 1.62, lift: 0, yaw: 0, pitch: 0, duck: false, ground: true }, keys = new Set(), stick = { x: 0, y: 0 }, swing = {};
let ev = parseFloat(localStorage.getItem('houseEv') ?? '0'); if (Number.isNaN(ev)) ev = 0; ev = Math.min(3, Math.max(-3, ev));
const STAND = 1.5, EYE = 1.62, DUCK = 1.02, STEP = .26, F1 = 2.763, F2 = 5.526;
const PLACES = { 'Front hall': [-5.9, 1.8, 0, 0], 'Office': [.9, 2.2, 0, 60], 'Lounge': [-3.7, 2.9, F1, 150], 'Kitchen': [.2, 3, F1, 130], 'Bedroom 1': [-4.3, 1.8, F2, 130], 'Bedroom 2': [-.6, 3.95, F2, 20], 'Bedroom 3': [.3, 1.3, F2, 20], 'Bathroom': [-1.9, 3.1, F2, 100], 'En suite': [-5, .55, F2, 0], 'Attic': [-1, 3.3, 8.1, 180], 'Garden': [5, -1.5, 0, 160], 'Front of the house': [-14, 2.5, 0, 0], 'Down the road': [-19, 14, 0, 90] };

function program() {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); }
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  gl.useProgram(p); for (const n of ['vp', 'pMin', 'pSpan', 'uvm', 'scale', 'hinge', 'eye', 'mode', 'exposure', 'fog']) U[n] = gl.getUniformLocation(p, n);
}
const get = async f => { const r = await fetch('data/' + f); if (!r.ok) throw Error(f + ' ' + r.status); return r; };
const unzip = async f => new Uint8Array(await new Response((await get(f + '.gz')).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
const CAP = +new URLSearchParams(location.search).get('cap') || (isTouch ? 2048 : 4096);
const texs = {};
const texture = name => texs[name] ??= (async () => {
  const how = meta.wrap[name], blob = await (await get(name + '.jpg')).blob(), opt = { imageOrientation: 'flipY', colorSpaceConversion: 'none' };
  if (CAP < 4096 && how === 'clamp') Object.assign(opt, { resizeWidth: CAP, resizeHeight: CAP, resizeQuality: 'high' });
  const im = await createImageBitmap(blob, opt), t = gl.createTexture(), T = gl.TEXTURE_2D; gl.bindTexture(T, t);
  gl.texImage2D(T, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, im); im.close(); gl.generateMipmap(T);
  gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); const w = { clamp: gl.CLAMP_TO_EDGE, mirror: gl.MIRRORED_REPEAT, repeat: gl.REPEAT }[how]; gl.texParameteri(T, gl.TEXTURE_WRAP_S, w); gl.texParameteri(T, gl.TEXTURE_WRAP_T, w);
  if (how === 'clamp') gl.texParameterf(T, gl.TEXTURE_MAX_LOD, isTouch ? 2 : 3);
  const a = gl.getExtension('EXT_texture_filter_anisotropic'); if (a) gl.texParameterf(T, a.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return t;
})();
async function zone(name) {
  const z = meta.zones[name]; if (!z) return; const bin = await unzip(name + '.bin'); if (bin.length !== z.bytes) throw Error(name + ' is incomplete');
  for (const g of z.groups) {
    const tex = g.tex ? await texture(g.tex) : null, vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, bin.subarray(g.v, g.v + g.verts * 16), gl.STATIC_DRAW);
    for (const [i, n, t, o] of [[0, 3, gl.UNSIGNED_SHORT, 0], [1, 4, gl.UNSIGNED_BYTE, 8], [2, 2, gl.UNSIGNED_SHORT, 12]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, true, 16, o); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bin.subarray(g.i, g.i + g.n * 4), gl.STATIC_DRAW); gl.bindVertexArray(null);
    groups.push({ ...g, zone: name, vao, tx: tex, mode: tex ? 1 : g.kind === 'grit' ? 2 : g.kind === 'clear' ? 3 : 0 }); dirty = true;
  }
}
const ORDER = ['ground', 'doors', 'out', 'office', 'first', 'second', 'attic']; let loaded = 0;
async function load() {
  if (!gl) return fail('This browser has no WebGL2');
  program(); meta = await (await get('house.json')).json(); for (const d in meta.doors) swing[d] = 0;
  solid = await unzip('solid.bin'); land = new Int16Array((await unzip('land.bin')).buffer);
  for (const z of ORDER) {
    go.textContent = `Loading ${Math.round(100 * loaded / 3)}%`; await zone(z); loaded++;
    if (loaded === 3) { put('Front hall'); ready = true; go.disabled = false; go.textContent = 'Walk in'; go.focus(); requestAnimationFrame(frame); }
    if (loaded >= 3) $('note').textContent = loaded < ORDER.length ? 'Still loading the other rooms' : '';
  }
}

// ---------- where you can stand: a 3 cm grid round the house, a 10 cm ground map everywhere else
const cell = (x, y) => [Math.floor((x - meta.solid.min[0]) / meta.solid.cell), Math.floor((y - meta.solid.min[1]) / meta.solid.cell)];
const near = (x, y) => { const [i, j] = cell(x, y), [a, b] = meta.solid.size; return i >= 6 && j >= 6 && i < a - 6 && j < b - 6; };
const hit = (i, j, k) => { const [a, b, c] = meta.solid.size; if (k < 0) return true; if (k >= c) return false; const n = (k * b + j) * a + i; return (solid[n >> 3] >> (n & 7)) & 1; };
const SILLS = [[-7.5, -6.9, 1.44, 1.96], [2.6, 3.1, 2.28, 3.53]];      // front door and patio thresholds, between the two maps
const level = (x, y) => { for (const s of SILLS) if (x > s[0] && x < s[1] && y > s[2] && y < s[3]) return 0; const L = meta.land, i = Math.floor((x - L.min[0]) / L.cell), j = Math.floor((y - L.min[1]) / L.cell); if (i < 0 || j < 0 || i >= L.size[0] || j >= L.size[1]) return null; const v = land[j * L.size[0] + i]; return v === -32768 ? null : v / 100; };
const clear = (x, y, z0, z1) => {
  if (!near(x, y)) { const h = level(x, y); return h !== null && h <= z0 + .06; }
  const [i, j] = cell(x, y), C = meta.solid.cell, m = meta.solid.min[2]; for (let k = Math.floor((z0 - m + 1e-4) / C); k < Math.ceil((z1 - m) / C); k++) if (hit(i, j, k)) return false; return true; };
const floorAt = (x, y, z) => {
  if (!near(x, y)) return level(x, y) ?? z;
  const [i, j] = cell(x, y), C = meta.solid.cell, m = meta.solid.min[2]; for (let k = Math.floor((z + STEP - m + 1e-4) / C) - 1; k >= 0; k--) if (hit(i, j, k)) return m + (k + 1) * C; return m; };
const tall = () => me.duck ? DUCK : STAND;
const eyeAt = () => { if (me.duck) return DUCK - .1; let h = STAND; while (h < EYE + .1 && clear(me.x, me.y, me.z + h, me.z + h + .03)) h += .03; return Math.min(EYE, h - .1); };      // dip under low ceilings
function free(x, y, z) { const f = floorAt(x, y, z); return Math.abs(f - z) < .3 && clear(x, y, f + .06, f + STAND) ? f : null; }
function put(name) { const [x, y, z, a] = PLACES[name]; for (let r = 0; r < 2.5; r += .1) for (let q = 0; q < 24; q++) { const X = x + r * Math.cos(q * .2618), Y = y + r * Math.sin(q * .2618), f = free(X, Y, z); if (f !== null) { Object.assign(me, { x: X, y: Y, z: f, vz: 0, lift: 0, ground: true, duck: false, eye: 1.62, yaw: a * Math.PI / 180, pitch: -.03 }); expo = null; dirty = true; return true; } } return false; }
function duck() { if (me.duck) { if (clear(me.x, me.y, me.z + STEP, me.z + STAND)) me.duck = false; } else me.duck = true; dirty = true; }
function jump() { if (me.ground) { me.vz = 3; me.ground = false; dirty = true; } }
const can = (x, y) => clear(x, y, me.z + (me.ground ? STEP : 0), me.z + tall());
function step(dt) {
  const on = k => keys.has(k) ? 1 : 0, t = 2.1 * dt; look((on('ArrowLeft') - on('ArrowRight')) * t, (on('ArrowUp') - on('ArrowDown')) * t * .75);
  let f = on('KeyW') - on('KeyS') + stick.y, s = on('KeyD') - on('KeyA') + stick.x; const l = Math.hypot(f, s); if (l > 1) { f /= l; s /= l; }
  const out = !indoors(), v = (me.duck ? .9 : on('ShiftLeft') || on('ShiftRight') ? (out ? 6 : 3) : (out ? 2.2 : 1.6)) * dt, c = Math.cos(me.yaw), q = Math.sin(me.yaw), dx = (f * c + s * q) * v, dy = (f * q - s * c) * v, b = [me.x, me.y, me.z, me.eye, me.lift];
  if (dx && can(me.x + dx, me.y)) me.x += dx; if (dy && can(me.x, me.y + dy)) me.y += dy;
  const fl = floorAt(me.x, me.y, me.z - (me.ground ? 0 : STEP));
  if (me.ground && fl >= me.z - STEP) { me.lift += me.z - fl; me.z = fl; }      // the eye follows steps smoothly
  else { me.ground = false; me.vz -= 9.81 * dt; const z = me.z + me.vz * dt; if (me.vz > 0 && !clear(me.x, me.y, z, z + tall())) me.vz = 0; else if (z <= fl && me.vz <= 0) { me.z = fl; me.vz = 0; me.ground = true; } else me.z = z; }
  me.lift *= Math.exp(-10 * dt); if (Math.abs(me.lift) < .001) me.lift = 0;
  const e = eyeAt(); me.eye += (e - me.eye) * (1 - Math.exp(-14 * dt)); if (Math.abs(e - me.eye) < .001) me.eye = e;
  for (const n in meta.doors) { const d = meta.doors[n], X = (d.lo[0] + d.hi[0]) / 2, Y = (d.lo[1] + d.hi[1]) / 2, want = Math.hypot(me.x - X, me.y - Y) < (swing[n] > 0 ? 1.4 : 1.1) && Math.abs(me.z - d.lo[2]) < 1 ? 1 : 0, o = swing[n]; swing[n] += Math.sign(want - o) * Math.min(Math.abs(want - o), dt * 1.9); if (swing[n] !== o) dirty = true; }
  if (b[0] !== me.x || b[1] !== me.y || b[2] !== me.z || b[3] !== me.eye || b[4] !== me.lift) dirty = true;
}
function look(dx, dy) { me.yaw += dx; me.pitch = Math.max(-1.53, Math.min(1.53, me.pitch + dy)); if (dx || dy) dirty = true; }
const indoors = () => me.x > -6.9 && me.x < 2.6 && me.y > -.24 && me.y < 5.93 && !(me.z < 2 && me.y > 2.88 && me.x < -.17);

// ---------- drawing, only when something changed
function matrix(asp) {
  const f = 1 / Math.tan((asp > 1 ? 68 : 80) * Math.PI / 360), N = .04, F = 190, cy = Math.cos(me.yaw), sy = Math.sin(me.yaw), cp = Math.cos(me.pitch), sp = Math.sin(me.pitch);
  const r = [sy, -cy, 0], u = [-cy * sp, -sy * sp, cp], d = [cy * cp, sy * cp, sp], e = [me.x, me.y, me.z + me.eye + me.lift], dot = a => a[0] * e[0] + a[1] * e[1] + a[2] * e[2], a = (F + N) / (F - N), b = 2 * F * N / (F - N), sx = f / asp, m = [];
  for (let i = 0; i < 3; i++) m.push(sx * r[i], f * u[i], a * d[i], d[i]);
  m.push(-sx * dot(r), -f * dot(u), -a * dot(d) - b, -dot(d)); return m;
}
function shown(z) {      // skip floors that cannot be seen from here
  if (z === 'out' || z === 'doors') return true; const h = me.z, away = Math.hypot(me.x + 2, me.y - 3); if (!indoors()) return z !== 'attic' && (z !== 'office' || (me.x > 0 && away < 25)) && away < 60;
  return { ground: h < 4.5, office: h < 1.6, first: h < 6.6, second: h > 1.6, attic: h > 7 }[z];
}
const stats = { tris: 0, calls: 0 };
function planes(m) { const r = i => [m[i], m[4 + i], m[8 + i], m[12 + i]], w = r(3), P = []; for (let i = 0; i < 3; i++) { const a = r(i); P.push(w.map((v, k) => v + a[k]), w.map((v, k) => v - a[k])); } return P; }
const inView = (g, P) => g.door || P.every(p => p[0] * (p[0] > 0 ? g.hi[0] : g.lo[0]) + p[1] * (p[1] > 0 ? g.hi[1] : g.lo[1]) + p[2] * (p[2] > 0 ? g.hi[2] : g.lo[2]) + p[3] >= 0);
function draw() {
  const k = Math.min(devicePixelRatio || 1, isTouch ? 1.5 : 2, Math.sqrt(2600000 / (canvas.clientWidth * canvas.clientHeight || 1))), w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const want = indoors() ? .7 : -.35; expo = expo === null ? want : expo + (want - expo) * .06; const still = Math.abs(want - expo) < .01, x = 2 ** (expo + ev);
  gl.viewport(0, 0, w, h); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clearColor(.56, .69, .84, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const M = matrix(w / h), P = planes(M); stats.tris = stats.calls = 0; gl.uniformMatrix4fv(U.vp, false, M); gl.uniform1f(U.scale, meta.scale); gl.uniform1f(U.exposure, x); gl.uniform3fv(U.fog, SKY); gl.uniform3f(U.eye, me.x, me.y, me.z + me.eye);
  const outside = !indoors(), count = g => outside && g.zone !== 'out' && g.zone !== 'doors' ? g.far : g.n;
  for (const glass of [false, true]) {
    if (glass) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
    for (const g of groups) {
      if ((g.mode === 3) !== glass || !shown(g.zone) || !inView(g, P) || !count(g)) continue; stats.tris += count(g) / 3; stats.calls++; const d = g.door && meta.doors[g.door], q = d ? swing[g.door] : 0, a = d ? d.a * q * q * (3 - 2 * q) : 0;
      gl.uniform4f(U.hinge, d ? d.x : 0, d ? d.y : 0, Math.cos(a), Math.sin(a)); gl.uniform1i(U.mode, g.mode); gl.uniform3fv(U.pMin, g.lo); gl.uniform1f(U.pSpan, g.span); gl.uniform3fv(U.uvm, g.uv); if (g.tx) gl.bindTexture(gl.TEXTURE_2D, g.tx); gl.bindVertexArray(g.vao); gl.drawElements(gl.TRIANGLES, count(g), gl.UNSIGNED_INT, 0);
    }
  }
  gl.disable(gl.BLEND); gl.depthMask(true); dirty = !still;
}
let prev = 0;
function frame(t) { let dt = Math.min(.1, (t - prev) / 1000); prev = t; if (playing) while (dt > 0) { step(Math.min(dt, .008)); dt -= .008; } if (dirty) draw(); requestAnimationFrame(frame); }

// ---------- input
function play() { if (!ready) return; playing = true; menu.classList.add('hide'); if (!isTouch) try { canvas.requestPointerLock()?.catch?.(() => {}); } catch {} }
function pause() { playing = false; keys.clear(); stick.x = stick.y = 0; menu.classList.remove('hide'); go.textContent = 'Carry on'; }
for (const n in PLACES) { const b = document.createElement('button'); b.textContent = n; b.onclick = () => { if (ready && put(n)) play(); }; $('places').append(b); }
go.onclick = play; $('open').onclick = pause; canvas.addEventListener('click', () => { if (playing && !isTouch && !document.pointerLockElement) play(); });
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && playing && !isTouch) pause(); });
document.addEventListener('mousemove', e => { if (playing && (document.pointerLockElement || e.buttons & 1) && !isTouch) look(-e.movementX * .0022, -e.movementY * .0022); });
addEventListener('keydown', e => {
  if (!playing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^(Arrow|Key[WASDC]$|Space$|Shift|Equal$|Minus$|Numpad(Add|Subtract)$)/.test(e.code)) e.preventDefault(); else { if (e.code === 'Escape') pause(); return; }
  if (!e.repeat) { if (e.code === 'KeyC') duck(); if (e.code === 'Space') jump(); }
  const b = { Equal: .25, NumpadAdd: .25, Minus: -.25, NumpadSubtract: -.25 }[e.code]; if (b) { ev = Math.min(3, Math.max(-3, ev + b)); localStorage.setItem('houseEv', ev); dirty = true; }
  keys.add(e.code);
});
addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear()); addEventListener('resize', () => dirty = true);
const fingers = new Map(), ring = $('stick');
canvas.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' || !playing) return; const walk = e.clientX < innerWidth / 2 && ![...fingers.values()].some(f => f.walk); fingers.set(e.pointerId, { walk, x: e.clientX, y: e.clientY }); canvas.setPointerCapture(e.pointerId); if (walk) { ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px'; ring.style.display = 'block'; } });
canvas.addEventListener('pointermove', e => { const f = fingers.get(e.pointerId); if (!f) return; const dx = e.clientX - f.x, dy = e.clientY - f.y; if (f.walk) { const l = Math.max(52, Math.hypot(dx, dy)); stick.x = dx / l; stick.y = -dy / l; } else { look(-dx * .005, -dy * .005); f.x = e.clientX; f.y = e.clientY; } });
for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { if (fingers.get(e.pointerId)?.walk) { stick.x = stick.y = 0; ring.style.display = 'none'; } fingers.delete(e.pointerId); });
$('jump').onpointerdown = jump; $('duck').onpointerdown = duck;
canvas.addEventListener('webglcontextlost', () => { ready = playing = false; menu.classList.remove('hide'); fail('Graphics stopped. Reload the page'); });
load().catch(e => { console.error(e); ready ? $('note').textContent = 'Some rooms did not load. Reload the page' : fail('Could not load: ' + e.message); });
if (new URLSearchParams(location.search).has('test')) window.house = { stats, me, swing, draw, step, put, free, clear, floorAt, near, gl, PLACES, STEP, STAND, all: () => loaded === ORDER.length, note: () => $('note').textContent, groups, meta: () => meta };
