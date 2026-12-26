// ИИ: отряд игрока (5 союзников, команды) и враги (10 ролей + собака), восприятие, стрельба, реакции на попадания.
import { THREE, G, WEAPONS, R, clamp, angDiff } from './state.js';
import * as CH from './character.js';

const { sin, cos, atan2, hypot, min, max, abs, random, PI } = Math;

// ---------- таблицы ----------
// view — дальность зрения, spr — итоговый разброс (рад), burst/pause — очередь и пауза, near/far — желаемая дистанция боя
const ENEMY = {
  patrol:    { name: 'Патрульный',    hp: 70,  w: 'mp5',     view: 55,  spr: 0.055, burst: [3, 6],   pause: [0.7, 1.5], near: 16, far: 32, run: 4.2 },
  assault:   { name: 'Штурмовик',     hp: 90,  w: 'ak',      view: 60,  spr: 0.050, burst: [3, 6],   pause: [0.6, 1.3], near: 15, far: 25, run: 4.9 },
  sniper:    { name: 'Снайпер',       hp: 60,  w: 'svd',     view: 100, spr: 0.009, burst: [1, 1],   pause: [1.2, 2.2], fixed: true, aimTime: 1.6 },
  heavy:     { name: 'Щитовик',       hp: 260, w: 'm249',    view: 50,  spr: 0.070, burst: [14, 26], pause: [1.0, 1.9], near: 8,  far: 13, run: 1.7, turn: 2.6, h: 1.95, r: 0.48 },
  officer:   { name: 'Офицер',        hp: 110, w: 'vector',  view: 60,  spr: 0.050, burst: [5, 9],   pause: [0.9, 1.7], near: 30, far: 46, run: 4.4 },
  handler:   { name: 'Кинолог',       hp: 70,  w: 'm9',      view: 50,  spr: 0.050, burst: [2, 4],   pause: [0.8, 1.5], near: 20, far: 36, run: 4.2 },
  grenadier: { name: 'Гранатомётчик', hp: 90,  w: 'rpg',     view: 72,  spr: 0.035, burst: [1, 1],   pause: [4.4, 5.6], near: 24, far: 52, run: 3.6, aimTime: 0.8 },
  gunner:    { name: 'Пулемётчик',    hp: 80,  w: 'm2',      view: 65,  spr: 0.065, burst: [8, 16],  pause: [0.8, 1.6], fixed: true, arc: 1.05 },
  diver:     { name: 'Водолаз',       hp: 70,  w: 'harpoon', view: 38,  spr: 0.035, burst: [1, 1],   pause: [2.2, 3.2], near: 8, far: 22, run: 2.4 },
  drone:     { name: 'Аква-дрон',     hp: 50,  w: 'laser',   view: 45,  spr: 0.045, burst: [3, 5],   pause: [0.9, 1.6], near: 9, far: 15, run: 6, h: 0.5, r: 0.45 },
  dog:       { name: 'Овчарка',       hp: 45,  w: null,      view: 32,  run: 7.5, turn: 9, h: 0.7, r: 0.35 },
};
const ALLY = {
  commander: { name: 'Командир',  w: 'm4',   range: 60, spr: 0.045, burst: [3, 5], pause: [1.0, 2.0], slot: [-2.3, 2.6] },
  assault:   { name: 'Штурмовик', w: 'spas', range: 24, spr: 0.070, burst: [1, 2], pause: [1.2, 2.0], slot: [2.3, 2.6] },
  tech:      { name: 'Техник',    w: 'mp5',  range: 40, spr: 0.052, burst: [3, 6], pause: [1.1, 2.0], slot: [-4.4, 5.2] },
  sniper:    { name: 'Снайпер',   w: 'awp',  range: 125, spr: 0.012, burst: [1, 1], pause: [2.8, 4.2], slot: [4.4, 5.2] },
  medic:     { name: 'Медик',     w: 'p12',  range: 32, spr: 0.045, burst: [2, 3], pause: [1.1, 2.0], slot: [0, 5.0] },
};
const ORDER_NAMES = {
  follow: 'За мной', stop: 'Стой', hold: 'Держи позицию', fire: 'Огонь по цели', quiet: 'Тихо', hack: 'Взломай/почини',
  cover: 'Прикрой', heal: 'Лечи', regroup: 'Ко мне', carry: 'Отнеси тело', leave: 'Оставь тело',
};
const ENEMY_DMG = 0.45, ALLY_DMG = 0.7;
const ACTIVE_R = 150, CHAR_R = 170, LOS_BUDGET = 7, GRAV = 9.8;
const HACK_T = 8, HEAL_T = 5, HEAL_HP = 70, REVIVE_T = 8;

// ---------- состояние модуля ----------
let T = 0, uid = 0, frame = 0, losLeft = 0, slowT = 0;
const squad = {
  order: 'follow', autoHold: false, autoQuiet: false, quietSite: null, fight: 0, lastFight: -99,
  focus: null, focusT: 0, coverT: 0, regroupT: 0, yaw: 0, healCd: 0, carry: null, hackDev: null,
};
// след игрока: по нему союзники обходят препятствия и переходят мосты
const TRAIL = 48, trX = new Float32Array(TRAIL), trZ = new Float32Array(TRAIL);
let trN = 0;
const pl = { x: 0, z: 0, vx: 0, vz: 0, speed: 0, init: false, att: 0 };   // att — сколько врагов сейчас целится в игрока
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), vO = new THREE.Vector3(), vD = new THREE.Vector3(), vA = new THREE.Vector3(), vB = new THREE.Vector3();
const shotOpts = { dmgMul: 1, spreadMul: 1 };
const barkAt = Object.create(null);
let glintTex = null;

function bark(key, text, cd = 6) {
  if (T < (barkAt[key] ?? -1)) return;
  barkAt[key] = T + cd;
  G.ui?.toast?.(text);
}
const d2 = (a, b) => hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
const dXZ = (a, x, z) => hypot(a.pos.x - x, a.pos.z - z);
const yawTo = (a, x, z) => atan2(a.pos.x - x, a.pos.z - z);        // вперёд = (-sin, -cos)
const rint = p => p[0] + Math.floor(random() * (p[1] - p[0] + 1));
const wDepth = (x, z) => G.world?.waterDepth?.(x, z) ?? 0;
const groundAt = (x, z, y) => G.world?.ground?.(x, z, y) ?? 0;
const isCrouched = t => t === G.player ? !!t.crouch : t.crouch;
const speedOf = t => t === G.player ? pl.speed : t.speed;
const fighting = () => squad.fight > 0;
const usable = e => e && e.alive && !e.downed;
const allyBy = role => { for (const a of G.allies) if (a.role === role) return a; return null; };

// ---------- актёр ----------
class Actor {
  constructor(team, kind, cfg, look, x, z, y) {
    this.id = ++uid; this.team = team; this.kind = kind; this.role = team === 'ally' ? kind : undefined;
    this.cfg = cfg; this.name = look?.name || cfg.name;
    this.pos = new THREE.Vector3(x, 0, z);
    this.pos.y = groundAt(x, z, y ?? (G.world?.getH?.(x, z) ?? 0) + 0.5);
    this.h0 = cfg.h ?? 1.8; this.height = this.h0; this.radius = cfg.r ?? 0.38;
    this.hp = this.maxHp = cfg.hp ?? 150; this.alive = true; this.downed = false; this.spotted = false;
    this.yaw = 0; this.wantYaw = 0; this.crouch = false; this.aiming = false; this.speed = 0; this.vx = 0; this.vz = 0;
    this.state = 'idle'; this.stateT = 0; this.site = null;
    this.wid = cfg.w; this.w = cfg.w ? WEAPONS[cfg.w] : null; this.mag = this.w?.mag ?? 0;
    this.reloadT = 0; this.disarmT = 0; this.limpT = 0; this.shotCd = R(0.3, 1); this.burst = 0; this.aimT = 0; this.suppT = 0;
    this.thinkT = random() * 0.3; this.tgt = null; this.vis = false; this.seenT = 99; this.lx = x; this.lz = z; this.ly = this.pos.y; this.aware = 0;
    this.hx = x; this.hz = z; this.baseYaw = 0;
    this.gx = x; this.gz = z; this.moveT = 0; this.hasGoal = false;
    this.detT = 0; this.detA = 0; this.side = random() < 0.5 ? -1 : 1; this.stuck = 0; this.stT = 0; this.stD = 0; this.stE = 0;
    this.deadT = 0; this.downT = 0; this.alertCd = 0; this.active = true; this.lodAcc = 0; this.phase = random() * 6.28;
    this.cs = { speed: 0, aiming: false, crouch: false, dead: false, downed: false, limp: false, carried: false, pitch: 0 };
    const L = look || {};
    this.char = kind === 'dog' ? CH.buildDog?.() : kind === 'drone' ? CH.buildDrone?.() : CH.buildCharacter?.(L.look, L.extras);
    if (this.char) {
      this.char.setGun?.(this.w?.gun ?? 'none');
      G.scene?.add(this.char.group);
      this.syncMesh();
    }
  }
  heal(n) { if (this.alive) this.hp = min(this.maxHp, this.hp + n); }
  setState(s) { if (this.state !== s) { this.state = s; this.stateT = 0; this.hasGoal = false; this.moveT = 0; } }
  eyeY() {
    const y = this.pos.y + this.height * 0.9;
    return this.kind === 'diver' ? max(y, 0.35) : y;
  }
  syncMesh() {
    const g = this.char.group;
    g.position.copy(this.pos);
    g.rotation.y = this.yaw + PI;       // модель смотрит в +Z
  }
  onHit(dmg, zone, info) {
    if (!this.alive) return 'hit';
    return this.team === 'enemy' ? enemyHit(this, dmg, zone, info) : allyHit(this, dmg, zone, info);
  }
  dispose() {
    if (this.char) { this.char.group.parent?.remove(this.char.group); this.char.dispose?.(); }
    if (this.glint) { this.glint.parent?.remove(this.glint); this.glint.material.dispose(); }
  }
}

