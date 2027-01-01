// render.mjs — raw WebGL2 renderer for Patchwork Cove: Teddy's Tide Run.
// Procedural low-poly geometry only, no textures, no external assets. Reads the sim state, never mutates it.

const PC_COLORS = {
  sand: [0.94, 0.80, 0.52], sandDark: [0.86, 0.69, 0.43], grass: [0.42, 0.72, 0.36],
  rock: [0.55, 0.59, 0.66], rockLight: [0.69, 0.73, 0.79], rockDark: [0.43, 0.47, 0.55],
  wood: [0.68, 0.47, 0.27], woodLight: [0.83, 0.61, 0.38], woodDark: [0.52, 0.35, 0.20],
  red: [0.80, 0.29, 0.24], redDark: [0.64, 0.22, 0.20], cream: [1.0, 0.95, 0.86],
  white: [0.97, 0.96, 0.93], roof: [0.33, 0.27, 0.31], glass: [0.25, 0.48, 0.66],
  leaf: [0.24, 0.66, 0.36], leaf2: [0.18, 0.55, 0.33], trunk: [0.58, 0.40, 0.24],
  gold: [1.0, 0.84, 0.35], lamp: [1.0, 0.88, 0.45], hill: [0.33, 0.58, 0.50],
  hill2: [0.40, 0.67, 0.56], cloud: [1.0, 0.99, 0.97], blue: [0.18, 0.44, 0.77],
  navy: [0.13, 0.22, 0.38], fur: [0.88, 0.65, 0.27], furLight: [0.97, 0.84, 0.60],
  black: [0.10, 0.12, 0.16], orca: [0.11, 0.15, 0.21], hullBlue: [0.18, 0.43, 0.77],
  hullRed: [0.64, 0.22, 0.20], deck: [0.91, 0.75, 0.53],
};

// ---------- small mat4 library (column-major) ----------
function pcMatIdent(out) {
  out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = 1; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = 1; out[11] = 0;
  out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
  return out;
}
function pcMatPerspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = (far + near) / (near - far); out[11] = -1;
  out[12] = 0; out[13] = 0; out[14] = (2 * far * near) / (near - far); out[15] = 0;
  return out;
}
function pcMatLookAt(out, ex, ey, ez, tx, ty, tz) {
  let zx = ex - tx, zy = ey - ty, zz = ez - tz;
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  // right = up(0,1,0) x z
  let xx = zz, xy = 0, xz = -zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
  return out;
}
function pcMatMul(out, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}
// Compose translate * Ry(yaw) * Rx(-pitch) * Rz(roll) * scale.
function pcMatCompose(out, px, py, pz, yaw, pitch, roll, sx, sy, sz) {
  const ch = Math.cos(yaw), sh = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  // column 0 (local +X)
  out[0] = (cr * ch + sr * sp * sh) * sx;
  out[1] = (sr * cp) * sx;
  out[2] = (-cr * sh + sr * sp * ch) * sx;
  out[3] = 0;
  // column 1 (local +Y)
  out[4] = (-sr * ch + cr * sp * sh) * sy;
  out[5] = (cr * cp) * sy;
  out[6] = (sr * sh + cr * sp * ch) * sy;
  out[7] = 0;
  // column 2 (local +Z)
  out[8] = (cp * sh) * sz;
  out[9] = (-sp) * sz;
  out[10] = (cp * ch) * sz;
  out[11] = 0;
  out[12] = px; out[13] = py; out[14] = pz; out[15] = 1;
  return out;
}

// ---------- mesh builder (pos3 normal3 color3 glow1 = 10 floats / vertex) ----------
function pcMB() { return { d: [], tris: 0 }; }
function pcMBTri(mb, ax, ay, az, bx, by, bz, cx, cy, cz, col, glow) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-9) return;
  nx /= l; ny /= l; nz /= l;
  const d = mb.d, g = glow || 0, r = col[0], gg = col[1], b = col[2];
  d.push(ax, ay, az, nx, ny, nz, r, gg, b, g, bx, by, bz, nx, ny, nz, r, gg, b, g, cx, cy, cz, nx, ny, nz, r, gg, b, g);
  mb.tris++;
}
function pcMBQuad(mb, a, b, c, d, col, glow) {
  pcMBTri(mb, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], col, glow);
  pcMBTri(mb, a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], col, glow);
}
function pcMBQuadFacing(mb, a, b, c, d, nx, ny, nz, col, glow) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  if (cx * nx + cy * ny + cz * nz >= 0) pcMBQuad(mb, a, b, c, d, col, glow);
  else pcMBQuad(mb, a, d, c, b, col, glow);
}
function pcXf(x, y, z, yaw, pitch, roll) {
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const ch = Math.cos(yaw), sh = Math.sin(yaw);
  const x1 = x * cr - y * sr, y1 = x * sr + y * cr;
  const y2 = y1 * cp - z * sp, z2 = y1 * sp + z * cp;
  return [x1 * ch + z2 * sh, y2, -x1 * sh + z2 * ch];
}
function pcMBBox(mb, cx, cy, cz, sx, sy, sz, col, glow, yaw, pitch, roll) {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const P = (ix, iy, iz) => {
    const p = pcXf(ix * hx, iy * hy, iz * hz, yaw || 0, pitch || 0, roll || 0);
    return [cx + p[0], cy + p[1], cz + p[2]];
  };
  const p000 = P(-1, -1, -1), p100 = P(1, -1, -1), p010 = P(-1, 1, -1), p110 = P(1, 1, -1);
  const p001 = P(-1, -1, 1), p101 = P(1, -1, 1), p011 = P(-1, 1, 1), p111 = P(1, 1, 1);
  pcMBQuad(mb, p001, p101, p111, p011, col, glow); // +Z
  pcMBQuad(mb, p100, p000, p010, p110, col, glow); // -Z
  pcMBQuad(mb, p101, p100, p110, p111, col, glow); // +X
  pcMBQuad(mb, p000, p001, p011, p010, col, glow); // -X
  pcMBQuad(mb, p011, p111, p110, p010, col, glow); // +Y
  pcMBQuad(mb, p000, p100, p101, p001, col, glow); // -Y
}
function pcMBCyl(mb, cx, cy, cz, rTop, rBot, h, seg, col, glow, yaw, pitch, roll, noTop, noBottom) {
  const hh = h / 2;
  const pt = (r, a, y) => {
    const p = pcXf(Math.cos(a) * r, y, Math.sin(a) * r, yaw || 0, pitch || 0, roll || 0);
    return [cx + p[0], cy + p[1], cz + p[2]];
  };
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const t0 = pt(rTop, a0, hh), t1 = pt(rTop, a1, hh), b0 = pt(rBot, a0, -hh), b1 = pt(rBot, a1, -hh);
    if (rTop > 1e-4) pcMBTri(mb, t0[0], t0[1], t0[2], t1[0], t1[1], t1[2], b1[0], b1[1], b1[2], col, glow);
    if (rBot > 1e-4) pcMBTri(mb, t0[0], t0[1], t0[2], b1[0], b1[1], b1[2], b0[0], b0[1], b0[2], col, glow);
    if (!noTop && rTop > 1e-4) {
      const ct = pcXf(0, hh, 0, yaw || 0, pitch || 0, roll || 0);
      pcMBTri(mb, cx + ct[0], cy + ct[1], cz + ct[2], t1[0], t1[1], t1[2], t0[0], t0[1], t0[2], col, glow);
    }
    if (!noBottom && rBot > 1e-4) {
      const cb = pcXf(0, -hh, 0, yaw || 0, pitch || 0, roll || 0);
      pcMBTri(mb, cx + cb[0], cy + cb[1], cz + cb[2], b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], col, glow);
    }
  }
}
function pcMBSphere(mb, cx, cy, cz, rx, ry, rz, seg, rings, col, glow, yaw) {
  const P = (i, j) => {
    const phi = (i / rings) * Math.PI, th = (j / seg) * Math.PI * 2;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    const p = pcXf(sp * Math.cos(th) * rx, cp * ry, sp * Math.sin(th) * rz, yaw || 0, 0, 0);
    return [cx + p[0], cy + p[1], cz + p[2]];
  };
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < seg; j++) {
      const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j + 1), d = P(i + 1, j);
      if (i > 0) pcMBTri(mb, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], col, glow);
      if (i < rings - 1) pcMBTri(mb, a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], col, glow);
    }
  }
}
function pcMBDiamond(mb, r, h, col, glow) {
  const top = [0, h, 0], bot = [0, -h, 0];
  const ring = [[r, 0, 0], [0, 0, r], [-r, 0, 0], [0, 0, -r]];
  for (let i = 0; i < 4; i++) {
    const a = ring[i], b = ring[(i + 1) % 4];
    pcMBTri(mb, a[0], a[1], a[2], top[0], top[1], top[2], b[0], b[1], b[2], col, glow);
    pcMBTri(mb, a[0], a[1], a[2], b[0], b[1], b[2], bot[0], bot[1], bot[2], col, glow);
  }
}
function pcMBRing(inner, outer, seg) {
  const mb = pcMB(), white = [1, 1, 1];
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const A = [c0 * inner, 0, s0 * inner], B = [c0 * outer, 0, s0 * outer], C = [c1 * outer, 0, s1 * outer], D = [c1 * inner, 0, s1 * inner];
    pcMBQuad(mb, A, D, C, B, white, 1);
  }
  return mb;
}
function pcMBToArray(mb) { return new Float32Array(mb.d); }

