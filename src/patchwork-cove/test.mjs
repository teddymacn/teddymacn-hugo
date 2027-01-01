// Deterministic simulation tests for Patchwork Cove: Teddy's Tide Run.
// Run with: node --test src/patchwork-cove/test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PC_DT, PC_DURATION, PC_WORLD, pcCreateSim, pcResetSim, pcSetInput, pcStepSim,
  pcSnapshot, pcSummarize, pcWaterHeight, pcRampCoords,
} from './sim.mjs';

function startRun(seed = 20270101) {
  const s = pcCreateSim(seed);
  s.status = 'running';
  return s;
}
function advance(s, steps, input) {
  if (input !== undefined) pcSetInput(s, input);
  for (let i = 0; i < steps && s.status === 'running'; i++) pcStepSim(s, PC_DT);
  return s;
}
function wrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
function teleport(s, x, z, heading = s.boat.heading, vx = 0, vz = 0) {
  const b = s.boat;
  b.x = x; b.z = z; b.heading = heading; b.vx = vx; b.vz = vz;
  b.air = false; b.onRamp = false; b.airY = 0; b.vy = 0; b.lift = 0; b.liftVel = 0; b.wobble = 0; b.rampCooldown = 0;
}
function collectAt(s, crate) {
  teleport(s, crate.x, crate.z, 0);
  pcSetInput(s, { x: 0, y: 0, boost: false });
  pcStepSim(s, PC_DT);
}

test('sim starts ready and does not step before start', () => {
  const s = pcCreateSim(20270101);
  assert.equal(s.status, 'ready');
  advance(s, 120, { x: 1, y: 1, boost: true });
  assert.equal(s.time, 0, 'ready state must not advance');
  assert.equal(s.boat.x, PC_WORLD.start.x);
  assert.equal(s.remaining, PC_DURATION);
});

test('world has 9 yellow crates + 2 bonus crates, all in valid open water', () => {
  const s = pcCreateSim(20270101);
  assert.equal(s.crates.length, 11);
  assert.equal(s.crates.filter((c) => c.kind === 'yellow').length, 9);
  assert.equal(s.crates.filter((c) => c.kind === 'bonus').length, 1);
  assert.equal(s.crates.filter((c) => c.kind === 'jump').length, 1);
  const W = PC_WORLD;
  for (const c of s.crates) {
    assert.ok(c.x > W.bounds.minX && c.x < W.bounds.maxX && c.z > W.bounds.minZ && c.z < W.bounds.maxZ, `crate ${c.id} in bounds`);
    assert.ok(Math.hypot(c.x - W.island.x, c.z - W.island.z) > W.island.r + 2, `crate ${c.id} not on island`);
    const rc = pcRampCoords(W, c.x, c.z);
    assert.ok(!(Math.abs(rc.along) < W.ramp.halfLen && Math.abs(rc.side) < W.ramp.halfWidth), `crate ${c.id} not on ramp`);
    if (c.air) {
      assert.equal(c.kind, 'jump');
      assert.ok(c.y > 2.5 && c.y < 3.8, 'jump crate floats above the ramp arc');
    }
  }
  for (let i = 0; i < s.crates.length; i++) {
    for (let j = i + 1; j < s.crates.length; j++) {
      assert.ok(Math.hypot(s.crates[i].x - s.crates[j].x, s.crates[i].z - s.crates[j].z) > 4.5, 'crates are spaced apart');
    }
  }
});

test('crate pickup happens once; duplicate pickup is ignored', () => {
  const s = startRun();
  const c = s.crates[0];
  collectAt(s, c);
  assert.equal(c.collected, true, 'positive: first contact collects the crate');
  assert.equal(s.carried.length, 1);
  assert.equal(s.carried[0], c.id);
  assert.equal(pcSnapshot(s).carried.value, 10);
  assert.equal(s.banked, 0, 'picked cargo is not score until banked');
  assert.equal(s.pickupEvents.length, 1);
  for (let i = 0; i < 30; i++) pcStepSim(s, PC_DT);
  assert.equal(s.carried.length, 1, 'negative: staying on the crate does not collect it twice');
  assert.equal(s.pickupEvents.length, 1);
  teleport(s, PC_WORLD.start.x, PC_WORLD.start.z);
  advance(s, 30, { x: 0, y: 0, boost: false });
  assert.equal(s.carried.length, 1, 'negative: leaving and returning does not duplicate cargo');
  assert.equal(s.score, 0);
});