// ---------- попадания и смерть ----------
function limbEffects(a, zone) {
  if (zone === 'leg') a.limpT = R(3, 5);
  if (zone === 'shoulder' && a.w && random() < 0.25) {
    a.disarmT = 2.5; a.burst = 0; a.aimT = 0;
    a.char?.setGun?.('none');
  }
}
function enemyHit(a, dmg, zone, info) {
  const dir = info?.dir, owner = info?.owner;
  if (a.kind === 'heavy' && !a.downed && dir && a.reloadT <= 0 && (zone === 'torso' || zone === 'arm' || zone === 'leg')) {
    const n = hypot(dir.x, dir.z) || 1, front = (-sin(a.yaw) * dir.x - cos(a.yaw) * dir.z) / n;
    if (front < -0.35 && random() < 0.7) { provoke(a, owner); return 'block'; }
  }
  a.hp -= dmg;
  if (a.downed || a.hp <= 0) {
    const human = a.kind !== 'dog' && a.kind !== 'drone' && a.kind !== 'diver';
    if (!a.downed && human && zone !== 'head' && zone !== 'blast' && random() < 0.3) {
      a.downed = true; a.downT = 0; a.hp = 15; a.state = 'downed'; a.vis = false; a.tgt = null; a.aimT = 0;
      provokeBuddies(a, owner);
      return 'hit';
    }
    die(a, owner);
    return 'kill';
  }
  limbEffects(a, zone);
  provoke(a, owner);
  return 'hit';
}
function provoke(a, owner) {
  const o = owner?.pos && owner.team === 'ally' ? owner : null;
  if (o) { const j = d2(a, o) * 0.06; a.lx = o.pos.x + R(-j, j); a.lz = o.pos.z + R(-j, j); a.ly = o.pos.y; }
  if (a.state !== 'combat') { if (o && o.alive) a.tgt = o; enterCombat(a); }
}
function provokeBuddies(a, owner) {
  if (owner?.pos) alertBuddies(a, owner.pos.x, owner.pos.z, 20);
}
function allyHit(a, dmg, zone, info) {
  a.hp -= dmg; a.provokedT = 6;
  limbEffects(a, zone);
  if (info?.owner?.team === 'enemy') { info.owner.spotted = true; squad.fight = max(squad.fight, 3); }
  if (a.hp <= 0) { die(a, info?.owner); return 'kill'; }
  if (a.hp < a.maxHp * 0.4) bark('hurt' + a.id, `${a.cfg.name}: я ранен!`, 20);
  return 'hit';
}
function die(a, owner) {
  a.alive = false; a.downed = false; a.hp = 0; a.state = 'dead'; a.deadT = 0; a.speed = a.vx = a.vz = 0; a.height = 0.4;
  a.tgt = null; a.vis = false; a.aimT = 0; a.inCamp = false;
  if (a.glint) a.glint.visible = false;
  if (a.team === 'enemy') {
    G.stats.kills++;
    dropLoot(a);
    if (a.dog && a.dog.alive) releaseDog(a);
    provokeBuddies(a, owner);
    G.mission?.onKill?.(a);
  } else {
    if (a.task === 'hack') squad.hackDev = null;
    a.task = null; a.healTgt = null;
    bark('dead' + a.id, `${a.cfg.name} погиб! Отнесите тело в лагерь`, 1);
  }
}
function dropLoot(a) {
  const W = G.world; if (!W?.spawnItem || a.kind === 'dog') return;
  const drop = (type, o) => W.spawnItem(type, a.pos.x + R(-0.7, 0.7), a.pos.z + R(-0.7, 0.7), { y: a.pos.y, ...o });
  if (a.kind === 'drone') { if (random() < 0.3) drop('ammo', { sub: '9мм', amount: 20 }); return; }
  const cal = a.w.cal ?? (a.wid === 'm2' ? '5.56' : null), boss = a.kind === 'officer' || a.kind === 'heavy';
  if (cal) drop('ammo', { sub: cal, amount: Math.round(R(0.5, 1) * clamp(a.w.mag, 10, 45)) });
  if (a.wid === 'rpg') drop('grenade', { amount: 1 });
  if (a.w.cal && random() < (boss ? 0.5 : 0.2)) drop('weapon', { sub: a.wid, amount: max(1, a.mag), name: a.w.name });
  const r = random();
  if (r < (boss ? 0.3 : 0.06)) drop('medkit', { amount: 1 });
  else if (r < 0.2) drop('bandage', { amount: 1 });
  else if (r < 0.28) drop('grenade', { amount: 1 });
}

// ---------- движение ----------
function moveTo(a, x, z, speed, dt, stop = 0.5) {
  let dx = x - a.pos.x, dz = z - a.pos.z;
  const d = hypot(dx, dz);
  if (d <= stop) { brake(a, dt); return true; }
  dx /= d; dz /= d;
  const isDiver = a.kind === 'diver', flies = a.kind === 'drone';
  if (a.detT > 0) {
    a.detT -= dt;
    const c = cos(a.detA), s = sin(a.detA), nx = dx * c - dz * s; dz = dx * s + dz * c; dx = nx;
  }
  let k = 1;
  if (!flies && !isDiver) {
    const dep = a.pos.y < 0.3 ? wDepth(a.pos.x, a.pos.z) : 0;
    if (dep > 0.15) k = 1 - min(0.55, dep * 0.6);
    else if (G.world?.isMud?.(a.pos.x, a.pos.z)) k = 0.7;
    if (a.limpT > 0) k *= 0.5;
    // враги не лезут на глубину
    if (a.team === 'enemy' && dep < 1.4 && wDepth(a.pos.x + dx * 2.5, a.pos.z + dz * 2.5) > 1.4) blockMove(a);
  }
  const v = min(speed * k, d / max(dt, 0.001)), acc = min(1, dt * 8);
  a.vx += (dx * v - a.vx) * acc; a.vz += (dz * v - a.vz) * acc;
  const ox = a.pos.x, oz = a.pos.z;
  a.pos.x += a.vx * dt; a.pos.z += a.vz * dt;
  if (isDiver && wDepth(a.pos.x, a.pos.z) < 0.55) { a.pos.x = ox; a.pos.z = oz; a.vx = a.vz = 0; blockMove(a); }
  G.world?.resolveCircle?.(a.pos, a.radius);
  const m = hypot(a.pos.x - ox, a.pos.z - oz);
  a.speed = dt > 0 ? m / dt : 0;
  // застряли — обходим стороной, с каждым разом дольше
  a.stT += dt; a.stD += m; a.stE += v * dt;
  if (a.stT > 0.6) {
    if (a.stD < a.stE * 0.35) { a.stuck++; blockMove(a); } else if (a.detT <= 0) a.stuck = max(0, a.stuck - 1);
    a.stT = a.stD = a.stE = 0;
  }
  return false;
}
function blockMove(a) {
  if (a.detT > 0.15) return;
  if (a.stuck % 3 === 2) a.side = -a.side;
  a.detA = a.side * R(1.0, 1.8); a.detT = 0.6 + min(a.stuck, 5) * 0.35;
}
function brake(a, dt) {
  const k = max(0, 1 - dt * 10);
  a.vx *= k; a.vz *= k; a.speed = hypot(a.vx, a.vz);
  if (a.speed < 0.05) { a.vx = a.vz = a.speed = 0; return; }
  a.pos.x += a.vx * dt; a.pos.z += a.vz * dt;
}
const faceMove = a => { if (a.speed > 0.3) a.wantYaw = atan2(-a.vx, -a.vz); };
function settle(a, dt) {      // высота, поворот, рост
  const p = a.pos;
  if (a.kind === 'drone') {
    let y = max(G.world?.getH?.(p.x, p.z) ?? 0, 0) + 2.5 + sin(T * 2 + a.phase) * 0.15;
    if (a.ram > 0 && a.tgt) y = a.tgt.pos.y + 0.8;
    p.y += (y - p.y) * min(1, dt * 4);
  } else {
    let g = groundAt(p.x, p.z, p.y + 0.3);
    if (a.kind === 'diver') g = max(g, a.surfaced ? -0.7 : -1.05);
    else if (a.kind === 'dog') g = max(g, -0.4);
    else g = max(g, -1.25);                  // на глубине плывут, голова над водой
    if (p.y > g + 0.02) { a.vy = min(12, (a.vy || 2) + 18 * dt); p.y = max(g, p.y - a.vy * dt); } else { p.y = g; a.vy = 0; }
  }
  const dy = angDiff(a.wantYaw, a.yaw), t = (a.cfg.turn ?? 7) * dt;
  a.yaw += clamp(dy, -t, t);
  let h = a.h0;
  if (a.downed) h = 0.5; else if (a.kind === 'diver') h = a.surfaced ? 1.5 : 1.25; else if (a.crouch) h = a.h0 * 0.61;
  a.height += (h - a.height) * min(1, dt * 8);
}
// укрытие: лучи вокруг, ищем толстое дерево/камень/ящик и встаём с дальней от угрозы стороны
function findCover(a, cx, cz, tx, tz, rad, rays) {
  const W = G.world; if (!W?.segHit) return false;
  let best = 99, bx = 0, bz = 0;
  const y = groundAt(cx, cz, a.pos.y + 0.5) + 0.8, a0 = random() * 6.28;
  for (let i = 0; i < rays; i++) {
    const an = a0 + i / rays * PI * 2, dx = sin(an), dz = cos(an);
    vA.set(cx, y, cz); vB.set(cx + dx * rad, y, cz + dz * rad);
    const h = W.segHit(vA, vB);
    if (!h || h.thin || (h.type !== 'tree' && h.type !== 'rock' && h.type !== 'box')) continue;
    const ox = h.point.x + dx * 0.35, oz = h.point.z + dz * 0.35, n = hypot(tx - ox, tz - oz) || 1;
    const px = ox - (tx - ox) / n * 0.95, pz = oz - (tz - oz) / n * 0.95, d = hypot(px - cx, pz - cz);
    if (d >= best || wDepth(px, pz) > 0.4) continue;
    let taken = false;
    for (const b of G.allies) if (b !== a && b.alive && hypot(b.gx - px, b.gz - pz) < 1.1) { taken = true; break; }
    if (!taken) { best = d; bx = px; bz = pz; }
  }
  if (best > rad + 1) return false;
  a.gx = bx; a.gz = bz;
  return true;
}

