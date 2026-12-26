// Запуск, главный цикл, режимы и меню.
import { THREE, G, WEAPONS, clamp } from './state.js';

const $ = s => document.querySelector(s);
const body = document.body, loadBar = $('.lb i'), loadText = $('#load-text'), warn = $('#menu-warn');
const SKY = 0x9db8a8;
const failed = [];
let newMission = () => {};
let started = false, shown = '', lastT = 0, frame = 0, playTime = 0, flyT = 0, spawned = false, pausedAt = 0, armedNew = 0;

// ---------- рендер ----------
function initRenderer() {
  const r = new THREE.WebGLRenderer({ canvas: $('#c'), antialias: !G.isMobile, powerPreference: 'high-performance', stencil: false });
  r.shadowMap.enabled = false;
  G.renderer = r;
  const s = G.scene = new THREE.Scene();
  s.background = new THREE.Color(SKY); s.fog = new THREE.FogExp2(SKY, 0.009);
  s.add(new THREE.HemisphereLight(0xdcebe0, 0x4a4a34, 1.7));
  const sun = new THREE.DirectionalLight(0xffeccb, 2.1); sun.position.set(60, 90, 35); s.add(sun);
  const c = G.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 400); c.rotation.order = 'YXZ'; c.position.set(0, 12, 0); s.add(c);
  $('#c').addEventListener('webglcontextlost', e => { e.preventDefault(); if (G.mode === 'play') setMode('pause'); });
  resize();
}
function resize() {
  const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
  G.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  G.renderer.setSize(w, h, false);
  G.camera.aspect = w / h; G.camera.updateProjectionMatrix();
  body.classList.toggle('compact', G.isMobile || h < 520 || w < 760);
  frame = 0;
}

// ---------- модули ----------
const MODULES = [
  ['world', './world.js', 'initWorld', 'Выращиваем лес'],
  ['fx', './combat.js', 'initCombat', 'Проверяем оружие'],
  ['ai', './ai.js', 'initAI', 'Собираем отряд'],
  ['input', './input.js', 'initInput', 'Настраиваем управление'],
  ['player', './player.js', 'initPlayer', 'Готовим снаряжение'],
  ['ui', './ui.js', 'initUI', 'Готовим интерфейс'],
  ['audio', './audio.js', 'initAudio', 'Готовим звук'],
  ['mission', './mission.js', 'initMission', 'Получаем задание'],
];
const paint = () => new Promise(r => { const t = setTimeout(r, 60); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 0); }); });

async function boot() {
  try { initRenderer(); } catch (e) { console.error(e); loadText.textContent = 'Браузер не смог запустить WebGL2. Обновите его или включите аппаратное ускорение.'; return; }
  addEventListener('resize', resize);
  for (let i = 0; i < MODULES.length; i++) {
    const [key, file, fn, label] = MODULES[i];
    loadText.textContent = label; loadBar.style.transform = `scaleX(${i / MODULES.length})`;
    await paint();
    try {
      const m = await import(file);
      if (key === 'mission') newMission = m[fn];
      const r = await m[fn]();
      if (!G[key] && r) G[key] = r;
      if (!G[key]) throw new Error(`${fn}() не заполнил G.${key}`);
    } catch (e) { failed.push(key); console.warn(`[main] модуль ${file} не загружен, работаем без него:`, e?.message || e); if (e?.stack && !/fetch|import/i.test(e.message)) console.warn(e.stack); }
  }
  try { await G.ui?.custom?.load(); if (G.ui) G.player?.setLook?.(G.ui.custom.look); }
  catch (e) { failed.push('character'); console.warn('[main] ./character.js не загружен, кастомизация недоступна:', e?.message || e); }
  if (failed.includes('character') || !G.ui) $('[data-act=custom]').disabled = true;
  G.input?.on?.('pause', () => setMode('pause'));
  loadBar.style.transform = 'scaleX(1)';
  setMode('menu');
  lastT = performance.now();
  requestAnimationFrame(loop);
}

// ---------- режимы ----------
function setMode(m) { G.mode = m; if (m !== shown) applyMode(); }

