// Персонажи, оружие, собака, дрон и руки от первого лица. Чистая библиотека: ничего не знает о G.
//
// Устройство: каждая модель «запекается» из примитивов в ОДНУ геометрию с цветами вершин и жёсткой привязкой
// к костям (SkinnedMesh) — один draw call на персонажа плюс один на оружие. Все модели делят один атлас
// (белый тайл + камуфляжи) и общие материалы. dispose() освобождает только собственную запечённую геометрию.
import { THREE } from './state.js';

const { PI, sin, cos, abs, max, min, sqrt, sign } = Math;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function rng(a) {
  return () => {
    a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ───────────────────────────── данные кастомизации ─────────────────────────────
export const CUSTOM = {
  beard: ['Нет', 'Щетина (1–2 мм)', 'Короткая щетина (3–5 мм)', 'Короткая борода', 'Средняя борода', 'Длинная борода',
    'Борода-эспаньолка', 'Козлиная бородка', 'Бакенбарды', 'Борода с усами', 'Окладистая борода (полная)'],
  hair: ['Лысый', 'Ежик (1–3 мм)', 'Короткие', 'Средние', 'Длинные', 'Собранные в хвост', 'Пучок', 'Косички', 'Дреды',
    'Ирокез', 'Андеркат', 'Кудрявые'],
  hairColor: [
    { name: 'Чёрный', color: '#17141a' }, { name: 'Тёмно-каштановый', color: '#35211a' }, { name: 'Каштановый', color: '#5e3820' },
    { name: 'Русый', color: '#8d6d48' }, { name: 'Светло-русый', color: '#cba566' }, { name: 'Рыжий', color: '#d0641e' },
    { name: 'Тёмно-рыжий', color: '#8a3214' }, { name: 'Седой', color: '#8f9296' }, { name: 'Белый', color: '#eeece4' },
    { name: 'Окрашенный', color: '#c02fd0' }],
  helmet: ['Без шлема', 'Тактический шлем (олива)', 'Тактический шлем (чёрный)', 'Шлем с ПНВ-креплением',
    'Каска с камуфляжем (лес)', 'Каска с камуфляжем (пустыня)', 'Шлем с защитным стеклом', 'Шлем с гарнитурой'],
  uniform: ['Лесной камуфляж', 'Пустынный камуфляж', 'Городской камуфляж', 'Зимний камуфляж', 'Чёрная тактическая',
    'Оливковая', 'Мультикам', 'Гражданская (куртка + джинсы)'],
  skin: [
    { name: 'Светлый', color: '#f3cdb0' }, { name: 'Бежевый', color: '#e0ac82' }, { name: 'Смуглый', color: '#c08552' },
    { name: 'Оливковый', color: '#a58a58' }, { name: 'Тёмный', color: '#7a4a2c' }, { name: 'Очень тёмный', color: '#43271a' }],
  gloves: ['Без перчаток', 'Чёрные', 'Койот', 'Оливковые', 'Беспалые серые'],
  glasses: ['Нет', 'Обычные очки', 'Тактические прозрачные', 'Тактические тёмные', 'Авиаторы', 'Очки-маска'],
  mask: ['Нет', 'Балаклава', 'Полумаска', 'Шемаг', 'Респиратор'],
  backpack: ['Нет', 'Малый', 'Штурмовой', 'Рейдовый (большой)'],
  knee: ['Нет', 'Да'],
  vest: ['Олива', 'Чёрная', 'Койот'],
};

export const DEFAULT_LOOK = {
  beard: 3, hair: 2, hairColor: 2, hairRGB: '#c02fd0', helmet: 0, uniform: 0, skin: 1, gloves: 1, glasses: 0, mask: 0,
  backpack: 2, knee: 1, vest: 0,
};
const L = o => Object.assign({}, DEFAULT_LOOK, o);

export const ALLY_LOOKS = {
  commander: { name: 'Командир', gun: 'rifle', extras: { scar: true, headset: true, radio: true, tablet: true },
    look: L({ beard: 3, hair: 2, hairColor: 7, uniform: 5, skin: 1, gloves: 2, backpack: 0, vest: 2 }) },
  tech: { name: 'Техник', gun: 'smg', extras: { tools: true },
    look: L({ beard: 1, hair: 11, hairColor: 2, uniform: 2, skin: 2, glasses: 1, gloves: 4, backpack: 1, vest: 1, knee: 0 }) },
  assault: { name: 'Штурмовик', gun: 'shotgun', extras: { female: true, shells: true },
    look: L({ beard: 0, hair: 5, hairColor: 5, helmet: 3, uniform: 0, skin: 0, gloves: 1, backpack: 0, vest: 0 }) },
  sniper: { name: 'Снайпер', gun: 'sniper', extras: { net: true },
    look: L({ beard: 6, hair: 6, hairColor: 1, helmet: 4, uniform: 6, skin: 1, gloves: 3, backpack: 0, vest: 2, knee: 0 }) },
  medic: { name: 'Медик', gun: 'pistol', extras: { female: true, armband: true, greyStreak: true, med: true },
    look: L({ beard: 0, hair: 2, hairColor: 0, uniform: 4, skin: 4, gloves: 0, backpack: 2, vest: 1, knee: 0 }) },
};

export const ENEMY_LOOKS = {
  patrol: { name: 'Патрульный', gun: 'smg', extras: { flashlight: true },
    look: L({ beard: 2, hair: 2, hairColor: 1, helmet: 4, uniform: 0, gloves: 0, backpack: 0, vest: 1, knee: 0 }) },
  assault: { name: 'Штурмовик', gun: 'rifle', extras: {},
    look: L({ beard: 0, hair: 1, hairColor: 0, helmet: 2, uniform: 2, mask: 1, gloves: 1, backpack: 0, vest: 1 }) },
  sniper: { name: 'Снайпер', gun: 'sniper', extras: { net: true },
    look: L({ beard: 5, hair: 3, hairColor: 2, helmet: 4, uniform: 6, gloves: 3, backpack: 0, vest: 0, knee: 0 }) },
  heavy: { name: 'Щитовик', gun: 'mg', extras: { scale: 1.14, bulk: true, shield: true },
    look: L({ beard: 0, hair: 0, helmet: 6, uniform: 4, mask: 1, gloves: 1, backpack: 0, vest: 1 }) },
  officer: { name: 'Офицер', gun: 'smg', extras: { officerCap: true, radio: true },
    look: L({ beard: 0, hair: 2, hairColor: 7, uniform: 5, gloves: 1, backpack: 0, vest: 1, knee: 0 }) },
  handler: { name: 'Кинолог', gun: 'pistol', extras: { cap: true },
    look: L({ beard: 2, hair: 2, hairColor: 3, uniform: 7, gloves: 2, backpack: 0, vest: 2, knee: 0 }) },
  dog: { name: 'Овчарка', gun: 'none', extras: {}, look: null },
  grenadier: { name: 'Гранатомётчик', gun: 'rpg', extras: { rockets: true },
    look: L({ beard: 3, hair: 2, hairColor: 0, helmet: 5, uniform: 1, skin: 2, gloves: 2, backpack: 3, vest: 2 }) },
  gunner: { name: 'Пулемётчик', gun: 'mg', extras: { headset: true },
    look: L({ beard: 1, hair: 1, hairColor: 2, helmet: 4, uniform: 0, glasses: 5, gloves: 4, backpack: 0, vest: 0, knee: 0 }) },
  diver: { name: 'Водолаз', gun: 'harpoon', extras: { tank: true },
    look: L({ beard: 0, hair: 0, uniform: 4, gloves: 1, backpack: 0, vest: 1, knee: 0 }) },
  drone: { name: 'Аква-дрон', gun: 'none', extras: {}, look: null },
};

// ───────────────────────────── материалы и атлас ─────────────────────────────
const TILE = 128, ATLAS = 512;   // 4×4 тайла; 0..4 — камуфляж, 15 — белый
let _tex = null, _mSkin = null, _mStatic = null, _mGlass = null;

function atlas() {
  if (_tex) return _tex;
  const cv = document.createElement('canvas'); cv.width = cv.height = ATLAS;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, ATLAS, ATLAS);
  const tile = (i, base, fn, seed) => {
    const x = (i % 4) * TILE, y = (i >> 2) * TILE;
    g.save(); g.beginPath(); g.rect(x, y, TILE, TILE); g.clip(); g.translate(x, y);
    g.fillStyle = base; g.fillRect(0, 0, TILE, TILE); fn(rng(seed)); g.restore();
  };
  const blobs = (r, col, n, s) => {
    g.fillStyle = col;
    for (let i = 0; i < n; i++) {
      let x = r() * TILE, y = r() * TILE; const a = (r() - 0.5) * 1.2;
      for (let k = 0; k < 4; k++) {
        g.beginPath(); g.ellipse(x, y, s * (0.6 + r() * 0.8), s * (0.3 + r() * 0.4), a + r() - 0.5, 0, 7); g.fill();
        x += cos(a) * s * 0.9; y += sin(a) * s * 0.9 + (r() - 0.5) * s;
      }
    }
  };
  const pixels = (r, col, n) => {
    g.fillStyle = col;
    for (let i = 0; i < n; i++) {
      const x = (r() * 32 | 0) * 4, y = (r() * 32 | 0) * 4;
      for (let k = 0; k < 7; k++) g.fillRect(x + (r() * 6 | 0) * 4 - 12, y + (r() * 4 | 0) * 4 - 8, 4 + (r() * 3 | 0) * 4, 4 + (r() * 2 | 0) * 4);
    }
  };
  tile(0, '#4c6a33', r => { blobs(r, '#6b5230', 9, 11); blobs(r, '#25401f', 10, 10); blobs(r, '#14180f', 7, 6); }, 11);
  tile(1, '#cfb27e', r => { blobs(r, '#a87f4c', 9, 12); blobs(r, '#e6d2a4', 7, 9); blobs(r, '#7d5a34', 6, 6); }, 22);
  tile(2, '#8b9097', r => { pixels(r, '#5b6068', 34); pixels(r, '#bfc4c9', 22); pixels(r, '#2b2e34', 16); }, 33);
  tile(3, '#eef1f3', r => { blobs(r, '#c3ccd3', 8, 11); blobs(r, '#8d98a1', 5, 7); pixels(r, '#59636b', 4); }, 44);
  tile(4, '#a8956a', r => { blobs(r, '#7b7f4c', 9, 12); blobs(r, '#5d5233', 6, 8); blobs(r, '#d8c9a0', 6, 6); blobs(r, '#4a5a33', 5, 5); }, 55);
  _tex = new THREE.CanvasTexture(cv);
  _tex.colorSpace = THREE.SRGBColorSpace; _tex.anisotropy = 4;
  return _tex;
}
// Отдельные экземпляры для skinned/static: иначе three переключал бы программу материала каждый кадр.
const matSkin = () => _mSkin || (_mSkin = new THREE.MeshLambertMaterial({ map: atlas(), vertexColors: true }));
const matStatic = () => _mStatic || (_mStatic = new THREE.MeshLambertMaterial({ map: atlas(), vertexColors: true }));
const matGlass = () => _mGlass || (_mGlass = new THREE.MeshPhongMaterial({
  vertexColors: true, transparent: true, opacity: 0.38, shininess: 90, specular: 0x99aabb, side: THREE.DoubleSide, depthWrite: false }));

// «Краска»: линейный цвет + номер тайла
const _paint = new Map();
function P(hex, t = 15) {
  const k = hex + '|' + t; let p = _paint.get(k);
  if (!p) { const c = new THREE.Color(hex); p = { r: c.r, g: c.g, b: c.b, t }; if (_paint.size < 600) _paint.set(k, p); }
  return p;
}
function mix(a, b, t) { return { r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t), b: lerp(a.b, b.b, t), t: 15 }; }
const shade = (p, k) => ({ r: p.r * k, g: p.g * k, b: p.b * k, t: p.t });

const STEEL = '#3a3d42', DARK = '#1d1f22', WOOD = '#7a4a26', BRASS = '#c79a3c';

// ───────────────────────────── построитель геометрии ─────────────────────────────
const se = v => sign(v) * Math.pow(abs(v), 0.78);           // сечение «скруглённый прямоугольник»
const _e = new THREE.Euler(), _m4 = new THREE.Matrix4(), _v = new THREE.Vector3();

