// Игрок от первого лица: движение, камера, оружие, взаимодействие, лечение.
import { THREE, G, WEAPONS, R, clamp, lerp, smooth, angDiff } from './state.js';
import { makeViewModel, DEFAULT_LOOK } from './character.js';

const WALK = 4.2, SPRINT = 6.5, CROUCH = 2.0, SWIM = 2.3, SWIM_FAST = 3.3;
const EYE = 1.65, EYE_C = 1.05;
const GRAV = 15, JUMP_V = 5.6;
const BOUND = 310, MAX_GUNS = 5;
const SWIM_DEPTH = 1.5;
const FLOAT_Y = 0.13 - EYE;          // ступни, когда глаз чуть выше воды
const MAX_PITCH = 1.5;
const ITEM_R = 3.2, DEV_R = 3.5, ALLY_R = 3.2;
const COS_ITEM = Math.cos(12 * Math.PI / 180), COS_ITEM_TOUCH = Math.cos(16 * Math.PI / 180);
const CALS = [...new Set(Object.values(WEAPONS).map((w) => w.cal).filter(Boolean))];
const DEF_NAME = { ammo: 'патроны', medkit: 'аптечка', bandage: 'бинт', grenade: 'граната', axe: 'топор', keycard: 'ключ-карта', armor: 'бронепластина', note: 'записка' };

// Вью-модель: начало координат в рукояти. x, y, z от бедра; высота прицела над рукоятью; z при прицеливании.
const POSE = {
  rifle: [0.16, -0.19, -0.38, 0.152, -0.40], smg: [0.15, -0.17, -0.38, 0.127, -0.40], shotgun: [0.16, -0.18, -0.38, 0.112, -0.40],
  sniper: [0.16, -0.19, -0.40, 0.18, -0.42], pistol: [0.13, -0.15, -0.44, 0.088, -0.46], mg: [0.17, -0.2, -0.40, 0.18, -0.42],
  axe: [0.18, -0.2, -0.46, 0.15, -0.46], none: [0.16, -0.2, -0.4, 0.15, -0.4],
};