// ---------- стрельба ----------
function canSee(a, t, stand) {
  losLeft--;
  vA.set(a.pos.x, stand ? a.pos.y + a.h0 * 0.9 : a.eyeY(), a.pos.z);
  vB.set(t.pos.x, max(t.pos.y + t.height * 0.75, t.kind === 'diver' ? 0.2 : -99), t.pos.z);
  return G.world?.los ? G.world.los(vA, vB) : true;
}
// один вызов за кадр; сам ведёт очередь, паузу и магазин. tv* — скорость цели для упреждения
function shootAt(a, tx, ty, tz, tvx, tvz, mul, rate, spr) {
  const w = a.w, c = a.cfg;
  if (!w || a.disarmT > 0 || a.reloadT > 0) return false;
  if (a.shotCd > 0) return false;
  if (abs(angDiff(yawTo(a, tx, tz), a.yaw)) > 0.3) return false;
  if (a.burst <= 0) a.burst = rint(c.burst);
  vO.set(a.pos.x, a.eyeY() - (a.kind === 'drone' ? 0.2 : 0.08), a.pos.z);
  const dist = hypot(tx - vO.x, ty - vO.y, tz - vO.z), tf = dist / w.v;
  vD.set(tx + tvx * tf - vO.x, ty - vO.y, tz + tvz * tf - vO.z);
  if (!w.rocket && !w.laser) vD.y += 0.5 * GRAV * tf * tf;
  vD.normalize();
  vO.addScaledVector(vD, 0.35);
  shotOpts.dmgMul = mul; shotOpts.spreadMul = spr / w.spread;
  G.fx?.fire?.(vO, vD, w, a.team, a, shotOpts);
  a.burst--; a.mag--; a.firedT = T;
  a.shotCd = 60 / w.rpm / rate;
  if (a.burst <= 0) a.shotCd = w.rocket || a.wid === 'harpoon' ? R(c.pause[0], c.pause[1]) : max(a.shotCd, R(c.pause[0], c.pause[1]) / (rate * rate));
  if (a.mag <= 0) { a.mag = w.mag; a.burst = 0; if (!w.rocket && a.wid !== 'harpoon') a.reloadT = w.reload; }
  return true;
}
function shootTarget(a, t, mul, rate, spr, lead = 1) {
  const vx = (t === G.player ? pl.vx : t.vx) * lead, vz = (t === G.player ? pl.vz : t.vz) * lead;
  const k = a.w?.rocket ? 0.15 : 0.66;
  return shootAt(a, t.pos.x, max(t.pos.y + t.height * k, t.kind === 'diver' ? 0.05 : -99), t.pos.z, vx, vz, mul, rate, spr);
}
function timers(a, dt) {
  a.stateT += dt; a.seenT += dt; a.shotCd -= dt; a.moveT -= dt;
  if (a.reloadT > 0) a.reloadT -= dt;
  if (a.limpT > 0) a.limpT -= dt;
  if (a.suppT > 0) a.suppT -= dt;
  if (a.alertCd > 0) a.alertCd -= dt;
  if (a.disarmT > 0 && (a.disarmT -= dt) <= 0) a.char?.setGun?.(a.w?.gun ?? 'none');
}

// ==================== ВРАГИ ====================
function enterCombat(a) {
  if (a.state === 'combat' || !a.alive || a.downed) return;
  a.setState('combat'); a.aware = 1; a.seenT = min(a.seenT, 1); a.shotCd = max(a.shotCd, R(0.4, 0.9)); a.aimT = 0; a.alarmed = true;
  if (a.alertCd <= 0) { a.alertCd = 6; alertBuddies(a, a.lx, a.lz, a.kind === 'officer' ? 80 : 40); }
  if (a.dog) releaseDog(a);
  if (G.player && d2(a, G.player) < 90) contact();
}
function contact() {
  squad.fight = 4;
  if (squad.order === 'quiet') {
    squad.order = 'follow'; squad.autoQuiet = false;
    bark('contact', 'Отряд: нас заметили, огонь!', 8);
  }
}
function alertBuddies(a, x, z, r) {
  for (let i = 0; i < G.enemies.length; i++) {
    const e = G.enemies[i];
    if (e === a || !usable(e) || e.state === 'combat' || d2(e, a) > r) continue;
    investigate(e, x + R(-3, 3), z + R(-3, 3), true);
  }
}
function investigate(e, x, z, alarmed) {
  e.ix = x; e.iz = z;
  if (alarmed) { e.alarmed = true; e.aware = max(e.aware, 0.6); if (e.dog) releaseDog(e); }
  if (e.state === 'investigate') { e.stateT = min(e.stateT, 8); e.lookT = 0; return; }
  e.setState('investigate'); e.lookT = 0;
}
function releaseDog(h) {
  const d = h.dog; if (!d || !d.alive || d.released) return;
  d.released = true; d.tgt = h.tgt; d.lx = h.state === 'combat' ? h.lx : h.ix ?? h.lx; d.lz = h.state === 'combat' ? h.lz : h.iz ?? h.lz;
  d.seenT = 0; d.setState('combat');
}
const baseState = a => a.patrol ? 'patrol' : 'idle';

function enemyThink(a, dk) {
  const P = G.player, combat = a.state === 'combat', alert = combat || a.state === 'search' || (a.state === 'investigate' && a.alarmed);
  const view = a.cfg.view * (alert && a.kind !== 'sniper' ? 1.25 : 1), cone = a.kind === 'dog' ? -1 : combat ? -0.5 : alert ? -0.17 : 0.5;
  const fx = -sin(a.yaw), fz = -cos(a.yaw);
  let b1 = null, s1 = -9, b2 = null, s2 = -9;
  for (let i = -1; i < G.allies.length; i++) {
    const t = i < 0 ? P : G.allies[i];
    if (!t || !t.alive) continue;
    const cr = isCrouched(t);
    let rng = view * (cr && !combat ? 0.65 : 1);
    if (i >= 0 && squad.order === 'quiet') rng *= 0.5;
    const dx = t.pos.x - a.pos.x, dz = t.pos.z - a.pos.z, d = hypot(dx, dz, t.pos.y - a.pos.y);
    if (d > rng) continue;
    const near = d < (cr ? 1.8 : 3.5);
    if (!near && (dx * fx + dz * fz) / (d || 1) < cone) continue;
    if (a.cfg.arc && abs(angDiff(yawTo(a, t.pos.x, t.pos.z), a.baseYaw)) > a.cfg.arc) continue;
    const s = 1 - d / rng + (t === a.tgt ? 0.15 : 0) + (i >= 0 ? 0 : pl.att > 3 && t !== a.tgt ? -0.3 : 0.05);
    if (s > s1) { b2 = b1; s2 = s1; b1 = t; s1 = s; } else if (s > s2) { b2 = t; s2 = s; }
  }
  let t = null;
  if (b1 && canSee(a, b1)) t = b1; else if (b2 && canSee(a, b2)) t = b2;
  a.vis = !!t;
  if (t) {
    a.tgt = t; a.lx = t.pos.x; a.lz = t.pos.z; a.ly = t.pos.y; a.seenT = 0;
    if (!combat) {
      const k = clamp(t === b1 ? s1 : s2, 0, 1), sp = speedOf(t);
      a.aware += dk * (0.35 + 2.4 * k * k) * (isCrouched(t) ? 0.5 : 1) * (sp > 4 ? 1.6 : sp > 0.6 ? 1.25 : 1) * (alert ? 2.5 : 1);
      if (a.aware >= 1) enterCombat(a);
      else if (a.aware > 0.45 && a.state !== 'investigate') investigate(a, a.lx, a.lz, false);
    }
  } else if (!combat) a.aware = max(0, a.aware - dk * 0.12);
  // игрок сам увидел врага
  if (!a.spotted && losLeft > 0 && P) {
    const dx = a.pos.x - P.pos.x, dz = a.pos.z - P.pos.z, d = hypot(dx, dz);
    if (d < 110 && (-sin(P.yaw) * dx - cos(P.yaw) * dz) / (d || 1) > 0.75 && ((t === P) || canSee(a, P))) a.spotted = true;
  }
}

function scan(a) { a.wantYaw = a.baseYaw + sin(T * 0.35 + a.phase) * (a.cfg.arc ?? 1.1) * 0.8; }

