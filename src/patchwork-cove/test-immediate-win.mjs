// Deterministic immediate-victory tests for Patchwork Cove (Bob edition).
// Run with: node --test src/patchwork-cove/test-immediate-win.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PC_DT, PC_DURATION, PC_WORLD, pcCreateSim, pcResetSim, pcSetInput, pcStepSim,
  pcSnapshot, pcSummarize, pcObjective, pcCheckVictory, pcRampCoords,
} from './sim.mjs';

function startRun(seed = 20270101) {
  const s = pcCreateSim(seed);
  s.status = 'running';
  return s;
}
function teleport(s, x, z, heading = s.boat.heading, vx = 0, vz = 0) {
  const b = s.boat;
  b.x = x; b.z = z; b.heading = heading; b.vx = vx; b.vz = vz;
  b.air = false; b.onRamp = false; b.airY = 0; b.vy = 0; b.lift = 0; b.liftVel = 0; b.wobble = 0; b.rampCooldown = 0;
}
function step(s, n = 1, input) {
  if (input !== undefined) pcSetInput(s, input);
  for (let i = 0; i < n && s.status === 'running'; i++) pcStepSim(s, PC_DT);
  return s;
}
function collectWater(s, crate) {
  teleport(s, crate.x, crate.z, 0);
  step(s, 1, { x: 0, y: 0, boost: false });
  assert.equal(crate.collected, true, `crate ${crate.id} collected`);
}
function collectJump(s) {
  const c = s.crates[10];
  const b = s.boat;
  teleport(s, c.x, c.z, 0);
  b.air = true; b.airY = c.y; b.vy = 0; b.onRamp = false;
  step(s, 1, { x: 0, y: 0, boost: false });
  assert.equal(c.collected, true, 'jump bonus crate collected in the air');
}
function bankAll(s) {
  teleport(s, PC_WORLD.bank.x, PC_WORLD.bank.z, 0);
  step(s, 1, { x: 0, y: 0, boost: false });
}
function collectAndBank(s, ids) {
  for (const id of ids) {
    const c = s.crates[id];
    if (c.air) collectJump(s); else collectWater(s, c);
  }
  bankAll(s);
}
function advanceToEnd(s, maxSteps = 5000) {
  let n = 0;
  while (s.status === 'running' && n++ < maxSteps) step(s, 1, { x: 0, y: 0, boost: false });
  return n;
}

// Deterministic autopilot using only real sim inputs (no teleporting): wins the default seed in <60 s.
function autopilotInput(s) {
  const b = s.boat, W = PC_WORLD, r = W.ramp, jump = s.crates[10], carrying = s.carried.length;
  const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
  let tx, tz, wantBoost = false, thr = 1;
  const rampNow = !jump.collected && carrying === 0 && s.bankedCrates >= 3;
  if (rampNow) {
    const rc = pcRampCoords(W, b.x, b.z);
    const stX = r.x - r.dx * (r.halfLen + 6), stZ = r.z - r.dz * (r.halfLen + 6);
    const exX = r.x + r.dx * (r.halfLen + 5), exZ = r.z + r.dz * (r.halfLen + 5);
    const herr = Math.abs(wrap(Math.atan2(r.dx, r.dz) - b.heading));
    const aligned = Math.abs(rc.side) < 1.4 && rc.along > -r.halfLen - 6 && rc.along < r.halfLen && herr < 0.45;
    if (aligned) { tx = exX; tz = exZ; wantBoost = true; }
    else { tx = stX; tz = stZ; if (Math.hypot(tx - b.x, tz - b.z) < 7) thr = 0.3; }
  } else if (carrying > 0 && (carrying >= 2 || !s.crates.some((c) => !c.collected && !c.air))) {
    tx = W.bank.x; tz = W.bank.z;
  } else {
    let best = null, bd = 1e9;
    for (const c of s.crates) {
      if (c.collected || c.air) continue;
      const d = Math.hypot(c.x - b.x, c.z - b.z);
      if (d < bd) { bd = d; best = c; }
    }
    if (!best) { tx = W.bank.x; tz = W.bank.z; } else { tx = best.x; tz = best.z; }
  }
  const e = wrap(Math.atan2(tx - b.x, tz - b.z) - b.heading);
  const boost = wantBoost
    ? Math.abs(e) < 0.35 && s.boost.meter > 12 && !b.air
    : s.boost.meter > 20 && Math.abs(e) < 0.3 && !b.air && thr === 1;
  return { x: Math.max(-1, Math.min(1, -e * 2.6)), y: thr, boost };
}
function playRoute(seed) {
  const s = startRun(seed);
  let steps = 0;
  while (s.status === 'running' && steps++ < 4000) {
    pcSetInput(s, autopilotInput(s));
    pcStepSim(s, PC_DT);
  }
  return { s, steps };
}

