// Общие состояние и утилиты. Все модули общаются через объект G, чтобы не плодить циклические импорты.
import * as THREE from '../vendor/three.module.min.js';
export { THREE };

export const G = {
  mode: 'menu',            // menu | custom | play | pause | dead | win
  time: 0, dt: 0,
  isMobile: (typeof matchMedia !== 'undefined' && matchMedia('(pointer:coarse)').matches) || ('ontouchstart' in window),
  scene: null, camera: null, renderer: null,
  actors: [], allies: [], enemies: [],
  stats: { kills: 0, shots: 0, hits: 0, head: 0, t0: 0 },
  shake: 0,
  world: null, player: null, fx: null, ui: null, ai: null, audio: null, input: null, mission: null,
};

export function mulberry(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
export const R = (a, b) => a + (b - a) * Math.random();
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const angDiff = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

export const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* хранилище может быть недоступно */ } },
};

// Оружие. v — начальная скорость пули (м/с), spread — разброс (рад), pellets — дробь.
export const WEAPONS = {
  m4:    { name: 'M4-R',      cal: '5.56',  mag: 30,  rpm: 700, dmg: 28,  v: 880, spread: 0.010, auto: true,  reload: 2.2, recoil: 0.010, gun: 'rifle',   zoom: 55 },
  mp5:   { name: 'MP5-S',     cal: '9мм',   mag: 30,  rpm: 800, dmg: 20,  v: 400, spread: 0.018, auto: true,  reload: 1.9, recoil: 0.007, gun: 'smg',     zoom: 60 },
  spas:  { name: 'SPAS-12',   cal: '12к',   mag: 8,   rpm: 80,  dmg: 13,  v: 400, spread: 0.060, auto: false, reload: 2.8, recoil: 0.045, gun: 'shotgun', zoom: 62, pellets: 9 },
  awp:   { name: 'AWP-338',   cal: '.338',  mag: 5,   rpm: 42,  dmg: 130, v: 936, spread: 0.0012, hip: 0.03, auto: false, reload: 3.2, recoil: 0.06, gun: 'sniper', zoom: 18, scope: true },
  p12:   { name: 'P12',       cal: '9мм',   mag: 12,  rpm: 380, dmg: 24,  v: 370, spread: 0.014, auto: false, reload: 1.5, recoil: 0.014, gun: 'pistol',  zoom: 62 },
  ak:    { name: 'AK-M',      cal: '7.62',  mag: 30,  rpm: 600, dmg: 34,  v: 715, spread: 0.014, auto: true,  reload: 2.4, recoil: 0.014, gun: 'rifle',   zoom: 55 },
  m249:  { name: 'M249',      cal: '5.56',  mag: 100, rpm: 800, dmg: 26,  v: 915, spread: 0.022, auto: true,  reload: 4.5, recoil: 0.010, gun: 'mg',      zoom: 58 },
  svd:   { name: 'SVD-M',     cal: '7.62',  mag: 10,  rpm: 60,  dmg: 85,  v: 830, spread: 0.002, hip: 0.03, auto: false, reload: 3.0, recoil: 0.05, gun: 'sniper', zoom: 20, scope: true },
  vector:{ name: 'Vector-X',  cal: '9мм',   mag: 25,  rpm: 1100, dmg: 18, v: 380, spread: 0.020, auto: true,  reload: 1.8, recoil: 0.006, gun: 'smg',     zoom: 60 },
  m9:    { name: 'M9',        cal: '9мм',   mag: 15,  rpm: 360, dmg: 22,  v: 380, spread: 0.015, auto: false, reload: 1.5, recoil: 0.013, gun: 'pistol',  zoom: 62 },
  axe:   { name: 'Топор',     melee: true, dmg: 70, rpm: 75, gun: 'axe' },
  // только у НПС
  rpg:     { name: 'RPG-7',     rocket: true, rpm: 12, dmg: 90, v: 60, spread: 0.02, gun: 'rpg', mag: 1, reload: 4 },
  m2:      { name: 'M2 Turret', rpm: 480, dmg: 30, v: 890, spread: 0.035, auto: true, gun: 'mg', mag: 999, reload: 3 },
  harpoon: { name: 'Harpoon-X', rpm: 25, dmg: 45, v: 70, spread: 0.02, gun: 'harpoon', mag: 1, reload: 2.4, slow: true },
  laser:   { name: 'Лазер',     rpm: 150, dmg: 9, v: 300, spread: 0.02, gun: 'none', mag: 999, reload: 1, laser: true },
};
