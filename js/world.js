// Мир: рельеф, ручей, озеро, растительность, лагеря, вышки, коллайдеры, предметы, точки появления.
import { THREE, G, WEAPONS, mulberry, clamp, lerp, smooth } from './state.js';

const SIZE = 640, HALF = 320, N = 256, STEP = SIZE / N, NV = N + 1;
const CELL = 8, GN = SIZE / CELL;
const STEP_UP = 0.35;            // на такую высоту можно «шагнуть» без прыжка
const VIEW = 205;                // дальше всё съедает туман

/* ───────────────────────── шум и рельеф ───────────────────────── */
const hash2 = (ix, iz, s) => {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(s, 974634777) | 0;
  h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296;
};
function vnoise(x, z, s) {
  const ix = Math.floor(x), iz = Math.floor(z); let fx = x - ix, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  return lerp(lerp(hash2(ix, iz, s), hash2(ix + 1, iz, s), fx), lerp(hash2(ix, iz + 1, s), hash2(ix + 1, iz + 1, s), fx), fz);
}
function fbm(x, z, s, o = 4) {
  let a = 0.5, f = 1, v = 0, n = 0;
  for (let i = 0; i < o; i++) { v += a * vnoise(x * f, z * f, s + i * 17); n += a; a *= 0.5; f *= 2.03; }
  return v / n;
}

const creekX = z => 55 * Math.sin(z * 0.011) + 22 * Math.sin(z * 0.029 + 1.3);
const creekS = z => 0.605 * Math.cos(z * 0.011) + 0.638 * Math.cos(z * 0.029 + 1.3);
const creekD = (x, z) => { const s = creekS(z); return Math.abs(x - creekX(z)) / Math.sqrt(1 + s * s); };
const LAKE = { x: creekX(-270), z: -270, r: 36 };
const FORDS = [75, 25, -150, -205];
const BRIDGES = [185, -60].map(z => ({ z, x: creekX(z), half: 8 * Math.sqrt(1 + creekS(z) ** 2) + 1.2, top: 1.5 }));
const FALL = { z: 97, x: 0, side: -1 };
FALL.x = creekX(FALL.z) - 5.4 * Math.sqrt(1 + creekS(FALL.z) ** 2);

const SITE_DEF = [
  ['start', 'start', 'Точка высадки', 285, 20, 10],
  ['A1', 'aband', 'Лагерь «Брод»', 215, 24, 15],
  ['T1', 'tower', 'Вышка 1', 165, -22, 6],
  ['T2', 'tower', 'Вышка 2', 120, 26, 6],
  ['E1', 'enemy', 'Лагерь «Альфа»', 60, -34, 20],
  ['A2', 'aband', 'Лагерь «Перекат»', -10, 26, 15],
  ['T3', 'tower', 'Вышка 3', -50, -24, 6],
  ['T4', 'tower', 'Вышка 4', -88, 24, 6],
  ['E2', 'enemy', 'Лагерь «Браво»', -128, 36, 21],
  ['A3', 'aband', 'Лагерь «Затон»', -172, -26, 15],
  ['T5', 'tower', 'Вышка 5', -198, 24, 6],
  ['T6', 'tower', 'Вышка 6', -222, -30, 6],
  ['F', 'final', 'База «Прилив»', -262, 58, 30],
];
const SITES = SITE_DEF.map(([id, type, name, z, off, r]) => ({ id, type, name, x: creekX(z) + off, z, r }));
const SIDE = {}; SITE_DEF.forEach(d => { SIDE[d[0]] = Math.sign(d[4]); });

// тропы: [z, смещение от ручья]
const PATHS = [
  [[285, 20], [250, 22], [215, 24], [194, 17], [185, 14], [185, -14], [165, -20], [130, -24], [90, -26], [60, -30], [36, -20], [25, -13], [25, 13], [8, 20], [-10, 26], [-40, 23], [-60, 16], [-60, -16], [-50, -22]],
  [[-60, 16], [-88, 21], [-128, 32], [-150, 14], [-150, -14], [-172, -24], [-198, -18], [-205, -13], [-205, 13], [-225, 32], [-240, 48], [-262, 56]],
  [[60, -30], [75, -14], [75, 14], [100, 22], [120, 25]],
  [[-172, -24], [-222, -29]], [[-205, 13], [-198, 22]],
];

const H = new Float32Array(NV * NV);
const pathM = new Float32Array(NV * NV), shadeM = new Float32Array(NV * NV);

function creekProfile(d, bed) {
  if (d < 1.8) return bed;
  if (d < 4.4) return lerp(bed, 0, (d - 1.8) / 2.6);
  if (d < 8) return lerp(0, 1.3, (d - 4.4) / 3.6);
  return 1.3 + (d - 8) * 0.23;
}
function buildHeights() {
  for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) {
    const x = i * STEP - HALF, z = j * STEP - HALF;
    let h = 2 + 11 * smooth(0.18, 0.86, fbm(x / 95 + 7, z / 95 + 3, 11, 4)) + 0.9 * (vnoise(x / 11, z / 11, 5) - 0.3);
    const edge = Math.max(Math.abs(x), Math.abs(z));
    h += 16 * smooth(278, 318, edge);
    const d = creekD(x, z), wob = (vnoise(x / 7, z / 7, 31) - 0.5) * 1.6;
    let ford = 0; for (const f of FORDS) ford = Math.max(ford, 1 - smooth(4, 10, Math.abs(z - f)));
    const prof = creekProfile(Math.max(0, d + (d > 3 ? wob : 0)), lerp(-1.3, -0.35, ford));
    h = Math.min(h, prof + (d > 12 ? wob * 0.5 : 0));
    for (const s of SITES) {
      const ds = Math.hypot(x - s.x, z - s.z);
      if (ds < s.r + 10) h = lerp(1.6 + (vnoise(x / 4, z / 4, 9) - 0.5) * 0.12, h, smooth(s.r, s.r + 10, ds));
    }
    // уступ с водопадом
    const wf = Math.hypot(x - (FALL.x - 7.5), (z - FALL.z) * 0.8);
    h = lerp(4.6, h, smooth(4, 11, wf));
    h = Math.min(h, d < 8 ? prof : 99);
    const dl = Math.hypot(x - LAKE.x, z - LAKE.z) + wob * 0.8;
    const lp = dl < 20 ? -2.8 : dl < 36 ? lerp(-2.8, 0, smooth(18, 37.5, dl)) : dl < 41 ? lerp(0, 1.5, (dl - 36) / 5) : 1.5 + (dl - 41) * 0.3;
    h = Math.min(h, lp);
    for (const b of BRIDGES) for (const e of [-1, 1]) {
      const db = Math.hypot(x - (b.x + e * (b.half + 1.5)), z - b.z);
      h = lerp(1.42, h, smooth(3, 7.5, db));
    }
    H[j * NV + i] = h;
  }
  // тропы
  for (const p of PATHS) for (let k = 0; k < p.length - 1; k++) {
    const [z0, o0] = p[k], [z1, o1] = p[k + 1];
    const n = Math.ceil(Math.max(Math.abs(z1 - z0), Math.abs(o1 - o0)) * 1.2);
    for (let q = 0; q <= n; q++) {
      const t = q / n, z = lerp(z0, z1, t), x = creekX(z) + lerp(o0, o1, t) + (vnoise(z / 9, 3, 77) - 0.5) * 2;
      const ci = Math.round((x + HALF) / STEP), cj = Math.round((z + HALF) / STEP);
      for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) {
        if (i < 0 || j < 0 || i > N || j > N) continue;
        const d = Math.hypot(i * STEP - HALF - x, j * STEP - HALF - z), v = 1 - smooth(0.9, 3.2, d), id = j * NV + i;
        if (v > pathM[id]) pathM[id] = v;
      }
    }
  }
}
function sampleGrid(A, x, z) {
  let gx = (x + HALF) / STEP, gz = (z + HALF) / STEP;
  gx = gx < 0 ? 0 : gx > N - 0.0001 ? N - 0.0001 : gx; gz = gz < 0 ? 0 : gz > N - 0.0001 ? N - 0.0001 : gz;
  const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, k = j * NV + i;
  return (A[k] * (1 - fx) + A[k + 1] * fx) * (1 - fz) + (A[k + NV] * (1 - fx) + A[k + NV + 1] * fx) * fz;
}
const getH = (x, z) => sampleGrid(H, x, z);

/* ───────────────────────── общие uniform'ы и материалы ───────────────────────── */
const U = {
  uTime: { value: 0 }, uWind: { value: 1 },
  uPush: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -999, 0, 1)) },
  uBlast: { value: Array.from({ length: 3 }, () => new THREE.Vector4(0, 0, 0, 1)) },
  uNoise: { value: null }, uHMap: { value: null }, uCMap: { value: null },
};
const WIND_GLSL = /* glsl */`
uniform float uTime, uWind; uniform vec4 uPush[8]; uniform vec4 uBlast[3];
vec2 windAt(vec2 p){
  float g = 0.5 + 0.5*sin(p.x*0.045 + p.y*0.03 - uTime*0.8);
  float q = sin(uTime*2.1 + p.x*0.35 + p.y*0.27);
  return vec2(0.85, 0.5) * uWind * (0.25 + 0.75*g*g + 0.28*q);
}
vec2 blastAt(vec2 p){
  vec2 o = vec2(0.0);
  for(int i=0;i<3;i++){ vec4 b = uBlast[i]; vec2 d = p - b.xy; float l = length(d) + 0.01;
    o += d/l * b.z * (1.0 - smoothstep(0.0, b.w, l)); }
  return o;
}
vec3 pushAt(vec3 p, float extra){
  vec3 o = vec3(0.0);
  for(int i=0;i<8;i++){ vec4 b = uPush[i]; vec2 d = p.xz - b.xz; float l = length(d) + 0.001;
    float f = (1.0 - smoothstep(b.w*0.25, b.w + extra, l)) * step(abs(b.y - p.y), 1.6);
    o.xy += d/l * f; o.z = max(o.z, f); }
  return o;
}`;
const FLAT_NORMAL = 'float faceDirection = 1.0; vec3 normal = normalize( vNormal ); vec3 nonPerturbedNormal = normal;';

function noiseTexture() {
  const S = 256, d = new Uint8Array(S * S * 4), a = new Float32Array(S * S), b = new Float32Array(S * S);
  const per = (x, y, p, s) => { // периодический value noise
    const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); const m = v => ((v % p) + p) % p;
    return lerp(lerp(hash2(m(ix), m(iy), s), hash2(m(ix + 1), m(iy), s), fx), lerp(hash2(m(ix), m(iy + 1), s), hash2(m(ix + 1), m(iy + 1), s), fx), fy);
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    a[y * S + x] = 0.5 * per(u * 8, v * 8, 8, 1) + 0.28 * per(u * 16, v * 16, 16, 2) + 0.22 * per(u * 32, v * 32, 32, 3);
    b[y * S + x] = 0.35 * per(u * 32, v * 32, 32, 4) + 0.35 * per(u * 64, v * 64, 64, 5) + 0.3 * per(u * 128, v * 128, 128, 6);
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, X = (x + 1) % S, Y = (y + 1) % S;
    d[i * 4] = a[i] * 255; d[i * 4 + 1] = b[i] * 255;
    d[i * 4 + 2] = clamp(128 + (a[y * S + X] - a[i]) * 1400, 0, 255); d[i * 4 + 3] = clamp(128 + (a[Y * S + x] - a[i]) * 1400, 0, 255);
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}

// Атлас листвы и коры (рисуется на canvas, затем правим цвет прозрачных пикселей, чтобы не было тёмной каймы)
const inset = (x, y, w, h, p = 6) => [(x + p) / 1024, (y + p) / 1024, (x + w - p) / 1024, (y + h - p) / 1024];
const RG = { leaf: inset(0, 0, 512, 512), pine: inset(512, 0, 512, 512), small: inset(0, 512, 512, 512), bark: inset(512, 512, 256, 512, 12), birch: inset(768, 512, 256, 512, 12) };
function atlasTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
  const c = cv.getContext('2d', { willReadFrequently: true }), r = mulberry(4242);
  const col = (l, w = 0) => `rgb(${255 * l * (0.86 + w) | 0},${255 * l | 0},${255 * l * (0.66 - w * 0.4) | 0})`;
  const leaf = (x, y, a, L, W, f) => {
    c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = f; c.beginPath(); c.moveTo(0, 0);
    c.quadraticCurveTo(L * 0.45, -W, L, 0); c.quadraticCurveTo(L * 0.45, W, 0, 0); c.fill();
    c.strokeStyle = 'rgba(0,0,0,.14)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(0, 0); c.lineTo(L * 0.9, 0); c.stroke(); c.restore();
  };
  // крупные листья
  for (let i = 0; i < 330; i++) {
    const t = i / 330, a = r() * 6.283, q = Math.sqrt(r()) * 205;
    const x = 256 + Math.cos(a) * q, y = 256 + Math.sin(a) * q * 0.94, L = 30 + r() * 24;
    leaf(x, y, a + (r() - 0.5) * 2.2, L, L * 0.36, col(0.42 + 0.5 * t + r() * 0.1, r() * 0.12));
  }
  // мелкие листья на висячих веточках
  for (let k = 0; k < 26; k++) {
    let x = 256 + (r() - 0.5) * 330, y = 545 + r() * 170; const dx = (r() - 0.5) * 1.3, n = 14 + (r() * 14 | 0);
    c.strokeStyle = 'rgb(120,95,60)'; c.lineWidth = 3; c.beginPath(); c.moveTo(x, y); c.lineTo(x + dx * n * 9, Math.min(995, y + n * 10)); c.stroke();
    for (let i = 0; i < n; i++) {
      x += dx * 9; y += 10; if (y > 990 || x < 20 || x > 492) break;
      for (let q = 0; q < 2; q++) leaf(x, y, r() * 6.283, 17 + r() * 11, 7 + r() * 3, col(0.55 + r() * 0.42, r() * 0.18));
    }
  }
  // еловая лапа: основание внизу региона
  const twig = (x, y, a, len, w, l) => {
    c.strokeStyle = 'rgb(105,85,60)'; c.lineWidth = w; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); c.stroke();
    for (let q = 4; q < len; q += 3.2) for (const s of [-1, 1]) {
      const nl = (22 + r() * 9) * (1 - 0.55 * q / len), na = a + s * (0.75 + r() * 0.3), px = x + Math.cos(a) * q, py = y + Math.sin(a) * q;
      c.strokeStyle = col(l + r() * 0.32, 0); c.lineWidth = 3.2; c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl); c.stroke();
    }
  };
  for (let i = 0; i < 11; i++) for (const s of [-1, 1]) { const t = i / 11; twig(768, 492 - t * 400, -Math.PI / 2 + s * (0.95 - t * 0.3), (205 - 130 * t) * (0.85 + r() * 0.2), 5, 0.5); }
  twig(768, 505, -Math.PI / 2, 470, 8, 0.62);
  // кора
  c.fillStyle = 'rgb(150,140,128)'; c.fillRect(512, 512, 256, 512);
  for (let i = 0; i < 420; i++) {
    const l = 60 + r() * 150 | 0; c.strokeStyle = `rgba(${l},${l * 0.93 | 0},${l * 0.84 | 0},.55)`; c.lineWidth = 2 + r() * 5;
    let x = 512 + r() * 256, y = 512 + r() * 500; c.beginPath(); c.moveTo(x, y);
    for (let k = 0; k < 4; k++) { x = clamp(x + (r() - 0.5) * 16, 512, 768); y = Math.min(1024, y + 12 + r() * 26); c.lineTo(x, y); } c.stroke();
  }
  c.fillStyle = 'rgb(232,230,222)'; c.fillRect(768, 512, 256, 512);
  for (let i = 0; i < 130; i++) {
    const l = r() < 0.6 ? 45 : 175; c.fillStyle = `rgba(${l},${l},${l},.8)`; const w = 12 + r() * 60;
    c.beginPath(); c.ellipse(768 + r() * 256, 512 + r() * 512, w * 0.5, 1.5 + r() * 4, (r() - 0.5) * 0.2, 0, 7); c.fill();
  }
  const im = c.getImageData(0, 0, 1024, 1024).data, d = new Uint8Array(im.length);
  for (let i = 0; i < im.length; i += 4) {
    const a = im[i + 3];
    if (a < 24) { d[i] = 150; d[i + 1] = 172; d[i + 2] = 112; } else { d[i] = im[i]; d[i + 1] = im[i + 1]; d[i + 2] = im[i + 2]; }
    d[i + 3] = a;
  }
  // непрозрачная кора — до края региона
  const t = new THREE.DataTexture(d, 1024, 1024, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = G.isMobile ? 2 : 4; t.needsUpdate = true; return t;
}

