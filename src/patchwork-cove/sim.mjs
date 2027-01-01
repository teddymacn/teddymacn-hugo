// sim.mjs — pure deterministic fixed-step (1/60 s) simulation for Patchwork Cove: Teddy's Tide Run.
// No DOM, no WebGL, no timers, no Math.random. Everything derives from the seed and the input.

const PC_DT = 1 / 60;
const PC_DURATION = 60;
const PC_DEFAULT_SEED = 20270101;
const PC_CRATE_IDS = { YELLOW: 9, WATER_BONUS_ID: 9, JUMP_BONUS_ID: 10 };

const PC_WORLD = {
  duration: PC_DURATION,
  dt: PC_DT,
  bounds: { minX: -27, maxX: 27, minZ: -21, maxZ: 21 },
  start: { x: 0, z: 9.5, heading: Math.PI },
  boatRadius: 1.05,
  island: { x: 18, z: -11, r: 6.0 },
  bank: { x: 10.7, z: -4.1, r: 3.4 },
  dock: { minX: -25.5, maxX: -12.5, minZ: -24, maxZ: -18.7 },
  ramp: {
    x: -7.5, z: -1.5,
    dx: 0.94 / Math.hypot(0.94, 0.34),
    dz: 0.34 / Math.hypot(0.94, 0.34),
    halfLen: 2.6, halfWidth: 1.6, height: 1.15,
    jumpAhead: 5.2, jumpHeight: 3.15,
  },
  rocks: [
    { x: -22.5, z: 11.5, r: 1.7 },
    { x: 22.5, z: 13.0, r: 1.6 },
    { x: -3.5, z: -16.5, r: 1.5 },
  ],
  crates: { yellow: 9, yellowValue: 10, bonusValue: 25 },
  boat: {
    maxSpeed: 8.6, boostMult: 1.62, reverseSpeed: 4.2,
    accel: 17, boostAccel: 27, drag: 1.15, coastDrag: 1.75,
    grip: 4.8, turnRate: 1.62,
    boostDrain: 30, boostRegen: 16,
    gravity: 14.5, launchVy: 7.4, launchMinForward: 3.2,
  },
  orca: {
    firstMin: 9.0, firstMax: 11.0, intervalMin: 10, intervalMax: 14,
    telegraph: 2.6, waveSpeed: 10, waveMaxRadius: 28, waveLife: 2.8,
    wobbleTime: 1.6, liftImpulse: 5.2, push: 2.8, leapTime: 2.5,
  },
  pickup: { waterRadius: 2.05, airRadius: 2.55, airHeight: 2.3 },
};

const PC_FALLBACK_SPOTS = [
  [-16, 6], [-10, 12], [6, 14], [14, 8], [-18, -8],
  [4, -12], [16, 2], [-4, 4], [20, 17], [12, -14],
];

function pcClamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function pcMakeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Shared water height function (must match the GLSL water shader exactly).
function pcWaterHeight(x, z, t) {
  return (
    0.28 * Math.sin(x * 0.32 + t * 1.35) +
    0.22 * Math.sin(z * 0.41 - t * 1.1) +
    0.14 * Math.sin((x + z) * 0.55 + t * 1.9) +
    0.05 * Math.sin(x * 0.9 - z * 0.7 + t * 2.6)
  );
}

function pcPushEvent(arr, ev, max) {
  arr.push(ev);
  if (arr.length > max) arr.shift();
}

function pcRampCoords(W, x, z) {
  const r = W.ramp;
  const rx = x - r.x, rz = z - r.z;
  return { along: rx * r.dx + rz * r.dz, side: -rx * r.dz + rz * r.dx };
}

