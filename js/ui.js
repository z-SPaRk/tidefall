// HUD, колесо команд, записки и экран кастомизации. DOM меняется только при смене значений.
import { THREE, G, WEAPONS, clamp, lerp, store } from './state.js';

const $ = s => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
const text = (e, v) => { if (e._t !== v) { e._t = v; e.textContent = v; } };
const flag = (e, c, on) => { on = !!on; const k = '_f' + c; if (e[k] !== on) { e[k] = on; e.classList.toggle(c, on); } };
const scale = (e, v) => { v = Math.round(clamp(v || 0, 0, 1) * 200) / 200; if (e._s !== v) { e._s = v; e.style.transform = `scaleX(${v})`; } };
const turn = (e, a) => { const d = Math.round(a * 180 / Math.PI); if (e._r !== d) { e._r = d; e.style.transform = `rotate(${d}deg)`; } };

const ZONES = { head: 'ГОЛОВА', torso: 'ТОРС', shoulder: 'ПЛЕЧО', arm: 'РУКА', leg: 'НОГА', blast: 'ВЗРЫВ', melee: 'УДАР' };
const COMMANDS = [
  ['follow', 'За мной', 'Идут за вами'],
  ['stop', 'Стой', 'Замирают и приседают'],
  ['hold', 'Держи/позицию', 'Занимают укрытия'],
  ['fire', 'Огонь/по цели', 'Бьют по одной цели'],
  ['quiet', 'Тихо', 'Крадутся, не стреляют'],
  ['hack', 'Взломай//почини', 'Техник, 8 секунд'],
  ['cover', 'Прикрой', 'Подавляющий огонь'],
  ['heal', 'Лечи', 'Медик, 5 секунд'],
  ['regroup', 'Ко мне', 'Отставшие возвращаются'],
  ['carry', 'Отнеси/тело', 'Двое несут в лагерь'],
  ['leave', 'Оставь/тело', 'Тело остаётся на месте'],
];
const WORLD = 640, MAP_R = 85;          // радиус миникарты, м