// ---------- procedural models ----------
function pcBuildBoatMesh() {
  const C = PC_COLORS, mb = pcMB();
  // Hull sections: [z, halfWidth, bottomY, topY] (forward is +Z, origin at the waterline)
  const secs = [
    [-2.2, 0.80, -0.28, 0.64], [-1.25, 0.98, -0.38, 0.66], [0.2, 1.0, -0.40, 0.70],
    [1.2, 0.86, -0.32, 0.80], [1.95, 0.5, -0.12, 0.92], [2.5, 0.03, 0.12, 1.0],
  ];
  for (let i = 0; i < secs.length - 1; i++) {
    const s0 = secs[i], s1 = secs[i + 1];
    const m0 = s0[3] - 0.13, m1 = s1[3] - 0.13;
    for (let side = -1; side <= 1; side += 2) {
      // cream rub-rail stripe
      pcMBQuadFacing(mb,
        [side * s0[1], m0, s0[0]], [side * s1[1], m1, s1[0]], [side * s1[1], s1[3], s1[0]], [side * s0[1], s0[3], s0[0]],
        side, 0.3, 0, C.cream, 0);
      // blue hull
      pcMBQuadFacing(mb,
        [side * s0[1] * 0.94, s0[2], s0[0]], [side * s1[1] * 0.94, s1[2], s1[0]], [side * s1[1], m1, s1[0]], [side * s0[1], m0, s0[0]],
        side, 0.1, 0, C.hullBlue, 0);
    }
    // red bottom
    pcMBQuadFacing(mb,
      [-s0[1] * 0.94, s0[2], s0[0]], [s0[1] * 0.94, s0[2], s0[0]], [s1[1] * 0.94, s1[2], s1[0]], [-s1[1] * 0.94, s1[2], s1[0]],
      0, -1, 0, C.hullRed, 0);
    // wooden deck
    pcMBQuadFacing(mb,
      [-s0[1] * 0.9, s0[3] - 0.07, s0[0]], [-s1[1] * 0.9, s1[3] - 0.07, s1[0]], [s1[1] * 0.9, s1[3] - 0.07, s1[0]], [s0[1] * 0.9, s0[3] - 0.07, s0[0]],
      0, 1, 0, C.deck, 0);
  }
  // stern cap + bow cap
  const st = secs[0];
  pcMBQuadFacing(mb, [-st[1], st[2], st[0]], [st[1], st[2], st[0]], [st[1], st[3], st[0]], [-st[1], st[3], st[0]], 0, 0, -1, C.hullBlue, 0);
  pcMBBox(mb, 0, st[3] - 0.13, st[0] - 0.01, st[1] * 2.0, 0.14, 0.06, C.cream, 0);
  const bw = secs[secs.length - 1];
  pcMBQuadFacing(mb, [-bw[1], bw[2], bw[0]], [bw[1], bw[2], bw[0]], [bw[1], bw[3], bw[0]], [-bw[1], bw[3], bw[0]], 0, 0, 1, C.cream, 0);
  pcMBCyl(mb, 0, 0.9, 2.05, 0.06, 0.09, 0.18, 6, C.rockDark, 0);

  // wheelhouse / cabin (forward of the helm)
  pcMBBox(mb, 0, 1.05, 0.38, 1.34, 0.96, 0.98, C.hullBlue, 0);
  pcMBBox(mb, 0, 1.59, 0.38, 1.54, 0.14, 1.18, C.cream, 0);
  pcMBBox(mb, 0, 1.22, 0.88, 0.68, 0.36, 0.05, C.glass, 0.15);
  pcMBBox(mb, -0.68, 1.22, 0.38, 0.05, 0.34, 0.56, C.glass, 0.15);
  pcMBBox(mb, 0.68, 1.22, 0.38, 0.05, 0.34, 0.56, C.glass, 0.15);
  // lifebuoy on the port cabin wall
  pcMBCyl(mb, -0.72, 1.06, 0.38, 0.25, 0.25, 0.06, 10, C.red, 0.1, 0, 0, Math.PI / 2);
  pcMBCyl(mb, -0.75, 1.06, 0.38, 0.12, 0.12, 0.06, 8, C.white, 0.1, 0, 0, Math.PI / 2);

  // funnel rising from the cabin roof (red / white bands)
  pcMBCyl(mb, 0, 2.0, 0.2, 0.27, 0.31, 0.86, 10, C.red, 0, 0, 0.06, 0);
  pcMBCyl(mb, 0, 2.55, 0.18, 0.28, 0.285, 0.24, 10, C.white, 0, 0, 0.06, 0);
  pcMBCyl(mb, 0, 2.76, 0.17, 0.27, 0.28, 0.18, 10, C.red, 0, 0, 0.06, 0);
  pcMBCyl(mb, 0, 2.87, 0.16, 0.24, 0.26, 0.08, 10, C.black, 0, 0, 0.06, 0);

  // helm wheel in front of Teddy
  pcMBCyl(mb, 0, 1.1, -0.44, 0.26, 0.26, 0.07, 10, C.woodDark, 0, 0, 0, Math.PI / 2);
  pcMBCyl(mb, 0, 1.1, -0.46, 0.08, 0.08, 0.1, 8, C.gold, 0.4, 0, 0, Math.PI / 2);

  // Teddy captain at the helm (facing forward +Z; the follow camera sees his back & sailor hat)
  const tz = -0.95;
  pcMBSphere(mb, 0, 0.99, tz - 0.04, 0.33, 0.38, 0.28, 9, 6, C.hullBlue, 0); // sailor shirt
  pcMBSphere(mb, 0, 1.2, tz - 0.1, 0.34, 0.13, 0.25, 8, 4, C.white, 0); // collar
  pcMBSphere(mb, 0, 0.86, tz - 0.32, 0.11, 0.11, 0.11, 6, 4, C.fur, 0); // tail
  pcMBSphere(mb, -0.31, 1.06, tz + 0.2, 0.11, 0.11, 0.2, 7, 5, C.fur, 0);
  pcMBSphere(mb, 0.31, 1.06, tz + 0.2, 0.11, 0.11, 0.2, 7, 5, C.fur, 0);
  pcMBSphere(mb, 0, 1.49, tz, 0.35, 0.34, 0.34, 12, 8, C.fur, 0); // head
  pcMBSphere(mb, -0.26, 1.75, tz - 0.03, 0.115, 0.115, 0.095, 7, 5, C.fur, 0);
  pcMBSphere(mb, 0.26, 1.75, tz - 0.03, 0.115, 0.115, 0.095, 7, 5, C.fur, 0);
  pcMBSphere(mb, 0, 1.39, tz + 0.28, 0.16, 0.13, 0.13, 8, 5, C.furLight, 0); // muzzle
  pcMBSphere(mb, 0, 1.44, tz + 0.4, 0.055, 0.045, 0.045, 6, 4, C.black, 0); // nose
  pcMBSphere(mb, -0.125, 1.57, tz + 0.305, 0.045, 0.05, 0.03, 6, 4, C.black, 0);
  pcMBSphere(mb, 0.125, 1.57, tz + 0.305, 0.045, 0.05, 0.03, 6, 4, C.black, 0);
  // sailor hat
  pcMBCyl(mb, 0, 1.8, tz, 0.39, 0.39, 0.065, 12, C.navy, 0);
  pcMBCyl(mb, 0, 1.92, tz, 0.29, 0.31, 0.2, 12, C.white, 0);
  pcMBCyl(mb, 0, 1.85, tz, 0.315, 0.32, 0.055, 12, C.navy, 0);
  pcMBSphere(mb, 0, 1.94, tz + 0.3, 0.05, 0.05, 0.03, 6, 4, C.gold, 0.8);
  pcMBSphere(mb, 0, 1.94, tz - 0.3, 0.05, 0.05, 0.03, 6, 4, C.gold, 0.8);
  return mb;
}