test('win target is derived from the live crate list (11 crates, 140 value), not hard-coded', () => {
  const s = startRun();
  assert.equal(s.totalCrates, 11);
  assert.equal(s.totalValue, 140);
  const obj = pcObjective(s);
  assert.deepEqual(
    { totalCrates: obj.totalCrates, totalValue: obj.totalValue, bankedCrates: obj.bankedCrates, allCollected: obj.allCollected, allBanked: obj.allBanked },
    { totalCrates: 11, totalValue: 140, bankedCrates: 0, allCollected: false, allBanked: false },
  );
  // Derivation follows the crates themselves: changing a crate value changes the target.
  s.crates[0].value = 11;
  assert.equal(pcObjective(s).totalValue, 141);
  assert.equal(pcCheckVictory(s), false);
});

test('all 11 crates collected and banked -> immediate terminal win', () => {
  const s = startRun();
  // Bank the 10 water crates (9 yellow + water bonus = 115), then the jump bonus = 140.
  for (const c of s.crates) {
    if (c.air) continue;
    collectWater(s, c);
  }
  bankAll(s);
  assert.equal(s.status, 'running', '115/140 is partial, not a win');
  assert.equal(s.banked, 115);
  assert.equal(s.bankedCrates, 10);
  collectJump(s);
  assert.equal(s.status, 'running', 'collected but unbanked does not win');
  assert.equal(s.carried.length, 1);
  bankAll(s);
  const snap = pcSnapshot(s);
  const sum = pcSummarize(s);
  assert.equal(s.status, 'won');
  assert.equal(sum.won, true);
  assert.equal(sum.outcome, 'win');
  assert.equal(sum.finalScore, 140);
  assert.equal(s.banked, 140);
  assert.equal(s.bankedCrates, 11);
  assert.equal(s.carried.length, 0);
  assert.equal(s.remaining > 0, true, 'win happened before the bell');
  assert.equal(snap.objective.allCollected, true);
  assert.equal(snap.objective.allBanked, true);
  assert.equal(snap.winAt, s.time);
  assert.deepEqual(s.input, { x: 0, y: 0, boost: false });
  assert.equal(s.boost.active, false);
  // Freeze: no further sim mutation even with input and many steps.
  const before = JSON.stringify(pcSnapshot(s));
  pcSetInput(s, { x: 1, y: 1, boost: true });
  for (let i = 0; i < 600; i++) pcStepSim(s, PC_DT);
  assert.equal(s.status, 'won', 'no timeout or second finish after win');
  assert.equal(JSON.stringify(pcSnapshot(s)), before, 'timer, score, physics and boat are frozen');
  assert.equal(s.winAt, snap.winAt);
  assert.equal(s.endedAt, -1);
  assert.equal(s.lostCount, 0);
});

test('partial score 115 (missing jump bonus) runs to timeout and loses', () => {
  const s = startRun();
  for (const c of s.crates) if (!c.air) collectWater(s, c);
  bankAll(s);
  assert.equal(s.banked, 115);
  assert.equal(s.status, 'running');
  advanceToEnd(s);
  const sum = pcSummarize(s);
  assert.equal(s.status, 'ended');
  assert.equal(sum.won, false);
  assert.equal(sum.outcome, 'timeout');
  assert.equal(sum.finalScore, 115);
  assert.equal(sum.remaining, 0);
  assert.equal(sum.jumpBonusCollected, false);
  assert.equal(sum.bankedCrates, 10);
});

test('all 11 crates collected but carried/unbanked at timeout loses', () => {
  const s = startRun();
  for (const c of s.crates) {
    if (c.air) collectJump(s); else collectWater(s, c);
  }
  teleport(s, 0, 14, 0);
  assert.equal(s.carried.length, 11);
  assert.equal(pcObjective(s).carriedValue, 140);
  assert.equal(s.status, 'running', '140 collected but unbanked is not a win');
  assert.equal(pcCheckVictory(s), false);
  advanceToEnd(s);
  const sum = pcSummarize(s);
  assert.equal(s.status, 'ended');
  assert.equal(sum.outcome, 'timeout');
  assert.equal(sum.score, 0);
  assert.equal(sum.lostCount, 11);
  assert.equal(sum.lostValue, 140);
});