export function initUI() {
  const hud = $('#hud'), body = document.body;
  const E = {
    hit: $('#hit'), hitT: $('#hit b'), dmg: $('#dmg'), hurt: $('#fx-hurt'), ctx: $('#ctx'), ctxT: $('#ctx span'),
    chan: $('#chan'), chanT: $('#chan span'), chanB: $('#chan i b'), map: $('#map'), squad: $('#squad'), rows: $('#squad .rows'), order: $('#squad .order'),
    obj: $('#objective'), objT: $('#objective .txt'), nav: $('#objective .nav'), arrow: $('#objective svg'), dist: $('#objective .nav span'),
    toasts: $('#toasts'), stat: $('#stat'), hp: $('.bar.hp i b'), hpN: $('.bar.hp em'), ar: $('.bar.ar i b'), arN: $('.bar.ar em'),
    wname: $('#weapon .nm'), wbox: $('#weapon .am'), mag: $('#weapon .am b'), res: $('#weapon .am span'),
    note: $('#note'), noteH: $('#note h3'), noteP: $('#note p'), wheel: $('#wheel'),
    medkits: $('[data-k=medkits]'), bandages: $('[data-k=bandages]'), grenades: $('[data-k=grenades]'),
  };

  // ---------- всплывающие строки ----------
  function toast(msg, ms = 3000) {
    if (!msg) return;
    const last = E.toasts.lastElementChild;
    let t = last && last._m === msg && !last.classList.contains('out') ? last : null;   // повтор продлевает прежнюю строку
    if (t) clearTimeout(t._to);
    else {
      t = el('div', 'toast', msg); t._m = msg;
      while (E.toasts.childElementCount >= 3) E.toasts.firstElementChild.remove();
      E.toasts.append(t);
    }
    t._to = setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 320); }, ms);
  }

  // ---------- попадания и урон ----------
  let hitAnim = null, hurtTo = 0, arcI = 0;
  function hitMarker(zone, killed) {
    text(E.hitT, ZONES[zone] || ''); flag(E.hit, 'kill', killed);
    hitAnim?.cancel();
    hitAnim = E.hit.animate([{ opacity: 1, transform: 'scale(1.25)' }, { opacity: 1, transform: 'scale(1)', offset: 0.2 }, { opacity: 1, offset: 0.65 }, { opacity: 0 }], { duration: killed ? 850 : 480 });
    G.audio?.hit();
  }
  const arcs = Array.from({ length: 4 }, () => E.dmg.appendChild(el('i')));
  function damage(angle) {                // угол относительно взгляда: 0 спереди, + справа (по часовой)
    E.hurt.style.transitionDuration = '0s'; E.hurt.style.opacity = '.75';
    clearTimeout(hurtTo); hurtTo = setTimeout(() => { E.hurt.style.transitionDuration = ''; E.hurt.style.opacity = '0'; }, 90);
    if (!Number.isFinite(angle)) return;
    const a = arcs[arcI++ % arcs.length];
    a.style.transform = `rotate(${angle}rad)`;
    a._a?.cancel(); a._a = a.animate([{ opacity: 1 }, { opacity: 0.9, offset: 0.4 }, { opacity: 0 }], { duration: 1200 });
  }

  // ---------- записки ----------
  function showNote(title, txt) { text(E.noteH, title || 'Записка'); text(E.noteP, txt || ''); E.note.scrollTop = 0; flag(E.note, 'on', true); }
  function closeNote() { flag(E.note, 'on', false); }
  for (const ev of ['pointerup', 'click']) E.note.querySelector('button').addEventListener(ev, closeNote);
  addEventListener('keydown', e => {      // перехват раньше модуля ввода: E закрывает записку, а не берёт предмет снова
    if (G.mode !== 'play' || !E.note._fon || e.repeat) return;
    if (e.code === 'KeyE' || e.code === 'Enter' || e.code === 'Escape') { closeNote(); e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // Не click: для второго пальца (первый держит стик) браузер его не присылает.
  E.ctx.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); if (G.mode === 'play') G.player?.interact?.(); });

  // ---------- колесо команд ----------
  const N = COMMANDS.length, RO = 218, RI = 88, sectors = [];
  let open = false, sel = -1;
  const S = (tag, at, parent) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) n.setAttribute(k, at[k]); parent?.append(n); return n; };
  const svg = S('svg', { viewBox: '-222 -222 444 444' });
  const polar = (r, a) => `${(r * Math.sin(a)).toFixed(1)} ${(-r * Math.cos(a)).toFixed(1)}`;
  const label = s => s.replace('//', '/\n').replace(/\/(?!\n)/, ' \n').split('\n');
  COMMANDS.forEach(([id, name], i) => {
    const a0 = (i - 0.5) / N * 6.28319 + 0.012, a1 = (i + 0.5) / N * 6.28319 - 0.012, am = i / N * 6.28319;
    const g = S('g', { 'data-i': i }, svg);
    S('path', { d: `M${polar(RI, a0)}L${polar(RO, a0)}A${RO} ${RO} 0 0 1 ${polar(RO, a1)}L${polar(RI, a1)}A${RI} ${RI} 0 0 0 ${polar(RI, a0)}Z` }, g);
    const lines = label(name), x = 158 * Math.sin(am), y = -158 * Math.cos(am) + 5 - (lines.length - 1) * 9;
    lines.forEach((l, k) => { S('text', { x: x.toFixed(1), y: (y + k * 18).toFixed(1) }, g).textContent = l.trim(); });
    sectors.push({ id, g, name: lines.map(l => l.trim()).join(lines[0].endsWith('/') ? '' : ' ') });
  });
  S('circle', { r: RI - 6 }, svg);
  const c1 = S('text', { class: 'c1', y: 0 }, svg), c2 = S('text', { class: 'c2', y: 20 }, svg);
  E.wheel.append(svg);

  function pick(i) {
    if (i === sel) return;
    if (sectors[sel]) flag(sectors[sel].g, 'sel', false);
    sel = i;
    if (sectors[i]) flag(sectors[i].g, 'sel', true);
    text(c1, i < 0 ? 'Отряд' : sectors[i].name);
    text(c2, i < 0 ? (isTouch() ? 'Закрыть' : 'Выберите приказ') : COMMANDS[i][2]);
    c2.style.fontSize = (i < 0 ? 14 : 12) + 'px'; c1.style.fontSize = (i >= 0 && sectors[i].name.length > 12 ? 15 : 19) + 'px';
  }
  function openWheel() {
    if (G.mode !== 'play' || open) return;
    open = true; sel = -2; pick(-1);
    if (G.input) G.input.lookLocked = true;
    const hint = G.ai?.suggest?.();
    for (const s of sectors) flag(s.g, 'hint', s.id === hint);
    flag(E.wheel, 'on', true);
  }
  function closeWheel(run) {
    if (!open) return;
    const i = sel; open = false;
    flag(E.wheel, 'on', false);
    if (G.input) { G.input.lookLocked = false; G.input.wheelVec.x = G.input.wheelVec.y = 0; }
    if (run && sectors[i]) { G.audio?.ui(); G.ai?.command?.(sectors[i].id); }
  }
  const sectorAt = e => { const g = e.target.closest?.('g[data-i]'); return g ? +g.dataset.i : -1; };
  E.wheel.addEventListener('pointermove', e => { if (open && e.pointerType === 'mouse') pick(sectorAt(e)); });
  let wheelPtr = null;                    // касание должно начаться на самом колесе
  E.wheel.addEventListener('pointerdown', e => { wheelPtr = e.pointerId; });
  E.wheel.addEventListener('pointerup', e => { if (!open || e.pointerId !== wheelPtr) return; wheelPtr = null; const i = sectorAt(e); if (i >= 0) pick(i); closeWheel(i >= 0); });
  G.input?.on?.('cmdOpen', openWheel);
  G.input?.on?.('cmdClose', () => closeWheel(true));

  // ---------- отряд ----------
  let squadKey = null; const rows = [];
  function squad() {
    const list = G.allies;
    if (squadKey !== list.length || rows.some((r, i) => r.a !== list[i])) {
      squadKey = list.length; rows.length = 0; E.rows.textContent = '';
      for (const a of list) {
        const r = el('div', 'sq'), n = el('span', '', a.name || 'Боец'), bar = el('i'), b = el('b'), st = el('em');
        bar.append(b); r.append(n, bar, st); E.rows.append(r); rows.push({ a, r, b, st });
      }
      flag(E.squad, 'on', list.length > 0);
    }
    for (const { a, r, b, st } of rows) {
      const dead = !a.alive && !a.downed;
      flag(r, 'dead', dead); flag(r, 'down', a.downed);
      if (dead || a.downed) text(st, dead ? 'погиб' : 'ранен'); else scale(b, a.hp / (a.maxHp || 100));
    }
    const o = G.ai?.orderName?.(); text(E.order, o ? 'Приказ: ' + o : '');
  }

  // ---------- миникарта ----------
  const mc = E.map, m2 = mc.getContext('2d'), MS = mc.width, k = MS / (MAP_R * 2);
  function dot(x, z, color, r) {
    const px = (x - G.player.pos.x) * k, py = (z - G.player.pos.z) * k;
    if (Math.abs(px) > MS / 2 || Math.abs(py) > MS / 2) return;
    m2.fillStyle = color; m2.beginPath(); m2.arc(px, py, r, 0, 7); m2.fill();
  }
  function minimap() {
    const p = G.player; if (!p?.pos) return;
    m2.setTransform(1, 0, 0, 1, 0, 0); m2.fillStyle = '#20281e'; m2.fillRect(0, 0, MS, MS);
    m2.setTransform(1, 0, 0, 1, MS / 2, MS / 2);
    const src = G.world?.minimapCanvas;
    if (src) { const s = WORLD * k; m2.drawImage(src, (-WORLD / 2 - p.pos.x) * k, (-WORLD / 2 - p.pos.z) * k, s, s); }
    const intel = G.mission?.intel;
    for (const e of G.enemies) if (e.alive && (e.spotted || intel)) dot(e.pos.x, e.pos.z, '#ef5a44', 5.5);
    for (const a of G.allies) dot(a.pos.x, a.pos.z, a.alive && !a.downed ? '#86c0f0' : '#80857a', 5.5);
    const t = G.mission?.target;
    if (t) {                              // цель за краем прижимается к рамке
      let x = (t.x - p.pos.x) * k, y = (t.z - p.pos.z) * k;
      const lim = MS / 2 - 13, f = Math.max(Math.abs(x), Math.abs(y)) / lim; if (f > 1) { x /= f; y /= f; }
      m2.save(); m2.translate(x, y); m2.rotate(Math.PI / 4); m2.fillStyle = '#e0a035'; m2.strokeStyle = '#14180f'; m2.lineWidth = 3;
      m2.strokeRect(-7, -7, 14, 14); m2.fillRect(-7, -7, 14, 14); m2.restore();
    }
    m2.rotate(-(p.yaw || 0));
    m2.beginPath(); m2.moveTo(0, -13); m2.lineTo(9, 10); m2.lineTo(0, 5); m2.lineTo(-9, 10); m2.closePath();
    m2.fillStyle = '#fff'; m2.strokeStyle = '#14180f'; m2.lineWidth = 3; m2.stroke(); m2.fill();
  }

  // ---------- состояние игрока ----------
  function vitals() {
    const p = G.player; flag(E.stat, 'on', !!p); if (!p) return;
    const mh = p.maxHp || 100;
    scale(E.hp, p.hp / mh); text(E.hpN, String(Math.max(0, Math.ceil(p.hp || 0))));
    scale(E.ar, (p.armor || 0) / 100); text(E.arN, String(Math.ceil(p.armor || 0)));
    text(E.medkits, String(p.medkits || 0)); text(E.bandages, String(p.bandages || 0)); text(E.grenades, String(p.grenades || 0));
    flag(hud, 'low', p.alive !== false && p.hp > 0 && p.hp / mh < 0.3);
    const slot = p.weapons?.[p.cur], w = slot && WEAPONS[slot.id];
    text(E.wname, w ? w.name : 'Без оружия');
    const gun = w && !w.melee;
    text(E.mag, gun ? String(slot.mag) : '–'); text(E.res, gun ? '/ ' + (p.ammo?.[w.cal] || 0) : '');
    flag(E.wbox, 'empty', gun && slot.mag === 0);
  }

  function objective() {
    const m = G.mission, p = G.player, t = m?.target;
    flag(E.obj, 'on', !!m?.text); text(E.objT, m?.text || '');
    E.nav.hidden = !(t && p?.pos);
    if (!t || !p?.pos) return;
    const dx = t.x - p.pos.x, dz = t.z - p.pos.z;
    text(E.dist, Math.round(Math.hypot(dx, dz)) + ' м');
    turn(E.arrow, Math.atan2(dx, -dz) + (p.yaw || 0));
  }

  const isTouch = () => G.input?.touchMode ?? G.isMobile;
  let slow = 1, wasUnder = false;
  function update(dt) {
    const p = G.player;
    if (open) {
      const v = G.input?.wheelVec, l = v ? Math.hypot(v.x, v.y) : 0;
      if (l > 25) pick(((Math.round(Math.atan2(v.x, -v.y) / 6.28319 * N) % N) + N) % N);
    }
    const ch = p?.channel, tg = !ch && !open && !E.note._fon && p?.target;
    flag(E.chan, 'on', ch); if (ch) { text(E.chanT, ch.label || ''); scale(E.chanB, ch.t / (ch.dur || 1)); }
    flag(E.ctx, 'on', tg); if (tg) text(E.ctxT, tg.label || 'Взять предмет');
    flag(hud, 'scoped', p?.scoped);
    const u = !!p?.underwater; flag(hud, 'underwater', u);
    if (u !== wasUnder) { wasUnder = u; G.audio?.underwater(u); }
    slow += dt;
    if (slow >= 0.1) { slow = 0; flag(body, 'touch', isTouch()); vitals(); objective(); squad(); minimap(); }
  }

  /* close() — убрать всё временное при выходе из игры */
  const U = { toast, hitMarker, damage, showNote, update, close() { closeWheel(false); closeNote(); }, reset() { E.toasts.textContent = ''; }, custom: initCustom() };
  G.ui = U;
  return U;
}