class Bld {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.b = []; this.q = []; this.on(0); this.r = rng(7); }
  // Все координаты ниже — относительно (ox,oy,oz), с масштабом s, привязка к кости bone
  on(bone, ox = 0, oy = 0, oz = 0, s = 1) { this.bone = bone; this.ox = ox; this.oy = oy; this.oz = oz; this.s = s; return this; }
  pt(x, y, z) { this.q.push(this.ox + x * this.s, this.oy + y * this.s, this.oz + z * this.s); }
  tri(a, b, c) { this.pt(a[0], a[1], a[2]); this.pt(b[0], b[1], b[2]); this.pt(c[0], c[1], c[2]); }
  flush(m) {
    const q = this.q, N = q.length; let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = 0; i < N; i += 3) {
      x0 = min(x0, q[i]); x1 = max(x1, q[i]); y0 = min(y0, q[i + 1]); y1 = max(y1, q[i + 1]); z0 = min(z0, q[i + 2]); z1 = max(z1, q[i + 2]);
    }
    const S = max(0.7, x1 - x0, y1 - y0, z1 - z0), K = 0.88 / S / 4;
    const tx = (m.t % 4) / 4 + 0.015, ty = 1 - ((m.t >> 2) + 1) / 4 + 0.015;
    const fx = this.r() * (S - (x1 - x0)), fy = this.r() * (S - (y1 - y0)), fz = this.r() * (S - (z1 - z0));
    for (let i = 0; i < N; i += 9) {
      const ax = q[i + 3] - q[i], ay = q[i + 4] - q[i + 1], az = q[i + 5] - q[i + 2];
      const bx = q[i + 6] - q[i], by = q[i + 7] - q[i + 1], bz = q[i + 8] - q[i + 2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = sqrt(nx * nx + ny * ny + nz * nz);
      if (l < 1e-10) continue;
      nx /= l; ny /= l; nz /= l;
      const X = abs(nx), Y = abs(ny), Z = abs(nz);
      for (let k = 0; k < 9; k += 3) {
        const px = q[i + k], py = q[i + k + 1], pz = q[i + k + 2];
        this.p.push(px, py, pz); this.n.push(nx, ny, nz); this.c.push(m.r, m.g, m.b); this.b.push(this.bone);
        if (m.t === 15) this.u.push(0.875, 0.125);
        else {
          const u = X > Y && X > Z ? pz - z0 + fz : px - x0 + fx, v = Y > X && Y > Z ? pz - z0 + fz : py - y0 + fy;
          this.u.push(tx + u * K, ty + v * K);
        }
      }
    }
    q.length = 0; return this;
  }
  // коробка; tp — сужение верха (по X и Z)
  box(m, w, h, d, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, tp = 1) {
    w /= 2; h /= 2; d /= 2;
    const v = [[-w, -h, -d], [w, -h, -d], [w, -h, d], [-w, -h, d], [-w * tp, h, -d * tp], [w * tp, h, -d * tp], [w * tp, h, d * tp], [-w * tp, h, d * tp]];
    this.xf(v, x, y, z, rx, ry, rz);
    for (const [a, b, c, e] of [[3, 2, 6, 7], [1, 0, 4, 5], [2, 1, 5, 6], [0, 3, 7, 4], [7, 6, 5, 4], [0, 1, 2, 3]]) {
      this.tri(v[a], v[b], v[c]); this.tri(v[a], v[c], v[e]);
    }
    return this.flush(m);
  }
  xf(v, x, y, z, rx, ry, rz) {
    _m4.makeRotationFromEuler(_e.set(rx, ry, rz));
    for (const p of v) { _v.set(p[0], p[1], p[2]).applyMatrix4(_m4); p[0] = _v.x + x; p[1] = _v.y + y; p[2] = _v.z + z; }
  }
  // «стопка» сечений [y, полуширина, полуглубина, z?, x?] снизу вверх
  loft(m, rings, seg = 10) {
    const R = rings.map(r => { const a = []; for (let i = 0; i < seg; i++) { const f = (i + 0.5) / seg * PI * 2; a.push([(r[4] || 0) + r[1] * se(sin(f)), r[0], (r[3] || 0) + r[2] * se(cos(f))]); } return a; });
    this.skin(R, seg); return this.flush(m);
  }
  skin(R, seg) {
    for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < seg; i++) {
      const k = (i + 1) % seg; this.tri(R[j][i], R[j][k], R[j + 1][k]); this.tri(R[j][i], R[j + 1][k], R[j + 1][i]);
    }
    const cap = (r, up) => { for (let i = 1; i < seg - 1; i++) up ? this.tri(r[0], r[i], r[i + 1]) : this.tri(r[0], r[i + 1], r[i]); };
    cap(R[0], false); cap(R[R.length - 1], true);
  }
  // конусный цилиндр между двумя точками
  tube(m, ax, ay, az, bx, by, bz, r0, r1 = r0, seg = 6) {
    let dx = bx - ax, dy = by - ay, dz = bz - az; const l = sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= l; dy /= l; dz /= l;
    let ux, uy, uz; if (abs(dy) < 0.9) { ux = dz; uy = 0; uz = -dx; } else { ux = 0; uy = -dz; uz = dy; }
    const ul = sqrt(ux * ux + uy * uy + uz * uz); ux /= ul; uy /= ul; uz /= ul;
    const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    const ring = (x, y, z, r) => { const a = []; for (let i = 0; i < seg; i++) { const f = i / seg * PI * 2, c = cos(f) * r, s = sin(f) * r; a.push([x + ux * c + vx * s, y + uy * c + vy * s, z + uz * c + vz * s]); } return a; };
    this.skin([ring(ax, ay, az, r0), ring(bx, by, bz, r1)], seg); return this.flush(m);
  }
  path(m, pts, r0, r1, seg = 5) {
    const n = pts.length - 1;
    for (let i = 0; i < n; i++) this.tube(m, ...pts[i], ...pts[i + 1], lerp(r0, r1, i / n), lerp(r0, r1, (i + 1) / n), seg);
    return this;
  }
  ball(m, rx, ry, rz, x, y, z, a = 7, b = 5) {
    const R = [];
    for (let j = 0; j <= b; j++) { const t = -PI / 2 + PI * j / b, r = max(cos(t), 1e-3); const q = []; for (let i = 0; i < a; i++) { const f = i / a * PI * 2; q.push([x + rx * r * sin(f), y + ry * sin(t), z + rz * r * cos(f)]); } R.push(q); }
    this.skin(R, a); return this.flush(m);
  }
  // Накладка по поверхности головы: φ=0 — лицо, +φ — левая сторона. yb/yt — функции φ или числа, g — толщина.
  patch(m, f0, f1, yb, yt, g, rows = 5, gf = null) {
    const full = f1 - f0 > 6.2, n = max(2, Math.round((f1 - f0) / (PI / 12)));
    const R = [], fn = (v, f) => typeof v === 'function' ? v(f) : v;
    const crown = fn(yt, 0) >= 0.309, tot = rows + 2;
    const cols = []; for (let i = 0; i <= n; i++) cols.push([lerp(f0, f1, i / n), 1]);
    if (!full) { cols.unshift([f0, 0]); cols.push([f1, 0]); }
    for (let j = 0; j <= tot; j++) {
      const t = clamp((j - 1) / rows, 0, 1), edge = j === 0 || (j === tot && !crown) ? 0 : 1;
      R.push(cols.map(([f, k]) => {
        if (j === tot && crown) return [0, 0.313 + g, -0.008];
        return headPt(f, lerp(fn(yb, f), fn(yt, f), t), g * k * edge * (gf ? gf(f, t) : 1));
      }));
    }
    for (let j = 0; j < tot; j++) for (let i = 0; i < cols.length - 1; i++) {
      this.tri(R[j][i], R[j][i + 1], R[j + 1][i + 1]); this.tri(R[j][i], R[j + 1][i + 1], R[j + 1][i]);
    }
    return this.flush(m);
  }
  geometry(skinned) {
    const g = new THREE.BufferGeometry(), n = this.b.length;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    if (skinned) {
      const si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) { si[i * 4] = this.b[i]; sw[i * 4] = 255; }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true));
    }
    g.computeBoundingSphere();
    return g;
  }
}

// Поверхность головы (локально от основания шеи): [y, полуширина, полуглубина, z]
const HEAD = [[0.04, 0.036, 0.042, 0.045], [0.062, 0.058, 0.074, 0.026], [0.1, 0.072, 0.095, 0.011], [0.15, 0.081, 0.105, 0.002],
  [0.2, 0.085, 0.108, -0.002], [0.25, 0.082, 0.104, -0.004], [0.285, 0.062, 0.08, -0.006], [0.31, 0.025, 0.032, -0.008]];
function headPt(f, y, g) {
  let i = 0; while (i < HEAD.length - 2 && y > HEAD[i + 1][0]) i++;
  const a = HEAD[i], b = HEAD[i + 1], t = clamp((y - a[0]) / (b[0] - a[0]), 0, 1), s = sin(f), c = cos(f);
  return [lerp(a[1], b[1], t) * se(s) + s * g, y + g * (ss(0.2, 0.31, y) - 0.6 * ss(0.075, 0.04, y)), lerp(a[3], b[3], t) + lerp(a[2], b[2], t) * se(c) + c * g];
}
// линия, заданная высотами спереди / сбоку / сзади
const line = (f, s, b) => p => { const c = cos(p); return c > 0 ? lerp(s, f, c * c) : lerp(s, b, -c); };

// ───────────────────────────── скелет ─────────────────────────────
// defs: [имя, родитель, x, y, z] — координаты покоя в системе модели
function makeRig(defs, bld, radius, cy) {
  const inner = new THREE.Group(), bones = [], B = {};
  for (const [name, par, x, y, z] of defs) {
    const b = new THREE.Bone(); b.name = name; bones.push(b); B[name] = b;
    if (par === null) { b.position.set(x, y, z); inner.add(b); }
    else { const d = defs[par]; b.position.set(x - d[2], y - d[3], z - d[4]); bones[par].add(b); }
  }
  inner.updateMatrixWorld(true);
  const geo = bld.geometry(true), mesh = new THREE.SkinnedMesh(geo, matSkin());
  mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, cy, 0), radius);
  inner.add(mesh);
  const group = new THREE.Group(); group.add(inner);
  return { group, inner, mesh, bones: B, free() { geo.dispose(); mesh.skeleton.dispose(); group.removeFromParent(); } };
}

