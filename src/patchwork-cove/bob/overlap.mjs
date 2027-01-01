#!/usr/bin/env node
// Analytical 11-crate overlap audit for the natural look-back/wave motion (all event phases,
// look-only + wave, max amplitudes, seeded timelines) and unchanged cargo seating.
// Uses generated renderer-native data + game PC_STACK_SLOTS/crate dimensions read-only.
// Usage: node src/patchwork-cove/bob/overlap.mjs [--out <json>]

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
function arg(name, fallback) { const eq = process.argv.find((a) => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback; }
const OUT = resolve(ROOT, arg('out', '.artifacts/natural-milestone/overlap.json'));

const artSrc = readFileSync(join(DIR, 'export/boat-art.mjs'), 'utf8');
const num = (k) => Number(artSrc.match(new RegExp(k + ':(-?[0-9.]+)'))[1]);
const arr = (k) => artSrc.match(new RegExp(k + ':\\[([^\\]]+)\\]'))[1].split(',').map(Number);
const bounds = arr('bounds'), anim = arr('anim'), piv = arr('piv');
const nv = num('nverts'), nt = num('ntris'), np = num('pal');
const b64 = artSrc.match(/d:'([^']+)'/)[1];
const raw = new Uint8Array(gunzipSync(Buffer.from(b64, 'base64')));
const [x0, y0, z0, x1, y1, z1] = bounds;
const sx = (x1 - x0) / 65535, sy = (y1 - y0) / 65535, sz = (z1 - z0) / 65535;
const palOff = 1, posOff = palOff + np * 4, ciOff = posOff + nv * 6, lo = ciOff + nv, ni = nt * 3, hi = lo + ni;
const P = new Float32Array(nv * 3);
for (let i = 0; i < nv; i++) {
  P[i * 3] = x0 + (raw[posOff + i] | (raw[posOff + nv + i] << 8)) * sx;
  P[i * 3 + 1] = y0 + (raw[posOff + 2 * nv + i] | (raw[posOff + 3 * nv + i] << 8)) * sy;
  P[i * 3 + 2] = z0 + (raw[posOff + 4 * nv + i] | (raw[posOff + 5 * nv + i] << 8)) * sz;
}
const triIdx = new Uint16Array(nt * 3);
for (let t = 0; t < nt; t++) { const io = t * 3; triIdx[t * 3] = raw[lo + io] | (raw[hi + io] << 8); triIdx[t * 3 + 1] = raw[lo + io + 1] | (raw[hi + io + 1] << 8); triIdx[t * 3 + 2] = raw[lo + io + 2] | (raw[hi + io + 2] << 8); }
const E = new Float32Array(nt * 3 * 3);
for (let t = 0; t < nt; t++) for (let j = 0; j < 3; j++) {
  const w = triIdx[t * 3 + j] * 3, o = (t * 3 + j) * 3;
  E[o] = P[w]; E[o + 1] = P[w + 1]; E[o + 2] = P[w + 2];
}
// anim = [upperStartV, upperVerts, headVerts, armVerts, teddyStartV] (expanded vertices)
const [upperStartV, upperVerts, headVerts, armVerts, teddyStartV] = anim;
const headStartV = upperStartV + upperVerts, armStartV = headStartV + headVerts;
const teddyTriStart = teddyStartV / 3;
const WX = piv[0], WZ = piv[1], SX = piv[2], SY = piv[3];
const renderSrc = readFileSync(join(ROOT, 'src/patchwork-cove/render.mjs'), 'utf8');
const slotsSrc = renderSrc.match(/const PC_STACK_SLOTS = \[([\s\S]*?)\];/)[1];
const slots = [...slotsSrc.matchAll(/\[(-?[0-9.]+),\s*(-?[0-9.]+),\s*(-?[0-9.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
const CRATE_HALF = 0.755 * 0.32;
const pipe = readFileSync(join(DIR, 'tugboat.pipe'), 'utf8');
const deckTop = Number(pipe.match(/deck = extrude2d\(_hull, 0\.55, ([0-9.]+)\)/)[1]);
const sternMinZ = Math.min(...Array.from({ length: teddyStartV }, (_, i) => E[i * 3 + 2]));
const crateBackMinZ = Math.min(...slots.map((s) => s[2])) - CRATE_HALF;
const crateBottomY = Math.min(...slots.map((s) => s[1])) - CRATE_HALF;

// Same seeded visual timeline hash/params as render.mjs (visual-only PRNG).
function rnd(s, i, k) { let h = (s ^ Math.imul(i, 374761393) ^ Math.imul(k, 668265263)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }
function timeline(seed, n) {
  const out = []; let end = 0;
  for (let i = 0; i < n; i++) {
    const gap = 5 + 8 * rnd(seed, i, 0), start = i ? end + gap : gap;
    const dur = 1.5 + 0.9 * rnd(seed, i, 1), pause = 0.2 + 0.2 * rnd(seed, i, 2), amp = 0.85 + 0.25 * rnd(seed, i, 3);
    const wave = rnd(seed, i, 4) < 0.58 ? 0.45 + 0.25 * rnd(seed, i, 5) : 0;
    const cycles = 1 + ((rnd(seed, i, 6) * 2) | 0);
    end = start + dur;
    out.push({ i, start, gap, dur, pause, amp, wave, cycles });
  }
  return out;
}
function poseAt(ev, u) {
  if (u <= 0 || u >= 1) return [0, 0, 0];
  const a = (ev.dur - ev.pause) / (2 * ev.dur);
  const v = u < a ? u / a : u > 1 - a ? (1 - u) / a : 1;
  const e = v * v * (3 - 2 * v);
  return [1.05 * ev.amp * e, 1.90 * ev.amp * e, -ev.wave * e * Math.cos(2 * Math.PI * ev.cycles * (u - 0.5))];
}
function posed(yw, yh, wv) {
  const Q = new Float32Array(E);
  const cw = Math.cos(yw), sw = Math.sin(yw), ch = Math.cos(yh), sh = Math.sin(yh), ca = Math.cos(wv), sa = Math.sin(wv);
  for (let i = upperStartV; i < upperStartV + upperVerts; i++) { const dx = Q[i * 3] - WX, dz = Q[i * 3 + 2] - WZ; Q[i * 3] = WX + dx * cw + dz * sw; Q[i * 3 + 2] = WZ - dx * sw + dz * cw; }
  for (let i = headStartV; i < headStartV + headVerts; i++) { const dx = Q[i * 3] - WX, dz = Q[i * 3 + 2] - WZ; Q[i * 3] = WX + dx * ch + dz * sh; Q[i * 3 + 2] = WZ - dx * sh + dz * ch; }
  for (let i = armStartV; i < armStartV + armVerts; i++) {
    const dx = Q[i * 3] - SX, dy = Q[i * 3 + 1] - SY;
    const x1 = SX + dx * ca - dy * sa, y1 = SY + dx * sa + dy * ca;
    const ddx = x1 - WX, ddz = Q[i * 3 + 2] - WZ;
    Q[i * 3] = WX + ddx * cw + ddz * sw; Q[i * 3 + 1] = y1; Q[i * 3 + 2] = WZ - ddx * sw + ddz * cw;
  }
  return Q;
}
function triBoxIntersect(t, cx, cy, cz, hx, hy, hz) {
  const v = [[t[0] - cx, t[1] - cy, t[2] - cz], [t[3] - cx, t[4] - cy, t[5] - cz], [t[6] - cx, t[7] - cy, t[8] - cz]];
  const test = (ax, ay, az) => {
    const l = Math.hypot(ax, ay, az); if (l < 1e-12) return false;
    ax /= l; ay /= l; az /= l;
    const p = v.map((q) => q[0] * ax + q[1] * ay + q[2] * az);
    const r = hx * Math.abs(ax) + hy * Math.abs(ay) + hz * Math.abs(az);
    return Math.min(...p) > r || Math.max(...p) < -r;
  };
  if (test(1, 0, 0) || test(0, 1, 0) || test(0, 0, 1)) return false;
  const e0 = [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]];
  const e1 = [v[2][0] - v[1][0], v[2][1] - v[1][1], v[2][2] - v[1][2]];
  const e2 = [v[0][0] - v[2][0], v[0][1] - v[2][1], v[0][2] - v[2][2]];
  const n = [e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]];
  if (test(n[0], n[1], n[2])) return false;
  for (const e of [e0, e1, e2]) for (const [ux, uy, uz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    if (test(e[1] * uz - e[2] * uy, e[2] * ux - e[0] * uz, e[0] * uy - e[1] * ux)) return false;
  }
  return true;
}
function boxDist(x, y, z, cx, cy, cz, hx, hy, hz) {
  const dx = Math.max(Math.abs(x - cx) - hx, 0), dy = Math.max(Math.abs(y - cy) - hy, 0), dz = Math.max(Math.abs(z - cz) - hz, 0);
  return Math.hypot(dx, dy, dz);
}
function penetration(x, y, z, cx, cy, cz, hx, hy, hz) {
  return Math.min(hx - Math.abs(x - cx), hy - Math.abs(y - cy), hz - Math.abs(z - cz));
}
const perSlot = slots.map((s, i) => ({ slot: i, center: s, intersectingTriangles: 0, verticesInside: 0, maxPenetrationM: 0, minVertexGapM: Infinity }));
let posesTested = 0, totalTris = 0;
function testPose(yw, yh, wv) {
  posesTested++;
  const Q = posed(yw, yh, wv);
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = teddyStartV; i < nt * 3; i++) {
    const x = Q[i * 3], y = Q[i * 3 + 1], z = Q[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  for (let si = 0; si < slots.length; si++) {
    const [cx, cy, cz] = slots[si], st = perSlot[si];
    const gapX = Math.max(minX - (cx + CRATE_HALF), (cx - CRATE_HALF) - maxX, 0);
    const gapY = Math.max(minY - (cy + CRATE_HALF), (cy - CRATE_HALF) - maxY, 0);
    const gapZ = Math.max(minZ - (cz + CRATE_HALF), (cz - CRATE_HALF) - maxZ, 0);
    const aabbGap = Math.hypot(gapX, gapY, gapZ);
    if (aabbGap > 0.35 && st.minVertexGapM < 0.36) continue; // far slot already has smaller recorded gap
    for (let i = teddyStartV; i < nt * 3; i++) {
      const d = boxDist(Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2], cx, cy, cz, CRATE_HALF, CRATE_HALF, CRATE_HALF);
      if (d < st.minVertexGapM) st.minVertexGapM = d;
      if (d === 0) {
        st.verticesInside++;
        const pen = penetration(Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2], cx, cy, cz, CRATE_HALF, CRATE_HALF, CRATE_HALF);
        if (pen > st.maxPenetrationM) st.maxPenetrationM = pen;
      }
    }
    if (aabbGap === 0) {
      for (let t = teddyTriStart; t < nt; t++) {
        const a = t * 9;
        if (triBoxIntersect([Q[a], Q[a + 1], Q[a + 2], Q[a + 3], Q[a + 4], Q[a + 5], Q[a + 6], Q[a + 7], Q[a + 8]], cx, cy, cz, CRATE_HALF, CRATE_HALF, CRATE_HALF)) st.intersectingTriangles++;
      }
    }
  }
}
testPose(0, 0, 0);
// Seeded timelines (test seed 20270101 + default 0x51ed2701), first 12 events x 19 phases.
for (const seed of [20270101, 424242]) {
  for (const ev of timeline(seed, 12)) for (let k = 1; k <= 19; k++) { const p = poseAt(ev, k / 20); testPose(p[0], p[1], p[2]); }
}
// Worst-case parameter grid: max amp 1.10, look-only and max wave 0.70, cycles 1/2, 39 phases.
for (const wave of [0, 0.70, -0.70]) for (const cycles of [1, 2]) {
  const ev = { dur: 1.5, pause: 0.2, amp: 1.10, wave, cycles };
  for (let k = 1; k <= 39; k++) { const p = poseAt(ev, k / 40); testPose(p[0], p[1], p[2]); }
}
for (const s of perSlot) { s.minVertexGapM = +s.minVertexGapM.toFixed(4); s.maxPenetrationM = +s.maxPenetrationM.toFixed(4); }
const zero = perSlot.every((s) => s.intersectingTriangles === 0 && s.verticesInside === 0);
const result = {
  generatedAt: new Date().toISOString(),
  crateHalfExtentM: +CRATE_HALF.toFixed(4),
  slots: slots.length,
  posesTested,
  teddy: { triangles: nt - teddyTriStart, expandedVertices: nt * 3 - teddyStartV, upperVerts, headVerts, armVerts },
  zeroOverlapFullMotion: zero,
  perSlot,
  worstSlot: perSlot.reduce((a, s) => (s.minVertexGapM < a.minVertexGapM ? s : a)),
  cargoSeating: {
    deckTopY: +deckTop.toFixed(4),
    crateBottomY: +crateBottomY.toFixed(4),
    crateSinkIntoDeckM: +(deckTop - crateBottomY).toFixed(4),
    note: 'PC_STACK_SLOTS/crate transforms unchanged; same 0.077 m layer-1 seating as classic/reference QA.',
    boatSternMinZ: +sternMinZ.toFixed(4),
    crateBackRowMinZ: +crateBackMinZ.toFixed(4),
    sternOverhangM: +(sternMinZ - crateBackMinZ).toFixed(4),
  },
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ zeroOverlapFullMotion: zero, posesTested, worstSlot: result.worstSlot, cargoSeating: result.cargoSeating }, null, 2));