test('banking only happens inside the lighthouse bank ring', () => {
  const s = startRun();
  const W = PC_WORLD;
  collectAt(s, s.crates[0]);
  collectAt(s, s.crates[1]);
  assert.equal(s.carried.length, 2);
  teleport(s, 0, 12);
  advance(s, 20, { x: 0, y: 0, boost: false });
  assert.equal(s.score, 0, 'negative: carrying cargo outside the ring does not score');
  assert.equal(s.carried.length, 2);
  teleport(s, W.bank.x + W.bank.r + 0.8, W.bank.z);
  advance(s, 5, { x: 0, y: 0, boost: false });
  assert.equal(s.score, 0, 'negative: just outside the ring does not bank');
  teleport(s, W.bank.x, W.bank.z);
  advance(s, 1, { x: 0, y: 0, boost: false });
  assert.equal(s.score, 20, 'positive: entering the ring banks ALL carried cargo');
  assert.equal(s.banked, 20);
  assert.equal(s.carried.length, 0);
  assert.equal(s.bankEvents.length, 1);
  assert.deepEqual({ value: s.bankEvents[0].value, count: s.bankEvents[0].count }, { value: 20, count: 2 });
  advance(s, 20, { x: 0, y: 0, boost: false });
  assert.equal(s.score, 20, 'negative: lingering in the ring with no cargo adds nothing');
  assert.equal(s.bankEvents.length, 1);
});

test('unbanked cargo is lost at timeout and does not count', () => {
  const s = startRun();
  collectAt(s, s.crates[0]);
  collectAt(s, s.crates[1]);
  collectAt(s, s.crates[9]); // water bonus (25)
  assert.equal(pcSummarize(s).carriedValue, 45);
  teleport(s, 0, 14);
  pcSetInput(s, { x: 0, y: 0, boost: false });
  while (s.status === 'running') pcStepSim(s, PC_DT);
  const sum = pcSummarize(s);
  assert.equal(s.status, 'ended');
  assert.equal(sum.remaining, 0);
  assert.equal(sum.score, 0, 'unbanked cargo never becomes score');
  assert.equal(sum.finalScore, 0);
  assert.equal(sum.lostCount, 3, 'all carried crates are reported lost');
  assert.equal(sum.lostValue, 45);
  assert.equal(s.carried.length, 0);
  pcSetInput(s, { x: 1, y: 1, boost: true });
  const snap = JSON.stringify(pcSnapshot(s));
  advance(s, 60);
  assert.equal(JSON.stringify(pcSnapshot(s)), snap, 'ended state is frozen');
});

test('countdown reaches 0 and final banked score is correct', () => {
  const s = startRun();
  const W = PC_WORLD;
  collectAt(s, s.crates[0]);
  collectAt(s, s.crates[1]);
  teleport(s, W.bank.x, W.bank.z);
  advance(s, 1, { x: 0, y: 0, boost: false });
  assert.equal(s.score, 20);
  collectAt(s, s.crates[2]); // carried, never banked
  teleport(s, 0, 14);
  pcSetInput(s, { x: 0, y: 0, boost: false });
  let guard = 0;
  while (s.status === 'running' && guard++ < 5000) {
    pcStepSim(s, PC_DT);
    if (s.remaining > 0) assert.equal(s.status, 'running');
  }
  assert.ok(guard < 5000, 'run ends within the 60 s budget');
  assert.ok(Math.abs(s.elapsed - PC_DURATION) < 1e-6);
  assert.equal(s.remaining, 0);
  assert.equal(s.status, 'ended');
  const sum = pcSummarize(s);
  assert.equal(sum.score, 20);
  assert.equal(sum.finalScore, 20);
  assert.equal(sum.lostCount, 1);
  assert.equal(sum.lostValue, 10);
  assert.ok(s.time > 59.9 && s.time < 60.2, '60 s of simulated time elapsed');
});