// ───────────────────────────── оружие ─────────────────────────────
// Рукоять в начале координат, ствол вдоль +Z. fore — точка левой руки, muzzle — срез ствола.
const GUNS = {
  rifle: { fore: [0, 0.035, 0.25], muzzle: [0, 0.072, 0.63], build(b) {
    const s = P(STEEL), d = P(DARK), t = P('#5b5a45');
    b.box(d, 0.035, 0.1, 0.045, 0, -0.01, -0.005, 0.3).box(s, 0.044, 0.075, 0.24, 0, 0.065, 0.06);
    b.box(t, 0.05, 0.058, 0.23, 0, 0.068, 0.285).tube(d, 0, 0.072, 0.39, 0, 0.072, 0.6, 0.011).tube(d, 0, 0.072, 0.58, 0, 0.072, 0.63, 0.017);
    b.box(d, 0.03, 0.12, 0.055, 0, -0.03, 0.11, -0.12).box(d, 0.028, 0.08, 0.05, 0, -0.115, 0.135, -0.35);
    b.tube(d, 0, 0.065, -0.05, 0, 0.065, -0.14, 0.017).box(t, 0.038, 0.1, 0.13, 0, 0.045, -0.2).box(d, 0.04, 0.112, 0.018, 0, 0.042, -0.27);
    b.box(d, 0.02, 0.012, 0.34, 0, 0.107, 0.15).box(d, 0.032, 0.014, 0.06, 0, 0.116, 0.07).box(d, 0.004, 0.044, 0.022, 0.02, 0.139, 0.085).box(d, 0.004, 0.044, 0.022, -0.02, 0.139, 0.085).box(d, 0.044, 0.004, 0.022, 0, 0.162, 0.085);
    b.box(d, 0.012, 0.055, 0.014, 0, 0.103, 0.44);
  } },
  smg: { fore: [0, 0.02, 0.17], muzzle: [0, 0.062, 0.36], build(b) {
    const s = P('#2c2f34'), d = P(DARK);
    b.box(d, 0.034, 0.1, 0.042, 0, -0.01, -0.005, 0.25).box(s, 0.044, 0.07, 0.26, 0, 0.06, 0.05).box(d, 0.05, 0.05, 0.12, 0, 0.055, 0.22);
    b.tube(d, 0, 0.062, 0.27, 0, 0.062, 0.36, 0.013).tube(s, 0, 0.092, -0.02, 0, 0.092, 0.27, 0.012);
    b.box(d, 0.024, 0.11, 0.036, 0, -0.03, 0.115, -0.1).box(d, 0.022, 0.08, 0.034, 0, -0.11, 0.135, -0.4);
    b.tube(d, 0.014, 0.07, -0.07, 0.014, 0.06, -0.22, 0.006).tube(d, -0.014, 0.07, -0.07, -0.014, 0.06, -0.22, 0.006).box(d, 0.036, 0.1, 0.016, 0, 0.04, -0.225);
    b.box(d, 0.03, 0.03, 0.02, 0, 0.105, -0.03).box(d, 0.026, 0.034, 0.014, 0, 0.108, 0.26);
  } },
  shotgun: { fore: [0, 0.02, 0.27], muzzle: [0, 0.075, 0.66], build(b) {
    const s = P(STEEL), d = P(DARK);
    b.box(d, 0.036, 0.1, 0.045, 0, -0.01, -0.005, 0.35).box(s, 0.05, 0.085, 0.25, 0, 0.06, 0.07);
    b.tube(d, 0, 0.078, 0.18, 0, 0.078, 0.66, 0.016).tube(s, 0, 0.042, 0.18, 0, 0.042, 0.58, 0.018).box(P('#4a3220'), 0.056, 0.056, 0.17, 0, 0.038, 0.3);
    for (let i = 0; i < 4; i++) b.box(d, 0.058, 0.058, 0.008, 0, 0.038, 0.24 + i * 0.04);
    b.tube(d, 0.018, 0.08, -0.05, 0.018, 0.05, -0.26, 0.008).tube(d, -0.018, 0.08, -0.05, -0.018, 0.05, -0.26, 0.008).box(d, 0.05, 0.12, 0.02, 0, 0.03, -0.265);
    for (let i = 0; i < 4; i++) b.tube(P('#b3261e'), 0.032, 0.05, 0.01 + i * 0.034, 0.032, 0.095, 0.01 + i * 0.034, 0.011).tube(P(BRASS), 0.032, 0.035, 0.01 + i * 0.034, 0.032, 0.05, 0.01 + i * 0.034, 0.0115);
    b.box(P('#e8b030'), 0.008, 0.014, 0.012, 0, 0.1, 0.64);
  } },
  sniper: { fore: [0, 0.025, 0.25], muzzle: [0, 0.07, 0.92], build(b) {
    const s = P(STEEL), d = P(DARK), t = P('#59633f');
    b.box(t, 0.04, 0.1, 0.05, 0, -0.01, -0.01, 0.4).box(t, 0.05, 0.065, 0.5, 0, 0.042, 0.16).box(s, 0.036, 0.034, 0.3, 0, 0.083, 0.07);
    b.tube(d, 0, 0.073, 0.3, 0, 0.073, 0.84, 0.014, 0.011).box(d, 0.04, 0.032, 0.08, 0, 0.072, 0.88);
    b.box(t, 0.042, 0.11, 0.2, 0, 0.03, -0.18).box(t, 0.036, 0.03, 0.12, 0, 0.1, -0.16).box(d, 0.044, 0.125, 0.018, 0, 0.026, -0.288);
    b.box(d, 0.034, 0.07, 0.08, 0, -0.012, 0.13).tube(d, 0, 0.142, -0.05, 0, 0.142, 0.2, 0.019, 0.019, 8).tube(d, 0, 0.142, 0.18, 0, 0.142, 0.27, 0.02, 0.032, 8).tube(d, 0, 0.142, -0.1, 0, 0.142, -0.05, 0.028, 0.02, 8);
    b.tube(P('#76b8e8'), 0, 0.142, 0.268, 0, 0.142, 0.274, 0.027, 0.027, 8).tube(P('#0c1218'), 0, 0.142, -0.104, 0, 0.142, -0.099, 0.023, 0.023, 8);
    b.box(d, 0.02, 0.03, 0.02, 0, 0.112, 0).box(d, 0.02, 0.03, 0.02, 0, 0.112, 0.15).tube(d, 0, 0.142, 0.07, 0, 0.172, 0.07, 0.013);
    b.tube(s, -0.02, 0.08, 0, -0.06, 0.055, -0.01, 0.006).ball(d, 0.011, 0.011, 0.011, -0.063, 0.053, -0.01, 6, 4);
    b.tube(d, 0.02, 0.02, 0.38, 0.03, -0.01, 0.2, 0.006).tube(d, -0.02, 0.02, 0.38, -0.03, -0.01, 0.2, 0.006);
  } },
  pistol: { fore: [0.022, -0.018, 0.005], muzzle: [0, 0.055, 0.17], build(b) {
    const s = P('#4b4f55'), d = P(DARK);
    b.box(d, 0.03, 0.1, 0.048, 0, -0.005, 0, 0.18).box(d, 0.028, 0.02, 0.16, 0, 0.038, 0.06).box(s, 0.032, 0.032, 0.19, 0, 0.06, 0.06);
    b.tube(d, 0, 0.057, 0.15, 0, 0.057, 0.17, 0.009).box(d, 0.008, 0.03, 0.05, 0, 0.012, 0.05).box(d, 0.006, 0.01, 0.01, 0, 0.081, 0.145).box(d, 0.022, 0.01, 0.01, 0, 0.081, -0.025);
  } },
  mg: { fore: [0, 0.015, 0.22], muzzle: [0, 0.08, 0.78], build(b) {
    const s = P(STEEL), d = P(DARK), o = P('#4d5636');
    b.box(d, 0.036, 0.1, 0.045, 0, -0.01, -0.005, 0.3).box(s, 0.066, 0.1, 0.32, 0, 0.068, 0.09).box(d, 0.07, 0.022, 0.18, 0, 0.126, 0.08);
    b.box(o, 0.09, 0.12, 0.13, 0.015, -0.045, 0.13);
    for (let i = 0; i < 5; i++) b.tube(P(BRASS), 0.05, 0.02 + i * 0.016, 0.1, 0.05, 0.02 + i * 0.016, 0.155, 0.007, 0.004);
    b.box(d, 0.055, 0.05, 0.17, 0, 0.058, 0.32).tube(d, 0, 0.085, 0.24, 0, 0.085, 0.72, 0.017).tube(d, 0, 0.045, 0.38, 0, 0.045, 0.58, 0.011).tube(d, 0, 0.085, 0.7, 0, 0.085, 0.78, 0.024, 0.02);
    b.tube(s, 0.015, 0.06, 0.6, 0.06, 0.03, 0.4, 0.008).tube(s, -0.015, 0.06, 0.6, -0.06, 0.03, 0.4, 0.008);
    b.path(d, [[0, 0.1, 0.27], [0, 0.142, 0.25], [0, 0.142, 0.35]], 0.009, 0.009).box(d, 0.05, 0.11, 0.2, 0, 0.05, -0.17).box(d, 0.052, 0.13, 0.02, 0, 0.045, -0.275);
  } },
  rpg: { fore: [0, -0.005, 0.15], muzzle: [0, 0.12, 0.72], build(b) {
    const o = P('#55603a'), d = P(DARK), w = P(WOOD);
    b.box(d, 0.034, 0.1, 0.042, 0, -0.005, 0, 0.25).box(d, 0.03, 0.04, 0.08, 0, 0.055, 0.02).box(d, 0.032, 0.09, 0.04, 0, 0, 0.16, 0.1).box(d, 0.03, 0.03, 0.05, 0, 0.06, 0.155);
    b.tube(o, 0, 0.12, -0.3, 0, 0.12, 0.42, 0.028, 0.028, 8).tube(w, 0, 0.12, -0.16, 0, 0.12, 0.12, 0.038, 0.038, 8).tube(o, 0, 0.12, -0.42, 0, 0.12, -0.3, 0.058, 0.028, 8);
    b.tube(P('#3f4a2a'), 0, 0.12, 0.42, 0, 0.12, 0.5, 0.022, 0.048, 8).tube(P('#4e5c30'), 0, 0.12, 0.5, 0, 0.12, 0.56, 0.048, 0.048, 8).tube(P('#4e5c30'), 0, 0.12, 0.56, 0, 0.12, 0.71, 0.048, 0.008, 8);
    b.box(d, 0.02, 0.07, 0.07, 0.035, 0.17, 0.03).box(d, 0.012, 0.055, 0.012, 0, 0.17, 0.3);
  } },
  harpoon: { fore: [0, 0.02, 0.2], muzzle: [0, 0.068, 0.8], build(b) {
    const y = P('#d8a21c'), d = P(DARK), s = P('#b9c0c6');
    b.box(d, 0.034, 0.1, 0.042, 0, -0.01, 0, 0.25).box(d, 0.044, 0.06, 0.16, 0, 0.05, 0.02).tube(y, 0, 0.05, 0.08, 0, 0.05, 0.5, 0.022, 0.022, 8).tube(d, 0, 0.05, 0.17, 0, 0.05, 0.26, 0.026, 0.026, 8);
    b.tube(d, 0, 0.05, -0.06, 0, 0.05, -0.24, 0.028, 0.028, 8).box(d, 0.07, 0.03, 0.03, 0, 0.05, 0.5);
    b.tube(s, 0, 0.082, 0.02, 0, 0.082, 0.74, 0.006).tube(s, 0, 0.082, 0.74, 0, 0.082, 0.82, 0.016, 0.001).tube(s, 0, 0.082, 0.73, 0.03, 0.082, 0.67, 0.004, 0.002).tube(s, 0, 0.082, 0.73, -0.03, 0.082, 0.67, 0.004, 0.002);
    b.tube(P('#c4442c'), 0.03, 0.055, 0.49, 0.012, 0.085, 0.06, 0.005).tube(P('#c4442c'), -0.03, 0.055, 0.49, -0.012, 0.085, 0.06, 0.005);
    b.tube(d, -0.03, 0.01, 0.12, 0.03, 0.01, 0.12, 0.03, 0.03, 8);
  } },
  axe: { fore: [0, 0, -0.15], muzzle: [0, 0, 0.45], build(b) {   // топорище вдоль +Z, лезвие смотрит вниз (−Y)
    const w = P('#a06a38'), s = P('#8f979e');
    b.path(w, [[0, 0.012, -0.24], [0, 0, -0.1], [0, 0.004, 0.2], [0, 0, 0.47]], 0.017, 0.014, 6).box(P('#7a4d28'), 0.03, 0.045, 0.04, 0, 0.012, -0.24);
    b.box(P('#b3281e'), 0.036, 0.085, 0.07, 0, 0.004, 0.42).box(s, 0.032, 0.03, 0.055, 0, 0.055, 0.42);
    b.box(P('#b3281e'), 0.024, 0.06, 0.1, 0, -0.062, 0.42).box(P('#dfe5e9'), 0.012, 0.05, 0.15, 0, -0.112, 0.42);
  } },
};
const _gunGeo = {};
/** Модель оружия: ствол вдоль +Z, рукоять в начале координат. userData: { kind, fore, muzzle } (Vector3). */
export function makeGun(kind) {
  const g = new THREE.Group(), d = GUNS[kind];
  g.name = 'gun';
  g.userData = { kind: d ? kind : 'none', fore: new THREE.Vector3(), muzzle: new THREE.Vector3(0, 0.05, 0.3) };
  if (d) {
    if (!_gunGeo[kind]) { const b = new Bld(); d.build(b); _gunGeo[kind] = b.geometry(false); }
    g.add(new THREE.Mesh(_gunGeo[kind], matStatic()));
    g.userData.fore.fromArray(d.fore); g.userData.muzzle.fromArray(d.muzzle);
  }
  return g;
}

// Позы рук: смещение рукояти от груди (0,1.4,0) и поворот [x,y,z, pitch вниз, yaw влево]; ready — наготове, aim — прицеливание
const POSE = {
  rifle: { ready: [-0.13, -0.24, 0.22, 0.42, 0.62], aim: [-0.085, 0.045, 0.27, 0, 0] },
  smg: { ready: [-0.12, -0.21, 0.24, 0.42, 0.5], aim: [-0.075, 0.055, 0.29, 0, 0] },
  shotgun: { ready: [-0.13, -0.24, 0.22, 0.35, 0.62], aim: [-0.085, 0.035, 0.26, 0, 0] },
  sniper: { ready: [-0.13, -0.22, 0.22, -0.55, 0.62], aim: [-0.085, 0.045, 0.28, 0, 0] },
  pistol: { ready: [-0.05, -0.24, 0.32, 0.65, 0.12], aim: [-0.02, 0.1, 0.46, 0, 0] },
  mg: { ready: [-0.17, -0.3, 0.18, 0.2, 0.5], aim: [-0.13, -0.08, 0.24, 0, 0] },
  rpg: { ready: [-0.2, -0.03, 0.2, -0.3, 0.05], aim: [-0.19, 0.04, 0.22, 0, 0] },
  harpoon: { ready: [-0.13, -0.22, 0.22, 0.35, 0.6], aim: [-0.085, 0.035, 0.28, 0, 0] },
  axe: { ready: [-0.13, -0.24, 0.28, -0.85, 0.45], aim: [-0.17, 0.12, 0.26, -1.5, 0.2] },
};
const POSE_SHIELD = { ready: [-0.26, -0.3, 0.16, 0.1, -0.05], aim: [-0.27, -0.17, 0.24, 0, 0] };

// ───────────────────────────── человек ─────────────────────────────
const HS = 1.12;             // чуть увеличенная голова — лучше читается издали
const NECK = 1.45, CHEST = 1.4, HIP = 0.92, ANK = 0.09, L1A = 0.275, L2A = 0.3, L1L = 0.41, L2L = 0.4;
const HIPS = 0, SPINE = 1, HEADB = 2, ARMR = 3, FORER = 4, ARML = 5, FOREL = 6, LEGR = 7, SHINR = 8, FOOTR = 9, LEGL = 10, SHINL = 11, FOOTL = 12, SHIELD = 13;

function uniformPaint(i) {
  const c = t => ({ top: P('#ffffff', t), bot: P('#ffffff', t) });
  switch (i) {
    case 0: return c(0); case 1: return c(1); case 2: return c(2); case 3: return c(3); case 6: return c(4);
    case 4: return { top: P('#26282c'), bot: P('#1f2124') };
    case 5: return { top: P('#6d7440'), bot: P('#5d6336') };
    default: return { top: P('#8a5a34'), bot: P('#3f6390'), civil: true };
  }
}
const GLOVE = [null, '#1b1c1f', '#a8834f', '#5a6338', '#6d7278'];
const VEST = ['#59623a', '#1c1e21', '#a58452'];