function pcCanSpawn(W, x, z, placed, minDist) {
  if (x < -24.5 || x > 24.5 || z < -18.5 || z > 18.5) return false;
  if (Math.hypot(x - W.island.x, z - W.island.z) < 10.4) return false;
  if (Math.hypot(x - W.bank.x, z - W.bank.z) < W.bank.r + 2.0) return false;
  const d = W.dock;
  if (x > d.minX - 2 && x < d.maxX + 2 && z > d.minZ - 2 && z < d.maxZ + 2) return false;
  const rc = pcRampCoords(W, x, z);
  if (Math.abs(rc.along) < W.ramp.halfLen + 3.4 && Math.abs(rc.side) < W.ramp.halfWidth + 3.0) return false;
  for (const k of W.rocks) if (Math.hypot(x - k.x, z - k.z) < k.r + 2.4) return false;
  if (Math.hypot(x - W.start.x, z - W.start.z) < 5.5) return false;
  for (const c of placed) if (Math.hypot(x - c.x, z - c.z) < minDist) return false;
  return true;
}

function pcCarriedValue(s) {
  let v = 0;
  for (const id of s.carried) v += s.crates[id].value;
  return v;
}

// Objective / win predicate: collect ALL crates and bank ALL of their value before the bell.
// Targets are derived from the live crate list (never hard-coded thresholds).
function pcObjective(s) {
  let totalValue = 0, collected = 0, collectedValue = 0;
  for (const c of s.crates) {
    totalValue += c.value;
    if (c.collected) { collected++; collectedValue += c.value; }
  }
  const totalCrates = s.crates.length;
  const bankedCrates = s.bankedCrates || 0;
  const carriedCrates = s.carried.length;
  const carriedValue = pcCarriedValue(s);
  const allCollected = totalCrates > 0 && collected === totalCrates;
  const allBanked = allCollected && carriedCrates === 0 && bankedCrates === totalCrates && s.banked === totalValue;
  return {
    totalCrates, totalValue, collected, collectedValue,
    bankedCrates, bankedValue: s.banked,
    carriedCrates, carriedValue,
    remainingCrates: totalCrates - collected,
    allCollected, allBanked,
  };
}

function pcCheckVictory(s) {
  if (s.status !== 'running') return false;
  if (s.carried.length !== 0) return false;
  const totalCrates = s.crates.length;
  if (totalCrates === 0) return false;
  let totalValue = 0, collected = 0;
  for (const c of s.crates) {
    totalValue += c.value;
    if (c.collected) collected++;
    else return false;
  }
  return collected === totalCrates && s.banked === totalValue && (s.bankedCrates || 0) === totalCrates;
}

function pcResetSim(s, seed) {
  const W = PC_WORLD;
  const n = Number(seed);
  const sd = (seed === undefined || seed === null || seed === '' || !isFinite(n)) ? PC_DEFAULT_SEED : (n >>> 0);
  s.seed = sd;
  s.rng = pcMakeRng((sd ^ 0x9e3779b9) >>> 0);
  const rng = s.rng;
  s.status = 'ready';
  s.time = 0;
  s.elapsed = 0;
  s.remaining = PC_DURATION;
  s.banked = 0;
  s.bankedCrates = 0;
  s.score = 0;
  s.carried = [];
  s.lostIds = [];
  s.lostCount = 0;
  s.lostValue = 0;
  s.bankCount = 0;
  s.rampJumps = 0;
  s.orcaSurfaced = 0;
  s.orcaReached = 0;
  s.boostUsed = 0;
  s.evId = 0;
  s.pickupEvents = [];
  s.bankEvents = [];
  s.splashEvents = [];
  s.orcaEvents = [];
  s.orcaActive = null;
  s.endedAt = -1;
  s.winAt = -1;
  s.totalCrates = 0;
  s.totalValue = 0;

  // Crates: 9 yellow + 1 seeded water bonus + 1 fixed ramp-jump bonus.
  s.crates = [];
  const placed = [];
  const total = W.crates.yellow + 1;
  for (let i = 0; i < total; i++) {
    const isBonus = i === W.crates.yellow;
    let x = 0, z = 0, ok = false;
    for (let t = 0; t < 300 && !ok; t++) {
      x = -24 + rng() * 48;
      z = -18 + rng() * 36;
      ok = pcCanSpawn(W, x, z, placed, isBonus ? 6.2 : 5.2);
    }
    if (!ok) {
      const fb = PC_FALLBACK_SPOTS[i % PC_FALLBACK_SPOTS.length];
      x = fb[0]; z = fb[1];
    }
    const c = {
      id: i, kind: isBonus ? 'bonus' : 'yellow',
      value: isBonus ? W.crates.bonusValue : W.crates.yellowValue,
      x, z, y: 0, air: false, collected: false, collectedAt: -1,
    };
    s.crates.push(c);
    placed.push(c);
  }
  const r = W.ramp;
  s.crates.push({
    id: PC_CRATE_IDS.JUMP_BONUS_ID, kind: 'jump', value: W.crates.bonusValue,
    x: r.x + r.dx * (r.halfLen + r.jumpAhead), z: r.z + r.dz * (r.halfLen + r.jumpAhead),
    y: r.jumpHeight, air: true, collected: false, collectedAt: -1,
  });
  s.totalCrates = s.crates.length;
  for (const c of s.crates) s.totalValue += c.value;

  s.boat = {
    x: W.start.x, z: W.start.z, y: 0, heading: W.start.heading,
    vx: 0, vz: 0, speed: 0, air: false, airY: 0, vy: 0,
    lift: 0, liftVel: 0, wobble: 0, bob: 0, pitch: 0, roll: 0,
    onRamp: false, rampCooldown: 0,
  };
  s.boost = { meter: 100, active: false };
  s.input = { x: 0, y: 0, boost: false };
  s.nextOrcaAt = W.orca.firstMin + rng() * (W.orca.firstMax - W.orca.firstMin);
  pcUpdatePose(s, false, 0, 0);
  return s;
}