// Decode the build-time Bob-generated tugboat + Teddy captain data (?art=bob).
// Payload is gzip (base64) of [welded quantized vertices][u16 indices]; DecompressionStream is
// browser-native and awaited once before renderer init. Flat normals are rebuilt here at boot.
let pcBobArtRaw = null, pcBobAssets = null;
async function pcGunzipBase64(b64) {
  const bin = atob(b64), gz = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
  if (typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream unavailable');
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function pcLoadBobArt() {
  if (pcBobArtRaw || typeof PC_BOB_ART === 'undefined') return;
  const A = PC_BOB_ART;
  pcBobArtRaw = await pcGunzipBase64(A.d);
  if (pcBobArtRaw.length !== 1 + A.pal * 4 + A.nverts * 7 + A.ntris * 6) throw new Error('Bob art payload size mismatch');
  pcBobAssets = {};
  const extra = { orca: typeof PC_BOB_ORCA !== 'undefined' ? PC_BOB_ORCA : null, crate: typeof PC_BOB_CRATE !== 'undefined' ? PC_BOB_CRATE : null, world: typeof PC_BOB_WORLD !== 'undefined' ? PC_BOB_WORLD : null };
  for (const k of Object.keys(extra)) {
    const P = extra[k];
    if (!P) continue;
    const raw = await pcGunzipBase64(P.d);
    if (raw.length !== 1 + P.pal * 4 + P.nverts * 7 + P.ntris * 6) throw new Error('Bob ' + k + ' payload size mismatch');
    pcBobAssets[k] = { P, raw };
  }
}
function pcBuildBobMeshData(A, raw) {
  const ib = raw;
  const nv = A.nverts, B = A.bounds, nt = A.ntris, np = A.pal;
  const x0 = B[0], y0 = B[1], z0 = B[2], sx = (B[3] - B[0]) / 65535, sy = (B[4] - B[1]) / 65535, sz = (B[5] - B[2]) / 65535;
  const px = new Float32Array(nv), py = new Float32Array(nv), pz = new Float32Array(nv);
  const cr = new Float32Array(nv), cg = new Float32Array(nv), cb = new Float32Array(nv), cgl = new Float32Array(nv);
  const palOff = 1, posOff = palOff + np * 4, ciOff = posOff + nv * 6, lo = ciOff + nv, ni = nt * 3, hi = lo + ni;
  const o = (c) => posOff + c * nv;
  for (let i = 0; i < nv; i++) {
    px[i] = x0 + (raw[o(0) + i] | (raw[o(1) + i] << 8)) * sx;
    py[i] = y0 + (raw[o(2) + i] | (raw[o(3) + i] << 8)) * sy;
    pz[i] = z0 + (raw[o(4) + i] | (raw[o(5) + i] << 8)) * sz;
    const p = palOff + raw[ciOff + i] * 4;
    cr[i] = raw[p] / 255; cg[i] = raw[p + 1] / 255; cb[i] = raw[p + 2] / 255; cgl[i] = raw[p + 3] / 255;
  }
  const d = new Float32Array(nt * 30);
  let w = 0;
  for (let t = 0; t < nt; t++) {
    const io = t * 3;
    const i0 = ib[lo + io] | (ib[hi + io] << 8), i1 = ib[lo + io + 1] | (ib[hi + io + 1] << 8), i2 = ib[lo + io + 2] | (ib[hi + io + 2] << 8);
    const ax = px[i0], ay = py[i0], az = pz[i0];
    const ux = px[i1] - ax, uy = py[i1] - ay, uz = pz[i1] - az;
    const vx = px[i2] - ax, vy = py[i2] - ay, vz = pz[i2] - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (let j = 0; j < 3; j++) {
      const id = j === 0 ? i0 : j === 1 ? i1 : i2;
      d[w++] = px[id]; d[w++] = py[id]; d[w++] = pz[id];
      d[w++] = nx; d[w++] = ny; d[w++] = nz;
      d[w++] = cr[id]; d[w++] = cg[id]; d[w++] = cb[id]; d[w++] = cgl[id];
    }
  }
  return { d, tris: nt };
}
function pcBuildBobBoatMesh() {
  if (typeof PC_BOB_ART === 'undefined' || !pcBobArtRaw) return pcBuildBoatMesh();
  const A = PC_BOB_ART, mesh = pcBuildBobMeshData(A, pcBobArtRaw), d = mesh.d;
  let anim = null;
  if (A.anim) {
    const uv = A.anim[1] * 10, hv = A.anim[2] * 10, av = A.anim[3] * 10, st = A.anim[0] * 10, tot = uv + hv + av;
    anim = { start: st, upperCount: uv, headCount: hv, piv: A.piv, rest: d.slice(st, st + tot), out: new Float32Array(tot), active: false };
  }
  return { d, tris: mesh.tris, anim };
}
function pcBuildBobAssetMesh(key, fallback) {
  if (!pcBobAssets || !pcBobAssets[key]) return fallback();
  const { P, raw } = pcBobAssets[key];
  return pcBuildBobMeshData(P, raw);
}
function pcBuildBobOrcaMesh() { return pcBuildBobAssetMesh('orca', pcBuildOrcaMesh); }
function pcBuildBobCrateMesh() { return pcBuildBobAssetMesh('crate', pcBuildCrateMesh); }
function pcBuildBobWorldMesh() {
  if (!pcBobAssets || !pcBobAssets.world) return pcBuildWorldMesh();
  const C = PC_COLORS, W = PC_WORLD, mb = pcMB();
  // Procedural backdrop retained (far hills, clouds, island sand/grass base + islet base).
  const hills = [[-44, -36, 17, 9], [-18, -46, 14, 7.5], [12, -48, 19, 9.5], [40, -40, 15, 10], [54, -12, 14, 8.5], [-54, -6, 15, 9.5], [48, 24, 13, 7.5], [-48, 28, 14, 8.5]];
  for (const [x, z, r, h] of hills) {
    pcMBCyl(mb, x, -1.2, z, r * 0.16, r, h, 9, C.hill, 0);
    pcMBCyl(mb, x + r * 0.22, -1.0, z + r * 0.16, r * 0.1, r * 0.62, h * 0.66, 8, C.hill2, 0);
  }
  const clouds = [[-34, 13.5, -52, 1.35], [8, 15.5, -56, 1.6], [38, 14, -46, 1.4], [-48, 14, -22, 1.4], [-10, 16.5, -56, 1.4], [56, 13.5, -24, 1.3], [46, 14, 10, 1.15], [-40, 13.5, 18, 1.2]];
  for (const [x, y, z, s] of clouds) {
    pcMBSphere(mb, x, y, z, 4.8 * s, 2.0 * s, 2.8 * s, 8, 4, C.cloud, 0.55);
    pcMBSphere(mb, x + 3.6 * s, y - 0.4 * s, z + 0.4 * s, 3.2 * s, 1.6 * s, 2.2 * s, 7, 4, C.cloud, 0.55);
    pcMBSphere(mb, x - 3.2 * s, y - 0.5 * s, z - 0.2 * s, 2.8 * s, 1.4 * s, 2.0 * s, 7, 4, C.cloud, 0.55);
  }
  const isl = W.island;
  pcMBCyl(mb, isl.x, 0.1, isl.z, 5.6, 7.7, 2.0, 16, C.sand, 0);
  pcMBCyl(mb, isl.x, 1.2, isl.z, 4.2, 5.5, 0.62, 14, C.grass, 0);
  pcMBCyl(mb, 35, -0.4, 8, 2.2, 3.6, 1.7, 10, C.sand, 0);
  const base = pcMBToArray(mb);
  const bob = pcBuildBobAssetMesh('world', pcBuildWorldMesh).d;
  const out = new Float32Array(base.length + bob.length);
  out.set(base); out.set(bob, base.length);
  return { d: out, tris: (base.length + bob.length) / 30 };
}

// Seeded visual-only timeline (never the sim PRNG/state): rest gaps 5-13 s, events 1.5-2.4 s
// with a 0.2-0.4 s peak pause, amplitude 0.85-1.10, wave probability 0.58 (1-2 paw waves).
function pcArtRnd(s, i, k) {
  let h = (s ^ Math.imul(i, 374761393) ^ Math.imul(k, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function pcArtNext(R) {
  R.artI++;
  const s = R.animSeed, i = R.artI;
  const gap = 5 + 8 * pcArtRnd(s, i, 0);
  R.artGap = gap;
  R.artStart = i ? R.artEnd + gap : gap;
  R.artDur = 1.5 + 0.9 * pcArtRnd(s, i, 1);
  R.artPause = 0.2 + 0.2 * pcArtRnd(s, i, 2);
  R.artAmp = 0.85 + 0.25 * pcArtRnd(s, i, 3);
  R.artWave = pcArtRnd(s, i, 4) < 0.58 ? 0.45 + 0.25 * pcArtRnd(s, i, 5) : 0;
  R.artCycles = 1 + ((pcArtRnd(s, i, 6) * 2) | 0);
  R.artEnd = R.artStart + R.artDur;
}
function pcArtTimeline(seed, n) {
  const R = { animSeed: seed >>> 0 || 1, artI: -1, artEnd: 0 };
  const out = [];
  for (let i = 0; i < n; i++) {
    pcArtNext(R);
    out.push({ i: R.artI, start: +R.artStart.toFixed(3), gap: +R.artGap.toFixed(3), dur: +R.artDur.toFixed(3), pause: +R.artPause.toFixed(3), amp: +R.artAmp.toFixed(3), wave: +R.artWave.toFixed(3), cycles: R.artCycles });
  }
  return out;
}

// Natural look-back: upper body turns around the waist (max ~60 deg), head adds the remaining
// neck yaw (total ~109 deg), right paw waves around the shoulder relative to the upper body.
// One gl.bufferSubData updates the contiguous upper+head+arm range; still one boat draw call.
function pcUpdateBobAnim(R) {
  const A = R.bobAnim, gl = R.gl;
  if (!A) return;
  const t = R.animT || 0;
  if (R.artI < 0 || t < R.artStart) { R.artI = -1; R.artEnd = 0; }
  if (R.artI < 0) pcArtNext(R);
  while (t >= R.artEnd) pcArtNext(R);
  const u = (t - R.artStart) / R.artDur;
  if (u <= 0 || u >= 1) {
    if (A.active) { gl.bindBuffer(gl.ARRAY_BUFFER, A.buf); gl.bufferSubData(gl.ARRAY_BUFFER, A.start * 4, A.rest); A.active = false; }
    return;
  }
  const a = (R.artDur - R.artPause) / (2 * R.artDur);
  const v = u < a ? u / a : u > 1 - a ? (1 - u) / a : 1;
  const e = v * v * (3 - 2 * v);
  const yw = 1.05 * R.artAmp * e, yh = 1.90 * R.artAmp * e;
  const wv = -R.artWave * e * Math.cos(2 * Math.PI * R.artCycles * (u - 0.5));
  const cw = Math.cos(yw), sw = Math.sin(yw), ch = Math.cos(yh), sh = Math.sin(yh), ca = Math.cos(wv), sa = Math.sin(wv);
  const out = A.out, rest = A.rest, uN = A.upperCount, hN = uN + A.headCount, P = A.piv;
  out.set(rest);
  for (let i = 0; i < rest.length; i += 10) {
    const x = out[i], y = out[i + 1], z = out[i + 2], nx = out[i + 3], ny = out[i + 4], nz = out[i + 5];
    if (i < uN) {
      const dx = x - P[0], dz = z - P[1];
      out[i] = P[0] + dx * cw + dz * sw; out[i + 2] = P[1] - dx * sw + dz * cw;
      out[i + 3] = nx * cw + nz * sw; out[i + 5] = -nx * sw + nz * cw;
    } else if (i < hN) {
      const dx = x - P[0], dz = z - P[1];
      out[i] = P[0] + dx * ch + dz * sh; out[i + 2] = P[1] - dx * sh + dz * ch;
      out[i + 3] = nx * ch + nz * sh; out[i + 5] = -nx * sh + nz * ch;
    } else {
      const dx = x - P[2], dy = y - P[3];
      const x1 = P[2] + dx * ca - dy * sa, y1 = P[3] + dx * sa + dy * ca;
      const nx1 = nx * ca - ny * sa, ny1 = nx * sa + ny * ca;
      const ddx = x1 - P[0], ddz = z - P[1];
      out[i] = P[0] + ddx * cw + ddz * sw; out[i + 1] = y1; out[i + 2] = P[1] - ddx * sw + ddz * cw;
      out[i + 3] = nx1 * cw + nz * sw; out[i + 4] = ny1; out[i + 5] = -nx1 * sw + nz * cw;
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, A.buf);
  gl.bufferSubData(gl.ARRAY_BUFFER, A.start * 4, out);
  A.active = true;
}

function pcBuildOrcaMesh() {
  const C = PC_COLORS, mb = pcMB();
  const k = C.orca, w = [0.96, 0.98, 1.0];
  pcMBSphere(mb, 0, 0, 0, 0.62, 0.58, 1.75, 12, 7, k, 0);
  pcMBSphere(mb, 0, -0.22, 0.22, 0.5, 0.4, 1.25, 10, 6, w, 0);
  pcMBSphere(mb, -0.47, 0.14, 0.78, 0.1, 0.15, 0.3, 7, 5, w, 0);
  pcMBSphere(mb, 0.47, 0.14, 0.78, 0.1, 0.15, 0.3, 7, 5, w, 0);
  pcMBSphere(mb, -0.53, 0.02, 1.05, 0.045, 0.06, 0.06, 5, 4, C.black, 0);
  pcMBSphere(mb, 0.53, 0.02, 1.05, 0.045, 0.06, 0.06, 5, 4, C.black, 0);
  pcMBSphere(mb, 0, -0.06, 1.62, 0.38, 0.3, 0.42, 9, 5, k, 0);
  pcMBSphere(mb, 0, -0.27, 1.45, 0.3, 0.18, 0.36, 8, 4, w, 0);
  // dorsal fin
  pcMBCyl(mb, 0, 0.82, -0.12, 0.03, 0.36, 0.86, 5, k, 0, 0, 0, 0.22);
  // pectoral fins
  pcMBBox(mb, -0.66, -0.2, 0.5, 0.62, 0.09, 0.34, k, 0, -0.5, 0, -0.45);
  pcMBBox(mb, 0.66, -0.2, 0.5, 0.62, 0.09, 0.34, k, 0, 0.5, 0, 0.45);
  // tail flukes
  pcMBBox(mb, -0.36, 0.02, -1.72, 0.62, 0.09, 0.4, k, 0, -0.55, 0, 0);
  pcMBBox(mb, 0.36, 0.02, -1.72, 0.62, 0.09, 0.4, k, 0, 0.55, 0, 0);
  return mb;
}

function pcBuildCrateMesh() {
  const mb = pcMB();
  const g = (v) => [v, v, v];
  pcMBBox(mb, 0, 0, 0, 1.3, 1.3, 1.3, g(0.78), 0);
  const t = 0.17, s = 1.5, o = 0.67;
  // 4 corner posts
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pcMBBox(mb, sx * o, 0, sz * o, t, s, t, g(1), 0.05);
  // top & bottom rails around the perimeter
  for (const sy of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      pcMBBox(mb, 0, sy * o, s2 * o, s, t, t, g(0.94), 0.05);
      pcMBBox(mb, s2 * o, sy * o, 0, t, t, s, g(0.94), 0.05);
    }
  }
  // mid rails
  for (const s2 of [-1, 1]) {
    pcMBBox(mb, 0, 0, s2 * 0.7, 1.46, 0.1, 0.06, g(0.86), 0.03);
    pcMBBox(mb, s2 * 0.7, 0, 0, 0.06, 0.1, 1.46, g(0.86), 0.03);
  }
  return mb;
}

function pcAddPalm(mb, x, y, z, h, leanX, leanZ, phase) {
  const C = PC_COLORS;
  for (let i = 0; i < 3; i++) {
    const f = (i + 0.5) / 3;
    pcMBCyl(mb, x + leanX * f, y + h * f, z + leanZ * f, 0.14, 0.21, h / 3 + 0.08, 6, C.trunk, 0, 0, leanZ * 0.12, -leanX * 0.12);
  }
  const tx = x + leanX, ty = y + h, tz = z + leanZ;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + phase;
    const pitch = 0.38 + (k % 2) * 0.26;
    const dirX = Math.sin(a), dirZ = Math.cos(a);
    const off = 0.95;
    pcMBBox(mb, tx + dirX * off * Math.cos(pitch), ty - Math.sin(pitch) * off + 0.12, tz + dirZ * off * Math.cos(pitch),
      0.52, 0.1, 2.3, k % 2 ? C.leaf : C.leaf2, 0, a, pitch, 0);
  }
  pcMBSphere(mb, tx + 0.12, ty - 0.12, tz + 0.1, 0.15, 0.15, 0.15, 6, 4, C.woodDark, 0);
  pcMBSphere(mb, tx - 0.14, ty - 0.14, tz - 0.06, 0.14, 0.14, 0.14, 6, 4, C.woodDark, 0);
}

function pcAddRock(mb, x, y, z, r, col, seed) {
  const C = PC_COLORS;
  pcMBSphere(mb, x, y, z, r * 1.1, r * 0.82, r * 0.95, 7, 4, col || C.rock, 0, seed || 0);
  pcMBSphere(mb, x + r * 0.62, y - r * 0.18, z + r * 0.28, r * 0.62, r * 0.5, r * 0.58, 6, 3, C.rockLight, 0, seed || 0.6);
  pcMBSphere(mb, x - r * 0.55, y - r * 0.25, z - r * 0.2, r * 0.5, r * 0.4, r * 0.46, 6, 3, C.rockDark, 0, seed || 0.3);
}

function pcBuildWorldMesh() {
  const C = PC_COLORS, W = PC_WORLD, mb = pcMB();
  // Far hills on the horizon
  const hills = [[-44, -36, 17, 9], [-18, -46, 14, 7.5], [12, -48, 19, 9.5], [40, -40, 15, 10], [54, -12, 14, 8.5], [-54, -6, 15, 9.5], [48, 24, 13, 7.5], [-48, 28, 14, 8.5]];
  for (const [x, z, r, h] of hills) {
    pcMBCyl(mb, x, -1.2, z, r * 0.16, r, h, 9, C.hill, 0);
    pcMBCyl(mb, x + r * 0.22, -1.0, z + r * 0.16, r * 0.1, r * 0.62, h * 0.66, 8, C.hill2, 0);
  }
  // Puffy low-poly clouds
  const clouds = [[-34, 13.5, -52, 1.35], [8, 15.5, -56, 1.6], [38, 14, -46, 1.4], [-48, 14, -22, 1.4], [-10, 16.5, -56, 1.4], [56, 13.5, -24, 1.3], [46, 14, 10, 1.15], [-40, 13.5, 18, 1.2]];
  for (const [x, y, z, s] of clouds) {
    pcMBSphere(mb, x, y, z, 4.8 * s, 2.0 * s, 2.8 * s, 8, 4, C.cloud, 0.55);
    pcMBSphere(mb, x + 3.6 * s, y - 0.4 * s, z + 0.4 * s, 3.2 * s, 1.6 * s, 2.2 * s, 7, 4, C.cloud, 0.55);
    pcMBSphere(mb, x - 3.2 * s, y - 0.5 * s, z - 0.2 * s, 2.8 * s, 1.4 * s, 2.0 * s, 7, 4, C.cloud, 0.55);
  }

  // ---- Lighthouse island ----
  const isl = W.island;
  pcMBCyl(mb, isl.x, 0.1, isl.z, 5.6, 7.7, 2.0, 16, C.sand, 0);
  pcMBCyl(mb, isl.x, 1.2, isl.z, 4.2, 5.5, 0.62, 14, C.grass, 0);
  // beach rocks
  const beachRocks = [[-5.3, 2.6, 1.15], [-2.4, 5.6, 0.95], [2.6, 5.6, 1.2], [5.5, 2.0, 1.0], [5.2, -2.6, 1.25], [-1.6, -5.8, 0.9], [-4.9, -3.2, 0.8]];
  for (let i = 0; i < beachRocks.length; i++) {
    const [dx, dz, r] = beachRocks[i];
    pcAddRock(mb, isl.x + dx, 0.42 + r * 0.2, isl.z + dz, r, i % 2 ? C.rock : C.rockDark, i * 0.7);
  }
  // lighthouse
  const lx = 19.4, lz = -12.4, ly = 1.5;
  pcMBCyl(mb, lx, ly + 0.25, lz, 1.78, 1.95, 0.5, 12, C.rockLight, 0);
  pcMBCyl(mb, lx, ly + 2.8, lz, 0.92, 1.32, 4.6, 12, C.white, 0);
  pcMBCyl(mb, lx, ly + 1.45, lz, 1.22, 1.3, 0.82, 12, C.red, 0);
  pcMBCyl(mb, lx, ly + 3.42, lz, 1.0, 1.08, 0.78, 12, C.red, 0);
  pcMBCyl(mb, lx, ly + 5.18, lz, 1.42, 1.42, 0.24, 12, C.redDark, 0);
  pcMBCyl(mb, lx, ly + 5.68, lz, 0.7, 0.7, 0.8, 10, C.lamp, 1.9);
  pcMBCyl(mb, lx, ly + 6.56, lz, 0.04, 1.06, 0.96, 12, C.red, 0);
  pcMBSphere(mb, lx, ly + 7.12, lz, 0.13, 0.13, 0.13, 6, 4, C.gold, 1.2);
  // lighthouse door facing the bank ring
  const bdx = W.bank.x - lx, bdz = W.bank.z - lz, bl = Math.hypot(bdx, bdz);
  const dnx = bdx / bl, dnz = bdz / bl;
  pcMBBox(mb, lx + dnx * 1.22, ly + 0.95, lz + dnz * 1.22, 0.82, 1.55, 0.3, C.woodDark, 0, Math.atan2(dnx, dnz));
  pcMBBox(mb, lx + dnx * 1.18, ly + 1.82, lz + dnz * 1.18, 1.02, 0.16, 0.36, C.cream, 0, Math.atan2(dnx, dnz));
  // island props: crates + barrel + flag pole
  pcMBBox(mb, 15.9, 1.74, -10.2, 0.9, 0.9, 0.9, C.woodLight, 0, 0.3);
  pcMBBox(mb, 16.85, 1.62, -10.9, 0.75, 0.75, 0.75, C.wood, 0, -0.2);
  pcMBCyl(mb, 20.9, 1.85, -9.6, 0.32, 0.36, 0.85, 8, C.woodDark, 0);
  pcMBCyl(mb, 15.1, 2.9, -11.6, 0.06, 0.07, 3.0, 5, C.white, 0);
  pcMBBox(mb, 15.1, 4.05, -11.25, 0.06, 0.62, 0.7, C.red, 0.15, 0);
  // palms
  pcAddPalm(mb, 15.6, 1.45, -13.6, 3.0, -0.7, 0.4, 0.3);
  pcAddPalm(mb, 20.9, 1.45, -8.6, 2.6, 0.55, 0.5, 1.1);
  pcAddPalm(mb, 17.2, 1.45, -9.0, 2.0, 0.3, 0.35, 2.0);

  // ---- Dock + red house on the north-west shore ----
  pcMBBox(mb, -20, -0.05, -30.3, 35, 2.0, 13.2, C.sand, 0);
  pcMBBox(mb, -20, 1.02, -30.5, 34.4, 0.36, 12.4, C.grass, 0);
  // dock planks
  const dockX0 = -25.3, dockX1 = -12.7, nPlanks = 13, pw = (dockX1 - dockX0) / nPlanks;
  for (let i = 0; i < nPlanks; i++) {
    pcMBBox(mb, dockX0 + pw * (i + 0.5), 1.0, -21.25, pw - 0.07, 0.26, 4.65, i % 2 ? C.woodLight : C.wood, 0);
  }
  for (const px of [-25.0, -22.5, -20.0, -17.5, -15.0, -12.9]) {
    for (const pz of [-23.2, -19.35]) pcMBCyl(mb, px, 0.2, pz, 0.2, 0.22, 2.1, 7, C.woodDark, 0);
  }
  // railing on the water edge
  for (const px of [-25.0, -21.0, -17.0, -13.0]) pcMBCyl(mb, px, 1.58, -19.15, 0.1, 0.12, 1.0, 6, C.wood, 0);
  pcMBBox(mb, -19, 2.0, -19.15, 12.3, 0.15, 0.2, C.woodLight, 0);
  // bollards + dock crates
  for (const [bx, bz] of [[-24.2, -20.1], [-20.6, -19.8], [-13.6, -19.9]]) pcMBCyl(mb, bx, 1.3, bz, 0.15, 0.18, 0.4, 6, C.rockDark, 0);
  pcMBBox(mb, -23.6, 1.74, -22.5, 1.2, 1.2, 1.2, C.woodLight, 0, 0.12);
  pcMBBox(mb, -22.2, 1.74, -22.6, 1.2, 1.2, 1.2, C.wood, 0, -0.18);
  pcMBBox(mb, -22.9, 2.94, -22.55, 1.15, 1.15, 1.15, C.woodLight, 0, 0.3);
  pcMBBox(mb, -23.6, 2.37, -22.5, 1.24, 0.1, 1.24, C.woodDark, 0, 0.12);
  // crane
  pcMBCyl(mb, -15.6, 3.0, -22.6, 0.13, 0.17, 4.0, 6, C.woodDark, 0, 0, 0, 0.22);
  pcMBCyl(mb, -15.6, 3.0, -22.6, 0.13, 0.17, 4.0, 6, C.woodDark, 0, 0, 0, -0.22);
  pcMBBox(mb, -15.6, 5.0, -20.5, 0.26, 0.26, 4.6, C.wood, 0);
  pcMBBox(mb, -15.6, 3.75, -18.7, 0.06, 2.2, 0.06, C.rockDark, 0);
  pcMBBox(mb, -15.6, 2.25, -18.7, 1.05, 1.05, 1.05, C.woodLight, 0, 0.25);
  pcMBBox(mb, -15.6, 1.25, -22.3, 0.9, 0.55, 0.7, C.rockDark, 0);

  // red house
  const hx = -20.5, hz = -27.4, hy = 1.2;
  pcMBBox(mb, hx, hy + 2.1, hz, 7.2, 4.2, 5.0, C.red, 0);
  pcMBBox(mb, hx, hy + 0.18, hz, 7.45, 0.36, 5.25, C.cream, 0);
  // gable roof
  const x0 = hx - 4.15, x1 = hx + 4.15, zc = hz, hzr = 3.0, yE = hy + 4.12, yR = hy + 5.95;
  pcMBQuadFacing(mb, [x0, yE, zc + hzr], [x1, yE, zc + hzr], [x1, yR, zc], [x0, yR, zc], 0, 1, 0.5, C.roof, 0);
  pcMBQuadFacing(mb, [x0, yE, zc - hzr], [x1, yE, zc - hzr], [x1, yR, zc], [x0, yR, zc], 0, 1, -0.5, C.roof, 0);
  pcMBTri(mb, x1, yE, zc + hzr, x1, yE, zc - hzr, x1, yR, zc, C.red, 0);
  pcMBTri(mb, x0, yE, zc - hzr, x0, yE, zc + hzr, x0, yR, zc, C.red, 0);
  pcMBBox(mb, hx + 2.6, hy + 5.3, hz - 0.6, 0.85, 2.2, 0.85, C.rockLight, 0);
  pcMBBox(mb, hx + 2.6, hy + 6.45, hz - 0.6, 1.05, 0.2, 1.05, C.roof, 0);
  // windows + door on the front (+Z)
  const fz = hz + 2.5;
  for (const wx of [hx - 2.25, hx + 2.25]) {
    pcMBBox(mb, wx, hy + 2.7, fz + 0.03, 1.42, 1.42, 0.14, C.cream, 0);
    pcMBBox(mb, wx, hy + 2.7, fz + 0.08, 0.98, 0.98, 0.16, C.glass, 0.12);
    pcMBBox(mb, wx, hy + 2.7, fz + 0.15, 1.02, 0.1, 0.12, C.cream, 0);
    pcMBBox(mb, wx, hy + 2.7, fz + 0.15, 0.1, 1.02, 0.12, C.cream, 0);
  }
  pcMBBox(mb, hx, hy + 1.38, fz + 0.02, 1.34, 2.3, 0.12, C.cream, 0);
  pcMBBox(mb, hx, hy + 1.3, fz + 0.08, 1.0, 2.06, 0.14, C.woodDark, 0);
  pcMBBox(mb, hx, hy + 2.7, fz + 0.09, 0.9, 0.8, 0.1, C.glass, 0.1);

  // ---- Wooden sea ramp ----
  const r = W.ramp, px = -r.dz, pz = r.dx, L = r.halfLen, Wd = r.halfWidth, H = r.height;
  const RP = (along, side, y) => [r.x + r.dx * along + px * side, y, r.z + r.dz * along + pz * side];
  const deckY = (along) => 0.1 + ((along + L) / (2 * L)) * H;
  for (let k = 0; k < 6; k++) {
    const a0 = -L + (k / 6) * 2 * L, a1 = -L + ((k + 1) / 6) * 2 * L;
    const y0 = deckY(a0), y1 = deckY(a1);
    pcMBQuadFacing(mb, RP(a0, -Wd, y0), RP(a0, Wd, y0), RP(a1, Wd, y1), RP(a1, -Wd, y1), -r.dx * 0.2, 1, -r.dz * 0.2, k % 2 ? C.woodLight : [0.93, 0.73, 0.46], 0);
    pcMBQuadFacing(mb, RP(a0, -Wd, y0 - 0.14), RP(a0, Wd, y0 - 0.14), RP(a1, Wd, y1 - 0.14), RP(a1, -Wd, y1 - 0.14), 0, -1, 0, C.woodDark, 0);
  }
  // side walls + wooden rails along the slope
  const rampYaw = Math.atan2(r.dx, r.dz), rampPitch = -Math.atan2(H, 2 * L);
  const railLen = Math.hypot(2 * L, H) + 0.25;
  for (let side = -1; side <= 1; side += 2) {
    const nX = px * side, nZ = pz * side;
    const a = RP(-L, side * Wd, -0.5), b = RP(L, side * Wd, -0.5), c = RP(L, side * Wd, H), d = RP(-L, side * Wd, deckY(-L));
    pcMBQuadFacing(mb, a, b, c, d, nX, 0, nZ, C.wood, 0);
    const rail = RP(0, side * (Wd - 0.08), deckY(0) + 0.16);
    pcMBBox(mb, rail[0], rail[1], rail[2], 0.16, 0.18, railLen, C.woodDark, 0, rampYaw, rampPitch, 0);
    const postA = RP(-L + 0.2, side * (Wd - 0.08), deckY(-L + 0.2) + 0.05);
    const postB = RP(L - 0.2, side * (Wd - 0.08), deckY(L - 0.2) + 0.05);
    pcMBBox(mb, postA[0], postA[1] + 0.2, postA[2], 0.14, 0.5, 0.14, C.woodDark, 0, rampYaw);
    pcMBBox(mb, postB[0], postB[1] + 0.2, postB[2], 0.14, 0.5, 0.14, C.woodDark, 0, rampYaw);
  }
  // back wall
  pcMBQuadFacing(mb, RP(L, -Wd, -0.5), RP(L, Wd, -0.5), RP(L, Wd, H), RP(L, -Wd, H), r.dx, 0, r.dz, C.wood, 0);
  // support posts
  for (const side of [-1, 1]) {
    pcMBCyl(mb, r.x + r.dx * (L - 0.25) + px * side * (Wd - 0.12), 0.35, r.z + r.dz * (L - 0.25) + pz * side * (Wd - 0.12), 0.15, 0.18, 2.3, 6, C.woodDark, 0);
    pcMBCyl(mb, r.x - r.dx * (L - 0.2) + px * side * (Wd - 0.12), 0.1, r.z - r.dz * (L - 0.2) + pz * side * (Wd - 0.12), 0.12, 0.15, 1.1, 6, C.woodDark, 0);
  }
  // chevron arrows pointing up the ramp
  for (const ca of [-1.1, 0.2, 1.35]) {
    for (const dirS of [-1, 1]) {
      const a0 = ca - 0.45, s0 = dirS * 0.82, a1 = ca + 0.34, s1 = 0;
      const dl = a1 - a0, ds = s1 - s0, len = Math.hypot(dl, ds);
      const pxn = -ds / len * 0.15, pxn2 = ds / len * 0.15, psn = dl / len * 0.15, psn2 = -dl / len * 0.15;
      const y0 = deckY(a0) + 0.045, y1 = deckY(a1) + 0.045;
      pcMBQuadFacing(mb,
        RP(a0 - pxn, s0 - psn, y0), RP(a0 + pxn, s0 + psn, y0), RP(a1 + pxn2, s1 + psn2, y1), RP(a1 - pxn2, s1 - psn2, y1),
        0, 1, 0, C.cream, 0.85);
    }
  }

  // ---- Water rocks (sim obstacles) ----
  for (const k of W.rocks) {
    pcAddRock(mb, k.x, 0.55, k.z, k.r * 0.92, C.rock, k.x * 0.3);
    pcMBSphere(mb, k.x - k.r * 0.2, 1.25, k.z - k.r * 0.15, k.r * 0.42, k.r * 0.3, k.r * 0.4, 6, 3, C.rockLight, 0, 0.4);
  }
  // buoys near the edges
  for (const [bx, bz, col] of [[-25.8, 17.8, C.red], [25.6, -17.4, C.red], [12, 19.2, C.white]]) {
    pcMBCyl(mb, bx, 0.55, bz, 0.34, 0.48, 0.55, 8, col, 0);
    pcMBCyl(mb, bx, 0.9, bz, 0.2, 0.26, 0.22, 8, C.white, 0);
    pcMBCyl(mb, bx, 1.35, bz, 0.04, 0.05, 0.7, 5, C.rockDark, 0);
    pcMBBox(mb, bx + 0.16, 1.58, bz, 0.34, 0.26, 0.04, C.gold, 0.3);
  }
  // a small sandy islet outside the navigable area, south-east
  pcMBCyl(mb, 35, -0.4, 8, 2.2, 3.6, 1.7, 10, C.sand, 0);
  pcAddRock(mb, 35, 1.2, 8, 1.5, C.rock, 0.2);
  pcAddPalm(mb, 36.2, 1.1, 7.2, 2.0, 0.4, 0.3, 0.7);
  return mb;
}

// ---------- shaders ----------
const PC_LIT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
layout(location=3) in float aGlow;
uniform mat4 uProj, uView, uModel;
uniform vec3 uColor;
out vec3 vColor; out float vGlow; out vec3 vNormal; out vec3 vWorld;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vNormal = mat3(uModel) * aNormal;
  vColor = aColor * uColor;
  vGlow = aGlow;
  gl_Position = uProj * uView * w;
}`;
const PC_LIT_FS = `#version 300 es
precision highp float;
in vec3 vColor; in float vGlow; in vec3 vNormal; in vec3 vWorld;
uniform vec3 uSunDir, uCam, uFogColor;
uniform float uFogDensity, uTime, uGlowMul;
out vec4 outColor;
void main() {
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 light = mix(vec3(0.46, 0.52, 0.62), vec3(1.06, 1.0, 0.92), hemi) * (0.55 + 0.55 * ndl);
  vec3 col = vColor * light;
  col += vColor * vGlow * uGlowMul * (0.8 + 0.3 * sin(uTime * 3.4 + vWorld.x * 0.7 + vWorld.z * 0.5));
  float d = length(vWorld - uCam);
  float fog = 1.0 - exp(-pow(d * uFogDensity, 2.0));
  col = mix(col, uFogColor, clamp(fog, 0.0, 0.85));
  outColor = vec4(col, 1.0);
}`;

const PC_WATER_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aXZ;
uniform mat4 uProj, uView;
uniform float uTime;
uniform vec4 uRings[3];
out vec3 vWorld; out vec3 vNormal; out float vH;
float waveH(vec2 p) {
  float t = uTime;
  float h = 0.28 * sin(p.x * 0.32 + t * 1.35) + 0.22 * sin(p.y * 0.41 - t * 1.1)
          + 0.14 * sin((p.x + p.y) * 0.55 + t * 1.9) + 0.05 * sin(p.x * 0.9 - p.y * 0.7 + t * 2.6);
  for (int i = 0; i < 3; i++) {
    vec4 r = uRings[i];
    if (r.w > 0.001) {
      float d = distance(p, r.xy) - r.z;
      h += r.w * exp(-d * d * 0.3) * cos(d * 2.2);
    }
  }
  return h;
}
void main() {
  vec2 p = aXZ;
  float h = waveH(p);
  float e = 0.9;
  float hx = waveH(p + vec2(e, 0.0));
  float hz = waveH(p + vec2(0.0, e));
  vWorld = vec3(p.x, h, p.y);
  vNormal = normalize(vec3(h - hx, e, h - hz));
  vH = h;
  gl_Position = uProj * uView * vec4(vWorld, 1.0);
}`;
const PC_WATER_FS = `#version 300 es
precision highp float;
in vec3 vWorld; in vec3 vNormal; in float vH;
uniform vec3 uCam, uSunDir, uFogColor, uSkyTop, uSkyHor;
uniform float uTime, uFogDensity;
uniform vec4 uShore[4];
uniform vec4 uRings[3];
out vec4 outColor;
void main() {
  vec3 n = normalize(vNormal);
  vec3 viewDir = normalize(uCam - vWorld);
  float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
  float crest = smoothstep(-0.35, 0.55, vH);
  vec3 deep = vec3(0.035, 0.40, 0.55);
  vec3 mid = vec3(0.06, 0.62, 0.69);
  vec3 shallow = vec3(0.22, 0.82, 0.79);
  vec3 col = mix(deep, mid, 0.35 + 0.45 * crest);
  float shore = 0.0, foam = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 s = uShore[i];
    if (s.w > 0.01) {
      float d = distance(vWorld.xz, s.xy);
      shore = max(shore, (1.0 - smoothstep(s.z - 0.4, s.z + 3.4, d)) * s.w);
      float edge = abs(d - s.z - 0.2 + 0.28 * sin(uTime * 1.8 + vWorld.x * 1.3 + vWorld.z * 1.1));
      foam = max(foam, (1.0 - smoothstep(0.0, 0.72, edge)) * s.w);
    }
  }
  col = mix(col, shallow, clamp(shore, 0.0, 1.0) * 0.72);
  col = mix(col, mix(uSkyHor, uSkyTop, 0.35), fres * 0.42);
  vec3 hvec = normalize(uSunDir + viewDir);
  float spec = pow(max(dot(n, hvec), 0.0), 110.0);
  float sp1 = sin(vWorld.x * 6.7 + uTime * 2.3) * sin(vWorld.z * 5.9 - uTime * 1.9);
  float sp2 = sin(vWorld.x * 11.3 - vWorld.z * 8.1 + uTime * 3.1);
  float glint = smoothstep(0.74, 0.96, sp1 * sp2) * (0.3 + 0.7 * crest);
  col += vec3(1.0, 0.96, 0.82) * (spec * 0.85 + glint * 0.5);
  float capN = sin(vWorld.x * 1.9 + uTime * 1.5 + 1.3 * sin(vWorld.z * 0.9)) * sin(vWorld.z * 2.3 - uTime * 1.2 + 1.1 * sin(vWorld.x * 0.8));
  float cap = smoothstep(0.5, 0.82, vH * 0.9 + 0.24 * capN);
  foam = max(foam, cap * 0.58);
  for (int i = 0; i < 3; i++) {
    vec4 r = uRings[i];
    if (r.w > 0.001) {
      float d = distance(vWorld.xz, r.xy);
      float streak = 0.72 + 0.28 * sin(vWorld.x * 3.1 + vWorld.z * 2.7 + uTime * 2.0);
      foam = max(foam, (1.0 - smoothstep(0.0, 0.95, abs(d - r.z))) * clamp(r.w, 0.0, 1.0) * 0.72 * streak);
      foam = max(foam, (1.0 - smoothstep(0.0, 0.42, abs(d - r.z + 0.85))) * clamp(r.w * 0.5, 0.0, 0.6) * streak);
    }
  }
  col = mix(col, vec3(0.96, 1.0, 1.0), clamp(foam, 0.0, 0.92));
  float dist = length(vWorld - uCam);
  float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
  col = mix(col, uFogColor, clamp(fog, 0.0, 0.92));
  outColor = vec4(col, 1.0);
}`;

const PC_SKY_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.999, 1.0); }`;
const PC_SKY_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uAspect;
out vec4 outColor;
void main() {
  float y = clamp(vUv.y, 0.0, 1.0);
  vec3 top = vec3(0.24, 0.58, 0.90);
  vec3 mid = vec3(0.54, 0.81, 0.96);
  vec3 hor = vec3(0.88, 0.96, 0.99);
  vec3 col = mix(hor, mid, smoothstep(0.0, 0.4, y));
  col = mix(col, top, smoothstep(0.36, 1.0, y));
  vec2 sp = vec2(0.24 * uAspect, 0.74);
  float d = distance(vec2(vUv.x * uAspect, vUv.y), sp);
  col += vec3(1.0, 0.9, 0.7) * (1.0 - smoothstep(0.0, 0.5, d)) * 0.3;
  outColor = vec4(col, 1.0);
}`;

const PC_PART_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aCenter;
layout(location=1) in vec2 aCorner;
layout(location=2) in vec4 aColor;
layout(location=3) in float aSize;
uniform mat4 uProj, uView;
out vec2 vUv; out vec4 vColor;
void main() {
  vec3 right = vec3(uView[0][0], uView[1][0], uView[2][0]);
  vec3 up = vec3(uView[0][1], uView[1][1], uView[2][1]);
  vec3 w = aCenter + (right * aCorner.x + up * aCorner.y) * aSize;
  vUv = aCorner; vColor = aColor;
  gl_Position = uProj * uView * vec4(w, 1.0);
}`;
const PC_PART_FS = `#version 300 es
precision highp float;
in vec2 vUv; in vec4 vColor;
out vec4 outColor;
void main() {
  float a = smoothstep(1.0, 0.2, length(vUv));
  outColor = vec4(vColor.rgb, vColor.a * a);
}`;

function pcCompile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(sh));
  return sh;
}
function pcLink(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  gl.attachShader(p, pcCompile(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(p, pcCompile(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  return p;
}

// ---------- renderer state ----------
const PC_MAX_PARTICLES = 340;
const PC_STACK_SLOTS = [
  [-0.27, 0.81, -1.92], [0.27, 0.81, -1.92], [-0.27, 0.81, -1.44], [0.27, 0.81, -1.44],
  [-0.27, 1.29, -1.92], [0.27, 1.29, -1.92], [-0.27, 1.29, -1.44], [0.27, 1.29, -1.44],
  [-0.27, 1.77, -1.92], [0.27, 1.77, -1.92], [0, 1.77, -1.44],
];
const PC_CRATE_TINT = {
  yellow: [0.98, 0.78, 0.2], bonus: [0.93, 0.3, 0.24], jump: [1.0, 0.8, 0.26],
};
const PC_SHORE = new Float32Array([
  18, -11, 6.5, 1.0,
  -22.6, -21.1, 2.7, 0.8,
  -15.4, -21.1, 2.9, 0.8,
  -20.0, -26.5, 3.0, 0.35,
]);

function pcCreateRenderer(gl, canvas, art, animSeed) {
  const R = {
    gl, canvas, W: 1, H: 1, dpr: 1, tris: 0, art: art === 'bob' ? 'bob' : 'classic', animT: 0, animSeed: animSeed || 20270101, artI: -1, artStart: 0, artEnd: 0, artGap: 0, artDur: 1, artPause: 0, artAmp: 1, artWave: 0, artCycles: 1, bobAnim: null,
    mView: new Float32Array(16), mProj: new Float32Array(16), mIdent: new Float32Array(16),
    mBoat: new Float32Array(16), mTmp: new Float32Array(16), mTmp2: new Float32Array(16),
    rings: new Float32Array(12), shore: PC_SHORE,
    camX: 0, camY: 12, camZ: 22, camTX: 0, camTY: 1, camTZ: 0, camReady: false,
    particles: new Array(PC_MAX_PARTICLES), pCount: 0, pCursor: 0,
    pData: new Float32Array(PC_MAX_PARTICLES * 6 * 10),
    prng: 1234567,
    seenPickup: 0, seenBank: 0, seenSplash: 0, lastTime: 0,
    wakeAcc: 0, sparkAcc: 0, frame: 0,
  };
  pcMatIdent(R.mIdent);
  for (let i = 0; i < PC_MAX_PARTICLES; i++) R.particles[i] = { life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s0: 1, grow: 0, r: 1, g: 1, b: 1, a: 1, grav: 0, drag: 0 };
  pcInitRenderer(R);
  return R;
}

function pcInitRenderer(R) {
  const gl = R.gl;
  R.progLit = pcLink(gl, PC_LIT_VS, PC_LIT_FS);
  R.progWater = pcLink(gl, PC_WATER_VS, PC_WATER_FS);
  R.progSky = pcLink(gl, PC_SKY_VS, PC_SKY_FS);
  R.progPart = pcLink(gl, PC_PART_VS, PC_PART_FS);
  const U = (p, names) => { const o = {}; for (const n of names) o[n] = gl.getUniformLocation(p, n); return o; };
  R.uLit = U(R.progLit, ['uProj', 'uView', 'uModel', 'uColor', 'uSunDir', 'uCam', 'uFogColor', 'uFogDensity', 'uTime', 'uGlowMul']);
  R.uWater = U(R.progWater, ['uProj', 'uView', 'uTime', 'uRings', 'uCam', 'uSunDir', 'uFogColor', 'uSkyTop', 'uSkyHor', 'uFogDensity', 'uShore']);
  R.uSky = U(R.progSky, ['uAspect']);
  R.uPart = U(R.progPart, ['uProj', 'uView']);

  const mk = (mb) => {
    const data = mb.d instanceof Float32Array ? mb.d : pcMBToArray(mb);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 40, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 40, 36);
    gl.bindVertexArray(null);
    return { vao, buf, count: data.length / 10, tris: data.length / 30 };
  };
  const world = R.art === 'bob' ? pcBuildBobWorldMesh() : pcBuildWorldMesh();
  const boat = R.art === 'bob' ? pcBuildBobBoatMesh() : pcBuildBoatMesh();
  const orca = R.art === 'bob' ? pcBuildBobOrcaMesh() : pcBuildOrcaMesh();
  const crate = R.art === 'bob' ? pcBuildBobCrateMesh() : pcBuildCrateMesh();
  R.meshWorld = mk(world);
  R.meshBoat = mk(boat);
  if (boat.anim) { R.bobAnim = boat.anim; R.bobAnim.buf = R.meshBoat.buf; }
  R.meshOrca = mk(orca);
  R.meshCrate = mk(crate);
  R.meshDiamond = mk((() => { const mb = pcMB(); pcMBDiamond(mb, 0.62, 0.95, [1, 1, 1], 1.2); return mb; })());
  R.meshRing = mk(pcMBRing(0.78, 1.0, 48));
  R.meshRingThin = mk(pcMBRing(0.94, 1.0, 44));
  R.tris = R.meshWorld.tris + R.meshBoat.tris + R.meshOrca.tris + R.meshCrate.tris + R.meshDiamond.tris + R.meshRing.tris + R.meshRingThin.tris;

  // water grid
  const NX = 52, NZ = 44, X0 = -50, X1 = 50, Z0 = -44, Z1 = 44;
  const wv = new Float32Array((NX + 1) * (NZ + 1) * 2);
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
    const k = (j * (NX + 1) + i) * 2;
    wv[k] = X0 + (X1 - X0) * (i / NX); wv[k + 1] = Z0 + (Z1 - Z0) * (j / NZ);
  }
  const wi = new Uint16Array(NX * NZ * 6);
  let q = 0;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
    wi[q++] = a; wi[q++] = c; wi[q++] = b; wi[q++] = b; wi[q++] = c; wi[q++] = d;
  }
  R.waterVao = gl.createVertexArray(); gl.bindVertexArray(R.waterVao);
  R.waterBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.waterBuf); gl.bufferData(gl.ARRAY_BUFFER, wv, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
  R.waterIdx = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, R.waterIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, wi, gl.STATIC_DRAW);
  R.waterCount = wi.length;
  R.tris += NX * NZ * 2;

  // sky fullscreen triangle
  R.skyVao = gl.createVertexArray(); gl.bindVertexArray(R.skyVao);
  R.skyBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.skyBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

  // particle batch (dynamic)
  R.partVao = gl.createVertexArray(); gl.bindVertexArray(R.partVao);
  R.partBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.partBuf);
  gl.bufferData(gl.ARRAY_BUFFER, R.pData.byteLength, gl.DYNAMIC_DRAW);
  const ps = 40;
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, ps, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, ps, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, ps, 20);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, ps, 36);
  gl.bindVertexArray(null);
  R.tris += 0;
  R.pCount = 0;
  for (let i = 0; i < PC_MAX_PARTICLES; i++) R.particles[i].life = 0;
  R.ready = true;
}

function pcResizeRenderer(R, w, h, dpr) {
  R.W = Math.max(1, w); R.H = Math.max(1, h); R.dpr = dpr;
  R.canvas.width = R.W; R.canvas.height = R.H;
  const gl = R.gl;
  gl.viewport(0, 0, R.W, R.H);
}

function pcResetVisual(R, sim) {
  R.camReady = false;
  R.seenPickup = 0; R.seenBank = 0; R.seenSplash = 0;
  R.lastTime = sim.time;
  R.wakeAcc = 0; R.sparkAcc = 0;
  for (let i = 0; i < PC_MAX_PARTICLES; i++) R.particles[i].life = 0;
  R.pCount = 0;
}

function pcRand(R) {
  R.prng = (R.prng * 1664525 + 1013904223) >>> 0;
  return R.prng / 4294967296;
}

function pcSpawnParticle(R, x, y, z, vx, vy, vz, life, s0, grow, r, g, b, a, grav, drag) {
  const p = R.particles[R.pCursor];
  R.pCursor = (R.pCursor + 1) % PC_MAX_PARTICLES;
  p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
  p.life = life; p.max = life; p.s0 = s0; p.grow = grow;
  p.r = r; p.g = g; p.b = b; p.a = a; p.grav = grav; p.drag = drag || 0;
}

function pcBurst(R, x, y, z, n, speed, up, life, s0, grow, r, g, b, a, grav) {
  for (let i = 0; i < n; i++) {
    const ang = pcRand(R) * Math.PI * 2, sp = speed * (0.35 + pcRand(R) * 0.65);
    pcSpawnParticle(R, x + Math.cos(ang) * 0.3, y + pcRand(R) * 0.2, z + Math.sin(ang) * 0.3,
      Math.cos(ang) * sp, up * (0.5 + pcRand(R) * 0.7), Math.sin(ang) * sp,
      life * (0.6 + pcRand(R) * 0.6), s0 * (0.7 + pcRand(R) * 0.6), grow, r, g, b, a, grav, 1.2);
  }
}

function pcConsumeEvents(R, sim) {
  for (const e of sim.pickupEvents) {
    if (e.id <= R.seenPickup) continue;
    R.seenPickup = e.id;
    const tint = PC_CRATE_TINT[e.kind] || PC_CRATE_TINT.yellow;
    pcBurst(R, e.x, 1.0, e.z, 14, 2.6, 4.2, 0.7, 0.25, 0.18, tint[0], tint[1], tint[2], 0.95, 6);
    pcBurst(R, e.x, 0.8, e.z, 7, 1.8, 3.0, 0.6, 0.24, 0.2, 1, 1, 1, 0.85, 5);
  }
  for (const e of sim.bankEvents) {
    if (e.id <= R.seenBank) continue;
    R.seenBank = e.id;
    const W = PC_WORLD;
    for (let i = 0; i < 34; i++) {
      const ang = pcRand(R) * Math.PI * 2, rr = pcRand(R) * W.bank.r;
      pcSpawnParticle(R, W.bank.x + Math.cos(ang) * rr, 0.8, W.bank.z + Math.sin(ang) * rr,
        Math.cos(ang) * 1.4, 5.5 + pcRand(R) * 4.5, Math.sin(ang) * 1.4,
        0.9 + pcRand(R) * 0.5, 0.34, 0.1, i % 3 ? 1.0 : 0.45, i % 3 ? 0.86 : 0.95, i % 3 ? 0.3 : 1.0, 1, 7, 0.6);
    }
    pcBurst(R, W.bank.x, 0.6, W.bank.z, 20, 4.2, 3.4, 0.8, 0.42, 0.6, 0.85, 0.98, 1.0, 0.85, 3);
  }
  for (const e of sim.splashEvents) {
    if (e.id <= R.seenSplash) continue;
    R.seenSplash = e.id;
    const wy = pcWaterHeight(e.x, e.z, sim.time);
    if (e.kind === 'orca') {
      pcBurst(R, e.x, wy + 0.2, e.z, 30, 5.5, 6.5, 1.0, 0.42, 0.7, 1, 1, 1, 0.95, 8);
      pcBurst(R, e.x, wy + 0.2, e.z, 16, 3.0, 5.0, 1.1, 0.5, 0.8, 0.75, 0.95, 1.0, 0.8, 6);
    } else if (e.kind === 'land') {
      pcBurst(R, e.x, wy + 0.15, e.z, 26, 5.2, 5.6, 0.85, 0.4, 0.65, 1, 1, 1, 0.95, 8);
      pcBurst(R, e.x, wy + 0.15, e.z, 10, 3.2, 3.6, 0.9, 0.5, 0.8, 0.8, 0.96, 1.0, 0.8, 5);
    } else if (e.kind === 'launch') {
      pcBurst(R, e.x, wy + 0.4, e.z, 12, 2.6, 3.2, 0.6, 0.34, 0.5, 1, 1, 1, 0.9, 6);
    } else if (e.kind === 'waveBoat') {
      pcBurst(R, e.x, wy + 0.3, e.z, 20, 4.0, 4.6, 0.8, 0.4, 0.6, 0.92, 0.99, 1.0, 0.9, 7);
    } else if (e.kind === 'bank') {
      pcBurst(R, e.x, wy + 0.5, e.z, 16, 3.4, 5.0, 0.8, 0.34, 0.4, 1.0, 0.86, 0.32, 0.95, 6);
    } else if (e.kind === 'telegraph') {
      pcBurst(R, e.x, wy + 0.15, e.z, 10, 1.8, 1.6, 0.7, 0.3, 0.5, 0.6, 0.95, 1.0, 0.75, 2);
    }
  }
}

function pcSpawnWake(R, sim, dt) {
  const b = sim.boat, W = PC_WORLD;
  if (sim.status !== 'running' || dt <= 0) return;
  const spd = Math.abs(b.speed);
  if (!b.air && !b.onRamp && spd > 1.0) {
    R.wakeAcc += dt * spd * 2.1;
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    const rx = Math.cos(b.heading), rz = -Math.sin(b.heading);
    while (R.wakeAcc >= 1) {
      R.wakeAcc -= 1;
      const side = (pcRand(R) - 0.5) * 1.5;
      const bx = b.x - fx * (1.9 + pcRand(R) * 0.5) + rx * side;
      const bz = b.z - fz * (1.9 + pcRand(R) * 0.5) + rz * side;
      const wy = pcWaterHeight(bx, bz, sim.time);
      const boost = sim.boost.active ? 1.35 : 1;
      pcSpawnParticle(R, bx, wy + 0.14, bz, -fx * 0.8 + rx * side * 0.8, 0.25, -fz * 0.8 + rz * side * 0.8,
        0.7 + pcRand(R) * 0.35, 0.22 * boost, 0.36, 1, 1, 1, 0.46, 0, 1.5);
    }
    if (sim.boost.active) {
      R.sparkAcc += dt * 26;
      while (R.sparkAcc >= 1) {
        R.sparkAcc -= 1;
        const side = (pcRand(R) - 0.5) * 1.5;
        const bx = b.x + fx * 2.1 + rx * side, bz = b.z + fz * 2.1 + rz * side;
        const wy = pcWaterHeight(bx, bz, sim.time);
        pcSpawnParticle(R, bx, wy + 0.3, bz, fx * 1.2 + (pcRand(R) - 0.5) * 1.4, 2.2 + pcRand(R) * 1.4, fz * 1.2 + (pcRand(R) - 0.5) * 1.4,
          0.5, 0.26, 0.35, 1, 1, 1, 0.85, 7, 0.5);
      }
    }
  } else { R.wakeAcc = 0; R.sparkAcc = 0; }
  // drifting foam where the hull sits (idle shimmer)
  if (!b.air && spd <= 1.0) {
    R.sparkAcc += dt * 3;
    while (R.sparkAcc >= 1) {
      R.sparkAcc -= 1;
      const ang = pcRand(R) * Math.PI * 2;
      const bx = b.x + Math.cos(ang) * 1.7, bz = b.z + Math.sin(ang) * 1.1;
      pcSpawnParticle(R, bx, pcWaterHeight(bx, bz, sim.time) + 0.12, bz, Math.cos(ang) * 0.3, 0.1, Math.sin(ang) * 0.3,
        0.7, 0.26, 0.5, 1, 1, 1, 0.45, 0, 1);
    }
  }
  void W;
}

function pcUpdateParticles(R, dt) {
  const P = R.particles;
  for (let i = 0; i < PC_MAX_PARTICLES; i++) {
    const p = P[i];
    if (p.life <= 0) continue;
    p.life -= dt;
    if (p.life <= 0) { p.life = 0; continue; }
    p.vy -= p.grav * dt;
    if (p.drag > 0) { const d = Math.exp(-p.drag * dt); p.vx *= d; p.vz *= d; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (p.y < -0.2 && p.grav > 0) { p.life = 0; }
  }
  // Pack live particles into the interleaved vertex buffer (6 verts per billboard quad).
  const d = R.pData;
  let off = 0, count = 0;
  const corners = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
  for (let i = 0; i < PC_MAX_PARTICLES; i++) {
    const p = P[i];
    if (p.life <= 0) continue;
    const k = p.life / p.max;
    const size = p.s0 + p.grow * (1 - k);
    const alpha = p.a * Math.min(1, k * 2.2) * (0.35 + 0.65 * k);
    for (let c = 0; c < 6; c++) {
      d[off++] = p.x; d[off++] = p.y; d[off++] = p.z;
      d[off++] = corners[c * 2]; d[off++] = corners[c * 2 + 1];
      d[off++] = p.r; d[off++] = p.g; d[off++] = p.b; d[off++] = alpha;
      d[off++] = size;
    }
    count++;
  }
  R.pCount = count;
}

function pcUpdateCamera(R, sim, dt, snap) {
  const b = sim.boat, W = PC_WORLD;
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  const aspect = R.W / R.H;
  let dist = 13.4, height = 7.8, ahead = 3.0, tyOff = 2.4, fov = 50 * Math.PI / 180;
  if (aspect < 0.85) { dist = 15.0; height = 10.0; ahead = 2.8; tyOff = 2.8; fov = 60 * Math.PI / 180; }
  else if (aspect < 1.25) { dist = 14.2; height = 9.6; ahead = 2.7; tyOff = 2.4; fov = 53 * Math.PI / 180; }
  else if (aspect > 2.0) { dist = 13.4; height = 7.4; ahead = 3.2; tyOff = 2.5; fov = 52 * Math.PI / 180; }
  let dx = b.x - fx * dist, dz = b.z - fz * dist;
  dx = pcClamp(dx, -33, 33); dz = pcClamp(dz, -30, 30);
  let dy = b.y + height;
  const wy = pcWaterHeight(dx, dz, sim.time);
  if (dy < wy + 2.6) dy = wy + 2.6;
  const tx = b.x + fx * ahead, tz = b.z + fz * ahead, ty = b.y + tyOff;
  if (!R.camReady || snap) {
    R.camX = dx; R.camY = dy; R.camZ = dz; R.camTX = tx; R.camTY = ty; R.camTZ = tz; R.camReady = true;
  } else {
    const k = 1 - Math.exp(-4.4 * dt);
    R.camX += (dx - R.camX) * k; R.camY += (dy - R.camY) * k; R.camZ += (dz - R.camZ) * k;
    R.camTX += (tx - R.camTX) * k; R.camTY += (ty - R.camTY) * k; R.camTZ += (tz - R.camTZ) * k;
  }
  const cwy = pcWaterHeight(R.camX, R.camZ, sim.time);
  if (R.camY < cwy + 2.4) R.camY = cwy + 2.4;
  R.fov = fov;
  void W;
}

function pcDrawMesh(R, mesh, model, cr, cg, cb, glowMul) {
  const gl = R.gl, u = R.uLit;
  gl.bindVertexArray(mesh.vao);
  gl.uniformMatrix4fv(u.uModel, false, model);
  gl.uniform3f(u.uColor, cr, cg, cb);
  gl.uniform1f(u.uGlowMul, glowMul === undefined ? 1 : glowMul);
  gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
}

function pcDrawRing(R, x, y, z, radius, cr, cg, cb, glow, thin) {
  pcMatCompose(R.mTmp, x, y, z, 0, 0, 0, radius, 1, radius);
  pcDrawMesh(R, thin ? R.meshRingThin : R.meshRing, R.mTmp, cr, cg, cb, glow);
}

function pcDrawFrame(R, sim, dt) {
  const gl = R.gl, W = PC_WORLD, O = W.orca, b = sim.boat, time = sim.time;
  if (!R.ready || gl.isContextLost()) return;
  dt = Math.max(0, Math.min(0.05, dt || 0));
  R.animT = (R.animT || 0) + dt;
  R.frame++;
  if (sim.time < R.lastTime - 0.5) pcResetVisual(R, sim);
  R.lastTime = sim.time;

  const snapCam = !R.camReady || R.frame < 3;
  pcUpdateCamera(R, sim, dt, snapCam);
  pcMatPerspective(R.mProj, R.fov, R.W / R.H, 0.3, 230);
  pcMatLookAt(R.mView, R.camX, R.camY, R.camZ, R.camTX, R.camTY, R.camTZ);

  pcConsumeEvents(R, sim);
  pcSpawnWake(R, sim, dt);
  pcUpdateParticles(R, dt);

  const sunX = 0.42, sunY = 0.8, sunZ = 0.42;
  const sunL = Math.hypot(sunX, sunY, sunZ);
  const sdx = sunX / sunL, sdy = sunY / sunL, sdz = sunZ / sunL;
  const fogR = 0.80, fogG = 0.91, fogB = 0.96;

  gl.viewport(0, 0, R.W, R.H);
  gl.clearColor(fogR, fogG, fogB, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);
  gl.disable(gl.BLEND);

  // Sky
  gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE);
  gl.useProgram(R.progSky);
  gl.uniform1f(R.uSky.uAspect, R.W / R.H);
  gl.bindVertexArray(R.skyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.enable(gl.CULL_FACE);

  // Lit program setup
  gl.useProgram(R.progLit);
  const u = R.uLit;
  gl.uniformMatrix4fv(u.uProj, false, R.mProj);
  gl.uniformMatrix4fv(u.uView, false, R.mView);
  gl.uniform3f(u.uSunDir, sdx, sdy, sdz);
  gl.uniform3f(u.uCam, R.camX, R.camY, R.camZ);
  gl.uniform3f(u.uFogColor, fogR, fogG, fogB);
  gl.uniform1f(u.uFogDensity, 0.0072);
  gl.uniform1f(u.uTime, time);

  // Static world
  pcDrawMesh(R, R.meshWorld, R.mIdent, 1, 1, 1, 1);

  // Boat + teddy
  pcUpdateBobAnim(R);
  pcMatCompose(R.mBoat, b.x, b.y, b.z, b.heading, b.pitch, b.roll, 1, 1, 1);
  pcDrawMesh(R, R.meshBoat, R.mBoat, 1, 1, 1, 1);

  // Carried cargo stack on deck
  const nCarried = sim.carried.length;
  for (let i = 0; i < nCarried && i < PC_STACK_SLOTS.length; i++) {
    const slot = PC_STACK_SLOTS[i];
    const c = sim.crates[sim.carried[i]];
    const tint = PC_CRATE_TINT[c.kind] || PC_CRATE_TINT.yellow;
    pcMatCompose(R.mTmp, slot[0], slot[1], slot[2], 0, 0, 0, 0.32, 0.32, 0.32);
    pcMatMul(R.mTmp2, R.mBoat, R.mTmp);
    pcDrawMesh(R, R.meshCrate, R.mTmp2, tint[0], tint[1], tint[2], 1.4);
  }

  // Floating crates
  for (let i = 0; i < sim.crates.length; i++) {
    const c = sim.crates[i];
    if (c.collected) continue;
    const tint = PC_CRATE_TINT[c.kind] || PC_CRATE_TINT.yellow;
    if (c.air) {
      const wy = pcWaterHeight(c.x, c.z, time);
      const bob = Math.sin(time * 2.2 + c.id) * 0.2;
      pcMatCompose(R.mTmp, c.x, c.y + wy * 0.5 + bob, c.z, time * 1.5, 0.18, 0.12, 0.84, 0.84, 0.84);
      pcDrawMesh(R, R.meshCrate, R.mTmp, tint[0], tint[1], tint[2], 2.6);
    } else {
      const wy = pcWaterHeight(c.x, c.z, time);
      const tilt = Math.sin(time * 1.6 + c.id * 1.3) * 0.1;
      pcMatCompose(R.mTmp, c.x, wy + 0.42 + Math.sin(time * 2.0 + c.id) * 0.07, c.z, time * 0.35 + c.id, tilt, Math.cos(time * 1.4 + c.id) * 0.08, 0.9, 0.9, 0.9);
      pcDrawMesh(R, R.meshCrate, R.mTmp, tint[0], tint[1], tint[2], c.kind === 'bonus' ? 1.9 : 1.15);
    }
  }

  // Orca leaping out of the water
  const oa = sim.orcaActive;
  if (oa && time >= oa.surfaceAt && time <= oa.surfaceAt + O.leapTime) {
    const p = pcClamp((time - oa.surfaceAt) / O.leapTime, 0, 1);
    const yOff = -3.3 + 5.8 * (1 - (2 * p - 1) * (2 * p - 1));
    const yaw = Math.atan2(b.x - oa.x, b.z - oa.z);
    const pitch = Math.cos(p * Math.PI) * 0.85;
    const roll = Math.sin(p * Math.PI * 2) * 0.12;
    const wy = pcWaterHeight(oa.x, oa.z, time);
    pcMatCompose(R.mTmp, oa.x, wy + yOff, oa.z, yaw, pitch, roll, 1.25, 1.25, 1.25);
    pcDrawMesh(R, R.meshOrca, R.mTmp, 1, 1, 1, 1);
  }

  // ---- Water ----
  const rings = R.rings;
  rings.fill(0);
  let ri = 0;
  for (let i = 0; i < sim.orcaEvents.length && ri < 3; i++) {
    const e = sim.orcaEvents[i];
    if (time >= e.surfaceAt && time < e.fadeAt) {
      const age = time - e.surfaceAt;
      const fade = 1 - age / O.waveLife;
      const rad = Math.min(O.waveMaxRadius, age * O.waveSpeed);
      rings[ri * 4] = e.x; rings[ri * 4 + 1] = e.z; rings[ri * 4 + 2] = rad; rings[ri * 4 + 3] = 0.95 * fade;
      ri++;
    }
  }
  gl.useProgram(R.progWater);
  const uw = R.uWater;
  gl.uniformMatrix4fv(uw.uProj, false, R.mProj);
  gl.uniformMatrix4fv(uw.uView, false, R.mView);
  gl.uniform1f(uw.uTime, time);
  gl.uniform4fv(uw.uRings, rings);
  gl.uniform3f(uw.uCam, R.camX, R.camY, R.camZ);
  gl.uniform3f(uw.uSunDir, sdx, sdy, sdz);
  gl.uniform3f(uw.uFogColor, fogR, fogG, fogB);
  gl.uniform3f(uw.uSkyTop, 0.24, 0.58, 0.90);
  gl.uniform3f(uw.uSkyHor, 0.88, 0.96, 0.99);
  gl.uniform1f(uw.uFogDensity, 0.0072);
  gl.uniform4fv(uw.uShore, R.shore);
  gl.bindVertexArray(R.waterVao);
  gl.drawElements(gl.TRIANGLES, R.waterCount, gl.UNSIGNED_SHORT, 0);

  // ---- Glowing decals on the water (rings, bank ring, telegraph markers) ----
  gl.useProgram(R.progLit);
  gl.uniformMatrix4fv(u.uProj, false, R.mProj);
  gl.uniformMatrix4fv(u.uView, false, R.mView);
  gl.uniform3f(u.uSunDir, sdx, sdy, sdz);
  gl.uniform3f(u.uCam, R.camX, R.camY, R.camZ);
  gl.uniform3f(u.uFogColor, fogR, fogG, fogB);
  gl.uniform1f(u.uFogDensity, 0.0072);
  gl.uniform1f(u.uTime, time);

  // Bank ring (lighthouse bank)
  const bank = W.bank;
  const carrying = sim.carried.length > 0;
  const pulse = 0.5 + 0.5 * Math.sin(time * (carrying ? 6.0 : 3.2));
  const bankWy = pcWaterHeight(bank.x, bank.z, time);
  const bankY = bankWy + 0.82;
  pcDrawRing(R, bank.x, bankY, bank.z, bank.r, 0.26, 0.9, 1.0, (1.25 + 0.55 * pulse) * (carrying ? 1.3 : 0.95), false);
  pcDrawRing(R, bank.x, bankY + 0.03, bank.z, bank.r * 0.88, 0.88, 1.0, 1.0, 0.8 + 0.5 * (1 - pulse), true);
  pcDrawRing(R, bank.x, bankY + 0.02, bank.z, bank.r * 0.55, 0.3, 0.9, 1.0, 0.5 + 0.3 * pulse, true);
  for (let i = 0; i < 4; i++) {
    const a = time * 0.75 + i * Math.PI / 2;
    const ox = bank.x + Math.cos(a) * bank.r, oz = bank.z + Math.sin(a) * bank.r;
    const oy = pcWaterHeight(ox, oz, time) + 1.25 + Math.sin(time * 2.2 + i * 1.7) * 0.22;
    pcMatCompose(R.mTmp, ox, oy, oz, time * 1.4 + i, 0, 0, 0.3, 0.3, 0.3);
    pcDrawMesh(R, R.meshDiamond, R.mTmp, 1.0, 0.84, 0.32, 1.7);
  }
  {
    const wy = pcWaterHeight(bank.x, bank.z, time);
    pcMatCompose(R.mTmp, bank.x, wy + 2.6 + Math.sin(time * 2.0) * 0.22, bank.z, time * 1.2, 0, 0, carrying ? 0.62 : 0.44, carrying ? 0.62 : 0.44, carrying ? 0.62 : 0.44);
    pcDrawMesh(R, R.meshDiamond, R.mTmp, carrying ? 1.0 : 0.42, carrying ? 0.86 : 0.94, carrying ? 0.34 : 1.0, 1.9);
  }

  // Jump crate target ring under the arc
  const jc = sim.crates[10];
  if (jc && !jc.collected) {
    const jr = 1.8 + 0.18 * Math.sin(time * 3.1);
    pcDrawRing(R, jc.x, pcWaterHeight(jc.x, jc.z, time) + 0.72, jc.z, jr, 1.0, 0.8, 0.3, 1.15 + 0.4 * Math.sin(time * 3.1), false);
  }

  // Orca telegraph + wave rings
  for (let i = 0; i < sim.orcaEvents.length; i++) {
    const e = sim.orcaEvents[i];
    if (time >= e.telegraphAt && time < e.surfaceAt) {
      const age = time - e.telegraphAt;
      const remain = e.surfaceAt - time;
      const wy = pcWaterHeight(e.x, e.z, time);
      const hot = remain < 1.0;
      const cr = hot ? 1.0 : 0.45, cg = hot ? 0.78 : 0.95, cb = hot ? 0.3 : 1.0;
      const dy = wy + 0.78;
      pcDrawRing(R, e.x, dy, e.z, 2.0 + 0.25 * Math.sin(time * 7), cr, cg, cb, 1.35, false);
      for (let k = 0; k < 2; k++) {
        const rr = 0.8 + ((age * 1.7 + k * 1.9) % 4.0);
        pcDrawRing(R, e.x, dy + 0.02, e.z, rr, cr, cg, cb, 1.25 * (1 - rr / 5.4), true);
      }
      const my = wy + 2.45 + Math.sin(time * 4.2) * 0.25;
      pcMatCompose(R.mTmp, e.x, my, e.z, time * 2.2, 0, 0, 0.55, 0.55, 0.55);
      pcDrawMesh(R, R.meshDiamond, R.mTmp, cr, cg, cb, 2.0);
    }
    if (time >= e.surfaceAt && time < e.fadeAt) {
      const age = time - e.surfaceAt;
      const fade = 1 - age / O.waveLife;
      const rad = Math.min(O.waveMaxRadius, age * O.waveSpeed);
      if (rad > 0.3) {
        const dy = pcWaterHeight(e.x, e.z, time) + 0.78;
        pcDrawRing(R, e.x, dy, e.z, rad, 0.82, 0.98, 1.0, 1.25 * fade + 0.15, true);
        pcDrawRing(R, e.x, dy + 0.02, e.z, rad * 0.955, 0.65, 0.94, 1.0, 0.6 * fade, true);
      }
    }
  }

  // ---- Particles ----
  if (R.pCount > 0) {
    gl.useProgram(R.progPart);
    gl.uniformMatrix4fv(R.uPart.uProj, false, R.mProj);
    gl.uniformMatrix4fv(R.uPart.uView, false, R.mView);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(R.partVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.partBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, R.pData, 0, R.pCount * 60);
    gl.drawArrays(gl.TRIANGLES, 0, R.pCount * 6);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
  }
  gl.bindVertexArray(null);
}

function pcProbePixels(R, sim) {
  if (!R.ready || R.gl.isContextLost()) return { ok: false, reason: 'no-context' };
  pcDrawFrame(R, sim, 0);
  const gl = R.gl, w = R.W, h = R.H;
  const buf = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 6000)));
  let n = 0, nonBlank = 0, sum = 0;
  const buckets = new Set();
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const r = buf[i], g = buf[i + 1], b = buf[i + 2];
      n++;
      sum += (r + g + b) / 3;
      if (r + g + b > 30) nonBlank++;
      buckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
  }
  return {
    ok: true, width: w, height: h, sampled: n,
    nonBlank: +(nonBlank / n).toFixed(4),
    distinctColors: buckets.size,
    mean: +(sum / n).toFixed(2),
    tris: R.tris,
  };
}

// HUD sync (DOM overlay text). Caches last values to avoid layout work each frame.
function pcUpdateHud(st, els) {
  const c = els._cache || (els._cache = {});
  const score = st.banked;
  const totalValue = st.totalValue || 0;
  const totalCrates = st.totalCrates || st.crates.length;
  const bankedCrates = st.bankedCrates || 0;
  const scoreText = score + '/' + totalValue;
  const cargo = st.carried.length;
  const secs = Math.max(0, Math.ceil(st.remaining - 1e-6));
  const timer = Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
  const meter = Math.round(st.boost.meter);
  const cargoLabel = cargo > 0 ? 'Unbanked' : 'Cargo';
  let hint;
  if (st.status === 'won') hint = 'Victory — all ' + totalCrates + ' crates banked!';
  else if (cargo > 0) hint = 'Unbanked: ' + cargo + (cargo === 1 ? ' crate' : ' crates') + ' — bank at the ring! · Banked ' + bankedCrates + '/' + totalCrates;
  else hint = 'Banked ' + bankedCrates + '/' + totalCrates + ' crates · ' + score + '/' + totalValue + ' pts — bank all ' + totalCrates + ' to win';
  if (c.score !== scoreText) { c.score = scoreText; els.score.textContent = scoreText; }
  if (c.cargo !== cargo) {
    c.cargo = cargo; els.cargo.textContent = String(cargo);
    els.cargo.parentNode.classList.toggle('has-cargo', cargo > 0);
    if (els.cargoLabel) els.cargoLabel.textContent = cargoLabel;
  }
  if (c.hint !== hint) { c.hint = hint; if (els.hint) els.hint.textContent = hint; }
  if (c.timer !== timer) { c.timer = timer; els.timer.textContent = timer; els.timer.parentNode.classList.toggle('low', st.remaining <= 10.05); }
  if (c.meter !== meter) { c.meter = meter; els.boostFill.style.transform = 'scaleX(' + (meter / 100).toFixed(3) + ')'; els.boostBtn.classList.toggle('low', meter < 12); els.boostMeter.classList.toggle('low', meter < 12); els.boostMeter.classList.toggle('active', st.boost.active); }
  if (c.active !== st.boost.active) { c.active = st.boost.active; els.boostBtn.classList.toggle('active', st.boost.active); els.boostMeter.classList.toggle('active', st.boost.active); }
}