// Листва/стволы: инстансы, ветер в мировых координатах, расталкивание для кустов
function foliageMaterial(tex, mode) { // mode: tree | bush
  const m = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uTime: U.uTime, uWind: U.uWind, uPush: U.uPush, uBlast: U.uBlast });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aFlut;\n' + WIND_GLSL)
      .replace('#include <project_vertex>', /* glsl */`
      vec4 wp = vec4( transformed, 1.0 );
      vec3 wb = vec3(0.0);
      #ifdef USE_INSTANCING
        wp = instanceMatrix * wp; wb = instanceMatrix[3].xyz;
      #endif
      wp = modelMatrix * wp;
      float hh = max(0.0, wp.y - wb.y);
      vec2 wnd = windAt(wb.xz), bl = blastAt(wb.xz);
      ${mode === 'bush' ? /* glsl */`
        float k = min(hh*hh, 1.6);
        vec3 pu = pushAt(wb + vec3(0.0,0.1,0.0), 0.9);
        wp.xz += (wnd*0.10 + bl*0.55 + pu.xy*0.5) * k;
        wp.y -= (pu.z*0.30 + min(length(bl),1.0)*0.25) * hh;
        float fa = 0.045;` : /* glsl */`
        float k = hh*hh*0.0042;
        wp.xz += (wnd + bl*0.8) * k;
        float fa = 0.075;`}
      float ph = dot(wp.xyz, vec3(1.7,1.1,1.9));
      wp.xyz += aFlut * fa * (0.5+uWind*0.5) * vec3(sin(uTime*3.7+ph), 0.7*sin(uTime*4.3+ph*1.3), cos(uTime*3.1+ph));
      vec4 mvPosition = viewMatrix * wp;
      gl_Position = projectionMatrix * mvPosition;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <map_fragment>', /* glsl */`
      if (vViewPosition.z < 0.75) discard;
      vec4 tx = texture2D( map, vMapUv );
      vec2 du = dFdx(vMapUv)*1024.0, dv = dFdy(vMapUv)*1024.0;
      float mip = max(0.0, 0.5*log2(max(dot(du,du), dot(dv,dv))));
      tx.a = tx.a * (1.0 + mip*0.30);
      diffuseColor *= vec4(tx.rgb, tx.a);`)
      .replace('#include <normal_fragment_begin>', FLAT_NORMAL);
  };
  m.customProgramCacheKey = () => 'fol_' + mode; return m;
}
// Реквизит и камни: цвет вершин + «грязь» из шума
function propMaterial(noise = 1) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = s => {
    s.uniforms.uNoise = U.uNoise;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <project_vertex>', `#include <project_vertex>
      vec4 wq = vec4(transformed,1.0);
      #ifdef USE_INSTANCING
        wq = instanceMatrix * wq;
      #endif
      vWp = (modelMatrix * wq).xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; uniform sampler2D uNoise;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      float gr = texture2D(uNoise, vec2(vWp.x+vWp.z*0.7, vWp.y*1.4+vWp.z*0.3)*0.32).g*0.6 + texture2D(uNoise, vec2(vWp.x-vWp.z, vWp.y+vWp.x*0.2)*0.11).r*0.5;
      diffuseColor.rgb *= mix(1.0, 0.52 + 0.9*gr, ${noise.toFixed(2)});`);
  };
  m.customProgramCacheKey = () => 'prop_' + noise; return m;
}

/* ───────────────────────── построитель геометрии ───────────────────────── */
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _s = new THREE.Vector3(), _n3 = new THREE.Matrix3();
const UP = new THREE.Vector3(0, 1, 0);
const C = h => h.isColor ? h : new THREE.Color(h);
const tpl = g => { const t = g.index ? g.toNonIndexed() : g; return { p: t.attributes.position.array, n: t.attributes.normal.array, u: t.attributes.uv ? t.attributes.uv.array : null }; };
let T = null;
function templates() {
  const cyl = (n, a = 0.5, b = 0.5, open = false) => tpl(new THREE.CylinderGeometry(a, b, 1, n, 1, open));
  // палатка-призма: основание 1×1, высота 1, конёк вдоль Z
  const tri = (a) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.computeVertexNormals(); return tpl(g); };
  const A = [-0.5, -0.5, 0.5], B = [0.5, -0.5, 0.5], D = [0, 0.5, 0.5], E = [-0.5, -0.5, -0.5], F = [0.5, -0.5, -0.5], K = [0, 0.5, -0.5];
  T = {
    box: tpl(new THREE.BoxGeometry(1, 1, 1)), c6: cyl(6), c8: cyl(8), c12: cyl(12), cone: cyl(8, 0.02, 0.5), taper: cyl(4, 0.42, 0.56),
    ico: tpl(new THREE.IcosahedronGeometry(0.5, 0)), ico1: tpl(new THREE.IcosahedronGeometry(0.5, 1)),
    roof: tri([...B, ...F, ...K, ...B, ...K, ...D, ...E, ...A, ...D, ...E, ...D, ...K]), gable: tri([...A, ...B, ...D, ...F, ...E, ...K]),
    ring: tpl(new THREE.TorusGeometry(0.5, 0.05, 4, 14)),
    bag: tpl(new THREE.LatheGeometry([[0.02, -0.5], [0.34, -0.47], [0.5, -0.26], [0.5, 0.26], [0.34, 0.47], [0.02, 0.5]].map(q => new THREE.Vector2(...q)), 7)),
  };
}
class GB {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.f = []; }
  get count() { return this.p.length / 3; }
  add(t, m, color, ao = 0.28, rg = null, flut = 0) {
    const c = C(color), e = m.elements; _n3.getNormalMatrix(m); const k = _n3.elements;
    for (let i = 0; i < t.p.length; i += 3) {
      const x = t.p[i], y = t.p[i + 1], z = t.p[i + 2], a = t.n[i], b = t.n[i + 1], d = t.n[i + 2];
      this.p.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      let nx = k[0] * a + k[3] * b + k[6] * d, ny = k[1] * a + k[4] * b + k[7] * d, nz = k[2] * a + k[5] * b + k[8] * d; const l = Math.hypot(nx, ny, nz) || 1;
      this.n.push(nx / l, ny / l, nz / l);
      const s = 1 - ao * (0.5 - y); this.c.push(c.r * s, c.g * s, c.b * s);
      if (rg) { const j = i / 3 * 2; this.u.push(lerp(rg[0], rg[2], t.u[j]), lerp(rg[1], rg[3], t.u[j + 1])); } else this.u.push(0, 0);
      this.f.push(flut);
    }
    return this;
  }
  mat(x, y, z, sx, sy, sz, ry = 0, rx = 0, rz = 0) { return _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)); }
  box(x, y, z, sx, sy, sz, col, ry, rx, rz) { return this.add(T.box, this.mat(x, y, z, sx, sy, sz, ry, rx, rz), col); }
  cyl(x, y, z, r, h, col, ry, rx, rz, t = T.c8) { return this.add(t, this.mat(x, y, z, r * 2, h, r * 2, ry, rx, rz), col); }
  beam(x0, y0, z0, x1, y1, z1, th, col, t = T.box, rg = null, r1 = 1) {
    _w.set(x1 - x0, y1 - y0, z1 - z0); const L = _w.length();
    _q.setFromUnitVectors(UP, _w.multiplyScalar(1 / L));
    return this.add(t, _m.compose(_v.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), _q, _s.set(th, L, th)), col, 0.1, rg);
  }
  // карточка листвы: центр c, полуоси a (вправо) и b (вверх), нормаль — от центра кроны
  card(c, a, b, rg, col, nc, ny = 0.35) {
    const P = [[-1, -1, 0, 1], [1, -1, 1, 1], [1, 1, 1, 0], [-1, -1, 0, 1], [1, 1, 1, 0], [-1, 1, 0, 0]];
    for (const [i, j, u, v] of P) {
      const x = c.x + a.x * i + b.x * j, y = c.y + a.y * i + b.y * j, z = c.z + a.z * i + b.z * j;
      this.p.push(x, y, z);
      let nx = x - nc.x, nyy = y - nc.y, nz = z - nc.z; const l = Math.hypot(nx, nyy, nz) || 1; nx /= l; nyy = nyy / l + ny; nz /= l; const m = Math.hypot(nx, nyy, nz) || 1;
      this.n.push(nx / m, nyy / m, nz / m); this.c.push(col.r, col.g, col.b);
      this.u.push(lerp(rg[0], rg[2], u), lerp(rg[1], rg[3], v)); this.f.push(1);
    }
  }
  build(foliage) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (foliage) { g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('aFlut', new THREE.Float32BufferAttribute(this.f, 1)); }
    g.computeBoundingSphere(); return g;
  }
}

/* ───────────────────────── наборы инстансов с отсечением ───────────────────────── */
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4();
class InstSet {
  constructor(name, geos, mat, nearD, farD, cap) {
    this.cap = cap; this.n = 0; this.nearD = nearD; this.farD = farD;
    this.m = new Float32Array(cap * 16); this.c = new Float32Array(cap * 3); this.b = new Float32Array(cap * 4); // b: x,y,z,радиус
    this.meshes = geos.map((g, i) => {
      const im = new THREE.InstancedMesh(g, mat, cap); im.name = name + i; im.frustumCulled = false; im.matrixAutoUpdate = false; im.count = 0;
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.instanceColor.setUsage(THREE.DynamicDrawUsage);
      G.scene.add(im); return im;
    });
    SETS.push(this);
  }
  push(mat, col, x, y, z, r) { const i = this.n++; if (i >= this.cap) { this.n--; return -1; } this.m.set(mat.elements, i * 16); col.toArray(this.c, i * 3); this.b.set([x, y, z, r], i * 4); return i; }
  setM(i, mat) { this.m.set(mat.elements, i * 16); }
  cull(cx, cz) {
    const L = this.meshes, two = L.length > 1; let a = 0, b = 0; const { m, c, b: B } = this, P = _fr.planes;
    const A = L[0], am = A.instanceMatrix.array, ac = A.instanceColor.array, F = two ? L[1] : null, fm = F && F.instanceMatrix.array, fc = F && F.instanceColor.array;
    const n2 = this.nearD * this.nearD, f2 = this.farD * this.farD;
    for (let i = 0; i < this.n; i++) {
      const k = i * 4, x = B[k], z = B[k + 2], dx = x - cx, dz = z - cz, d = dx * dx + dz * dz; if (d > f2) continue;
      const y = B[k + 1], r = -B[k + 3]; let out = false;
      for (let q = 0; q < 4; q++) { const p = P[q]; if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < r) { out = true; break; } }
      if (out) continue;
      const near = !two || d < n2, o = near ? a++ : b++, dm = near ? am : fm, dc = near ? ac : fc;
      const s = i * 16, t = o * 16; for (let q = 0; q < 16; q++) dm[t + q] = m[s + q];
      dc[o * 3] = c[i * 3]; dc[o * 3 + 1] = c[i * 3 + 1]; dc[o * 3 + 2] = c[i * 3 + 2];
    }
    flush(A, a); if (two) flush(F, b);
  }
}
function flush(im, n) {
  im.count = n; im.visible = n > 0; if (!n) return;
  for (const [at, k] of [[im.instanceMatrix, 16], [im.instanceColor, 3]]) { at.clearUpdateRanges(); at.addUpdateRange(0, n * k); at.needsUpdate = true; }
}
const SETS = [];
let cullDirty = true; const lastC = new THREE.Matrix4();
function cullAll() {
  const cam = G.camera; let cx = W.playerSpawn.x, cz = W.playerSpawn.z;
  if (cam) {
    cam.updateWorldMatrix(true, false); const e = cam.matrixWorld.elements, l = lastC.elements;
    _pm.copy(cam.matrixWorld).invert(); _pm.premultiply(cam.projectionMatrix);
    let ch = cullDirty; const p = _pm.elements;
    for (let i = 0; i < 12 && !ch; i++) if (Math.abs(p[i] - l[i]) > 0.006) ch = true;
    for (let i = 12; i < 16 && !ch; i++) if (Math.abs(p[i] - l[i]) > 0.15) ch = true;
    if (!ch) return; lastC.copy(_pm); _fr.setFromProjectionMatrix(_pm); cx = e[12]; cz = e[14];
  } else if (!cullDirty) return; else for (const p of _fr.planes) { p.normal.set(0, 0, 0); p.constant = 1; }
  cullDirty = false; for (const s of SETS) s.cull(cx, cz);
}

/* ───────────────────────── сетка препятствий и лучи ───────────────────────── */
// s: 0 — вертикальный цилиндр, 1 — эллипсоид, 2 — бокс
const grid = new Array(GN * GN).fill(null);
const cellOf = v => { const c = Math.floor((v + HALF) / CELL); return c < 0 ? 0 : c >= GN ? GN - 1 : c; };
function gridAdd(o) {
  const x0 = o.s === 2 ? o.x0 : o.x - o.r, x1 = o.s === 2 ? o.x1 : o.x + o.r, z0 = o.s === 2 ? o.z0 : o.z - o.r, z1 = o.s === 2 ? o.z1 : o.z + o.r;
  for (let j = cellOf(z0), J = cellOf(z1); j <= J; j++) for (let i = cellOf(x0), I = cellOf(x1); i <= I; i++) (grid[j * GN + i] ||= []).push(o);
  return o;
}
function gridDel(o) { o.dead = true; for (let i = 0; i < grid.length; i++) { const a = grid[i]; if (a) { const k = a.indexOf(o); if (k >= 0) a.splice(k, 1); } } }

let hitO = null, hitT = 1;
function trace(ax, ay, az, bx, by, bz, los, skip) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, aa = dx * dx + dz * dz;
  let cx = Math.floor((ax + HALF) / CELL), cz = Math.floor((az + HALF) / CELL);
  const ex = Math.floor((bx + HALF) / CELL), ez = Math.floor((bz + HALF) / CELL);
  const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  const tdx = dx ? CELL / Math.abs(dx) : Infinity, tdz = dz ? CELL / Math.abs(dz) : Infinity;
  let tx = dx ? ((cx + (dx > 0 ? 1 : 0)) * CELL - HALF - ax) / dx : Infinity, tz = dz ? ((cz + (dz > 0 ? 1 : 0)) * CELL - HALF - az) / dz : Infinity;
  for (let guard = 0; guard < 220; guard++) {
    if (cx >= 0 && cz >= 0 && cx < GN && cz < GN) {
      const arr = grid[cz * GN + cx];
      if (arr) for (let i = 0; i < arr.length; i++) {
        const o = arr[i]; if (o === skip) continue;
        if (los && (o.thin || (o.s === 2 && o.mat !== 'stone' && o.mat !== 'metal'))) continue;
        let t = -1;
        if (o.s === 2) {
          let t0 = 0, t1 = hitT;
          if (dx) { const a = (o.x0 - ax) / dx, b = (o.x1 - ax) / dx; if (a < b) { if (a > t0) t0 = a; if (b < t1) t1 = b; } else { if (b > t0) t0 = b; if (a < t1) t1 = a; } } else if (ax < o.x0 || ax > o.x1) continue;
          if (dy) { const a = (o.y0 - ay) / dy, b = (o.y1 - ay) / dy; if (a < b) { if (a > t0) t0 = a; if (b < t1) t1 = b; } else { if (b > t0) t0 = b; if (a < t1) t1 = a; } } else if (ay < o.y0 || ay > o.y1) continue;
          if (dz) { const a = (o.z0 - az) / dz, b = (o.z1 - az) / dz; if (a < b) { if (a > t0) t0 = a; if (b < t1) t1 = b; } else { if (b > t0) t0 = b; if (a < t1) t1 = a; } } else if (az < o.z0 || az > o.z1) continue;
          if (t0 > t1 || t0 <= 0) continue; t = t0;   // старт внутри бокса не считаем попаданием
        } else if (o.s === 0) {
          const fx = ax - o.x, fz = az - o.z, c = fx * fx + fz * fz - o.r * o.r;
          if (c > 0 && aa > 0) { const b = fx * dx + fz * dz, D = b * b - aa * c; if (b < 0 && D >= 0) { const q = (-b - Math.sqrt(D)) / aa, y = ay + dy * q; if (y >= o.y0 && y <= o.y1) t = q; } }
          if (t < 0 && dy < 0 && ay > o.y1) { const q = (o.y1 - ay) / dy, px = fx + dx * q, pz = fz + dz * q; if (px * px + pz * pz <= o.r * o.r) t = q; }
          if (t < 0) continue;
        } else {
          const k = o.r / o.ry, fx = ax - o.x, fy = (ay - o.y) * k, fz = az - o.z, ey = dy * k, A = aa + ey * ey, b = fx * dx + fy * ey + fz * dz, c = fx * fx + fy * fy + fz * fz - o.r * o.r;
          if (c <= 0 || b >= 0) continue; const D = b * b - A * c; if (D < 0) continue; t = (-b - Math.sqrt(D)) / A;
        }
        if (t <= hitT) { if (los) { hitO = o; return; } hitT = t; hitO = o; }
      }
    }
    if (cx === ex && cz === ez) return;
    if (tx < tz) { if (tx > hitT) return; cx += sx; tx += tdx; } else { if (tz > hitT) return; cz += sz; tz += tdz; }
  }
}
let maxH = 0;
function terrainT(ax, ay, az, bx, by, bz, tMax, step) { // первая точка под землёй или -1
  if (ay > maxH && by > maxH) return -1;
  const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dz) * tMax, n = clamp(Math.ceil(L / step), 1, 160);
  let pt = 0; if (ay < getH(ax, az) - 0.02) return 0;
  for (let i = 1; i <= n; i++) {
    const t = tMax * i / n;
    if (ay + dy * t < getH(ax + dx * t, az + dz * t)) {
      let lo = pt, hi = t; const it = clamp(Math.ceil(Math.log2((L / n + Math.abs(dy) * tMax / n) / 0.02)), 4, 14); for (let k = 0; k < it; k++) { const m = (lo + hi) / 2; if (ay + dy * m < getH(ax + dx * m, az + dz * m)) hi = m; else lo = m; }
      return hi;
    }
    pt = t;
  }
  return -1;
}
function segHit(a, b, opts) {
  hitO = null; hitT = 1; const skip = opts ? opts.skip : undefined;
  trace(a.x, a.y, a.z, b.x, b.y, b.z, false, skip || undefined);
  let type = hitO ? hitO.type : null, mat = hitO ? hitO.mat : null, ref = hitO, thin = hitO ? !!hitO.thin : false;
  const tt = terrainT(a.x, a.y, a.z, b.x, b.y, b.z, hitT, 1.8);
  if (tt >= 0 && tt <= hitT) { hitT = tt; type = 'terrain'; mat = 'dirt'; ref = null; thin = false; }
  if (!(opts && opts.noWater) && a.y > 0 && b.y <= 0) {
    const t = a.y / (a.y - b.y);
    if (t < hitT && getH(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) < 0) { hitT = t; type = 'water'; mat = 'water'; ref = null; thin = false; }
  }
  if (!type) return null;
  return { t: hitT, point: new THREE.Vector3(a.x + (b.x - a.x) * hitT, a.y + (b.y - a.y) * hitT, a.z + (b.z - a.z) * hitT), type, mat, ref, thin };
}
function los(a, b) {
  hitO = null; hitT = 1; trace(a.x, a.y, a.z, b.x, b.y, b.z, true, undefined);
  return !hitO && terrainT(a.x, a.y, a.z, b.x, b.y, b.z, 1, 2.5) < 0;
}

function resolveCircle(pos, rad) {
  let moved = false; const lim = HALF - 8;
  for (let it = 0; it < 2; it++) {
    let any = false;
    const i0 = cellOf(pos.x - rad), i1 = cellOf(pos.x + rad), j0 = cellOf(pos.z - rad), j1 = cellOf(pos.z + rad);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const arr = grid[j * GN + i]; if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const o = arr[k]; if (o.solid === false || pos.y + STEP_UP >= o.y1 || pos.y + 1.4 <= o.y0) continue;
        if (o.s === 2) {
          const nx = pos.x < o.x0 ? o.x0 : pos.x > o.x1 ? o.x1 : pos.x, nz = pos.z < o.z0 ? o.z0 : pos.z > o.z1 ? o.z1 : pos.z;
          const dx = pos.x - nx, dz = pos.z - nz, d2 = dx * dx + dz * dz; if (d2 >= rad * rad) continue;
          if (d2 > 1e-9) { const d = Math.sqrt(d2), f = (rad - d) / d; pos.x += dx * f; pos.z += dz * f; }
          else {
            const l = pos.x - o.x0, r = o.x1 - pos.x, t = pos.z - o.z0, b = o.z1 - pos.z, m = Math.min(l, r, t, b);
            if (m === l) pos.x = o.x0 - rad; else if (m === r) pos.x = o.x1 + rad; else if (m === t) pos.z = o.z0 - rad; else pos.z = o.z1 + rad;
          }
          any = true;
        } else {
          const dx = pos.x - o.x, dz = pos.z - o.z, R = rad + o.r * (o.s === 1 ? 0.93 : 1), d2 = dx * dx + dz * dz; if (d2 >= R * R) continue;
          const d = Math.sqrt(d2); if (d < 1e-4) pos.x += R; else { const f = (R - d) / d; pos.x += dx * f; pos.z += dz * f; }
          any = true;
        }
      }
    }
    if (!any) break; moved = true;
  }
  if (pos.x < -lim || pos.x > lim) { pos.x = clamp(pos.x, -lim, lim); moved = true; }
  if (pos.z < -lim || pos.z > lim) { pos.z = clamp(pos.z, -lim, lim); moved = true; }
  return moved;
}
const platforms = [];
function ground(x, z, y) {
  let g = getH(x, z); if (y === undefined) return g;
  for (let i = 0; i < platforms.length; i++) { const p = platforms[i]; if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1 && y >= p.top - 1 && p.top > g) g = p.top; }
  const arr = grid[cellOf(z) * GN + cellOf(x)];
  if (arr) for (let i = 0; i < arr.length; i++) {
    const o = arr[i]; if (!o.stand) continue; let t;
    if (o.s === 2) { if (x < o.x0 || x > o.x1 || z < o.z0 || z > o.z1) continue; t = o.y1; }
    else { const d2 = (x - o.x) ** 2 + (z - o.z) ** 2, r2 = o.r * o.r; if (d2 > r2) continue; t = o.s === 1 ? o.y + o.ry * Math.sqrt(1 - d2 / r2) : o.y1; }
    if (y >= t - STEP_UP && t > g) g = t;
  }
  return g;
}

/* ───────────────────────── перезапуск ───────────────────────── */
const temps = [], felled = [], erased = []; let base = null;
const temp = o => { gridAdd(o); if (base) temps.push(o); return o; };   // препятствие, появившееся по ходу игры
function snapshot() {
  const br = new Set(); for (const a of grid) if (a) for (const o of a) if (o.hp !== undefined && o.s === 2) br.add(o);
  base = { br: [...br].map(o => [o, o.hp]), mines: mines.slice(), stumps: stumpSet.n, items: items.map(i => [i.type, i.pos.x, i.pos.z, { sub: i.sub, amount: i.amount, name: i.name, text: i.text, y: i.pos.y }]) };
}
function reset() { // мир как в начале игры: предметы, ящики, бочки, мины, деревья, устройства
  for (const s of shaking) poseTree(s, 0, 0);
  falling.length = shaking.length = boom.length = 0;
  for (const o of temps) gridDel(o); temps.length = 0; stumpSet.n = base.stumps;
  for (const t of felled) { t.set.m.set(t.orig[0], t.i * 16); t.set.b[t.i * 4 + 3] = t.orig[1]; t.down = t.dead = false; gridAdd(t); } felled.length = 0;
  for (const t of treesList) { t.chops = 0; t.hp = 110; }
  for (const [sg, st, arr] of erased) { const at = sg.mesh.geometry.attributes.position; at.array.set(arr, st * 3); at.addUpdateRange(st * 3, arr.length); at.needsUpdate = true; } erased.length = 0;
  for (const [o, hp] of base.br) { o.hp = hp; if (o.dead) { o.dead = false; gridAdd(o); } }
  mines.splice(0, mines.length, ...base.mines);
  for (const it of items) G.scene.remove(it.mesh); items.length = 0;
  for (const [t, x, z, o] of base.items) spawnItem(t, x, z, o);
  for (const d of devices) d.done = false;
  for (let i = 0; i < 3; i++) { blasts[i].a = 0; U.uBlast.value[i].z = 0; }
  cullDirty = true;
}

/* ───────────────────────── деревья: рубка и падение ───────────────────────── */
const falling = [], shaking = [];
const _ax = new THREE.Vector3(), _t1 = new THREE.Matrix4(), _t2 = new THREE.Matrix4();
let stumpSet = null, barkCol = null;
const CUT = 0.45;
function addStump(x, y, z, r, birch) {
  _m.compose(_v.set(x, y - 0.1, z), _q.setFromAxisAngle(UP, x * 7), _s.set(r / 0.3, 1.1, r / 0.3)); stumpSet.push(_m, birch ? barkCol.birchS : barkCol.barkS, x, y, z, 1); cullDirty = true;
  return temp({ s: 0, type: 'tree', kind: 'stump', x, z, r: r * 1.05, y0: y - 1, y1: y + CUT, mat: 'bark', thin: false, stand: true });
}
function fell(t, dx, dz) {
  if (t.down) return; t.down = true; gridDel(t); if (!t.orig) t.orig = [t.set.m.slice(t.i * 16, t.i * 16 + 16), t.set.b[t.i * 4 + 3]]; felled.push(t);
  const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  addStump(t.x, t.y, t.z, t.r, t.sp === 'birch');
  const py = t.y + CUT; let max = Math.PI / 2 + 0.25;
  for (let d = 1.5; d < t.h * 0.9; d += 1) max = Math.min(max, Math.PI / 2 - Math.atan2(getH(t.x + dx * d, t.z + dz * d) + t.r * 0.8 - py, d));
  falling.push({ t, dx, dz, a: 0.03, v: 0.12, max, py, m: new THREE.Matrix4().fromArray(t.set.m, t.i * 16), bounce: 0 });
  t.set.b[t.i * 4 + 3] = t.h + 2;
}
function poseTree(f, a, slide) {
  const { t, dx, dz, py, m } = f; _ax.set(dz, 0, -dx);
  _t1.makeTranslation(t.x + dx * slide, py, t.z + dz * slide); _t2.makeRotationAxis(_ax, a); _t1.multiply(_t2); _t2.makeTranslation(-t.x, -py, -t.z); _t1.multiply(_t2).multiply(m);
  t.set.setM(t.i, _t1); cullDirty = true;
}
function updateTrees(dt) {
  for (let i = falling.length - 1; i >= 0; i--) {
    const f = falling[i], t = f.t; f.v += (1.15 * Math.sin(Math.max(f.a, 0.05)) + 0.05) * 9.8 / (t.h * 0.62) * dt; f.a += f.v * dt;
    let done = false;
    if (f.a >= f.max) {
      f.a = f.max;
      if (!f.bounce) {
        const L = t.h * 0.6, mx = t.x + f.dx * L, mz = t.z + f.dz * L; _v.set(mx, getH(mx, mz) + 0.4, mz);
        blast(_v, 0.9); G.fx?.burst?.(_v.clone(), t.sp === 'pine' ? 0x4c6b3a : 0x6f8c3c, 26, 4, 1.1, 5); if (G.shake !== undefined) { const p = G.player?.pos; if (p && Math.hypot(p.x - mx, p.z - mz) < 18) G.shake = Math.max(G.shake, 0.25); }
      }
      f.bounce++; if (f.v < 0.5 || f.bounce > 3) done = true; else f.v *= -0.22;
    }
    poseTree(f, f.a, CUT * clamp(f.a / 1.2, 0, 1) + t.r * 0.5);
    if (done) {
      falling.splice(i, 1);
      if (!t.thin) for (let d = 1; d < t.bole; d += 0.7) { // лежащий ствол — низкое укрытие
        const x = t.x + f.dx * d, z = t.z + f.dz * d, g = getH(x, z), yc = f.py + Math.cos(f.a) * d;
        temp({ s: 0, type: 'tree', kind: 'log', x, z, r: Math.max(0.3, t.r), y0: Math.min(g, yc - t.r), y1: Math.max(g + t.r * 1.4, yc + t.r * 0.8), mat: 'bark', thin: false, stand: true });
      }
    }
  }
  for (let i = shaking.length - 1; i >= 0; i--) {
    const s = shaking[i]; s.k -= dt * 2.2; if (s.t.down) { shaking.splice(i, 1); continue; }
    const a = s.k > 0 ? Math.sin(s.k * 34) * 0.018 * s.k : 0; poseTree(s, a, 0); if (s.k <= 0) shaking.splice(i, 1);
  }
}
function shakeTree(t, info) {
  let s = shaking.find(q => q.t === t);
  if (!s) { const [dx, dz] = away(t, info); s = { t, dx, dz, py: t.y, m: new THREE.Matrix4().fromArray(t.set.m, t.i * 16), k: 1 }; shaking.push(s); } s.k = 1;
}
function away(o, info) {
  const d = info && info.dir; if (d && !info.axe && Math.hypot(d.x, d.z) > 0.05) return [d.x, d.z];
  const p = G.player?.pos; if (p && (p.x !== o.x || p.z !== o.z)) return [o.x - p.x, o.z - p.z];
  return d ? [d.x, d.z] : [1, 0];
}

/* ───────────────────────── разрушаемые объекты ───────────────────────── */
const boom = [];
const BURST = { wood: 0x8a6a42, barrel: 0xff7a30, glass: 0xcfe8ee, cloth: 0x7c8061, metal: 0x9a9a9a };
function damageRef(ref, dmg, info) {
  const no = { broken: false }; if (!ref || ref.dead) return no;
  if (ref.type === 'tree') {
    if (ref.kind !== 'tree' || ref.down) return no;
    if (info && info.axe) { ref.chops++; if (ref.chops >= ref.need) { const s = shaking.findIndex(q => q.t === ref); if (s >= 0) { const q = shaking[s]; poseTree(q, 0, 0); shaking.splice(s, 1); } fell(ref, ...away(ref, info)); return { broken: true }; } shakeTree(ref, info); return no; }
    if (ref.thin) { ref.hp -= dmg || 0; if (ref.hp <= 0) { fell(ref, ...away(ref, info)); return { broken: true }; } }
    return no;
  }
  if (ref.hp === undefined) return no;
  ref.hp -= dmg || 0; if (ref.hp > 0) return no;
  gridDel(ref); if (ref.range) eraseRange(ref.site, ref.range);
  const p = new THREE.Vector3((ref.x0 + ref.x1) / 2, (ref.y0 + ref.y1) / 2, (ref.z0 + ref.z1) / 2);
  if (ref.boom) boom.push({ p, r: ref.boom[0], d: ref.boom[1], t: info && info.chain ? 0.09 + Math.abs(p.x * 7 % 1) * 0.14 : 0, owner: info ? info.owner || null : null });
  else { G.fx?.burst?.(p, BURST[ref.mat] || 0x888888, 16, 3.5, 0.9, 9); if (ref.loot) spawnItem(ref.loot[0], p.x, p.z, ref.loot[1]); }
  return { broken: true };
}
function eraseRange(sg, [st, n]) {
  erased.push([sg, st, sg.mesh.geometry.attributes.position.array.slice(st * 3, (st + n) * 3)]);
  const at = sg.mesh.geometry.attributes.position; at.array.fill(0, st * 3, (st + n) * 3); at.addUpdateRange(st * 3, n * 3); at.needsUpdate = true;
}
const _col = [];
function breakInRadius(pos, r, dmg, info) {
  _col.length = 0;
  for (let j = cellOf(pos.z - r); j <= cellOf(pos.z + r); j++) for (let i = cellOf(pos.x - r); i <= cellOf(pos.x + r); i++) {
    const a = grid[j * GN + i]; if (a) for (const o of a) if (((o.s === 2 && o.hp !== undefined) || (o.kind === 'tree' && o.thin)) && !_col.includes(o)) _col.push(o);
  }
  for (const o of _col.slice()) {
    let dx, dy, dz;
    if (o.s === 2) { dx = clamp(pos.x, o.x0, o.x1) - pos.x; dy = clamp(pos.y, o.y0, o.y1) - pos.y; dz = clamp(pos.z, o.z0, o.z1) - pos.z; } else { dx = o.x - pos.x; dz = o.z - pos.z; dy = 0; }
    const d = Math.hypot(dx, dy, dz); if (d > r) continue;
    const k = dmg * (1 - 0.7 * d / r), dir = new THREE.Vector3(o.s === 2 ? (o.x0 + o.x1) / 2 - pos.x : dx, 0, o.s === 2 ? (o.z0 + o.z1) / 2 - pos.z : dz);
    damageRef(o, o.kind === 'tree' ? k * 2.5 : k, { dir, chain: true, owner: info?.owner, team: info?.team });
  }
}
const blasts = [{ a: 0 }, { a: 0 }, { a: 0 }]; let blastI = 0;
function blast(pos, strength = 1) {
  const b = blasts[blastI], u = U.uBlast.value[blastI]; blastI = (blastI + 1) % 3;
  b.a = clamp(0.5 + strength * 0.5, 0.4, 1.6); b.t = 0; u.set(pos.x, pos.z, b.a, clamp(4 + strength * 1.5, 4, 16));
}

/* ───────────────────────── предметы ───────────────────────── */
const items = [], devices = [], spawns = []; let itemN = 0, itemMat = null; const itemGeo = {};
const ITEM_NAME = { medkit: 'Аптечка', bandage: 'Бинт', grenade: 'Граната', axe: 'Топор', keycard: 'Ключ-карта', armor: 'Бронепластина', note: 'Записка' };
const CAL_COL = { '5.56': 0x5d7a3a, '9мм': 0x4a6a8a, '12к': 0xa03a2a, '.338': 0x8a7a3a, '7.62': 0x7a5a34 };
function itemGeometry(type, sub) {
  const gun = type === 'weapon' ? (WEAPONS[sub]?.gun || 'rifle') : '', key = type + (type === 'ammo' ? sub : gun); if (itemGeo[key]) return itemGeo[key];
  const g = new GB(), dk = 0x2b2d2c, md = 0x4a4d4a, wd = 0x6b4a2c; let ring = 0xffe9a0;
  if (type === 'medkit') { g.box(0, 0.13, 0, 0.42, 0.26, 0.28, 0xd8dcd6); g.box(0, 0.13, 0.142, 0.05, 0.17, 0.01, 0xd02020); g.box(0, 0.13, 0.142, 0.17, 0.05, 0.012, 0xd02020); g.box(0, 0.265, 0, 0.17, 0.012, 0.05, 0xd02020); g.box(0, 0.265, 0, 0.05, 0.013, 0.17, 0xd02020); g.box(0, 0.29, 0, 0.14, 0.03, 0.03, 0x333333); ring = 0x7dff9a; }
  else if (type === 'bandage') { g.cyl(0, 0.09, 0, 0.09, 0.14, 0xf0ece0, 0, 0, Math.PI / 2, T.c12); g.cyl(0, 0.09, 0, 0.035, 0.145, 0xb0a890, 0, 0, Math.PI / 2); g.box(0, 0.09, 0.092, 0.05, 0.05, 0.01, 0xc02020); ring = 0x7dff9a; }
  else if (type === 'grenade') { g.add(T.ico1, g.mat(0, 0.12, 0, 0.17, 0.21, 0.17), 0x44552f); g.cyl(0, 0.245, 0, 0.035, 0.07, 0x8a8a80); g.box(0.05, 0.2, 0, 0.02, 0.14, 0.03, 0xa0a090, 0, 0, 0.3); ring = 0xffb060; }
  else if (type === 'armor') { g.box(0, 0.24, 0, 0.36, 0.42, 0.06, 0x3c4438, 0, -0.15); g.box(0, 0.42, -0.02, 0.24, 0.1, 0.055, 0x4a5444, 0, -0.15); g.box(0, 0.24, 0.035, 0.2, 0.06, 0.02, 0xb8a860, 0, -0.15); ring = 0x80c8ff; }
  else if (type === 'keycard') { g.box(0, 0.16, 0, 0.28, 0.18, 0.015, 0xf2f4f6, 0, -0.2); g.box(0, 0.2, 0.009, 0.28, 0.04, 0.015, 0xd03028, 0, -0.2); g.box(-0.08, 0.13, 0.012, 0.07, 0.07, 0.015, 0xe0b030, 0, -0.2); ring = 0xff6050; }
  else if (type === 'note') { g.box(0, 0.14, 0, 0.2, 0.27, 0.012, 0xf0e4c0, 0, -0.35); for (let i = 0; i < 5; i++) g.box(0, 0.21 - i * 0.035, 0.012 + i * 0.012, 0.15 - (i % 2) * 0.03, 0.008, 0.012, 0x60523c, 0, -0.35); ring = 0xfff4c8; }
  else if (type === 'axe') { g.cyl(0, 0.32, 0, 0.018, 0.62, 0x9a6a38, 0, 0, 0.35); g.box(-0.13, 0.57, 0, 0.17, 0.12, 0.035, 0xa8acb0, 0, 0, 0.35); g.box(-0.215, 0.54, 0, 0.03, 0.19, 0.018, 0xe0e4e8, 0, 0, 0.35); }
  else if (type === 'ammo') { g.box(0, 0.1, 0, 0.3, 0.2, 0.18, CAL_COL[sub] || 0x5d7a3a); g.box(0, 0.205, 0, 0.32, 0.03, 0.2, 0x35382e); g.box(0, 0.11, 0.092, 0.2, 0.08, 0.01, 0xe8dc9a); for (let i = 0; i < 3; i++) { g.cyl(-0.08 + i * 0.08, 0.26, 0, 0.018, 0.09, 0xd8a840, 0, 0, 0, T.c6); g.cyl(-0.08 + i * 0.08, 0.32, 0, 0.011, 0.04, 0xb06a38, 0, 0, 0, T.c6); } }
  else { // оружие: ствол вдоль X
    const L = { rifle: 0.86, smg: 0.56, shotgun: 0.95, sniper: 1.15, pistol: 0.24, mg: 1.05, rpg: 1.0, harpoon: 0.9 }[gun] || 0.8, y = 0.3, w = gun === 'shotgun' ? wd : dk;
    if (gun === 'pistol') { g.box(0, y, 0, 0.22, 0.045, 0.03, dk); g.box(-0.075, y - 0.07, 0, 0.05, 0.12, 0.028, md, 0, 0, -0.2); }
    else {
      g.box(0, y, 0, L * 0.38, 0.085, 0.045, dk); g.box(L * 0.3, y + 0.005, 0, L * 0.3, 0.055, 0.05, w); g.cyl(L * 0.42, y + 0.015, 0, 0.013, L * 0.42, md, 0, 0, Math.PI / 2, T.c6);
      g.box(-L * 0.34, y - 0.02, 0, L * 0.32, 0.095, 0.035, w, 0, 0, 0.08); g.box(-L * 0.12, y - 0.09, 0, 0.04, 0.12, 0.034, dk, 0, 0, -0.3);
      if (gun !== 'shotgun') g.box(L * 0.05, y - 0.11, 0, gun === 'mg' ? 0.16 : 0.055, 0.16, gun === 'mg' ? 0.1 : 0.03, md, 0, 0, 0.18);
      if (gun === 'sniper') { g.cyl(0.02, y + 0.09, 0, 0.024, 0.3, 0x181a1a, 0, 0, Math.PI / 2); g.beam(L * 0.36, y, 0.02, L * 0.4, y - 0.2, 0.1, 0.014, md); g.beam(L * 0.36, y, -0.02, L * 0.4, y - 0.2, -0.1, 0.014, md); }
      if (gun === 'rifle' || gun === 'smg') g.box(0, y + 0.065, 0, 0.12, 0.04, 0.03, md);
    }
  }
  const rc = C(ring).clone().multiplyScalar(2.2); g.add(T.ring, g.mat(0, -0.16, 0, 0.5, 0.5, 0.25, 0, Math.PI / 2), rc, 0);
  return itemGeo[key] = g.build();
}
function spawnItem(type, x, z, o = {}) {
  const w = WEAPONS[o.sub], mesh = new THREE.Mesh(itemGeometry(type, o.sub), itemMat);
  const amount = o.amount ?? (type === 'weapon' ? (w?.mag || 1) : type === 'ammo' ? (o.sub === '12к' ? 16 : o.sub === '.338' ? 10 : 30) : 1);
  const name = o.name || (type === 'weapon' ? (w?.name || 'Оружие') : type === 'ammo' ? `Патроны ${o.sub}` : ITEM_NAME[type] || type);
  const y = o.y ?? Math.max(getH(x, z), 0);
  const it = { id: 'it_' + (++itemN), type, sub: o.sub, amount, name, pos: new THREE.Vector3(x, y, z), mesh, taken: false };
  if (o.text) it.text = o.text;
  mesh.position.set(x, y + 0.22, z); mesh.rotation.y = x * 3; mesh.visible = false; mesh.name = 'item_' + type; G.scene.add(mesh); items.push(it); return it;
}
function takeItem(it) { if (!it || it.taken) return; it.taken = true; it.mesh.visible = false; G.scene.remove(it.mesh); }

/* ───────────────────────── реквизит лагерей ───────────────────────── */
const PAL = { wood: 0x8a6b45, woodD: 0x64492d, woodL: 0xa98a5e, olive: 0x59633e, oliveD: 0x3f4830, metal: 0x767d7c, metalD: 0x4a504f, rust: 0x86512f, bag: 0xa3936a, tentOld: 0x8d8a72, tentOld2: 0x6f7f7c, red: 0xb02a20, black: 0x232524, canvas: 0x6a7048 };
const siteGroups = [];
class Site {
  constructor(id) {
    this.def = SITES.find(s => s.id === id) || { id, x: 0, z: 0, r: 5 }; this.id = id; this.sd = SIDE[id] || 1; this.g = new GB(); this.rnd = mulberry(1000 + siteGroups.length * 97);
    this.group = new THREE.Group(); this.group.name = 'site_' + id; siteGroups.push(this);
  }
  X(dx) { return this.def.x + dx * this.sd; } // +dx — от ручья, −dx — к ручью
  Z(dz) { return this.def.z + dz; }
  y(x, z) { return getH(x, z); }
  tint(c, k = 0.12) { const v = 1 + (this.rnd() - 0.5) * 2 * k; return C(c).clone().multiplyScalar(v); }
  col(x0, y0, z0, x1, y1, z1, mat, o = {}) {
    return gridAdd({ s: 2, type: 'box', x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0, y1, z0: Math.min(z0, z1), z1: Math.max(z0, z1), mat, thin: mat === 'wood' || mat === 'cloth' || mat === 'glass', site: this, stand: mat !== 'cloth', ...o });
  }
  cbox(x, z, w, h, d, mat, o = {}) { const y = o.y ?? this.y(x, z); return this.col(x - w / 2, y - (o.y === undefined ? 0.4 : 0), z - d / 2, x + w / 2, y + h, z + d / 2, mat, o); }
  brk(st, c, hp) { c.hp = hp; c.range = [st, this.g.count - st]; return c; }
  finish() {
    const m = new THREE.Mesh(this.g.build(), propMat); m.matrixAutoUpdate = false; m.name = 'props_' + this.id; this.mesh = m; this.group.add(m); this.group.matrixAutoUpdate = false; G.scene.add(this.group);
    this.cx = m.geometry.boundingSphere.center.x; this.cz = m.geometry.boundingSphere.center.z; this.rad = m.geometry.boundingSphere.radius; this.g = null;
  }
  item(type, dx, dz, o = {}) { return spawnItem(type, this.X(dx), this.Z(dz), o); }
  crate(dx, dz, s = 0.9, o = {}) {
    const x = this.X(dx), z = this.Z(dz), y = o.y ?? this.y(x, z), g = this.g, st = g.count, c = this.tint(o.col || PAL.wood), e = C(c).clone().multiplyScalar(0.72), h = o.h || s, w = o.w || s, t = 0.07;
    g.box(x, y + h / 2, z, w * 0.94, h * 0.94, s * 0.94, c);
    for (const a of [-1, 1]) for (const b of [-1, 1]) { g.box(x + a * (w - t) / 2, y + h / 2, z + b * (s - t) / 2, t, h, t, e); g.box(x + a * (w - t) / 2, y + h / 2 + b * (h - t) / 2, z, t, t, s, e); g.box(x, y + h / 2 + a * (h - t) / 2, z + b * (s - t) / 2, w, t, t, e); }
    g.beam(x - w * 0.42, y + h * 0.1, z + s * 0.48, x + w * 0.42, y + h * 0.9, z + s * 0.48, 0.05, e); g.beam(x - w * 0.42, y + h * 0.1, z - s * 0.48, x + w * 0.42, y + h * 0.9, z - s * 0.48, 0.05, e);
    const k = this.brk(st, this.cbox(x, z, w, h, s, 'wood', { y: o.y, kind: 'crate' }), 45); if (o.loot) k.loot = o.loot; return k;
  }
  ammoBox(dx, dz, along = 0) { // армейский ящик с патронами
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g, w = along ? 0.5 : 0.95, d = along ? 0.95 : 0.5, c = this.tint(PAL.oliveD);
    g.box(x, y + 0.22, z, w, 0.44, d, c); g.box(x, y + 0.46, z, w + 0.04, 0.06, d + 0.04, PAL.olive); g.box(x, y + 0.24, z, w * 0.5, 0.12, d + 0.02, 0xc8bc80); g.box(x, y + 0.24, z, w + 0.02, 0.12, d * 0.5, 0xc8bc80);
    this.cbox(x, z, w, 0.49, d, 'metal', { kind: 'ammobox' }); return { x, y: y + 0.49, z };
  }
  weaponCrate(dx, dz, sub) {
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g;
    g.box(x, y + 0.05, z, 1.7, 0.1, 0.7, PAL.oliveD); for (const s of [-1, 1]) { g.box(x, y + 0.22, z + s * 0.33, 1.7, 0.36, 0.05, PAL.olive); g.box(x + s * 0.83, y + 0.22, z, 0.05, 0.36, 0.7, PAL.olive); }
    g.box(x, y + 0.62, z - 0.5, 1.7, 0.06, 0.7, PAL.olive, 0, -1.15); g.box(x, y + 0.14, z, 1.55, 0.1, 0.56, 0xc0a868);
    this.cbox(x, z, 1.7, 0.4, 0.7, 'wood', { kind: 'case' }); spawnItem('weapon', x, z, { sub, y: y + 0.32 });
  }
  tent(dx, dz, o = {}) { // ax:1 — вдоль X
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g, c = this.tint(o.col || PAL.olive), w = o.w || 3, l = o.l || 4, h = o.h || 2.1, ry = o.ax ? Math.PI / 2 : 0;
    const dark = 0x14160f, f = o.face || 1, L = (a, b, k) => { const ca = Math.cos(ry), sa = Math.sin(ry); return [x + a * ca + k * sa, y + b, z - a * sa + k * ca]; };
    g.add(T.roof, g.mat(x, y + h / 2, z, w, h, l, ry), c, 0.45); g.add(T.gable, g.mat(x, y + h / 2, z, w * 0.98, h * 0.98, l * 0.97, ry), C(c).clone().multiplyScalar(0.85), 0.4);
    let p = L(0, h * 0.4, f * l * 0.486); g.add(T.gable, g.mat(p[0], p[1], p[2], w * 0.5, h * 0.8, 0.02, ry), dark, 0);
    for (const s of [-1, 1]) { p = L(s * w * 0.21, h * 0.34, f * l * 0.5); g.box(p[0], p[1], p[2], 0.34, h * 0.72, 0.05, C(c).clone().multiplyScalar(1.12), ry, 0, s * 0.5); const a = L(s * w * 0.4, h * 0.25, l * 0.42), b = L(s * (w * 0.5 + 0.7), 0, l * 0.5), e = L(s * w * 0.4, h * 0.25, -l * 0.42), q = L(s * (w * 0.5 + 0.7), 0, -l * 0.5); g.beam(...a, ...b, 0.02, 0xc8c0a0); g.beam(...e, ...q, 0.02, 0xc8c0a0); }
    p = L(0, h + 0.02, 0); g.box(p[0], p[1], p[2], 0.05, 0.05, l + 0.3, PAL.woodD, ry);
    if (o.old) for (let i = 0; i < 4; i++) { const s = i % 2 ? 1 : -1; p = L(s * w * 0.27, h * 0.48, (this.rnd() - 0.5) * l * 0.7); g.box(p[0], p[1], p[2], 0.5, 0.04, 0.45, this.tint(0x5b5a45), ry, 0, -s * Math.atan2(h, w / 2)); }
    const cw = w * 0.72, X = o.ax ? l : cw, Z = o.ax ? cw : l; this.cbox(x, z, X, h * 0.8, Z, 'cloth', { kind: 'tent', stand: false });
  }
  fire(dx, dz) {
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g; g.cyl(x, y + 0.02, z, 0.62, 0.06, 0x24211e, 0, 0, 0, T.c12);
    for (let i = 0; i < 11; i++) { const a = i / 11 * 6.283, s = 0.2 + this.rnd() * 0.1; g.add(T.ico, g.mat(x + Math.cos(a) * 0.68, y + 0.07, z + Math.sin(a) * 0.68, s * 1.2, s, s, a), this.tint(0x84837c)); }
    for (let i = 0; i < 5; i++) { const a = i * 1.3; g.beam(x + Math.cos(a) * 0.5, y + 0.05, z + Math.sin(a) * 0.5, x - Math.cos(a) * 0.12, y + 0.3, z - Math.sin(a) * 0.12, 0.09, 0x2e2520, T.c6); }
    for (const s of [-1, 1]) g.beam(x + s * 0.85, y, z, x + s * 0.8, y + 0.95, z, 0.05, PAL.woodD); g.beam(x - 0.85, y + 0.93, z, x + 0.85, y + 0.93, z, 0.04, PAL.woodD); g.cyl(x, y + 0.6, z, 0.14, 0.2, 0x33363a); g.beam(x, y + 0.7, z, x, y + 0.92, z, 0.015, 0x33363a);
  }
  seat(dx, dz, ax = 0, len = 1.9) { // бревно-скамья
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), h = len / 2; if (ax) this.g.beam(x - h, y + 0.2, z, x + h, y + 0.2, z, 0.42, 0x6a5138, T.c8); else this.g.beam(x, y + 0.2, z - h, x, y + 0.2, z + h, 0.42, 0x6a5138, T.c8);
    this.cbox(x, z, ax ? len : 0.42, 0.4, ax ? 0.42 : len, 'bark', { kind: 'log' });
  }
  bag(dx, dz, ry, c = 0x4a5d7a) { const x = this.X(dx), z = this.Z(dz), y = this.y(x, z); this.g.box(x, y + 0.07, z, 0.7, 0.13, 1.8, this.tint(c), ry); this.g.box(x + Math.sin(ry) * 0.7, y + 0.16, z + Math.cos(ry) * 0.7, 0.5, 0.12, 0.32, 0xb0a890, ry); }
  junk(dx, dz, n = 6) { // банки, фляги
    for (let i = 0; i < n; i++) { const a = this.rnd() * 6.3, r = 0.3 + this.rnd() * 1.1, x = this.X(dx) + Math.cos(a) * r, z = this.Z(dz) + Math.sin(a) * r, y = this.y(x, z), f = this.rnd() < 0.5; this.g.cyl(x, y + 0.05, z, 0.04, 0.11, this.tint([0xa8a49a, 0x9a4a30, 0x5d7a4a][i % 3], 0.3), a, f ? 1.57 : 0, 0, T.c6); }
  }
  lantern(x, y, z) { const g = this.g; g.cyl(x, y + 0.03, z, 0.08, 0.05, 0x3a3a34); g.cyl(x, y + 0.13, z, 0.055, 0.14, 0xffe2a0); g.cyl(x, y + 0.22, z, 0.075, 0.05, 0x3a3a34); }
  radio(x, y, z) { const g = this.g; g.box(x, y + 0.13, z, 0.42, 0.26, 0.2, 0x4d5542); g.box(x - 0.09, y + 0.15, z + 0.105, 0.17, 0.15, 0.012, 0x20221e); g.cyl(x + 0.1, y + 0.18, z + 0.11, 0.03, 0.03, 0xb8b09a, 0, 1.57); g.cyl(x + 0.1, y + 0.08, z + 0.11, 0.03, 0.03, 0xb8b09a, 0, 1.57); g.beam(x + 0.17, y + 0.26, z, x + 0.32, y + 0.85, z - 0.05, 0.012, 0x9a9a92); }
  can(dx, dz, c = 0x7a3324) { const x = this.X(dx), z = this.Z(dz), y = this.y(x, z); this.g.box(x, y + 0.21, z, 0.32, 0.42, 0.16, c, this.rnd() * 3); this.g.box(x, y + 0.45, z, 0.16, 0.04, 0.04, 0x33302c); }
  sandbags(dx, dz, len, ax, rows = 4) { // ax=1 — вдоль X
    const x = this.X(dx), z = this.Z(dz), n = Math.max(1, Math.round(len / 0.62)), g = this.g; let my = 99;
    for (let r = 0; r < rows; r++) for (let i = 0; i < n - (r % 2); i++) {
      const o = (i - (n - 1 - (r % 2)) / 2) * len / n, bx = ax ? x + o : x, bz = ax ? z : z + o, y = this.y(bx, bz); my = Math.min(my, y);
      g.add(T.bag, g.mat(bx, y + 0.12 + r * 0.225, bz + (this.rnd() - 0.5) * 0.05, 0.27, len / n * 1.02, 0.48, (ax ? 0 : Math.PI / 2) + (this.rnd() - 0.5) * 0.12, 0, Math.PI / 2 + (this.rnd() - 0.5) * 0.1), this.tint(PAL.bag, 0.2), 0);
    }
    this.col(x - (ax ? len / 2 : 0.25), my - 0.3, z - (ax ? 0.25 : len / 2), x + (ax ? len / 2 : 0.25), my + rows * 0.225 + 0.03, z + (ax ? 0.25 : len / 2), 'stone', { kind: 'sandbag' });
  }
  barrel(dx, dz, o = {}) {
    const x = this.X(dx), z = this.Z(dz), y = o.y ?? this.y(x, z), g = this.g, st = g.count, c = this.tint(o.col || PAL.red, 0.06);
    g.cyl(x, y + 0.45, z, 0.29, 0.9, c, 0, 0, 0, T.c12); for (const h of [0.03, 0.32, 0.6, 0.88]) g.cyl(x, y + h, z, 0.305, 0.035, C(c).clone().multiplyScalar(0.7), 0, 0, 0, T.c12); g.cyl(x + 0.12, y + 0.92, z, 0.05, 0.04, 0x222222); g.box(x, y + 0.46, z, 0.44, 0.17, 0.44, 0xe8c030, Math.PI / 4);
    return this.brk(st, this.cbox(x, z, 0.58, 0.92, 0.58, 'barrel', { y: o.y, kind: 'barrel', boom: [6.5, 120] }), 22);
  }
  gas(dx, dz) {
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g, st = g.count; g.cyl(x, y + 0.5, z, 0.15, 1, 0xc86820); g.add(T.ico1, g.mat(x, y + 1, z, 0.3, 0.26, 0.3), 0xc86820); g.cyl(x, y + 1.17, z, 0.05, 0.14, 0x8a8a82); g.cyl(x, y + 0.75, z, 0.155, 0.12, 0xe8e0d0);
    this.brk(st, this.cbox(x, z, 0.3, 1.2, 0.3, 'barrel', { kind: 'gas', boom: [5, 95] }), 12);
  }
  mine(dx, dz) {
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g, st = g.count; g.cyl(x, y + 0.05, z, 0.2, 0.1, 0x4a5236, 0, 0, 0, T.c12); g.cyl(x, y + 0.11, z, 0.08, 0.05, 0x23261c); g.cyl(x, y + 0.14, z, 0.022, 0.03, C(0xff3020).clone().multiplyScalar(2));
    g.beam(x + 0.35, y, z, x + 0.35, y + 0.5, z, 0.03, PAL.woodL); g.add(T.gable, g.mat(x + 0.35, y + 0.5, z, 0.3, 0.24, 0.02), 0xd83020, 0);
    const m = this.brk(st, this.cbox(x, z, 0.42, 0.18, 0.42, 'barrel', { kind: 'mine', solid: false, stand: false, boom: [5, 110] }), 1); m.x = x; m.z = z; mines.push(m);
  }
  fence(dx, dz, len, ax, mesh = false) { // ряд секций по ~2.5 м
    const n = Math.max(1, Math.round(len / 2.5)), L = len / n, g = this.g;
    for (let i = 0; i < n; i++) {
      const o = (i - (n - 1) / 2) * L, x = this.X(dx) + (ax ? o : 0), z = this.Z(dz) + (ax ? 0 : o), y = this.y(x, z), st = g.count, B = (a, h, w, hh, d, c, rz = 0) => ax ? g.box(x + a, y + h, z, w, hh, d, c, 0, 0, rz) : g.box(x, y + h, z + a, w, hh, d, c, Math.PI / 2, 0, rz);
      if (y < 0.3) continue;
      if (mesh) { for (const s of [-1, 1]) B(s * L * 0.48, 1, 0.07, 2.3, 0.07, PAL.metalD); for (let k = 0; k < 5; k++) B(0, 0.25 + k * 0.42, L * 0.96, 0.025, 0.025, PAL.metal); for (let k = 0; k < 7; k++) B((k - 3) * L / 7, 1.07, 0.02, 1.75, 0.02, PAL.metal); B(0, 2.12, L, 0.03, 0.12, 0x9a9f9c); }
      else { for (const s of [-1, 1]) B(s * L * 0.47, 0.75, 0.12, 1.75, 0.12, PAL.woodD); for (let k = 0; k < 6; k++) B((k - 2.5) * L / 6, 0.78 + this.rnd() * 0.08, L / 6 - 0.05, 1.45, 0.04, this.tint(PAL.wood, 0.2), (this.rnd() - 0.5) * 0.05); B(0, 0.35, L, 0.09, 0.07, PAL.woodD); B(0, 1.2, L, 0.09, 0.07, PAL.woodD); }
      const h = mesh ? 2.15 : 1.55; this.brk(st, this.cbox(x, z, ax ? L : 0.14, h, ax ? 0.14 : L, 'wood', { kind: 'fence', stand: false }), mesh ? 90 : 55);
    }
  }
  generator(dx, dz, broken) {
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g, c = broken ? 0x8a7a40 : 0x54683e;
    g.box(x, y + 0.12, z, 1.7, 0.1, 0.9, PAL.metalD); g.box(x - 0.25, y + 0.55, z, 1.05, 0.76, 0.78, c); g.box(x + 0.55, y + 0.48, z, 0.5, 0.6, 0.6, PAL.metalD); for (let i = 0; i < 5; i++) g.box(x + 0.4 + i * 0.09, y + 0.48, z, 0.03, 0.66, 0.68, PAL.metal);
    g.box(x - 0.25, y + 0.6, z + 0.4, 0.5, 0.36, 0.03, 0x22262a); g.cyl(x - 0.36, y + 0.65, z + 0.42, 0.05, 0.03, 0xd8d8c8, 0, 1.57); g.cyl(x - 0.18, y + 0.65, z + 0.42, 0.05, 0.03, 0xd8d8c8, 0, 1.57); g.box(x - 0.1, y + 0.52, z + 0.42, 0.06, 0.06, 0.03, broken ? C(0xff2010).clone().multiplyScalar(2) : C(0x30ff50).clone().multiplyScalar(1.6));
    g.beam(x + 0.6, y + 0.8, z - 0.2, x + 0.6, y + 1.25, z - 0.2, 0.09, PAL.rust, T.c6); for (const a of [-0.6, 0.6]) for (const b of [-0.42, 0.42]) g.cyl(x + a, y + 0.15, z + b, 0.16, 0.08, PAL.black, 0, 1.57);
    if (broken) { g.box(x - 0.95, y + 0.05, z + 0.75, 0.5, 0.04, 0.4, c, 0.5); g.beam(x + 0.3, y + 0.4, z + 0.35, x + 0.6, y + 0.03, z + 0.9, 0.03, PAL.black); }
    this.cbox(x, z, 1.7, 0.95, 0.9, 'metal', { kind: 'generator' }); return new THREE.Vector3(x, y, z);
  }
  boat(x, z, y, ax, o = {}) {
    const g = this.g, L = o.l || 4, w = o.w || 1.5, c = o.col || 0x5b7280, tl = o.tilt || 0; const B = (a, h, b, sx, sy, sz, cc, rx = 0, ry = 0, rz = 0) => ax ? g.box(x + b, y + h, z + a, sz, sy, sx, cc, ry, rz, rx) : g.box(x + a, y + h, z + b, sx, sy, sz, cc, ry, rx, rz + tl * Math.sign(1));
    B(0, 0.12, 0, w * 0.7, 0.08, L * 0.8, C(c).clone().multiplyScalar(0.7)); for (const s of [-1, 1]) { B(s * w * 0.42, 0.36, -L * 0.06, 0.07, 0.55, L * 0.72, c, 0, 0, ax ? 0 : -s * 0.25); B(s * w * 0.24, 0.4, L * 0.4, 0.07, 0.52, L * 0.26, c, 0, (ax ? 1 : -1) * s * 0.62); B(s * w * 0.46, 0.65, -L * 0.06, 0.1, 0.05, L * 0.74, PAL.woodL); }
    B(0, 0.36, -L * 0.42, w * 0.84, 0.52, 0.07, c); for (const t of [-0.22, 0.12]) B(0, 0.45, L * t, w * 0.82, 0.05, 0.26, PAL.woodL);
    if (o.motor) { B(0, 0.7, -L * 0.47, 0.3, 0.42, 0.34, 0x2c3034); B(0, 0.25, -L * 0.48, 0.1, 0.7, 0.12, 0x2c3034); }
    this.col(x - (ax ? L * 0.48 : w / 2), y - 0.2, z - (ax ? w / 2 : L * 0.48), x + (ax ? L * 0.48 : w / 2), y + 0.66, z + (ax ? w / 2 : L * 0.48), 'wood', { kind: 'boat' });
  }
  turret(dx, dz, fx, fz) { // М2 на треноге с бруствером; (fx,fz) — куда смотрит (локально)
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g; fx *= this.sd; const gx = x + fx * 0.75, gz = z + fz * 0.75, h = y + 1.12;
    for (const a of [2.4, 3.9, 0]) { const ca = Math.cos(a), sa = Math.sin(a), ux = fx * ca - fz * sa, uz = fz * ca + fx * sa; g.beam(gx, y + 0.95, gz, gx + ux * 0.55, y, gz + uz * 0.55, 0.05, PAL.metalD); }
    g.beam(gx - fx * 0.3, h, gz - fz * 0.3, gx + fx * 0.35, h, gz + fz * 0.35, 0.14, PAL.black); g.beam(gx + fx * 0.35, h, gz + fz * 0.35, gx + fx * 1.35, h, gz + fz * 1.35, 0.055, PAL.metalD, T.c6); g.beam(gx + fx * 0.38, h, gz + fz * 0.38, gx + fx * 0.8, h, gz + fz * 0.8, 0.085, PAL.metalD, T.c6);
    g.box(gx + fz * 0.2, h - 0.03, gz - fx * 0.2, 0.22, 0.2, 0.22, PAL.oliveD); g.box(gx + fx * 0.32, h + 0.08, gz + fz * 0.32, fz ? 0.8 : 0.03, 0.5, fz ? 0.03 : 0.8, PAL.olive);
    const loc = (a, b) => [dx + (fx * a - fz * b) * this.sd, dz + fz * a + fx * b]; const al = Math.abs(fz) > 0.5 ? 1 : 0;
    this.sandbags(...loc(1.35, 0), 3, al, 4); this.sandbags(...loc(0.35, 1.6), 1.7, 1 - al, 4); this.sandbags(...loc(0.35, -1.6), 1.7, 1 - al, 4);
    return { x: x - fx * 0.05, z: z - fz * 0.05 };
  }
  container(dx, dz, ax, c, y0 = null) {
    const x = this.X(dx), z = this.Z(dz), y = y0 ?? this.y(x, z), g = this.g, L = 6, w = 2.4, h = 2.5, k = this.tint(c), k2 = C(k).clone().multiplyScalar(0.8), B = (a, hh, b, sx, sy, sz, cc) => ax ? g.box(x + b, y + hh, z + a, sz, sy, sx, cc) : g.box(x + a, y + hh, z + b, sx, sy, sz, cc);
    B(0, h / 2, 0, w - 0.1, h - 0.1, L - 0.1, k); for (let i = 0; i < 13; i++) for (const s of [-1, 1]) B(s * w * 0.485, h / 2, (i - 6) * 0.44, 0.07, h - 0.3, 0.2, i % 2 ? k2 : k);
    for (const s of [-1, 1]) for (const t of [-1, 1]) { B(s * (w / 2 - 0.06), h / 2, t * (L / 2 - 0.06), 0.13, h, 0.13, k2); B(s * (w / 2 - 0.06), h / 2 + t * (h / 2 - 0.06), 0, 0.13, 0.13, L, k2); B(0, h / 2 + s * (h / 2 - 0.06), t * (L / 2 - 0.06), w, 0.13, 0.13, k2); }
    for (const s of [-0.55, -0.2, 0.2, 0.55]) B(s * 0.9, h / 2, L / 2, 0.05, h - 0.3, 0.06, PAL.metal);
    this.cbox(x, z, ax ? L : w, h, ax ? w : L, 'metal', { kind: 'container', y: y0 ?? undefined });
  }
  truck(dx, dz, ax) {
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g, B = (a, h, b, sx, sy, sz, cc) => ax ? g.box(x + b, y + h, z + a, sz, sy, sx, cc) : g.box(x + a, y + h, z + b, sx, sy, sz, cc), O = PAL.oliveD, O2 = PAL.olive;
    B(0, 0.75, 0, 1.0, 0.25, 6.4, PAL.black); B(0, 1.55, 2.0, 2.2, 1.5, 1.5, O2); B(0, 1.15, 3.1, 1.9, 0.75, 1.2, O2); B(0, 1.95, 2.77, 1.9, 0.6, 0.04, 0x1c2a30); for (const s of [-1, 1]) { B(s * 1.11, 1.95, 2.05, 0.03, 0.55, 0.9, 0x1c2a30); B(s * 0.72, 1.2, 3.72, 0.26, 0.26, 0.05, 0xfff2c0); }
    B(0, 1.05, 3.72, 0.8, 0.5, 0.04, PAL.black); B(0, 0.75, 3.8, 2.2, 0.22, 0.15, PAL.metalD); B(0, 1.05, -1.0, 2.3, 0.2, 4.2, O); for (const s of [-1, 1]) B(s * 1.12, 1.4, -1.0, 0.06, 0.6, 4.2, O2); B(0, 2.25, -1.0, 2.28, 1.3, 4.1, PAL.canvas); B(0, 2.93, -1.0, 1.8, 0.14, 4.1, PAL.canvas);
    for (const s of [-1, 1]) for (const t of [2.6, -1.3, -2.5]) { const a = s * 0.98; if (ax) g.cyl(x + t, y + 0.5, z + a, 0.5, 0.32, PAL.black, 0, 1.57, 0, T.c12); else g.cyl(x + a, y + 0.5, z + t, 0.5, 0.32, PAL.black, 0, 0, 1.57, T.c12); if (ax) g.cyl(x + t, y + 0.5, z + a + s * 0.14, 0.2, 0.06, PAL.metal, 0, 1.57); else g.cyl(x + a + s * 0.14, y + 0.5, z + t, 0.2, 0.06, PAL.metal, 0, 0, 1.57); }
    const K = (a0, a1, h0, h1, m, kind) => this.col(ax ? x + a0 : x - 1.12, y + h0, ax ? z - 1.12 : z + a0, ax ? x + a1 : x + 1.12, y + h1, ax ? z + 1.12 : z + a1, m, { kind }); K(1.2, 3.8, 0, 2.3, 'metal', 'truck'); K(-3.2, 1.2, 0, 1.6, 'metal', 'truck'); K(-3.1, 1.1, 1.6, 2.95, 'cloth', 'truck');
  }
  barrier(dx, dz, ax = 1, len = 4.5) { // шлагбаум и будка
    const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g, s = this.sd; g.box(x, y + 0.5, z, 0.3, 1, 0.3, PAL.metal); g.box(x - s * 0.5, y + 0.95, z, 0.6, 0.3, 0.26, PAL.metalD); for (let i = 0; i < 7; i++) { const t = (i + 0.5) / 7 * len; g.box(x + s * t, y + 0.98 + t * 0.16, z, len / 7, 0.1, 0.1, i % 2 ? 0xe8e4dc : 0xc02820, 0, 0, s * 0.16); }
    this.cbox(x, z, 0.4, 1.05, 0.4, 'metal', { kind: 'post' }); this.cbox(x + s * len / 2, z, len * 0.9, 0.5, 0.12, 'wood', { y: y + 0.85, kind: 'barrier', stand: false });
    const bx = x - s * 1.9; g.box(bx, y + 0.6, z, 1.6, 1.2, 1.5, PAL.olive); g.box(bx, y + 2.3, z, 1.9, 0.1, 1.8, PAL.metalD); for (const a of [-0.74, 0.74]) for (const b of [-0.69, 0.69]) g.box(bx + a, y + 1.75, z + b, 0.1, 1.1, 0.1, PAL.oliveD); g.box(bx, y + 1.25, z, 1.7, 0.06, 1.6, PAL.woodL);
    this.cbox(bx, z, 1.6, 1.22, 1.5, 'wood', { kind: 'booth' }); const st = g.count; g.box(bx, y + 1.75, z + 0.74, 1.35, 0.9, 0.02, 0x9fc4cc); const k = this.cbox(bx, z + 0.74, 1.4, 0.95, 0.06, 'glass', { y: y + 1.27, kind: 'glass', stand: false }); this.brk(st, k, 5);
  }
  table(dx, dz, ax = 1) { const x = this.X(dx), z = this.Z(dz), y = this.y(x, z), g = this.g, w = ax ? 1.8 : 0.85, d = ax ? 0.85 : 1.8; g.box(x, y + 0.8, z, w, 0.06, d, PAL.woodL); for (const a of [-1, 1]) for (const b of [-1, 1]) g.box(x + a * (w / 2 - 0.08), y + 0.4, z + b * (d / 2 - 0.08), 0.07, 0.8, 0.07, PAL.woodD); this.cbox(x, z, w, 0.83, d, 'wood', { kind: 'table' }); return { x, y: y + 0.83, z }; }
  light(x, y, z, fx, fz) { const g = this.g; g.box(x, y + 0.12, z, 0.16, 0.24, 0.16, PAL.metalD); g.beam(x - fx * 0.2, y + 0.42, z - fz * 0.2, x + fx * 0.18, y + 0.34, z + fz * 0.18, 0.44, PAL.metalD, T.c12); g.beam(x + fx * 0.18, y + 0.34, z + fz * 0.18, x + fx * 0.2, y + 0.335, z + fz * 0.2, 0.38, C(0xfff4cc).clone().multiplyScalar(1.7), T.c12); }
  flag(x, y, z, h, c = PAL.red) { const g = this.g; g.beam(x, y, z, x, y + h, z, 0.05, 0xb8b8b0, T.c6); for (let i = 0; i < 4; i++) g.box(x + 0.16 + i * 0.28, y + h - 0.35 - i * 0.03, z + Math.sin(i * 1.4) * 0.07, 0.29, 0.62, 0.025, this.tint(c, 0.12), Math.cos(i * 1.4) * 0.35); }
  mast(dx, dz, h = 5) { const x = this.X(dx), z = this.Z(dz), y = this.y(x, z); this.g.beam(x, y, z, x, y + h, z, 0.14, PAL.metalD, T.c6); this.light(x, y + h, z, -this.sd * 0.8, 0.6); this.cbox(x, z, 0.2, h, 0.2, 'metal', { kind: 'post', stand: false }); }
  tower() {
    const { x, z } = this.def, y = this.y(x, z), g = this.g, D = 2, H6 = 6, top = y + H6, W1 = PAL.wood, W2 = PAL.woodD;
    for (const a of [-1, 1]) for (const b of [-1, 1]) {
      g.beam(x + a * 2.1, y - 0.3, z + b * 2.1, x + a * 1.75, top, z + b * 1.75, 0.24, W2); g.beam(x + a * 1.85, top, z + b * 1.85, x + a * 1.85, top + 2.5, z + b * 1.85, 0.13, W2);
      this.col(x + a * 1.95 - 0.17, y - 0.5, z + b * 1.95 - 0.17, x + a * 1.95 + 0.17, top - 0.2, z + b * 1.95 + 0.17, 'wood', { kind: 'leg', stand: false });
    }
    for (const [h0, h1] of [[0.4, 2.9], [2.9, 5.5]]) { const k0 = 2.08 - h0 * 0.055, k1 = 2.08 - h1 * 0.055; for (const s of [-1, 1]) { g.beam(x - k0, y + h0, z - s * k0, x + k1, y + h1, z - s * k1, 0.09, W1); g.beam(x + k0, y + h0, z - k0 * s, x - k1, y + h1, z - k1 * s, 0.09, W1); g.beam(x + s * k0, y + h0, z - k0, x + s * k1, y + h1, z + k1, 0.09, W1); g.beam(x - k1, y + h1, z + s * k1, x + k1, y + h1, z + s * k1, 0.12, W2); g.beam(x + s * k1, y + h1, z - k1, x + s * k1, y + h1, z + k1, 0.12, W2); } }
    for (let i = 0; i < 11; i++) g.box(x, top - 0.05, z - D + 0.19 + i * 0.362, D * 2 + 0.1, 0.1, 0.34, this.tint(W1, 0.16)); g.box(x - 1.3, top - 0.18, z, 0.16, 0.18, 4, W2); g.box(x + 1.3, top - 0.18, z, 0.16, 0.18, 4, W2);
    this.col(x - D, top - 0.25, z - D, x + D, top, z + D, 'wood', { kind: 'deck', solid: false }); platforms.push({ x0: x - D, x1: x + D, z0: z - D, z1: z + D, top, site: this.id });
    const rail = (cx, cz, w, d) => { for (const h of [0.18, 0.5, 0.82]) g.box(cx, top + h, cz, w, 0.22, d, this.tint(W1, 0.18)); g.box(cx, top + 1.0, cz, w + 0.06, 0.07, d + 0.08, W2); this.col(cx - w / 2, top, cz - d / 2, cx + w / 2, top + 1.03, cz + d / 2, 'wood', { kind: 'rail', stand: false }); };
    rail(x, z - 1.95, 4, 0.08); rail(x - 1.95, z, 0.08, 4); rail(x + 1.95, z, 0.08, 4); rail(x - 1.25, z + 1.95, 1.5, 0.08); rail(x + 1.25, z + 1.95, 1.5, 0.08);
    for (const s of [-1, 1]) { g.box(x + s * 1.2, top + 2.85, z, 2.6, 0.07, 5, 0x59614e, 0, 0, -s * 0.3); for (let i = 0; i < 6; i++) g.box(x + s * 1.2, top + 2.89, z - 2.1 + i * 0.84, 2.6, 0.04, 0.07, 0x474e3f, 0, 0, -s * 0.3); }
    for (const s of [-1, 1]) g.beam(x + s * 0.32, y, z + 2.5, x + s * 0.32, top + 0.95, z + 2.1, 0.08, W2); for (let i = 0; i < 17; i++) { const h = 0.3 + i * 0.36; g.box(x, y + h, z + 2.5 - h * 0.058, 0.64, 0.05, 0.06, PAL.woodL); }
    this.light(x - this.sd * 1.6, top + 1.03, z - 1.6, -this.sd * 0.7, -0.7); this.flag(x + this.sd * 1.9, top + 2.4, z + 1.9, 2.4);
    g.box(x + 1.2, top + 0.22, z + 1.2, 0.8, 0.44, 0.5, PAL.oliveD); this.radio(x + 1.2, top + 0.44, z + 1.2);
    devices.push({ id: 'lad_' + this.id, kind: 'ladder', site: this.id, pos: new THREE.Vector3(x, y, z + 2.6), label: 'Лестница на вышку', done: false, bottom: new THREE.Vector3(x, getH(x, z + 3.3), z + 3.3), top: new THREE.Vector3(x, top, z + 0.9) });
    return top;
  }
}
const mines = []; let propMat = null;

const ring = (S, r, n, a0 = 0, dx = 0, dz = 0) => Array.from({ length: n }, (_, i) => { const a = a0 + i / n * 6.283; return { x: S.X(dx + Math.cos(a) * r), z: S.Z(dz + Math.sin(a) * r) }; });
function spawn(S, kind, dx, dz, o = {}) { const s = { kind, x: S.X(dx), z: S.Z(dz), site: S.id, ...o }; spawns.push(s); return s; }

function buildSites() {
  const mk = {}; for (const s of SITES) mk[s.id] = new Site(s.id);
  let S;
  /* старт */
  S = mk.start; S.crate(4, -2); S.crate(4.9, -2.3, 0.7); S.crate(4.3, -2.1, 0.6, { y: getH(S.X(4.3), S.Z(-2.1)) + 0.9 }); S.fire(1, 3); S.bag(3.2, 4, 0.6, 0x5a6048); S.seat(-0.8, 4.4, 1); S.can(5.6, -1);
  S.boat(S.X(-10.4), S.Z(1), Math.max(0.05, getH(S.X(-10.4), S.Z(1))), 0, { col: 0x3f4a3a, motor: true, l: 4.4, w: 1.8 });
  S.item('ammo', 3, -4, { sub: '5.56', amount: 60 }); S.item('medkit', 5.2, 1); S.item('note', -1.5, -3, { name: 'Приказ № 17', text: 'Группа «Прилив». Идёте вверх по ручью на север. Вышки снимать тихо — у снайперов рации. В лагере «Перекат» есть генератор: если оживите его, получим картинку со спутника. Конечная цель — терминал на базе у озера. Ключ-карту ищите у офицеров лагеря «Альфа». Удачи.' });

  /* A1 «Брод» */
  S = mk.A1; S.fire(0, 0); S.seat(-0.2, 2.2, 1); S.seat(-2.3, 0.2, 0); S.tent(6, -4, { col: PAL.tentOld, old: true, ax: 1, face: -S.sd }); S.tent(6.5, 3.5, { col: PAL.tentOld2, old: true, ax: 1, face: -S.sd }); S.tent(-3, -8, { col: 0x8a7560, old: true, w: 2.4, l: 3, h: 1.6 });
  S.bag(3.2, 1.2, 1.4); S.bag(2.6, -2.6, 0.4, 0x7a4a3a); S.junk(1.5, -1.2, 9); S.junk(-2, 4, 5); S.crate(9, 0); S.crate(10, 0.3, 0.8, { loot: ['bandage'] }); S.crate(9.4, 0.1, 0.65, { y: getH(S.X(9.4), S.Z(0.1)) + 0.9 }); S.crate(-7, 5, 0.9, { loot: ['ammo', { sub: '9мм', amount: 24 }] });
  { const t = S.table(1, -6.5); S.radio(t.x - 0.4, t.y, t.z); S.lantern(t.x + 0.5, t.y, t.z); } S.can(2.6, -7); S.can(3, -6.6, 0x4a5a3a); S.fence(12.5, 0, 10, 0); S.fence(5, 11.5, 7.5, 1);
  { const x = S.X(-4.2), z = S.Z(2.4), y = getH(x, z); S.g.cyl(x, y + 0.24, z, 0.36, 0.48, 0x6d553b, 0, 0, 0, T.c12); S.g.cyl(x, y + 0.485, z, 0.32, 0.02, 0xc2a370, 0, 0, 0, T.c12); S.cbox(x, z, 0.6, 0.49, 0.6, 'bark', { kind: 'log' }); spawnItem('axe', x, z, { y: y + 0.42 }); }
  S.item('medkit', 4.3, -1.4); S.item('medkit', -4.6, -6); S.item('bandage', 2.5, 5); S.item('bandage', 8, -7); S.item('ammo', -6, -1, { sub: '5.56', amount: 60 }); S.item('ammo', 8.6, 6.4, { sub: '9мм', amount: 45 });
  S.item('note', 1.2, 2.6, { name: 'Дневник туриста', text: '12 мая. Вода в ручье упала за одну ночь, а утром вернулась — будто прилив, хотя до моря сотни километров. Лесник сказал собирать вещи. Мы посмеялись.\n14 мая. На том берегу поставили вышку. Ночью светят прожектором прямо в палатки. Уходим через мост, топор бросаю — тяжёлый.' });

  /* A2 «Перекат» */
  S = mk.A2; S.fire(-1, 1); S.seat(-1, 3.2, 1); S.tent(5.5, -6, { col: 0x7d8468, old: true }); S.tent(-4.5, -7, { col: PAL.tentOld, old: true, ax: 1, face: S.sd }); S.tent(9, 3, { col: 0x84705a, old: true, ax: 1, face: -S.sd, w: 3.4, l: 4.6, h: 2.3 });
  { const p = S.generator(2.5, 7, true); devices.push({ id: 'gen_A2', kind: 'generator', site: 'A2', pos: p, label: 'Сломанный генератор', done: false }); }
  S.can(4, 7.6); S.can(4.4, 7.1); S.bag(1.5, -2, 1.1); S.bag(3, -1.2, 0.7, 0x6b5a3c); S.junk(-1, -1.5, 8); S.crate(-7, 3); S.crate(-7.2, 4.1, 0.8, { loot: ['medkit'] }); S.crate(6.4, 8, 0.9, { loot: ['bandage'] }); S.crate(11, -3); { const t = S.table(0.5, -6, 1); S.radio(t.x, t.y, t.z); S.lantern(t.x - 0.6, t.y, t.z + 0.1); } S.fence(0, 12.6, 10, 1); S.fence(12.8, -4, 7.5, 0); S.mast(5.2, 9.6, 4.5);
  S.item('medkit', 2.4, -7.6); S.item('medkit', 7, 6.2); S.item('bandage', -4, 1); S.item('bandage', 5.6, -2.8); S.item('ammo', -5.5, 6, { sub: '12к', amount: 24 }); S.item('ammo', 9.5, 7, { sub: '5.56', amount: 60 }); S.item('ammo', 3, -10, { sub: '.338', amount: 10 }); S.item('armor', 11, -5);
  S.item('note', 1, 4.6, { name: 'Записка механика', text: 'Генератор встал: перебило топливную трубку, щётки целы. Кто умеет держать отвёртку — работы на десять секунд. От него запитан узел связи, на нём висит карта всей долины с постами. Я ждать не стал: ночью из воды выходили люди в чёрном.' });

  /* A3 «Затон» */
  S = mk.A3; S.fire(1, 0); S.seat(1, -2.2, 1); S.tent(7, 4, { col: 0x6f7a6a, old: true, ax: 1, face: -S.sd }); S.tent(5, -7, { col: PAL.tentOld, old: true }); S.junk(0, 2, 8); S.bag(3.5, 1.5, 0.9, 0x40566a); S.crate(-3, 7); S.crate(-4.1, 7.2, 0.8, { loot: ['grenade'] }); S.crate(10.5, -1, 0.9, { loot: ['bandage'] }); S.fence(12.8, 0, 10, 0); S.fence(3, -12.8, 7.5, 1);
  { let dx = -10; while (dx > -20 && getH(S.X(dx), S.Z(2)) > 0.55) dx -= 0.4; const x = S.X(dx), z = S.Z(2); S.boat(x, z, getH(x, z), 0, { l: 4.2, w: 1.6, col: 0x7a6a4c }); S.g.beam(x + 1.4, getH(x + 1.4, z - 1) + 0.05, z - 1.8, x + 1.7, getH(x + 1.4, z + 1) + 0.09, z + 1.1, 0.06, PAL.woodL); }
  { const t = S.table(-2.5, -5.5); S.radio(t.x + 0.3, t.y, t.z); S.lantern(t.x - 0.5, t.y, t.z); } S.can(-1, -6);
  S.item('medkit', 4, -3.4); S.item('medkit', -5.6, 6); S.item('bandage', 8, 0.6); S.item('bandage', -5, -3); S.item('ammo', 9, -6, { sub: '7.62', amount: 60 }); S.item('ammo', 2, 9, { sub: '5.56', amount: 90 }); S.item('ammo', -1.5, 8.6, { sub: '.338', amount: 10 }); S.item('grenade', 10, 6.4, { amount: 2 });
  S.item('note', 2.6, 1.4, { name: 'Последняя запись лесника', text: 'Они называют это «Прилив». Насосы под озером качают воду туда и обратно, ручей дышит, как живой. Терминал в главном лагере управляет шлюзами. Остановите его — и лес затихнет. Лодку оставляю у воды, если кому-то придётся уходить быстро.' });

  /* вышки */
  const base = { T1: ['patrol'], T2: ['patrol'], T3: ['handler', 'dog'], T4: ['patrol'], T5: ['patrol', 'patrol'], T6: ['handler', 'dog'] };
  for (const id of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']) {
    S = mk[id]; const top = S.tower(); spawns.push({ kind: 'sniper', x: S.def.x, z: S.def.z - 0.6, y: top, site: id });
    base[id].forEach((k, i) => spawn(S, k, 4.4, 2 + i * 1.3, { patrol: ring(S, 6.5, 4, i ? 0.5 : 0) }));
    S.crate(3.8, -3); S.crate(3.9, -4.1, 0.75, { loot: ['bandage'] }); S.sandbags(-4.6, 0.5, 2.8, 0, 4); if (id !== 'T1') S.barrel(-3.4, -4.3);
    spawnItem('ammo', S.def.x - 1.2, S.def.z + 1.1, { sub: '7.62', amount: 20, y: top }); S.item('bandage', -3, 4);
  }
  spawnItem('weapon', mk.T2.def.x + 1.1, mk.T2.def.z - 1.2, { sub: 'svd', y: getH(mk.T2.def.x, mk.T2.def.z) + 6 });

  /* E1 «Альфа» */
  S = mk.E1; S.tent(9, -9, { ax: 1, face: -S.sd, w: 3.6, l: 5, h: 2.4 }); S.tent(10, -3.5, { ax: 1, face: -S.sd, w: 3.6, l: 5, h: 2.4 }); S.tent(3, -14, { w: 3.2, l: 4.2 }); S.fire(3, -2); S.seat(3, 0.4, 1); S.seat(0.8, -2.4, 0);
  S.sandbags(-6, 13, 4, 1); S.sandbags(-12, 6, 3.6, 0); S.sandbags(-13, -5, 3.6, 0); S.sandbags(3, 9, 3.2, 1); S.sandbags(-4, -7, 3.2, 1); S.sandbags(-5, 3, 2.6, 0); S.sandbags(8, 14, 3, 1);
  let a = S.ammoBox(0, 6); spawnItem('ammo', a.x, a.z, { sub: '5.56', amount: 90, y: a.y }); a = S.ammoBox(1.4, 6.2); spawnItem('ammo', a.x, a.z, { sub: '12к', amount: 24, y: a.y }); a = S.ammoBox(12, 3, 1); spawnItem('ammo', a.x, a.z, { sub: '7.62', amount: 60, y: a.y }); a = S.ammoBox(12, 4.5, 1); spawnItem('ammo', a.x, a.z, { sub: '9мм', amount: 60, y: a.y });
  S.weaponCrate(6, 3, 'spas'); S.item('grenade', 4.4, 5, { amount: 2 }); S.item('grenade', -9, -8); S.item('armor', 7.6, 5); S.item('medkit', 6.4, -6.2); S.item('bandage', -2, -9); S.item('ammo', 12.6, 7, { sub: '5.56', amount: 60 });
  { const t = S.table(5.8, -10.5, 0); S.radio(t.x, t.y, t.z - 0.5); spawnItem('keycard', t.x, t.z + 0.35, { y: t.y - 0.05, name: 'Ключ-карта «Прилив»' }); }
  S.barrel(-1, 11); S.barrel(-1.8, 11.5); S.barrel(11, 8.5); S.barrel(-10, -10.5); S.gas(11.8, -12); S.gas(12.3, -12); S.generator(14, -7); S.mast(-9, 9.5); S.mast(8, -16);
  S.barrier(3.5, 17.5); S.fence(-10, 17.6, 7.5, 1, true); S.fence(16, 14, 5, 1, true); S.fence(17.5, 3, 15, 0, true); S.fence(6, -18.2, 15, 1, true); S.fence(-16.5, -11, 5, 0); S.crate(-7.5, -2); S.crate(-8.4, -1.8, 0.8, { loot: ['medkit'] }); S.crate(14.5, 0); S.crate(14.3, 1.1, 0.8, { loot: ['ammo', { sub: '7.62', amount: 30 }] }); S.flag(S.X(0), getH(S.X(0), S.Z(-6)), S.Z(-6), 6);
  S.mine(-14.5, 12); S.mine(-15.5, 1.5); S.mine(-11.5, 15);
  { const p = S.turret(-8, 6, 0, 1); spawns.push({ kind: 'gunner', x: p.x, z: p.z, site: 'E1' }); }
  spawn(S, 'patrol', 3, 14.5, { patrol: ring(S, 15, 6, 1.5) }); spawn(S, 'patrol', -10, -6, { patrol: ring(S, 10, 5, 3.2) }); spawn(S, 'assault', 2, 4); spawn(S, 'assault', 6, -3); spawn(S, 'handler', -2, -11, { patrol: ring(S, 12.5, 5, 4.6) }); spawn(S, 'dog', -3, -12, { patrol: ring(S, 12.5, 5, 4.5) });
  S.item('note', 4.6, -11.6, { name: 'Радиожурнал «Альфа»', text: '06:10 — «Браво» подтвердил смену. 07:40 — водолазы вышли на затон. 09:00 — офицер требует держать ключ-карту при штабной палатке, а не в карманах. 11:20 — на южной тропе свежие следы. Отряд? Усилить барьер.' });

  /* E2 «Браво» */
  S = mk.E2; S.tent(11, -8, { ax: 1, face: -S.sd, w: 3.8, l: 5.4, h: 2.5, col: 0x4e5a3a }); S.tent(12, -2, { ax: 1, face: -S.sd, w: 3.8, l: 5.4, h: 2.5, col: 0x4e5a3a }); S.tent(-3, -14.5, { col: 0x4e5a3a }); S.tent(1.5, -15, { col: 0x4e5a3a }); S.fire(-1, 2); S.seat(-1, 4.2, 1); S.container(7, 8, 1, 0x5b6a72); S.truck(14, 5, 0);
  S.sandbags(-7, 14, 4, 1); S.sandbags(-13, 3, 4, 0); S.sandbags(-12, -8, 3.6, 0); S.sandbags(1, 10.5, 3.2, 1); S.sandbags(-5, -5, 3.2, 1); S.sandbags(4, -3, 3, 0); S.sandbags(-15, 9, 2.6, 0); S.sandbags(4, -9.5, 3, 1);
  a = S.ammoBox(2, -6); spawnItem('ammo', a.x, a.z, { sub: '.338', amount: 20, y: a.y }); a = S.ammoBox(3.2, -6.1); spawnItem('ammo', a.x, a.z, { sub: '7.62', amount: 60, y: a.y }); a = S.ammoBox(3, 5.4); spawnItem('ammo', a.x, a.z, { sub: '5.56', amount: 90, y: a.y }); a = S.ammoBox(4.2, 5.4); spawnItem('ammo', a.x, a.z, { sub: '12к', amount: 24, y: a.y });
  S.weaponCrate(7, -5.4, 'awp'); S.item('grenade', 1, -8.5, { amount: 2 }); S.item('grenade', -9, 7, { amount: 2 }); S.item('armor', 6, 1); S.item('medkit', 8.4, -11.5); S.item('medkit', -4.6, -11.6); S.item('bandage', 5.4, -13); S.item('ammo', -10, -4, { sub: '9мм', amount: 60 });
  S.barrel(4.4, 12.2); S.barrel(5.3, 12.4); S.barrel(-9.5, -11); S.barrel(-10.3, -11.2); S.barrel(10.4, 1.6); S.gas(15.5, -11.5); S.gas(16, -11.2); S.generator(16.5, -5); S.mast(-11, 11); S.mast(7, -17);
  S.barrier(0.5, 18.5); S.fence(-11, 18.6, 7.5, 1, true); S.fence(12, 18.4, 12.5, 1, true); S.fence(18.7, 0, 20, 0, true); S.fence(6, -19.2, 17.5, 1, true); S.fence(-15, -13, 5, 0); S.crate(-8, 0); S.crate(-8.2, 1.1, 0.8, { loot: ['ammo', { sub: '5.56', amount: 30 }] }); S.crate(-7, 0.2, 1.1); S.crate(9.5, -14.6, 0.9, { loot: ['medkit'] }); S.flag(S.X(0), getH(S.X(0), S.Z(-2)), S.Z(-2), 6.5);
  S.mine(-15.5, 13.5); S.mine(-17, -3); S.mine(-3.5, 17);
  { const p = S.turret(-9, 9.5, 0, 1); spawns.push({ kind: 'gunner', x: p.x, z: p.z, site: 'E2' }); }
  spawn(S, 'assault', -4, 7); spawn(S, 'assault', 4, 1); spawn(S, 'assault', -10, -5); spawn(S, 'heavy', 0, -4); spawn(S, 'grenadier', 8, -1.4); spawn(S, 'patrol', 3, 15.5, { patrol: ring(S, 16, 6, 1.5) });
  S.item('note', 6.6, -8.4, { name: 'Письмо домой', text: 'Марта, платят хорошо, но место дурное. Ночью вода уходит из ручья, и на дне видно трубы — толщиной с вагон. Инженеры шепчутся, что «Прилив» может поднять уровень на десять метров за час. Если кто-то дойдёт до терминала у озера, всё это кончится. Иногда я этого жду.' });

  /* финальная база */
  S = mk.F; S.container(8, -14, 1, 0x7a4030); S.container(15, -14, 1, 0x40607a); S.container(11, -14.1, 1, 0x5e6a4a, getH(S.X(11), S.Z(-14)) + 2.5); S.container(20, -6, 0, 0x6e7274); S.container(20, 3, 0, 0x7a6a34); S.container(-4, -19, 1, 0x40607a); S.container(-3, 12, 0, 0x5e6a4a);
  S.tent(12, 13, { ax: 1, face: -S.sd, w: 4, l: 6, h: 2.6, col: 0x47533a }); S.tent(12, 18, { ax: 1, face: -S.sd, w: 4, l: 6, h: 2.6, col: 0x47533a }); S.tent(5, 20, { w: 3.4, l: 4.6, col: 0x47533a }); S.truck(13, 5.5, 1); S.fire(4, 14); S.seat(4, 16.2, 1);
  S.sandbags(-10, 14, 4, 1); S.sandbags(-14, 4, 4, 0); S.sandbags(-13, -9, 4, 0); S.sandbags(1, 6, 3.6, 1); S.sandbags(-6, 0, 3.6, 0); S.sandbags(6, -6, 3.6, 1); S.sandbags(-2, -10, 3, 1); S.sandbags(10, 0, 3, 0); S.sandbags(3, 25, 4, 1); S.sandbags(-6, 23, 3.4, 1); S.sandbags(1, -4, 2.4, 0);
  { // командный пост с терминалом
    const x = S.X(3), z = S.Z(-1), y = getH(x, z), g = S.g, sc = C(0x58ffb0).clone().multiplyScalar(1.5);
    g.box(x, y + 0.45, z, 1.7, 0.9, 0.7, 0x4b5458); g.box(x, y + 0.93, z + 0.1, 1.8, 0.06, 0.9, PAL.metalD); g.box(x, y + 1.35, z - 0.12, 1.1, 0.72, 0.1, PAL.black, 0, -0.08); g.box(x, y + 1.35, z - 0.06, 0.98, 0.6, 0.02, 0x0d3a2c, 0, -0.08);
    for (let i = 0; i < 6; i++) g.box(x - 0.15 + (i % 3) * 0.06, y + 1.56 - i * 0.08, z - 0.043 + (i - 2) * 0.006, 0.55 - (i % 3) * 0.14, 0.03, 0.02, sc, 0, -0.08); g.box(x, y + 0.98, z + 0.28, 0.75, 0.04, 0.24, 0x2a2e30, 0, 0.08);
    for (const s of [-1, 1]) { g.box(x + s * 1.15, y + 0.9, z - 0.1, 0.5, 1.8, 0.6, 0x3a4246); for (let i = 0; i < 6; i++) g.box(x + s * 1.15, y + 0.4 + i * 0.24, z + 0.21, 0.36, 0.05, 0.02, i % 2 ? sc : 0x808a88); }
    for (const p of [-1, 1]) for (const q of [-1, 1]) g.box(x + p * 2.2, y + 1.4, z + q * 1.9, 0.12, 2.8, 0.12, PAL.metalD); g.box(x, y + 2.85, z, 4.8, 0.1, 4.2, PAL.canvas); g.box(x, y + 2.68, z + 2.08, 4.7, 0.3, 0.05, PAL.olive); g.box(x, y + 2.68, z - 2.08, 4.7, 0.3, 0.05, PAL.olive);
    g.beam(x + 1.15, y + 1.8, z - 0.2, x + 1.15, y + 5.4, z - 0.2, 0.06, PAL.metal, T.c6); g.add(T.ring, g.mat(x + 1.15, y + 5.1, z - 0.2, 0.9, 0.9, 0.5), PAL.metal);
    S.cbox(x, z - 0.05, 2.8, 1.7, 0.7, 'metal', { kind: 'terminal', stand: false }); for (const p of [-1, 1]) for (const q of [-1, 1]) S.cbox(x + p * 2.2, z + q * 1.9, 0.14, 2.8, 0.14, 'metal', { kind: 'post', stand: false });
    devices.push({ id: 'term_F', kind: 'terminal', site: 'F', pos: new THREE.Vector3(x, y, z + 0.5), label: 'Терминал «Прилив»', done: false });
  }
  { // причал над озером
    const dir = -S.sd, x0 = S.X(-17.5), len = 17, x1 = x0 + dir * len, z = S.Z(-4), top = 1.35, g = S.g, lo = Math.min(x0, x1), hi = Math.max(x0, x1);
    for (let i = 0; i < 42; i++) g.box(lo + (i + 0.5) * len / 42, top - 0.05, z, len / 42 - 0.03, 0.1, 3.1, S.tint(PAL.wood, 0.18)); for (const s of [-1, 1]) g.box((lo + hi) / 2, top - 0.18, z + s * 1.3, len, 0.16, 0.16, PAL.woodD);
    for (let i = 0; i <= 5; i++) for (const s of [-1, 1]) { const x = lo + i * len / 5, b = Math.min(0, getH(x, z + s * 1.5)); g.beam(x, b - 0.3, z + s * 1.5, x, top + (i % 2 ? 0.1 : 0.75), z + s * 1.5, 0.2, PAL.woodD, T.c6); }
    S.col(lo, top - 0.25, z - 1.55, hi, top, z + 1.55, 'wood', { kind: 'deck', solid: false }); platforms.push({ x0: lo, x1: hi, z0: z - 1.55, z1: z + 1.55, top });
    S.boat(x1 - dir * 3, z + 2.7, 0.02, 1, { l: 5.4, w: 2, col: 0xb8bcb4, motor: true }); S.boat(x1 - dir * 7.5, z - 2.7, 0.02, 1, { l: 4.4, w: 1.7, col: 0x4a5644, motor: true });
    const cx = x1 - dir * 1.2; g.box(cx, top + 0.3, z - 0.9, 0.7, 0.6, 0.7, PAL.oliveD); S.col(cx - 0.35, top, z - 1.25, cx + 0.35, top + 0.6, z - 0.55, 'wood', { kind: 'case' }); S.barrel((x1 - dir * 2.4 - S.def.x) * S.sd, -5.1, { y: top });
    spawnItem('ammo', x1 - dir * 1.4, z + 0.7, { sub: '5.56', amount: 60, y: top }); S.dockTop = top;
  }
  a = S.ammoBox(7, -4, 1); spawnItem('ammo', a.x, a.z, { sub: '5.56', amount: 120, y: a.y }); a = S.ammoBox(16, -9); spawnItem('ammo', a.x, a.z, { sub: '7.62', amount: 90, y: a.y }); a = S.ammoBox(17.3, -9); spawnItem('ammo', a.x, a.z, { sub: '12к', amount: 24, y: a.y }); a = S.ammoBox(9, 10); spawnItem('ammo', a.x, a.z, { sub: '.338', amount: 15, y: a.y }); a = S.ammoBox(-8, -14, 1); spawnItem('ammo', a.x, a.z, { sub: '9мм', amount: 75, y: a.y });
  S.weaponCrate(4, 9.5, 'm249'); S.item('medkit', 7.5, 15); S.item('medkit', 17, 0.5); S.item('medkit', -5, -13); S.item('bandage', 9, 21.5); S.item('bandage', -8, 5); S.item('armor', 5.5, 3.5); S.item('armor', -9, 20); S.item('grenade', 2, -6.5, { amount: 3 }); S.item('grenade', -11, 0, { amount: 2 }); S.item('weapon', 17, -3, { sub: 'vector' });
  S.barrel(12, -8); S.barrel(12.8, -8.3); S.barrel(12.3, -9); S.barrel(-8, 9); S.barrel(-8.8, 9.4); S.barrel(8, 6.6); S.barrel(-12, -14); S.gas(17.5, 7); S.gas(18, 7.2); S.generator(17, 11.5); S.generator(0, -13.5); S.mast(-12, 18, 6); S.mast(0, 19, 6); S.mast(18, -18, 6); S.mast(-10, -17, 6);
  S.barrier(-3.4, 27.5); S.fence(-14, 26, 10, 1, true); S.fence(12.5, 27.5, 20, 1, true); S.fence(24.5, 13, 22.5, 0, true); S.fence(25.5, -10, 20, 0, true); S.fence(9, -25, 25, 1, true); S.crate(6, 11.8); S.crate(7, 11.8, 0.8, { loot: ['medkit'] }); S.crate(15, -5, 1.1); S.crate(14, -4.6, 0.9, { loot: ['grenade'] }); S.crate(-7, 17); S.crate(-7.9, 17.4, 0.8, { loot: ['ammo', { sub: '5.56', amount: 60 }] }); S.crate(-10, -5, 1.1); S.crate(16.2, 9, 1); S.flag(S.X(6), getH(S.X(6), S.Z(2)), S.Z(2), 8); S.flag(S.X(-1.2), getH(S.X(-1.2), S.Z(24)), S.Z(24), 5);
  { let p = S.turret(-7, 19.5, 0, 1); spawns.push({ kind: 'gunner', x: p.x, z: p.z, site: 'F' }); p = S.turret(9, 23.5, 0, 1); spawns.push({ kind: 'gunner', x: p.x, z: p.z, site: 'F' }); }
  spawn(S, 'officer', 4.6, 1.8); spawn(S, 'heavy', 0, 9); spawn(S, 'heavy', -3, -5); spawn(S, 'assault', -9, 11.4); spawn(S, 'assault', 8, 1.8); spawn(S, 'assault', -10, -8); spawn(S, 'grenadier', 14, 1.4); spawn(S, 'handler', 2, 22, { patrol: ring(S, 17, 6, 1.3) }); spawn(S, 'dog', 1, 21, { patrol: ring(S, 17, 6, 1.2) }); spawn(S, 'drone', -20, 0, { y: 4, patrol: ring(S, 12, 5, 0, -16, 0) });
  S.item('note', 2.4, 3.4, { name: 'Протокол «Прилив»', text: 'Терминал принимает только карту с красной полосой. После ввода шлюзы закрываются за сорок секунд, насосы встают, связь с вышками пропадает. В случае прорыва — оборонять пост до последнего и подорвать склад у контейнеров.' });

  /* между лагерями */
  const near = (x, z) => { let b = 'start', bd = 1e9; for (const s of SITES) { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; b = s.id; } } return b; };
  const roam = (z, off, z2) => { const p = [z, (z + z2) / 2, z2].map(q => ({ x: creekX(q) + off, z: q })); for (let i = 0; i < 2; i++) { const x = p[0].x + i * 1.6, zz = z + i * 1.2; spawns.push({ kind: 'patrol', x, z: zz, site: near(x, zz), patrol: p.map(q => ({ x: q.x + i * 1.6, z: q.z + i * 1.2 })) }); } };
  roam(145, -26, 105); roam(100, 20, 82); roam(20, 20, 6); roam(-30, 22, -48); roam(-98, 20, -112); roam(-188, -22, -208); roam(-228, 34, -238);
  for (const [k, z, y] of [['drone', 40, 3.5], ['drone', -110, 3.5]]) spawns.push({ kind: k, x: creekX(z), z, y, site: near(creekX(z), z), patrol: [z + 14, z, z - 14].map(q => ({ x: creekX(q), z: q })) });
  for (const z of [-108, -136]) spawns.push({ kind: 'diver', x: creekX(z), z, site: 'E2', patrol: [z + 7, z - 7].map(q => ({ x: creekX(q), z: q })) });
  for (const q of [[8, 8], [14, -12]]) spawns.push({ kind: 'diver', x: LAKE.x + q[0], z: LAKE.z + q[1], site: 'F', patrol: [{ x: LAKE.x + q[0], z: LAKE.z + q[1] }, { x: LAKE.x - q[0], z: LAKE.z + q[1] }] });

  /* мосты и водопад */
  BRIDGES.forEach((b, i) => {
    S = new Site('bridge' + i); const g = S.g, { x, z, half: h, top } = b, n = Math.round(h * 2 / 0.32), W2 = 1.35;
    for (let k = 0; k < n; k++) g.box(x - h + (k + 0.5) * 2 * h / n, top - 0.05 + (S.rnd() - 0.5) * 0.02, z, 2 * h / n - 0.035, 0.1, W2 * 2 + 0.1 + S.rnd() * 0.16, S.tint(PAL.wood, 0.22));
    for (const s of [-1, 1]) {
      g.beam(x - h, top - 0.24, z + s * 0.95, x + h, top - 0.24, z + s * 0.95, 0.28, PAL.woodD, T.c8); const m = Math.round(h * 2 / 2.4);
      for (let k = 0; k <= m; k++) { const px = x - h + k * 2 * h / m; g.box(px, top + 0.45, z + s * (W2 - 0.05), 0.11, 1.05, 0.11, PAL.woodD); if (k % 2) { const bed = getH(px, z + s * 1); g.beam(px, bed - 0.3, z + s, px, top - 0.2, z + s, 0.24, PAL.woodD, T.c8); } }
      g.beam(x - h, top + 0.95, z + s * (W2 - 0.05), x + h, top + 0.95, z + s * (W2 - 0.05), 0.09, PAL.woodL); g.beam(x - h, top + 0.5, z + s * (W2 - 0.05), x + h, top + 0.5, z + s * (W2 - 0.05), 0.06, PAL.wood);
      S.col(x - h, top, z + s * (W2 - 0.05) - 0.05, x + h, top + 1, z + s * (W2 - 0.05) + 0.05, 'wood', { kind: 'rail', stand: false });
    }
    S.col(x - h, top - 0.12, z - W2, x + h, top, z + W2, 'wood', { kind: 'deck', solid: false }); platforms.push({ x0: x - h - 0.3, x1: x + h + 0.3, z0: z - W2, z1: z + W2, top });
  });
  for (const s of siteGroups) s.finish();
  for (const s of spawns) { if (s.y !== undefined || s.kind === 'diver') continue; for (const p of [s, ...(s.patrol || [])]) { _v.set(p.x, getH(p.x, p.z), p.z); resolveCircle(_v, 0.45); p.x = _v.x; p.z = _v.z; } }
}

/* ───────────────────────── растительность ───────────────────────── */
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function treeGeos() {
  const trunkC = C(0x8a7258), out = {};
  const cardR = (g, c, size, rg, col, nc, r, flat = 0) => { // случайно ориентированная карточка
    const a = r() * 6.283, el = (r() - 0.5) * (1.6 - flat), f = V(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
    const rt = V(-Math.sin(a), 0, Math.cos(a)), up = V().crossVectors(rt, f).normalize(); if (up.y < 0) up.negate(); const ro = (r() - 0.5) * 0.9, A = rt.clone().multiplyScalar(Math.cos(ro)).addScaledVector(up, Math.sin(ro)), B = up.clone().multiplyScalar(Math.cos(ro)).addScaledVector(rt, -Math.sin(ro));
    g.card(c, A.multiplyScalar(size), B.multiplyScalar(size), rg, col, nc);
  };
  const pine = (seed, far, wide) => {
    const r = mulberry(seed), g = new GB(), lv = far ? 7 : 12, y0 = 2.3, y1 = 9.7;
    g.add(far ? tpl(new THREE.CylinderGeometry(0.02, 0.32, 9.4, 4, 1, true)) : tpl(new THREE.CylinderGeometry(0.04, 0.33, 9.6, 7, 3, true)), g.mat(0, far ? 4.6 : 4.6, 0, 1, 1, 1), trunkC, 0, RG.bark);
    for (let i = 0; i < g.c.length; i++) g.c[i] = clamp(g.c[i], 0, 1);
    for (let l = 0; l < lv; l++) {
      const t = l / (lv - 1), y = lerp(y0, y1, Math.pow(t, 0.92)), L = (lerp(2.35, 0.55, Math.pow(t, 0.85)) * wide) * (0.9 + r() * 0.2), n = far ? 5 : (t > 0.8 ? 5 : 7), a0 = r() * 6.283;
      for (let k = 0; k < n; k++) {
        const a = a0 + k / n * 6.283 + (r() - 0.5) * 0.35, dr = lerp(0.62, 0.1, t) + (r() - 0.5) * 0.25, ll = L * (0.85 + r() * 0.3), d = V(Math.cos(a) * Math.cos(dr), -Math.sin(dr), Math.sin(a) * Math.cos(dr)), sd = V(-Math.sin(a), 0, Math.cos(a)), up = V().crossVectors(sd, d), ro = (r() - 0.5) * 1.1;
        const w = sd.multiplyScalar(Math.cos(ro)).addScaledVector(up, Math.sin(ro)).multiplyScalar(ll * (far ? 0.62 : 0.46)), c = V(0, y, 0).addScaledVector(d, ll * 0.5), s = lerp(0.62, 1.12, t) * (0.85 + r() * 0.3);
        g.card(c, w, d.clone().multiplyScalar(ll * 0.53), RG.pine, new THREE.Color(0.30 * s, 0.43 * s, 0.235 * s), V(0, y - 0.7, 0), 0.45);
      }
    }
    for (const a of [0, 1.57]) g.card(V(0, 9.75, 0), V(Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4), V(0, 0.75, 0), RG.pine, new THREE.Color(0.36, 0.5, 0.27), V(0, 8.8, 0));
    return g.build(true);
  };
  const broad = (seed, far, col) => {
    const r = mulberry(seed), g = new GB(), blobs = [[0, 7.6, 0, 2.0]]; for (let i = 0; i < 5; i++) { const a = i / 5 * 6.283 + r(), q = 1.5 + r() * 0.6; blobs.push([Math.cos(a) * q, 5.9 + r() * 1.7, Math.sin(a) * q, 1.45 + r() * 0.45]); }
    g.add(tpl(new THREE.CylinderGeometry(0.13, 0.34, 6.4, far ? 4 : 8, far ? 1 : 3, true)), g.mat(0, 3.1, 0, 1, 1, 1), trunkC, 0, RG.bark);
    if (!far) for (let i = 1; i < 6; i++) { const b = blobs[i]; g.beam(0, 3.9 + i * 0.25, 0, b[0] * 0.9, b[1], b[2] * 0.9, 0.17, C(0x77624c), tpl(new THREE.CylinderGeometry(0.25, 0.5, 1, 5, 1, true)), RG.bark); }
    for (const b of blobs) { const n = far ? 5 : 15; for (let i = 0; i < n; i++) { const u = r() * 2 - 1, a = r() * 6.283, q = Math.sqrt(1 - u * u), rr = b[3] * (0.55 + 0.4 * r()), c = V(b[0] + Math.cos(a) * q * rr, b[1] + u * rr * 0.82, b[2] + Math.sin(a) * q * rr), s = lerp(0.5, 1.12, clamp((c.y - 4.7) / 4.4, 0, 1)) * (0.85 + r() * 0.3); cardR(g, c, (far ? 1.25 : 0.8) * (0.85 + r() * 0.35), RG.leaf, new THREE.Color(col[0] * s, col[1] * s, col[2] * s), V(b[0] * 0.5, b[1] - 0.8, b[2] * 0.5), r); } }
    return g.build(true);
  };
  const birch = (seed, far) => {
    const r = mulberry(seed), g = new GB(); g.add(tpl(new THREE.CylinderGeometry(0.03, 0.14, 8.8, far ? 4 : 6, far ? 1 : 3, true)), g.mat(0, 4.3, 0, 1, 1, 1), C(0xf4f2ea), 0, RG.birch);
    const n = far ? 14 : 38; for (let i = 0; i < n; i++) { const t = (i + r()) / n, y = lerp(3.3, 9.2, t), R = 1.35 * Math.sin(Math.PI * clamp(t * 0.86 + 0.14, 0, 1)) + 0.12, a = r() * 6.283, q = R * (0.35 + 0.65 * r()), s = lerp(0.72, 1.15, t) * (0.85 + r() * 0.3); if (!far && i % 3 === 0) g.beam(0, y - 0.5, 0, Math.cos(a) * q, y + 0.1, Math.sin(a) * q, 0.035, C(0xb0a898), T.box, RG.birch); cardR(g, V(Math.cos(a) * q, y, Math.sin(a) * q), (far ? 1.0 : 0.66) * (0.85 + r() * 0.3), RG.small, new THREE.Color(0.62 * s, 0.72 * s, 0.27 * s), V(0, y - 0.6, 0), r, 0.8); }
    return g.build(true);
  };
  out.pine = [0, 1].map(i => ({ geos: [pine(21 + i, false, i ? 0.82 : 1.05), pine(21 + i, true, i ? 0.82 : 1.05)], r0: 0.31, fol: 2.2 }));
  out.broad = [0, 1].map(i => ({ geos: [broad(41 + i * 5, false, i ? [0.47, 0.57, 0.21] : [0.34, 0.5, 0.2]), broad(41 + i * 5, true, i ? [0.47, 0.57, 0.21] : [0.34, 0.5, 0.2])], r0: 0.31, fol: 4.4 }));
  out.birch = [{ geos: [birch(61, false), birch(61, true)], r0: 0.135, fol: 3.4 }];
  // куст
  const bush = (seed, n, size) => { const r = mulberry(seed), g = new GB(); for (let i = 0; i < n; i++) { const a = r() * 6.283, q = Math.sqrt(r()) * 0.62, y = 0.28 + r() * 0.62 * (1 - q * 0.6), s = lerp(0.5, 1.15, y); cardR(g, V(Math.cos(a) * q, y, Math.sin(a) * q), size * (0.8 + r() * 0.4), i % 3 ? RG.leaf : RG.small, new THREE.Color(0.38 * s, 0.52 * s, 0.22 * s), V(0, -0.1, 0), r, 0.5); } return g.build(true); };
  out.bush = [bush(71, 20, 0.44), bush(71, 8, 0.68)];
  // папоротник
  { const r = mulberry(81), g = new GB(); for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283 + r() * 0.4, el = 0.55 + r() * 0.35, L = 0.42 + r() * 0.12, d = V(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)); g.card(d.clone().multiplyScalar(L * 0.95), V(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(L * 0.52), d.multiplyScalar(L), RG.pine, new THREE.Color(0.42, 0.62, 0.22), V(0, -0.5, 0), 0.6); } out.fern = g.build(true); }
  // камыш
  { const r = mulberry(91), g = new GB(), leaf = [RG.bark[0] + 0.05, RG.bark[1] + 0.1, RG.bark[0] + 0.06, RG.bark[1] + 0.12]; for (let i = 0; i < 9; i++) { const a = r() * 6.283, q = r() * 0.3, h = 0.9 + r() * 0.9, x = Math.cos(a) * q, z = Math.sin(a) * q, lx = Math.cos(a) * h * 0.16, lz = Math.sin(a) * h * 0.16; g.beam(x, -0.1, z, x + lx, h, z + lz, 0.022, new THREE.Color(0.42, 0.52, 0.2), tpl(new THREE.CylinderGeometry(0.15, 0.6, 1, 3, 1, true)), leaf); if (i % 3 === 0) g.beam(x + lx * 0.85, h * 0.86, z + lz * 0.85, x + lx * 1.05, h * 1.05, z + lz * 1.05, 0.06, new THREE.Color(0.28, 0.16, 0.08), T.c6, leaf); } out.reed = g.build(true); }
  // пень
  { const g = new GB(); g.add(tpl(new THREE.CylinderGeometry(0.3, 0.37, 0.5, 9, 1, true)), g.mat(0, 0.25, 0, 1, 1, 1), C(0xffffff), 0.2, RG.bark); const top = tpl(new THREE.CircleGeometry(0.3, 9).rotateX(-Math.PI / 2)), p = [(RG.birch[0] + RG.birch[2]) / 2, 0.8, (RG.birch[0] + RG.birch[2]) / 2 + 0.002, 0.802]; g.add(top, g.mat(0, 0.5, 0, 1, 1, 1), C(0xf0c890).clone().multiplyScalar(1.5), 0, p); g.add(top, g.mat(0, 0.503, 0, 0.55, 1, 0.55), C(0xc89a60).clone().multiplyScalar(1.5), 0, p); g.f.fill(0); out.stump = g.build(true); }
  // валуны
  const rock = (seed, det) => { const t = tpl(new THREE.IcosahedronGeometry(1, det)), g = new GB(); for (let i = 0; i < t.p.length; i += 3) { const x = t.p[i], y = t.p[i + 1], z = t.p[i + 2], k = 0.80 + 0.34 * fbm(x * 1.3 + 9 + seed, y * 1.3 + z * 1.1 + 5, seed, 3); t.p[i] *= k; t.p[i + 1] *= k; t.p[i + 2] *= k; } const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(t.p, 3)); bg.computeVertexNormals(); const q = tpl(bg); g.add(q, _m.identity(), C(0xffffff), 0.12); for (let i = 0; i < g.n.length; i += 3) { const m = smooth(0.45, 0.85, g.n[i + 1]) * 0.75, b = [0.42, 0.42, 0.39], mo = [0.23, 0.31, 0.13]; for (let e = 0; e < 3; e++) g.c[i + e] *= lerp(b[e], mo[e], m); } return g.build(); };
  out.rock = [rock(3, 2), rock(3, 1)]; out.pebble = [rock(8, 0)];
  // бревно вдоль X длиной 1, радиус .5
  { const g = new GB(); g.add(tpl(new THREE.CylinderGeometry(0.44, 0.5, 1, 9, 1, true)), g.mat(0, 0, 0, 1, 1, 1, 0, 0, Math.PI / 2), C(0xa08a70), 0, RG.bark); const cap = tpl(new THREE.CircleGeometry(0.47, 9)), p = [0.86, 0.8, 0.862, 0.802]; for (const s of [-1, 1]) g.add(cap, g.mat(s * 0.5, 0, 0, 1, 1, 1, s * Math.PI / 2), C(0xd0a870).clone().multiplyScalar(1.3), 0, p); for (let i = 0; i < g.p.length; i += 3) if (g.n[i + 1] > 0.5) { g.c[i] *= 0.6; g.c[i + 2] *= 0.45; } g.f.fill(0); out.log = g.build(true); }
  // цветы и грибы
  { const g = new GB(), r = mulberry(5); for (let i = 0; i < 5; i++) { const a = r() * 6.283, q = 0.08 + r() * 0.22, x = Math.cos(a) * q, z = Math.sin(a) * q, h = 0.28 + r() * 0.22; g.beam(x, 0, z, x * 1.2, h, z * 1.2, 0.012, 0x4c7030); g.add(T.ico, g.mat(x * 1.2, h, z * 1.2, 0.11, 0.05, 0.11, a, 0.4), 0xffffff, 0); g.add(T.ico, g.mat(x * 1.2, h + 0.022, z * 1.2, 0.045, 0.035, 0.045), 0xe8b820, 0); } out.flower = [g.build()]; }
  { const g = new GB(); for (const [x, z, s] of [[0, 0, 1], [0.13, 0.06, 0.65], [-0.07, 0.12, 0.5]]) { g.cyl(x, 0.07 * s, z, 0.022 * s, 0.15 * s, 0xe8e0cc, 0, 0, 0, T.c6); g.add(T.cone, g.mat(x, 0.165 * s, z, 0.17 * s, 0.075 * s, 0.17 * s), 0xffffff, 0.2); } out.shroom = [g.build()]; }
  return out;
}
const treesList = [];
function buildVegetation(atlas) {
  const geo = treeGeos(), r = mulberry(777), treeMat = foliageMaterial(atlas, 'tree'), bushMat = foliageMaterial(atlas, 'bush'), rockMat = propMat;
  barkCol = { barkS: C(0x8a7258), birchS: C(0xe8e6de) };
  const kinds = [...geo.pine.map(g => ['pine', g]), ...geo.broad.map(g => ['broad', g]), ...geo.birch.map(g => ['birch', g])];
  const sets = kinds.map(([k, g], i) => ({ k, g, set: new InstSet('tree_' + k + i, g.geos, treeMat, G.isMobile ? 32 : 58, VIEW, 1400) }));
  const clear = (x, z, pad) => { for (const s of SITES) if (Math.hypot(x - s.x, z - s.z) < s.r + pad) return false; return true; };
  const occ = new Map(), okey = (x, z) => ((x + 400) / 3 | 0) * 1000 + ((z + 400) / 3 | 0);
  const free = (x, z, d) => { const cx = (x + 400) / 3 | 0, cz = (z + 400) / 3 | 0, n = Math.ceil(d / 3); for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const a = occ.get((cx + i) * 1000 + cz + j); if (a) for (const p of a) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < d * d) return false; } return true; };
  const mark = (x, z) => { const k = okey(x, z); if (!occ.has(k)) occ.set(k, []); occ.get(k).push([x, z]); };
  const col = new THREE.Color(), TARGET = 3600;
  for (let tries = 0, n = 0; n < TARGET && tries < 90000; tries++) {
    const z = (r() * 2 - 1) * 312, x = r() < 0.8 ? creekX(z) + (r() + r() - 1) * 150 : (r() * 2 - 1) * 312; if (Math.abs(x) > 312) continue;
    const d = creekD(x, z), h = getH(x, z); if (h < 1 || d < 7) continue; if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 5) continue;
    const dens = fbm(x / 28, z / 28, 55, 2); if (r() > smooth(0.28, 0.6, dens) + 0.12) continue; if (sampleGrid(pathM, x, z) > 0.12 || !clear(x, z, 2.5) || !free(x, z, 2.3)) continue;
    if (Math.hypot(x - FALL.x, z - FALL.z) < 7) continue; if (BRIDGES.some(b => Math.abs(z - b.z) < 4 && Math.abs(x - b.x) < b.half + 5)) continue;
    const m = vnoise(x / 45, z / 45, 66), q = r(); let k; if (d < 26) k = q < 0.36 ? 4 : q < 0.72 ? 2 + (r() * 2 | 0) : (r() * 2 | 0); else k = q < 0.16 ? 4 : q < 0.16 + 0.84 * smooth(0.35, 0.65, m) ? (r() * 2 | 0) : 2 + (r() * 2 | 0);
    const S = sets[k], sp = S.k, H1 = sp === 'pine' ? 10 + r() * 7 : sp === 'broad' ? 8.5 + r() * 5 : 7 + r() * 4, rad = sp === 'birch' ? 0.09 + (H1 - 7) / 4 * 0.05 + r() * 0.018 : H1 * (0.023 + r() * 0.011), sr = rad / S.g.r0 * (sp === 'birch' ? 1 : 0.55) + (sp === 'birch' ? 0 : H1 / 10 * 0.45), rr = sp === 'birch' ? rad : S.g.r0 * sr, sh = H1 / 10;
    const v = 0.82 + r() * 0.36, wa = (r() - 0.5) * 0.16; col.setRGB(v * (1 + wa), v, v * (1 - wa)); const y = h - 0.12;
    _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set((r() - 0.5) * 0.05, r() * 6.283, (r() - 0.5) * 0.05)), _s.set(sr, sh, sr));
    const i = S.set.push(_m, col, x, y + H1 * 0.5, z, H1 * 0.56 + 2.5); if (i < 0) continue;
    const t = gridAdd({ s: 0, type: 'tree', kind: 'tree', sp, x, y, z, r: rr, y0: y - 1, y1: y + S.g.fol * sh, h: H1, bole: S.g.fol * sh, mat: 'bark', thin: sp === 'birch', hp: 110, chops: 0, need: clamp(Math.round(5 + (rr - 0.15) / 0.3 * 5), 5, 10), set: S.set, i });
    treesList.push(t); mark(x, z); n++;
    const ci = Math.round((x + HALF) / STEP), cj = Math.round((z + HALF) / STEP); for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const p = (cj + b) * NV + ci + a; if (p >= 0 && p < shadeM.length) shadeM[p] = Math.min(1, shadeM[p] + (a || b ? 0.16 : 0.34)); }
  }
  // пни
  stumpSet = new InstSet('stump', [geo.stump], treeMat, 0, 110, 500);
  const scatter = (n, f) => { for (let k = 0, i = 0; i < n && k < n * 40; k++) { const z = (r() * 2 - 1) * 308, x = creekX(z) + (r() + r() - 1) * 130; if (Math.abs(x) < 308 && f(x, z, getH(x, z), creekD(x, z), Math.hypot(x - LAKE.x, z - LAKE.z))) i++; } };
  scatter(46, (x, z, h, d) => { if (h < 1 || sampleGrid(pathM, x, z) > 0.2 || !clear(x, z, 1) || !free(x, z, 1.6)) return false; addStump(x, h, z, 0.2 + r() * 0.16, false); mark(x, z); return true; });
  // валуны
  const rocks = new InstSet('rock', geo.rock, rockMat, 45, 185, 420);
  const putRock = (x, z, R, ry, sink = 0.35, grey = 1) => { const y = getH(x, z) + ry * (1 - sink) * 0.5 - ry * 0.1, k = 0.84 + r() * 0.3; _m.compose(_v.set(x, y, z), _q.setFromAxisAngle(UP, r() * 6.283), _s.set(R * 1.04, ry * 1.04, R * 1.04)); rocks.push(_m, col.setRGB(k * grey, k * grey, k * grey * 0.98), x, y, z, R + 1.5); gridAdd({ s: 1, type: 'rock', kind: 'rock', x, y, z, r: R, ry, y0: y - ry, y1: y + ry, mat: 'stone', thin: false, stand: true }); };
  scatter(190, (x, z, h, d, dl) => { if (h < -0.3 || (d < 6 && r() < 0.6) || dl < 30 || sampleGrid(pathM, x, z) > 0.1 || !clear(x, z, 1.5) || !free(x, z, 2)) return false; const R = 0.5 + Math.pow(r(), 2) * 1.5; putRock(x, z, R, R * (0.6 + r() * 0.35)); mark(x, z); if (r() < 0.5) { const a = r() * 6.3, q = R * 0.5; putRock(x + Math.cos(a) * (R + q * 0.6), z + Math.sin(a) * (R + q * 0.6), q, q * 0.75); } return true; });
  // камни водопада
  { const x = FALL.x, z = FALL.z; for (const [a, b, R, ry] of [[-1.2, -2.6, 1.7, 2.3], [-1.2, 2.6, 1.8, 2.2], [-2.6, -4.6, 1.5, 1.6], [-2.4, 4.7, 1.4, 1.7], [0.6, -3.4, 0.9, 0.8], [0.7, 3.3, 1.0, 0.8], [1.5, -1.6, 0.6, 0.45], [1.7, 1.5, 0.55, 0.4], [-3.6, -1.6, 1.0, 0.9], [-3.5, 1.7, 1.1, 0.9]]) putRock(x + a, z + b, R, ry, 0.1, 0.9); for (const b of [-1.1, 0, 1.1]) putRock(x - 1.6, z + b, 1.15, 2.5, 0.75, 0.75); }
  // брёвна (по осям, чтобы совпадали с боксами)
  const logs = new InstSet('log', [geo.log], treeMat, 0, 140, 90);
  scatter(62, (x, z, h, d, dl) => {
    const ax = r() < 0.5, L = 3 + r() * 3.5, R = 0.24 + r() * 0.14, a = ax ? [L / 2, 0] : [0, L / 2], h0 = getH(x - a[0], z - a[1]), h1 = getH(x + a[0], z + a[1]); if (h < 0.3 || Math.abs(h0 - h1) > 0.7 || sampleGrid(pathM, x, z) > 0.1 || !clear(x, z, 3) || !free(x, z, L * 0.6)) return false;
    const y = Math.max((h0 + h1) / 2, h) + R * 0.75, tl = Math.atan2(h1 - h0, L); _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(0, ax ? 0 : -Math.PI / 2, tl)), _s.set(L, R * 2, R * 2)); logs.push(_m, col.setRGB(0.95, 0.95, 0.95), x, y, z, L * 0.6 + 1);
    gridAdd({ s: 2, type: 'box', kind: 'log', x0: x - (ax ? L / 2 : R), x1: x + (ax ? L / 2 : R), z0: z - (ax ? R : L / 2), z1: z + (ax ? R : L / 2), y0: Math.min(h0, h1) - 0.2, y1: y + R, mat: 'bark', thin: false, stand: true }); for (let k = -1; k <= 1; k++) mark(x + a[0] * k, z + a[1] * k); return true;
  });
  // кусты
  const bushes = new InstSet('bush', geo.bush, bushMat, 40, 130, 620), tint = (a, b) => { const v = a + r() * b; return col.setRGB(v * (0.9 + r() * 0.25), v, v * (0.8 + r() * 0.3)); };
  const place = (set, x, z, y, s, sy, c, rad = 1.5) => set.push(_m.compose(_v.set(x, y, z), _q.setFromAxisAngle(UP, r() * 6.283), _s.set(s, sy, s)), c, x, y + rad * 0.3, z, rad + 0.6);
  scatter(560, (x, z, h, d, dl) => { if (h < 0.7 || dl < 38 || sampleGrid(pathM, x, z) > 0.25 || !clear(x, z, -1.5) || !free(x, z, 0.9)) return false; if (r() > 0.25 + vnoise(x / 14, z / 14, 88)) return false; const s = 0.9 + r() * 0.95; place(bushes, x, z, h - 0.12, s, s * (0.8 + r() * 0.4), tint(0.8, 0.4), 1.8); return true; });
  const ferns = new InstSet('fern', [geo.fern], bushMat, 0, G.isMobile ? 38 : 60, 1500); scatter(1300, (x, z, h, d) => { if (h < 0.9 || sampleGrid(pathM, x, z) > 0.3 || !clear(x, z, 0) || vnoise(x / 17, z / 17, 99) < 0.42) return false; const s = 0.8 + r() * 0.9; place(ferns, x, z, h - 0.05, s, s, tint(0.75, 0.45), 1); return true; });
  const reeds = new InstSet('reed', [geo.reed], bushMat, 0, G.isMobile ? 55 : 85, 1000);
  for (let k = 0, n = 0; n < 850 && k < 30000; k++) { const z = (r() * 2 - 1) * 312, lk = z < -225 && z > -315 && r() < 0.8, a = r() * 6.283, x = lk ? LAKE.x + Math.cos(a) * (33 + r() * 5) : creekX(z) + (r() < 0.5 ? -1 : 1) * (3.6 + r() * 1.7) * Math.sqrt(1 + creekS(z) ** 2), zz = lk ? LAKE.z + Math.sin(a) * (33 + r() * 5) : z; const h = getH(x, zz); if (h < -0.45 || h > 0.35 || vnoise(x / 9, zz / 9, 123) < 0.5 || FORDS.some(f => Math.abs(zz - f) < 6) || Math.hypot(x - FALL.x, zz - FALL.z) < 5 || platforms.some(p => x > p.x0 - 1 && x < p.x1 + 1 && zz > p.z0 - 1 && zz < p.z1 + 1)) continue; const s = 0.8 + r() * 0.6; place(reeds, x, zz, h - 0.05, s, s, tint(0.85, 0.35), 1.6); n++; }
  const peb = new InstSet('pebble', geo.pebble, rockMat, 0, 50, 1100); scatter(1000, (x, z, h, d) => { const wet = d < 7; if (!wet && r() < 0.5) return false; const s = 0.07 + Math.pow(r(), 2) * 0.24; const k = 0.85 + r() * 0.5; place(peb, x, z, h + s * 0.2, s, s * 0.65, col.setRGB(k, k, k * 0.96), 0.6); return true; });
  const flo = new InstSet('flower', geo.flower, new THREE.MeshLambertMaterial({ vertexColors: true }), 0, 48, 520), FC = [0xffffff, 0xd8a0ff, 0xffe060, 0x90b0ff, 0xff9ab0].map(C); scatter(480, (x, z, h, d) => { if (h < 0.8 || sampleGrid(shadeM, x, z) > 0.4 || sampleGrid(pathM, x, z) > 0.3) return false; const v = vnoise(x / 12, z / 12, 140); if (v < 0.52) return false; place(flo, x, z, h, 0.65 + r() * 0.4, 0.7 + r() * 0.4, FC[(vnoise(x / 20, z / 20, 141) * 9.9 | 0) % 5], 0.7); return true; });
  const shr = new InstSet('shroom', geo.shroom, flo.meshes[0].material, 0, 30, 220), MC = [0xb0302a, 0x9a6a3c, 0xd8b070].map(C); for (let i = 0; i < 190; i++) { const t = treesList[r() * treesList.length | 0], a = r() * 6.283, q = t.r + 0.25 + r() * 0.5, x = t.x + Math.cos(a) * q, z = t.z + Math.sin(a) * q; place(shr, x, z, getH(x, z), 0.9 + r() * 0.8, 0.9 + r() * 0.8, MC[r() * 3 | 0], 0.5); }
}

/* ───────────────────────── меши земли, воды, травы, неба ───────────────────────── */
let colF = null;
function buildTerrain() {
  const nor = new Float32Array(NV * NV * 3), col = colF = new Float32Array(NV * NV * 3), mask = new Float32Array(NV * NV);
  const g1 = C(0x527a2e), g2 = C(0x6c8c36), g3 = C(0x3b6027), litter = C(0x6a5e34), dirt = C(0x7d6848), mud = C(0x584a34), sand = C(0x9a8a62), bed = C(0x4e5540), c = new THREE.Color();
  for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) {
    const k = j * NV + i, x = i * STEP - HALF, z = j * STEP - HALF, h = H[k];
    const l = H[j * NV + Math.max(0, i - 1)], rr = H[j * NV + Math.min(N, i + 1)], u = H[Math.max(0, j - 1) * NV + i], d = H[Math.min(N, j + 1) * NV + i];
    _v.set(l - rr, 2 * STEP, u - d).normalize(); nor.set([_v.x, _v.y, _v.z], k * 3);
    c.copy(g1).lerp(g2, smooth(0.35, 0.7, fbm(x / 22, z / 22, 201, 3))).lerp(g3, smooth(0.45, 0.75, fbm(x / 13, z / 13, 211, 2)) * 0.8);
    const lit = smooth(0.42, 0.68, fbm(x / 17, z / 17, 221, 3)) * 0.5; c.lerp(litter, lit); let gm = 1 - lit * 0.5;
    c.lerp(litter, smooth(0.16, 0.4, 1 - _v.y) * 0.7);
    let tr = pathM[k] * 0.9; for (const s of SITES) { const ds = Math.hypot(x - s.x, z - s.z); if (ds < s.r + 3) tr = Math.max(tr, (1 - smooth(s.r * 0.45, s.r + 2, ds + (vnoise(x / 4, z / 4, 231) - 0.5) * 7)) * 0.92); }
    c.lerp(dirt, tr); gm *= 1 - tr * 0.93;
    const w = 1 - smooth(0.25, 1.0, h); c.lerp(vnoise(x / 16, z / 16, 241) > 0.55 ? sand : mud, w * 0.85); if (h < 0) c.lerp(bed, smooth(0, -0.8, h)); gm *= smooth(0.12, 0.7, h);
    c.multiplyScalar(1 - 0.34 * shadeM[k]); c.toArray(col, k * 3); mask[k] = clamp(gm, 0, 1);
  }
  // чанки 8×8
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = s => {
    s.uniforms.uNoise = U.uNoise;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <project_vertex>', '#include <project_vertex>\nvWp = transformed;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; uniform sampler2D uNoise;').replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
      vec4 na = texture2D(uNoise, vWp.xz*0.037), nb = texture2D(uNoise, vWp.zx*0.23), nc = texture2D(uNoise, vWp.xz*0.71);
      float gn = nb.g*0.55 + nc.g*0.45;
      diffuseColor.rgb *= (0.55 + 0.9*gn) * (0.78 + 0.44*na.r);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(1.35,1.08,0.7), smoothstep(0.52,0.66,nb.r)*0.45);
      float wet = 1.0 - smoothstep(0.10, 0.55, vWp.y + (nb.r-0.5)*0.55);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085,0.066,0.043)*(0.6+0.8*gn), wet*0.62);
      float cau = pow(1.0-abs(nb.r*2.0-1.0), 6.0) * smoothstep(0.0,-0.25,vWp.y); diffuseColor.rgb *= 1.0 + cau*0.5;`);
  };
  mat.customProgramCacheKey = () => 'terrain';
  const Q = 32, idx = []; for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const a = j * (Q + 1) + i, b = a + 1, d = a + Q + 1, e = d + 1; if ((i + j) % 2) idx.push(a, d, b, b, d, e); else idx.push(a, d, e, a, e, b); }
  const ib = new THREE.BufferAttribute(new Uint16Array(idx), 1);
  for (let cj = 0; cj < N / Q; cj++) for (let ci = 0; ci < N / Q; ci++) {
    const p = new Float32Array((Q + 1) ** 2 * 3), n = new Float32Array(p.length), cc = new Float32Array(p.length); let o = 0;
    for (let j = 0; j <= Q; j++) for (let i = 0; i <= Q; i++, o += 3) { const I = ci * Q + i, J = cj * Q + j, k = J * NV + I; p[o] = I * STEP - HALF; p[o + 1] = H[k]; p[o + 2] = J * STEP - HALF; for (let e = 0; e < 3; e++) { n[o + e] = nor[k * 3 + e]; cc[o + e] = col[k * 3 + e]; } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('color', new THREE.BufferAttribute(cc, 3)); g.setIndex(ib); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.matrixAutoUpdate = false; m.name = 'terrain'; G.scene.add(m); chunks.push({ m, x: g.boundingSphere.center.x, z: g.boundingSphere.center.z });
  }
  // текстуры высоты и цвета для травы и воды
  const hd = new Uint16Array(NV * NV), cd = new Uint8Array(NV * NV * 4);
  for (let k = 0; k < NV * NV; k++) { hd[k] = THREE.DataUtils.toHalfFloat(H[k]); for (let e = 0; e < 3; e++) cd[k * 4 + e] = Math.sqrt(clamp(col[k * 3 + e], 0, 1)) * 255; cd[k * 4 + 3] = mask[k] * 255; }
  const ht = new THREE.DataTexture(hd, NV, NV, THREE.RedFormat, THREE.HalfFloatType), ct = new THREE.DataTexture(cd, NV, NV, THREE.RGBAFormat);
  for (const t of [ht, ct]) { t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true; } ht.unpackAlignment = 2; U.uHMap.value = ht; U.uCMap.value = ct;
}
const chunks = [];
const HUV = `vec2 huv(vec2 p){ return ((p + ${HALF.toFixed(1)}) / ${STEP.toFixed(3)} + 0.5) / ${NV.toFixed(1)}; }`;
const fogU = () => THREE.UniformsUtils.clone(THREE.UniformsLib.fog);
const SUN = new THREE.Vector3(0.45, 0.72, 0.35).normalize();