const hiddenKids = [];
function applyMode() {
  const m = G.mode, from = shown; shown = m; frame = 0;
  body.dataset.mode = m; delete body.dataset.help;
  if (m !== 'play') { G.input?.setActive?.(false); G.ui?.close?.(); }
  if (from === 'custom') G.ui?.custom?.close();
  // модель оружия висит на камере: в облёте меню она не нужна
  if (m === 'menu') { if (!hiddenKids.length) for (const c of G.camera.children) if (c.visible) { c.visible = false; hiddenKids.push(c); } }
  else if (m !== 'custom') { for (const c of hiddenKids) c.visible = true; hiddenKids.length = 0; }
  if (m === 'menu') {
    $('#scr-menu [data-act=play]').textContent = started ? 'Продолжить' : 'Играть';
    $('#scr-menu [data-act=new]').hidden = !started; armedNew = 0; $('#scr-menu [data-act=new]').textContent = 'Новая игра';
    G.camera.fov = 62; G.camera.updateProjectionMatrix();
  }
  if (m === 'pause') { pausedAt = performance.now(); $('#pause-obj').textContent = G.mission?.text || ''; }
  if (m === 'custom') G.ui?.custom?.open();
  if (m === 'win') { started = false; winStats(); }
}

function enterPlay() {
  setMode('play');
  G.input?.setActive?.(true);
  try { G.input?.lock?.(); } catch (e) { /* захват мыши необязателен */ }
}

function fullscreen() {
  if (!G.isMobile || document.fullscreenElement) return;
  try {
    const el = document.documentElement, p = (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el, { navigationUI: 'hide' });
    p?.then?.(() => screen.orientation?.lock?.('landscape')?.catch?.(() => {})).catch(() => {});
  } catch (e) { /* в песочнице может быть запрещено */ }
}

function play() {
  if (!G.player || !G.world) {
    warn.hidden = false; warn.textContent = 'Игра пока не готова. Не загружены модули: ' + failed.join(', '); return;
  }
  fullscreen();
  if (started) { G.player.alive === false ? respawn() : enterPlay(); return; }
  try {
    if (spawned) {                         // повторный запуск на месте, без перезагрузки страницы
      G.fx?.clear?.(); G.world.reset(); newMission(); G.ui?.reset?.();
    }
    G.player.reset?.();
    spawned = true; G.ai?.spawnAll?.();
  } catch (e) {
    console.error('[main] старт игры:', e);
    if (started === false && spawned) try { location.reload(); return; } catch (x) { /* играем как есть */ }
  }
  Object.assign(G.stats, { kills: 0, shots: 0, hits: 0, head: 0, t0: G.time });
  playTime = 0; started = true;
  enterPlay();
}

function respawn() {
  const c = G.mission?.checkpoint || G.world?.playerSpawn;
  G.shake = 0; G.fx?.clear?.();
  if (c) G.player?.respawn?.(c.x, c.z, c.yaw || 0);
  // минимальный запас, чтобы смерть без аптечек и патронов не загоняла в тупик
  const p = G.player, main = p && WEAPONS[(p.weapons.find(w => !WEAPONS[w.id].melee && w.id !== 'p12') || p.weapons[0]).id];
  if (p) { p.medkits = Math.max(p.medkits, 1); p.bandages = Math.max(p.bandages, 1); if (main?.cal) p.ammo[main.cal] = Math.max(p.ammo[main.cal] || 0, main.mag * 2); }
  G.ai?.rally?.(c);
  enterPlay();
}

function newGame(btn) {
  if (started && performance.now() - armedNew > 4000) { armedNew = performance.now(); btn.textContent = 'Стереть прогресс?'; return; }
  started = false; play();
}