// ===================== Кастомизация =====================
const GROUPS = [   // [ключ look, ключ CUSTOM, подпись, крупный план головы]
  ['beard', 'beard', 'Борода', 1], ['hair', 'hair', 'Волосы', 1], ['hairColor', 'hairColor', 'Цвет волос', 1], ['helmet', 'helmet', 'Шлем', 1],
  ['uniform', 'uniform', 'Форма', 0], ['skin', 'skin', 'Цвет кожи', 1], ['gloves', 'gloves', 'Перчатки', 0], ['glasses', 'glasses', 'Очки', 1],
  ['mask', 'mask', 'Маска', 1], ['backpack', 'backpack', 'Рюкзак', 0], ['knee', 'knee', 'Наколенники', 0], ['vest', 'vest', 'Разгрузка', 0],
];
const KEY = 'tidefall.look';

function initCustom() {
  const view = $('#cust-view'), tabs = $('#cust-tabs'), chips = $('#cust-chips'), hint = $('#cust-hint');
  let lib = null, look = null, char = null, tab = 0, dirty = false;
  let yaw = 0.35, pitch = 0.06, zoom = 1, zoomTo = 1, idle = 9;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x252c22);
  const cam = new THREE.PerspectiveCamera(32, 1, 0.05, 40);
  scene.add(new THREE.HemisphereLight(0xdfe8d8, 0x3a3d30, 1.7));
  const key = new THREE.DirectionalLight(0xfff0d8, 2.4); key.position.set(2.2, 3.2, 3.5); scene.add(key);
  const rim = new THREE.DirectionalLight(0xa8c4d0, 1.5); rim.position.set(-2.5, 2.6, -3); scene.add(rim);
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.9, 0.06, 48), new THREE.MeshLambertMaterial({ color: 0x3b4236 })); floor.position.y = -0.03; scene.add(floor);
  const pivot = new THREE.Group(); scene.add(pivot);

  const nameOf = o => typeof o === 'string' ? o : o.name;
  const css = c => typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : c;
  const valid = l => {                    // сохранённый облик мог остаться от другой версии
    const d = { ...lib.DEFAULT_LOOK };
    if (l && typeof l === 'object') {
      for (const [k, c] of GROUPS) if (Number.isInteger(l[k]) && l[k] >= 0 && l[k] < lib.CUSTOM[c].length) d[k] = l[k];
      if (/^#[0-9a-f]{6}$/i.test(l.hairRGB)) d.hairRGB = l.hairRGB;
    }
    return d;
  };

  function rebuild() {
    dirty = false;
    try {
      const next = lib.buildCharacter(look);
      if (char) { pivot.remove(char.group); char.dispose?.(); }
      char = next; char.setGun?.('none'); pivot.add(char.group);
    } catch (e) { console.warn('[custom] модель не построилась:', e); }
  }
  function save() { store.set(KEY, look); dirty = true; }

  function drawTabs() {
    tabs.textContent = '';
    GROUPS.forEach(([, , name], i) => {
      const b = el('button', 'tab', name); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', i === tab);
      b.addEventListener('click', () => {
        tabs.children[tab].setAttribute('aria-selected', 'false'); tab = i; b.setAttribute('aria-selected', 'true');
        tabs.scrollTo({ left: b.offsetLeft - tabs.clientWidth / 2 + b.offsetWidth / 2, behavior: 'smooth' });
        zoomTo = GROUPS[i][3]; if (zoomTo) { yaw = 0.35; idle = 0; }
        if (GROUPS[i][0] === 'backpack') { yaw = Math.PI - 0.6; idle = 0; }
        drawChips(); chips.scrollTop = 0;
      });
      tabs.append(b);
    });
  }
  function drawChips() {
    const [k, c] = GROUPS[tab]; chips.textContent = '';
    const list = lib.CUSTOM[c], dyed = k === 'hairColor' ? list.length - 1 : -1;
    list.forEach((o, i) => {
      const b = el('button', 'chip'); b.type = 'button'; b.setAttribute('aria-pressed', i === look[k]);
      if (typeof o === 'object') { const s = el('i'); s.style.background = i === dyed ? look.hairRGB : css(o.color); b.append(s); }
      const n = nameOf(o); b.append(n[0].toUpperCase() + n.slice(1));
      b.addEventListener('click', () => {
        chips.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-pressed', 'true');
        look[k] = i; save();
        if (rgb) rgb.hidden = i !== dyed;
      });
      chips.append(b);
    });
    let rgb = null;
    if (dyed >= 0) {
      rgb = el('label', 'rgb'); const inp = el('input'); inp.type = 'color'; inp.value = look.hairRGB || '#7a3cff';
      inp.addEventListener('input', () => { look.hairRGB = inp.value; chips.children[dyed].querySelector('i').style.background = inp.value; save(); });
      rgb.append(inp, 'Свой цвет окрашенных волос'); rgb.hidden = look.hairColor !== dyed; chips.append(rgb);
    }
  }

  // вращение и масштаб
  const ptr = new Map(); let pinch = 0;
  view.addEventListener('pointerdown', e => { hint.textContent = ''; ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = 0; try { view.setPointerCapture(e.pointerId); } catch (x) { /* указатель уже отпущен */ } });
  view.addEventListener('pointermove', e => {
    const p = ptr.get(e.pointerId); if (!p) return;
    if (ptr.size === 1) { yaw += (e.clientX - p.x) * 0.011; pitch = clamp(pitch + (e.clientY - p.y) * 0.005, -0.25, 0.7); idle = 0; }
    p.x = e.clientX; p.y = e.clientY;
    if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) zoomTo = clamp(zoomTo + (d - pinch) * 0.006, 0, 1.15); pinch = d; idle = 0; }
  });
  const up = e => { ptr.delete(e.pointerId); pinch = 0; };
  view.addEventListener('pointerup', up); view.addEventListener('pointercancel', up);
  view.addEventListener('wheel', e => { e.preventDefault(); zoomTo = clamp(zoomTo - e.deltaY * 0.0018, 0, 1.15); }, { passive: false });

  const X = {
    async load() { if (!lib) { lib = await import('./character.js'); look = valid(store.get(KEY, null)); } return true; },
    get look() { return look; },
    open() {
      hint.textContent = G.isMobile ? 'Проведите, чтобы повернуть. Щипок меняет масштаб' : 'Тяните, чтобы повернуть. Колесо меняет масштаб';
      drawTabs(); drawChips(); rebuild(); zoom = 0; zoomTo = GROUPS[tab][3]; yaw = 0.35; idle = 0;
    },
    random() {
      for (const [k, c] of GROUPS) look[k] = Math.floor(Math.random() * lib.CUSTOM[c].length);
      look.hairRGB = '#' + Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0');
      save(); drawChips(); zoomTo = 0;
    },
    reset() { look = valid(null); save(); drawChips(); },
    close() { if (char) { pivot.remove(char.group); char.dispose?.(); char = null; } ptr.clear(); G.player?.setLook?.(look); },
    render(dt) {
      if (dirty) rebuild();
      idle += dt; if (idle > 2.5 && !ptr.size) yaw += dt * 0.35;
      zoom = lerp(zoom, zoomTo, 1 - Math.exp(-dt * 6)); pivot.rotation.y = yaw;
      char?.update?.(dt, { speed: 0, aiming: false, crouch: false, dead: false, downed: false, limp: false, carried: false });
      const r = view.getBoundingClientRect(), R3 = G.renderer, H = innerHeight;
      if (r.width < 2 || r.height < 2) return;
      cam.aspect = r.width / r.height; cam.updateProjectionMatrix();
      const fit = Math.max(1, 0.62 / cam.aspect), d = lerp(4.2 * fit, 1.35, zoom), y = lerp(0.93, 1.6, Math.min(1, zoom));
      cam.position.set(0, y + Math.sin(pitch) * d, Math.cos(pitch) * d); cam.lookAt(0, y, 0);
      R3.setScissorTest(true); R3.setViewport(r.left, H - r.bottom, r.width, r.height); R3.setScissor(r.left, H - r.bottom, r.width, r.height);
      R3.render(scene, cam);
      R3.setScissorTest(false); R3.setViewport(0, 0, innerWidth, H);
    },
  };
  return X;
}