test('restart resets state deterministically', () => {
  const W = PC_WORLD;
  const scripted = (i) => ({ x: Math.sin(i * 0.03), y: 1, boost: i % 180 > 120 });
  const s = startRun(20270101);
  for (let i = 0; i < 900; i++) { pcSetInput(s, scripted(i)); pcStepSim(s, PC_DT); }
  assert.ok(s.boat.x !== W.start.x || s.boat.z !== W.start.z, 'boat moved during the run');
  const firstRun = JSON.stringify(pcSnapshot(s));
  // Restart the same sim object with the same seed.
  pcResetSim(s, 20270101);
  assert.equal(s.status, 'ready');
  assert.equal(s.time, 0);
  assert.equal(s.score, 0);
  assert.equal(s.banked, 0);
  assert.equal(s.carried.length, 0);
  assert.ok(s.crates.every((c) => !c.collected), 'all crates are back after restart');
  assert.equal(s.boat.x, W.start.x);
  assert.equal(s.boat.z, W.start.z);
  s.status = 'running';
  for (let i = 0; i < 900; i++) { pcSetInput(s, scripted(i)); pcStepSim(s, PC_DT); }
  assert.equal(JSON.stringify(pcSnapshot(s)), firstRun, 'same seed + same inputs reproduces the exact run after restart');
  // A fresh sim with the same seed agrees too.
  const fresh = startRun(20270101);
  for (let i = 0; i < 900; i++) { pcSetInput(fresh, scripted(i)); pcStepSim(fresh, PC_DT); }
  assert.equal(JSON.stringify(pcSnapshot(fresh)), firstRun);
  // Restart with a different seed changes spawns.
  pcResetSim(s, 7);
  assert.notDeepEqual(s.crates.map((c) => [c.x, c.z]), fresh.crates.map((c) => [c.x, c.z]));
});

test('collision keeps the boat inside bounds and out of island, dock and rocks', () => {
  const W = PC_WORLD, br = W.boatRadius;
  // Bounds: drive east for 10 s.
  const s = startRun();
  teleport(s, 20, 0, Math.PI / 2);
  for (let i = 0; i < 600; i++) {
    pcSetInput(s, { x: 0, y: 1, boost: true });
    pcStepSim(s, PC_DT);
    assert.ok(s.boat.x <= W.bounds.maxX - br + 1e-6, `x ${s.boat.x} stays inside east bound`);
    assert.ok(s.boat.z >= W.bounds.minZ + br - 1e-6 && s.boat.z <= W.bounds.maxZ - br + 1e-6, 'z stays inside bounds');
  }
  assert.ok(s.boat.x > W.bounds.maxX - br - 0.5, 'boat actually reached the east wall');
  // Bounds: drive south for 10 s.
  teleport(s, 0, 10, 0);
  for (let i = 0; i < 600; i++) {
    pcSetInput(s, { x: 0, y: 1, boost: true });
    pcStepSim(s, PC_DT);
    assert.ok(s.boat.z <= W.bounds.maxZ - br + 1e-6, 'south bound holds');
  }
  // Island: drive straight at the island centre.
  teleport(s, W.island.x - 14, W.island.z, Math.PI / 2);
  for (let i = 0; i < 600; i++) {
    pcSetInput(s, { x: 0, y: 1, boost: true });
    pcStepSim(s, PC_DT);
    const d = Math.hypot(s.boat.x - W.island.x, s.boat.z - W.island.z);
    assert.ok(d >= W.island.r + br - 1e-6, `island collision: distance ${d.toFixed(3)} >= ${W.island.r + br}`);
  }
  // Dock: drive north into the dock from open water.
  teleport(s, -19, -14, Math.PI);
  for (let i = 0; i < 600; i++) {
    pcSetInput(s, { x: 0, y: 1, boost: true });
    pcStepSim(s, PC_DT);
    const inside = s.boat.x > W.dock.minX - br && s.boat.x < W.dock.maxX + br && s.boat.z > W.dock.minZ - br && s.boat.z < W.dock.maxZ + br;
    assert.equal(inside, false, 'boat never penetrates the dock box');
  }
  assert.ok(s.boat.z >= W.dock.maxZ + br - 1e-6);
  // Rock: drive at the first rock.
  const rock = W.rocks[0];
  teleport(s, rock.x + 9, rock.z, -Math.PI / 2);
  for (let i = 0; i < 480; i++) {
    pcSetInput(s, { x: 0, y: 1, boost: true });
    pcStepSim(s, PC_DT);
    const d = Math.hypot(s.boat.x - rock.x, s.boat.z - rock.z);
    assert.ok(d >= rock.r + br - 1e-6, `rock collision: ${d.toFixed(3)} >= ${rock.r + br}`);
  }
});