function winStats() {
  const s = G.stats, t = Math.round(playTime), dl = $('#win-stats'); dl.textContent = '';
  const add = (a, b) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = a; dd.textContent = b; dl.append(dt, dd); };
  add('Время', `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
  add('Убито врагов', s.kills);
  add('Точность', s.shots ? Math.min(100, Math.round(s.hits / s.shots * 100)) + '%' : '–');
  add('Попаданий в голову', s.head);
  add('Союзников выжило', `${G.allies.filter(a => a.alive).length} из ${G.allies.length}`);
}

const ACT = {
  play, resume: enterPlay, respawn, new: newGame,
  menu: () => setMode('menu'),
  custom: () => setMode('custom'),
  help: () => { body.dataset.help = '1'; $('#scr-help').scrollTop = 0; },
  'help-close': () => { delete body.dataset.help; },
  'cust-random': () => G.ui.custom.random(), 'cust-reset': () => G.ui.custom.reset(), 'cust-done': () => setMode('menu'),
};
document.addEventListener('click', e => {
  const b = e.target.closest?.('.screen button'); if (!b || b.disabled) return;
  G.audio?.ui(); ACT[b.dataset.act]?.(b);
});
for (const ev of ['pointerup', 'touchend', 'keydown']) addEventListener(ev, () => G.audio?.init(), { passive: true, capture: true });
document.addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'play') setMode('pause'); });
addEventListener('keydown', e => {
  if (e.code !== 'Escape' || e.repeat) return;
  if (body.dataset.help) delete body.dataset.help;
  else if (G.mode === 'pause' && performance.now() - pausedAt > 400) enterPlay();
  else if (G.mode === 'custom') setMode('menu');
});
// страница не должна масштабироваться и прокручиваться под пальцами
document.addEventListener('gesturestart', e => e.preventDefault(), { passive: false });
document.addEventListener('contextmenu', e => { if (e.target.id === 'c') e.preventDefault(); });

// ---------- цикл ----------
const errs = {};
function safe(name, fn, dt) {              // сбой одного модуля не должен останавливать кадр
  try { fn(dt); } catch (e) { const n = errs[name] = (errs[name] || 0) + 1; if (n <= 3) console.error(`[${name}] ошибка в update:`, e); }
}
const step = {
  player: d => G.player?.update?.(d), ai: d => G.ai?.update?.(d), fx: d => G.fx?.update?.(d), world: d => G.world?.update?.(d),
  mission: d => G.mission?.update?.(d), ui: d => G.ui?.update?.(d), custom: d => G.ui?.custom?.render(d),
};

const look = new THREE.Vector3(), at = new THREE.Vector3();
function flyOver(dt) {
  const w = G.world, c = G.camera; flyT += dt;
  if (!w?.getH) return;
  const z = Math.cos(flyT * 0.012) * 235, dir = Math.sin(flyT * 0.012) >= 0 ? -1 : 1;     // туда и обратно вдоль ручья
  const cx = q => { let s = 0; for (let i = -2; i <= 2; i++) s += w.creekX ? w.creekX(q + i * 14) : 0; return s / 5; };
  const x = cx(z) + Math.sin(flyT * 0.05) * 7;
  let g = 0; for (let i = 0; i < 4; i++) g = Math.max(g, w.getH(cx(z + dir * i * 9), z + dir * i * 9));
  at.set(x, g + 7.5, z);
  if (flyT <= dt * 1.5) c.position.copy(at); else c.position.lerp(at, 1 - Math.exp(-dt * 0.8));
  look.set(cx(z + dir * 45), Math.max(0, g) + 3, z + dir * 45);
  c.lookAt(look);
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = clamp((now - lastT) / 1000, 0, 0.05); lastT = now;
  tick(dt);
}
function tick(dt) {
  G.dt = dt; frame++;
  if (G.mode !== shown) applyMode();       // mission меняет G.mode напрямую
  const m = G.mode;
  if (m !== 'pause') G.time += dt;
  if (m === 'play') {
    playTime += dt;
    for (const k of ['player', 'ai', 'fx', 'world', 'mission', 'ui']) safe(k, step[k], dt);
    if (G.mode !== shown) applyMode();
  } else if (m === 'menu') { safe('fly', flyOver, dt); safe('world', step.world, dt); }
  else if (m === 'dead' || m === 'win') { if (m === 'dead') safe('player', step.player, dt); safe('fx', step.fx, dt); safe('world', step.world, dt); }
  else if (m === 'custom') { safe('custom', step.custom, dt); return; }
  if (m === 'pause') { if (frame > 2) return; safe('world', step.world, 0); }   // после поворота экрана отсечение считается заново
  safe('render', () => G.renderer.render(G.scene, G.camera));
}

G.tick = tick;                             // пошаговый прогон из консоли
boot();