function hairPaint(K) {
  const i = K.hairColor;
  return P(i === 9 ? (K.hairRGB || CUSTOM.hairColor[9].color) : CUSTOM.hairColor[i].color);
}
// индексы внешности с защитой от неполных/старых сохранений
function normLook(look) {
  const K = {}; look = look || DEFAULT_LOOK;
  for (const k in DEFAULT_LOOK) {
    if (k === 'hairRGB') { K[k] = /^#[0-9a-f]{6}$/i.test(look[k]) ? look[k] : DEFAULT_LOOK[k]; continue; }
    const v = Number(look[k]); K[k] = Number.isFinite(v) && look[k] != null ? clamp(v | 0, 0, CUSTOM[k].length - 1) : DEFAULT_LOOK[k];
  }
  return K;
}

function buildHead(b, gl, K, X) {
  const skin = P(CUSTOM.skin[K.skin].color), hair = hairPaint(K), hd = shade(hair, 0.78), dark = P(DARK);
  const at = () => b.on(HEADB, 0, NECK, 0, HS);
  at();
  const hat = K.helmet > 0 || X.cap || X.officerCap, dive = !!X.tank;
  const bal = K.mask === 1, half = K.mask === 2, shem = K.mask === 3, gas = K.mask === 4, cover = bal || half || shem || gas || dive;
  // шея и голова
  b.loft(skin, [[-0.05, 0.052, 0.052, -0.012], [0.09, 0.048, 0.05, -0.01]], 8);
  { const rings = HEAD.map(r => { const a = []; for (let i = 0; i < 24; i++) a.push(headPt(i * PI / 12, r[0], 0)); return a; }); b.skin(rings, 24); b.flush(skin); }
  // лицо
  const eye = P('#f4f1ea'), iris = P(K.skin > 3 ? '#2a1a10' : X.female ? '#3c6b4a' : '#3b5570');
  for (const s of [-1, 1]) {
    b.box(eye, 0.024, 0.012, 0.01, s * 0.034, 0.186, 0.099).box(iris, 0.011, 0.0125, 0.01, s * 0.033, 0.186, 0.1005);
    b.box(X.female ? dark : shade(skin, 0.7), 0.027, 0.004, 0.012, s * 0.034, 0.194, 0.1);
    b.box(hd, 0.034, X.female ? 0.005 : 0.009, 0.012, s * 0.035, 0.208, 0.101, 0, s * 0.18, s * -0.1);
    if (!hat && !bal && !dive) b.box(shade(skin, 0.92), 0.016, 0.046, 0.028, s * 0.088, 0.17, -0.004, 0, s * -0.3);
  }
  if (!cover) {
    b.box(shade(skin, 0.95), 0.021, 0.045, 0.026, 0, 0.158, 0.111, -0.2, 0, 0, 0.55);
    b.box(X.female ? P('#a84a48') : shade(skin, 0.55), 0.036, X.female ? 0.009 : 0.006, 0.01, 0, 0.105, 0.1085);
  }
  if (X.scar) b.box(P('#b0483c'), 0.006, 0.066, 0.008, 0.041, 0.2, 0.103, 0, 0.2, 0.28);

  // ── борода ──
  const bd = K.beard, W = 1.42;
  const top = p => { const a = abs(p); return a < 0.35 ? 0.092 : a < 0.95 ? lerp(0.1, 0.118, (a - 0.35) / 0.6) : lerp(0.118, 0.2, clamp((a - 0.95) / 0.35, 0, 1)); };
  const must = (m, g, w = 0.42) => b.patch(m, -w, w, 0.113, 0.13, g, 2);
  if (!cover && bd) {
    if (bd === 1) { const m = mix(skin, hair, 0.28); b.patch(m, -W, W, 0.045, top, 0.0035, 6); must(m, 0.0035); }
    if (bd === 2) { const m = mix(skin, hair, 0.62); b.patch(m, -W, W, 0.045, top, 0.006, 6); must(m, 0.006); }
    if (bd === 3) { b.patch(hair, -W, W, 0.043, top, 0.012, 6); must(hair, 0.01); }
    if (bd === 4) { b.patch(hair, -W, W, 0.043, top, 0.02, 6); must(hair, 0.014); b.loft(hair, [[-0.012, 0.03, 0.028, 0.072], [0.03, 0.056, 0.05, 0.055], [0.07, 0.06, 0.06, 0.05]], 8); }
    if (bd === 5) { b.patch(hair, -W, W, 0.043, top, 0.018, 6); must(hair, 0.014); }
    if (bd === 6) { b.patch(hair, -0.5, 0.5, 0.043, 0.09, 0.014, 4); must(hair, 0.012, 0.55); for (const s of [-1, 1]) b.box(hair, 0.013, 0.045, 0.014, s * 0.034, 0.102, 0.097); }
    if (bd === 7) b.patch(hair, -0.32, 0.32, 0.04, 0.078, 0.012, 3).path(hair, [[0, 0.055, 0.092], [0, 0.015, 0.1], [0, -0.035, 0.092]], 0.022, 0.004, 6);
    if (bd === 8) for (const s of [-1, 1]) b.patch(hair, s > 0 ? 0.8 : -1.5, s > 0 ? 1.5 : -0.8, p => abs(p) < 1.1 ? 0.085 : 0.095, p => lerp(0.125, 0.205, clamp((abs(p) - 0.8) / 0.4, 0, 1)), 0.016, 5);
    if (bd === 9) {
      b.patch(hair, -W, W, 0.043, top, 0.012, 6); must(shade(hair, 1.15), 0.024, 0.45);
      for (const s of [-1, 1]) b.path(shade(hair, 1.15), [[s * 0.03, 0.122, 0.12], [s * 0.062, 0.115, 0.105], [s * 0.085, 0.142, 0.09]], 0.012, 0.004, 5);
    }
    if (bd === 10) { b.patch(hair, -W, W, 0.04, top, 0.036, 6); must(hair, 0.02, 0.6); b.loft(hair, [[-0.05, 0.055, 0.035, 0.066], [-0.02, 0.086, 0.056, 0.055], [0.03, 0.1, 0.075, 0.042], [0.075, 0.1, 0.085, 0.03]], 10); }
  }
  // длинные бороды видны и из-под маски
  if (bd === 5 && !dive) b.loft(hair, [[-0.17, 0.014, 0.012, 0.1], [-0.1, 0.042, 0.026, 0.098], [-0.02, 0.058, 0.042, 0.078], [0.06, 0.064, 0.06, 0.055]], 8);
  if (bd === 10 && cover && !dive) b.loft(hair, [[-0.06, 0.05, 0.03, 0.07], [0, 0.085, 0.055, 0.055], [0.05, 0.08, 0.07, 0.045]], 8);

  // ── волосы ──
  const h = K.hair, HL = line(0.262, 0.2, 0.08), cap = (m, g, hl = HL) => b.patch(m, -PI, PI, hl, 0.31, max(g, 0.006), g < 0.01 ? 14 : 6);
  if (!bal && !dive) {
    const nape = g => b.patch(hair, 1.45, 2 * PI - 1.45, line(0.12, 0.13, 0.07), 0.19, g, 3);      // волосы ниже края головного убора
    const r = rng(5);
    if (h === 1 && !hat) cap(mix(skin, hair, 0.66), 0.004);
    if (h === 2) { if (hat) nape(0.008); else { cap(hair, 0.016); b.patch(hair, -0.9, 0.9, p => 0.252 + 0.01 * cos(p * 9), 0.3, 0.026, 4, f => 0.62 + 0.38 * cos(f * 1.7)); } }
    if (h === 3 || h === 4) {
      const lo = line(0.2, 0.13, 0.05);
      if (hat) nape(0.022); else { b.patch(hair, 0.62, 2 * PI - 0.62, lo, 0.31, 0.028, 6); b.patch(hair, -0.68, 0.68, p => 0.236 + 0.022 * sin(p * 2.4 + 0.8), 0.31, 0.03, 5); }
      if (h === 3) b.loft(hair, [[0.0, 0.07, 0.024, -0.088], [0.05, 0.084, 0.034, -0.09], [0.12, 0.088, 0.036, -0.092]], 8);
      else {
        b.loft(hair, [[-0.19, 0.07, 0.016, -0.115], [-0.1, 0.1, 0.028, -0.108], [0.02, 0.1, 0.036, -0.1], [0.14, 0.092, 0.036, -0.092]], 10);
        for (const s of [-1, 1]) b.path(hair, [[s * 0.098, 0.19, -0.01], [s * 0.106, 0.08, 0], [s * 0.1, -0.04, 0.022], [s * 0.09, -0.12, 0.04]], 0.024, 0.01, 6);
      }
    }
    if (h === 5) {
      const y = hat ? 0.115 : 0.215, z = -0.12;
      if (hat) nape(0.009); else cap(hair, 0.012);
      b.ball(P('#b3322a'), 0.022, 0.022, 0.018, 0, y, z - 0.008);
      b.path(hair, [[0, y, z - 0.01], [0, y - 0.01, z - 0.065], [0, y - 0.1, z - 0.09], [0, y - 0.21, z - 0.07], [0, y - 0.29, z - 0.05]], 0.03, 0.01, 7);
    }
    if (h === 6) {
      const y = hat ? 0.095 : 0.275, z = hat ? -0.135 : -0.095;
      if (hat) nape(0.01); else cap(hair, 0.012);
      b.ball(hair, 0.046, 0.042, 0.042, 0, y, z, 8, 6).tube(P('#2f3338'), 0, y - (hat ? 0 : 0.024), z + (hat ? 0.032 : 0.018), 0, y - (hat ? 0 : 0.034), z + (hat ? 0.022 : 0.026), 0.034, 0.034, 8);
    }
    if (h === 7) {
      if (!hat) {
        cap(mix(skin, hair, 0.72), 0.004);
        for (let i = -3; i <= 3; i++) { const x = i * 0.024, q = sqrt(1 - (i / 4.4) ** 2); b.path(hair, [[x, 0.256, 0.094 * q], [x, 0.262 + 0.043 * q, 0.055], [x * 0.95, 0.268 + 0.05 * q, -0.01], [x, 0.24 + 0.05 * q, -0.08], [x * 1.1, 0.17, -0.112]], 0.0095, 0.0095, 5); }
      } else nape(0.006);
      for (let i = -3; i <= 3; i++) { const x = i * 0.027; for (let k = 0; k < 8; k++) b.ball(k === 7 ? P(BRASS) : k & 1 ? hair : shade(hair, 1.35), 0.0125, 0.017, 0.0125, x * (1 + k * 0.03), 0.16 - k * 0.03, -0.116 - 0.012 * sin(k * 0.5), 5, 3); }
    }
    if (h === 8) {
      if (!hat) cap(hair, 0.018, line(0.255, 0.19, 0.09));
      for (let i = 0; i < 17; i++) {
        const f = lerp(1.12, 2 * PI - 1.12, i / 16), y0 = hat ? 0.14 : 0.24, a = headPt(f, y0, 0.012), k = 1.12 + r() * 0.12, l = 0.2 + r() * 0.09;
        b.path(r() < 0.3 ? shade(hair, 1.4) : hair, [a, [a[0] * k, y0 - l * 0.45, a[2] * k - 0.004], [a[0] * k * 0.98, y0 - l - (hat ? 0 : 0.05), a[2] * k - 0.01]], 0.015, 0.0085, 5);
      }
      if (!hat) for (let i = 0; i < 6; i++) { const f = -0.75 + i * 0.3, a = headPt(f, 0.27, 0.012); b.path(hair, [[a[0] * 0.5, 0.325, -0.01], a, [a[0] * 1.15, 0.225, a[2] + 0.012]], 0.015, 0.009, 5); }
    }
    if (h === 9) {
      if (hat) b.box(hair, 0.03, 0.09, 0.03, 0, 0.09, -0.112);
      else {
        cap(mix(skin, hair, 0.35), 0.003);
        for (let i = 0; i < 9; i++) { const f = lerp(-0.25, 2.35, i / 8), cy = 0.2, y = cy + 0.105 * cos(f - 0.55) + 0.045, z = -0.005 - 0.118 * sin(f - 0.55); b.box(i & 1 ? hair : shade(hair, 1.25), 0.026, 0.13 - i * 0.004, 0.05, 0, y, z, -(f - 0.55), 0, 0, 0.6); }
      }
    }
    if (h === 10) {
      if (hat) b.patch(mix(skin, hair, 0.5), 1.45, 2 * PI - 1.45, line(0.12, 0.13, 0.08), 0.19, 0.004, 3);
      else {
        cap(mix(skin, hair, 0.42), 0.0035);
        b.patch(hair, -PI, PI, line(0.258, 0.262, 0.24), 0.31, 0.03, 4);
        b.loft(hair, [[0.262, 0.05, 0.03, 0.098, 0.012], [0.3, 0.066, 0.055, 0.07, 0.006], [0.345, 0.05, 0.06, 0.04, 0]], 8);   // зачёсанный объём
      }
    }
    if (h === 11) {
      if (!hat) cap(hair, 0.016);
      const n = hat ? 16 : 54;
      for (let i = 0; i < n; i++) {
        let f, y;
        if (hat) { f = lerp(1.35, 2 * PI - 1.35, i / (n - 1)); y = 0.09 + (i % 2) * 0.03; }
        else { f = i * 2.39996; const c = cos(f); y = lerp(c > 0 ? lerp(0.2, 0.262, c) : lerp(0.2, 0.11, -c), 0.312, i / n); }
        const a = headPt(f, y, hat ? 0.014 : 0.024), s = 0.022 + r() * 0.01;
        b.ball(r() < 0.35 ? shade(hair, 1.35) : hair, s, s, s, a[0], a[1], a[2], 5, 4);
      }
    }
    if (X.greyStreak) {
      const m = P('#e4e4e2');
      if (!hat) b.patch(m, 0.18, 0.62, 0.245, 0.306, h === 0 ? 0.004 : 0.031, 4); else b.patch(m, 1.5, 1.9, 0.12, 0.18, 0.012, 2);
    }
  }

  // ── маска ──
  if (bal) b.patch(P('#202226'), 0.62, 2 * PI - 0.62, 0.045, 0.31, 0.009, 6).patch(P('#202226'), -0.66, 0.66, 0.045, 0.165, 0.014, 5).patch(P('#202226'), -0.66, 0.66, 0.215, 0.306, 0.009, 4).loft(P('#202226'), [[-0.06, 0.066, 0.066, -0.01], [0.07, 0.056, 0.062, -0.006]], 10);
  if (half) {
    b.patch(P('#33373d'), -1.6, 1.6, 0.04, p => 0.165 - 0.012 * abs(p), 0.014, 6);
    for (let i = -3; i <= 3; i++) b.box(P('#d9d6cb'), 0.008, 0.03, 0.006, i * 0.0125, 0.1, 0.125 - abs(i) * 0.002);   // «зубы»
    b.patch(P('#1a1c1f'), 1.6, 2 * PI - 1.6, 0.13, 0.15, 0.012, 2);
  }
  if (shem) {
    const c = P('#b89b6a'), c2 = P('#5b3f2c');
    b.patch(c, -1.75, 1.75, 0.04, p => 0.16 - 0.01 * abs(p), 0.022, 5).loft(c, [[-0.075, 0.1, 0.095, 0], [-0.03, 0.098, 0.1, 0.006], [0.02, 0.08, 0.088, 0.004], [0.06, 0.066, 0.075, 0]], 10);
    b.box(c, 0.13, 0.14, 0.02, 0.01, -0.1, 0.1, 0.08, 0, PI / 4);
    for (let i = 0; i < 9; i++) { const f = -1.4 + i * 0.35, a = headPt(f, 0.105 + (i % 2) * 0.028, 0.022); b.box(c2, 0.014, 0.014, 0.008, a[0], a[1], a[2], 0, f, PI / 4); }
  }
  if (gas) {
    const m = P('#2b2e2c'), f = P('#6e7466');
    b.patch(m, -1.05, 1.05, 0.045, p => 0.165 - 0.03 * abs(p), 0.018, 5).box(m, 0.05, 0.05, 0.04, 0, 0.105, 0.125);
    for (const s of [-1, 1]) b.tube(f, s * 0.03, 0.095, 0.115, s * 0.078, 0.08, 0.15, 0.03, 0.033, 9).tube(P('#d0702a'), s * 0.066, 0.084, 0.141, s * 0.071, 0.082, 0.1445, 0.034, 0.034, 9);
    b.tube(P('#121314'), 0, 0.1, 0.143, 0, 0.1, 0.15, 0.015, 0.015, 7).patch(m, 1.0, 2 * PI - 1.0, 0.12, 0.137, 0.012, 2);
  }
  if (dive) {
    const n = P('#15171a'), t = P('#d8a21c');
    b.patch(n, 0.7, 2 * PI - 0.7, 0.045, 0.31, 0.012, 6).patch(n, -0.75, 0.75, 0.222, 0.306, 0.012, 4).patch(n, -0.75, 0.75, 0.04, 0.07, 0.012, 3).loft(n, [[-0.06, 0.068, 0.068, -0.01], [0.08, 0.06, 0.066, -0.006]], 10);
    b.box(t, 0.15, 0.076, 0.04, 0, 0.182, 0.118).box(P('#7cc4e4'), 0.13, 0.058, 0.01, 0, 0.183, 0.138).box(P('#15171a'), 0.03, 0.03, 0.04, 0, 0.15, 0.128);
    b.patch(P('#101113'), 0.6, 2 * PI - 0.6, 0.175, 0.195, 0.018, 2);
    b.tube(P('#2b2e33'), 0, 0.1, 0.09, 0, 0.1, 0.15, 0.03, 0.026, 8).tube(t, 0, 0.1, 0.15, 0, 0.1, 0.156, 0.02, 0.02, 8);
    b.path(P('#101113'), [[-0.02, 0.095, 0.13], [-0.12, 0.07, 0.1], [-0.15, 0.03, -0.02], [-0.09, -0.02, -0.17]], 0.013, 0.013, 6);
  }

  // ── очки ──
  const gs = dive ? 0 : K.glasses;
  if (gs === 5) {
    const up = K.helmet > 0 && K.helmet !== 6;
    b.patch(P('#1f2225'), -0.95, 0.95, 0.158, 0.218, 0.03, 3).patch(P('#e08a2a'), -0.75, 0.75, 0.168, 0.21, 0.036, 2);
    b.patch(P('#2a2d31'), 0.9, 2 * PI - 0.9, 0.18, 0.202, up ? 0.02 : 0.034, 2);
  } else if (gs) {
    const f = P(gs === 1 ? '#2a1c14' : gs === 4 ? '#c9a13a' : '#17181a');
    for (const s of [-1, 1]) {
      if (gs === 1) {
        for (let i = 0; i < 8; i++) { const a = i * PI / 4, c = a + PI / 4; b.tube(f, s * 0.038 + cos(a) * 0.026, 0.184 + sin(a) * 0.024, 0.122, s * 0.038 + cos(c) * 0.026, 0.184 + sin(c) * 0.024, 0.122, 0.0035, 0.0035, 4); }
        gl.on(0, 0, 0, 0, HS).box(P('#cfe6f2'), 0.044, 0.04, 0.003, s * 0.038, 0.184, 0.122);
      }
      if (gs === 2) gl.on(0, 0, 0, 0, HS).box(P('#e6d26a'), 0.064, 0.044, 0.004, s * 0.036, 0.184, 0.12, 0, s * 0.35);
      if (gs === 3) b.box(P('#0c0d10'), 0.066, 0.042, 0.008, s * 0.036, 0.184, 0.119, 0, s * 0.35);
      if (gs === 4) b.loft(P('#26352c'), [[0.155, 0.013, 0.003, 0.12, s * 0.037], [0.17, 0.024, 0.003, 0.121, s * 0.037], [0.202, 0.029, 0.003, 0.122, s * 0.036]], 8).box(f, 0.062, 0.005, 0.006, s * 0.036, 0.203, 0.122);
      if (gs === 2 || gs === 3) b.box(f, 0.066, 0.007, 0.01, s * 0.036, 0.208, 0.119, 0, s * 0.35);
      b.tube(f, s * 0.068, 0.194, 0.112, s * 0.094, 0.19, 0, 0.004, 0.004, 4);
    }
    b.box(f, 0.02, 0.005, 0.006, 0, 0.192, 0.123);
  }

  // ── шлем ──
  const he = K.helmet, strap = P('#2a2c28');
  if (he) {
    const cam = he === 4 || he === 5;
    const m = [null, P('#626b3e'), P('#1e2023'), P('#8b8460'), P('#ffffff', 0), P('#ffffff', 1), P('#33383f'), P('#9a7d50')][he];
    if (cam) {      // классическая каска с полем
      b.patch(m, -PI, PI, line(0.222, 0.165, 0.12), 0.31, 0.042, 5);
      b.patch(m, -PI, PI, line(0.214, 0.155, 0.11), line(0.228, 0.171, 0.126), 0.058, 1);
      b.patch(P(he === 4 ? '#2d3a20' : '#7d6238'), -PI, PI, line(0.24, 0.195, 0.16), line(0.254, 0.21, 0.175), 0.046, 1);
    } else {        // высокий вырез у ушей, рельсы, накладки
      b.patch(m, -PI, PI, line(0.226, 0.2, 0.1), 0.31, 0.034, 6);
      const d = P(he === 2 ? '#3b3e43' : '#26282a');
      for (const s of [-1, 1]) b.box(d, 0.012, 0.022, 0.11, s * 0.118, 0.225, -0.01).box(shade(m, 0.8), 0.05, 0.006, 0.09, s * 0.045, 0.345, -0.01, 0, 0, s * -0.35);
      b.box(d, 0.042, 0.04, 0.014, 0, 0.27, 0.13, -0.35).box(shade(m, 0.75), 0.06, 0.05, 0.012, 0, 0.2, -0.144, 0.12);
    }
    if (!bal && he !== 6) for (const s of [-1, 1]) b.path(strap, [[s * 0.09, 0.19, 0.03], [s * 0.078, 0.1, 0.05], [s * 0.03, 0.032, 0.075], [0, 0.028, 0.08]], 0.006, 0.006, 4);
    if (he === 3) {
      const n = P('#202326');
      b.box(n, 0.03, 0.03, 0.05, 0, 0.302, 0.15, -0.5).box(n, 0.09, 0.028, 0.035, 0, 0.335, 0.165);
      for (const s of [-1, 1]) b.tube(n, s * 0.029, 0.335, 0.165, s * 0.029, 0.395, 0.2, 0.023, 0.021, 8).tube(P('#3ee07a'), s * 0.029, 0.394, 0.1995, s * 0.029, 0.398, 0.202, 0.016, 0.016, 8);
      b.box(n, 0.07, 0.045, 0.03, 0, 0.17, -0.155);
    }
    if (he === 6) {
      gl.on(0, 0, 0, 0, HS).patch(P('#a9d4ea'), -1.25, 1.25, 0.03, 0.235, 0.055, 5);
      b.patch(P('#15171a'), -1.3, 1.3, 0.225, 0.25, 0.058, 2).patch(P('#15171a'), -1.25, 1.25, 0.022, 0.034, 0.058, 1);
      for (const s of [-1, 1]) b.tube(P('#15171a'), s * 0.11, 0.225, 0.02, s * 0.142, 0.225, 0.02, 0.024, 0.024, 8);
    }
  }
  if (he === 7 || X.headset) {
    const c = P(he === 7 ? '#4a4f3a' : '#3c4048'), o = he ? 0.108 : 0.092;
    for (const s of [-1, 1]) b.box(c, 0.036, 0.07, 0.056, s * o, 0.165, -0.004, 0, 0, 0, 0.85).box(P('#16181a'), 0.012, 0.045, 0.036, s * (o + 0.02), 0.165, -0.004);
    if (!he) { const g = h >= 3 || h === 2 ? 0.036 : 0.014, pts = []; for (let i = 0; i <= 8; i++) { const a = i / 8 * PI; pts.push([cos(a) * (0.094 + g * 0.4), 0.19 + sin(a) * (0.122 + g), -0.004]); } b.path(P('#16181a'), pts, 0.009, 0.009, 5); }
    else b.path(P('#16181a'), [[o, 0.19, -0.02], [o * 1.03, 0.24, -0.05], [0.09, 0.26, -0.09]], 0.008, 0.008, 4);
    b.path(P('#16181a'), [[o + 0.008, 0.145, 0.015], [0.088, 0.105, 0.075], [0.04, 0.09, 0.124]], 0.005, 0.005, 4).ball(P('#0c0d0e'), 0.013, 0.01, 0.01, 0.034, 0.09, 0.126, 6, 4);
  }
  // ── кепка / фуражка ──
  if (X.cap && !he) {
    const m = P('#3c4a5c');
    b.patch(m, -PI, PI, line(0.236, 0.215, 0.18), 0.31, 0.022, 4).loft(shade(m, 0.8), [[0.232, 0.076, 0.062, 0.15], [0.242, 0.078, 0.066, 0.146]], 12).ball(shade(m, 0.7), 0.01, 0.008, 0.01, 0, 0.337, -0.008, 6, 4);
    b.box(P('#d6c9a4'), 0.034, 0.022, 0.006, 0, 0.268, 0.123, -0.2);
  }
  if (X.officerCap && !he) {
    const m = P('#5a6236'), r = P('#a02620');
    b.patch(r, -PI, PI, line(0.232, 0.222, 0.2), line(0.262, 0.252, 0.235), 0.02, 2);
    b.loft(m, [[0.255, 0.104, 0.124, -0.002], [0.305, 0.152, 0.166, 0.002], [0.325, 0.15, 0.164, -0.002], [0.342, 0.08, 0.09, -0.01]], 14).loft(r, [[0.306, 0.1545, 0.1685, 0.002], [0.313, 0.1545, 0.1685, 0.002]], 14);
    b.loft(P('#111214'), [[0.212, 0.07, 0.045, 0.142], [0.228, 0.078, 0.055, 0.126]], 12).tube(P('#e2b93c'), -0.075, 0.24, 0.125, 0.075, 0.24, 0.125, 0.005, 0.005, 4).box(P('#e2b93c'), 0.03, 0.034, 0.008, 0, 0.283, 0.148, 0.4);
  }
}

function buildBody(b, K, X) {
  const fem = !!X.female, bulk = X.bulk ? 1.16 : 1, dive = !!X.tank;
  const sh = (fem ? 0.198 : 0.226) * (X.bulk ? 1.1 : 1), tw = (fem ? 0.86 : 1) * bulk;
  const U = dive ? { top: P('#17191d'), bot: P('#17191d') } : uniformPaint(K.uniform);
  const skin = P(CUSTOM.skin[K.skin].color), V = P(VEST[K.vest]), Vd = shade(V, 0.72), Vl = shade(V, 1.35), dk = P(DARK);
  const boot = dive ? P('#17191d') : P(K.uniform === 1 || K.uniform === 6 ? '#8a6a42' : U.civil ? '#5a3c26' : '#232120'), sole = P('#121212');
  const T = () => b.on(SPINE);           // торс — координаты модели

  // торс и таз
  T().loft(U.top, [[0.93, 0.148 * tw, 0.1], [1.05, (fem ? 0.128 : 0.152) * (fem ? 1 : tw), 0.1], [1.2, 0.172 * tw, 0.116], [1.32, 0.192 * tw, 0.12], [1.4, 0.18 * tw, 0.105], [1.455, 0.1, 0.075, -0.008], [1.475, 0.062, 0.06, -0.01]], 12);
  b.on(HIPS).loft(U.bot, [[0.8, 0.12 * (fem ? 1.02 : 1), 0.09], [0.88, 0.162 * (fem ? 1.0 : tw), 0.112], [0.97, 0.15 * tw, 0.102]], 12);
  if (!dive) b.loft(P('#2a2620'), [[0.935, 0.16 * tw, 0.112], [0.972, 0.158 * tw, 0.11]], 12).box(P('#8a8d90'), 0.04, 0.032, 0.01, 0, 0.953, 0.112);
  if (U.civil) {         // куртка: воротник, молния, подол
    T().loft(shade(U.top, 0.8), [[1.42, 0.085, 0.082, -0.004], [1.49, 0.08, 0.08, -0.008]], 10).loft(U.top, [[0.87, 0.168, 0.12], [0.98, 0.16, 0.116]], 12);
    b.box(P('#d8c48a'), 0.008, 0.16, 0.006, 0, 0.96, 0.12).box(P('#ded8cc'), 0.05, 0.07, 0.02, 0, 1.45, 0.076, -0.4);
  }
  if (dive) {
    const t = P('#d8a21c');
    for (const s of [-1, 1]) T().tube(t, s * 0.16 * tw, 0.98, 0.06, s * 0.185, 1.33, 0.05, 0.009, 0.009, 4);
    b.loft(P('#2d3036'), [[1.0, 0.16, 0.112], [1.04, 0.16, 0.112]], 12).box(t, 0.04, 0.036, 0.01, 0, 1.02, 0.114);
    for (const s of [-1, 1]) b.path(P('#2d3036'), [[s * 0.1, 1.03, 0.11], [s * 0.1, 1.3, 0.132], [s * 0.09, 1.45, 0.03], [s * 0.09, 1.38, -0.13]], 0.016, 0.016, 5);
    b.tube(P('#c6ccd2'), 0, 0.99, -0.21, 0, 1.4, -0.21, 0.088, 0.088, 10).ball(P('#c6ccd2'), 0.088, 0.06, 0.088, 0, 1.4, -0.21, 10, 6).tube(t, 0, 1.1, -0.21, 0, 1.16, -0.21, 0.091, 0.091, 10);
    b.tube(P('#8a8f94'), 0, 1.44, -0.21, 0, 1.52, -0.21, 0.022).box(P('#2b2e33'), 0.09, 0.03, 0.04, 0, 1.5, -0.21).box(dk, 0.12, 0.3, 0.03, 0, 1.2, -0.125);
    b.box(P('#101113'), 0.05, 0.06, 0.02, 0.1, 1.2, 0.14).tube(P('#e6e9ea'), 0.1, 1.2, 0.148, 0.1, 1.2, 0.155, 0.018, 0.018, 8);
  } else {
    // разгрузка / плитник
    T().loft(V, [[1.06, 0.166 * tw, 0.122], [1.19, 0.182 * tw, 0.128]], 12);
    b.box(V, 0.26 * tw, 0.3, 0.05, 0, 1.235, 0.128, -0.02, 0, 0, 0.9).box(V, 0.27 * tw, 0.32, 0.05, 0, 1.235, -0.128, 0.02, 0, 0, 0.9);
    for (const s of [-1, 1]) b.path(V, [[s * 0.098, 1.35, 0.128], [s * 0.105, 1.45, 0.055], [s * 0.105, 1.45, -0.06], [s * 0.098, 1.35, -0.128]], 0.024, 0.024, 5);
    for (let i = -1; i <= 1; i++) b.box(Vd, 0.07, 0.115, 0.042, i * 0.08, 1.115, 0.168).box(dk, 0.056, 0.03, 0.026, i * 0.08, 1.178, 0.166);
    if (X.bulk) {        // тяжёлый бронежилет: воротник, пах, наплечники
      b.loft(V, [[1.42, 0.13, 0.12, 0], [1.52, 0.135, 0.128, 0.004]], 12).box(V, 0.34, 0.36, 0.07, 0, 1.23, 0.148).box(Vd, 0.3, 0.05, 0.02, 0, 1.33, 0.188);
      b.on(HIPS).box(V, 0.2, 0.22, 0.04, 0, 0.82, 0.13, 0, 0, 0, 1.1);
      for (const s of [-1, 1]) b.on(s < 0 ? ARMR : ARML, s * sh, 1.39, 0).loft(V, [[-0.17, 0.076, 0.082], [-0.02, 0.09, 0.094], [0.05, 0.05, 0.06]], 8);
    } else b.box(Vl, 0.09, 0.03, 0.008, 0.05, 1.315, 0.154).box(Vd, 0.075, 0.06, 0.02, -0.055, 1.29, 0.16);
    // пояс и кобура
    b.on(HIPS).box(Vd, 0.05, 0.08, 0.06, 0.165 * tw, 0.94, 0.02).box(Vd, 0.09, 0.08, 0.045, 0.04, 0.94, -0.125);
    if (!X.tools) b.on(LEGR, -0.095, 0.9, 0).box(dk, 0.036, 0.15, 0.07, -0.088, -0.13, 0.01).box(P('#33363b'), 0.024, 0.05, 0.034, -0.09, -0.045, -0.012, 0.3);
  }
  if (X.radio || X.headset) T().box(dk, 0.045, 0.085, 0.034, 0.125 * tw, 1.33, 0.155).tube(dk, 0.138 * tw, 1.37, 0.155, 0.145 * tw, 1.56, 0.14, 0.004, 0.003, 4).box(P('#58d66a'), 0.008, 0.006, 0.004, 0.115 * tw, 1.36, 0.174);
  if (X.tablet) T().box(dk, 0.14, 0.1, 0.016, -0.04, 1.27, 0.168, -0.15).box(P('#4fb3d9'), 0.12, 0.08, 0.004, -0.04, 1.271, 0.1775, -0.15);
  if (X.shells) {        // патроны 12-го калибра на груди
    for (let i = 0; i < 8; i++) { const x = -0.105 + i * 0.03, y = 1.25 + i * 0.012; T().tube(P('#c8281e'), x, y, 0.168, x, y + 0.05, 0.166, 0.0125).tube(P(BRASS), x, y - 0.016, 0.169, x, y, 0.168, 0.013); }
  }
  if (X.flashlight) T().tube(dk, 0.12, 1.36, 0.12, 0.12, 1.36, 0.2, 0.016, 0.02, 7).tube(P('#fff3b0'), 0.12, 1.36, 0.2, 0.12, 1.36, 0.205, 0.017, 0.017, 7);
  if (X.med) {           // аптечка и бинты
    T().box(P('#c4261f'), 0.12, 0.09, 0.05, 0.05, 1.29, 0.165).box(P('#f4f4f0'), 0.05, 0.016, 0.004, 0.05, 1.29, 0.192).box(P('#f4f4f0'), 0.016, 0.05, 0.004, 0.05, 1.29, 0.192);
    b.on(HIPS).box(P('#c4261f'), 0.07, 0.13, 0.13, -0.19, 0.9, -0.02).tube(P('#ece8da'), 0.12, 0.94, 0.13, 0.16, 0.94, 0.11, 0.028, 0.028, 8);
  }
  if (X.tools) {         // сумка с инструментами через плечо
    const c = P('#8a5a2c');
    b.on(HIPS).box(c, 0.12, 0.2, 0.26, 0.225, 0.8, -0.02).box(shade(c, 0.7), 0.13, 0.07, 0.27, 0.225, 0.875, -0.02).box(P('#d8c48a'), 0.006, 0.03, 0.05, 0.292, 0.85, -0.02);
    b.tube(P('#c8362a'), 0.21, 0.9, 0.06, 0.22, 1.0, 0.08, 0.014).tube(P('#b9c0c6'), 0.23, 0.9, -0.05, 0.24, 1.02, -0.06, 0.009).box(P('#b9c0c6'), 0.04, 0.03, 0.014, 0.24, 1.025, -0.06).tube(P('#e0b02a'), 0.22, 0.9, -0.11, 0.21, 0.98, -0.13, 0.012);
    T().path(shade(c, 0.6), [[0.2, 0.97, 0.05], [0.1, 1.12, 0.185], [-0.06, 1.34, 0.16], [-0.12, 1.46, 0.02], [-0.03, 1.32, -0.16], [0.17, 0.99, -0.12]], 0.014, 0.014, 4);
  }

  // рюкзак
  const bp = dive ? 0 : K.backpack, bc = K.uniform === 4 || K.uniform === 2 ? P('#3b3f45') : K.uniform === 3 ? P('#c9cfd3') : K.uniform === 1 || K.uniform === 6 ? P('#a08152') : P('#5c5a38'), bcd = shade(bc, 0.7);
  T();
  if (bp === 1) b.box(bc, 0.21, 0.27, 0.09, 0, 1.24, -0.195, 0, 0, 0, 0.85).box(bcd, 0.14, 0.1, 0.03, 0, 1.18, -0.25);
  if (bp === 2) b.box(bc, 0.3, 0.42, 0.15, 0, 1.22, -0.225, 0, 0, 0, 0.88).box(bcd, 0.23, 0.17, 0.06, 0, 1.12, -0.32).box(bcd, 0.2, 0.09, 0.04, 0, 1.31, -0.3).box(bcd, 0.04, 0.24, 0.1, 0.165, 1.14, -0.22).box(bcd, 0.04, 0.24, 0.1, -0.165, 1.14, -0.22);
  if (bp === 3) {
    b.box(bc, 0.38, 0.62, 0.22, 0, 1.24, -0.265, 0, 0, 0, 0.9).box(bcd, 0.36, 0.1, 0.24, 0, 1.58, -0.265).box(bcd, 0.27, 0.26, 0.08, 0, 1.1, -0.405);
    for (const s of [-1, 1]) b.box(bcd, 0.07, 0.34, 0.15, s * 0.215, 1.12, -0.26).box(dk, 0.02, 0.6, 0.012, s * 0.09, 1.27, -0.38);
    b.tube(P('#7d8450'), -0.24, 0.9, -0.29, 0.24, 0.9, -0.29, 0.075, 0.075, 9).tube(P('#3f7a86'), -0.2, 1.68, -0.265, 0.2, 1.68, -0.265, 0.055, 0.055, 8);
  }
  if (bp) for (const s of [-1, 1]) b.path(bcd, [[s * 0.12, 1.4, -0.14], [s * 0.128, 1.47, -0.03], [s * 0.128, 1.42, 0.09], [s * 0.14, 1.25, 0.15], [s * 0.18 * tw, 1.1, 0.06], [s * 0.15, 1.08, -0.13]], 0.018, 0.014, 4);
  if (X.rockets) for (const s of [-1, 0, 1]) b.tube(P('#6b5230'), s * 0.09, 1.5, -0.3, s * 0.1, 1.74, -0.3, 0.014).tube(P('#4e5c30'), s * 0.1, 1.74, -0.3, s * 0.103, 1.8, -0.3, 0.02, 0.043, 8).tube(P('#4e5c30'), s * 0.103, 1.8, -0.3, s * 0.11, 1.95, -0.3, 0.043, 0.006, 8);

  // руки
  const gi = dive ? 1 : K.gloves, gm = gi ? P(GLOVE[gi]) : skin, fing = gi === 4 ? skin : gm, aw = (fem ? 0.86 : 1) * bulk;
  for (const s of [-1, 1]) {
    b.on(s < 0 ? ARMR : ARML, s * sh, 1.39, 0);
    b.loft(U.top, [[-0.29, 0.043 * aw, 0.047 * aw], [-0.14, 0.054 * aw, 0.058 * aw], [-0.02, 0.062 * aw, 0.068 * aw], [0.045, 0.036, 0.045, 0, -s * 0.012]], 9);
    if (U.civil) b.box(shade(U.top, 0.8), 0.012, 0.05, 0.06, s * 0.055, -0.2, 0);
    else if (!dive) b.box(shade(V, s < 0 ? 1.2 : 0.9), 0.012, 0.055, 0.055, s * 0.057 * aw, -0.09, 0);
    if (X.armband && s > 0) b.loft(P('#d3201a'), [[-0.2, 0.06, 0.064], [-0.1, 0.066, 0.07]], 9).box(P('#ffffff'), 0.006, 0.05, 0.016, 0.066, -0.15, 0).box(P('#ffffff'), 0.006, 0.016, 0.05, 0.066, -0.15, 0);
    b.on(s < 0 ? FORER : FOREL, s * sh, 1.39 - L1A, 0);
    b.loft(U.top, [[-0.225, 0.034 * aw, 0.036 * aw], [-0.1, 0.045 * aw, 0.049 * aw], [0.02, 0.042 * aw, 0.046 * aw]], 9);
    b.loft(gi ? shade(gm, 0.75) : U.civil ? shade(U.top, 0.75) : skin, [[-0.255, 0.029, 0.031], [-0.215, gi ? 0.039 : 0.031, gi ? 0.041 : 0.033]], 8);
    b.box(gm, 0.038, 0.075, 0.075, 0, -0.29, 0.002, 0, 0, 0, 0.9).box(fing, 0.036, 0.05, 0.068, -s * 0.004, -0.345, 0.004, 0, 0, s * -0.25).box(fing, 0.024, 0.055, 0.024, -s * 0.012, -0.29, 0.046, -0.45);
    if (gi && gi !== 4) b.box(shade(gm, 1.7), 0.01, 0.022, 0.06, s * 0.021, -0.272, 0.002);
  }

  // ноги
  const lw = (fem ? 0.92 : 1) * (X.bulk ? 1.12 : 1);
  for (const s of [-1, 1]) {
    const x = s * 0.095; b.on(s < 0 ? LEGR : LEGL, x, 0.9, 0);
    b.loft(U.bot, [[-0.43, 0.055 * lw, 0.06 * lw], [-0.22, 0.072 * lw, 0.08 * lw], [-0.03, 0.084 * lw, 0.096 * lw], [0.03, 0.07 * lw, 0.085 * lw]], 9);
    if (!dive && !U.civil) b.box(shade(U.bot, 0.82), 0.024, 0.13, 0.1, s * 0.074 * lw, -0.23, 0.0);
    b.on(s < 0 ? SHINR : SHINL, x, 0.9 - L1L, 0);
    b.loft(U.bot, [[-0.3, 0.046 * lw, 0.052 * lw], [-0.12, 0.057 * lw, 0.066 * lw, -0.006], [0.03, 0.054 * lw, 0.06 * lw]], 9);
    b.loft(boot, [[-0.41, 0.046, 0.054], [-0.24, 0.05, 0.057]], 9);
    if (K.knee && !dive) b.loft(dk, [[-0.075, 0.034, 0.018, 0.06], [-0.03, 0.054, 0.028, 0.066], [0.045, 0.052, 0.028, 0.066], [0.085, 0.034, 0.018, 0.058]], 9).loft(P('#4a4e54'), [[-0.03, 0.034, 0.012, 0.09], [0.045, 0.034, 0.012, 0.09]], 8).loft(dk, [[-0.075, 0.06 * lw, 0.07 * lw], [-0.055, 0.06 * lw, 0.07 * lw]], 9);
    b.on(s < 0 ? FOOTR : FOOTL, x, ANK, 0);
    if (dive) b.loft(boot, [[-0.09, 0.045, 0.1, 0.03], [-0.02, 0.045, 0.07, 0.01], [0.02, 0.04, 0.05, 0]], 9).box(P('#d8a21c'), 0.15, 0.014, 0.3, s * 0.02, -0.075, 0.24, 0.05, s * 0.12).box(P('#17191d'), 0.09, 0.05, 0.1, 0, -0.06, 0.06);
    else b.loft(boot, [[-0.075, 0.048, 0.125, 0.04], [-0.035, 0.046, 0.115, 0.034], [0.005, 0.045, 0.065, 0.002], [0.03, 0.043, 0.052, 0]], 10).loft(sole, [[-0.09, 0.05, 0.13, 0.04], [-0.07, 0.051, 0.13, 0.04]], 10);
  }

  // маскировочная сеть: лоскуты на каске, плечах и спине
  if (X.net) {
    const r = rng(91), cs = ['#4a5a2c', '#6a6a36', '#33431f', '#7d6f42', '#5a4a2a'].map(c => P(c));
    b.on(SPINE).loft(P('#3c4826'), [[1.12, 0.21, 0.06, -0.14], [1.3, 0.215, 0.1, -0.08], [1.42, 0.19, 0.125, -0.02], [1.475, 0.1, 0.1, -0.01]], 12);
    for (let i = 0; i < 46; i++) {
      const f = lerp(1.1, 2 * PI - 1.1, r()), t = r(), y = lerp(1.0, 1.46, t), w = lerp(0.225, 0.14, t * t);
      b.box(cs[r() * 5 | 0], 0.03 + r() * 0.035, 0.07 + r() * 0.09, 0.008, sin(f) * w, y, cos(f) * lerp(0.2, 0.13, t) - 0.02, -0.25 * cos(f) + (r() - 0.5) * 0.5, f, (r() - 0.5) * 1.2);
    }
    b.on(HEADB, 0, NECK, 0, HS);
    for (let i = 0; i < 40; i++) {
      const f = r() * 2 * PI, front = cos(f) > 0.3, y = lerp(front ? 0.235 : 0.1, 0.31, r()), a = headPt(f, y, K.helmet ? 0.056 : 0.03), k = ss(0.24, 0.31, y);
      b.box(cs[r() * 5 | 0], 0.022 + r() * 0.03, 0.045 + r() * 0.045, 0.007, a[0], a[1], a[2], -k * 1.2 * cos(f), f, (r() - 0.5) * 1.6);
    }
  }
  // баллистический щит (начало координат кости — ручка)
  if (X.shield) {
    const m = P('#24272b'), e = P('#4a4f56');
    b.on(SHIELD, 0, 1.05, 0.45);
    b.box(m, 0.34, 1.12, 0.03, 0, 0, 0.05).box(m, 0.13, 1.12, 0.03, 0.222, 0, 0.032, 0, 0.3).box(m, 0.13, 1.12, 0.03, -0.222, 0, 0.032, 0, -0.3);
    b.box(e, 0.36, 0.03, 0.04, 0, 0.56, 0.05).box(e, 0.36, 0.03, 0.04, 0, -0.56, 0.05).box(e, 0.32, 0.17, 0.034, 0, 0.36, 0.052).box(P('#8fc3da'), 0.28, 0.13, 0.04, 0, 0.36, 0.052);
    b.box(P('#c9cdd0'), 0.3, 0.07, 0.034, 0, 0.12, 0.051).box(P('#a02620'), 0.3, 0.02, 0.035, 0, 0.06, 0.051).tube(dk, -0.06, 0, 0, 0.06, 0, 0, 0.014).box(dk, 0.02, 0.03, 0.05, 0.06, 0, 0.02).box(dk, 0.02, 0.03, 0.05, -0.06, 0, 0.02);
  }
  return sh;
}

// ── кинематика: всё на общих временных векторах, без аллокаций ──
const DOWN = new THREE.Vector3(0, -1, 0);
const _d = new THREE.Vector3(), _pl = new THREE.Vector3(), _u = new THREE.Vector3(), _f = new THREE.Vector3(), _t = new THREE.Vector3(), _s = new THREE.Vector3(), _o = new THREE.Vector3();
const _qu = new THREE.Quaternion(), _ql = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _qs = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
const _E = new THREE.Euler();
const qE = (q, x, y, z, ord = 'XYZ') => q.setFromEuler(_E.set(x, y, z, ord));
// Двухзвенная IK: сустав в S, цель T (в системе родителя верхней кости), pole — куда смотрит локоть/колено.
function ik(up, lo, l1, l2, S, T, px, py, pz) {
  _d.subVectors(T, S); let dist = _d.length(); if (dist < 1e-4) return; _d.multiplyScalar(1 / dist);
  dist = clamp(dist, abs(l1 - l2) + 0.02, l1 + l2 - 0.002);
  _pl.set(px, py, pz); _pl.addScaledVector(_d, -_pl.dot(_d)).normalize();
  const ca = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1), sa = sqrt(1 - ca * ca);
  _u.copy(_d).multiplyScalar(ca).addScaledVector(_pl, sa);
  _f.copy(_d).multiplyScalar(dist).addScaledVector(_u, -l1).normalize();
  up.setFromUnitVectors(DOWN, _u);
  _f.applyQuaternion(_qi.copy(up).conjugate()); lo.setFromUnitVectors(DOWN, _f);
}