function pcCreateSim(seed) {
  return pcResetSim({}, seed);
}

function pcSetInput(s, o) {
  if (!o) return s.input;
  if (s.status === 'won' || s.status === 'ended') return s.input;
  if (o.x !== undefined) s.input.x = pcClamp(+o.x || 0, -1, 1);
  if (o.y !== undefined) s.input.y = pcClamp(+o.y || 0, -1, 1);
  if (o.boost !== undefined) s.input.boost = !!o.boost;
  return s.input;
}

function pcUpdatePose(s, boosting, steer, vf) {
  const b = s.boat;
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  const rx = Math.cos(b.heading), rz = -Math.sin(b.heading);
  const wh = pcWaterHeight(b.x, b.z, s.time);
  const hF = pcWaterHeight(b.x + fx * 1.1, b.z + fz * 1.1, s.time);
  const hB = pcWaterHeight(b.x - fx * 1.1, b.z - fz * 1.1, s.time);
  const hR = pcWaterHeight(b.x + rx * 0.9, b.z + rz * 0.9, s.time);
  const hL = pcWaterHeight(b.x - rx * 0.9, b.z - rz * 0.9, s.time);
  const wob = b.wobble > 0 ? b.wobble / PC_WORLD.orca.wobbleTime : 0;
  const spd = Math.min(1, Math.abs(vf) / 6);
  let pitch, roll;
  if (b.air) {
    pitch = pcClamp(b.vy * 0.042, -0.38, 0.38);
    roll = Math.sin(s.time * 4.5) * 0.05;
  } else if (b.onRamp) {
    pitch = 0.24;
    roll = 0;
  } else {
    pitch = Math.atan2(hF - hB, 2.2) * 0.85 + pcClamp(vf * 0.011, -0.1, 0.12) + (boosting ? 0.055 : 0);
    roll = -Math.atan2(hR - hL, 1.8) * 0.8 + steer * 0.15 * spd + Math.sin(s.time * 9.5 + 1.3) * 0.22 * wob;
  }
  b.bob = wh;
  b.y = wh + b.lift + b.airY;
  b.pitch = pitch;
  b.roll = roll;
}

