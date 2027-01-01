#!/usr/bin/env node
// Build-time converter: Bob GLB exports -> compact renderer-native art data.
// No runtime GLB loader, no dependencies, no network. Reads the Bob 2.0 GLB exports for the
// tugboat + Teddy captain (animated) and the Bob-authored harbour assets (orca, crate,
// lighthouse, ramp, dock, island props, house, palm, rock, buoys), welds vertices by
// quantized position + colour, and writes base64 typed arrays into
// src/patchwork-cove/bob/export/boat-art.mjs for render.mjs to decode at boot (?art=bob).
//
// Usage: node src/patchwork-cove/bob/convert.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PC_WORLD } from '../sim.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const EXPORT_DIR = join(DIR, 'export');
const OUT_FILE = join(EXPORT_DIR, 'boat-art.mjs');

// Teddy stands on the tugboat's aft deck facing the bow (+Z) at 1.30x scale. The follow camera
// sees his back (collar flap, gold buttons, ears, cap); convert.mjs also groups head + waving right
// arm for the render-time glance/wave. Game coords: x right, y up, z forward.
export const TEDDY_PLACEMENT = { offset: [0, 0.64, -0.50], scale: 1.30, rotY: 0 };
const LOWER_PARTS = new Set(['boot_l', 'boot_r', 'leg_l', 'leg_r']);
const HEAD_PARTS = new Set(['head', 'ear_l', 'ear_r', 'ear_in_l', 'ear_in_r', 'muzzle', 'nose', 'eyes', 'hat_band', 'hat_crown', 'hat_trim', 'hat_visor', 'hat_badge']);
const ARM_PARTS = new Set(['sleeve_r', 'paw_r']);

// Renderer glow channel hints for Bob material names (matches the existing procedural palette).
const GLOW_BY_MATERIAL = { gold: 0.35, glass: 0.12, neon: 0.85 };

function srgbToLinear(v) { return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
function linearToSrgb(v) {
  v = Math.max(0, Math.min(1, v));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function readGlb(file) {
  const buf = readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  const total = buf.readUInt32LE(8);
  if (total > buf.length) throw new Error(`${file}: truncated GLB`);
  let off = 12, json = null, bin = null;
  while (off < total) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (!json || !bin) throw new Error(`${file}: missing JSON/BIN chunk`);
  return { json, bin };
}

const COMP = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function readAccessor(glb, idx) {
  const { json, bin } = glb;
  const acc = json.accessors[idx], bv = json.bufferViews[acc.bufferView];
  const [Ctor, size] = COMP[acc.componentType];
  const n = NCOMP[acc.type];
  const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || size * n;
  const out = new Ctor(acc.count * n);
  const dv = new DataView(bin.buffer, bin.byteOffset + start, acc.count * stride - (stride - size * n));
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < n; c++) {
      const at = i * stride + c * size;
      let val;
      if (acc.componentType === 5126) val = dv.getFloat32(at, true);
      else if (acc.componentType === 5125) val = dv.getUint32(at, true);
      else if (acc.componentType === 5123) val = dv.getUint16(at, true);
      else if (acc.componentType === 5121) val = dv.getUint8(at);
      else if (acc.componentType === 5122) val = dv.getInt16(at, true);
      else val = dv.getInt8(at);
      out[i * n + c] = val;
    }
  }
  return { data: out, count: acc.count, n };
}