/** Человек. extras см. ARCHITECTURE.md; дополнительно: bulk, radio, tablet, shells, flashlight, med, rockets. */
export function buildCharacter(look, extras) {
  const K = normLook(look), X = extras || {}, b = new Bld(), gl = new Bld();
  const sh = buildBody(b, K, X); buildHead(b, gl, K, X);
  const defs = [['hips', null, 0, HIP, 0], ['spine', 0, 0, 0.97, 0], ['head', 1, 0, NECK, 0],
    ['armR', 1, -sh, 1.39, 0], ['foreR', 3, -sh, 1.39 - L1A, 0], ['armL', 1, sh, 1.39, 0], ['foreL', 5, sh, 1.39 - L1A, 0],
    ['legR', 0, -0.095, 0.9, 0], ['shinR', 7, -0.095, 0.9 - L1L, 0], ['footR', 8, -0.095, ANK, 0],
    ['legL', 0, 0.095, 0.9, 0], ['shinL', 10, 0.095, 0.9 - L1L, 0], ['footL', 11, 0.095, ANK, 0], ['shield', 1, 0, 1.05, 0.45]];
  const rig = makeRig(defs, b, 2.3, 0.9), B = rig.bones;
  let glassGeo = null;
  if (gl.b.length) { glassGeo = gl.geometry(false); const g = new THREE.Mesh(glassGeo, matGlass()); g.renderOrder = 2; B.head.add(g); }
  const scale = (X.scale || 1) * (X.female ? 0.95 : 1); rig.inner.scale.setScalar(scale);
  const hold = new THREE.Group(); hold.name = 'hold'; B.spine.add(hold);
  const SR = B.armR.position, SL = B.armL.position, LR = B.legR.position, LL = B.legL.position, PIV = CHEST - 0.97;
  const backD = (X.tank ? 0.3 : [0.15, 0.24, 0.33, 0.43][K.backpack]) + 0.01;
  const rv = Math.random, side = rv() < 0.5 ? -1 : 1, twist = rv() < 0.4 && !X.shield && K.backpack < 2 && !X.tank ? 0.4 * side : 0.1 * side, bend = rv() * 0.7, spread = rv() * 0.6;
  let gun = null, kind = 'none', ph = rv(), T0 = rv() * 10, aim = 0, cr = 0, fall = 0, car = 0, down = 0, armK = 0, still = false, alive = true, lk = 0;

  const char = {
    group: rig.group, bones: B, gunKind: 'none', height: 1.8 * scale,
    setGun(k) {
      if (gun) hold.remove(gun);
      gun = makeGun(k); kind = gun.userData.kind; char.gunKind = kind; char.gun = gun; hold.add(gun); still = false;
    },
    /** Мировая точка дульного среза (после update и updateMatrixWorld). */
    muzzle(out) { hold.updateWorldMatrix(true, false); return out.copy(gun.userData.muzzle).applyMatrix4(hold.matrixWorld); },
    update(dt, s) {
      const lying = !!(s.dead || s.downed || s.carried), carried = !!s.carried, isDown = !!s.downed && !s.dead && !carried;
      if (still && s.dead && !carried) return;                 // тело улеглось — не считаем
      still = false;
      const sp = lying ? 0 : (s.speed || 0) / scale, as = abs(sp), run = ss(2.2, 5.5, as), mv = clamp(as / 0.6, 0, 1);
      const k = 1 - Math.exp(-dt * 11);
      T0 += dt; aim += ((s.aiming && !lying ? 1 : 0) - aim) * k; cr += ((s.crouch && !lying ? 1 : 0) - cr) * k;
      car += ((carried ? 1 : 0) - car) * k; down += ((isDown ? 1 : 0) - down) * k * 0.5;
      fall = carried ? 1 : clamp(fall + (lying ? dt / 0.75 : -dt / 0.9), 0, 1);
      armK += ((kind !== 'none' && !lying ? 1 : 0) - armK) * (lying ? k * 0.6 : k);
      const e = lying ? (fall < 0.8 ? (fall / 0.8) ** 2.2 : 1 - 0.05 * sin((fall - 0.8) / 0.2 * PI)) : ss(0, 1, fall);
      const limp = s.limp && !lying ? 1 : 0; lk += (limp - lk) * k;

      // шаг: фаза привязана к пройденному пути, поэтому опорная нога не скользит
      const D = lerp(1.15, 2.5, run) * lerp(1, 0.72, cr) * lerp(1, 0.7, lk), duty = lerp(0.6, 0.42, run);
      ph += sp * dt / D; ph -= Math.floor(ph);
      const half = min(D * duty / 2, 0.42) * mv, w = ph * PI * 2;
      const breathe = sin(T0 * 1.7) * 0.004 * (1 - mv);
      const limpDip = lk * mv * 0.05 * max(0, sin(w));
      let hy = HIP - 0.012 - cr * 0.44 - mv * lerp(0.02, 0.07, run) * (1 - cr * 0.5) + mv * cos(w * 2) * lerp(0.014, 0.035, run) - limpDip + breathe;
      const ly = lerp(backD + abs(twist) * 0.05, 0.86, car), buckle = sin(min(e, 1) * PI) * 0.1;
      B.hips.position.set(mv * sin(w) * 0.018 * (1 - e), lerp(hy, ly, e) - buckle, lerp(cr * -0.03, car > 0.5 ? -0.05 : -0.2, e));
      qE(B.hips.quaternion, -PI / 2 * e, twist * e * (1 - car), 0);

      // корпус: стойка вполоборота при прицеливании, наклон при беге и приседе
      const long = kind !== 'pistol' && kind !== 'none' && !X.shield, pitch = clamp(s.pitch || 0, -1.1, 1.1) * (1 - e);
      const lean = (1 - e) * (0.03 + run * 0.17 + cr * 0.34 + aim * 0.05 - pitch * 0.35 + lk * 0.1), tw = (1 - e) * (-(long ? 0.38 : 0.05) * aim - (1 - aim) * mv * cos(w) * 0.1);
      qE(_qs, lean + e * down * 0.12, tw, (1 - e) * (lk * mv * -0.09 * sin(w) - lk * 0.05), 'YXZ'); B.spine.quaternion.copy(_qs);
      _qi.copy(_qs).conjugate();
      // голова смотрит вперёд независимо от корпуса
      qE(_qa, -pitch + aim * 0.05, 0, aim * (long ? -0.14 : 0) + (1 - aim) * mv * sin(w) * 0.02); _qa.premultiply(_qi);
      qE(_qb, lerp(lerp(0.05, -0.4, car), 0.42, down), side * 0.55 * (1 - down), 0); B.head.quaternion.slerpQuaternions(_qa, _qb, min(e, 1));

      // оружие: поза в системе таза, затем перевод в систему корпуса
      const ps = X.shield ? POSE_SHIELD : POSE[kind] || POSE.rifle, R = ps.ready, A = ps.aim;
      const dn = min(e, 1), bob = mv * (1 - e) * (1 - aim * 0.7);
      _o.set(lerp(lerp(R[0], A[0], aim), -0.12, dn), lerp(lerp(R[1], A[1], aim), -0.24, dn) + bob * sin(w * 2) * lerp(0.006, 0.022, run) + breathe, lerp(lerp(R[2], A[2], aim), X.shield ? 0.33 : 0.22, dn));
      qE(_qa, lerp(lerp(R[3], A[3], aim), -0.55, dn) - pitch * aim, lerp(lerp(R[4], A[4], aim), 1.5, dn) + bob * cos(w) * 0.07 * (0.4 + run), 0, 'YXZ');
      if (aim > 0.01 && pitch) { _t.set(1, 0, 0); _qb.setFromAxisAngle(_t, -pitch * aim); _o.applyQuaternion(_qb); }
      _o.applyQuaternion(_qi); hold.position.set(_o.x, _o.y + PIV, _o.z); hold.quaternion.copy(_qa).premultiply(_qi);
      if (X.shield) {
        _t.set(lerp(0.1, 0.02, e), lerp(-0.36 - cr * -0.12, -0.3, e), lerp(0.4, 0.22, e)).applyQuaternion(_qi);
        B.shield.position.set(_t.x, _t.y + PIV, _t.z); B.shield.quaternion.copy(_qi);
      }

      // руки: IK к оружию, смешанная со свободной позой
      const sw = cos(w) * mv * lerp(0.42, 0.95, run), eb = lerp(0.18, 1.35, run) * mv + 0.12;
      const bodyArm = e * (1 - car);
      // свободная поза: правая
      qE(_qa, lerp(sw, lerp(0.12, 0.95, car), e), 0, lerp(-0.12, lerp(-0.75 - spread, -0.15, car), e));
      qE(_qb, lerp(-eb, -0.12, e), 0, -0.5 * spread * bodyArm);
      if (kind !== 'none' && armK > 0.001) {
        _t.set(0, -0.015, -0.005).applyQuaternion(hold.quaternion).add(hold.position); ik(_qu, _ql, L1A, L2A, SR, _t, -0.75, -1, -0.35);
        B.armR.quaternion.slerpQuaternions(_qa, _qu, armK); B.foreR.quaternion.slerpQuaternions(_qb, _ql, armK);
      } else { B.armR.quaternion.copy(_qa); B.foreR.quaternion.copy(_qb); }
      if (down > 0.01) {            // раненый зажимает рану на животе
        _t.set(-0.03, 0.16, 0.2); ik(_qu, _ql, L1A, L2A, SR, _t, -1, -0.5, 0.1);
        B.armR.quaternion.slerp(_qu, min(1, down * 1.2) * min(e, 1)); B.foreR.quaternion.slerp(_ql, min(1, down * 1.2) * min(e, 1));
      }
      // левая
      qE(_qa, lerp(-sw, lerp(0.05, 0.7, car), e), 0, lerp(0.12, lerp(0.95 - spread * 0.5, 0.2, car), e));
      qE(_qb, lerp(-eb, lerp(-0.12, -0.2, car), e), 0, (0.6 - spread) * 0.9 * bodyArm);
      const wl = X.shield ? 1 - e : armK;
      if (wl > 0.001 && (kind !== 'none' || X.shield)) {
        if (X.shield) _t.set(0, 0, -0.01).applyQuaternion(B.shield.quaternion).add(B.shield.position);
        else _t.copy(gun.userData.fore).applyQuaternion(hold.quaternion).add(hold.position);
        ik(_qu, _ql, L1A, L2A, SL, _t, 0.55, -1, -0.1);
        B.armL.quaternion.slerpQuaternions(_qa, _qu, wl); B.foreL.quaternion.slerpQuaternions(_qb, _ql, wl);
      } else { B.armL.quaternion.copy(_qa); B.foreL.quaternion.copy(_qb); }

      // ноги
      const base = max(aim * 0.7, cr) * (1 - mv);
      leg(B.legR, B.shinR, B.footR, LR, ph, duty, half * (1 - lk * 0.45), run, -0.105 - base * 0.035, base * lerp(-0.13, -0.27, cr), hy, e, lk, -1);
      leg(B.legL, B.shinL, B.footL, LL, (ph + 0.5) % 1, duty, half, run, 0.105 + base * 0.035, base * lerp(0.13, 0.17, cr), hy, e, 0, 1);
      if (s.dead && !carried && fall >= 1 && car < 0.01 && armK < 0.01 && down < 0.01 && aim < 0.01) still = true;
    },
    dispose() { rig.free(); if (glassGeo) glassGeo.dispose(); },
  };
  function leg(up, lo, ft, S, p, duty, half, run, x, zr, hy, e, lame, sd) {
    let z, y = 0, toe = 0;
    if (p < duty) { const u = p / duty; z = lerp(half, -half, u); toe = half > 0.05 ? ss(0.7, 1, u) * 0.5 * half / 0.4 : 0; y = toe * 0.1; }
    else { const v = (p - duty) / (1 - duty); z = lerp(-half, half, ss(0, 1, v)); y = sin(v * PI) * half * lerp(0.28, 0.62, run) * (1 - lame * 0.7); toe = (1 - v) * lerp(0.5, 1.1, run) * half / 0.4 - 0.2 * v * half / 0.4; }
    _s.copy(S); _t.set(x, ANK + y - hy, z + zr);
    ik(_qu, _ql, L1L, L2L, _s, _t, sd * 0.12, 0.05, 1);
    // поза лежа: одна нога согнута
    const bnd = (sd === side ? bend : 0.12) * (1 - car);
    qE(_qa, -bnd - 0.02 + car * 0.1, 0, sd * (0.1 + spread * 0.2) * (1 - car * 0.7)); qE(_qb, bnd * 1.85 + 0.04, 0, 0);
    const ee = min(e, 1);
    up.quaternion.slerpQuaternions(_qu, _qa, ee); lo.quaternion.slerpQuaternions(_ql, _qb, ee);
    _qa.multiplyQuaternions(_qu, _ql).conjugate(); qE(_qb, toe, sd * 0.12, 0); _qa.multiply(_qb);
    qE(_qb, 0.45, sd * 0.4, 0); ft.quaternion.slerpQuaternions(_qa, _qb, ee);
  }
  char.setGun('none');
  char.update(0, REST);
  return char;
}
const REST = { speed: 0, aiming: false, crouch: false, dead: false, downed: false, limp: false, carried: false };