function pcSpawnOrca(s) {
  const W = PC_WORLD, O = W.orca, rng = s.rng, b = s.boat;
  let bx = 0, bz = 0, ok = false;
  for (let t = 0; t < 48 && !ok; t++) {
    const ang = rng() * Math.PI * 2;
    const rad = 6.5 + rng() * 11.5;
    const x = Math.cos(ang) * rad * 1.25;
    const z = Math.sin(ang) * rad * 0.82;
    if (x < -22 || x > 22 || z < -16 || z > 16) continue;
    if (Math.hypot(x - W.island.x, z - W.island.z) < 12) continue;
    if (Math.hypot(x - W.bank.x, z - W.bank.z) < W.bank.r + 4) continue;
    const d = W.dock;
    if (x > d.minX - 3 && x < d.maxX + 3 && z > d.minZ - 3 && z < d.maxZ + 3) continue;
    const rc = pcRampCoords(W, x, z);
    if (Math.abs(rc.along) < W.ramp.halfLen + 5 && Math.abs(rc.side) < W.ramp.halfWidth + 4) continue;
    let hitRock = false;
    for (const k of W.rocks) if (Math.hypot(x - k.x, z - k.z) < k.r + 3.5) { hitRock = true; break; }
    if (hitRock) continue;
    if (Math.hypot(x - b.x, z - b.z) < 7.5) continue;
    bx = x; bz = z; ok = true;
  }
  if (!ok) {
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    bx = pcClamp(b.x - fx * 10, -20, 20);
    bz = pcClamp(b.z - fz * 10, -14, 14);
  }
  const ev = {
    id: ++s.evId, x: bx, z: bz,
    telegraphAt: s.time, surfaceAt: s.time + O.telegraph,
    fadeAt: s.time + O.telegraph + O.waveLife,
    reachedBoat: false, reachedAt: -1, done: false,
  };
  pcPushEvent(s.orcaEvents, ev, 16);
  s.orcaActive = ev;
  s.nextOrcaAt = ev.surfaceAt + O.intervalMin + rng() * (O.intervalMax - O.intervalMin);
  return ev;
}