function enemyAct(a, dt) {
  const c = a.cfg;
  a.crouch = false; a.aiming = a.state === 'combat' && a.seenT < 4;
  switch (a.state) {
    case 'idle':
      if (c.fixed) { brake(a, dt); scan(a); break; }
      if (a.moveT <= 0) {
        a.moveT = R(4, 9); a.gx = a.hx + R(-4, 4); a.gz = a.hz + R(-4, 4);
        if (wDepth(a.gx, a.gz) > 0.3) { a.gx = a.hx; a.gz = a.hz; }
      }
      if (moveTo(a, a.gx, a.gz, 1.3, dt, 0.6)) a.wantYaw = a.baseYaw + sin(T * 0.4 + a.phase) * 1.4; else faceMove(a);
      break;
    case 'patrol': {
      const p = a.patrol[a.pi];
      if (a.waitT > 0) { a.waitT -= dt; brake(a, dt); a.wantYaw = a.waitYaw + sin(a.waitT * 1.6) * 0.9; break; }
      if (moveTo(a, p.x, p.z, 1.6, dt, 0.9) || a.stuck > 6) {
        a.stuck = 0; a.pi = (a.pi + 1) % a.patrol.length;
        a.waitT = random() < 0.5 ? R(1.5, 3.5) : 0; a.waitYaw = a.yaw;
      } else faceMove(a);
      break;
    }
    case 'investigate': {
      if (c.fixed) { brake(a, dt); a.wantYaw = yawTo(a, a.ix, a.iz); if (a.stateT > 9) calm(a); break; }
      if (!a.lookT && !moveTo(a, a.ix, a.iz, a.alarmed ? (c.run ?? 4) * 0.9 : 2.2, dt, 2.5) && a.stateT < 26) { faceMove(a); break; }
      if (!a.lookT) a.waitYaw = a.yaw;
      a.lookT = (a.lookT || 0) + dt; brake(a, dt);
      a.wantYaw = a.waitYaw + sin(a.lookT * 1.5) * 1.8;
      if (a.lookT > 4.5) { if (a.alarmed) { a.lx = a.ix; a.lz = a.iz; a.setState('search'); } else calm(a); }
      break;
    }
    case 'combat': enemyCombat(a, dt); break;
    case 'search':
      if (a.stateT > 17) { calm(a); break; }
      if (c.fixed) { brake(a, dt); a.wantYaw = yawTo(a, a.lx, a.lz) + sin(a.stateT) * 0.5; break; }
      if (a.moveT <= 0) { a.moveT = R(3, 4.5); a.gx = a.lx + R(-12, 12); a.gz = a.lz + R(-12, 12); }
      if (moveTo(a, a.gx, a.gz, 2.4, dt, 1)) a.wantYaw += dt * 1.2; else faceMove(a);
      break;
    case 'return':
      if (moveTo(a, a.gx, a.gz, 1.8, dt, 1.2) || a.stateT > 60) a.setState(baseState(a)); else faceMove(a);
      break;
  }
}
function calm(a) {
  a.alarmed = false; a.aware = 0; a.tgt = null; a.vis = false; a.setState('return');
  if (a.cfg.fixed) { a.setState('idle'); return; }
  if (a.patrol) { a.gx = a.patrol[a.pi].x; a.gz = a.patrol[a.pi].z; } else { a.gx = a.hx; a.gz = a.hz; }
}
function enemyCombat(a, dt) {
  const c = a.cfg, t = a.tgt;
  if (!t || !t.alive) { a.tgt = null; a.vis = false; }
  if (a.seenT > (c.fixed ? 9 : 8)) { a.setState('search'); a.aimT = 0; return; }
  if (a.kind === 'officer' && a.alertCd <= 0) { a.alertCd = 6; alertBuddies(a, a.lx, a.lz, 80); }
  const d = dXZ(a, a.lx, a.lz);
  a.wantYaw = yawTo(a, a.lx, a.lz);
  if (a.cfg.arc) a.wantYaw = a.baseYaw + clamp(angDiff(a.wantYaw, a.baseYaw), -a.cfg.arc, a.cfg.arc);
  // --- перемещение ---
  if (c.fixed) brake(a, dt);
  else if (a.disarmT > 0 || (a.suppT > 0 && a.kind !== 'heavy')) { a.crouch = true; brake(a, dt); }
  else {
    if (a.moveT <= 0) {
      a.moveT = R(1.3, 2.8); a.hasGoal = true; a.stay = false;
      const ux = (a.lx - a.pos.x) / (d || 1), uz = (a.lz - a.pos.z) / (d || 1);
      if (!a.vis && a.seenT > 2.5 && a.kind !== 'officer' && a.kind !== 'grenadier') { a.gx = a.lx; a.gz = a.lz; }
      else if (d > c.far) { const s = min(d - c.far + 2, 12), w = R(-4, 4); a.gx = a.pos.x + ux * s - uz * w; a.gz = a.pos.z + uz * s + ux * w; }
      else if (d < c.near) { const w = R(-5, 5); a.gx = a.pos.x - ux * 7 - uz * w; a.gz = a.pos.z - uz * 7 + ux * w; if (a.kind === 'heavy') a.stay = true; }
      else if (a.kind !== 'assault' && a.kind !== 'heavy' && random() < 0.3 && findCover(a, a.pos.x, a.pos.z, a.lx, a.lz, 7, 6)) a.moveT = R(3, 5);
      else if (random() < (a.kind === 'assault' ? 0.15 : 0.4)) { a.stay = true; a.crouchStay = random() < 0.6 && a.kind !== 'heavy'; }
      else { const s = (random() < 0.5 ? -1 : 1) * R(3, 7); a.gx = a.pos.x - uz * s; a.gz = a.pos.z + ux * s; }
    }
    if (a.stay) { brake(a, dt); a.crouch = !!a.crouchStay && a.vis; }
    else if (a.hasGoal) {
      const far = d > (c.far ?? 30) + 6;
      if (moveTo(a, a.gx, a.gz, far ? c.run : min(c.run, 2.9), dt, 0.6)) a.crouch = a.vis && a.kind !== 'heavy' && a.kind !== 'assault';
      else if (!a.vis && a.seenT > 1.2) faceMove(a);
    }
  }
  // --- огонь ---
  if (!a.tgt) { a.aimT = 0; return; }
  if (!a.vis) {
    a.aimT = max(0, a.aimT - dt * 2);
    // короткая стрельба вслед
    if (a.seenT < 1.2 && !c.aimTime) shootAt(a, a.lx, a.ly + 1.1, a.lz, 0, 0, ENEMY_DMG, 1, c.spr * 1.3);
    return;
  }
  let spr = c.spr;
  if (speedOf(a.tgt) > 4) spr *= 1.3;
  if (a.tgt === G.player && pl.att > 4) spr *= 1.35;       // толпа не должна расстреливать игрока мгновенно
  if (a.suppT > 0) spr *= 1.6;
  if (a.stateT < 1.5) spr *= 1.3;
  if (c.aimTime) {                     // снайпер и гранатомётчик заметно целятся перед выстрелом
    if (a.kind === 'grenadier' && (d < 12 || d > 70)) { a.aimT = 0; return; }
    if (a.shotCd > 0 || a.reloadT > 0 || a.disarmT > 0) { a.aimT = 0; return; }
    a.aimT += dt;
    if (a.aimT >= c.aimTime && shootTarget(a, a.tgt, a.kind === 'grenadier' ? 0.6 : ENEMY_DMG, 1, spr, a.kind === 'sniper' ? 0.6 : 0.8)) a.aimT = 0;
    return;
  }
  shootTarget(a, a.tgt, ENEMY_DMG, 1, spr);
}
// --- собака ---
const biteInfo = { dir: new THREE.Vector3(), point: new THREE.Vector3(), owner: null };
function strike(a, t, dmg) {
  biteInfo.dir.set(t.pos.x - a.pos.x, 0, t.pos.z - a.pos.z).normalize();
  biteInfo.point.set(t.pos.x, t.pos.y + min(0.9, t.height * 0.6), t.pos.z); biteInfo.owner = a;
  t.onHit(dmg, 'melee', biteInfo);
}
function dogAct(a, dt) {
  const h = a.owner;
  if (!a.released) {
    if (a.state === 'combat' || a.state === 'investigate') { a.released = true; a.setState('combat'); return; }
    a.setState('idle');
    if (!h || !h.alive || h.downed) { brake(a, dt); a.wantYaw = a.baseYaw + sin(T * 0.5 + a.phase); return; }
    const ax = h.pos.x + cos(h.yaw) * 1.1, az = h.pos.z - sin(h.yaw) * 1.1, d = dXZ(a, ax, az);
    if (moveTo(a, ax, az, clamp(d * 1.6, 0.8, 6), dt, 0.6)) a.wantYaw = h.yaw; else faceMove(a);
    return;
  }
  let t = a.tgt;
  if (!t || !t.alive || a.moveT <= 0) {
    a.moveT = 2; let bd = 45; const old = t; t = null;
    for (let i = -1; i < G.allies.length; i++) {
      const q = i < 0 ? G.player : G.allies[i]; if (!q?.alive) continue;
      const d = d2(a, q) * (q === old ? 0.75 : 1); if (d < bd) { bd = d; t = q; }
    }
    a.tgt = t;
  }
  if (t && d2(a, t) < 28) { a.lx = t.pos.x; a.lz = t.pos.z; a.seenT = 0; }     // чует добычу
  if (a.seenT > 9 || dXZ(a, a.hx, a.hz) > 110) { a.released = false; a.alarmed = false; a.aware = 0; a.tgt = null; a.setState('idle'); return; }
  a.state = 'combat';
  if (a.biteCd > 0) {                      // отскок после укуса
    a.biteCd -= dt;
    if (a.biteCd > 0.45) { moveTo(a, a.gx, a.gz, 4, dt, 0.3); faceMove(a); return; }
  }
  const d = moveTo(a, a.lx, a.lz, 7.5, dt, 0.9); faceMove(a);
  if (d) a.wantYaw = yawTo(a, a.lx, a.lz);
  if (t && !(a.biteCd > 0) && d2(a, t) < 1.35 && abs(t.pos.y - a.pos.y) < 1.3) {
    strike(a, t, 18);
    a.biteCd = 1.2; const an = R(0, 6.28); a.gx = a.pos.x + sin(an) * 3; a.gz = a.pos.z + cos(an) * 3;
  }
}
// --- дрон ---
function droneAct(a, dt) {
  const W = G.world;
  a.aiming = a.state === 'combat';
  if (a.state !== 'combat') {
    if (a.state === 'investigate' && a.stateT < 10) { if (moveTo(a, a.ix, a.iz, 4, dt, 6)) a.wantYaw += dt; else faceMove(a); return; }
    if (a.state === 'search' && a.stateT < 9) { a.wantYaw += dt * 1.4; brake(a, dt); return; }
    if (a.state !== 'patrol') { a.alarmed = false; a.aware = 0; a.setState('patrol'); }
    if (moveTo(a, a.gx, a.gz, 3, dt, 1) || a.moveT <= 0) {
      a.moveT = 14; a.leg = -(a.leg || 1);
      a.gz = a.hz + a.leg * R(10, 24);
      a.gx = W?.creekX && abs(W.creekX(a.hz) - a.hx) < 25 ? W.creekX(a.gz) : a.hx + R(-10, 10);
    }
    faceMove(a); return;
  }
  const t = a.tgt;
  if (!t || !t.alive || a.seenT > 7) { a.ram = 0; a.setState('search'); return; }
  const d = dXZ(a, a.lx, a.lz), ux = (a.lx - a.pos.x) / (d || 1), uz = (a.lz - a.pos.z) / (d || 1);
  a.ramCd = (a.ramCd ?? 3) - dt;
  if (a.ram > 0) {
    a.ram -= dt; moveTo(a, t.pos.x, t.pos.z, 11, dt, 0.2); a.wantYaw = yawTo(a, t.pos.x, t.pos.z);
    if (d2(a, t) < 0.95 && abs(a.pos.y - t.pos.y - 0.8) < 1.1) { strike(a, t, 14); a.hp -= 5; a.ram = 0; a.ramCd = R(4, 6); a.moveT = 0; if (a.hp <= 0) die(a, t); }
    else if (a.ram <= 0) a.ramCd = R(3, 5);
    return;
  }
  if (a.vis && d < 14 && a.ramCd <= 0) { a.ram = 1.6; return; }
  if (a.moveT <= 0) {
    a.moveT = R(0.8, 1.7); const s = R(4, 8) * (random() < 0.5 ? -1 : 1), f = d > 15 ? 6 : d < 9 ? -5 : 0;
    a.gx = a.pos.x + ux * f - uz * s; a.gz = a.pos.z + uz * f + ux * s;
  }
  moveTo(a, a.gx, a.gz, 6, dt, 0.5);
  a.wantYaw = yawTo(a, a.lx, a.lz);
  if (a.vis) shootTarget(a, t, ENEMY_DMG, 1, a.cfg.spr);
}
// --- водолаз ---
function waterGoal(a, x, z, r) {
  for (let i = 0; i < 6; i++) {
    const gx = x + R(-r, r), gz = z + R(-r, r);
    if (wDepth(gx, gz) > 0.7) { a.gx = gx; a.gz = gz; return; }
  }
  a.gx = a.hx; a.gz = a.hz;
}
function diverAct(a, dt) {
  a.crouch = !a.surfaced; a.aiming = !!a.surfaced;
  if (a.state !== 'combat') {
    a.surfaced = false;
    if (a.state !== 'idle' && a.stateT > 12) { a.alarmed = false; a.aware = 0; a.setState('idle'); }
    if (a.moveT <= 0) { a.moveT = R(4, 8); if (a.state === 'idle') waterGoal(a, a.hx, a.hz, 9); else waterGoal(a, a.state === 'search' ? a.lx : a.ix ?? a.lx, a.state === 'search' ? a.lz : a.iz ?? a.lz, 10); }
    if (moveTo(a, a.gx, a.gz, 1.3, dt, 0.6)) a.wantYaw = a.yaw + 0.3; else faceMove(a);
    return;
  }
  if (!a.tgt || !a.tgt.alive || a.seenT > 9) { a.surfaced = false; a.setState('search'); return; }
  const d = dXZ(a, a.lx, a.lz);
  if (a.vis && d < 30 && a.shotCd < 0.9) {        // всплыл — прицелился — выстрелил — нырнул
    a.surfaced = true; brake(a, dt); a.wantYaw = yawTo(a, a.lx, a.lz);
    if (a.height > 1.4) shootTarget(a, a.tgt, ENEMY_DMG, 1, a.cfg.spr, 0.8);
    return;
  }
  a.surfaced = false;
  if (a.moveT <= 0) { a.moveT = R(1.6, 3); if (d > a.cfg.far) waterGoal(a, (a.pos.x + a.lx) / 2, (a.pos.z + a.lz) / 2, 8); else waterGoal(a, a.pos.x, a.pos.z, 7); }
  if (moveTo(a, a.gx, a.gz, 2.4, dt, 0.5)) a.wantYaw = yawTo(a, a.lx, a.lz); else faceMove(a);
}
// блик прицела — предупреждение о выстреле снайпера
function glint(a) {
  if (!a.glint) {
    if (a.aimT <= 0 || !G.scene) return;
    if (!glintTex) {
      const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d');
      const g = x.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, '#fff'); g.addColorStop(0.25, 'rgba(255,230,200,.8)'); g.addColorStop(1, 'rgba(255,120,60,0)');
      x.fillStyle = g; x.fillRect(0, 0, 32, 32); glintTex = new THREE.CanvasTexture(c);
    }
    a.glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: glintTex, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
    G.scene.add(a.glint);
  }
  const on = a.active && a.aimT > 0.15; a.glint.visible = on;
  if (!on) return;
  const k = a.aimT / a.cfg.aimTime;
  a.glint.position.set(a.pos.x - sin(a.yaw) * 0.8, a.eyeY(), a.pos.z - cos(a.yaw) * 0.8);
  a.glint.scale.setScalar(0.25 + k * k * 1.5);
}