// ───────────────────────────── собака ─────────────────────────────
export function buildDog() {
  const b = new Bld(), tan = P('#b07a42'), blk = P('#211c19'), mid = P('#6b4a2c'), dk = P('#111010');
  // тело (вдоль Z): сечения по Z собираем трубками
  const seg = (m, z0, y0, r0, z1, y1, r1, x = 0) => b.tube(m, x, y0, z0, x, y1, z1, r0, r1, 8);
  b.on(0); seg(tan, -0.36, 0.47, 0.085, -0.18, 0.49, 0.115); seg(tan, -0.18, 0.49, 0.115, 0.12, 0.485, 0.14); seg(tan, 0.12, 0.485, 0.14, 0.3, 0.52, 0.1);
  b.box(blk, 0.17, 0.09, 0.42, 0, 0.575, -0.06, 0.02, 0, 0, 0.7).box(blk, 0.255, 0.12, 0.26, 0, 0.53, -0.04, 0, 0, 0, 0.75);   // чепрак
  b.tube(P('#7a1f1a'), 0, 0.56, 0.27, 0, 0.6, 0.31, 0.088, 0.082, 8).box(P('#d8c14a'), 0.03, 0.035, 0.008, 0, 0.5, 0.335);
  b.on(1); seg(mid, 0.26, 0.55, 0.095, 0.4, 0.7, 0.072);                                        // шея
  b.box(tan, 0.13, 0.115, 0.15, 0, 0.725, 0.44, 0.1).box(blk, 0.1, 0.03, 0.14, 0, 0.785, 0.43, 0.1).box(blk, 0.07, 0.065, 0.15, 0, 0.705, 0.57, 0.08, 0, 0, 0.8).box(tan, 0.06, 0.022, 0.12, 0, 0.665, 0.55, 0.12).box(dk, 0.034, 0.026, 0.02, 0, 0.73, 0.648);
  for (const s of [-1, 1]) b.box(blk, 0.045, 0.11, 0.022, s * 0.046, 0.83, 0.41, -0.1, 0, s * -0.12, 0.2).box(P('#e8b23a'), 0.014, 0.014, 0.01, s * 0.036, 0.742, 0.513).box(dk, 0.007, 0.01, 0.011, s * 0.036, 0.742, 0.5145);
  b.box(P('#c8505a'), 0.032, 0.008, 0.05, 0, 0.652, 0.6, 0.35);
  b.on(2).path(mid, [[0, 0.5, -0.34], [0, 0.42, -0.47], [0, 0.3, -0.54], [0, 0.24, -0.6]], 0.036, 0.024, 6).tube(blk, 0, 0.25, -0.59, 0, 0.2, -0.66, 0.026, 0.006, 6);
  const legs = [[-1, 0.21], [1, 0.21], [-1, -0.27], [1, -0.27]];
  legs.forEach(([s, z], i) => {
    const x = s * 0.075, front = i < 2;
    b.on(3 + i * 2); if (front) b.tube(tan, x, 0.5, z, x, 0.26, z - 0.01, 0.055, 0.032, 6); else b.tube(tan, x, 0.52, z, x, 0.28, z + 0.02, 0.078, 0.036, 6);
    b.on(4 + i * 2).tube(tan, x, 0.28, z + (front ? -0.01 : 0.02), x, 0.04, z + (front ? 0 : -0.04), 0.031, 0.023, 6).box(mid, 0.052, 0.04, 0.085, x, 0.02, z + (front ? 0.02 : -0.02));
  });
  const defs = [['body', null, 0, 0.5, 0], ['head', 0, 0, 0.58, 0.28], ['tail', 0, 0, 0.5, -0.34]];
  legs.forEach(([s, z], i) => { const x = s * 0.075, d = defs.length; defs.push(['leg' + i, 0, x, 0.48, z], ['low' + i, d, x, 0.27, z + (i < 2 ? -0.01 : 0.02)]); });
  const rig = makeRig(defs, b, 1.2, 0.4), B = rig.bones, U = [B.leg0, B.leg1, B.leg2, B.leg3], W = [B.low0, B.low1, B.low2, B.low3];
  let ph = Math.random(), t = Math.random() * 9, fall = 0, still = false; const sd = Math.random() < 0.5 ? -1 : 1;
  const char = {
    group: rig.group, bones: B, height: 0.7, gunKind: 'none', setGun() {}, muzzle(o) { return o.setFromMatrixPosition(B.head.matrixWorld); },
    update(dt, s) {
      const dead = !!(s.dead || s.downed || s.carried); if (still && dead) return; still = false;
      const v = dead ? 0 : s.speed || 0, a = abs(v), mv = clamp(a / 0.7, 0, 1), gal = ss(3, 5.5, a);
      t += dt; ph = (ph + v * dt / lerp(0.75, 1.9, gal) + 1) % 1; fall = clamp(fall + (dead ? dt / 0.5 : -dt), 0, 1); const e = fall * fall, w = ph * PI * 2;
      B.body.position.set(0, lerp(0.5 - (s.crouch ? 0.12 : 0) + mv * sin(w * (gal > 0.5 ? 1 : 2)) * lerp(0.012, 0.06, gal), s.carried ? 0.8 : 0.13, e), 0);
      qE(B.body.quaternion, gal * sin(w + 0.9) * 0.16 * (1 - e), 0, sd * PI / 2 * 0.97 * e);
      qE(B.head.quaternion, lerp(gal * (0.35 - sin(w + 0.9) * 0.16) + sin(t * 1.3) * 0.05 * (1 - mv) + (s.aiming ? 0.15 : 0), 0.35, e), sin(t * 0.7) * 0.3 * (1 - mv) * (1 - e), 0);
      qE(B.tail.quaternion, lerp(gal * 1.0 + mv * 0.25, -0.1, e), sin(t * (mv > 0.1 ? 6 : 3)) * 0.18 * (1 - e), 0);
      for (let i = 0; i < 4; i++) {
        const trot = (i === 0 || i === 3) ? 0 : PI, g = (i < 2 ? 0 : PI * 0.9) + (i & 1) * 0.55, f = w + lerp(trot, g, gal > 0.5 ? 1 : 0);
        const c = sin(f) * lerp(0.42, 0.85, gal) * mv, kn = max(0, cos(f)) * lerp(0.6, 1.25, gal) * mv, cr = s.crouch ? 0.6 : 0;
        qE(U[i].quaternion, lerp(-c + (i < 2 ? cr : -cr), i < 2 ? -0.35 : 0.3 + i * 0.05, e), 0, 0);
        qE(W[i].quaternion, lerp((i < 2 ? 1 : 0.75) * kn + (i < 2 ? -cr * 1.7 : cr * 1.7), i < 2 ? 0.5 : -0.25, e), 0, 0);
      }
      still = dead && fall >= 1 && !s.carried;
    },
    dispose() { rig.free(); },
  };
  char.update(0, REST); return char;
}