function buildWater() {
  const m = new THREE.ShaderMaterial({
    fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { ...fogU(), uTime: U.uTime, uNoise: U.uNoise, uHMap: U.uHMap, uSun: { value: SUN }, uSky: { value: C(0x9fc0d4) }, uFall: { value: new THREE.Vector2(FALL.x + 1.2, FALL.z) } },
    vertexShader: `#include <common>\n#include <fog_pars_vertex>\nvarying vec3 vWp; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vWp = w.xyz; vec4 mvPosition = viewMatrix*w; gl_Position = projectionMatrix*mvPosition;\n#include <fog_vertex>\n}`,
    fragmentShader: /* glsl */`#include <common>
      #include <fog_pars_fragment>
      varying vec3 vWp; uniform float uTime; uniform sampler2D uNoise, uHMap; uniform vec3 uSun, uSky; uniform vec2 uFall; ${HUV}
      void main(){
        vec2 p = vWp.xz; float dep = -texture2D(uHMap, huv(p)).r; if(dep < -0.25) discard;
        float lake = smoothstep(-228.0, -245.0, p.y), sp = mix(0.55, 0.10, lake);
        vec2 q1 = p*0.085 + vec2(0.02*uTime, uTime*sp*0.085), q2 = p*vec2(0.21,0.17) + vec2(-0.03*uTime, uTime*sp*0.26), q3 = p*0.55 + vec2(0.05*uTime, uTime*sp*0.7);
        vec4 a = texture2D(uNoise,q1), b = texture2D(uNoise,q2), c = texture2D(uNoise,q3);
        vec2 nn = (a.ba-0.5)*0.7 + (b.ba-0.5)*0.8 + (c.ba-0.5)*0.55;
        vec3 V = cameraPosition - vWp; float dist = length(V); V /= dist;
        nn *= mix(1.0, 0.35, smoothstep(15.0, 90.0, dist));
        vec3 N = normalize(vec3(-nn.x*0.75, 1.0, -nn.y*0.75)); if(V.y < 0.0) N = -N;
        float nv = max(dot(N,V), 0.0), fr = 0.03 + 0.97*pow(1.0-nv, 5.0);
        vec3 Rf = reflect(-V,N); vec3 sky = mix(vec3(0.20,0.27,0.19), uSky, smoothstep(0.05,0.5,abs(Rf.y)+(b.r-0.5)*0.35));
        float dd = max(dep,0.0);
        vec3 body = mix(vec3(0.12,0.135,0.075), vec3(0.018,0.060,0.052), smoothstep(0.0,1.7,dd));
        vec3 col = mix(body, sky, clamp(fr,0.0,0.85));
        col += vec3(1.0,0.93,0.75) * pow(max(dot(Rf,uSun),0.0), 260.0) * 2.2;
        float fo = (1.0 - smoothstep(0.0, 0.16, dep + (c.r-0.5)*0.22)) * smoothstep(0.42,0.62,b.r);
        float fd = length(p-uFall); fo = max(fo, (1.0-smoothstep(0.4,3.6,fd)) * smoothstep(0.30,0.62,c.r+0.25*sin(fd*5.0-uTime*6.0)));
        fo = max(fo, smoothstep(0.60,0.74,a.r*0.45+c.g*0.55)*(1.0-lake)*0.35*(1.0-smoothstep(0.2,0.9,dep)));
        col = mix(col, vec3(0.72,0.77,0.74), fo*0.75);
        float al = mix(0.30, 0.94, smoothstep(0.0,1.25,dd)); al = max(max(al, fr), fo*0.8) * smoothstep(-0.12,0.05,dep);
        gl_FragColor = vec4(col, al);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const w = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2), m); w.matrixAutoUpdate = false; w.name = 'water'; w.renderOrder = 2; w.frustumCulled = false; G.scene.add(w);
  // водопад
  const fm = new THREE.ShaderMaterial({
    fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { ...fogU(), uTime: U.uTime, uNoise: U.uNoise },
    vertexShader: `#include <common>\n#include <fog_pars_vertex>\nvarying vec2 vU; void main(){ vU = uv; vec3 q = position; vec4 mvPosition = modelViewMatrix*vec4(q,1.0); gl_Position = projectionMatrix*mvPosition;\n#include <fog_vertex>\n}`,
    fragmentShader: /* glsl */`#include <common>
      #include <fog_pars_fragment>
      varying vec2 vU; uniform float uTime; uniform sampler2D uNoise;
      void main(){ float v = sqrt(1.0-vU.y+0.02); float a = texture2D(uNoise, vec2(vU.x*0.55, v*0.35 - uTime*0.42)).r, b = texture2D(uNoise, vec2(vU.x*1.3+0.3, v*0.25 - uTime*0.6)).g;
        float s = smoothstep(0.32,0.72,a*0.6+b*0.5); float e = smoothstep(0.0,0.18,vU.x+(a-0.5)*0.22)*smoothstep(1.0,0.82,vU.x+(b-0.5)*0.22);
        gl_FragColor = vec4(mix(vec3(0.25,0.34,0.33), vec3(0.80,0.86,0.86), s), e*(0.55+0.45*s));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const pg = new THREE.PlaneGeometry(2.6, 1, 1, 14), pp = pg.attributes.position, topY = 3.9;
  for (let i = 0; i < pp.count; i++) { const v = 0.5 - pp.getY(i), wz = -pp.getX(i) * (0.85 + v * 0.35); if (v < 0.3) { const t = v / 0.3; pp.setXYZ(i, FALL.x - 3.6 + t * 3.75, topY + 0.18 - t * t * 0.3, FALL.z + wz); } else { const t = (v - 0.3) / 0.7; pp.setXYZ(i, FALL.x + 0.15 + t * 1.05, (topY - 0.12) * (1 - t * t) - 0.05, FALL.z + wz); } }
  const fl = new THREE.Mesh(pg, fm); fl.matrixAutoUpdate = false; fl.name = 'waterfall'; fl.renderOrder = 3; pg.computeBoundingSphere(); G.scene.add(fl);
}

let grassU = null;
function buildGrass() {
  const COUNT = G.isMobile ? 20000 : 60000, TILE = G.isMobile ? 40 : 62, r = mulberry(31337);
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -0.72, 0.5, 0, 0.72, 0.5, 0, 0, 1, 0], 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3)); g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const o = new Float32Array(COUNT * 4); for (let i = 0; i < COUNT; i++) { // пучками
    if (i % 5 === 0 || i === 0) { o[i * 4] = r() * TILE; o[i * 4 + 1] = r() * TILE; } else { const b = i - i % 5; o[i * 4] = (o[b * 4] + (r() - 0.5) * 0.55 + TILE) % TILE; o[i * 4 + 1] = (o[b * 4 + 1] + (r() - 0.5) * 0.55 + TILE) % TILE; } o[i * 4 + 2] = r(); o[i * 4 + 3] = r();
  }
  g.setAttribute('aOff', new THREE.InstancedBufferAttribute(o, 4)); g.instanceCount = COUNT;
  grassU = { uCen: { value: new THREE.Vector2(W.playerSpawn.x, W.playerSpawn.z) }, uTile: { value: TILE } };
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uTime: U.uTime, uWind: U.uWind, uPush: U.uPush, uBlast: U.uBlast, uHMap: U.uHMap, uCMap: U.uCMap, ...grassU });
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 aOff; uniform vec2 uCen; uniform float uTile; uniform sampler2D uHMap, uCMap; varying vec3 vGC;\n${HUV}\n${WIND_GLSL}`)
      .replace('#include <begin_vertex>', /* glsl */`
      vec2 w = mod(aOff.xy - uCen, uTile) - uTile*0.5 + uCen;
      vec2 uvh = huv(w); float hg = texture2D(uHMap, uvh).r; vec4 gc = texture2D(uCMap, uvh);
      vec2 ed = abs(w - uCen) / uTile; float fade = 1.0 - smoothstep(0.38, 0.495, max(ed.x, ed.y));
      float patchy = 0.55 + 0.45*sin(w.x*0.21+sin(w.y*0.17)*2.0)*sin(w.y*0.19+1.7);
      float sc = step(aOff.z*0.92, gc.a) * fade * step(0.10, hg);
      float ht = (0.24 + 0.36*aOff.w + 0.30*patchy*patchy) * (0.45+0.55*gc.a) * sc;
      float k = position.y, an = aOff.z*43.0 + aOff.w*17.0; vec2 dir = vec2(cos(an), sin(an));
      float wd = (0.020 + 0.016*aOff.w) * (1.0 + smoothstep(8.0, 34.0, distance(w, cameraPosition.xz))*1.3);
      vec2 bend = windAt(w)*0.42 + vec2(dir.y,-dir.x)*(0.18+0.35*fract(aOff.z*9.7)) + blastAt(w)*1.5;
      vec3 pu = pushAt(vec3(w.x,hg,w.y), 0.35); bend += pu.xy*1.25; float fl = clamp(pu.z*0.72 + min(length(blastAt(w)),1.0)*0.4, 0.0, 0.85);
      float bl = length(bend); bend *= min(1.0, 1.15/max(bl,0.001)); bl = min(bl,1.15);
      vec3 transformed = vec3(w.x, hg - 0.03, w.y);
      transformed.xz += dir*position.x*wd*step(0.001,sc) + bend*k*k*ht;
      transformed.y += ht*k*(1.0-0.36*bl*k)*(1.0-fl);
      vec3 gcol = gc.rgb*gc.rgb; vec3 tip = gcol*vec3(1.55,1.62,1.05) + vec3(0.020,0.030,0.004);
      vGC = mix(gcol*0.62, tip, k*k*0.6+k*0.4) * (0.78+0.44*aOff.w); vGC = mix(vGC, vGC*vec3(1.55,1.2,0.62), step(0.86, fract(aOff.z*31.7)));`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGC;').replace('#include <color_fragment>', 'diffuseColor.rgb = vGC;').replace('#include <normal_fragment_begin>', FLAT_NORMAL);
  };
  m.customProgramCacheKey = () => 'grass';
  const me = new THREE.Mesh(g, m); me.frustumCulled = false; me.matrixAutoUpdate = false; me.name = 'grass'; G.scene.add(me); grassU.tile = TILE;
}
function buildSky() {
  const m = new THREE.ShaderMaterial({
    depthWrite: false, depthTest: true, side: THREE.BackSide, uniforms: { uFog: { value: C(0x9db8a8).clone() }, uTime: U.uTime, uNoise: U.uNoise, uSun: { value: SUN } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix*vec4(mat3(viewMatrix)*position,1.0); gl_Position = p.xyww; }',
    fragmentShader: /* glsl */`varying vec3 vD; uniform vec3 uFog, uSun; uniform sampler2D uNoise; uniform float uTime;
      void main(){ vec3 d = normalize(vD); float h = max(d.y,0.0); vec3 c = mix(uFog, vec3(0.20,0.40,0.62), smoothstep(0.06,0.65,h));
        vec2 q = d.xz/(d.y+0.22)*0.11 + uTime*0.0012; float n = texture2D(uNoise,q).r*0.65 + texture2D(uNoise,q*2.7).r*0.35; c = mix(c, vec3(0.86,0.89,0.88), smoothstep(0.50,0.74,n)*smoothstep(0.08,0.32,h)*0.75);
        float s = max(dot(d,uSun),0.0); c += vec3(1.0,0.86,0.6)*(pow(s,350.0)*1.2 + pow(s,9.0)*0.16); gl_FragColor = vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const s = new THREE.Mesh(new THREE.SphereGeometry(10, 20, 12), m); s.frustumCulled = false; s.matrixAutoUpdate = false; s.name = 'sky'; s.renderOrder = 1; G.scene.add(s); W.sky = s;
}

/* ───────────────────────── миникарта ───────────────────────── */
function buildMinimap() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256; const c = cv.getContext('2d'), im = c.createImageData(256, 256), d = im.data;
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
    const k = j * NV + i, h = H[k], sh = clamp(1 + (H[k] - H[k + NV + 1]) * 0.35, 0.65, 1.4) * (0.82 + clamp(h, 0, 14) * 0.022), o = (j * 256 + i) * 4; let q;
    if (h < 0) { const t = clamp(-h / 2.5, 0, 1); q = [lerp(96, 38, t), lerp(158, 96, t), lerp(178, 140, t)]; } else { const p = pathM[k], tr = shadeM[k]; q = [lerp(lerp(98, 52, tr), 176, p), lerp(lerp(122, 86, tr), 152, p), lerp(lerp(70, 46, tr), 108, p)].map(v => v * sh); }
    d[o] = q[0]; d[o + 1] = q[1]; d[o + 2] = q[2]; d[o + 3] = 255;
  }
  c.putImageData(im, 0, 0); const P = v => (v + HALF) / STEP;
  c.strokeStyle = '#c9a56a'; c.lineWidth = 2; for (const b of BRIDGES) { c.beginPath(); c.moveTo(P(b.x - b.half), P(b.z)); c.lineTo(P(b.x + b.half), P(b.z)); c.stroke(); }
  const SC = { start: '#ffffff', aband: '#7fe08a', tower: '#ffb84a', enemy: '#ff5a48', final: '#ff3b6b' };
  for (const s of SITES) { const x = P(s.x), z = P(s.z), r = Math.max(3, s.r / STEP); c.globalAlpha = 0.28; c.fillStyle = SC[s.type]; c.beginPath(); c.arc(x, z, r, 0, 7); c.fill(); c.globalAlpha = 1; c.strokeStyle = SC[s.type]; c.lineWidth = 1.4; c.stroke(); if (s.type === 'tower') { c.beginPath(); c.moveTo(x, z - 2.5); c.lineTo(x + 2.2, z + 2); c.lineTo(x - 2.2, z + 2); c.closePath(); c.fill(); } }
  return cv;
}

/* ───────────────────────── обновление ───────────────────────── */
const _f = new THREE.Vector3(); let slow = 0, tAcc = 0;
function update(dt) {
  tAcc += dt; U.uTime.value = tAcc; U.uWind.value = 0.85 + 0.4 * Math.sin(tAcc * 0.13) + 0.2 * Math.sin(tAcc * 0.41);
  const pl = G.player, cam = G.camera; let px = W.playerSpawn.x, pz = W.playerSpawn.z;
  if (pl && pl.pos) { px = pl.pos.x; pz = pl.pos.z; } else if (cam) { cam.getWorldPosition(_f); px = _f.x; pz = _f.z; }
  // кто приминает траву
  const P = U.uPush.value; let n = 0; if (pl && pl.pos) P[n++].set(pl.pos.x, pl.pos.y, pl.pos.z, pl.crouch ? 0.95 : 0.75);
  const al = G.allies; if (al) for (let i = 0; i < al.length && n < 8; i++) { const a = al[i]; if (a.pos && (a.pos.x - px) ** 2 + (a.pos.z - pz) ** 2 < 1600) P[n++].set(a.pos.x, a.pos.y, a.pos.z, a.alive === false || a.downed ? 1.1 : 0.7); }
  while (n < 8) P[n++].set(0, -999, 0, 1);
  for (let i = 0; i < 3; i++) { const b = blasts[i]; if (!b.a) continue; b.t += dt; const u = U.uBlast.value[i]; if (b.t > 1.15) { b.a = 0; u.z = 0; } else u.z = b.a * Math.pow(1 - b.t / 1.15, 1.4) * (0.75 + 0.25 * Math.cos(b.t * 16)); }
  // трава — впереди камеры
  if (cam) { cam.getWorldPosition(_f); const cx = _f.x, cz = _f.z; cam.getWorldDirection(_f); const k = grassU.tile * 0.30; grassU.uCen.value.set(cx + _f.x * k, cz + _f.z * k); } else grassU.uCen.value.set(px, pz);
  if (falling.length || shaking.length) updateTrees(dt);
  for (let i = boom.length - 1; i >= 0; i--) { const b = boom[i]; b.t -= dt; if (b.t > 0) continue; boom.splice(i, 1); if (G.fx?.explode) G.fx.explode(b.p, b.r, b.d, null, b.owner); else { blast(b.p, 1); breakInRadius(b.p, b.r, b.d, { owner: b.owner }); } }
  if (pl && pl.pos && pl.alive !== false) for (let i = mines.length - 1; i >= 0; i--) { const m = mines[i]; if (m.dead) { mines.splice(i, 1); continue; } if (Math.abs(pl.pos.y - m.y1) < 1.2 && (pl.pos.x - m.x) ** 2 + (pl.pos.z - m.z) ** 2 < 1) damageRef(m, 99, null); }
  slow -= dt; const chk = slow <= 0; if (chk) slow = 0.25; let ex = px, ez = pz; if (cam) { cam.getWorldPosition(_f); ex = _f.x; ez = _f.z; }
  for (let i = items.length - 1; i >= 0; i--) { const it = items[i]; if (it.taken) continue; const m = it.mesh; if (chk) m.visible = (it.pos.x - ex) ** 2 + (it.pos.z - ez) ** 2 < 3600; if (m.visible) { m.rotation.y += dt * 1.1; m.position.y = it.pos.y + 0.22 + Math.sin(tAcc * 2 + it.pos.x) * 0.035; } }
  if (chk) { for (const s of siteGroups) s.group.visible = Math.hypot(s.cx - ex, s.cz - ez) < 190; for (const c of chunks) c.m.visible = Math.hypot(c.x - ex, c.z - ez) < VIEW + 58; }
  cullAll();
}

/* ───────────────────────── сборка ───────────────────────── */
const W = {};
export function initWorld() {
  templates(); buildHeights(); maxH = 0; for (const h of H) if (h > maxH) maxH = h;
  const s0 = SITES[0]; W.playerSpawn = { x: s0.x, z: s0.z + 1, yaw: 0 };
  U.uNoise.value = noiseTexture(); const atlas = atlasTexture(); propMat = propMaterial(1); itemMat = propMaterial(0);
  buildSites(); buildVegetation(atlas); buildTerrain(); buildWater(); buildGrass(); buildSky();
  Object.assign(W, {
    SIZE, getH, ground, waterDepth: (x, z) => Math.max(0, -getH(x, z)), isMud: (x, z) => { const h = getH(x, z); return h > -0.05 && h < 0.42; }, creekX, lake: { ...LAKE }, sites: SITES,
    resolveCircle, segHit, los, damageRef, breakInRadius, blast, items, spawnItem, takeItem, devices, spawns, minimapCanvas: buildMinimap(), update,
    trees: treesList, platforms,
  });
  W.reset = reset; snapshot(); G.world = W; update(0); return W;
}