function updateEnemy(a, dt) {
  const P = G.player, dp = d2(a, P);
  a.active = dp < ACTIVE_R;
  if (a.char) a.char.group.visible = a.active;
  if (!a.active) { if (a.glint) a.glint.visible = false; return; }
  if (!a.alive) {
    if (a.kind === 'drone') {               // падает
      const g = max(groundAt(a.pos.x, a.pos.z, a.pos.y), -0.2);
      if (a.pos.y > g) { a.vy = (a.vy || 0) + 9.8 * dt; a.pos.y = max(g, a.pos.y - a.vy * dt); }
    } else settleBody(a, dt);
    return;
  }
  if (a.downed) {
    a.downT += dt; brake(a, dt); settle(a, dt);
    if (a.downT > 10) die(a, null);
    return;
  }
  timers(a, dt);
  a.thinkT -= dt;
  if (a.thinkT <= 0 && losLeft >= 3) {
    const step = dp > 90 && a.kind !== 'sniper' ? 0.5 : 0.3;
    enemyThink(a, step - a.thinkT); a.thinkT = step * R(0.9, 1.1);
  }
  if (a.kind === 'dog') dogAct(a, dt);
  else if (a.kind === 'drone') droneAct(a, dt);
  else if (a.kind === 'diver') diverAct(a, dt);
  else enemyAct(a, dt);
  if (!a.alive) return;
  settle(a, dt);
  if (a.kind === 'sniper') glint(a);
}
function settleBody(a, dt) {
  const g = max(groundAt(a.pos.x, a.pos.z, a.pos.y + 0.3), -0.45);
  if (a.pos.y > g) { a.vy = (a.vy || 0) + 14 * dt; a.pos.y = max(g, a.pos.y - a.vy * dt); } else { a.pos.y = g; a.vy = 0; }
}

// ==================== ОТРЯД ====================
function allyMayFire(a) {
  if (squad.coverT > 0) return true;
  if (a.provokedT > 0) return true;
  return squad.order !== 'stop' && squad.order !== 'quiet';
}
function allyThink(a) {
  const range = a.cfg.range;
  let b1 = null, s1 = 1e9, b2 = null, s2 = 1e9;
  const foc = squad.focus;
  if (usable(foc) && d2(a, foc) < range * 1.3) { b1 = foc; s1 = -1; }
  for (let i = 0; i < G.enemies.length; i++) {
    const e = G.enemies[i];
    if (!e.active || !usable(e) || e === foc) continue;
    let d = d2(a, e); if (d > range) continue;
    if (e.kind === 'diver' && !e.surfaced && d > 12) continue;
    if (e === a.tgt) d *= 0.7; if (e.state !== 'combat') d *= 1.25;
    if (d < s1) { b2 = b1; s2 = s1; b1 = e; s1 = d; } else if (d < s2) { b2 = e; s2 = d; }
  }
  a.peek = false;
  let t = null;
  if (b1) {
    if (canSee(a, b1)) t = b1;
    else if (a.crouch && canSee(a, b1, true)) { t = b1; a.peek = true; }
    else if (b2 && canSee(a, b2)) t = b2;
  }
  a.vis = !!t; a.tgt = t;
  if (t) {
    a.seenT = 0; a.lx = t.pos.x; a.lz = t.pos.z; a.ly = t.pos.y;
    if (!t.spotted) { t.spotted = true; bark('spot', `${a.cfg.name}: вижу врага — ${t.name.toLowerCase()}`, 9); }
  }
  // цель подавления для «Прикрой»
  if (squad.coverT > 0) {
    let s = t, bd = 85;
    if (!s) for (let i = 0; i < G.enemies.length; i++) {
      const e = G.enemies[i]; if (!e.active || !usable(e) || !e.spotted) continue;
      const d = d2(a, e); if (d < bd) { bd = d; s = e; }
    }
    a.sup = s;
    if (s) { s.suppT = 1.2; }
  }
}
function allySlot(a) {
  const P = G.player, s = a.cfg.slot, c = cos(squad.yaw), n = sin(squad.yaw), q = squad.order === 'quiet' ? 0.85 : 1;
  a.sx = P.pos.x + (c * s[0] + n * s[1]) * q; a.sz = P.pos.z + (-n * s[0] + c * s[1]) * q;
}
function followMove(a, dt, sprint) {
  const P = G.player, quiet = squad.order === 'quiet' && !sprint, dp = d2(a, P);
  allySlot(a);
  let gx = a.sx, gz = a.sz;
  const d = dXZ(a, gx, gz);
  // далеко, застрял или слот в воде — идём по следу игрока
  if (a.moveT <= 0) {
    a.moveT = 0.35; a.trail = -1;
    const wet = P.pos.y > 0.2 && wDepth(gx, gz) > 0.7;
    if ((dp > 13 || a.stuck > 1 || wet) && trN > 0) {
      let bi = -1, bd = 1e9;
      for (let i = max(0, trN - TRAIL); i < trN; i++) { const q = dXZ(a, trX[i % TRAIL], trZ[i % TRAIL]); if (q < bd) { bd = q; bi = i; } }
      if (bd < 25) a.trail = bi + 2;
      if (wet && a.trail >= trN - 1) a.trail = max(0, trN - 2 - Math.floor(-a.cfg.slot[0] * 0.2 + 1));
    }
  }
  if (a.trail >= 0 && a.trail < trN) { gx = trX[a.trail % TRAIL]; gz = trZ[a.trail % TRAIL]; }
  a.crouch = quiet;
  const start = a.going ? 0.6 : 1.7;
  if (d < start && dp > 1.1 && !(a.trail >= 0)) { a.going = false; brake(a, dt); a.crouch = quiet || (isCrouched(P) && pl.speed < 0.3); a.wantYaw = squad.yaw + a.cfg.slot[0] * -0.12; return true; }
  a.going = true;
  let v = clamp(max(d * 1.1, pl.speed * 0.95), 1.5, 6.4);
  if (dp < 7 && pl.speed < 3) v = min(v, 2.6);
  if (quiet) v = min(v, dp > 14 ? 3.4 : 2.1);
  if (sprint) v = 6.8;
  moveTo(a, gx, gz, v, dt, 0.35); faceMove(a);
  return false;
}
// отставший союзник вне поля зрения подтягивается к игроку
function catchUpTeleport(a, dt) {
  const P = G.player, dp = d2(a, P);
  a.farT = dp > 38 && a.speed < 1.2 ? (a.farT || 0) + dt : 0;
  if (dp < 75 && a.farT < 5) return;
  const n = sin(P.yaw), c = cos(P.yaw), s = a.cfg.slot;
  v1.set(P.pos.x + n * 11 + c * s[0], P.pos.y, P.pos.z + c * 11 - n * s[0]);
  if (wDepth(v1.x, v1.z) > 1) { v1.x = P.pos.x + n * 3 + c * s[0] * 0.4; v1.z = P.pos.z + c * 3 - n * s[0] * 0.4; }
  G.world?.resolveCircle?.(v1, a.radius);
  a.pos.set(v1.x, 0, v1.z);
  a.pos.y = groundAt(v1.x, v1.z, (G.world?.getH?.(v1.x, v1.z) ?? 0) + 0.5);
  a.farT = 0; a.stuck = 0; a.vx = a.vz = 0; a.trail = -1;
}
function setHold(a, cover) {
  a.gx = a.pos.x; a.gz = a.pos.z; a.holding = true;
  if (!cover) return;
  let tx = a.pos.x - sin(G.player.yaw) * 40, tz = a.pos.z - cos(G.player.yaw) * 40, bd = 80;
  for (const e of G.enemies) if (e.active && usable(e) && e.spotted) { const d = d2(a, e); if (d < bd) { bd = d; tx = e.pos.x; tz = e.pos.z; } }
  a.holdYaw = yawTo(a, tx, tz);
  findCover(a, a.pos.x, a.pos.z, tx, tz, 5, 12);
}
function holdMove(a, dt) {
  if (a.stuck > 3) { a.gx = a.pos.x; a.gz = a.pos.z; a.stuck = 0; }
  if (moveTo(a, a.gx, a.gz, 4, dt, 0.45)) { a.crouch = !a.peek; return true; }
  a.crouch = false; faceMove(a); return false;
}
function allyShoot(a, dt) {
  if (squad.coverT > 0) {
    const s = a.sup;
    if (usable(s)) {
      a.wantYaw = yawTo(a, s.pos.x, s.pos.z); a.aiming = true;
      if (s === a.tgt && a.vis) shootTarget(a, s, ALLY_DMG, 2, a.cfg.spr * 1.2);
      else shootAt(a, s.pos.x, s.pos.y + 1, s.pos.z, 0, 0, ALLY_DMG, 2, a.cfg.spr * 1.5);
    } else {                               // целей нет — прижимаем сектор, куда смотрит игрок
      const P = G.player, x = P.pos.x - sin(P.yaw) * 45, z = P.pos.z - cos(P.yaw) * 45;
      a.wantYaw = yawTo(a, x, z); a.aiming = true;
      shootAt(a, x, P.pos.y + 1.2, z, 0, 0, ALLY_DMG, 2, a.cfg.spr * 2);
    }
    return;
  }
  if (!a.vis || !usable(a.tgt) || !allyMayFire(a)) return;
  a.wantYaw = yawTo(a, a.tgt.pos.x, a.tgt.pos.z); a.aiming = true;
  shootTarget(a, a.tgt, ALLY_DMG, 1, a.cfg.spr);
}
function updateAlly(a, dt) {
  const P = G.player;
  if (!a.alive) {
    if (squad.carry?.body === a && squad.carry.phase === 2) return;
    settleBody(a, dt);
    if (a.inCamp) reviveTick(a, dt);
    return;
  }
  timers(a, dt);
  if (a.provokedT > 0) a.provokedT -= dt;
  a.thinkT -= dt;
  if (a.thinkT <= 0 && losLeft >= 3) { allyThink(a); a.thinkT = R(0.25, 0.35); }
  a.aiming = false; a.crouch = false;
  if (a.task === 'carry') { a.state = 'carry'; if (squad.carry?.phase === 1) carryWalk(a, dt); }   // фазу 2 ведёт updateCarry
  else if (a.task === 'hack') { a.state = 'hack'; hackTick(a, dt); }
  else if (a.task === 'heal') { a.state = 'heal'; healTick(a, dt); }
  else if (squad.regroupT > 0) { a.state = 'regroup'; if (followMove(a, dt, dXZ(a, a.sx ?? P.pos.x, a.sz ?? P.pos.z) > 2.5)) a.arrived = true; catchUpTeleport(a, dt); }
  else {
    const o = squad.order, dp = d2(a, P);
    // отряд сам встал в оборону, но далеко от игрока не отстаёт
    if (squad.autoHold && o === 'follow') { if (dp > 22) a.chase = true; else if (a.chase && dp < 9) { a.chase = false; setHold(a, true); } } else a.chase = false;
    const foc = squad.focus;
    if (o === 'stop') { a.state = 'stop'; brake(a, dt); a.crouch = !a.peek; }
    else if (squad.focusT > 0 && usable(foc) && a.tgt !== foc && dp < 35 && a.role !== 'medic') {
      a.state = 'fire'; moveTo(a, foc.pos.x, foc.pos.z, 3.6, dt, a.cfg.range * 0.5); faceMove(a);
      a.gx = a.pos.x; a.gz = a.pos.z;
    }
    else if (o === 'hold' || (squad.autoHold && o === 'follow' && !a.chase)) { a.state = a.vis ? 'combat' : 'hold'; if (!a.holding) setHold(a, true); if (holdMove(a, dt) && !a.vis && a.holdYaw !== undefined) a.wantYaw = a.holdYaw + sin(T * 0.5 + a.phase) * 0.5; }
    else { a.state = o === 'quiet' ? 'quiet' : 'follow'; a.holding = false; followMove(a, dt, false); catchUpTeleport(a, dt); }
    if (a.speed < 4.4) allyShoot(a, dt);
  }
  settle(a, dt);
}