test('ramp launches the boat, lands with a splash and collects the jump bonus crate', () => {
  const W = PC_WORLD, r = W.ramp;
  const s = startRun();
  const heading = Math.atan2(r.dx, r.dz);
  // Positive: approach along the ramp line at speed.
  const ax = r.x - r.dx * (r.halfLen + 2.2), az = r.z - r.dz * (r.halfLen + 2.2);
  teleport(s, ax, az, heading, r.dx * 8.2, r.dz * 8.2);
  pcSetInput(s, { x: 0, y: 1, boost: false });
  let sawRamp = false, sawAir = false, maxAirY = 0, guard = 0;
  const jumpCrate = s.crates[10];
  while (s.status === 'running' && guard++ < 400) {
    pcStepSim(s, PC_DT);
    if (s.boat.onRamp) sawRamp = true;
    if (s.boat.air) { sawAir = true; maxAirY = Math.max(maxAirY, s.boat.airY); }
    if (sawAir && !s.boat.air && jumpCrate.collected) break;
  }
  assert.ok(sawRamp, 'boat rode up the ramp surface');
  assert.ok(sawAir, 'ramp launched the boat into the air');
  assert.equal(s.rampJumps, 1, 'exactly one ramp launch');
  assert.ok(maxAirY > 2.4, `jump arc rises high enough (${maxAirY.toFixed(2)})`);
  assert.equal(jumpCrate.collected, true, 'jump bonus crate collected in the air');
  assert.ok(s.carried.includes(10), 'jump crate is carried');
  assert.equal(pcSnapshot(s).carried.value, 25);
  assert.equal(s.boat.air, false, 'boat landed');
  assert.equal(s.boat.airY, 0);
  assert.ok(s.splashEvents.some((e) => e.kind === 'launch'), 'launch splash event emitted');
  assert.ok(s.splashEvents.some((e) => e.kind === 'land'), 'landing splash event emitted');

  // Negative: passing beside the ramp does not launch.
  const s2 = startRun();
  const px = r.x - r.dx * (r.halfLen + 2.2) - r.dz * (r.halfWidth + 1.8);
  const pz = r.z - r.dz * (r.halfLen + 2.2) + r.dx * (r.halfWidth + 1.8);
  teleport(s2, px, pz, heading, r.dx * 8.2, r.dz * 8.2);
  pcSetInput(s2, { x: 0, y: 1, boost: false });
  for (let i = 0; i < 80; i++) { pcStepSim(s2, PC_DT); assert.equal(s2.boat.air, false, 'no launch beside the ramp'); }
  assert.equal(s2.rampJumps, 0);

  // Negative: crossing too slowly does not launch.
  const s3 = startRun();
  teleport(s3, ax, az, heading, r.dx * 1.2, r.dz * 1.2);
  pcSetInput(s3, { x: 0, y: 0, boost: false });
  for (let i = 0; i < 30; i++) { pcStepSim(s3, PC_DT); assert.equal(s3.boat.air, false, 'slow drift does not launch'); }
  assert.equal(s3.rampJumps, 0);

  // Negative: the jump crate cannot be collected from the water below it.
  const s4 = startRun();
  teleport(s4, jumpCrate.x, jumpCrate.z, 0);
  advance(s4, 40, { x: 0, y: 0, boost: false });
  assert.equal(s4.crates[10].collected, false, 'air crate is out of reach without a jump');
  assert.equal(s4.carried.length, 0);
});

