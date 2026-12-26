// Баллистика, зоны попадания, взрывы, броски, ближний бой, частицы и декали. Контракт — раздел G.fx в ARCHITECTURE.md.
import { THREE, G, R, clamp } from './state.js';

const GRAV = 9.81;
const MAX_BULLETS = 192, MAX_THROWN = 16, MAX_FLASH = 8, MAX_RODS = 12;
const ZONE_MUL = { head: 2, torso: 1, shoulder: 0.8, arm: 0.7, leg: 0.6 };
const PIERCE_LOSS = { glass: 0.35, cloth: 0.35, bark: 0.4, wood: 0.45 };
const RICOCHET_SIN = Math.sin(35 * Math.PI / 180);   // круче этого угла к поверхности пуля в металле застревает
const WET_SPEED = 0.35, WET_DMG = 0.5, WET_RANGE = 8; // обычная пуля под водой
const PROBE = 0.015;                                  // сдвиг пробных лучей при оценке нормали

export function initCombat() {
  const V3 = THREE.Vector3;
  const MAX_PARTS = 600;
  const Q = G.isMobile ? 0.6 : 1;                     // множитель количества частиц
  const root = new THREE.Group();
  root.name = 'fx';
  G.scene.add(root);

  // Рабочие объекты. Всё, что приходит из чужих модулей, сразу копируется в числа: они могут вернуть общий объект.
  const _p0 = new V3(), _p1 = new V3(), _c = new THREE.Color();
  const _opt = { skip: null, noWater: false };
  const N = { x: 0, y: 1, z: 0 };                     // результат estNormal
  const W = { t: 0, x: 0, y: 0, z: 0, type: '', mat: '', ref: null, thin: false, hasN: false, nx: 0, ny: 0, nz: 0 };
  const T = { t: 0, target: null, zone: '' };         // результат findTarget

  // ───────────────────────── Частицы ─────────────────────────
  const pPos = new Float32Array(MAX_PARTS * 3), pCol = new Float32Array(MAX_PARTS * 4), pSz = new Float32Array(MAX_PARTS * 2);
  const pVel = new Float32Array(MAX_PARTS * 3);
  const pDat = new Float32Array(MAX_PARTS * 6);       // life, maxLife, gravity, drag, grow, alpha
  let pn = 0, pOver = 0;
  const pGeo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(pCol, 4).setUsage(THREE.DynamicDrawUsage);
  const aSz = new THREE.BufferAttribute(pSz, 2).setUsage(THREE.DynamicDrawUsage);
  pGeo.setAttribute('position', aPos); pGeo.setAttribute('aCol', aCol); pGeo.setAttribute('aSz', aSz);
  pGeo.setDrawRange(0, 0);
  const pMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 500 } }]),
    fog: true, transparent: true, depthWrite: false, premultipliedAlpha: true,
    vertexShader: `
      attribute vec4 aCol; attribute vec2 aSz;
      uniform float uScale; varying vec4 vCol; varying float vAdd;
      #include <fog_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float d = max(-mvPosition.z, 0.05);
        gl_PointSize = clamp(aSz.x * uScale / d, 1.5, 220.0);
        vCol = aCol; vCol.a *= smoothstep(0.1, 0.5, d); vAdd = aSz.y;
        #include <fog_vertex>
      }`,
    // aSz.y = 1 — аддитивная частица (искры, огонь), 0 — обычная; обе живут в одном draw call за счёт premultiplied alpha
    fragmentShader: `
      varying vec4 vCol; varying float vAdd;
      #include <fog_pars_fragment>
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float a = vCol.a * smoothstep(0.5, 0.22, length(q));
        if (a < 0.004) discard;
        vec3 c = vCol.rgb;
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            float f = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          #else
            float f = smoothstep(fogNear, fogFar, vFogDepth);
          #endif
          c = mix(c, fogColor, f * (1.0 - vAdd));
          a *= 1.0 - f * vAdd;
        #endif
        c = linearToOutputTexel(vec4(c, 1.0)).rgb;
        gl_FragColor = vec4(c * a, a * (1.0 - vAdd));
      }`,
  });
  const points = new THREE.Points(pGeo, pMat);
  points.frustumCulled = false; points.renderOrder = 5;
  const _buf = new THREE.Vector2();
  points.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getDrawingBufferSize(_buf);
    pMat.uniforms.uScale.value = _buf.y * 0.5 * camera.projectionMatrix.elements[5];
    pMat.uniformsNeedUpdate = true;
  };
  root.add(points);

  function part(x, y, z, vx, vy, vz, size, grow, life, grav, drag, alpha, add) { // цвет берётся из _c
    let i;
    if (pn < MAX_PARTS) i = pn++; else { i = pOver; pOver = (pOver + 7) % MAX_PARTS; }
    const a = i * 3, c = i * 4, s = i * 2, d = i * 6;
    pPos[a] = x; pPos[a + 1] = y; pPos[a + 2] = z;
    pVel[a] = vx; pVel[a + 1] = vy; pVel[a + 2] = vz;
    pCol[c] = _c.r; pCol[c + 1] = _c.g; pCol[c + 2] = _c.b; pCol[c + 3] = alpha;
    pSz[s] = size; pSz[s + 1] = add;
    pDat[d] = life; pDat[d + 1] = life; pDat[d + 2] = grav; pDat[d + 3] = drag; pDat[d + 4] = grow; pDat[d + 5] = alpha;
  }
  // Пучок частиц: направление (nx,ny,nz) со случайным отклонением wild
  function emit(count, x, y, z, nx, ny, nz, speed, wild, color, size, grow, life, grav, drag, alpha, add) {
    _c.set(color);
    const r0 = _c.r, g0 = _c.g, b0 = _c.b;
    for (let k = Math.max(1, Math.round(count * Q)); k > 0; k--) {
      const s = speed * R(0.35, 1), t = R(0.75, 1.2);
      _c.r = r0 * t; _c.g = g0 * t; _c.b = b0 * t;
      part(x, y, z,
        (nx + R(-wild, wild)) * s, (ny + R(-wild, wild)) * s, (nz + R(-wild, wild)) * s,
        size * R(0.6, 1.3), grow, life * R(0.6, 1.1), grav, drag, alpha, add);
    }
  }
  function updateParts(dt) {
    if (!pn) { if (pGeo.drawRange.count) pGeo.setDrawRange(0, 0); return; }
    for (let i = 0; i < pn; i++) {
      let d = i * 6;
      while ((pDat[d] -= dt) <= 0) {                  // мёртвую частицу заменяем последней
        if (--pn === i) break;
        const l = pn;
        pPos.copyWithin(i * 3, l * 3, l * 3 + 3); pVel.copyWithin(i * 3, l * 3, l * 3 + 3);
        pCol.copyWithin(i * 4, l * 4, l * 4 + 4); pSz.copyWithin(i * 2, l * 2, l * 2 + 2);
        pDat.copyWithin(d, l * 6, l * 6 + 6);
      }
      if (i >= pn) break;
      const a = i * 3, k = Math.max(0, 1 - pDat[d + 3] * dt);
      pVel[a] *= k; pVel[a + 1] = pVel[a + 1] * k - pDat[d + 2] * dt; pVel[a + 2] *= k;
      pPos[a] += pVel[a] * dt; pPos[a + 1] += pVel[a + 1] * dt; pPos[a + 2] += pVel[a + 2] * dt;
      pSz[i * 2] += pDat[d + 4] * dt;
      const q = pDat[d] / pDat[d + 1];
      pCol[i * 4 + 3] = pDat[d + 5] * Math.min(1, q * 1.8);
    }
    pGeo.setDrawRange(0, pn);
    aPos.needsUpdate = aCol.needsUpdate = aSz.needsUpdate = true;
  }

  // Готовые эффекты
  const sparks = (x, y, z, nx, ny, nz, n) => emit(n, x, y, z, nx, ny, nz, 7, 0.7, 0xffc060, 0.05, 0, 0.35, 9, 1, 1, 1);
  const smoke = (x, y, z, n, speed, size, life, color, alpha) => emit(n, x, y, z, 0, 0.6, 0, speed, 0.9, color, size, size * 0.9, life, -0.4, 1.8, alpha, 0);
  function chips(x, y, z, nx, ny, nz, mat, n) {
    if (mat === 'glass') emit(n * 1.5, x, y, z, nx, ny, nz, 4, 0.8, 0xcfeee8, 0.05, 0, 0.7, GRAV, 0.5, 0.85, 0);
    else if (mat === 'cloth') emit(n * 0.6, x, y, z, nx, ny, nz, 1.6, 0.7, 0x8d8a70, 0.07, 0.1, 0.5, 2, 2, 0.6, 0);
    else {
      emit(n, x, y, z, nx, ny, nz, 4.5, 0.6, mat === 'bark' ? 0x5a4028 : 0xb08a58, 0.055, 0, 0.7, GRAV, 0.6, 1, 0);
      emit(2, x, y, z, nx, ny, nz, 0.8, 0.5, 0x8a7a60, 0.18, 0.5, 0.5, 0, 2, 0.35, 0);
    }
  }
  function dust(x, y, z, nx, ny, nz, stone) {
    const col = stone ? 0x9a9a94 : 0x6b5638;
    emit(5, x, y, z, nx, ny, nz, 3.6, 0.45, col, 0.06, 0, 0.6, GRAV, 0.5, 1, 0);
    emit(4, x, y, z, nx, ny, nz, 1.5, 0.4, col, 0.22, 0.9, 0.7, 0.3, 2.2, 0.4, 0);
    if (stone) sparks(x, y, z, nx, ny, nz, 2);
  }
  function splash(x, z, k) {
    emit(16 * k, x, 0.03, z, 0, 1, 0, 5 * k, 0.28, 0xe6f4f4, 0.11 * k, 0, 0.6, GRAV, 0.3, 0.85, 0);
    emit(4 * k, x, 0.05, z, 0, 0.35, 0, 1.2, 0.8, 0xe6f4f4, 0.35 * k, 1.4, 0.5, 0, 2, 0.6, 0);
  }
  const bubbles = (x, y, z) => emit(4, x, y, z, 0, 0.6, 0, 0.6, 0.6, 0xcfe8ea, 0.05, 0.02, 0.6, -1.5, 1, 0.6, 0);
  function flesh(x, y, z, dx, dy, dz) {
    emit(9, x, y, z, dx * 0.5, dy * 0.5 + 0.25, dz * 0.5, 3, 0.55, 0x7a0c0a, 0.06, 0, 0.55, GRAV, 0.6, 1, 0);
    emit(3, x, y, z, -dx * 0.3, 0, -dz * 0.3, 1, 0.4, 0x8a1410, 0.2, 0.5, 0.3, 0, 2, 0.45, 0);
  }

  // ───────────────────────── Инстансы ─────────────────────────
  function inst(geo, mat, max, order) {
    const m = new THREE.InstancedMesh(geo, mat, max);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.frustumCulled = false; m.renderOrder = order;
    root.add(m);
    return m;
  }
  // Меши всегда видимы (count = 0), чтобы шейдеры скомпилировались в первом кадре, а не при первом выстреле.
  const tracers = inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }), MAX_BULLETS, 6);
  const flashes = inst(new THREE.IcosahedronGeometry(1, 3), new THREE.ShaderMaterial({   // мягкий край: яркость падает к силуэту
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec3 vN, vP, vC;
      void main() {
        vec4 p = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vN = normalMatrix * mat3(instanceMatrix) * normal; vP = p.xyz; vC = instanceColor;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      varying vec3 vN, vP, vC;
      void main() {
        float k = abs(dot(normalize(vN), normalize(vP)));
        gl_FragColor = vec4(vC * k * k, 1.0);
      }`,
  }), MAX_FLASH, 7);
  const rods = inst(new THREE.CylinderGeometry(0.5, 0.5, 1, 7).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial(), MAX_RODS, 0);
  const rocks = inst(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ flatShading: true }), MAX_THROWN, 0);

  // Матрица инстанса: ось Z вдоль единичного (dx,dy,dz), масштаб (sx, sx, sz), поворот roll вокруг Z
  function setInst(mesh, i, x, y, z, dx, dy, dz, sx, sz, roll) {
    let ux, uy = 0, uz;
    const h = Math.hypot(dx, dz);
    if (h > 1e-4) { ux = dz / h; uz = -dx / h; } else { ux = 1; uz = 0; }
    let vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    if (roll) {
      const c = Math.cos(roll), s = Math.sin(roll), ax = ux, ay = uy, az = uz;
      ux = ax * c + vx * s; uy = ay * c + vy * s; uz = az * c + vz * s;
      vx = vx * c - ax * s; vy = vy * c - ay * s; vz = vz * c - az * s;
    }
    const m = mesh.instanceMatrix.array, o = i * 16;
    m[o] = ux * sx; m[o + 1] = uy * sx; m[o + 2] = uz * sx; m[o + 3] = 0;
    m[o + 4] = vx * sx; m[o + 5] = vy * sx; m[o + 6] = vz * sx; m[o + 7] = 0;
    m[o + 8] = dx * sz; m[o + 9] = dy * sz; m[o + 10] = dz * sz; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
  }
  function setCol(mesh, i, r, g, b) {
    const a = mesh.instanceColor.array, o = i * 3;
    a[o] = r; a[o + 1] = g; a[o + 2] = b;
  }
  function commit(mesh, n) {
    if (n) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; }
    mesh.count = n;
  }

  // ───────────────────────── Декали (кольцевые буферы) ─────────────────────────
  function blotch(size, draw) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    draw(cv.getContext('2d'), size);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function decalRing(tex, max) {
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    return { mesh: inst(new THREE.PlaneGeometry(1, 1), mat, max, 1), max, next: 0, refs: new Array(max).fill(null) };
  }
  const barkRing = decalRing(blotch(32, (c, s) => {
    const h = s / 2;
    c.fillStyle = '#b48c5c';                          // светлая расщеплённая древесина
    c.beginPath();
    for (let i = 0; i < 18; i++) { const a = i / 18 * 6.283, r = h * (i % 2 ? 0.55 : R(0.75, 0.98)); c.lineTo(h + Math.cos(a) * r, h + Math.sin(a) * r); }
    c.fill();
    const g = c.createRadialGradient(h, h, 0, h, h, h * 0.55);
    g.addColorStop(0, '#0c0704'); g.addColorStop(0.6, '#23150b'); g.addColorStop(1, 'rgba(60,38,20,0)');
    c.fillStyle = g; c.fillRect(0, 0, s, s);
  }), G.isMobile ? 64 : 128);
  const bloodRing = decalRing(blotch(64, (c, s) => {
    const h = s / 2;
    c.fillStyle = 'rgba(84,8,6,0.86)';
    for (let i = 0; i < 26; i++) {
      const a = R(0, 6.283), d = Math.pow(Math.random(), 0.8) * h * 0.78, r = (1 - d / h) * h * R(0.16, 0.42) + 1;
      c.beginPath(); c.arc(h + Math.cos(a) * d, h + Math.sin(a) * d, Math.min(r, h - d), 0, 6.283); c.fill();
    }
  }), G.isMobile ? 40 : 80);

  function stamp(ring, x, y, z, nx, ny, nz, size, ref) {
    const i = ring.next;
    ring.next = (i + 1) % ring.max;
    ring.refs[i] = ref || null;
    setInst(ring.mesh, i, x + nx * 0.012, y + ny * 0.012, z + nz * 0.012, nx, ny, nz, size, 1, R(0, 6.283));
    ring.mesh.instanceMatrix.needsUpdate = true;
    if (ring.mesh.count <= i) ring.mesh.count = i + 1;
  }
  // Вмятины не должны висеть в воздухе после падения дерева: убираем по ref или по радиусу взрыва
  function wipeBark(ref, x, y, z, r) {
    const m = barkRing.mesh.instanceMatrix.array;
    let hit = false;
    for (let i = 0; i < barkRing.mesh.count; i++) {
      const o = i * 16;
      if (ref ? barkRing.refs[i] === ref : Math.hypot(m[o + 12] - x, m[o + 13] - y, m[o + 14] - z) < r) {
        m.fill(0, o, o + 15); barkRing.refs[i] = null; hit = true;
      }
    }
    if (hit) barkRing.mesh.instanceMatrix.needsUpdate = true;
  }
  function bloodGround(x, y, z, size) {
    const w = G.world;
    if (!w?.getH) return;
    const h = w.getH(x, z);
    const g = w.ground ? w.ground(x, z, y) : h;
    if (g > h + 0.05) stamp(bloodRing, x, g, z, 0, 1, 0, size);  // настил моста или вышки
    else if (h > 0) { terrainNormal(x, z); stamp(bloodRing, x, h + 0.01, z, N.x, N.y, N.z, size); }
  }

  // ───────────────────────── Геометрия попаданий ─────────────────────────
  function terrainNormal(x, z) {
    const w = G.world, e = 0.4;
    const nx = w.getH(x - e, z) - w.getH(x + e, z), nz = w.getH(x, z - e) - w.getH(x, z + e), ny = 2 * e;
    const l = Math.hypot(nx, ny, nz);
    N.x = nx / l; N.y = ny / l; N.z = nz / l;
  }
  // Отрезок против мира; результат копируется в W
  function worldHit(ax, ay, az, bx, by, bz, skip, noWater) {
    const w = G.world;
    if (!w?.segHit) return false;
    _p0.set(ax, ay, az); _p1.set(bx, by, bz);
    _opt.skip = skip; _opt.noWater = noWater;
    const h = w.segHit(_p0, _p1, _opt);
    if (!h) return false;
    W.t = h.t; W.type = h.type; W.mat = h.mat; W.ref = h.ref ?? null; W.thin = !!h.thin;
    W.x = ax + (bx - ax) * h.t; W.y = ay + (by - ay) * h.t; W.z = az + (bz - az) * h.t;
    W.hasN = !!h.normal;
    if (h.normal) { W.nx = h.normal.x; W.ny = h.normal.y; W.nz = h.normal.z; }
    return true;
  }
  const P1 = { x: 0, y: 0, z: 0 }, P2 = { x: 0, y: 0, z: 0 };
  function probe(out, x, y, z, dx, dy, dz, ox, oy, oz, ref, skip) {
    for (let s = PROBE; s > -PROBE * 2; s -= PROBE * 2) {
      const ax = x + ox * s, ay = y + oy * s, az = z + oz * s;
      if (worldHit(ax - dx * 0.6, ay - dy * 0.6, az - dz * 0.6, ax + dx * 0.6, ay + dy * 0.6, az + dz * 0.6, skip, true) && W.ref === ref) {
        out.x = W.x - x; out.y = W.y - y; out.z = W.z - z;
        return true;
      }
    }
    return false;
  }
  // segHit не отдаёт нормаль — восстанавливаем её двумя соседними лучами. Затирает W, пишет в N. d — единичный вектор полёта.
  function estNormal(dx, dy, dz, skip) {
    const x = W.x, y = W.y, z = W.z, ref = W.ref;
    if (W.hasN) { N.x = W.nx; N.y = W.ny; N.z = W.nz; }
    else if (W.type === 'terrain') terrainNormal(x, z);
    else {
      const h = Math.hypot(dx, dz);
      const ux = h > 1e-4 ? dz / h : 1, uz = h > 1e-4 ? -dx / h : 0;
      const vx = dy * uz, vy = dz * ux - dx * uz, vz = -dy * ux;
      N.x = -dx; N.y = -dy; N.z = -dz;
      if (probe(P1, x, y, z, dx, dy, dz, ux, 0, uz, ref, skip) && probe(P2, x, y, z, dx, dy, dz, vx, vy, vz, ref, skip)) {
        const nx = P1.y * P2.z - P1.z * P2.y, ny = P1.z * P2.x - P1.x * P2.z, nz = P1.x * P2.y - P1.y * P2.x;
        const l = Math.hypot(nx, ny, nz);
        if (l > 1e-9) { N.x = nx / l; N.y = ny / l; N.z = nz / l; }
      }
    }
    if (N.x * dx + N.y * dy + N.z * dz > 0) { N.x = -N.x; N.y = -N.y; N.z = -N.z; }
  }

  // Отрезок p0 + d·t против вертикального цилиндра. Возвращает t входа или -1. pad раздувает цилиндр.
  function segCyl(px, py, pz, dx, dy, dz, tg, pad) {
    const fx = px - tg.pos.x, fz = pz - tg.pos.z, r = tg.radius + pad;
    const a = dx * dx + dz * dz, c = fx * fx + fz * fz - r * r;
    let t0 = 0, t1 = 1;
    if (a < 1e-9) { if (c > 0) return -1; }
    else {
      const b = fx * dx + fz * dz, q = b * b - a * c;
      if (q <= 0) return -1;
      const s = Math.sqrt(q);
      t0 = Math.max(0, (-b - s) / a); t1 = Math.min(1, (-b + s) / a);
    }
    const lo = tg.pos.y - pad - py, hi = tg.pos.y + tg.height + pad - py;
    if (Math.abs(dy) < 1e-9) { if (lo > 0 || hi < 0) return -1; }
    else {
      const u = lo / dy, v = hi / dy;
      t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
    }
    return t0 <= t1 ? t0 : -1;
  }
  // Зона по точке наибольшего сближения линии полёта с осью тела. '' — пуля прошла мимо (рядом с головой).
  function zoneOf(px, py, pz, dx, dy, dz, tg) {
    const fx = px - tg.pos.x, fz = pz - tg.pos.z, a = dx * dx + dz * dz, H = tg.height;
    if (a < 1e-9) return 'head';
    const tc = -(fx * dx + fz * dz) / a;
    const lat = Math.abs(fx * dz - fz * dx) / Math.sqrt(a) / tg.radius;
    let rel = clamp((py + dy * tc - tg.pos.y) / H, 0, 1);
    if (H < 0.95) {                                   // собака, дрон: без рук и плеч
      if (rel > 0.7 && lat < 0.45) return 'head';
      return H > 0.6 && rel < 0.35 ? 'leg' : 'torso';
    }
    const head = 1 - clamp(0.25 / H, 0.14, 0.25);     // голова ~25 см и у стоящего, и у присевшего
    if (rel > head) {
      if (lat < 0.38) return 'head';
      const half = Math.sqrt(Math.max(0, 1 - lat * lat)) * tg.radius / Math.sqrt(a);
      rel = (py + dy * (tc + half) - tg.pos.y) / H;   // крутой выстрел сверху ещё может задеть плечо на выходе
      return rel > head ? '' : 'shoulder';
    }
    if (rel < 0.5) return 'leg';
    if (rel > head - 0.1 && lat > 0.38) return 'shoulder';
    return lat > 0.62 ? 'arm' : 'torso';
  }
  function testTarget(tg, px, py, pz, dx, dy, dz, team, pad, zones) {
    if (!tg || !tg.alive || tg.team === team) return;
    const t = segCyl(px, py, pz, dx, dy, dz, tg, pad);
    if (t < 0 || t >= T.t) return;
    const zone = zones ? zoneOf(px, py, pz, dx, dy, dz, tg) : 'melee';
    if (zone) { T.t = t; T.target = tg; T.zone = zone; }
  }
  function findTarget(px, py, pz, dx, dy, dz, team, pad, zones) {
    T.t = 2; T.target = null;
    const list = G.actors;
    for (let i = 0; i < list.length; i++) testTarget(list[i], px, py, pz, dx, dy, dz, team, pad, zones);
    testTarget(G.player, px, py, pz, dx, dy, dz, team, pad, zones);
    return T.target !== null;
  }

  // Общая часть любого попадания по телу. Возвращает результат onHit.
  function strike(tg, dmg, zone, x, y, z, dx, dy, dz, owner) {
    const res = tg.onHit(dmg, zone, { dir: new V3(dx, dy, dz), point: new V3(x, y, z), owner: owner || null }) || 'hit';
    if (res === 'block' || tg.kind === 'drone') sparks(x, y, z, -dx, -dy + 0.2, -dz, 8);
    else {
      if (tg !== G.player) flesh(x, y, z, dx, dy, dz); // в камере игрока брызги только мешают
      bloodGround(tg.pos.x + dx * R(0.2, 0.9) + R(-0.3, 0.3), tg.pos.y + 0.2, tg.pos.z + dz * R(0.2, 0.9) + R(-0.3, 0.3), R(0.35, 0.8));
    }
    if (res !== 'block' && owner && owner === G.player && tg.team !== owner.team) G.ui?.hitMarker?.(zone, res === 'kill');
    return res;
  }
  // Урон предмету мира. В info кладём автора, чтобы взрыв бочки засчитался ему.
  function hurtRef(ref, dmg, team, owner, axe) {
    if (!ref) return false;
    const r = G.world?.damageRef?.(ref, dmg, { axe: !!axe, team, owner: owner || null });
    return !!r?.broken;
  }

  // ───────────────────────── Пули ─────────────────────────
  const bl = [];
  for (let i = 0; i < MAX_BULLETS; i++) bl.push({
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, life: 0, dist: 0, seg: 0, dmg: 0, w: null, team: '', owner: null,
    skip: null, wet: false, wetLeft: 0, bounces: 0, shot: 0, dead: false, len: 0, wid: 0, r: 0, gr: 0, b: 0, ox: 0, oy: 0, oz: 0, puff: 0,
  });
  let nb = 0, shotId = 0;
  const shotFlags = new Uint8Array(256);              // 1 — выстрел уже засчитан в hits, 2 — в head (дробь считается один раз)

  function fire(origin, dir, w, team, owner, opts) {
    const dl = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const dx = dir.x / dl, dy = dir.y / dl, dz = dir.z / dl;
    const ox = origin.x, oy = origin.y, oz = origin.z;
    const spread = (w.spread || 0) * (opts?.spreadMul ?? 1), dmg = w.dmg * (opts?.dmgMul ?? 1);
    const h = Math.hypot(dx, dz);
    const ux = h > 1e-4 ? -dz / h : 1, uz = h > 1e-4 ? dx / h : 0;            // вправо
    const vx = -dy * uz, vy = dx * uz - dz * ux, vz = dy * ux;                // знак не важен для разброса
    const mine = owner && owner === G.player;

    // Вспышку и начало трассера рисуем у ствола: opts.muzzle, а если его нет и игрок стреляет из глаз — примерная точка
    let mx = 0, my = 0, mz = 0;
    if (opts?.muzzle) { mx = opts.muzzle.x - ox; my = opts.muzzle.y - oy; mz = opts.muzzle.z - oz; }
    else if (mine) {
      const e = G.player.eye?.();
      if (e && Math.abs(e.x - ox) + Math.abs(e.y - oy) + Math.abs(e.z - oz) < 0.5) {
        mx = ux * 0.16 + dx * 0.9; my = dy * 0.9 - 0.13; mz = uz * 0.16 + dz * 0.9;
      }
    }
    if (mine) G.stats.shots++;
    const along = mx * dx + my * dy + mz * dz;          // трассеру нужна только поперечная часть смещения
    shotId = (shotId + 1) & 255; shotFlags[shotId] = 0;

    for (let p = w.pellets || 1; p > 0 && nb < MAX_BULLETS; p--) {
      const a = R(0, 6.2832), r = spread * Math.sqrt(Math.random()), c = Math.cos(a) * r, s = Math.sin(a) * r;
      let bx = dx + ux * c + vx * s, by = dy + vy * s, bz = dz + uz * c + vz * s;
      const n = w.v / Math.hypot(bx, by, bz);
      const b = bl[nb++];
      b.x = ox; b.y = oy; b.z = oz;
      b.vx = bx * n; b.vy = by * n; b.vz = bz * n;
      b.g = w.laser ? 0 : w.rocket ? 1 : GRAV;        // у ракеты работает двигатель, луч не падает
      b.life = w.rocket ? 5 : 3; b.dist = 0; b.seg = 0; b.dmg = dmg; b.w = w; b.team = team; b.owner = owner || null;
      b.skip = null; b.wet = false; b.bounces = 0; b.shot = shotId; b.dead = false; b.puff = 0;
      b.ox = mx - dx * along; b.oy = my - dy * along; b.oz = mz - dz * along;
      if (w.laser) { b.len = 4; b.wid = 1.6; b.r = 1; b.gr = 0.06; b.b = 0.04; }
      else if (w.rocket) { b.len = 1.1; b.wid = 5; b.r = 1; b.gr = 0.45; b.b = 0.12; }
      else if (w.slow) { b.len = 3; b.wid = 1.8; b.r = 0.75; b.gr = 0.95; b.b = 1; }
      else {
        b.len = w.pellets ? 2 : clamp(w.v * 0.011, 3, 10); b.wid = w.pellets ? 0.7 : 1;
        if (team === 'enemy') { b.r = 1; b.gr = 0.42; b.b = 0.18; } else { b.r = 1; b.gr = 0.8; b.b = 0.4; }
      }
      if (oy < 0) enterWater(b);
    }

    const fx = ox + mx, fy = oy + my, fz = oz + mz;
    if (oy < 0) bubbles(fx, fy, fz);
    else {
      const near = mine ? 0.45 : 1;                   // вспышка в 90 см от камеры не должна закрывать экран
      const big = near * (w.rocket ? 2.2 : w.pellets || w.dmg > 60 ? 1.5 : 1), col = w.laser ? 0xff3020 : 0xffb050;
      _c.set(col);
      part(fx, fy, fz, dx, dy, dz, 0.42 * big, 2, 0.055, 0, 0, 0.95, 1);
      part(fx + dx * 0.16, fy + dy * 0.16, fz + dz * 0.16, dx * 2, dy * 2, dz * 2, 0.24 * big, 1, 0.045, 0, 0, 1, 1);
      if (!w.laser) {
        emit(2 * big, fx, fy, fz, dx, dy, dz, 9, 0.12, 0xffc070, 0.03 * near, 0, 0.1, 0, 1, 1, 1);
        emit(1, fx, fy, fz, dx, dy + 0.2, dz, 1.2, 0.2, 0xa8a8a0, 0.12 * big, 0.6 * near, 0.4, -0.3, 2, 0.22 * near, 0);
      }
      if (w.rocket) smoke(ox - dx * 0.8, oy, oz - dz * 0.8, 6, 2, 0.5, 0.9, 0xb0b0a8, 0.4);
    }
    G.audio?.shot?.(w, origin);
    G.ai?.noise?.(origin, 70, team);
  }

  // Гарпун сделан для воды: почти не тормозит и летит далеко, иначе водолаз бесполезен
  function enterWater(b) {
    const slow = b.w.slow, k = slow ? 0.85 : WET_SPEED;
    b.wet = true; b.wetLeft = slow ? 40 : WET_RANGE;
    b.vx *= k; b.vy *= k; b.vz *= k;
    if (!slow) b.dmg *= WET_DMG;
  }

  function stepBullet(b, dt) {
    b.life -= dt;
    if (b.life <= 0 || b.dist > 600) { b.dead = true; if (b.w.rocket) blowRocket(b); return; }
    b.vy -= b.g * dt * (b.dist === 0 ? 0.5 : 1);        // полушаг в начале делает параболу точной при любом dt
    let rem = dt;
    for (let k = 0; k < 6 && rem > 1e-6; k++) {       // за кадр возможны несколько событий: пробитие, рикошет, вода
      const px = b.x, py = b.y, pz = b.z;
      let dx = b.vx * rem, dy = b.vy * rem, dz = b.vz * rem;
      let len = Math.hypot(dx, dy, dz), stop = false;
      if (len < 1e-6) return;
      if (b.wet && len >= b.wetLeft) { const q = b.wetLeft / len; dx *= q; dy *= q; dz *= q; len = b.wetLeft; stop = true; }
      if (len < 1e-6) { b.dead = true; return; }
      const ux = dx / len, uy = dy / len, uz = dz / len;

      const wh = worldHit(px, py, pz, px + dx, py + dy, pz + dz, b.skip, b.wet);
      const th = findTarget(px, py, pz, dx, dy, dz, b.team, b.w.rocket ? 1 : 0, !b.w.rocket);

      if (!wh && !th) {
        b.x += dx; b.y += dy; b.z += dz; b.dist += len; b.seg += len;
        if (b.wet) {
          b.wetLeft -= len;
          if (stop) { b.dead = true; bubbles(b.x, b.y, b.z); }
          else if (py < 0 && b.y > 0) { b.wet = false; splash(b.x, b.z, 0.7); }  // вылетела из воды
          else if (Math.random() < 0.4) bubbles(b.x, b.y, b.z);
        }
        return;
      }

      const t = th && (!wh || T.t <= W.t) ? T.t : W.t, isT = th && (!wh || T.t <= W.t);
      b.x = px + dx * t; b.y = py + dy * t; b.z = pz + dz * t;
      b.dist += len * t; b.seg += len * t; if (b.wet) b.wetLeft -= len * t;
      rem *= 1 - t;

      if (b.w.rocket) {
        b.dead = true;
        if (!isT) { b.x -= ux * 0.2; b.y -= uy * 0.2; b.z -= uz * 0.2; }
        blowRocket(b);
        return;
      }
      if (isT) { b.dead = true; hitTarget(b, ux, uy, uz); return; }
      if (!hitWorld(b, ux, uy, uz)) { b.dead = true; return; }
    }
  }
  const _boom = new V3();
  function blowRocket(b) { _boom.set(b.x, b.y, b.z); explode(_boom, 6, b.dmg, b.team, b.owner); }

  function hitTarget(b, ux, uy, uz) {
    const zone = T.zone, owner = b.owner;
    const res = strike(T.target, b.dmg * ZONE_MUL[zone], zone, b.x, b.y, b.z, ux, uy, uz, owner);
    if (owner && owner === G.player && res !== 'block') {
      const f = shotFlags[b.shot];
      if (!(f & 1)) G.stats.hits++;
      if (zone === 'head' && !(f & 2)) G.stats.head++;
      shotFlags[b.shot] = f | 1 | (zone === 'head' ? 2 : 0);
    }
  }

  // Попадание в мир; true — пуля летит дальше
  function hitWorld(b, ux, uy, uz) {
    const { type, mat, ref, thin } = W, x = b.x, y = b.y, z = b.z;
    if (type === 'water' || mat === 'water') {
      splash(x, z, b.w.pellets ? 0.6 : 1);
      enterWater(b);
      b.y -= 0.01;
      return true;
    }
    if (mat === 'metal') {
      estNormal(ux, uy, uz, b.skip);
      const nx = N.x, ny = N.y, nz = N.z, dot = ux * nx + uy * ny + uz * nz;
      sparks(x, y, z, nx + ux * 0.5, ny + uy * 0.5, nz + uz * 0.5, 7);
      if (type === 'box') hurtRef(ref, b.dmg, b.team, b.owner);
      if (-dot > RICOCHET_SIN || b.bounces >= 2 || b.dmg < 4) return false;
      const v = Math.hypot(b.vx, b.vy, b.vz) * 0.6, j = 0.05;
      const rx = ux - 2 * dot * nx + R(-j, j), ry = uy - 2 * dot * ny + R(-j, j), rz = uz - 2 * dot * nz + R(-j, j);
      const out = Math.max(0, 0.03 - (rx * nx + ry * ny + rz * nz)); // разброс не должен загнать пулю обратно в металл
      const wx = rx + nx * out, wy = ry + ny * out, wz = rz + nz * out, l = v / Math.hypot(wx, wy, wz);
      b.vx = wx * l; b.vy = wy * l; b.vz = wz * l;
      b.x += nx * 0.02; b.y += ny * 0.02; b.z += nz * 0.02;
      b.dmg *= 0.5; b.bounces++; b.skip = ref; b.seg = 0; b.ox = b.oy = b.oz = 0;
      return true;
    }
    if (thin) {
      chips(x, y, z, -ux * 0.6, -uy * 0.6 + 0.2, -uz * 0.6, mat, 5);
      chips(x + ux * 0.15, y + uy * 0.15, z + uz * 0.15, ux * 0.8, uy * 0.8 + 0.1, uz * 0.8, mat, 6);
      if (type === 'tree') leaves(x, y + 2.2, z, 5);
      else hurtRef(ref, b.dmg, b.team, b.owner);
      b.dmg *= 1 - (PIERCE_LOSS[mat] ?? 0.4);
      b.vx *= 0.85; b.vy *= 0.85; b.vz *= 0.85;
      b.skip = ref;
      b.x += ux * 0.01; b.y += uy * 0.01; b.z += uz * 0.01;
      return b.dmg > 2;
    }
    if (mat === 'barrel') {
      sparks(x, y, z, -ux, -uy, -uz, 6);
      hurtRef(ref, b.dmg, b.team, b.owner);
      return false;
    }
    estNormal(ux, uy, uz, b.skip);
    const nx = N.x, ny = N.y, nz = N.z;
    if (type === 'tree') {
      chips(x, y, z, nx, ny + 0.2, nz, 'bark', 6);
      stamp(barkRing, x, y, z, nx, ny, nz, R(0.09, 0.15), ref);
    } else if (mat === 'stone' || mat === 'dirt' || type === 'terrain' || type === 'rock') {
      if (b.wet) bubbles(x, y, z); else dust(x, y, z, nx, ny, nz, mat === 'stone' || type === 'rock');
    } else {
      chips(x, y, z, nx, ny + 0.1, nz, mat, 6);
      hurtRef(ref, b.dmg, b.team, b.owner);
    }
    return false;
  }
  function leaves(x, y, z, n) { emit(n, x, y, z, 0, 0.1, 0, 1.2, 1, 0x4f7032, 0.09, 0, 2, 1.1, 1.4, 0.95, 0); }

  function updateBullets(dt) {
    for (let i = 0; i < nb;) {                        // убитые в прошлом кадре уже показали последний отрезок трассера
      if (bl[i].dead) { const b = bl[i]; b.skip = null; b.owner = null; nb--; bl[i] = bl[nb]; bl[nb] = b; } else i++;
    }
    const live = nb;
    for (let i = 0; i < live && i < nb; i++) stepBullet(bl[i], dt);
    const cm = G.camera?.matrixWorld.elements;
    let nr = 0, n = 0;
    for (let i = 0; i < nb; i++) {
      const b = bl[i], v = Math.hypot(b.vx, b.vy, b.vz) || 1, len = Math.min(b.len * (b.wet ? 0.5 : 1), b.seg);
      if (b.w.rocket && !b.dead) {
        const dx = b.vx / v, dy = b.vy / v, dz = b.vz / v;
        if (nr < MAX_RODS) { setInst(rods, nr, b.x, b.y, b.z, dx, dy, dz, 0.13, 0.8, 0); setCol(rods, nr++, 0.16, 0.19, 0.1); }
        for (; b.puff < b.dist; b.puff += 0.8) {
          const q = b.dist - b.puff + 0.4;
          smoke(b.x - dx * q, b.y - dy * q, b.z - dz * q, 1 / Q, 0.5, 0.42, 1.2, 0xd0d0c8, 0.6);
        }
      }
      if (len < 0.05) continue;
      // смещение от глаз к стволу плавно сходит на нет к 25 м
      const k1 = Math.max(0, 1 - b.dist / 25), k0 = Math.max(0, 1 - (b.dist - len) / 25), q = len / v;
      const hx = b.x + b.ox * k1, hy = b.y + b.oy * k1, hz = b.z + b.oz * k1;
      const tx = b.x - b.vx * q + b.ox * k0, ty = b.y - b.vy * q + b.oy * k0, tz = b.z - b.vz * q + b.oz * k0;
      const ex = hx - tx, ey = hy - ty, ez = hz - tz, l = Math.hypot(ex, ey, ez) || 1;
      const cx = (hx + tx) / 2, cy = (hy + ty) / 2, cz = (hz + tz) / 2;
      const dc = cm ? Math.hypot(cx - cm[12], cy - cm[13], cz - cm[14]) : 10;
      setInst(tracers, n, cx, cy, cz, ex / l, ey / l, ez / l, Math.max(0.014, dc * 0.0016) * b.wid, l, 0);
      setCol(tracers, n++, b.r, b.gr, b.b);
    }
    commit(tracers, n); commit(rods, nr);
  }

  // ───────────────────────── Взрывы ─────────────────────────
  const fl = [];
  for (let i = 0; i < MAX_FLASH; i++) fl.push({ x: 0, y: 0, z: 0, r: 0, t: 1 });
  let fNext = 0, exploding = false;
  const queue = [];                                   // цепные взрывы (бочки) — по одному кадру на звено, без рекурсии

  function explode(pos, radius, dmg, team, owner) {
    if (exploding) { queue.push({ pos: new V3(pos.x, pos.y, pos.z), radius, dmg, team, owner }); return; }
    exploding = true;
    try { doExplode(pos.x, pos.y, pos.z, radius, dmg, team, owner); } finally { exploding = false; }
  }
  function doExplode(x, y, z, radius, dmg, team, owner) {
    const k = radius / 7, f = fl[fNext];
    fNext = (fNext + 1) % MAX_FLASH;
    f.x = x; f.y = y; f.z = z; f.r = radius * 0.55; f.t = 0;
    emit(10, x, y, z, 0, 0.5, 0, 7 * k, 0.9, 0xff8a30, 0.9 * k, 1.5, 0.4, 0, 3, 0.8, 1);
    emit(16, x, y, z, 0, 0.7, 0, 16 * k, 0.9, 0xffc060, 0.08, 0, 0.7, GRAV, 0.8, 1, 1);
    emit(18, x, y, z, 0, 0.9, 0, 12 * k, 0.7, 0x4a3c28, 0.12, 0, 1.3, GRAV, 0.3, 1, 0);
    smoke(x, y + 0.3, z, 16, 4.5 * k, 1.3 * k, 2.1, 0x55524c, 0.5);
    if (y < 0.5 && (G.world?.getH?.(x, z) ?? 1) < 0) splash(x, z, 2.5);

    const list = G.actors;
    for (let i = list.length - 1; i >= 0; i--) blastTarget(list[i], x, y, z, radius, dmg, team, owner);
    blastTarget(G.player, x, y, z, radius, dmg, team, owner);

    const p = new V3(x, y, z);                        // чужие модули могут сохранить вектор
    wipeBark(null, x, y, z, radius);
    G.world?.breakInRadius?.(p, radius, dmg, { owner, team });
    G.world?.blast?.(p, radius);
    G.audio?.explosion?.(p);
    G.ai?.noise?.(p, 120, team || 'ally');
    const pl = G.player;
    if (pl?.pos) {
      const d = Math.hypot(pl.pos.x - x, pl.pos.y + 1 - y, pl.pos.z - z);
      G.shake = Math.min(1.5, (G.shake || 0) + 1.2 * k * Math.max(0, 1 - d / (radius * 5)));
    }
  }
  function blastTarget(tg, x, y, z, radius, dmg, team, owner) {
    if (!tg || !tg.alive) return;
    let dx = tg.pos.x - x, dz = tg.pos.z - z, dy = clamp(y, tg.pos.y, tg.pos.y + tg.height) - y;
    const d = Math.max(0, Math.hypot(dx, dy, dz) - tg.radius);
    if (d >= radius) return;
    const fall = Math.min(1, (1 - d / radius) * 1.25);  // ближние 20 % радиуса — полный урон
    dy = tg.pos.y + tg.height * 0.6 - y;
    const l = Math.hypot(dx, dy, dz) || 1;
    dx /= l; dy /= l; dz /= l;
    strike(tg, dmg * fall * (team && tg.team === team ? 0.5 : 1), 'blast', tg.pos.x, tg.pos.y + tg.height * 0.6, tg.pos.z, dx, dy, dz, owner);
  }
  function updateFlashes(dt) {
    let n = 0;
    for (let i = 0; i < MAX_FLASH; i++) {
      const f = fl[i];
      if (f.t >= 1) continue;
      const q = 1 - f.t, s = f.r * (0.25 + 0.75 * (1 - q * q * q));
      setInst(flashes, n, f.x, f.y, f.z, 0, 0, 1, s, s, 0);
      setCol(flashes, n++, 1.1 * q, 0.8 * q * q, 0.45 * q * q * q);
      f.t += dt / 0.28;
    }
    commit(flashes, n);
  }

  // ───────────────────────── Броски ─────────────────────────
  const th = [];
  for (let i = 0; i < MAX_THROWN; i++) th.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0, t: 0, rest: 0, spin: 0, gren: false, used: false, wet: false, team: '', owner: null, skip: null, hitT: null });
  let tNext = 0;

  function throwObj(origin, vel, type, team, owner) {
    let o = null;
    for (let i = 0; i < MAX_THROWN && !o; i++) if (!th[i].on) o = th[i];
    if (!o) { o = th[tNext]; tNext = (tNext + 1) % MAX_THROWN; }
    o.on = true; o.x = origin.x; o.y = origin.y; o.z = origin.z; o.vx = vel.x; o.vy = vel.y; o.vz = vel.z;
    o.gren = type === 'grenade'; o.r = o.gren ? 0.075 : 0.085;
    o.t = 0; o.rest = 0; o.spin = 0; o.used = false; o.wet = origin.y < 0; o.team = team; o.owner = owner || null; o.skip = null; o.hitT = null;
  }
  // Отскок от поверхности с нормалью N: e — упругость, fr — сохранение касательной скорости
  function bounce(o, e, fr) {
    const d = o.vx * N.x + o.vy * N.y + o.vz * N.z;
    if (d >= 0) return;
    o.vx = (o.vx - d * N.x) * fr - d * e * N.x;
    o.vy = (o.vy - d * N.y) * fr - d * e * N.y;
    o.vz = (o.vz - d * N.z) * fr - d * e * N.z;
  }
  function stepThrown(o, dt) {
    o.t += dt;
    if (o.gren && o.t >= 2.5) {
      o.on = false;
      _boom.set(o.x, o.y + 0.15, o.z);
      explode(_boom, 7, 140, o.team, o.owner);
      return;
    }
    if (!o.gren && (o.rest > 1.5 || o.t > 10)) { o.on = false; return; }
    if (o.wet) { const k = Math.max(0, 1 - 2.5 * dt); o.vx *= k; o.vy *= k; o.vz *= k; }
    o.vy -= (o.wet ? 5 : GRAV) * dt;
    const px = o.x, py = o.y, pz = o.z, dx = o.vx * dt, dy = o.vy * dt, dz = o.vz * dt;
    const len = Math.hypot(dx, dy, dz), v = len / dt;
    if (len < 1e-7) return;
    const ux = dx / len, uy = dy / len, uz = dz / len;

    if (!o.gren && v > 3 && findTarget(px, py, pz, dx, dy, dz, o.team, o.r, false) && T.target !== o.hitT) {
      const tg = T.target, tt = T.t;
      if (!worldHit(px, py, pz, px + dx * tt, py + dy * tt, pz + dz * tt, o.skip, true)) {
        o.hitT = tg; o.used = true;
        o.x += dx * tt; o.y += dy * tt; o.z += dz * tt;
        o.vx *= -0.2; o.vy = Math.abs(o.vy) * 0.2; o.vz *= -0.2;
        strike(tg, 15, 'melee', o.x, o.y, o.z, ux, uy, uz, o.owner);
        return;
      }
    }

    // Предметы мира; землю обрабатываем по высоте, чтобы шар не проваливался. Луч удлинён на радиус.
    const q = 1 + o.r / len;
    if (worldHit(px, py, pz, px + dx * q, py + dy * q, pz + dz * q, o.skip, true) && W.type !== 'terrain') {
      const ref = W.ref, mat = W.mat, type = W.type, hx = W.x, hy = W.y, hz = W.z;
      estNormal(ux, uy, uz, o.skip);
      const nx = N.x, ny = N.y, nz = N.z;
      let broken = false;
      if (v > 2) {
        if (type === 'box' && mat !== 'metal' && mat !== 'stone') chips(hx, hy, hz, nx, ny + 0.2, nz, mat, 4);
        else if (type === 'tree') chips(hx, hy, hz, nx, ny + 0.2, nz, 'bark', 3);
        else sparks(hx, hy, hz, nx, ny, nz, 2);
      }
      o.x = hx + nx * o.r; o.y = hy + ny * o.r; o.z = hz + nz * o.r;
      if (!o.gren && !o.used) {
        o.used = true;
        if (type === 'box') broken = hurtRef(ref, 60, o.team, o.owner);
      }
      if (broken) {                                   // проломил — летит дальше, потеряв половину скорости
        chips(hx, hy, hz, nx, ny + 0.4, nz, mat, 14);
        o.vx *= 0.5; o.vy *= 0.5; o.vz *= 0.5; o.skip = ref;
      } else { N.x = nx; N.y = ny; N.z = nz; bounce(o, 0.38, 0.72); if (ny > 0.7) settle(o, dt); }
      return;
    }
    o.x += dx; o.y += dy; o.z += dz;
    if (!o.wet && py >= 0 && o.y < 0) { o.wet = true; splash(o.x, o.z, 1.3); o.vx *= 0.45; o.vy *= 0.45; o.vz *= 0.45; }

    const w = G.world;
    let h = w?.getH ? w.getH(o.x, o.z) : 0, deck = false;
    if (w?.ground) { const g = w.ground(o.x, o.z, o.y); if (g > h + 0.05 && py >= g) { h = g; deck = true; } }
    if (o.y < h + o.r) {
      o.y = h + o.r;
      if (deck || !w?.getH) { N.x = 0; N.y = 1; N.z = 0; } else terrainNormal(o.x, o.z);
      if (v > 5 && !o.wet) dust(o.x, h, o.z, N.x, N.y, N.z, false);
      bounce(o, 0.42, 0.7);
      settle(o, dt);
    }
  }
  function settle(o, dt) {                            // лёг на землю: гасим дрожание и копим время покоя
    if (Math.hypot(o.vx, o.vy, o.vz) < 0.6) { o.vx = o.vy = o.vz = 0; o.rest += dt; } else o.rest = 0;
  }
  function updateThrown(dt) {
    let n = 0;
    for (let i = 0; i < MAX_THROWN; i++) {
      const o = th[i];
      if (!o.on) continue;
      stepThrown(o, dt);
      if (!o.on) { o.owner = o.skip = o.hitT = null; continue; }
      o.spin += Math.min(14, Math.hypot(o.vx, o.vy, o.vz) * 2) * dt;
      const a = o.spin;
      setInst(rocks, n, o.x, o.y, o.z, Math.cos(a) * 0.8, Math.sin(a) * 0.8, 0.6, o.r, o.r * (o.gren ? 1.25 : 0.85), a);
      if (o.gren) { const hot = o.t > 1.6 && (o.t * 10 | 0) % 2; setCol(rocks, n++, hot ? 0.9 : 0.1, 0.14, 0.06); }
      else setCol(rocks, n++, 0.42, 0.42, 0.4);
    }
    commit(rocks, n);
  }

  // ───────────────────────── Ближний бой ─────────────────────────
  function melee(origin, dir, range, dmg, owner) {
    const l = Math.hypot(dir.x, dir.y, dir.z) || 1, ux = dir.x / l, uy = dir.y / l, uz = dir.z / l;
    const ox = origin.x, oy = origin.y, oz = origin.z, dx = ux * range, dy = uy * range, dz = uz * range;
    const team = owner?.team || 'ally';
    const wh = worldHit(ox, oy, oz, ox + dx, oy + dy, oz + dz, null, true);
    if (findTarget(ox, oy, oz, dx, dy, dz, team, 0.2, false) && (!wh || T.t <= W.t)) { // сквозь стену не бьём
      const tg = T.target, t = T.t;
      strike(tg, dmg, 'melee', ox + dx * t, oy + dy * t, oz + dz * t, ux, uy, uz, owner);
      return { type: 'actor', ref: tg };
    }
    if (!wh) return null;
    const { type, mat, ref, x, y, z } = W;
    if (type === 'tree') {
      chips(x, y, z, -ux, -uy + 0.3, -uz, 'bark', 6);
      chips(x, y, z, -ux, -uy + 0.3, -uz, 'wood', 8);
      leaves(x, y + 2.5, z, 6);
      if (hurtRef(ref, 1, team, owner, true)) wipeBark(ref);
      return { type: 'tree', ref };
    }
    if (type === 'box') {
      if (mat === 'metal' || mat === 'stone' || mat === 'barrel') sparks(x, y, z, -ux, -uy, -uz, 7);
      else chips(x, y, z, -ux, -uy + 0.2, -uz, mat, 9);
      hurtRef(ref, dmg, team, owner);
      return { type: 'box', ref };
    }
    dust(x, y, z, -ux * 0.5, 0.7, -uz * 0.5, type === 'rock');
    return null;
  }

  // ───────────────────────── API ─────────────────────────
  G.fx = {
    fire, melee, throwObj, explode,
    burst(pos, color, count, speed, life, gravity) {
      emit(count ?? 10, pos.x, pos.y, pos.z, 0, 0.3, 0, speed ?? 3, 1, color ?? 0xffffff, 0.08, 0, life ?? 0.6, gravity ?? GRAV, 0.5, 1, 0);
    },
    // dir — направление полёта пули; вмятина смотрит навстречу
    decal(pos, dir) {
      const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
      stamp(barkRing, pos.x, pos.y, pos.z, -dir.x / l, -dir.y / l, -dir.z / l, R(0.09, 0.15));
    },
    blood(pos) {
      emit(6, pos.x, pos.y, pos.z, 0, 0.3, 0, 2, 0.8, 0x7a0c0a, 0.06, 0, 0.5, GRAV, 0.6, 1, 0);
      bloodGround(pos.x, pos.y, pos.z, R(0.5, 1));
    },
    update(dt) {
      if (!(dt > 0)) return;
      for (let k = queue.length; k > 0; k--) { const e = queue.shift(); explode(e.pos, e.radius, e.dmg, e.team, e.owner); }
      updateBullets(dt);
      updateThrown(dt);
      updateFlashes(dt);
      updateParts(dt);
    },
    // Сброс при рестарте миссии
    clear() {
      nb = 0; pn = 0; queue.length = 0;
      for (const o of th) o.on = false;
      for (const f of fl) f.t = 1;
      for (const r of [barkRing, bloodRing]) { r.mesh.count = 0; r.next = 0; r.refs.fill(null); }
      for (const m of [tracers, rods, rocks, flashes]) m.count = 0;
      pGeo.setDrawRange(0, 0);
    },
  };
  return G.fx;
}