function collectTriangles(glb, placement) {
  const { json } = glb;
  const tris = [];
  const [ox, oy, oz] = placement ? placement.offset : [0, 0, 0];
  const sc = placement ? placement.scale : 1;
  const ry = placement ? placement.rotY : 0;
  const c = Math.cos(ry), s = Math.sin(ry);
  const xf = (x, y, z) => [ox + (x * c + z * s) * sc, oy + y * sc, oz + (-x * s + z * c) * sc];
  for (const node of json.nodes) {
    if (node.mesh === undefined) continue;
    if (node.matrix || node.translation || node.rotation || node.scale) throw new Error('Unexpected node transform in Bob GLB');
    const mesh = json.meshes[node.mesh];
    for (const prim of mesh.primitives) {
      if (prim.mode !== undefined && prim.mode !== 4) throw new Error('Only TRIANGLES primitives are supported');
      const pos = readAccessor(glb, prim.attributes.POSITION).data;
      const idx = readAccessor(glb, prim.indices).data;
      const mat = json.materials[prim.material];
      const f = mat.pbrMetallicRoughness.baseColorFactor;
      const col = [0, 1, 2].map((i) => Math.round(linearToSrgb(f[i]) * 255));
      const glow = Math.round((GLOW_BY_MATERIAL[mat.name] || 0) * 255);
      for (let k = 0; k < idx.length; k += 3) {
        const t = [];
        for (let j = 0; j < 3; j++) {
          const v = idx[k + j] * 3;
          const p = xf(pos[v], pos[v + 1], pos[v + 2]);
          t.push(p[0], p[1], p[2]);
        }
        tris.push({ p: t, col, glow, part: node.name });
      }
    }
  }
  return tris;
}