test('orca telegraphs, expands a 3D ring wave, lifts/wobbles the boat but never fails the run', () => {
  const W = PC_WORLD, O = W.orca;
  const s = startRun();
  // Run idle and watch the first orca cycle.
  pcSetInput(s, { x: 0, y: 0, boost: false });
  let first = null;
  for (let i = 0; i < 60 * 12 && !first; i++) {
    pcStepSim(s, PC_DT);
    if (s.orcaEvents.length) first = s.orcaEvents[0];
  }
  assert.ok(first, 'an orca event is scheduled within the first 12 s');
  assert.ok(first.telegraphAt >= 9 - 1e-6 && first.telegraphAt <= 11 + 1e-6, `first telegraph at ${first.telegraphAt.toFixed(2)} s`);
  assert.ok(Math.abs(first.surfaceAt - first.telegraphAt - O.telegraph) < 1e-9, 'telegraph lasts 2.6 s before surfacing');
  const snapBefore = pcSnapshot(s);
  assert.equal(snapBefore.orcaEvents[0].phase, 'telegraph');
  assert.equal(snapBefore.orcaEvents[0].waveRadius, 0);
  assert.equal(snapBefore.waveEvents.length, 0);

  // Park the boat 6 m from the telegraphed spot so the wave reaches it.
  const dx = 6, dz = 0;
  teleport(s, first.x + dx, first.z + dz, Math.PI / 2);
  // Keep the boat in place while the wave arrives.
  let hit = null, radiusA = 0, radiusB = 0;
  for (let i = 0; i < 240; i++) {
    pcSetInput(s, { x: 0, y: 0, boost: false });
    pcStepSim(s, PC_DT);
    if (s.time >= first.surfaceAt + 0.3 && radiusA === 0) radiusA = pcSnapshot(s).waveEvents[0]?.radius || 0;
    if (s.time >= first.surfaceAt + 0.8 && radiusB === 0) radiusB = pcSnapshot(s).waveEvents[0]?.radius || 0;
    if (first.reachedBoat && !hit) hit = { t: s.time, lift: s.boat.lift, wobble: s.boat.wobble };
    if (hit && radiusB > 0) break;
  }
  assert.ok(hit, 'expanding wave reaches the boat');
  assert.ok(first.reachedAt >= first.surfaceAt, 'wave hits only after the orca surfaces');
  assert.ok(Math.abs(first.reachedAt - first.surfaceAt - 0.6) < 0.08, `wave front timing matches distance / speed (${(first.reachedAt - first.surfaceAt).toFixed(2)} s)`);
  assert.ok(radiusB > radiusA && radiusA > 0, `wave radius expands (${radiusA.toFixed(2)} -> ${radiusB.toFixed(2)})`);
  assert.ok(s.boat.wobble > 0.5, 'boat handling wobbles after the wave');
  // Lift peaks shortly after the hit.
  let maxLift = -1;
  for (let i = 0; i < 45; i++) { pcStepSim(s, PC_DT); maxLift = Math.max(maxLift, s.boat.lift); }
  assert.ok(maxLift > 0.25, `wave raises the boat (peak lift ${maxLift.toFixed(2)} m)`);
  assert.equal(s.status, 'running', 'orca never ends the run');
  assert.equal(s.score, 0);
  assert.equal(s.carried.length, 0);
  assert.equal(s.orcaReached, 1);

  // Interval between surfacing events is 10-14 s.
  const times = s.orcaEvents.map((e) => e.surfaceAt);
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    assert.ok(gap >= O.intervalMin - 1e-6 && gap <= O.intervalMax + 1e-6, `orca interval ${gap.toFixed(2)} s in [10, 14]`);
  }

  // Negative: a boat far outside the wave radius is not reached and not wobbled.
  const s2 = startRun();
  let ev = null;
  for (let i = 0; i < 60 * 12 && !ev; i++) { pcStepSim(s2, PC_DT); if (s2.orcaEvents.length) ev = s2.orcaEvents[0]; }
  // Pick the navigable corner farthest from the orca.
  const corners = [[-25.5, -19.5], [25.5, -19.5], [-25.5, 19.5], [25.5, 19.5]];
  let far = corners[0], fd = -1;
  for (const c of corners) { const d = Math.hypot(c[0] - ev.x, c[1] - ev.z); if (d > fd) { fd = d; far = c; } }
  if (fd > O.waveMaxRadius + 1) {
    teleport(s2, far[0], far[1], 0);
    const wob0 = s2.boat.wobble;
    for (let i = 0; i < 200; i++) { pcSetInput(s2, { x: 0, y: 0, boost: false }); pcStepSim(s2, PC_DT); }
    assert.equal(ev.reachedBoat, false, 'wave max radius does not reach a far corner');
    assert.equal(s2.boat.wobble, wob0, 'no wobble outside the wave radius');
  }
  // Even after repeated hits, the run continues to the timer and scores nothing.
  assert.equal(s2.status, 'running');
});