// --- «Взломай/почини» ---
function nearestDevice(r) {
  let b = null, bd = r;
  const L = G.world?.devices; if (!L || !G.player) return null;
  for (const v of L) { if (v.done || (v.kind !== 'generator' && v.kind !== 'terminal')) continue; const d = dXZ(G.player, v.pos.x, v.pos.z); if (d < bd) { bd = d; b = v; } }
  return b;
}
function hackTick(a, dt) {
  const v = squad.hackDev;
  if (!v || v.done) { a.task = null; squad.hackDev = null; return; }
  const d = dXZ(a, v.pos.x, v.pos.z);
  if (a.workT <= 0 && !(d < 1.7 || (a.stuck > 1 && d < 3.2))) { moveTo(a, v.pos.x, v.pos.z, 4.6, dt, 1.4); faceMove(a); return; }
  brake(a, dt); a.wantYaw = yawTo(a, v.pos.x, v.pos.z); a.crouch = true;
  if (a.workT <= 0) bark('hackgo', 'Техник: работаю, прикройте!', 3);
  a.workT += dt;
  if (a.workT < HACK_T) return;
  v.done = true; a.task = null; a.workT = 0; squad.hackDev = null;
  bark('hackok', 'Техник: готово!', 1);
  G.mission?.onDevice?.(v);
}
// --- «Лечи» ---
function mostWounded(limit) {
  let b = null, br = limit;
  for (let i = -1; i < G.allies.length; i++) {
    const t = i < 0 ? G.player : G.allies[i]; if (!t?.alive) continue;
    const r = t.hp / (t.maxHp || 100); if (r < br) { br = r; b = t; }
  }
  return b;
}
function startHeal(m, t) {
  m.task = 'heal'; m.healTgt = t; m.workT = 0; m.stateT = 0;
  bark('heal', t === G.player ? 'Медик: держись, иду к тебе!' : t === m ? 'Медик: перевязываюсь' : `Медик: иду лечить — ${t.cfg.name.toLowerCase()}`, 3);
}
function healTick(a, dt) {
  const t = a.healTgt;
  if (!t || !t.alive || (a.workT <= 0 && a.stateT > 30)) { a.task = null; a.healTgt = null; squad.healCd = 5; return; }
  if (t !== a) {
    const d = d2(a, t);
    if (d > (a.workT > 0 ? 2.6 : 1.7)) { moveTo(a, t.pos.x, t.pos.z, 6.4, dt, 1.4); faceMove(a); return; }
    a.wantYaw = yawTo(a, t.pos.x, t.pos.z);
  }
  brake(a, dt); a.crouch = true; a.workT += dt;
  const n = HEAL_HP / HEAL_T * dt;
  if (t === G.player) t.hp = min(t.maxHp ?? 100, t.hp + n); else t.heal(n);
  if (a.workT >= HEAL_T || t.hp >= (t.maxHp ?? 100)) {
    a.task = null; a.healTgt = null; a.workT = 0; squad.healCd = 20;
    bark('healed', 'Медик: готово, как новенький', 2);
  }
}
// --- «Отнеси тело» ---
function nearestCamp(x, z) {
  let b = null, bd = 1e9;
  for (const s of G.world?.sites ?? []) if (s.type === 'aband') { const d = hypot(s.x - x, s.z - z); if (d < bd) { bd = d; b = s; } }
  return b;
}
function nearestBody() {
  let b = null, bd = 1e9;
  for (const a of G.allies) if (!a.alive && !a.inCamp) { const d = d2(a, G.player); if (d < bd) { bd = d; b = a; } }
  return b;
}
function pickCarriers(c) {
  for (const a of G.allies) if (a.task === 'carry') a.task = null;
  c.a = c.b = null;
  for (let n = 0; n < 2; n++) {
    let b = null, bd = 1e9;
    for (const a of G.allies) {
      if (!a.alive || a === c.a) continue;
      // занятых техника и медика берём в последнюю очередь
      const d = d2(a, c.body) + (a.task ? 60 : 0); if (d < bd) { bd = d; b = a; }
    }
    if (!b) break;
    if (b.task === 'hack') squad.hackDev = null;
    b.task = 'carry'; b.ready = false; b.stuck = 0; b.workT = 0; b.healTgt = null; if (n) c.b = b; else c.a = b;
  }
  return !!c.a;
}
function dropBody() {
  const c = squad.carry; if (!c) return;
  for (const a of G.allies) if (a.task === 'carry') { a.task = null; a.stuck = 0; }
  c.body.carried = false; c.body.deadT = 0;
  squad.carry = null;
}
function carryWalk(a, dt) {
  const b = squad.carry.body, off = squad.carry.b === a ? 0.8 : -0.8;
  // встаём с двух сторон тела
  if (moveTo(a, b.pos.x - sin(b.yaw) * off, b.pos.z - cos(b.yaw) * off, 5, dt, 0.7)) { a.wantYaw = yawTo(a, b.pos.x, b.pos.z); a.crouch = true; a.ready = true; } else { a.ready = false; faceMove(a); }
}
function updateCarry(dt) {
  const c = squad.carry; if (!c) return;
  const { a, b, body, camp } = c;
  if (body.alive) { dropBody(); return; }
  if (!a?.alive || (b && !b.alive)) {
    c.phase = 1; c.t = 0; body.carried = false; body.deadT = 0;
    if (!pickCarriers(c)) { dropBody(); bark('nocarry', 'Некому нести тело', 3); }
    return;
  }
  if (c.phase === 1) {
    c.t += dt;
    const late = c.t > 12;                 // кому-то мешает препятствие — берём как есть
    if ((a.ready || late && d2(a, body) < 4) && (!b || b.ready || late && d2(b, body) < 4)) {
      if (b && dXZ(b, camp.x, camp.z) < dXZ(a, camp.x, camp.z)) { c.a = b; c.b = a; }      // ведёт тот, кто ближе к лагерю
      c.phase = 2; body.carried = true; bark('lift', 'Отряд: взяли, несём', 2); }
    return;
  }
  // ведущий идёт к лагерю, второй — как прицеп
  const arrived = moveTo(a, camp.x, camp.z, b ? 2.5 : 1.5, dt, max(3.5, min(6, (camp.r || 12) * 0.4)));
  faceMove(a);
  if (b) {
    let dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z; const d = hypot(dx, dz) || 1; dx /= d; dz /= d;
    if (d > 2.05) {
      const m = min(d - 2.05, 3.4 * dt); b.pos.x += dx * m; b.pos.z += dz * m; b.speed = m / dt;
      G.world?.resolveCircle?.(b.pos, b.radius);
    } else b.speed = 0;
    b.vx = b.vz = 0; b.wantYaw = atan2(-dx, -dz);
    body.pos.set((a.pos.x + b.pos.x) / 2, (a.pos.y + b.pos.y) / 2, (a.pos.z + b.pos.z) / 2); body.yaw = b.wantYaw;
  } else {
    body.pos.set(a.pos.x + sin(a.yaw) * 0.9, a.pos.y, a.pos.z + cos(a.yaw) * 0.9); body.yaw = a.yaw;
  }
  if (arrived) {
    dropBody(); body.inCamp = true; body.revT = 0; body.camp = camp;
    bark('camp', 'Тело в лагере — приводим в чувство', 2);
  }
}
function reviveTick(a, dt) {
  a.revT = (a.revT || 0) + dt;
  if (a.revT < REVIVE_T) return;
  if (!(G.player.medkits > 0)) { bark('nomed', `Нужна аптечка, чтобы поднять: ${a.cfg.name.toLowerCase()}`, 14); return; }
  G.player.medkits--;
  standUp(a);
  bark('rev' + a.id, `${a.cfg.name} снова в строю!`, 1);
}
// после гибели игрока отряд собирается у контрольной точки; если погибли все — все поднимаются
function rally(c) {
  if (!c) return;
  clearTasks(true); squad.order = 'follow'; squad.autoHold = squad.autoQuiet = false; trN = 0; pl.init = false;
  const none = !G.allies.some(a => a.alive), w = c.yaw || 0, cs = cos(w), sn = sin(w);
  for (const a of G.allies) {
    if (none) standUp(a); else if (!a.alive) continue;
    if (!none && dXZ(a, c.x, c.z) < 45) continue;
    const s = a.cfg.slot;
    a.pos.x = c.x + cs * s[0] + sn * s[1]; a.pos.z = c.z - sn * s[0] + cs * s[1]; a.pos.y = groundAt(a.pos.x, a.pos.z);
    G.world?.resolveCircle?.(a.pos, a.radius); a.pos.y = groundAt(a.pos.x, a.pos.z);
    a.vx = a.vz = a.speed = 0; a.state = 'follow'; a.tgt = null;
  }
}
function standUp(a) {
  a.alive = true; a.inCamp = false; a.hp = a.maxHp * 0.6; a.height = a.h0; a.state = 'follow'; a.task = null; a.deadT = 0; a.holding = false; a.stuck = 0;
  a.reloadT = a.limpT = a.disarmT = 0; a.mag = a.w.mag; a.char?.setGun?.(a.w.gun);
}