// ───────────────────────────── аква-дрон ─────────────────────────────
export function buildDrone() {
  const b = new Bld(), hull = P('#8f9aa3'), dk = P('#23272c'), or = P('#e0701e'), C = 0.27;
  b.on(0).loft(hull, [[C - 0.1, 0.09, 0.14], [C - 0.03, 0.15, 0.22], [C + 0.04, 0.15, 0.22], [C + 0.1, 0.08, 0.14]], 12).loft(or, [[C - 0.012, 0.156, 0.227], [C + 0.018, 0.156, 0.227]], 12);
  b.box(dk, 0.07, 0.05, 0.16, 0, C + 0.11, -0.03, 0, 0, 0, 0.8).tube(dk, 0.03, C + 0.12, -0.08, 0.04, C + 0.27, -0.12, 0.004, 0.003, 4).ball(P('#ff3020'), 0.012, 0.012, 0.012, 0.04, C + 0.27, -0.12, 6, 4);
  b.ball(dk, 0.085, 0.085, 0.07, 0, C, 0.2, 10, 7).tube(P('#c8d2d9'), 0, C, 0.25, 0, C, 0.272, 0.058, 0.052, 10).tube(P('#ff2a1a'), 0, C, 0.268, 0, C, 0.284, 0.038, 0.03, 10).tube(P('#ffd0c0'), 0.01, C + 0.01, 0.283, 0.01, C + 0.01, 0.288, 0.01);
  b.tube(dk, 0.07, C - 0.09, 0.05, 0.07, C - 0.09, 0.27, 0.014).tube(P('#58e0ff'), 0.07, C - 0.09, 0.27, 0.07, C - 0.09, 0.276, 0.01);           // лазер
  for (const s of [-1, 1]) b.path(dk, [[s * 0.09, C - 0.08, 0.1], [s * 0.13, 0.03, 0.1], [s * 0.13, 0.015, -0.12], [s * 0.09, C - 0.08, -0.12]], 0.009, 0.009, 5);
  const defs = [['body', null, 0, C, 0]]; let i = 0;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * 0.27, z = sz * 0.24, y = C + 0.09;
    b.on(0).tube(hull, sx * 0.1, C + 0.02, sz * 0.1, x, C + 0.05, z, 0.02, 0.015).tube(dk, x, C + 0.02, z, x, y - 0.005, z, 0.026, 0.022, 8);
    for (let k = 0; k < 10; k++) { const a = k * PI / 5, c = a + PI / 5; b.tube(or, x + cos(a) * 0.135, y, z + sin(a) * 0.135, x + cos(c) * 0.135, y, z + sin(c) * 0.135, 0.007, 0.007, 4); }
    b.on(++i).box(dk, 0.24, 0.006, 0.03, x, y + 0.006, z, 0.15).box(dk, 0.03, 0.006, 0.24, x, y + 0.006, z, 0, 0, 0.15).ball(P('#c8d2d9'), 0.016, 0.014, 0.016, x, y + 0.01, z, 6, 4);
    defs.push(['prop' + i, 0, x, y, z]);
  }
  const rig = makeRig(defs, b, 0.75, 0.3), B = rig.bones, pr = [B.prop1, B.prop2, B.prop3, B.prop4];
  let t = Math.random() * 9, fall = 0, tilt = 0, vy = 0, y = 0, spin = 38, a = 0; const sd = Math.random() < 0.5 ? -1 : 1;
  return {
    group: rig.group, bones: B, height: 0.5, gunKind: 'none', setGun() {}, muzzle(o) { B.body.updateWorldMatrix(true, false); return o.set(0.07, -0.09, 0.28).applyMatrix4(B.body.matrixWorld); },
    // s.drop — высота над землёй/водой (м): после смерти корпус сам упадёт на столько. По умолчанию 0 (падение ведёт ai через pos.y).
    update(dt, s) {
      const dead = !!(s.dead || s.downed); t += dt;
      spin += ((dead ? 0 : 38) - spin) * min(1, dt * (dead ? 1.4 : 4)); a = (a + spin * dt) % (PI * 2);
      for (let i = 0; i < 4; i++) pr[i].rotation.y = (i === 1 || i === 2 ? -a : a) + i;
      if (dead) { const lim = -max(0, s.drop || 0); vy -= 9.8 * dt; y += vy * dt; if (y < lim) { y = lim; vy = vy < -1.5 ? -vy * 0.25 : 0; } fall = min(1, fall + dt / 0.6); } else { y = vy = 0; fall = max(0, fall - dt * 2); }
      tilt += (clamp((s.speed || 0) * 0.06, -0.35, 0.35) * (dead ? 0 : 1) - tilt) * min(1, dt * 5);
      const e = fall * fall;
      B.body.position.set(0, C + y + sin(t * 2.1) * 0.025 * (1 - e) - 0.07 * e, 0);
      qE(B.body.quaternion, tilt + sin(t * 1.7) * 0.03 * (1 - e) + 0.22 * e, sin(t * 0.9) * 0.05 * (1 - e) + e * 0.8, sin(t * 1.3) * 0.04 * (1 - e) + sd * 0.42 * e);
    },
    dispose() { rig.free(); },
  };
}