test('same seed + same inputs produce identical outcomes; different seed changes spawns', () => {
  const inputAt = (i) => ({
    x: Math.sin(i * 0.021) * 0.9,
    y: i % 300 < 240 ? 1 : -0.4,
    boost: i % 420 > 300,
  });
  const run = (seed) => {
    const s = startRun(seed);
    for (let i = 0; i < 1800; i++) { pcSetInput(s, inputAt(i)); pcStepSim(s, PC_DT); }
    return { snap: JSON.stringify(pcSnapshot(s)), sum: pcSummarize(s), crates: s.crates.map((c) => [c.x, c.z, c.kind]) };
  };
  const a = run(20270101), b = run(20270101), c = run(424242);
  assert.equal(a.snap, b.snap, 'identical seed and inputs give byte-identical state');
  assert.deepEqual(a.sum, b.sum);
  assert.notDeepEqual(a.crates, c.crates, 'a different seed gives different crate spawns');
  assert.notEqual(a.snap, c.snap);
  assert.ok(a.sum.orcaSurfaced >= 2, 'orca cycle occurred during the 30 s run');
});

// Scripted autopilot that only uses real sim inputs {x, y, boost} (no teleporting).
function autopilotInput(s, opts) {
  const b = s.boat, W = PC_WORLD, r = W.ramp;
  const jump = s.crates[10];
  const carrying = s.carried.length;
  let tx, tz, wantBoost = false, thr = 1;
  if (opts.useRamp && !jump.collected && carrying === 0) {
    // Line up behind the ramp, slow down to turn onto its axis, then boost up it.
    const rc = pcRampCoords(W, b.x, b.z);
    const stX = r.x - r.dx * (r.halfLen + 6.0), stZ = r.z - r.dz * (r.halfLen + 6.0);
    const exX = r.x + r.dx * (r.halfLen + 5.0), exZ = r.z + r.dz * (r.halfLen + 5.0);
    const herr = Math.abs(wrap(Math.atan2(r.dx, r.dz) - b.heading));
    const aligned = Math.abs(rc.side) < 1.4 && rc.along > -r.halfLen - 6.0 && rc.along < r.halfLen && herr < 0.45;
    if (aligned) { tx = exX; tz = exZ; wantBoost = true; }
    else {
      tx = stX; tz = stZ;
      if (Math.hypot(tx - b.x, tz - b.z) < 7) thr = 0.3;
    }
  } else if (carrying > 0 && (carrying >= 3 || !s.crates.some((c) => !c.collected && !c.air))) {
    tx = W.bank.x; tz = W.bank.z;
  } else {
    let best = null, bd = 1e9;
    for (const c of s.crates) {
      if (c.collected || c.air) continue;
      const d = Math.hypot(c.x - b.x, c.z - b.z);
      if (d < bd) { bd = d; best = c; }
    }
    if (!best) { tx = W.bank.x; tz = W.bank.z; }
    else { tx = best.x; tz = best.z; }
  }
  const e = wrap(Math.atan2(tx - b.x, tz - b.z) - b.heading);
  const boost = wantBoost
    ? Math.abs(e) < 0.35 && s.boost.meter > 12 && !b.air
    : s.boost.meter > 40 && Math.abs(e) < 0.3 && !b.air && thr === 1;
  return { x: Math.max(-1, Math.min(1, -e * 2.6)), y: thr, boost };
}
function scriptedRun(seed, opts) {
  const s = startRun(seed);
  let steps = 0;
  while (s.status === 'running' && steps++ < 4000) {
    pcSetInput(s, autopilotInput(s, opts));
    pcStepSim(s, PC_DT);
  }
  return { s, sum: pcSummarize(s) };
}