// ---------- команды ----------
function pickCrosshair() {
  const P = G.player, e0 = P.eye?.() ?? v1.copy(P.pos).setY(P.pos.y + 1.6), dir = P.aimDir?.() ?? v2.set(-sin(P.yaw), 0, -cos(P.yaw));
  let b = null, bs = 0.45, nb = null, nd = 80;
  for (const e of G.enemies) {
    if (!usable(e) || !e.active) continue;
    const dx = e.pos.x - e0.x, dy = e.pos.y + e.height * 0.6 - e0.y, dz = e.pos.z - e0.z, d = hypot(dx, dy, dz) || 1;
    if (!e.spotted && d > 60) continue;         // незамеченных вдали не выдаём
    const an = Math.acos(clamp((dx * dir.x + dy * dir.y + dz * dir.z) / d, -1, 1)) + d * 0.002 + (e.spotted ? 0 : 0.1);
    if (an < bs) { bs = an; b = e; }
    if (e.spotted && d < nd) { nd = d; nb = e; }
  }
  return b ?? nb;
}
function clearTasks(all) {
  for (const a of G.allies) {
    a.holding = false; a.chase = false; a.stuck = 0;
    if (all && a.alive) { a.task = null; a.healTgt = null; a.workT = 0; }
  }
  if (all) { squad.hackDev = null; dropBody(); }
}
function setOrder(o) {
  squad.order = o; squad.autoHold = false; squad.autoQuiet = false; squad.focus = null; squad.focusT = 0; squad.coverT = 0; squad.regroupT = 0;
  clearTasks(false);
}
function command(id, ctx) {
  if (!G.player || !G.allies.length) return;
  const living = G.allies.some(a => a.alive);
  if (!living) { G.ui?.toast?.('Отряд не отвечает…'); return; }
  const say = t => G.ui?.toast?.(t);
  switch (id) {
    case 'follow': setOrder('follow'); squad.noAuto = T + 5; say('Отряд: идём за тобой'); break;
    case 'stop': setOrder('stop'); say('Отряд: стоим, тихо'); break;
    case 'hold':
      setOrder('hold'); for (const a of G.allies) if (a.alive && !a.task) setHold(a, true);
      say('Отряд: держим позицию'); break;
    case 'quiet': setOrder('quiet'); say('Отряд: идём тихо'); break;
    case 'regroup': setOrder('follow'); clearTasks(true); squad.regroupT = 10; for (const a of G.allies) { a.arrived = false; allySlot(a); } say('Отряд: бегом к тебе!'); break;
    case 'fire': {
      const t = usable(ctx?.target) && ctx.target.team === 'enemy' ? ctx.target : pickCrosshair();
      if (!t) { say('Отряд: не вижу цели'); break; }
      freeFire(); squad.focus = t; squad.focusT = 14; t.spotted = true;
      say(`Отряд: огонь — ${t.name.toLowerCase()}!`); break;
    }
    case 'cover': freeFire(); squad.coverT = 8; for (const a of G.allies) { a.thinkT = min(a.thinkT, random() * 0.15); a.shotCd = min(a.shotCd, 0.3); } say('Отряд: прикрываем!'); break;
    case 'hack': {
      const t = allyBy('tech'); if (!t?.alive) { say('Техник не может помочь'); break; }
      const v = ctx?.device && !ctx.device.done && ctx.device.kind !== 'ladder' ? ctx.device : nearestDevice(30);
      if (!v) { say('Техник: здесь нечего чинить'); break; }
      if (v.id === 'term_F' && !(G.player.keycards > 0)) { say('Терминал заблокирован: нужна ключ-карта из лагеря «Альфа»'); break; }
      if (t.task === 'carry') dropBody();
      t.task = 'hack'; t.workT = 0; t.stuck = 0; squad.hackDev = v; say(`Техник: иду — ${(v.label || 'устройство').toLowerCase()}`); break;
    }
    case 'heal': {
      const m = allyBy('medic'); if (!m?.alive) { say('Медик не может помочь'); break; }
      const t = mostWounded(0.995); if (!t) { say('Медик: все целы'); break; }
      if (m.task === 'carry') dropBody();
      startHeal(m, t); break;
    }
    case 'carry': {
      if (squad.carry) { say('Отряд: уже несём'); break; }
      const b = nearestBody(); if (!b) { say('Отряд: все живы'); break; }
      const camp = nearestCamp(b.pos.x, b.pos.z); if (!camp) { say('Рядом нет заброшенного лагеря'); break; }
      const c = { body: b, camp, a: null, b: null, phase: 1, t: 0 };
      if (!pickCarriers(c)) { say('Некому нести тело'); break; }
      squad.carry = c; say(`Отряд: несём — ${b.cfg.name.toLowerCase()}, ${camp.name || 'лагерь'}`); break;
    }
    case 'leave': if (squad.carry) { dropBody(); say('Отряд: оставляем тело'); } else say('Отряд: никого не несём'); break;
  }
}
function freeFire() {        // приказ стрелять отменяет «тихо» и «стой»
  if (squad.order === 'quiet') squad.order = 'follow'; else if (squad.order === 'stop') { squad.order = 'hold'; clearTasks(false); }
  squad.autoQuiet = false; squad.regroupT = 0;
}
function orderName() {
  const s = squad;
  if (s.regroupT > 0) return ORDER_NAMES.regroup;
  if (s.coverT > 0) return ORDER_NAMES.cover;
  if (s.focusT > 0) return ORDER_NAMES.fire;
  if (s.carry) return ORDER_NAMES.carry;
  if (s.hackDev) return ORDER_NAMES.hack;
  for (const a of G.allies) if (a.task === 'heal') return ORDER_NAMES.heal;
  return ORDER_NAMES[s.autoHold && s.order === 'follow' ? 'hold' : s.order];
}
function towerAlive(s) { for (const e of G.enemies) if (e.site === s.id && usable(e)) return true; return false; }
function nearTower(r) {
  for (const s of G.world?.sites ?? []) if (s.type === 'tower' && dXZ(G.player, s.x, s.z) < r && towerAlive(s)) return s;
  return null;
}
function suggest() {
  if (!G.player || !G.allies.length) return null;
  let living = false; for (const a of G.allies) if (a.alive) living = true;
  if (!living) return null;
  if (!squad.carry && !fighting()) { const b = nearestBody(); if (b) { const c = nearestCamp(b.pos.x, b.pos.z); if (c && dXZ(b, c.x, c.z) < 120) return 'carry'; } }
  const m = allyBy('medic');
  if (m?.alive && m.task !== 'heal' && mostWounded(0.45)) return 'heal';
  if (fighting()) return 'cover';
  const t = allyBy('tech');
  if (t?.alive && t.task !== 'hack' && nearestDevice(30)) return 'hack';
  if (squad.order !== 'quiet' && nearTower(65)) return 'quiet';
  return null;
}
function noise(pos, radius, team) {
  if (team === 'ally') {
    for (let i = 0; i < G.enemies.length; i++) {
      const e = G.enemies[i];
      if (!e.active || !usable(e) || e.state === 'combat' || T < (e.hearT || 0)) continue;
      const d = dXZ(e, pos.x, pos.z); if (d > radius) continue;
      e.hearT = T + 1.2;
      e.aware = min(0.9, max(e.aware, 0.35 + 0.4 * (1 - d / radius)));
      if (e.kind === 'dog' && !e.released) { if (d < 25) { e.lx = pos.x; e.lz = pos.z; e.seenT = 0; e.released = true; e.setState('combat'); } continue; }
      const j = 2 + d * 0.12;
      investigate(e, pos.x + R(-j, j), pos.z + R(-j, j), d < radius * 0.4);
    }
  } else if (G.player && dXZ(G.player, pos.x, pos.z) < radius) squad.fight = max(squad.fight, 2.5);
}

