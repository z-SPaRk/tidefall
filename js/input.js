// Ввод: клавиатура + мышь (pointer lock с запасным режимом «тянуть ЛКМ») и сенсорное управление.
import { G } from './state.js';

const MOUSE_SENS = 0.0022;   // рад/px
const TOUCH_SENS = 0.0042;   // рад/px, плюс ускорение
const STICK_R = 54;          // радиус стика, px
const WHEEL_MAX = 120;       // предел wheelVec, px
const HOLD_FIRE_MS = 320;    // запасной режим: неподвижное удержание ЛКМ = огонь

const KEY_ACTIONS = {
  KeyR: 'reload', KeyE: 'interact', KeyH: 'heal', KeyG: 'throw',
  Digit1: 'weapon1', Digit2: 'weapon2', Digit3: 'weapon3', Digit4: 'weapon4', Digit5: 'weapon5', Digit6: 'weapon6',
};
const MOVE_KEYS = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
};

export function initInput() {
  const handlers = {};
  const look = { dx: 0, dy: 0 }, lookOut = { dx: 0, dy: 0 };
  const keys = new Set();
  const stick = { id: null, ox: 0, oy: 0, x: 0, y: 0, sprint: false };
  let active = false;
  let touchMode = false;
  let shift = false;
  let cmdHeld = false;       // колесо открыто клавишей Q
  let wheelOpen = false;     // мы отправили cmdOpen и ещё не отправили cmdClose

  const I = {
    move: { x: 0, y: 0 },
    fire: false, aim: false, sprint: false, crouch: false, jump: false,
    fireEdge: false,         // нажатие «огонь» (не теряется, даже если отпустили в том же кадре); гасит player
    lookLocked: false,
    wheelVec: { x: 0, y: 0 },
    sens: { mouse: 1, touch: 1 },
    consumeLook() {
      lookOut.dx = look.dx; lookOut.dy = look.dy;
      look.dx = look.dy = 0;
      return lookOut;
    },
    on(name, fn) {
      (handlers[name] ||= []).push(fn);
      return () => { const a = handlers[name], i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); };
    },
    setActive(on) {
      active = !!on;
      if (!active) { releaseAll(); exitLock(); }
      syncTouch();
    },
    setTouch(on) {
      if (touchMode === !!on) return;
      touchMode = !!on; releaseAll(); syncTouch();
    },
    get touchMode() { return touchMode; },
    get locked() { return locked(); },
    lock: requestLock,
    reset() { releaseAll(); I.crouch = false; syncToggles(); },
  };
  G.input = I;

  const playing = () => G.mode === 'play';
  function emit(name) { const a = handlers[name]; if (a) for (const f of a.slice()) f(); }

  function addLook(px, py, sens) {
    if (I.lookLocked) {
      const v = I.wheelVec;
      v.x += px; v.y += py;
      const l = Math.hypot(v.x, v.y);
      if (l > WHEEL_MAX) { v.x *= WHEEL_MAX / l; v.y *= WHEEL_MAX / l; }
    } else { look.dx += px * sens; look.dy += py * sens; }
  }
  function openWheel() { I.wheelVec.x = I.wheelVec.y = 0; wheelOpen = true; I.fire = false; emit('cmdOpen'); }
  function closeWheel() { if (!wheelOpen) return; wheelOpen = false; emit('cmdClose'); }
  function pressFire() { if (I.lookLocked) return; I.fire = true; I.fireEdge = true; }

  function updateMove() {
    let x = (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0);
    let y = (keys.has('up') ? 1 : 0) - (keys.has('down') ? 1 : 0);
    if (x && y) { x *= Math.SQRT1_2; y *= Math.SQRT1_2; }
    if (stick.id !== null) { x = stick.x; y = stick.y; }
    I.move.x = x; I.move.y = y;
    I.sprint = shift || stick.sprint;
  }

  function releaseAll() {
    keys.clear(); shift = false;
    I.fire = I.aim = I.jump = I.fireEdge = false;
    look.dx = look.dy = 0;
    endDrag();
    releaseTouches();
    cmdHeld = false;
    I.wheelVec.x = I.wheelVec.y = 0;   // колесо закроет сам UI: cmdClose здесь выполнил бы случайный приказ
    updateMove(); syncToggles();
  }

  function pause() { if (playing()) { releaseAll(); emit('pause'); } }

  // ---------- клавиатура ----------
  const editable = (t) => t && t.closest && t.closest('input,textarea,select,[contenteditable]');
  addEventListener('keydown', (e) => {
    if (!playing() || editable(e.target) || e.metaKey) return;
    const c = e.code;
    const mv = MOVE_KEYS[c];
    let used = true;
    if (mv) { keys.add(mv); updateMove(); }
    else if (e.repeat) used = !!KEY_ACTIONS[c] || c === 'Space';
    else if (c === 'ShiftLeft' || c === 'ShiftRight') {
      shift = true;
      if (!G.player?.swimming) I.crouch = false;
      updateMove(); syncToggles();
    } else if (c === 'Space') I.jump = true;
    else if (c === 'KeyC' || c === 'ControlLeft' || c === 'ControlRight') { I.crouch = !I.crouch; syncToggles(); }
    else if (c === 'KeyF') pressFire();
    else if (c === 'KeyQ') { cmdHeld = true; openWheel(); }
    else if (c === 'Escape' || c === 'KeyP') pause();
    else if (KEY_ACTIONS[c]) emit(KEY_ACTIONS[c]);
    else used = false;
    if (used) e.preventDefault();
  });
  addEventListener('keyup', (e) => {
    const c = e.code, mv = MOVE_KEYS[c];
    if (mv) { keys.delete(mv); updateMove(); }
    else if (c === 'ShiftLeft' || c === 'ShiftRight') { shift = false; updateMove(); }
    else if (c === 'KeyF') I.fire = false;
    else if (c === 'KeyQ' && cmdHeld) { cmdHeld = false; closeWheel(); }
  });
  addEventListener('blur', () => { if (playing()) releaseAll(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  // ---------- pointer lock ----------
  let lockPending = false, everLocked = false, lockFails = 0, selfExit = false, fallback = false;
  const canvas = () => G.renderer?.domElement || document.getElementById('c') || document.querySelector('canvas');
  function locked() { return !!document.pointerLockElement; }
  function requestLock() {
    const el = canvas();
    if (!el || touchMode || locked() || lockPending) return;
    if (!el.requestPointerLock) { lockFailed(true); return; }
    if (lockFails >= 3) return;          // песочница запрещает — больше не пробуем
    lockPending = true;
    try {
      const p = el.requestPointerLock();
      if (p && p.catch) p.catch(() => lockFailed());
    } catch (e) { lockFailed(); }
  }
  function lockFailed(noApi) {
    if (!noApi && !lockPending) return;  // promise и pointerlockerror приходят парой
    lockPending = false;
    if (everLocked) return;              // временный отказ сразу после Esc
    lockFails = noApi ? 3 : lockFails + 1;
    if (!fallback) {
      fallback = true;
      G.ui?.toast?.('Мышь не захвачена: тяните ЛКМ — обзор, щелчок или F — огонь', 5000);
    }
  }
  function exitLock() {
    if (!locked()) return;
    selfExit = true;
    try { document.exitPointerLock(); } catch (e) { selfExit = false; }
  }
  document.addEventListener('pointerlockerror', () => lockFailed());
  document.addEventListener('pointerlockchange', () => {
    lockPending = false;
    if (locked()) {
      everLocked = true; fallback = false; lockFails = 0; selfExit = false;
      endDrag();
      if (!playing()) exitLock();
    } else {
      const own = selfExit; selfExit = false;
      I.fire = I.aim = false;
      if (!own) pause();
    }
  });

  // ---------- мышь ----------
  let drag = null;
  function endDrag() { if (drag) { clearTimeout(drag.timer); drag = null; } }
  addEventListener('mousedown', (e) => {
    if (!playing() || touchMode) return;
    if (!locked() && e.target?.tagName !== 'CANVAS') return;
    if (e.button === 2) { if (!I.lookLocked) I.aim = true; return; }
    if (e.button !== 0) return;
    try { window.focus(); } catch (err) { /* iframe */ }
    if (locked()) { pressFire(); return; }
    endDrag();
    const d = drag = { moved: 0, t0: performance.now(), timer: 0, firing: false, armed: fallback };
    d.timer = setTimeout(() => { if (drag === d && fallback && d.moved < 6) { d.firing = true; pressFire(); } }, HOLD_FIRE_MS);
    requestLock();
  });
  addEventListener('mousemove', (e) => {
    if (!playing() || touchMode) return;
    if (!locked() && !drag) return;
    if (drag && !(e.buttons & 1)) { endDrag(); I.fire = false; return; }
    const mx = e.movementX || 0, my = e.movementY || 0;
    if (Math.abs(mx) > 300 || Math.abs(my) > 300) return;   // ложные скачки в Chrome
    if (drag) drag.moved += Math.abs(mx) + Math.abs(my);
    addLook(mx, my, MOUSE_SENS * I.sens.mouse * (drag ? 1.6 : 1));
  });
  addEventListener('mouseup', (e) => {
    if (e.button === 2) { if (!touchMode) I.aim = false; return; }
    if (e.button !== 0 || touchMode) return;
    if (drag) {
      const click = drag.armed && !drag.firing && drag.moved < 6 && performance.now() - drag.t0 < HOLD_FIRE_MS;
      endDrag();
      if (click && fallback && playing() && !I.lookLocked) I.fireEdge = true;
    }
    I.fire = false;
  });
  let wheelT = 0;
  addEventListener('wheel', (e) => {
    if (!playing()) return;
    if (e.cancelable) e.preventDefault();
    const now = performance.now();
    if (Math.abs(e.deltaY) < 4 || now - wheelT < 130) return;
    wheelT = now;
    emit(e.deltaY > 0 ? 'weaponNext' : 'weaponPrev');
  }, { passive: false });
  addEventListener('contextmenu', (e) => {
    if (playing() || e.target?.closest?.('#touch')) e.preventDefault();
  });

  // ---------- сенсорное управление ----------
  const ico = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const BUTTONS = [
    ['fire', 'ОГОНЬ', '<circle cx="12" cy="12" r="6.5"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>'],
    ['aim', 'ПРИЦЕЛ', '<circle cx="12" cy="12" r="8.5"/><path d="M12 6v12M6 12h12"/>'],
    ['reload', 'ЗАРЯД', '<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5M17.6 2.5v4.4h-4.4"/>'],
    ['jump', 'ПРЫЖОК', '<path d="M6 12l6-6 6 6M6 19l6-6 6 6"/>'],
    ['crouch', 'ПРИСЕД', '<path d="M6 5l6 6 6-6M5 18h14"/>'],
    ['weapon', 'ОРУЖИЕ', '<path d="M2 9h17v3h-6l-1.5 3H9l-1 5H4l1.2-8H2zM19 9V7"/>'],
    ['heal', 'АПТЕЧКА', '<rect x="3.5" y="6" width="17" height="13" rx="2"/><path d="M12 9v7M8.500 12.500h7M9 6V4h6v2"/>'],
    ['throw', 'БРОСОК', '<circle cx="11" cy="14.500" r="6"/><path d="M9 8.500V5h4v3.500M13 5.500h4l1.500 4"/>'],
    ['cmd', 'ОТРЯД', '<circle cx="12" cy="7.500" r="3"/><path d="M6.500 19c0-4 2.400-6 5.500-6s5.500 2 5.500 6M4.500 9.500v5M19.500 9.500v5"/>'],
    ['pause', 'ПАУЗА', '<path d="M8 5v14M16 5v14"/>'],
  ];
  const CSS = `
#touch{position:fixed;inset:0;z-index:5;display:none;touch-action:none;overflow:hidden;
 -webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;
 --sl:env(safe-area-inset-left,0px);--sr:env(safe-area-inset-right,0px);--st:env(safe-area-inset-top,0px);--sb:env(safe-area-inset-bottom,0px)}
#touch.on{display:block}
#touch *{touch-action:none;-webkit-user-select:none;user-select:none}
#touch .tb{position:absolute;box-sizing:border-box;width:56px;height:56px;padding:0;margin:0;border-radius:50%;
 border:1.5px solid rgba(235,245,235,.5);background:rgba(14,24,20,.46);color:#f0f6ee;
 display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;
 font:600 9px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-shadow:0 1px 2px #000}
#touch .tb svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
#touch .tb span{pointer-events:none;white-space:nowrap}
#touch .tb.dn{background:rgba(222,236,220,.42);transform:scale(.94)}
#touch .tb.sel{background:rgba(214,164,60,.62);border-color:#ffdf9a}
#touch .t-fire{width:88px;height:88px;font-size:11px;border-color:rgba(255,190,170,.75);background:rgba(150,44,30,.5);
 right:calc(16px + var(--sr));bottom:calc(78px + var(--sb))}
#touch .t-fire svg{width:36px;height:36px}
#touch .t-fire.dn{background:rgba(226,84,56,.7)}
#touch .t-aim{width:60px;height:60px;right:calc(114px + var(--sr));bottom:calc(82px + var(--sb))}
#touch .t-reload{right:calc(108px + var(--sr));bottom:calc(150px + var(--sb))}
#touch .t-jump{right:calc(14px + var(--sr));bottom:calc(12px + var(--sb))}
#touch .t-crouch{right:calc(80px + var(--sr));bottom:calc(12px + var(--sb))}
#touch .t-row{position:absolute;display:flex;gap:8px;top:calc(8px + var(--st));right:calc(12px + var(--sr))}
#touch .t-row .tb{position:relative;width:52px;height:52px;border-radius:14px;font-size:8.5px}
#touch .t-row .tb svg{width:22px;height:22px}
#touch .t-stick{position:absolute;width:${STICK_R * 2}px;height:${STICK_R * 2}px;margin:-${STICK_R}px 0 0 -${STICK_R}px;border-radius:50%;
 border:1.5px solid rgba(235,245,235,.4);background:rgba(14,24,20,.24);opacity:.45;pointer-events:none;
 left:calc(88px + var(--sl));top:calc(100% - 92px - var(--sb))}
#touch .t-stick.on{opacity:.95}
#touch .t-stick.run{border-color:#ffdf9a}
#touch .t-knob{position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(235,245,235,.5)}
`;
  let root = null, stickEl = null, knobEl = null;
  const btn = {};
  const pointers = new Map();   // pointerId → { kind:'look'|'stick'|'btn', name, x, y, t, moved, t0 }

  function buildTouch() {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    root = document.getElementById('touch');
    if (!root) { root = document.createElement('div'); root.id = 'touch'; document.body.appendChild(root); }
    stickEl = document.createElement('div'); stickEl.className = 't-stick';
    knobEl = document.createElement('div'); knobEl.className = 't-knob';
    stickEl.appendChild(knobEl); root.appendChild(stickEl);
    const row = document.createElement('div'); row.className = 't-row';
    root.appendChild(row);
    BUTTONS.forEach(([name, label, d], i) => {
      const b = document.createElement('div');
      b.className = 'tb t-' + name;
      b.dataset.b = name;
      b.setAttribute('role', 'button'); b.setAttribute('aria-label', label);
      b.innerHTML = ico(d) + `<span>${label}</span>`;
      (i < 5 ? root : row).appendChild(b);
      btn[name] = b;
    });
    root.addEventListener('pointerdown', onDown);
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
    // iOS: без этого остаются лупа, выделение и двойной тап
    const stop = (e) => { if (e.cancelable) e.preventDefault(); };
    root.addEventListener('touchstart', stop, { passive: false });
    root.addEventListener('touchmove', stop, { passive: false });
    document.addEventListener('gesturestart', (e) => { if (playing()) stop(e); }, { passive: false });
    // гибридные устройства: коснулись экрана — показываем сенсорные кнопки
    addEventListener('touchstart', () => { if (playing() && !touchMode) I.setTouch(true); }, { passive: true });
  }

  function syncTouch() { root?.classList.toggle('on', active && touchMode); }
  function syncToggles() {
    btn.aim?.classList.toggle('sel', touchMode && I.aim);
    btn.crouch?.classList.toggle('sel', I.crouch);
  }
  I.syncToggles = syncToggles;   // player меняет crouch/aim сам (прыжок из приседа)

  function setStick(x, y) {
    let dx = x - stick.ox, dy = y - stick.oy;
    const l = Math.hypot(dx, dy), k = l > STICK_R ? STICK_R / l : 1;
    dx *= k; dy *= k;
    knobEl.style.transform = `translate(${dx}px,${dy}px)`;
    const m = Math.min(1, l / STICK_R), dead = 0.14;
    const a = m < dead ? 0 : (m - dead) / (1 - dead);
    stick.x = l ? dx / (l * k) * a : 0;
    stick.y = l ? -dy / (l * k) * a : 0;
    stick.sprint = m > 0.96 && stick.y > 0.5;
    stickEl.classList.toggle('run', stick.sprint);
    updateMove();
  }
  function endStick() {
    stick.id = null; stick.x = stick.y = 0; stick.sprint = false;
    if (stickEl) {
      stickEl.classList.remove('on', 'run');
      stickEl.style.left = stickEl.style.top = '';
      knobEl.style.transform = '';
    }
    updateMove();
  }
  function releaseTouches() {
    pointers.clear();
    for (const k in btn) btn[k].classList.remove('dn');
    if (stick.id !== null) endStick();
  }

  function onDown(e) {
    if (!playing() || pointers.has(e.pointerId)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const b = e.target.closest?.('.tb');
    // ноутбук с сенсорным экраном: пользователь взялся за мышь
    if (!b && e.pointerType === 'mouse' && matchMedia('(hover:hover) and (pointer:fine)').matches && !I.forceTouch) {
      I.setTouch(false); requestLock(); return;
    }
    e.preventDefault();
    const p = { kind: 'look', name: '', x: e.clientX, y: e.clientY, t: e.timeStamp, t0: performance.now(), moved: 0 };
    if (b) {
      p.kind = 'btn'; p.name = b.dataset.b;
      b.classList.add('dn');
      buttonDown(p.name, p);
    } else if (e.clientX < innerWidth * 0.4) {
      if (stick.id !== null) return;
      p.kind = 'stick';
      stick.id = e.pointerId; stick.ox = e.clientX; stick.oy = e.clientY;
      stickEl.style.left = e.clientX + 'px'; stickEl.style.top = e.clientY + 'px';
      stickEl.classList.add('on');
      setStick(e.clientX, e.clientY);
    }
    if (playing()) pointers.set(e.pointerId, p);   // «пауза» уже всё отпустила
  }
  function onMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (p.kind === 'stick') { setStick(e.clientX, e.clientY); return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y, dt = Math.max(4, e.timeStamp - p.t);
    p.x = e.clientX; p.y = e.clientY; p.t = e.timeStamp;
    p.moved += Math.hypot(dx, dy);
    if (p.kind === 'btn' && p.name !== 'fire' && p.name !== 'cmd') return;
    if (p.name === 'cmd' && !I.lookLocked) return;
    const v = Math.hypot(dx, dy) / dt;                       // px/мс
    addLook(dx, dy, TOUCH_SENS * I.sens.touch * (1 + 0.9 * Math.min(1, v / 1.4)));
  }
  function onUp(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    if (p.kind === 'stick') { endStick(); return; }
    if (p.kind === 'btn') {
      btn[p.name].classList.remove('dn');
      if (p.name === 'fire') I.fire = false;
      else if (p.name === 'cmd' && wheelOpen && !p.second && (p.moved > 18 || performance.now() - p.t0 > 350)) closeWheel();
      return;
    }
    if (wheelOpen && I.lookLocked && p.moved > 24) closeWheel();   // выбор свайпом по экрану
  }
  function buttonDown(name, p) {
    switch (name) {
      case 'fire': pressFire(); break;
      case 'aim': I.aim = !I.aim; syncToggles(); break;
      case 'crouch': I.crouch = !I.crouch; syncToggles(); break;
      case 'jump': I.jump = true; break;
      case 'reload': emit('reload'); break;
      case 'heal': emit('heal'); break;
      case 'throw': emit('throw'); break;
      case 'weapon': emit('weaponNext'); break;
      case 'cmd':
        // колесо мог закрыть сам UI (тап по сектору) — тогда открываем заново
        if (wheelOpen && I.lookLocked) { p.second = true; closeWheel(); } else openWheel();
        break;
      case 'pause': pause(); break;
    }
  }

  buildTouch();
  const fine = matchMedia('(hover:hover) and (pointer:fine)').matches;
  touchMode = matchMedia('(pointer:coarse)').matches || (G.isMobile && !fine);
  syncTouch();
  return I;
}
