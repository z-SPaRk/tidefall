// Линейная кампания. Точки берутся из G.world.sites, прогресс приходит событиями от ai/player.
import { G } from './state.js';

const SUPPLY = new Set(['ammo', 'medkit', 'bandage', 'grenade', 'armor', 'weapon']);

export function initMission() {
  const site = id => G.world?.sites?.find(s => s.id === id) || null;
  const dev = id => G.world?.devices?.find(d => d.id === id) || null;
  const dist = s => { const p = G.player?.pos; return p && s ? Math.hypot(p.x - s.x, p.z - s.z) : Infinity; };
  const inside = s => !!s && dist(s) < Math.max(s.r || 0, 12);
  // Гарнизон лагеря — без водолазов, дронов и дальних патрулей: искать их под водой и в лесу не нужно.
  const guards = (e, id) => { const s = site(id); return e.site === id && e.kind !== 'diver' && e.kind !== 'drone' && (!s || e.hx === undefined || Math.hypot(e.hx - s.x, e.hz - s.z) < s.r + 10); };
  const alive = id => { let n = 0; for (const e of G.enemies) if (e.alive && guards(e, id)) n++; return n; };
  // Если ИИ не расставил врагов в лагере, достаточно до него дойти.
  const cleared = id => G.enemies.some(e => guards(e, id)) ? alive(id) === 0 : inside(site(id));
  // Последних уцелевших трудно найти, поэтому маркер ведёт прямо к ним.
  const camp = id => alive(id) <= 2 && G.enemies.find(e => e.alive && guards(e, id))?.pos || site(id);
  const officer = () => G.enemies.find(e => e.kind === 'officer' && e.site === 'F') || null;
  const radio = (t, ms = 5200) => G.ui?.toast('Штаб: ' + t, ms);

  let stage = -1, tick = 0, hasKey = false, supplies = 0, supplyT = 0, arrived = false, winT = 0;
  const visited = new Set(), doneDev = new Set();
  const isDone = id => doneDev.has(id) || !!dev(id)?.done;
  const target = { x: 0, z: 0 };

  function aim(p) { if (!p) { M.target = null; return; } target.x = p.x; target.z = p.z; M.target = target; }

  // step() -> true, когда этап закрыт. Он же обновляет text и target.
  const STAGES = [
    {
      say: 'идите вдоль ручья на север. Первый привал — старый лагерь «Брод».',
      step(dt) {
        const s = site('A1'); aim(s);
        if (!arrived) { M.text = 'Дойдите до заброшенного лагеря «Брод»'; if (inside(s)) { arrived = true; radio('вы на месте. Соберите припасы, дальше их будет мало.'); } return false; }
        supplyT += dt; M.text = `Пополните припасы в лагере «Брод»: ${Math.min(supplies, 3)}/3`;
        return supplies >= 3 || supplyT > 75 || dist(s) > (s.r || 20) * 1.6;   // не запираем игрока, если всё уже собрано
      },
    },
    {
      say: 'впереди вражеский лагерь «Альфа». У кого-то там ключ-карта от главной базы.',
      step() {
        const n = alive('E1'), clear = cleared('E1');
        if (!clear) { aim(camp('E1')); M.text = n ? `Зачистите лагерь «Альфа». Врагов: ${n}` : 'Зачистите лагерь «Альфа»'; return false; }
        if (hasKey) return true;
        aim(G.world?.items?.find(i => i.type === 'keycard' && !i.taken)?.pos || site('E1'));
        M.text = 'Найдите ключ-карту в лагере «Альфа»'; return false;
      },
    },
    {
      say: 'ключ-карта у вас. Запустите генератор на «Перекате», тогда мы увидим врагов на карте.',
      step() { aim(dev('gen_A2')?.pos || site('A2')); M.text = 'Почините генератор в лагере «Перекат»'; return isDone('gen_A2'); },
      end() { M.intel = true; radio('есть питание. Все вражеские позиции теперь на вашей карте.'); },
    },
    {
      say: 'следующая цель — лагерь «Браво». Не оставляйте никого за спиной.',
      step() { const n = alive('E2'); aim(camp('E2')); M.text = n ? `Захватите лагерь «Браво». Врагов: ${n}` : 'Захватите лагерь «Браво»'; return cleared('E2'); },
    },
    {
      say: '«Браво» наш. Осталась главная база: уберите офицера и взломайте терминал.',
      step() {
        const o = officer();
        if (o ? o.alive : !inside(site('F')) && !isDone('term_F')) { aim(M.intel && o ? o.pos : site('F')); M.text = 'Штурмуйте главную базу: ликвидируйте офицера'; return false; }
        aim(dev('term_F')?.pos || site('F')); M.text = 'Взломайте терминал на главной базе';
        return isDone('term_F');
      },
      end() { radio('данные получены. Отличная работа, возвращайтесь домой.'); winT = 2.5; M.text = 'Операция завершена'; aim(null); },
    },
  ];

  function next() {
    STAGES[stage]?.end?.();
    stage++; M.stage = stage;
    if (STAGES[stage]) radio(STAGES[stage].say, 6500);
  }

  function visit() {
    for (const s of G.world?.sites || []) {
      if (s.type !== 'aband' || visited.has(s.id) || !inside(s)) continue;
      visited.add(s.id);
      // Точка входа в лагерь: место заведомо проходимое, в отличие от центра.
      M.checkpoint = { x: G.player.pos.x, z: G.player.pos.z, yaw: G.player.yaw || 0 };
      G.ui?.toast('Контрольная точка сохранена', 2600);
    }
  }

  const M = {
    text: '', target: null, intel: false, stage: 0,
    checkpoint: { x: 0, z: 285, yaw: 0, ...(G.world?.playerSpawn || {}) },
    update(dt) {
      if (stage >= STAGES.length) { winT -= dt; if (winT <= 0 && G.player?.alive !== false) G.mode = 'win'; return; }
      tick += dt; if (tick < 0.25) return;
      const d = tick; tick = 0;
      if (stage < 0) next();
      visit();
      if (STAGES[stage]?.step(d)) next();
    },
    onKill() { tick = 1; },
    onPickup(item) {
      if (!item) return;
      if (item.type === 'keycard') hasKey = true;
      if (SUPPLY.has(item.type) && inside(site('A1'))) supplies++;
      tick = 1;
    },
    onDevice(d) { if (d) doneDev.add(d.id); tick = 1; },
    onPlayerDeath() { if (G.mode === 'play') G.mode = 'dead'; },
  };
  G.mission = M;
  return M;
}