function packTris(tris) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const t of tris) for (let j = 0; j < 3; j++) {
    const x = t.p[j * 3], y = t.p[j * 3 + 1], z = t.p[j * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const bounds = [minX, minY, minZ, maxX, maxY, maxZ];
  const Q = (v, lo, hi) => Math.max(0, Math.min(65535, Math.round(((v - lo) / (hi - lo)) * 65535)));
  const qkey = (x, y, z) => `${Q(x, minX, maxX)},${Q(y, minY, maxY)},${Q(z, minZ, maxZ)}`;
  const vmap = new Map(), verts = [], indices = [];
  for (const t of tris) {
    for (let j = 0; j < 3; j++) {
      const x = t.p[j * 3], y = t.p[j * 3 + 1], z = t.p[j * 3 + 2];
      const key = `${qkey(x, y, z)}|${t.col[0]},${t.col[1]},${t.col[2]}|${t.glow}`;
      let id = vmap.get(key);
      if (id === undefined) {
        id = verts.length / 7; vmap.set(key, id);
        verts.push(Q(x, minX, maxX), Q(y, minY, maxY), Q(z, minZ, maxZ), t.col[0], t.col[1], t.col[2], t.glow);
      }
      indices.push(id);
    }
  }
  if (indices.length / 3 !== tris.length) throw new Error('Index count mismatch');
  const nverts = verts.length / 7;
  if (nverts > 65535) throw new Error('Too many unique vertices for uint16 indices');
  const ntris = indices.length / 3;

  const pal = [], pmap = new Map();
  const ci = Buffer.alloc(nverts);
  for (let i = 0; i < nverts; i++) {
    const key = `${verts[i * 7 + 3]},${verts[i * 7 + 4]},${verts[i * 7 + 5]},${verts[i * 7 + 6]}`;
    let k = pmap.get(key);
    if (k === undefined) { k = pal.length / 4; pmap.set(key, k); pal.push(verts[i * 7 + 3], verts[i * 7 + 4], verts[i * 7 + 5], verts[i * 7 + 6]); }
    ci[i] = k;
  }
  const pos = Buffer.alloc(6 * nverts);
  for (let c = 0; c < 6; c++) for (let i = 0; i < nverts; i++) {
    const v = verts[i * 7 + (c < 2 ? 0 : c < 4 ? 1 : 2)];
    pos[c * nverts + i] = c % 2 === 0 ? (v & 255) : (v >> 8);
  }
  const lo = Buffer.alloc(indices.length), hi = Buffer.alloc(indices.length);
  for (let i = 0; i < indices.length; i++) { lo[i] = indices[i] & 255; hi[i] = indices[i] >> 8; }
  const raw = Buffer.concat([Buffer.from([pal.length / 4]), Buffer.from(pal), pos, ci, lo, hi]);
  const gz = gzipSync(raw, { level: 9 });
  return {
    bounds, nverts, ntris, palette: pal.length / 4,
    rawBytes: raw.length, gzipBytes: gz.length,
    module: `{bounds:[${bounds.map((v) => +v.toFixed(3)).join(', ')}],nverts:${nverts},ntris:${ntris},pal:${pal.length / 4},d:'${gz.toString('base64')}'}`,
  };
}

export function convert() {
  const glb = (name) => readGlb(join(EXPORT_DIR, name + '.glb'));
  const tug = glb('tugboat'), teddy = glb('teddy-captain');

  // ---- boat + Teddy captain (animated, existing layout preserved) ----
  const boatTris = collectTriangles(tug, null);
  const teddyTris = collectTriangles(teddy, TEDDY_PLACEMENT);
  const teddyLower = teddyTris.filter((t) => LOWER_PARTS.has(t.part));
  const teddyUpper = teddyTris.filter((t) => !LOWER_PARTS.has(t.part) && !HEAD_PARTS.has(t.part) && !ARM_PARTS.has(t.part));
  const headTris = teddyTris.filter((t) => HEAD_PARTS.has(t.part));
  const armTris = teddyTris.filter((t) => ARM_PARTS.has(t.part));
  const tris = [...boatTris, ...teddyLower, ...teddyUpper, ...headTris, ...armTris];
  const teddyStartV = boatTris.length * 3;
  const upperStartV = (boatTris.length + teddyLower.length) * 3;
  const upperVerts = teddyUpper.length * 3;
  const headVerts = headTris.length * 3;
  const armVerts = armTris.length * 3;
  const pivots = [
    0, TEDDY_PLACEMENT.offset[2],
    +(0.36 * TEDDY_PLACEMENT.scale).toFixed(3), +(TEDDY_PLACEMENT.offset[1] + 0.80 * TEDDY_PLACEMENT.scale).toFixed(3), +(TEDDY_PLACEMENT.offset[2] + 0.02 * TEDDY_PLACEMENT.scale).toFixed(3),
  ];
  const boatPack = packTris(tris);
  const boatModule = `// Generated by src/patchwork-cove/bob/convert.mjs from Bob 2.0 GLB exports; do not edit.\nexport const PC_BOB_ART={bounds:[${boatPack.bounds.map((v) => +v.toFixed(3)).join(', ')}],nverts:${boatPack.nverts},ntris:${boatPack.ntris},pal:${boatPack.palette},anim:[${upperStartV},${upperVerts},${headVerts},${armVerts},${teddyStartV}],piv:[${pivots.join(',')}],d:'${/d:'([^']+)'/.exec(boatPack.module)[1]}'};`;

  // ---- reusable dynamic assets ----
  const orcaPack = packTris(collectTriangles(glb('orca'), null));
  const cratePack = packTris(collectTriangles(glb('crate'), null));

  // ---- static Bob world merged into one world-space mesh (reused GLB geometry) ----
  const worldTris = [];
  const add = (name, placement, copies) => {
    const g = glb(name);
    if (copies) { for (const c of copies) worldTris.push(...collectTriangles(g, c)); }
    else worldTris.push(...collectTriangles(g, placement || null));
  };
  const W = PC_WORLD;
  const lx = 19.4, lz = -12.4, ly = 1.5;
  const bdx = W.bank.x - lx, bdz = W.bank.z - lz;
  add('lighthouse', { offset: [lx, ly, lz], rotY: Math.atan2(bdx, bdz), scale: 1 });
  add('ramp', { offset: [W.ramp.x, 0, W.ramp.z], rotY: Math.atan2(W.ramp.dx, W.ramp.dz), scale: 1 });
  add('dock', null);
  add('island-props', null);
  add('house', null);

  // Reused crate mesh on the island, the dock stack and the crane hook.
  const crateCopies = [
    { offset: [15.9, 1.74, -10.2], rotY: 0.3, scale: 0.6 },
    { offset: [16.85, 1.62, -10.9], rotY: -0.2, scale: 0.5 },
    { offset: [-23.6, 1.74, -22.5], rotY: 0.12, scale: 0.8 },
    { offset: [-22.2, 1.74, -22.6], rotY: -0.18, scale: 0.8 },
    { offset: [-22.9, 2.94, -22.55], rotY: 0.3, scale: 0.77 },
    { offset: [-15.6, 2.25, -18.7], rotY: 0.25, scale: 0.7 },
  ];
  add('crate', null, crateCopies);

  // Reused rock mesh: water obstacles + beach rocks + islet rock (same positions as classic).
  const rockCopies = [];
  for (const k of W.rocks) rockCopies.push({ offset: [k.x, 0.55, k.z], rotY: k.x * 0.3, scale: k.r * 0.92 });
  const isl = W.island;
  const beachRocks = [[-5.3, 2.6, 1.15], [-2.4, 5.6, 0.95], [2.6, 5.6, 1.2], [5.5, 2.0, 1.0], [5.2, -2.6, 1.25], [-1.6, -5.8, 0.9], [-4.9, -3.2, 0.8]];
  for (let i = 0; i < beachRocks.length; i++) {
    const [dx, dz, r] = beachRocks[i];
    rockCopies.push({ offset: [isl.x + dx, 0.42 + r * 0.2, isl.z + dz], rotY: i * 0.7, scale: r * 0.95 });
  }
  rockCopies.push({ offset: [35, 1.2, 8], rotY: 0.2, scale: 1.5 });
  add('rock', null, rockCopies);

  // Reused buoy meshes near the harbour edges.
  add('buoy-red', null, [
    { offset: [-25.8, 0.08, 17.8], rotY: 0.4, scale: 1 },
    { offset: [25.6, 0.08, -17.4], rotY: 1.7, scale: 1 },
  ]);
  add('buoy-white', null, [{ offset: [12, 0.08, 19.2], rotY: -0.6, scale: 1 }]);

  // Reused palm mesh on the lighthouse island + south-east islet.
  add('palm', null, [
    { offset: [15.6, 1.45, -13.6], rotY: 0.3, scale: 1.0 },
    { offset: [20.9, 1.45, -8.6], rotY: 1.1, scale: 0.87 },
    { offset: [17.2, 1.45, -9.0], rotY: 2.0, scale: 0.67 },
    { offset: [36.2, 1.1, 7.2], rotY: 0.7, scale: 0.67 },
  ]);
  const worldPack = packTris(worldTris);

  const module = `${boatModule}\nexport const PC_BOB_ORCA=${orcaPack.module};\nexport const PC_BOB_CRATE=${cratePack.module};\nexport const PC_BOB_WORLD=${worldPack.module};\n`;
  writeFileSync(OUT_FILE, module, 'utf8');

  const stats = (p, extra) => ({
    nverts: p.nverts, ntris: p.ntris, palette: p.palette,
    rawBytes: p.rawBytes, gzipBytes: p.gzipBytes, ...extra,
  });
  return {
    file: OUT_FILE,
    dataBytes: Buffer.byteLength(module, 'utf8'),
    boat: stats(boatPack, { upperVerts, headVerts, armVerts, teddyStartV, bounds: boatPack.bounds }),
    orca: stats(orcaPack, { bounds: orcaPack.bounds }),
    crate: stats(cratePack, { bounds: cratePack.bounds }),
    world: stats(worldPack, { bounds: worldPack.bounds, rockInstances: rockCopies.length, crateInstances: crateCopies.length }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = convert();
  console.log(`Converted Bob art -> ${r.file}`);
  for (const k of ['boat', 'orca', 'crate', 'world']) {
    const s = r[k];
    console.log(`  ${k.padEnd(5)} tris=${s.ntris} weldedVerts=${s.nverts} rawBytes=${s.rawBytes} gzipBytes=${s.gzipBytes}`);
  }
  console.log(`  moduleBytes=${r.dataBytes}`);
}