export function initPlayer() {
  const vel = new THREE.Vector3();
  const holder = new THREE.Group();     // анимации вью-модели; внутри — vm.group
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  let vm = null, vmLook = DEFAULT_LOOK, vmGun = '';

  // внутреннее состояние
  let eyeH = EYE, stepOff = 0, grounded = true, fallV = 0, swimHop = 0;
  let recP = 0, recPT = 0, recY = 0, recYT = 0;
  let bobT = 0, bobAmp = 0, stepSign = 1, landDip = 0;
  let aimT = 0, sprintT = 0, fov = 72, lastFov = 0;
  let cool = 0, prevFire = false, pressBuf = 0, dryT = 0;
  let kick = 0, switchT = 1, pendingGun = '', swingT = 1, swingHit = true, throwT = 1, channelT = 0;
  let swayX = 0, swayY = 0, targetT = 0, wasUnder = false, lastGun = 0, deadT = 0;

  const P = {
    pos: new THREE.Vector3(), yaw: 0, pitch: 0, vel,
    radius: 0.38, height: 1.8, team: 'ally', isPlayer: true, name: 'Вы',
    alive: true, hp: 100, maxHp: 100, armor: 0, crouch: false,
    weapons: [], cur: 0, ammo: {}, medkits: 0, bandages: 0, grenades: 0, hasAxe: false, keycards: 0,
    channel: null, target: null, reloading: null,
    scoped: false, aiming: false, underwater: false, swimming: false, sprinting: false,
    eye, aimDir, update, onHit, interact, setLook, reset, respawn,
  };
  G.player = P;

  // ---------- мир (безопасно без модуля) ----------
  const terrain = (x, z) => G.world?.getH?.(x, z) ?? 0;
  const floorAt = (x, z, y) => G.world?.ground?.(x, z, y) ?? terrain(x, z);
  const depthAt = (x, z) => G.world?.waterDepth?.(x, z) ?? 0;
  const toast = (t) => G.ui?.toast?.(t);

  function eye() { return new THREE.Vector3(P.pos.x, P.pos.y + eyeH + stepOff, P.pos.z); }
  function setDir(out, yaw, pitch) {
    const c = Math.cos(pitch);
    return out.set(-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c);
  }
  function aimDir() { return setDir(new THREE.Vector3(), P.yaw + recY, clamp(P.pitch + recP, -1.55, 1.55)); }

  const curSlot = () => P.weapons[P.cur];
  const curW = () => WEAPONS[curSlot()?.id] || null;
  const guns = () => P.weapons.length - (P.hasAxe ? 1 : 0);

  // ---------- вью-модель ----------
  function buildVM() {
    if (vm) { holder.remove(vm.group); vm.dispose?.(); }
    vm = null; vmGun = '';
    try { vm = makeViewModel(vmLook); } catch (e) { console.warn('view-model:', e); return; }
    holder.add(vm.group);
    showGun(curW()?.gun || 'none');
  }
  function showGun(kind) {
    if (vmGun === kind || !vm) return;
    vmGun = kind;
    vm.setWeapon(kind);
  }
  function setLook(look) { vmLook = look || DEFAULT_LOOK; buildVM(); }

  // ---------- экипировка ----------
  function reset() {
    P.weapons = [{ id: 'm4', mag: WEAPONS.m4.mag }, { id: 'p12', mag: WEAPONS.p12.mag }];
    P.cur = 0; lastGun = 0;
    P.ammo = {};
    for (const c of CALS) P.ammo[c] = 0;
    P.ammo['5.56'] = 120; P.ammo['9мм'] = 36;
    P.medkits = 1; P.bandages = 1; P.grenades = 2; P.hasAxe = false; P.keycards = 0; P.armor = 0;
    const s = G.world?.playerSpawn;
    respawn(s?.x ?? P.pos.x, s?.z ?? P.pos.z, s?.yaw ?? P.yaw);
  }

  function respawn(x, z, yaw) {
    P.pos.set(x, terrain(x, z), z);
    if (depthAt(x, z) > SWIM_DEPTH) P.pos.y = FLOAT_Y;
    P.yaw = yaw || 0; P.pitch = 0;
    P.hp = P.maxHp; P.alive = true; P.crouch = false;
    P.channel = null; P.target = null; P.reloading = null;
    P.scoped = P.aiming = P.swimming = P.sprinting = false;
    vel.set(0, 0, 0);
    eyeH = EYE; stepOff = fallV = swimHop = landDip = 0; grounded = true;
    recP = recPT = recY = recYT = kick = aimT = sprintT = bobAmp = channelT = deadT = 0;
    cool = pressBuf = 0; prevFire = true; switchT = swingT = throwT = 1; swingHit = true; pendingGun = '';
    G.shake = 0;
    setUnder(false);
    G.input?.reset?.();
    G.input?.consumeLook?.();
    showGun(curW()?.gun || 'none');
    updateCamera(0.016);
    updateViewModel(0.016, 0, 0);
  }

  function selectWeapon(i) {
    if (!P.alive || i === P.cur || i < 0 || i >= P.weapons.length) return;
    if (P.weapons[P.cur]?.id !== 'axe') lastGun = P.cur;
    P.cur = i;
    equip();
  }
  function equip() {
    P.reloading = null; P.scoped = false;
    pendingGun = curW()?.gun || 'none';
    // если оружие уже опущено, анимацию заново не начинаем
    if (switchT >= 0.5) switchT = 0;
    swingT = 1; swingHit = true; pressBuf = 0; cool = 0;
  }
  function cycle(d) { const n = P.weapons.length; if (n > 1) selectWeapon((P.cur + d + n) % n); }

  function startReload() {
    const s = curSlot(), w = curW();
    if (!P.alive || !w || w.melee || P.reloading || switchT < 1) return;
    if (s.mag >= w.mag) return;
    if (!(P.ammo[w.cal] > 0)) { toast('Нет патронов ' + w.cal); return; }
    cancelChannel();
    P.reloading = { t: 0, dur: w.reload };
  }
  function finishReload() {
    const s = curSlot(), w = curW();
    P.reloading = null;
    const n = Math.min(w.mag - s.mag, P.ammo[w.cal] || 0);
    s.mag += n; P.ammo[w.cal] -= n;
  }

  // ---------- стрельба ----------
  function updateWeapon(dt, inp) {
    const s = curSlot(), w = curW();
    cool -= dt; pressBuf -= dt; dryT -= dt;
    const held = !!inp?.fire && !inp.lookLocked;
    if ((inp?.fireEdge || (held && !prevFire)) && !inp.lookLocked) pressBuf = 0.18;
    prevFire = held;
    if (inp) inp.fireEdge = false;

    if (switchT < 1) {
      switchT = Math.min(1, switchT + dt / 0.45);
      if (switchT >= 0.5 && pendingGun) { showGun(pendingGun); pendingGun = ''; }
    }
    if (throwT < 1) throwT = Math.min(1, throwT + dt / 0.55);
    if (P.reloading) {
      P.reloading.t += dt;
      if (P.reloading.t >= P.reloading.dur) finishReload();
    }
    if (!w) return;
    const want = held || pressBuf > 0;
    if (want && P.channel) cancelChannel('Прервано');

    if (w.melee) {
      if (swingT < 1) {
        swingT = Math.min(1, swingT + dt / 0.6);
        if (!swingHit && swingT > 0.38) {
          swingHit = true;
          const hit = G.fx?.melee?.(eye(), aimDir(), 2.3, w.dmg, P);
          if (hit) { recPT += 0.02; G.shake = Math.max(G.shake, 0.15); }
        }
      }
      if (want && cool <= 0 && switchT >= 1 && swingT >= 1) { swingT = 0; swingHit = false; cool = 60 / w.rpm; pressBuf = 0; }
      cool = Math.max(cool, 0);
      return;
    }

    const trigger = w.auto ? want : pressBuf > 0;
    const ready = switchT >= 1 && throwT >= 0.6 && !P.reloading;
    if (trigger && ready) {
      let guard = 3;
      while (cool <= 0 && guard-- > 0) {
        if (s.mag <= 0) {
          pressBuf = 0; cool = 0.15;
          if (P.ammo[w.cal] > 0) startReload();
          else {
            if (dryT <= 0) { dryT = 1.5; toast('Нет патронов ' + w.cal); }
            // пустое оружие само уступает место заряженному, чтобы новичок не остался безоружным в бою
            const n = P.weapons.findIndex((q, i) => { const v = WEAPONS[q.id]; return i !== P.cur && v && !v.melee && (q.mag > 0 || P.ammo[v.cal] > 0); });
            if (n >= 0) selectWeapon(n);
          }
          break;
        }
        shoot(s, w);
        cool += 60 / w.rpm;
        pressBuf = 0;
        if (!w.auto) break;
      }
    } else cool = Math.max(cool, 0);
    if (s.mag === 0 && cool <= 0 && ready && !want && P.ammo[w.cal] > 0) startReload();
  }

  function shoot(s, w) {
    s.mag--;
    const aimed = aimT > 0.6;
    let sm = 1;
    if (aimed) sm *= 0.4;
    else if (w.hip) sm *= w.hip / w.spread;
    if (P.crouch) sm *= 0.8;
    if (Math.hypot(vel.x, vel.z) > 1) sm *= 1.5;
    const o = eye(), d = aimDir();
    // примерная точка дула для вспышки
    const cy = Math.cos(P.yaw), sy = Math.sin(P.yaw), side = lerp(0.16, 0, aimT);
    const muzzle = new THREE.Vector3(o.x + cy * side + d.x * 0.85, o.y - lerp(0.13, 0.07, aimT) + d.y * 0.85, o.z - sy * side + d.z * 0.85);
    G.fx?.fire?.(o, d, w, 'ally', P, { spreadMul: sm, muzzle });
    const r = w.recoil * (P.crouch ? 0.85 : 1) * (aimed ? 0.8 : 1);
    recPT += r * R(0.85, 1.15);
    recYT += r * R(-0.45, 0.45);
    P.pitch = Math.min(MAX_PITCH, P.pitch + r * 0.16);     // небольшой постоянный увод
    kick = Math.min(1.6, kick + 0.55 + w.recoil * 14);
  }

  function throwIt() {
    if (!P.alive || throwT < 1 || switchT < 1) return;
    cancelChannel('Прервано');
    throwT = 0;
    const nade = P.grenades > 0;
    if (nade) P.grenades--;
    const d = aimDir(), o = eye().addScaledVector(d, 0.45);
    const v = d.multiplyScalar(nade ? 16 : 19);
    v.y += nade ? 3.5 : 2.5;
    v.x += vel.x * 0.6; v.z += vel.z * 0.6;
    G.fx?.throwObj?.(o, v, nade ? 'grenade' : 'stone', 'ally', P);
  }

  // ---------- каналы: лечение и взаимодействие ----------
  function startChannel(label, dur, h) {
    P.reloading = null;
    P.channel = { label, t: 0, dur, ...h };
  }
  function cancelChannel(msg) {
    if (!P.channel) return;
    P.channel = null;
    if (msg) toast(msg);
  }
  function updateChannel(dt) {
    const c = P.channel;
    if (!c) return;
    if (c.valid && !c.valid()) { cancelChannel('Прервано: слишком далеко'); return; }
    const step = Math.min(dt, c.dur - c.t);
    c.t += step;
    c.tick?.(step, c);
    if (P.channel === c && c.t >= c.dur - 1e-6) { P.channel = null; c.done?.(); }
  }
  function heal() {
    if (!P.alive) return;
    if (P.channel) { if (P.channel.kind === 'heal') cancelChannel('Лечение отменено'); return; }
    if (P.hp >= P.maxHp) { toast('Здоровье полное'); return; }
    const kit = P.medkits > 0;
    if (!kit && !(P.bandages > 0)) { toast('Нет аптечек и бинтов'); return; }
    const amount = kit ? 50 : 20, dur = kit ? 4 : 2;
    let used = false;
    startChannel(kit ? 'Аптечка' : 'Перевязка', dur, {
      kind: 'heal',
      tick(step, c) {
        // предмет тратится не сразу: случайное нажатие ничего не стоит
        if (!used && c.t >= 0.5) { used = true; if (kit) P.medkits--; else P.bandages--; }
        P.hp = Math.min(P.maxHp, P.hp + amount * step / dur);
      },
    });
  }
  const near = (p, r) => (p.x - P.pos.x) ** 2 + (p.z - P.pos.z) ** 2 < r * r;

  function healAlly(a) {
    if (!(P.bandages > 0) && !(P.medkits > 0)) { toast('Нет бинтов и аптечек'); return; }
    startChannel('Лечение: ' + (a.name || 'союзник'), 5, {
      kind: 'ally',
      valid: () => a.alive && near(a.pos, 4.5),
      done() {
        let n = 0;
        if (P.bandages > 0) { P.bandages--; n = 35; } else if (P.medkits > 0) { P.medkits--; n = 80; }
        if (n) { a.heal?.(n); toast((a.name || 'Союзник') + ': +' + n + ' HP'); }
      },
    });
  }

  function techAlive() {
    return !!G.ai?.command && G.allies.some((a) => (a.role === 'tech' || a.kind === 'tech') && a.alive && !a.downed);
  }
  function useDevice(d) {
    if (d.kind === 'ladder') {
      const down = onTop(d), to = down ? d.bottom : d.top;
      if (!to) return;
      cancelChannel();
      P.pos.copy(to);
      P.pos.y = Math.max(to.y, floorAt(to.x, to.z, to.y + 0.5));
      vel.set(0, 0, 0); grounded = true; fallV = 0; stepOff = 0; P.swimming = false;
      G.audio?.step?.();
      targetT = 0;
      return;
    }
    if (d.kind === 'radio') {
      if (d.text) G.ui?.showNote?.(d.label || 'Радио', d.text); else toast('Радио молчит — только треск помех');
      return;
    }
    if (d.done) return;
    if (d.id === 'term_F' && !(P.keycards > 0)) { toast('Терминал заблокирован: нужна ключ-карта из лагеря «Альфа»'); return; }
    if (techAlive()) { G.ai.command('hack', { device: d }); return; }
    startChannel(d.kind === 'terminal' ? 'Взлом терминала' : 'Ремонт генератора', 12, {
      kind: 'device',
      valid: () => near(d.pos, 4.5),
      done() { if (d.done) return; d.done = true; G.mission?.onDevice?.(d); },
    });
  }

  function interact() {
    if (!P.alive) return;
    if (P.channel) { if (P.channel.kind !== 'heal') cancelChannel('Прервано'); return; }
    findTarget();
    const t = P.target;
    if (!t) return;
    if (t.type === 'item') pickup(t.ref);
    else if (t.type === 'device') useDevice(t.ref);
    else healAlly(t.ref);
    findTarget();
  }

  // ---------- подбор ----------
  function addGun(id, mag) {
    if (guns() < MAX_GUNS) {
      const at = guns();                    // топор всегда последний
      P.weapons.splice(at, 0, { id, mag });
      if (P.weapons[P.cur]?.id !== 'axe') lastGun = Math.min(P.cur, at);
      P.cur = at;
    } else {
      const i = P.weapons[P.cur].id === 'axe' ? Math.min(lastGun, MAX_GUNS - 1) : P.cur;
      const old = P.weapons[i];
      const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
      G.world?.spawnItem?.('weapon', P.pos.x + fx * 0.9, P.pos.z + fz * 0.9,
        { sub: old.id, amount: old.mag, name: WEAPONS[old.id].name, y: floorAt(P.pos.x + fx * 0.9, P.pos.z + fz * 0.9, P.pos.y) });
      P.weapons[i] = { id, mag };
      P.cur = i;
    }
    equip();
  }

  function pickup(it) {
    if (!it || it.taken) return;
    const name = it.name || DEF_NAME[it.type] || 'предмет';
    const n = it.amount ?? 1;
    let msg = 'Подобрано: ' + name;
    switch (it.type) {
      case 'weapon': {
        const w = WEAPONS[it.sub];
        if (!w || w.melee) { if (w?.melee) return pickAxe(it); return; }
        const rounds = it.amount ?? w.mag;
        if (P.weapons.some((s) => s.id === it.sub)) {
          P.ammo[w.cal] = (P.ammo[w.cal] || 0) + rounds;
          msg = rounds > 0 ? `${w.name}: +${rounds} патр. ${w.cal}` : `${w.name}: магазин пуст`;
        } else {
          const mag = Math.min(rounds, w.mag);
          P.ammo[w.cal] = (P.ammo[w.cal] || 0) + (rounds - mag);
          cancelChannel();
          addGun(it.sub, mag);
          msg = 'Взято оружие: ' + w.name;
        }
        break;
      }
      case 'ammo': P.ammo[it.sub] = (P.ammo[it.sub] || 0) + n; msg = `Патроны ${it.sub}: +${n}`; break;
      case 'medkit': P.medkits += n; msg = `Аптечка: +${n}`; break;
      case 'bandage': P.bandages += n; msg = `Бинт: +${n}`; break;
      case 'grenade': P.grenades += n; msg = `Гранаты: +${n}`; break;
      case 'axe': return pickAxe(it);
      case 'keycard': P.keycards++; msg = 'Получена ключ-карта'; break;
      case 'armor':
        if (P.armor >= 100) { toast('Броня уже полная'); return; }
        P.armor = Math.min(100, P.armor + 50); msg = 'Броня: +50'; break;
      case 'note': G.ui?.showNote?.(name, it.text || ''); msg = 'Записка: ' + name; break;
    }
    took(it, msg);
  }
  function pickAxe(it) {
    if (P.hasAxe) { toast('Топор уже есть'); return; }
    P.hasAxe = true;
    P.weapons.push({ id: 'axe', mag: 0 });
    took(it, G.input?.touchMode ? 'Топор подобран — рубит деревья' : 'Топор подобран — клавиша 6');
  }
  function took(it, msg) {
    if (G.world?.takeItem) G.world.takeItem(it); else it.taken = true;
    G.mission?.onPickup?.(it);
    G.audio?.pickup?.();
    toast(msg);
  }

  // ---------- прицел: на что смотрим ----------
  const onTop = (d) => !!d.top && !!d.bottom && Math.abs(P.pos.y - d.top.y) < Math.abs(P.pos.y - d.bottom.y);
  const target = { type: '', ref: null, label: '' };
  function setTarget(type, ref, label) { target.type = type; target.ref = ref; target.label = label; P.target = target; }

  function findTarget() {
    targetT = 0.1;
    P.target = null;
    if (!P.alive) return;
    const ex = P.pos.x, ey = P.pos.y + eyeH, ez = P.pos.z;
    const dir = setDir(tmp2, P.yaw + recY, clamp(P.pitch + recP, -1.55, 1.55));
    const cosI = G.input?.touchMode ? COS_ITEM_TOUCH : COS_ITEM;
    let best = null, bd = ITEM_R;
    const items = G.world?.items;
    if (items) for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.taken) continue;
      const dx = it.pos.x - ex, dz = it.pos.z - ez;
      if (dx * dx + dz * dz > ITEM_R * ITEM_R) continue;
      const dy = it.pos.y + 0.12 - ey, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > bd) continue;
      if ((dx * dir.x + dy * dir.y + dz * dir.z) / (d || 1) < cosI) continue;
      best = it; bd = d;
    }
    if (best) { setTarget('item', best, 'ВЗЯТЬ ПРЕДМЕТ: ' + (best.name || DEF_NAME[best.type] || 'предмет')); return; }

    // устройства — по направлению взгляда в плане: они высокие, целиться в точку неудобно
    bd = DEV_R;
    const devs = G.world?.devices;
    if (devs) for (let i = 0; i < devs.length; i++) {
      const dv = devs[i], lad = dv.kind === 'ladder';
      if (!lad && dv.done) continue;
      const p = lad ? (onTop(dv) ? dv.top : dv.bottom) || dv.pos : dv.pos;
      if (Math.abs(p.y - P.pos.y) > 2.2) continue;
      const dx = p.x - ex, dz = p.z - ez, d = Math.hypot(dx, dz);
      if (d > bd) continue;
      const a = Math.abs(angDiff(Math.atan2(-dx, -dz), P.yaw));
      if (a > (lad ? (d < 1.3 ? 9 : 0.7) : d < 1.2 ? 0.9 : 0.45)) continue;
      best = dv; bd = d;
    }
    let ally = null, ad = ALLY_R;
    for (const a of G.allies) {
      if (!a.alive || !(a.hp < a.maxHp)) continue;
      const dx = a.pos.x - ex, dz = a.pos.z - ez, d = Math.hypot(dx, dz);
      if (d > ad || Math.abs(a.pos.y - P.pos.y) > 2) continue;
      if (Math.abs(angDiff(Math.atan2(-dx, -dz), P.yaw)) > Math.max(0.21, Math.atan2(0.4, d))) continue;
      ally = a; ad = d;
    }
    // лестница рядом не должна мешать лечить, а раненый — чинить генератор: берём ближайшее
    if (best && !(ally && ad < bd)) {
      const k = best.kind;
      setTarget('device', best, k === 'ladder' ? (onTop(best) ? 'СПУСТИТЬСЯ' : 'ПОДНЯТЬСЯ')
        : k === 'terminal' ? 'ВЗЛОМАТЬ' : k === 'generator' ? 'ПОЧИНИТЬ' : 'ОСМОТРЕТЬ РАДИО');
    } else if (ally) setTarget('ally', ally, 'ЛЕЧИТЬ СОЮЗНИКА' + (ally.name ? ': ' + ally.name : ''));
  }

  // ---------- движение ----------
  function updateMove(dt, inp) {
    const pos = P.pos;
    const mx = inp?.move?.x || 0, my = inp?.move?.y || 0;
    const wantAim = !!inp?.aim && !inp.lookLocked;
    const depth = depthAt(pos.x, pos.z);
    let floor = floorAt(pos.x, pos.z, pos.y);

    P.swimming = depth > (P.swimming ? SWIM_DEPTH - 0.12 : SWIM_DEPTH) && floor < -1.3 && pos.y < -0.9 && swimHop <= 0;
    P.crouch = !!inp?.crouch;
    const firing = !!inp?.fire && !inp.lookLocked;
    P.sprinting = !!inp?.sprint && my > 0.3 && !P.crouch && !wantAim && !firing && !P.channel;

    let sp;
    if (P.swimming) sp = inp?.sprint && my > 0.3 ? SWIM_FAST : SWIM;
    else {
      sp = P.crouch ? CROUCH : P.sprinting ? SPRINT : WALK;
      if (wantAim && !P.crouch) sp *= 0.6;
      if (P.channel) sp *= 0.6;
      const imm = Math.min(depth, -pos.y);             // на мосту ноги выше воды
      if (imm > 0.3) sp *= lerp(0.8, 0.5, smooth(0.3, 1.4, imm));
      else if (pos.y - terrain(pos.x, pos.z) < 0.3 && G.world?.isMud?.(pos.x, pos.z)) sp *= 0.6;
    }
    const sin = Math.sin(P.yaw), cos = Math.cos(P.yaw);
    let tx = (mx * cos - my * sin) * sp, tz = (-mx * sin - my * cos) * sp;
    // крутой подъём замедляет
    if (grounded && !P.swimming && (tx || tz)) {
      const l = Math.hypot(tx, tz), slope = (floorAt(pos.x + tx / l * 0.5, pos.z + tz / l * 0.5, pos.y) - floor) / 0.5;
      if (slope > 0.6 && slope < 4) { const k = clamp(1 - (slope - 0.6) * 0.8, 0.25, 1); tx *= k; tz *= k; }
    }
    const acc = 1 - Math.exp(-dt * (P.swimming ? 4 : grounded ? 13 : 2.5));
    vel.x += (tx - vel.x) * acc; vel.z += (tz - vel.z) * acc;

    pos.x = clamp(pos.x + vel.x * dt, -BOUND, BOUND);
    pos.z = clamp(pos.z + vel.z * dt, -BOUND, BOUND);
    G.world?.resolveCircle?.(pos, P.radius);
    pos.x = clamp(pos.x, -BOUND, BOUND); pos.z = clamp(pos.z, -BOUND, BOUND);
    floor = floorAt(pos.x, pos.z, pos.y);

    const jump = !!inp?.jump;
    if (inp) inp.jump = false;
    swimHop -= dt;
    if (P.swimming) {
      grounded = false; fallV = 0;
      if (P.crouch) vel.y += (-1.7 - vel.y) * (1 - Math.exp(-dt * 4));             // нырок
      else {
        const want = clamp((FLOAT_Y + Math.sin(G.time * 1.7) * 0.03 - pos.y) * 4, -2, 2.2);
        vel.y += (want - vel.y) * (1 - Math.exp(-dt * 6));
      }
      pos.y += vel.y * dt;
      if (pos.y < floor) { pos.y = floor; vel.y = Math.max(0, vel.y); }
      if (jump) {
        if (P.crouch) uncrouch();
        else if (pos.y > FLOAT_Y - 0.25) { vel.y = JUMP_V; swimHop = 0.45; P.swimming = false; }   // выпрыгнуть на берег или мостки
      }
    } else {
      if (jump && grounded) {
        if (P.crouch) uncrouch();
        else { vel.y = JUMP_V * (depth > 0.8 && pos.y < -0.8 ? 0.7 : 1); grounded = false; }
      }
      if (grounded && pos.y - floor < 0.55) {
        // прижимаемся к земле на спусках и ступенях, камера догоняет плавно
        const d = pos.y - floor;
        if (Math.abs(d) > 0.12) stepOff = clamp(stepOff + d, -0.7, 0.7);
        pos.y = floor; vel.y = 0;
      } else {
        grounded = false;
        vel.y -= GRAV * dt;
        fallV = Math.max(fallV, -vel.y);
        pos.y += vel.y * dt;
        if (pos.y <= floor && (vel.y <= 0 || pos.y < floor - 0.05)) {
          pos.y = floor; vel.y = 0; grounded = true;
          landDip = Math.min(0.22, fallV * 0.018);
          if (fallV > 3) G.audio?.step?.();
          if (fallV > 11 && depth < 1) fallDamage((fallV - 11) * 6);
          fallV = 0;
        }
      }
    }
    stepOff *= Math.exp(-dt * 12);
    landDip *= Math.exp(-dt * 8);
    const eyeT = P.crouch ? EYE_C : EYE;
    eyeH += (eyeT - eyeH) * (1 - Math.exp(-dt * 11));
    P.height = P.crouch ? 1.1 : 1.8;

    // шаги и покачивание
    const v = Math.hypot(vel.x, vel.z);
    const moving = grounded && v > 0.5;
    bobAmp += ((moving ? clamp(v / SPRINT, 0.25, 1) : 0) - bobAmp) * (1 - Math.exp(-dt * 9));
    if (moving) {
      bobT += dt * (3.6 + v * 1.15);
      const s = Math.sin(bobT) >= 0 ? 1 : -1;
      if (s !== stepSign) { stepSign = s; if (!P.crouch) G.audio?.step?.(); }
    }
    aimT += ((wantAim && switchT >= 1 && !P.reloading && !P.channel && curW() && !curW().melee ? 1 : 0) - aimT) * (1 - Math.exp(-dt * 13));
    sprintT += ((P.sprinting && v > WALK * 0.8 ? 1 : 0) - sprintT) * (1 - Math.exp(-dt * 10));
    P.aiming = aimT > 0.5;
    P.scoped = !!curW()?.scope && aimT > 0.85;
  }
  function uncrouch() {
    P.crouch = false;
    if (G.input) { G.input.crouch = false; G.input.syncToggles?.(); }
  }
  function fallDamage(d) {
    P.hp -= d;
    G.shake = Math.max(G.shake, 0.4);
    G.audio?.hurt?.();
    cancelChannel('Прервано');
    if (P.hp <= 0) die();
  }

  // ---------- камера ----------
  function setUnder(u) {
    P.underwater = u;
    if (u !== wasUnder) { wasUnder = u; G.audio?.underwater?.(u); }
  }
  function updateCamera(dt) {
    const cam = G.camera;
    if (!cam) return;
    if (holder.parent !== cam) cam.add(holder);
    const k = 1 - aimT * 0.75;
    const amp = bobAmp * 0.045 * k;
    const bx = Math.sin(bobT) * amp * 0.7, by = -Math.abs(Math.sin(bobT)) * amp + amp * 0.5;
    const sh = Math.min(G.shake || 0, 1.5);
    const sn = Math.sin(P.yaw), cs = Math.cos(P.yaw);
    const drop = P.alive ? 0 : smooth(0, 0.8, deadT) * (eyeH - 0.3);
    cam.position.set(P.pos.x + bx * cs, P.pos.y + eyeH + stepOff + by - landDip - drop, P.pos.z - bx * sn);
    if (sh > 0) { cam.position.x += R(-1, 1) * sh * 0.04; cam.position.y += R(-1, 1) * sh * 0.04; }
    if (P.alive && P.pos.y > -0.3) cam.position.y = Math.max(cam.position.y, terrain(cam.position.x, cam.position.z) + 0.25);
    cam.rotation.order = 'YXZ';
    cam.rotation.set(
      clamp(P.pitch + recP, -1.55, 1.55) + (sh ? R(-1, 1) * sh * 0.018 : 0),
      P.yaw + recY + (sh ? R(-1, 1) * sh * 0.018 : 0),
      Math.sin(bobT) * amp * 0.12 + (sh ? R(-1, 1) * sh * 0.02 : 0) + (P.alive ? 0 : smooth(0, 0.8, deadT) * 1.1));
    G.shake = sh < 0.01 ? 0 : sh * Math.exp(-dt * 5);

    const base = baseFov();
    const z = curW()?.zoom;
    const want = lerp(base + sprintT * 4, z ? z * base / 72 : base, aimT);
    fov = want;
    if (Math.abs(fov - lastFov) > 0.02 || Math.abs(cam.fov - fov) > 0.02) {
      lastFov = cam.fov = fov; cam.updateProjectionMatrix();
    }
    setUnder(cam.position.y < -0.02 && depthAt(P.pos.x, P.pos.z) > 0.2);
  }
  function baseFov() { const a = G.camera?.aspect || 1.6; return a < 1 ? 84 : a > 1.95 ? 66 : 72; }

  function updateViewModel(dt, dx, dy) {
    holder.visible = P.alive && !P.scoped;
    const e = 1 - Math.exp(-dt * 10);
    swayX += (clamp(-dx * 0.9, -0.05, 0.05) - swayX) * e;
    swayY += (clamp(dy * 0.9, -0.05, 0.05) - swayY) * e;
    kick *= Math.exp(-dt * 13);
    const ch = P.channel ? 1 : 0;
    channelT += (ch - channelT) * (1 - Math.exp(-dt * 9));
    const hip = 1 - aimT, b = bobAmp * (0.25 + 0.75 * hip), br = Math.sin(G.time * 1.6) * 0.003 * hip;
    let x = swayX * hip + Math.sin(bobT) * 0.014 * b, y = swayY * hip - Math.abs(Math.sin(bobT)) * 0.016 * b + br - landDip * 0.25, z = kick * 0.035;
    let rx = kick * 0.035 * (0.4 + hip * 0.6), ry = swayX * 1.4 * hip, rz = -swayX * 1.2 * hip;
    // прицеливание: оружие к центру экрана
    const ps = POSE[vmGun] || POSE.rifle, narrow = (G.camera?.aspect || 1.6) < 1 ? 0.6 : 1;
    x += lerp(ps[0] * narrow, 0, aimT); y += lerp(ps[1], -ps[3] - 0.006, aimT); z += lerp(ps[2], ps[4], aimT);
    // спринт
    ry += sprintT * 0.55; rx -= sprintT * 0.18; y -= sprintT * 0.05; x -= sprintT * 0.03;
    // смена: вниз и обратно
    const sw = switchT < 1 ? Math.sin(Math.PI * switchT) : 0;
    y -= sw * 0.42; rx -= sw * 0.7;
    if (P.reloading) {
      const t = P.reloading.t / P.reloading.dur, d = smooth(0, 0.16, t) * (1 - smooth(0.84, 1, t));
      const tap = Math.exp(-(((t - 0.68) / 0.045) ** 2));    // досылание магазина
      y -= d * 0.13 - tap * 0.035; rx += d * 0.22; rz += d * 0.5; ry += d * 0.25;
    }
    y -= channelT * 0.36; rx -= channelT * 0.5;
    if (throwT < 1) { const t = Math.sin(Math.PI * throwT); y -= t * 0.18; rx += t * 0.35; rz -= t * 0.3; }
    if (swingT < 1) {
      const up = smooth(0, 0.22, swingT) * (1 - smooth(0.24, 0.4, swingT)), dn = smooth(0.24, 0.42, swingT) * (1 - smooth(0.5, 1, swingT));
      rx += up * 0.6 - dn * 0.55; rz += up * 0.25 + dn * 0.35; x -= dn * 0.12; y += up * 0.08 - dn * 0.1; z -= dn * 0.16;
    }
    holder.position.set(x, y, z);
    holder.rotation.set(rx, ry, rz);
  }

  // ---------- урон ----------
  function die() {
    P.hp = 0; P.alive = false; deadT = 0;
    P.channel = null; P.reloading = null; P.target = null; P.scoped = P.aiming = P.sprinting = false;
    setUnder(false);
    G.mission?.onPlayerDeath?.();
  }
  function onHit(dmg, zone, info) {
    if (!P.alive || !(dmg > 0)) return 'hit';
    const abs = Math.min(P.armor, dmg * 0.6);
    P.armor -= abs;
    P.hp -= dmg - abs;
    // угол на стрелка по часовой стрелке от взгляда
    let ax = 0, az = 0;
    if (info?.owner?.pos && info.owner !== P) { ax = info.owner.pos.x - P.pos.x; az = info.owner.pos.z - P.pos.z; }
    else if (info?.dir) { ax = -info.dir.x; az = -info.dir.z; }
    G.ui?.damage?.(ax || az ? -angDiff(Math.atan2(-ax, -az), P.yaw) : 0);
    G.audio?.hurt?.();
    recPT += Math.min(0.03, dmg * 0.0008); recYT += R(-0.012, 0.012);
    cancelChannel('Прервано: ранение');
    if (P.hp <= 0) { die(); return 'kill'; }
    return 'hit';
  }

  // ---------- кадр ----------
  function update(dt) {
    if (!(dt > 0)) return;
    const inp = G.input;
    let dx = 0, dy = 0;
    if (inp?.consumeLook) {
      const l = inp.consumeLook();
      const base = baseFov(), s = Math.tan(fov * Math.PI / 360) / Math.tan(base * Math.PI / 360);
      const k = lerp(1, Math.max(0.22, s), aimT);        // в прицеле — медленнее
      dx = l.dx * k; dy = l.dy * k;
    }
    if (!P.alive) { deadT += dt; updateCamera(dt); updateViewModel(dt, 0, 0); return; }
    P.yaw = angDiff(P.yaw - dx, 0);
    P.pitch = clamp(P.pitch - dy, -MAX_PITCH, MAX_PITCH);

    recPT *= Math.exp(-dt * 7.5); recYT *= Math.exp(-dt * 7.5);
    const e = 1 - Math.exp(-dt * 28);
    recP += (recPT - recP) * e; recY += (recYT - recY) * e;

    updateMove(dt, inp);
    if (P.alive) {
      updateWeapon(dt, inp);
      updateChannel(dt);
      targetT -= dt;
      if (targetT <= 0) findTarget();
      else if (P.target && P.target.type === 'item' && P.target.ref.taken) P.target = null;
    }
    updateCamera(dt);
    updateViewModel(dt, dx, dy);
  }

  // ---------- подписки ----------
  const on = (n, f) => G.input?.on?.(n, () => { if (P.alive) f(); });
  on('reload', startReload);
  on('interact', interact);
  on('heal', heal);
  on('throw', throwIt);
  on('weaponNext', () => cycle(1));
  on('weaponPrev', () => cycle(-1));
  for (let i = 1; i <= 5; i++) on('weapon' + i, () => { if (i - 1 < guns()) selectWeapon(i - 1); });
  on('weapon6', () => { if (P.hasAxe) selectWeapon(P.weapons.length - 1); });

  buildVM();
  reset();
  return P;
}
