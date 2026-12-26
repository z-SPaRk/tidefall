// Синтезированный звук на WebAudio. До init() (первый жест пользователя) все методы — пустышки.
import { G, clamp, R } from './state.js';

// dur — длина хлопка, lp — яркость, thump — частота удара, tail — эхо леса
const SHOT = {
  rifle:   { dur: 0.13, lp: 6200, hp: 260, thump: 150, tv: 0.8, vol: 0.62, tail: 0.5 },
  smg:     { dur: 0.09, lp: 5200, hp: 420, thump: 190, tv: 0.5, vol: 0.46, tail: 0.28 },
  shotgun: { dur: 0.24, lp: 3800, hp: 120, thump: 95,  tv: 1.1, vol: 0.85, tail: 0.7 },
  sniper:  { dur: 0.22, lp: 7500, hp: 150, thump: 105, tv: 1.1, vol: 0.9,  tail: 1.1 },
  pistol:  { dur: 0.10, lp: 5600, hp: 480, thump: 210, tv: 0.5, vol: 0.48, tail: 0.25 },
  mg:      { dur: 0.15, lp: 5000, hp: 180, thump: 125, tv: 0.9, vol: 0.66, tail: 0.5 },
};
const MAX_VOICES = 22;

export function initAudio() {
  let ctx = null, master = null, muffle = null, amb = null, noise = null, voices = 0, birdT = 0, under = false, stepSide = 1;
  const last = {};

  function limited(key, gap) {            // не чаще одного звука за gap секунд
    const t = ctx.currentTime;
    if (last[key] !== undefined && t - last[key] < gap) return true;
    last[key] = t; return false;
  }

  function spatial(pos) {                 // громкость и панорама относительно камеры
    const cam = G.camera;
    if (!pos || !cam) return { d: 0, g: 1, pan: 0 };
    const e = cam.matrixWorld.elements;
    const dx = pos.x - e[12], dy = pos.y - e[13], dz = pos.z - e[14];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 1.8) return { d, g: 1, pan: 0 };
    return { d, g: 1 / (1 + Math.pow(d / 16, 1.45)), pan: clamp((dx * e[0] + dy * e[1] + dz * e[2]) / d * 0.85, -1, 1) };
  }

  function out(pan, gain) {
    const g = ctx.createGain(); g.gain.value = gain;
    if (ctx.createStereoPanner && pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(muffle); }
    else g.connect(muffle);
    return g;
  }

  function hiss(dest, t, dur, vol, type, freq, q = 0.7, endFreq) {
    const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (endFreq) f.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 1.8); s.stop(t + dur + 0.02);
    return s;
  }

  function tone(dest, t, dur, vol, type, f0, f1) {
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.02);
    return o;
  }

  function hold(node) { voices++; node.onended = () => { voices--; }; }

  function ambience() {
    amb = ctx.createGain(); amb.gain.value = 0; amb.connect(muffle);
    amb.gain.linearRampToValueAtTime(1, ctx.currentTime + 3);
    for (const [type, freq, vol, rate, depth] of [['lowpass', 380, 0.075, 0.07, 0.035], ['bandpass', 2600, 0.014, 0.11, 0.008]]) {
      const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = 0.5;
      const g = ctx.createGain(); g.gain.value = vol;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = rate; lg.gain.value = depth;
      lfo.connect(lg); lg.connect(g.gain); lfo.start();
      s.connect(f); f.connect(g); g.connect(amb); s.start();
    }
    const bird = () => {
      clearTimeout(birdT); birdT = setTimeout(bird, R(3500, 11000));
      if (ctx.state !== 'running' || under || G.mode === 'pause') return;
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
      if (pan.pan) pan.pan.value = R(-0.8, 0.8);
      pan.connect(amb);
      const base = R(2300, 4300), n = 2 + (Math.random() * 4 | 0), up = Math.random() < 0.5, gap = R(0.09, 0.2), v = R(0.012, 0.03);
      for (let i = 0; i < n; i++) tone(pan, ctx.currentTime + 0.02 + i * gap, gap * 0.7, v, 'sine', base * R(0.95, 1.05), base * (up ? 1.35 : 0.75));
    };
    birdT = setTimeout(bird, 2500);
  }

  const A = {
    init() {
      try {
        if (ctx) { if (ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {}); return; }
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ctx = new AC({ latencyHint: 'interactive' });
        const len = ctx.sampleRate * 2;
        noise = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        muffle = ctx.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = under ? 420 : 20000;
        const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6; comp.release.value = 0.18;
        master = ctx.createGain(); master.gain.value = 0.8;
        muffle.connect(comp); comp.connect(master); master.connect(ctx.destination);
        ambience();
        ctx.resume().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          (document.hidden ? ctx.suspend() : ctx.resume()).catch(() => {});
        });
      } catch (e) { console.warn('[audio] звук недоступен:', e); ctx = null; }
    },
    shot(w, pos) {
      if (!ctx || ctx.state !== 'running') return;
      const s = spatial(pos);
      if (s.g < 0.02 || (voices >= MAX_VOICES && s.d > 3)) return;
      const t = ctx.currentTime + Math.min(s.d / 343, 0.6);
      if (w?.laser) { hold(tone(out(s.pan, s.g * 0.22), t, 0.14, 1, 'sawtooth', 1900, 320)); return; }
      if (w?.rocket) {
        const o = out(s.pan, s.g);
        hold(hiss(o, t, 0.9, 0.7, 'bandpass', 500, 0.6, 1900)); tone(o, t, 0.3, 0.8, 'sine', 120, 40); return;
      }
      if (w?.gun === 'harpoon') { const o = out(s.pan, s.g * 0.6); hold(hiss(o, t, 0.2, 0.6, 'bandpass', 1500, 1.2, 400)); tone(o, t, 0.12, 0.5, 'triangle', 320, 90); return; }
      const p = SHOT[w?.gun] || SHOT.rifle, k = R(0.93, 1.07), far = Math.exp(-s.d / 80);
      const o = out(s.pan, s.g * p.vol);
      hold(hiss(o, t, p.dur + p.tail * (0.5 + 0.5 * (1 - far)), 0.32, 'lowpass', 300 + 1100 * far, 0.4, 160));   // эхо
      hiss(o, t, p.dur * k, 1, 'lowpass', Math.max(500, p.lp * far * k), 0.6, Math.max(250, p.lp * far * 0.2));  // хлопок
      if (s.d < 40) hiss(o, t, 0.028, 0.7, 'highpass', p.hp * 6 * k, 0.7);                                      // щелчок
      tone(o, t, p.dur * 1.1, p.tv, 'sine', p.thump * k, p.thump * 0.3);                                        // удар
    },
    explosion(pos) {
      if (!ctx || ctx.state !== 'running' || limited('boom', 0.04)) return;
      const s = spatial(pos), t = ctx.currentTime + Math.min(s.d / 343, 0.6), o = out(s.pan, Math.min(1, s.g * 1.9));
      hold(hiss(o, t, 1.7, 0.9, 'lowpass', 1500 * Math.exp(-s.d / 120) + 250, 0.5, 70));
      hiss(o, t, 0.12, 0.7, 'highpass', 900);
      tone(o, t, 0.8, 1.2, 'sine', 95, 24);
    },
    hit() { if (!ctx || limited('hit', 0.03)) return; const o = out(0, 0.22), t = ctx.currentTime; tone(o, t, 0.05, 1, 'triangle', 1750, 1100); },
    pickup() { if (!ctx || limited('pick', 0.05)) return; const o = out(0, 0.16), t = ctx.currentTime; tone(o, t, 0.08, 1, 'triangle', 520); tone(o, t + 0.07, 0.13, 1, 'triangle', 780); },
    step() {
      if (!ctx || limited('step', 0.12)) return;
      stepSide = -stepSide;
      const o = out(stepSide * 0.15, 0.17), t = ctx.currentTime;
      hiss(o, t, 0.09, 0.8, 'lowpass', R(500, 800), 0.6, 160); hiss(o, t + 0.02, 0.07, 0.22, 'bandpass', R(2200, 3400), 0.8);
    },
    ui() { if (!ctx || limited('ui', 0.03)) return; tone(out(0, 0.12), ctx.currentTime, 0.045, 1, 'square', 420, 260); },
    hurt() {
      if (!ctx || limited('hurt', 0.12)) return;
      const o = out(0, 0.5), t = ctx.currentTime;
      hiss(o, t, 0.12, 0.8, 'lowpass', 900, 0.7, 200); tone(o, t, 0.2, 0.7, 'sine', 140, 55);
    },
    underwater(on) {
      on = !!on; if (on === under) return; under = on;
      if (ctx) muffle.frequency.setTargetAtTime(on ? 420 : 20000, ctx.currentTime, 0.08);
    },
  };
  G.audio = A;
  return A;
}