// ---------- общее обновление отряда ----------
function squadTick(dt) {
  const P = G.player;
  if (!pl.init) { pl.x = P.pos.x; pl.z = P.pos.z; pl.init = true; }
  const mx = P.pos.x - pl.x, mz = P.pos.z - pl.z, jump = hypot(mx, mz) > 5, k = min(1, dt * 10);
  pl.vx += ((jump || dt <= 0 ? 0 : mx / dt) - pl.vx) * k; pl.vz += ((jump || dt <= 0 ? 0 : mz / dt) - pl.vz) * k;
  pl.x = P.pos.x; pl.z = P.pos.z; pl.speed = hypot(pl.vx, pl.vz);
  if (hypot(mx, mz) > 25) trN = 0;                     // телепорт/возрождение
  const li = (trN - 1 + TRAIL) % TRAIL;
  if (!trN || hypot(trX[li] - pl.x, trZ[li] - pl.z) > 1.5) { trX[trN % TRAIL] = pl.x; trZ[trN % TRAIL] = pl.z; trN++; }
  // клин поворачивает плавно, чтобы отряд не метался, пока игрок осматривается
  squad.yaw += angDiff(P.yaw, squad.yaw) * min(1, dt * (pl.speed > 1 ? 2.5 : 1));

  squad.fight = max(0, squad.fight - dt); squad.coverT = max(0, squad.coverT - dt); squad.healCd -= dt;
  if (squad.focusT > 0 && ((squad.focusT -= dt) <= 0 || !usable(squad.focus))) {
    if (squad.focus && !usable(squad.focus)) bark('down', 'Отряд: цель поражена', 3);
    squad.focusT = 0; squad.focus = null; for (const a of G.allies) a.holding = false;
  }
  if (squad.regroupT > 0) {
    squad.regroupT -= dt; let all = true;
    for (let i = 0; i < G.allies.length; i++) if (G.allies[i].alive && !G.allies[i].arrived) all = false;
    if (all) { squad.regroupT = 0; }
    if (squad.regroupT <= 0) squad.noAuto = T + 3;
  }
  slowT -= dt;
  if (slowT > 0) return;
  slowT = 0.25; pl.att = 0;
  for (let i = 0; i < G.enemies.length; i++) { const e = G.enemies[i]; if (e.active && e.vis && e.tgt === P && e.state === 'combat') pl.att++; }
  for (let i = 0; i < G.enemies.length; i++) {
    const e = G.enemies[i];
    if (e.active && e.state === 'combat' && usable(e) && d2(e, P) < 90 && e.seenT < 5) { if (squad.order === 'quiet') contact(); squad.fight = max(squad.fight, 4); break; }
  }
  if (fighting()) {
    if (squad.order === 'follow' && !squad.autoHold && squad.regroupT <= 0 && T > (squad.noAuto || 0)) {
      squad.autoHold = true; for (const a of G.allies) a.holding = false;
      if (T - squad.lastFight > 15) bark('ahold', 'Отряд: держим позицию', 15);
    }
    squad.lastFight = T;
  } else if (squad.autoHold) { squad.autoHold = false; for (const a of G.allies) a.holding = false; }
  // вышка рядом — сами переходят на тихий шаг
  if (squad.autoQuiet) {
    if (!nearTower(72) && squad.order === 'quiet') { squad.order = 'follow'; squad.autoQuiet = false; squad.quietSite = null; }
  } else if (!fighting() && squad.order === 'follow' && squad.regroupT <= 0) {
    const s = nearTower(60);
    if (s && squad.quietSite !== s.id) { squad.quietSite = s.id; squad.order = 'quiet'; squad.autoQuiet = true; bark('tower', 'Отряд: тихо, вышка', 5); }
    else if (!s && squad.quietSite && !nearTower(80)) squad.quietSite = null;
  }
  // медик лечит сам
  const m = allyBy('medic');
  if (m?.alive && !m.task && squad.healCd <= 0 && squad.order !== 'stop') { const w = mostWounded(0.5); if (w && d2(m, w) < 45) startHeal(m, w); }
}
function separate() {
  const L = G.actors, P = G.player;
  for (let i = 0; i < L.length; i++) {
    const a = L[i]; if (!a.active || !a.alive || a.downed || a.cfg.fixed) continue;
    if (a.team === 'ally' && a.task !== 'carry') push(a, P.pos, 0.95, 1);
    for (let j = 0; j < i; j++) {
      const b = L[j]; if (!b.active || !b.alive || b.downed || a.task === 'carry' && b.task === 'carry') continue;
      const m = a.radius + b.radius + 0.12, dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z;
      if (dx > m || dx < -m || dz > m || dz < -m) continue;
      if (b.cfg.fixed) push(a, b.pos, m, 1); else { push(a, b.pos, m, 0.5); push(b, a.pos, m, 0.5); }
    }
  }
}
function push(a, p, m, k) {
  const dx = a.pos.x - p.x, dz = a.pos.z - p.z, d = hypot(dx, dz);
  if (d >= m || abs(a.pos.y - p.y) > 1.6) return;
  if (a.kind === 'diver' && wDepth(a.pos.x, a.pos.z) < 0.7) return;
  if (d < 0.01) { a.pos.x += m * k; return; }
  a.pos.x += dx / d * (m - d) * k; a.pos.z += dz / d * (m - d) * k;
}
function animate(a, dt) {
  const c = a.char; if (!c) return;
  const dp = d2(a, G.player), vis = dp < (a.team === 'enemy' ? ACTIVE_R : CHAR_R);
  c.group.visible = vis;
  if (!vis) return;
  a.syncMesh();
  a.lodAcc += dt;
  if (dp > 60 && (frame + a.id) % (dp > 100 ? 4 : 2)) return;      // дальних анимируем реже
  const s = a.cs;
  if (!a.alive && !a.carried) { if (a.deadT > 5) { a.lodAcc = 0; return; } a.deadT += a.lodAcc; }     // тело уже лежит — не трогаем
  s.speed = a.speed; s.aiming = a.aiming && a.disarmT <= 0; s.crouch = a.crouch; s.dead = !a.alive && !a.carried; s.downed = a.downed; s.limp = a.limpT > 0; s.carried = !!a.carried;
  s.pitch = s.aiming ? atan2(a.ly + 1.2 - a.eyeY(), max(1, dXZ(a, a.lx, a.lz))) : 0;
  c.update(a.lodAcc, s); a.lodAcc = 0;
}

function update(dt) {
  if (!G.player || !(dt > 0)) return;
  T += dt; frame++; losLeft = LOS_BUDGET;
  squadTick(dt);
  // начало обхода сдвигается, чтобы лимит лучей не обделял последних
  const L = G.actors, n = L.length;
  for (let k = 0; k < n; k++) { const a = L[(k + frame * 7) % n]; if (a.team === 'enemy') updateEnemy(a, dt); else updateAlly(a, dt); }
  updateCarry(dt);
  separate();
  for (let i = 0; i < n; i++) animate(L[i], dt);
}

// ---------- создание ----------
function spawnEnemy(kind, s) {
  const cfg = ENEMY[kind]; if (!cfg) return null;
  const a = new Actor('enemy', kind, cfg, CH.ENEMY_LOOKS?.[kind], s.x, s.z, s.y);
  a.site = s.site ?? null;
  const site = G.world?.sites?.find(q => q.id === a.site);
  // смотрит наружу от лагеря, с уклоном на юг — оттуда идёт игрок
  let ox = site ? s.x - site.x : 0, oz = site ? s.z - site.z : 0; const n = hypot(ox, oz);
  if (n > 1) { ox /= n; oz /= n; } else ox = oz = 0;
  a.baseYaw = s.yaw ?? atan2(-ox, -(oz + 0.7)); a.yaw = a.wantYaw = a.baseYaw;
  if (s.patrol?.length > 1 && !cfg.fixed && kind !== 'drone' && kind !== 'diver' && kind !== 'dog') { a.patrol = s.patrol; a.pi = 0; a.state = 'patrol'; }
  if (kind === 'drone') { a.state = 'patrol'; a.pos.y = max(G.world?.getH?.(s.x, s.z) ?? 0, 0) + 2.5; }
  G.enemies.push(a); G.actors.push(a);
  return a;
}
function spawnAll() {
  for (const a of G.actors) a.dispose?.();
  G.actors.length = G.allies.length = G.enemies.length = 0;
  Object.assign(squad, { order: 'follow', autoHold: false, autoQuiet: false, quietSite: null, fight: 0, lastFight: -99, focus: null, focusT: 0, coverT: 0, regroupT: 0, healCd: 0, carry: null, hackDev: null, noAuto: 0 });
  for (const k in barkAt) delete barkAt[k];
  trN = 0; pl.init = false; pl.vx = pl.vz = pl.speed = 0;
  const sp = G.world?.playerSpawn ?? { x: 0, z: 0, yaw: 0 };
  squad.yaw = sp.yaw || 0;
  const c = cos(squad.yaw), n = sin(squad.yaw);
  for (const role in ALLY) {
    const cfg = ALLY[role], s = cfg.slot;
    const a = new Actor('ally', role, cfg, CH.ALLY_LOOKS?.[role], sp.x + c * s[0] + n * s[1], sp.z - n * s[0] + c * s[1]);
    a.yaw = a.wantYaw = squad.yaw; a.state = 'follow'; a.task = null; a.workT = 0; a.spotted = true; a.provokedT = 0;
    G.allies.push(a); G.actors.push(a);
  }
  for (const s of G.world?.spawns ?? []) spawnEnemy(s.kind, s);
  // собаки из списка спавна привязываются к ближайшему кинологу; кому не хватило — создаём
  for (const h of G.enemies.filter(e => e.kind === 'handler')) {
    let d = null, bd = 30;
    for (const e of G.enemies) if (e.kind === 'dog' && !e.owner) { const q = d2(e, h); if (q < bd) { bd = q; d = e; } }
    d ??= spawnEnemy('dog', { x: h.pos.x + 1.2, z: h.pos.z, y: h.pos.y + 0.3, site: h.site });
    d.owner = h; h.dog = d;
  }
}

export function initAI() {
  G.ai = { spawnAll, rally, update, command, suggest, noise, orderName, squad };
  return G.ai;
}