function pcStepSim(s, dt) {
  if (s.status !== 'running') return;
  const W = PC_WORLD, B = W.boat, O = W.orca, b = s.boat, inp = s.input;
  s.time += dt;
  s.elapsed += dt;
  if (s.elapsed > PC_DURATION) s.elapsed = PC_DURATION;
  s.remaining = PC_DURATION - s.elapsed;

  const ix = pcClamp(+inp.x || 0, -1, 1);
  const iy = pcClamp(+inp.y || 0, -1, 1);
  if (b.wobble > 0) { b.wobble -= dt; if (b.wobble < 0) b.wobble = 0; }
  if (b.rampCooldown > 0) { b.rampCooldown -= dt; if (b.rampCooldown < 0) b.rampCooldown = 0; }
  const wob = b.wobble > 0 ? b.wobble / O.wobbleTime : 0;

  // Boost meter.
  const boosting = !!inp.boost && s.boost.meter > 1.5 && iy > 0.1 && !b.air && !b.onRamp;
  s.boost.active = boosting;
  if (boosting) {
    s.boost.meter -= B.boostDrain * dt;
    if (s.boost.meter < 0) s.boost.meter = 0;
    s.boostUsed += dt;
  } else {
    s.boost.meter += B.boostRegen * dt;
    if (s.boost.meter > 100) s.boost.meter = 100;
  }

  // Heading.
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  const rx = Math.cos(b.heading), rz = -Math.sin(b.heading);
  let vf = b.vx * fx + b.vz * fz;
  let vl = b.vx * rx + b.vz * rz;
  const speedAbs = Math.abs(vf);
  let steer = ix;
  if (b.wobble > 0) steer += Math.sin(s.time * 9.5 + b.wobble * 3.1) * 0.6 * wob;
  steer = pcClamp(steer, -1.25, 1.25);
  if (vf < -0.3) steer = -steer;
  const turnRate = B.turnRate * (0.62 + 0.5 * Math.min(1, speedAbs / 6)) * (b.wobble > 0 ? 0.55 : 1) * (b.air ? 0.35 : b.onRamp ? 0.5 : 1);
  b.heading -= steer * turnRate * dt;

  // Throttle & drag (not in the air / on the ramp).
  if (!b.air && !b.onRamp) {
    if (iy > 0) vf += (boosting ? B.boostAccel : B.accel) * iy * dt;
    else if (iy < 0) vf += B.accel * 0.62 * iy * dt;
    let drag = iy === 0 ? B.coastDrag : B.drag;
    if (boosting) drag *= 0.55;
    vf *= Math.exp(-drag * dt);
    const maxF = B.maxSpeed * (boosting ? B.boostMult : 1);
    if (vf > maxF) vf = maxF;
    if (vf < -B.reverseSpeed) vf = -B.reverseSpeed;
    vl *= Math.exp(-B.grip * (b.wobble > 0 ? 0.35 : 1) * dt);
    if (b.wobble > 0) vl += Math.sin(s.time * 11.3) * 2.4 * wob * dt;
  }

  b.vx = fx * vf + rx * vl;
  b.vz = fz * vf + rz * vl;
  b.x += b.vx * dt;
  b.z += b.vz * dt;

  // Bounds (soft bounce).
  const bd = W.bounds, br = W.boatRadius;
  if (b.x < bd.minX + br) { b.x = bd.minX + br; if (b.vx < 0) b.vx *= -0.3; }
  if (b.x > bd.maxX - br) { b.x = bd.maxX - br; if (b.vx > 0) b.vx *= -0.3; }
  if (b.z < bd.minZ + br) { b.z = bd.minZ + br; if (b.vz < 0) b.vz *= -0.3; }
  if (b.z > bd.maxZ - br) { b.z = bd.maxZ - br; if (b.vz > 0) b.vz *= -0.3; }

  // Circular obstacles: island + rocks.
  for (let oi = -1; oi < W.rocks.length; oi++) {
    const ob = oi < 0 ? W.island : W.rocks[oi];
    const dx = b.x - ob.x, dz = b.z - ob.z;
    const minD = ob.r + br;
    const d2 = dx * dx + dz * dz;
    if (d2 < minD * minD) {
      const d = Math.sqrt(d2) || 0.0001;
      const nx = dx / d, nz = dz / d;
      b.x = ob.x + nx * minD;
      b.z = ob.z + nz * minD;
      const vn = b.vx * nx + b.vz * nz;
      if (vn < 0) { b.vx -= 1.3 * vn * nx; b.vz -= 1.3 * vn * nz; b.vx *= 0.72; b.vz *= 0.72; }
    }
  }

  // Dock rectangle obstacle (expanded by boat radius).
  const dk = W.dock;
  if (b.x > dk.minX - br && b.x < dk.maxX + br && b.z > dk.minZ - br && b.z < dk.maxZ + br) {
    const pL = b.x - (dk.minX - br), pR = (dk.maxX + br) - b.x;
    const pN = b.z - (dk.minZ - br), pS = (dk.maxZ + br) - b.z;
    const m = Math.min(pL, pR, pN, pS);
    if (m === pS) { b.z = dk.maxZ + br; if (b.vz < 0) b.vz *= -0.3; }
    else if (m === pR) { b.x = dk.maxX + br; if (b.vx > 0) b.vx *= -0.3; }
    else if (m === pL) { b.x = dk.minX - br; if (b.vx < 0) b.vx *= -0.3; }
    else { b.z = dk.minZ - br; if (b.vz > 0) b.vz *= -0.3; }
  }

  // Ramp ride + launch.
  if (b.onRamp) {
    const rc = pcRampCoords(W, b.x, b.z);
    const fwd = b.vx * W.ramp.dx + b.vz * W.ramp.dz;
    if (Math.abs(rc.side) > W.ramp.halfWidth + 0.15 || rc.along > W.ramp.halfLen || rc.along < -W.ramp.halfLen - 0.3) {
      b.onRamp = false;
      b.airY = 0;
      b.rampCooldown = 0.35;
    } else {
      const p = pcClamp((rc.along + W.ramp.halfLen) / (2 * W.ramp.halfLen), 0, 1);
      b.airY = p * W.ramp.height;
      b.vy = 0;
      if (p >= 0.9 && fwd > B.launchMinForward) {
        b.onRamp = false;
        b.air = true;
        b.airY = W.ramp.height;
        b.vy = B.launchVy;
        s.rampJumps++;
        pcPushEvent(s.splashEvents, { id: ++s.evId, t: s.time, x: b.x, z: b.z, kind: 'launch', strength: 1.1 }, 24);
      }
    }
  } else if (!b.air && b.rampCooldown <= 0) {
    const rc = pcRampCoords(W, b.x, b.z);
    const fwd = b.vx * W.ramp.dx + b.vz * W.ramp.dz;
    if (Math.abs(rc.along) <= W.ramp.halfLen && Math.abs(rc.side) <= W.ramp.halfWidth) {
      if (fwd > B.launchMinForward) {
        b.onRamp = true;
        const p = pcClamp((rc.along + W.ramp.halfLen) / (2 * W.ramp.halfLen), 0, 1);
        b.airY = p * W.ramp.height;
        b.vy = 0;
      }
    }
  }

  // Airborne arc.
  if (b.air) {
    b.vy -= B.gravity * dt;
    b.airY += b.vy * dt;
    if (b.airY <= 0 && b.vy < 0) {
      b.air = false;
      b.airY = 0;
      b.vy = 0;
      b.rampCooldown = 0.65;
      if (b.wobble < 0.3) b.wobble = 0.3;
      pcPushEvent(s.splashEvents, { id: ++s.evId, t: s.time, x: b.x, z: b.z, kind: 'land', strength: 1.8 }, 24);
    }
  }

  // Crate pickups (each crate can be collected once).
  const pk = W.pickup;
  for (let ci = 0; ci < s.crates.length; ci++) {
    const c = s.crates[ci];
    if (c.collected) continue;
    const dx = b.x - c.x, dz = b.z - c.z;
    if (c.air) {
      if (!b.air) continue;
      if (dx * dx + dz * dz < pk.airRadius * pk.airRadius && Math.abs(b.airY - c.y) < pk.airHeight) {
        c.collected = true;
        c.collectedAt = s.time;
        s.carried.push(c.id);
        pcPushEvent(s.pickupEvents, { id: ++s.evId, t: s.time, x: c.x, z: c.z, y: c.y, kind: c.kind, value: c.value }, 24);
      }
    } else if (!b.air && b.airY < 0.6) {
      if (dx * dx + dz * dz < pk.waterRadius * pk.waterRadius) {
        c.collected = true;
        c.collectedAt = s.time;
        s.carried.push(c.id);
        pcPushEvent(s.pickupEvents, { id: ++s.evId, t: s.time, x: c.x, z: c.z, y: 0.8, kind: c.kind, value: c.value }, 24);
      }
    }
  }

  // Bank ring: converts ALL carried cargo into banked score.
  const bdx = b.x - W.bank.x, bdz = b.z - W.bank.z;
  if (bdx * bdx + bdz * bdz < W.bank.r * W.bank.r && s.carried.length > 0 && !b.air && b.airY < 0.6) {
    const value = pcCarriedValue(s);
    const count = s.carried.length;
    s.banked += value;
    s.bankedCrates += count;
    s.score = s.banked;
    s.bankCount++;
    s.carried.length = 0;
    pcPushEvent(s.bankEvents, { id: ++s.evId, t: s.time, x: W.bank.x, z: W.bank.z, value, count }, 24);
    pcPushEvent(s.splashEvents, { id: ++s.evId, t: s.time, x: b.x, z: b.z, kind: 'bank', strength: 1.2, value }, 24);
  }

  // Orca cycle: telegraph -> surface + expanding wave -> reaches boat (lift + wobble, never failure).
  if (s.orcaActive && s.time >= s.orcaActive.fadeAt) {
    s.orcaActive.done = true;
    s.orcaActive = null;
  }
  if (!s.orcaActive && s.time >= s.nextOrcaAt) {
    pcSpawnOrca(s);
    pcPushEvent(s.splashEvents, { id: ++s.evId, t: s.time, x: s.orcaActive.x, z: s.orcaActive.z, kind: 'telegraph', strength: 0.6 }, 24);
  }
  const oa = s.orcaActive;
  if (oa) {
    if (s.time >= oa.surfaceAt && !oa.surfaced) {
      oa.surfaced = true;
      s.orcaSurfaced++;
      pcPushEvent(s.splashEvents, { id: ++s.evId, t: s.time, x: oa.x, z: oa.z, kind: 'orca', strength: 2.6 }, 24);
    }
    if (s.time >= oa.surfaceAt && s.time <= oa.fadeAt) {
      const r = Math.min(O.waveMaxRadius, (s.time - oa.surfaceAt) * O.waveSpeed);
      const prevR = Math.max(0, r - O.waveSpeed * dt);
      if (!oa.reachedBoat && r <= O.waveMaxRadius) {
        const dx = b.x - oa.x, dz = b.z - oa.z;
        const d = Math.hypot(dx, dz);
        if (r >= d && prevR <= d + 1e-6) {
          oa.reachedBoat = true;
          oa.reachedAt = s.time;
          const nx = d > 0.001 ? dx / d : 1, nz = d > 0.001 ? dz / d : 0;
          b.liftVel += O.liftImpulse * (b.air ? 0.55 : 1);
          b.wobble = Math.max(b.wobble, O.wobbleTime);
          b.vx += nx * O.push;
          b.vz += nz * O.push;
          s.orcaReached++;
          pcPushEvent(s.splashEvents, { id: ++s.evId, t: s.time, x: b.x, z: b.z, kind: 'waveBoat', strength: 1.5 }, 24);
        }
      }
    }
  }

  // Lift spring + pose.
  b.liftVel += (-b.lift * 42 - b.liftVel * 5.2) * dt;
  b.lift += b.liftVel * dt;
  b.speed = vf;
  pcUpdatePose(s, boosting, pcClamp(steer, -1, 1), vf);

  // Victory: all crates collected and banked. Evaluated before timeout so a bank on the
  // final frame (elapsed reaches 60.0) wins the tie instead of being lost at the bell.
  if (pcCheckVictory(s)) {
    s.status = 'won';
    s.winAt = s.time;
    s.remaining = PC_DURATION - s.elapsed;
    s.boost.active = false;
    s.input.x = 0; s.input.y = 0; s.input.boost = false;
    if (s.orcaActive) s.orcaActive.done = true;
    return;
  }

  // Timeout: unbanked cargo is lost; final score is the banked score only.
  if (s.elapsed >= PC_DURATION - 1e-9) {
    s.elapsed = PC_DURATION;
    s.remaining = 0;
    s.status = 'ended';
    s.endedAt = s.time;
    s.lostIds = s.carried.slice();
    s.lostCount = s.lostIds.length;
    s.lostValue = pcCarriedValue(s);
    s.carried.length = 0;
    s.boost.active = false;
    s.input.x = 0; s.input.y = 0; s.input.boost = false;
    if (s.orcaActive) s.orcaActive.done = true;
  }
}