// ───────────────────────────── руки от первого лица ─────────────────────────────
const _z = new THREE.Vector3(0, 0, 1), _a = new THREE.Vector3();
// Поворот топора в кадре: топорище вверх-вперёд, лезвием от игрока
const VM_ROT = { axe: [-0.95, 0.25, 0.1] };
/**
 * Руки + оружие. group — дочерний объект камеры (около 0.16, −0.17, −0.38), ствол смотрит в −Z, рукоять в (0,0,0).
 * gun/arms/left/right — группы для анимации (в покое position=0, rotation=0); muzzle — точка дульного среза в системе gun.
 */
export function makeViewModel(look) {
  const K = normLook(look), U = uniformPaint(K.uniform), skin = P(CUSTOM.skin[K.skin].color), gi = K.gloves, gm = gi ? P(GLOVE[gi]) : skin, fi = gi === 4 ? skin : gm;
  // предплечье: кисть в начале координат, локоть на +Z
  const mk = s => {
    const b = new Bld(), knk = gi && gi !== 4 ? shade(gm, 1.7) : null;
    b.box(gm, 0.05, 0.075, 0.085, s * 0.022, -0.012, 0.03, 0.15);
    for (let i = 0; i < 4; i++) { const y = 0.018 - i * 0.021; b.box(fi, 0.03, 0.019, 0.034, s * 0.03, y, -0.026).box(shade(fi, 0.93), 0.05, 0.0185, 0.022, s * 0.006, y, -0.044); if (knk) b.box(knk, 0.01, 0.014, 0.018, s * 0.048, y, -0.012); }
    b.box(fi, 0.02, 0.022, 0.06, s * -0.012, 0.032, -0.004, 0.2);
    b.tube(gi ? shade(gm, 0.75) : skin, s * 0.02, -0.014, 0.06, s * 0.02, -0.014, 0.115, 0.032, 0.036, 9);
    b.tube(shade(U.top, 0.8), s * 0.02, -0.014, 0.105, s * 0.02, -0.014, 0.125, 0.042, 0.043, 10).tube(U.top, s * 0.02, -0.014, 0.12, s * 0.02, -0.014, 0.27, 0.041, 0.05, 10).tube(U.top, s * 0.02, -0.014, 0.27, s * 0.02, -0.014, 0.46, 0.05, 0.058, 10);
    if (s < 0) b.tube(P('#15171a'), -0.02, -0.014, 0.126, -0.02, -0.014, 0.146, 0.046, 0.046, 10).box(P('#2a2e33'), 0.04, 0.012, 0.036, -0.02, 0.033, 0.136).box(P('#6fe0a0'), 0.026, 0.004, 0.022, -0.02, 0.04, 0.136);   // часы
    return b.geometry(false);
  };
  const gR = mk(1), gL = mk(-1), group = new THREE.Group(), gun = new THREE.Group(), arms = new THREE.Group(), left = new THREE.Group(), right = new THREE.Group();
  const mR = new THREE.Mesh(gR, matStatic()), mL = new THREE.Mesh(gL, matStatic());
  mR.frustumCulled = mL.frustumCulled = false; right.add(mR); left.add(mL); arms.add(right, left); group.add(gun, arms); group.name = 'viewmodel';
  const aimArm = (m, hx, hy, hz, ex, ey, ez) => { m.position.set(hx, hy, hz); m.quaternion.setFromUnitVectors(_z, _a.set(ex - hx, ey - hy, ez - hz).normalize()); };
  const vm = {
    group, gun, arms, left, right, kind: 'none', muzzle: new THREE.Vector3(),
    setWeapon(kind) {
      gun.clear(); const g = makeGun(kind), u = g.userData, r = VM_ROT[kind]; vm.kind = u.kind;
      g.rotation.order = 'YXZ'; g.rotation.y = PI; if (r) g.rotation.set(r[0], PI + r[1], r[2]);
      for (const c of g.children) c.frustumCulled = false;
      gun.add(g); g.updateMatrix(); vm.muzzle.copy(u.muzzle).applyMatrix4(g.matrix);
      _a.copy(u.fore).applyMatrix4(g.matrix); const fx = _a.x, fy = _a.y, fz = _a.z;
      left.visible = true;
      if (u.kind === 'none') { aimArm(mR, 0.03, -0.06, 0, 0.12, -0.3, 0.32); aimArm(mL, -0.33, -0.06, 0, -0.42, -0.3, 0.32); }
      else if (u.kind === 'pistol') { aimArm(mR, -0.004, -0.004, 0.012, 0.1, -0.2, 0.36); aimArm(mL, -0.012, -0.03, 0.002, -0.26, -0.24, 0.32); }
      else if (u.kind === 'axe') { aimArm(mR, 0, 0, 0, 0.14, -0.2, 0.33); aimArm(mL, fx, fy, fz, -0.3, -0.26, 0.3); }
      else { aimArm(mR, -0.004, -0.006, 0.012, 0.1, -0.2, 0.36); aimArm(mL, fx - 0.004, fy - 0.012, fz, fx - 0.24, fy - 0.25, fz + 0.33); }
    },
    dispose() { gR.dispose(); gL.dispose(); group.removeFromParent(); },
  };
  vm.setWeapon('none');
  return vm;
}