test('140 banked score with a crate left uncollected cannot win', () => {
  const s = startRun();
  // Synthetic guard: all crates collected except one, but score manually at target.
  for (let i = 0; i < 10; i++) {
    const c = s.crates[i];
    if (c.air) collectJump(s); else collectWater(s, c);
  }
  s.banked = 140; s.bankedCrates = 10;
  assert.equal(pcCheckVictory(s), false);
  assert.equal(pcObjective(s).allCollected, false);
});

test('final-frame tie: banking the last crate on the 60.0 s step wins instead of timing out', () => {
  const s = startRun();
  for (const c of s.crates) {
    if (c.air) continue;
    collectWater(s, c);
  }
  bankAll(s); // 115 banked, 10 crates
  collectJump(s); // 11th crate carried (25)
  teleport(s, PC_WORLD.bank.x, PC_WORLD.bank.z, 0);
  s.elapsed = PC_DURATION - PC_DT;
  s.remaining = PC_DURATION - s.elapsed;
  pcSetInput(s, { x: 0, y: 0, boost: false });
  pcStepSim(s, PC_DT);
  const sum = pcSummarize(s);
  assert.equal(s.elapsed, PC_DURATION, 'step reached the 60.0 s boundary');
  assert.equal(s.status, 'won', 'victory takes precedence over timeout on the tie');
  assert.equal(sum.outcome, 'win');
  assert.equal(sum.finalScore, 140);
  assert.equal(s.remaining, 0, 'remaining time frozen at 0:00');
  assert.equal(s.lostCount, 0, 'winning crate is not lost at the bell');
  assert.equal(s.endedAt, -1);
  assert.equal(s.carried.length, 0);
});

test('final-frame tie: partial score with unbanked cargo on 60.0 s loses', () => {
  const s = startRun();
  for (const c of s.crates) if (!c.air) collectWater(s, c);
  bankAll(s); // 115 banked
  collectJump(s); // carried, not banked
  teleport(s, 0, 14, 0);
  s.elapsed = PC_DURATION - PC_DT;
  s.remaining = PC_DURATION - s.elapsed;
  pcSetInput(s, { x: 0, y: 0, boost: false });
  pcStepSim(s, PC_DT);
  const sum = pcSummarize(s);
  assert.equal(s.elapsed, PC_DURATION);
  assert.equal(s.status, 'ended');
  assert.equal(sum.outcome, 'timeout');
  assert.equal(sum.score, 115);
  assert.equal(sum.lostCount, 1);
  assert.equal(sum.lostValue, 25);
});

test('pause/reset/restart clear win state cleanly', () => {
  const s = startRun();
  collectAndBank(s, s.crates.map((c) => c.id));
  assert.equal(s.status, 'won');
  // Pause/step do nothing once terminal.
  s.status = 'paused';
  const t = s.time, x = s.boat.x, score = s.banked;
  step(s, 60, { x: 1, y: 1, boost: true });
  assert.equal(s.time, t); assert.equal(s.boat.x, x); assert.equal(s.banked, score);
  // Reset clears status, score, winAt and crate state.
  pcResetSim(s, 20270101);
  assert.equal(s.status, 'ready');
  assert.equal(s.banked, 0);
  assert.equal(s.bankedCrates, 0);
  assert.equal(s.winAt, -1);
  assert.equal(s.endedAt, -1);
  assert.equal(s.carried.length, 0);
  assert.equal(s.totalCrates, 11);
  assert.equal(s.totalValue, 140);
  assert.ok(s.crates.every((c) => !c.collected), 'all crates reset');
  assert.equal(pcObjective(s).allBanked, false);
  // Fresh run after reset can win again deterministically.
  s.status = 'running';
  collectAndBank(s, s.crates.map((c) => c.id));
  assert.equal(s.status, 'won');
  assert.equal(s.banked, 140);
});

test('140 max score is attainable in 60 s via a real sim-input route (default seed)', () => {
  const a = playRoute(20270101);
  const b = playRoute(20270101);
  const sum = pcSummarize(a.s);
  assert.equal(sum.status, 'won', `route must win; got ${sum.status} ${sum.score}`);
  assert.equal(sum.won, true);
  assert.equal(sum.outcome, 'win');
  assert.equal(sum.score, 140);
  assert.equal(sum.bankedCrates, 11);
  assert.equal(sum.cratesCollected, 11);
  assert.equal(sum.jumpBonusCollected, true);
  assert.equal(sum.rampJumps >= 1, true);
  assert.equal(sum.lostCount, 0);
  assert.ok(sum.time < PC_DURATION && sum.remaining > 0, `win at ${sum.time}s with ${sum.remaining}s left`);
  assert.equal(JSON.stringify(pcSnapshot(a.s)), JSON.stringify(pcSnapshot(b.s)), 'winning route is deterministic');
});