function pcSnapshot(s) {
  const W = PC_WORLD, O = W.orca;
  let carriedValue = 0;
  const carriedIds = [];
  for (const id of s.carried) { carriedIds.push(id); carriedValue += s.crates[id].value; }
  const crates = [];
  let collectedCount = 0;
  for (const c of s.crates) {
    if (c.collected) collectedCount++;
    crates.push({
      id: c.id, kind: c.kind, value: c.value, air: c.air,
      x: +c.x.toFixed(4), y: c.y, z: +c.z.toFixed(4),
      collected: c.collected, collectedAt: c.collectedAt,
    });
  }
  const orcaEvents = [], waveEvents = [];
  for (const e of s.orcaEvents) {
    const waveActive = s.time >= e.surfaceAt && s.time < e.fadeAt;
    let radius = 0;
    if (waveActive) radius = Math.min(O.waveMaxRadius, (s.time - e.surfaceAt) * O.waveSpeed);
    else if (s.time >= e.fadeAt) radius = O.waveMaxRadius;
    const phase = s.time < e.telegraphAt ? 'scheduled' : s.time < e.surfaceAt ? 'telegraph' : waveActive ? 'wave' : 'done';
    orcaEvents.push({
      id: e.id, x: +e.x.toFixed(4), z: +e.z.toFixed(4),
      telegraphAt: e.telegraphAt, surfaceAt: e.surfaceAt, fadeAt: e.fadeAt,
      waveRadius: +radius.toFixed(4), reachedBoat: e.reachedBoat, reachedAt: e.reachedAt,
      done: e.done, phase,
    });
    if (waveActive) waveEvents.push({ id: e.id, x: +e.x.toFixed(4), z: +e.z.toFixed(4), radius: +radius.toFixed(4), age: +(s.time - e.surfaceAt).toFixed(4) });
  }
  const b = s.boat;
  return {
    seed: s.seed,
    status: s.status,
    time: s.time, elapsed: s.elapsed, remaining: s.remaining, duration: PC_DURATION,
    score: s.banked, banked: s.banked, bankedCrates: s.bankedCrates,
    winAt: s.winAt,
    objective: pcObjective(s),
    carried: { count: carriedIds.length, value: carriedValue, ids: carriedIds },
    lost: { count: s.lostCount, value: s.lostValue, ids: s.lostIds.slice() },
    cratesCollected: collectedCount,
    crates,
    boat: {
      x: b.x, y: b.y, z: b.z, heading: b.heading, vx: b.vx, vz: b.vz, speed: b.speed,
      air: b.air, airY: b.airY, vy: b.vy, lift: b.lift, wobble: b.wobble, bob: b.bob,
      pitch: b.pitch, roll: b.roll, onRamp: b.onRamp,
    },
    boost: { meter: s.boost.meter, active: s.boost.active },
    input: { x: s.input.x, y: s.input.y, boost: s.input.boost },
    orcaEvents,
    waveEvents,
    nextOrcaAt: s.nextOrcaAt,
    pickupEvents: s.pickupEvents.map((e) => ({ id: e.id, t: e.t, kind: e.kind, value: e.value, x: +e.x.toFixed(3), z: +e.z.toFixed(3) })),
    bankEvents: s.bankEvents.map((e) => ({ id: e.id, t: e.t, value: e.value, count: e.count })),
    stats: {
      bankCount: s.bankCount, rampJumps: s.rampJumps,
      orcaSurfaced: s.orcaSurfaced, orcaReached: s.orcaReached,
      boostUsed: s.boostUsed, endedAt: s.endedAt, winAt: s.winAt,
    },
  };
}