test('scripted sim-input run is playable without the ramp and scores more with it', () => {
  const noRamp = scriptedRun(20270101, { useRamp: false });
  assert.equal(noRamp.sum.status, 'ended');
  assert.ok(noRamp.sum.score >= 90, `no-ramp run reaches a playable banked score (got ${noRamp.sum.score})`);
  assert.equal(noRamp.sum.rampJumps, 0, 'no-ramp route never launches');
  assert.equal(noRamp.sum.jumpBonusCollected, false, 'jump bonus is not reachable without the ramp');
  assert.ok(noRamp.sum.bankCount >= 3, 'cargo is banked in several trips');
  assert.equal(noRamp.sum.lostCount, 0, 'scripted route banks everything it collects');

  const withRamp = scriptedRun(20270101, { useRamp: true });
  assert.equal(withRamp.sum.status, 'ended');
  assert.ok(withRamp.sum.rampJumps >= 1, 'with-ramp route launches off the ramp');
  assert.equal(withRamp.sum.jumpBonusCollected, true, 'with-ramp route collects the jump bonus crate');
  assert.ok(withRamp.sum.score > noRamp.sum.score, `ramp route scores more (${withRamp.sum.score} > ${noRamp.sum.score})`);
  assert.ok(withRamp.sum.score >= 125, `with-ramp run reaches a high banked score (got ${withRamp.sum.score})`);
  assert.equal(withRamp.sum.score, withRamp.sum.banked, 'final score equals banked score');
});

test('boost meter drains, regenerates and boosts speed; inputs are clamped; pause freezes time', () => {
  const s = startRun();
  // Straight-line speed without boost.
  teleport(s, 0, 15, Math.PI / 2);
  advance(s, 90, { x: 0, y: 1, boost: false });
  const plain = s.boat.speed;
  assert.ok(plain > 6.5 && plain < 8.7, `normal top speed ${plain.toFixed(2)}`);
  // Boost.
  teleport(s, -20, 15, Math.PI / 2);
  s.boost.meter = 100;
  advance(s, 90, { x: 0, y: 1, boost: true });
  assert.ok(s.boat.speed > plain * 1.25, `boost is faster (${s.boat.speed.toFixed(2)} > ${plain.toFixed(2)})`);
  assert.ok(s.boost.meter < 60, 'boost meter drained');
  const afterBoost = s.boost.meter;
  advance(s, 120, { x: 0, y: 1, boost: false });
  assert.ok(s.boost.meter > afterBoost, 'boost meter regenerates when not boosting');
  // Clamping.
  pcSetInput(s, { x: 9, y: -9, boost: 1 });
  assert.deepEqual(s.input, { x: 1, y: -1, boost: true });
  pcSetInput(s, { x: NaN, y: undefined });
  assert.equal(Number.isFinite(s.input.x), true);
  // Pause.
  s.status = 'paused';
  const t = s.time, x = s.boat.x;
  advance(s, 60, { x: 0, y: 1, boost: true });
  assert.equal(s.time, t, 'paused sim does not advance');
  assert.equal(s.boat.x, x);
  s.status = 'running';
  advance(s, 10, { x: 0, y: 1, boost: false });
  assert.ok(s.time > t, 'resumed sim advances again');
});

test('water height is finite, bounded and deterministic', () => {
  let maxAbs = 0;
  for (let i = 0; i < 500; i++) {
    const x = -30 + (i * 7.3) % 60, z = -24 + (i * 5.1) % 48, t = i * 0.37;
    const h = pcWaterHeight(x, z, t);
    assert.ok(Number.isFinite(h));
    maxAbs = Math.max(maxAbs, Math.abs(h));
    assert.equal(h, pcWaterHeight(x, z, t));
  }
  assert.ok(maxAbs > 0.3 && maxAbs < 0.85, `wave amplitude is visible but bounded (max |h| = ${maxAbs.toFixed(2)})`);
});