function pcSummarize(s) {
  let collected = 0, yellow = 0, bonus = 0, jumpBonus = false;
  for (const c of s.crates) {
    if (!c.collected) continue;
    collected++;
    if (c.kind === 'yellow') yellow++;
    else { bonus++; if (c.kind === 'jump') jumpBonus = true; }
  }
  const finished = s.status === 'ended' || s.status === 'won';
  return {
    seed: s.seed,
    status: s.status,
    won: s.status === 'won',
    outcome: s.status === 'won' ? 'win' : s.status === 'ended' ? 'timeout' : null,
    time: +s.time.toFixed(4),
    elapsed: +s.elapsed.toFixed(4),
    remaining: +s.remaining.toFixed(4),
    winRemaining: s.status === 'won' ? +s.remaining.toFixed(4) : null,
    score: s.banked,
    banked: s.banked,
    finalScore: finished ? s.banked : null,
    bankedCrates: s.bankedCrates,
    totalCrates: s.crates.length,
    totalValue: s.totalValue,
    carriedCount: s.carried.length,
    carriedValue: pcCarriedValue(s),
    lostCount: s.lostCount,
    lostValue: s.lostValue,
    cratesCollected: collected,
    cratesTotal: s.crates.length,
    yellowCollected: yellow,
    bonusCollected: bonus,
    jumpBonusCollected: jumpBonus,
    bankCount: s.bankCount,
    rampJumps: s.rampJumps,
    orcaSurfaced: s.orcaSurfaced,
    orcaReached: s.orcaReached,
    boostUsed: +s.boostUsed.toFixed(3),
  };
}

export {
  PC_DT, PC_DURATION, PC_DEFAULT_SEED, PC_WORLD,
  pcClamp, pcMakeRng, pcWaterHeight, pcCreateSim, pcResetSim, pcSetInput, pcStepSim,
  pcSnapshot, pcSummarize, pcRampCoords, pcObjective, pcCheckVictory,
};
