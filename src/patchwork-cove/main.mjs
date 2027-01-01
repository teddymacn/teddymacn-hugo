// main.mjs — DOM, input, overlays, fixed-step rAF loop, WebGL fallback and test hooks for Patchwork Cove.
(function () {
  const $ = (id) => document.getElementById(id);
  const root = $('game'), canvas = $('gl');
  const ovStart = $('ov-start'), ovPause = $('ov-pause'), ovEnd = $('ov-end'), ovWin = $('ov-win'), ovGl = $('ov-gl'), ovLost = $('ov-lost');
  const elScore = $('hud-score'), elCargo = $('hud-cargo'), elCargoLabel = $('hud-cargo-label'), elTimer = $('hud-time'), elHint = $('hud-hint');
  const elPause = $('btn-pause'), elBoostFill = $('boost-fill'), elBoostMeter = $('boost-meter'), elBoostBtn = $('btn-boost');
  const elJoy = $('joystick'), elKnob = $('joy-knob'), elSr = $('sr-status');
  const elStart = $('btn-start'), elResume = $('btn-resume'), elRestartPause = $('btn-restart-pause'), elRestart = $('btn-restart'), elReplay = $('btn-replay');
  const elEndScore = $('end-score'), elEndLost = $('end-lost'), elEndCrates = $('end-crates'), elEndLostCount = $('end-lost-count');
  const elEndJumps = $('end-jumps'), elEndOrcas = $('end-orcas');
  const elWinScore = $('win-score'), elWinTime = $('win-time'), elWinCrates = $('win-crates');
  const elWinJumps = $('win-jumps'), elWinOrcas = $('win-orcas'), elWinSeed = $('win-seed');
  const hudEls = { score: elScore, cargo: elCargo, cargoLabel: elCargoLabel, hint: elHint, timer: elTimer, boostFill: elBoostFill, boostMeter: elBoostMeter, boostBtn: elBoostBtn };

  const params = new URLSearchParams(location.search);
  const seedParam = params.get('seed');
  const noWebgl = params.get('nowebgl') === '1';
  const artParam = params.get('art') === 'bob' ? 'bob' : 'classic';
  const animSeed = (Number(params.get('animseed')) >>> 0) || 20270101;
  const urlSeed = (seedParam !== null && seedParam !== '' && isFinite(Number(seedParam))) ? (Number(seedParam) >>> 0) : PC_DEFAULT_SEED;
  const sim = pcCreateSim(urlSeed);

  let renderer = null, glOk = false, glLost = false, manual = false, hidden = document.hidden, offscreen = false;
  let rafId = 0, lastNow = 0, acc = 0, autoPausedByLoss = false;
  let finished = false, finishCount = 0;
  let renderScale = 1, dprCap = 2, touchMode = false, frameMs = 16.7, adaptFrames = 0, warmupFrames = 0, lastAdaptAt = 0;
  const keys = new Set();
  let joyId = null, jx = 0, jy = 0, boostHeld = false;
  let srPickup = 0, srBank = 0, srOrca = 0;

  function detectTouch() {
    const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    return coarse || (navigator.maxTouchPoints || 0) > 0 || window.innerWidth < 700 || touchMode;
  }

  function setStatus(status) {
    root.dataset.status = status;
    if (!glOk) return;
    ovStart.hidden = status !== 'ready';
    ovPause.hidden = status !== 'paused';
    ovEnd.hidden = status !== 'ended';
    ovWin.hidden = status !== 'won';
  }

  function setHint() {
    pcUpdateHud(sim, hudEls);
  }

  function formatTime(sec) {
    const secs = Math.max(0, Math.ceil(sec - 1e-6));
    return Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
  }

  function setSeedLabels() {
    $('start-seed').textContent = 'Seed ' + urlSeed + ' · 60 seconds';
    $('pause-seed').textContent = 'Seed ' + sim.seed;
    $('end-seed').textContent = 'Seed ' + sim.seed + ' · 60-second run';
  }

  function resize(force) {
    touchMode = detectTouch();
    root.classList.toggle('touch', touchMode);
    setHint();
    dprCap = touchMode ? 1.5 : 2;
    if (!renderer) return;
    const cw = Math.max(1, window.innerWidth), ch = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    const pw = Math.max(1, Math.min(2800, Math.round(cw * dpr * renderScale)));
    const ph = Math.max(1, Math.min(1800, Math.round(ch * dpr * renderScale)));
    if (force || pw !== renderer.W || ph !== renderer.H) {
      pcResizeRenderer(renderer, pw, ph, dpr);
      drawOnce(0);
    }
  }

  function drawOnce(dt) {
    if (renderer && glOk && !glLost) pcDrawFrame(renderer, sim, dt || 0);
    pcUpdateHud(sim, hudEls);
  }

  function fillEndOverlay() {
    const sum = pcSummarize(sim);
    elEndScore.textContent = String(sum.finalScore === null ? sum.banked : sum.finalScore);
    if (sum.lostCount > 0) {
      elEndLost.textContent = 'Unbanked cargo lost at the bell: ' + sum.lostCount + (sum.lostCount === 1 ? ' crate' : ' crates') + ' (' + sum.lostValue + ' pts not counted).';
      elEndLost.classList.add('lost');
    } else {
      elEndLost.textContent = sum.cratesCollected > 0 ? 'Every crate you carried was banked. Nice landing!' : 'No cargo banked this run. Grab a crate and head for the ring!';
      elEndLost.classList.remove('lost');
    }
    elEndCrates.textContent = sum.cratesCollected + ' / ' + sum.cratesTotal;
    elEndLostCount.textContent = sum.lostCount + (sum.lostCount === 1 ? ' crate' : ' crates');
    elEndJumps.textContent = String(sum.rampJumps);
    elEndOrcas.textContent = String(sum.orcaReached);
    setSeedLabels();
  }

  function fillWinOverlay() {
    const sum = pcSummarize(sim);
    const timeStr = formatTime(sim.remaining);
    elWinScore.textContent = String(sum.finalScore === null ? sum.banked : sum.finalScore);
    elWinTime.textContent = timeStr;
    elWinCrates.textContent = sum.bankedCrates + ' / ' + sum.totalCrates;
    elWinJumps.textContent = String(sum.rampJumps);
    elWinOrcas.textContent = String(sum.orcaReached);
    elWinSeed.textContent = 'Seed ' + sim.seed + ' · won with ' + timeStr + ' left';
  }

  function syncSr(force) {
    if (sim.bankEvents.length) {
      const last = sim.bankEvents[sim.bankEvents.length - 1];
      if (last.id > srBank) {
        srBank = last.id;
        elSr.textContent = 'Banked ' + last.value + ' points from ' + last.count + (last.count === 1 ? ' crate.' : ' crates.');
        return;
      }
    }
    if (sim.pickupEvents.length) {
      const last = sim.pickupEvents[sim.pickupEvents.length - 1];
      if (last.id > srPickup) {
        srPickup = last.id;
        elSr.textContent = 'Picked up a crate. ' + sim.carried.length + ' carried, ' + sim.banked + ' banked.';
        return;
      }
    }
    if (sim.orcaEvents.length) {
      const last = sim.orcaEvents[sim.orcaEvents.length - 1];
      if (last.id > srOrca) {
        srOrca = last.id;
        elSr.textContent = 'A friendly orca is surfacing. Its wave will rock the boat.';
        return;
      }
    }
    if (force) elSr.textContent = force;
  }

  function resetSrCursors() { srPickup = 0; srBank = 0; srOrca = 0; }

  function focusGame() {
    try {
      if (document.activeElement && document.activeElement !== document.body && document.activeElement.blur) document.activeElement.blur();
      root.focus({ preventScroll: true });
    } catch (e) { /* ignore */ }
  }
  function focusEl(el) { try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }

  function zeroInput() {
    keys.clear(); joyId = null; jx = 0; jy = 0; boostHeld = false;
    elKnob.style.transform = 'translate(0px, 0px)';
    elBoostBtn.classList.remove('pressed');
    pcSetInput(sim, { x: 0, y: 0, boost: false });
  }

  function applyInput() {
    if (sim.status !== 'running' || manual) return;
    let x = 0, y = 0;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
    pcSetInput(sim, { x: pcClamp(x + jx, -1, 1), y: pcClamp(y + jy, -1, 1), boost: keys.has('Space') || boostHeld });
  }

  function startRun(seed) {
    const sd = (seed === undefined || seed === null || !isFinite(Number(seed))) ? urlSeed : (Number(seed) >>> 0);
    pcResetSim(sim, sd);
    sim.status = 'running';
    finished = false;
    finishCount = 0;
    manual = false;
    zeroInput();
    resetSrCursors();
    if (renderer) pcResetVisual(renderer, sim);
    setSeedLabels();
    setStatus('running');
    pcUpdateHud(sim, hudEls);
    focusGame();
    resize(false);
    drawOnce(0);
    startLoop();
  }

  function restartRun(seed) {
    startRun(seed === undefined || seed === null ? sim.seed : seed);
  }

  function pauseRun() {
    if (sim.status !== 'running') return;
    sim.status = 'paused';
    stopLoop();
    zeroInput();
    setStatus('paused');
    focusEl(elResume);
  }

  function resumeRun() {
    if (sim.status !== 'paused') return;
    sim.status = 'running';
    manual = false;
    setStatus('running');
    focusGame();
    startLoop();
  }

  function togglePause() {
    if (sim.status === 'running') pauseRun();
    else if (sim.status === 'paused') resumeRun();
  }

  function startLoop() {
    if (rafId || manual || hidden || offscreen || glLost || !renderer || !glOk || sim.status !== 'running') return;
    lastNow = performance.now();
    acc = 0;
    rafId = requestAnimationFrame(frame);
  }
  function stopLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function finishRun(kind, render) {
    if (finished) return;
    finished = true;
    finishCount++;
    stopLoop();
    zeroInput();
    setStatus(kind);
    if (kind === 'won') fillWinOverlay(); else fillEndOverlay();
    pcUpdateHud(sim, hudEls);
    if (render !== false) drawOnce(0);
    if (kind === 'won') {
      const timeStr = formatTime(sim.remaining);
      syncSr('Victory! All ' + sim.totalCrates + ' crates banked. Final score ' + sim.banked + ' with ' + timeStr + ' remaining.');
      focusEl(elReplay);
    } else {
      syncSr('Time is up. Final banked score ' + sim.banked + '. Lost cargo ' + sim.lostCount + ' crates.');
      focusEl(elRestart);
    }
  }

  function onEnded() { finishRun('ended'); }
  function onWon() { finishRun('won'); }

  function adapt(raw) {
    warmupFrames++;
    if (warmupFrames < 40) return;
    frameMs += ((raw * 1000) - frameMs) * 0.08;
    adaptFrames++;
    if (adaptFrames < 36) return;
    adaptFrames = 0;
    const now = performance.now();
    if (now - lastAdaptAt < 1200) return;
    if (frameMs > 24 && renderScale > 0.56) {
      renderScale = Math.max(0.55, +(renderScale - 0.15).toFixed(2));
      lastAdaptAt = now;
      resize(true);
    } else if (frameMs < 14.5 && renderScale < 1) {
      renderScale = Math.min(1, +(renderScale + 0.1).toFixed(2));
      lastAdaptAt = now;
      resize(true);
    }
  }

  function frame(now) {
    rafId = 0;
    if (sim.status !== 'running' || manual || hidden || offscreen || glLost || !renderer || !glOk) return;
    const raw = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    acc += raw;
    let steps = 0;
    while (acc >= PC_DT && steps < 5 && sim.status === 'running') {
      pcStepSim(sim, PC_DT);
      acc -= PC_DT;
      steps++;
    }
    if (acc > PC_DT * 5) acc = 0;
    pcDrawFrame(renderer, sim, raw);
    pcUpdateHud(sim, hudEls);
    syncSr();
    adapt(raw);
    if (sim.status === 'ended') { onEnded(); return; }
    if (sim.status === 'won') { onWon(); return; }
    if (sim.status === 'running' && !manual && !hidden && !offscreen && !glLost) rafId = requestAnimationFrame(frame);
  }

  // ---------- keyboard ----------
  const GAME_KEYS = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Space: 1 };
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const st = sim.status;
    if (st === 'won' && (e.code === 'Space' || GAME_KEYS[e.code])) { e.preventDefault(); return; }
    if (st !== 'running' && st !== 'paused') return;
    if (e.code === 'KeyP' || e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) togglePause();
      return;
    }
    if (!GAME_KEYS[e.code] || st !== 'running') return;
    const ae = document.activeElement;
    if ((e.code === 'Space' || e.code === 'Enter') && ae && ae.tagName === 'BUTTON') return;
    e.preventDefault();
    if (manual) return;
    if (!keys.has(e.code)) { keys.add(e.code); applyInput(); }
  });
  window.addEventListener('keyup', (e) => {
    if (keys.has(e.code)) { keys.delete(e.code); applyInput(); }
  });
  window.addEventListener('blur', () => {
    keys.clear();
    if (joyId !== null) { joyId = null; jx = 0; jy = 0; elKnob.style.transform = 'translate(0px, 0px)'; }
    boostHeld = false;
    elBoostBtn.classList.remove('pressed');
    applyInput();
  });

  // ---------- touch / pointer controls ----------
  function updateJoy(e) {
    const r = elJoy.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const max = Math.max(12, r.width / 2 - 8);
    let dx = (e.clientX - cx) / max, dy = (e.clientY - cy) / max;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    const dead = 0.12;
    jx = Math.abs(dx) < dead ? 0 : dx;
    jy = Math.abs(dy) < dead ? 0 : -dy;
    elKnob.style.transform = 'translate(' + (dx * max * 0.62).toFixed(1) + 'px,' + (dy * max * 0.62).toFixed(1) + 'px)';
    applyInput();
  }
  function endJoy(e) {
    if (joyId === null || (e && e.pointerId !== undefined && e.pointerId !== joyId)) return;
    joyId = null; jx = 0; jy = 0;
    elKnob.style.transform = 'translate(0px, 0px)';
    applyInput();
  }
  elJoy.addEventListener('pointerdown', (e) => {
    touchMode = true; root.classList.add('touch'); setHint();
    e.preventDefault();
    if (sim.status !== 'running' || manual) return;
    if (joyId !== null) return;
    joyId = e.pointerId;
    try { elJoy.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    updateJoy(e);
  });
  elJoy.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyId) return;
    e.preventDefault();
    updateJoy(e);
  });
  elJoy.addEventListener('pointerup', endJoy);
  elJoy.addEventListener('pointercancel', endJoy);
  elJoy.addEventListener('lostpointercapture', endJoy);

  function endBoost() {
    if (!boostHeld) return;
    boostHeld = false;
    elBoostBtn.classList.remove('pressed');
    applyInput();
  }
  elBoostBtn.addEventListener('pointerdown', (e) => {
    touchMode = true; root.classList.add('touch'); setHint();
    e.preventDefault();
    if (sim.status !== 'running' || manual) return;
    try { elBoostBtn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    boostHeld = true;
    elBoostBtn.classList.add('pressed');
    applyInput();
  });
  elBoostBtn.addEventListener('pointerup', endBoost);
  elBoostBtn.addEventListener('pointercancel', endBoost);
  elBoostBtn.addEventListener('lostpointercapture', endBoost);
  elBoostBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  elJoy.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') { touchMode = true; root.classList.add('touch'); setHint(); }
    focusGame();
  });

  // ---------- buttons ----------
  elStart.addEventListener('click', () => startRun());
  elResume.addEventListener('click', () => resumeRun());
  elRestartPause.addEventListener('click', () => startRun(sim.seed));
  elRestart.addEventListener('click', () => startRun(sim.seed));
  elReplay.addEventListener('click', () => startRun(sim.seed));
  elPause.addEventListener('click', () => togglePause());

  // ---------- visibility / offscreen / resize ----------
  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden;
    if (hidden) {
      if (sim.status === 'running') pauseRun();
      stopLoop();
    } else if (sim.status === 'running' && !manual) {
      startLoop();
    }
  });
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      const vis = entries[0] && entries[0].isIntersecting;
      offscreen = !vis;
      if (offscreen) {
        if (sim.status === 'running') pauseRun();
        stopLoop();
      } else if (sim.status === 'running' && !manual && !hidden) {
        startLoop();
      }
    }, { threshold: 0.01 });
    io.observe(canvas);
  }
  window.addEventListener('resize', () => { resize(false); drawOnce(0); });
  window.addEventListener('orientationchange', () => { setTimeout(() => { resize(true); drawOnce(0); }, 120); });

  // ---------- WebGL context loss / restore ----------
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (!glOk) return;
    glLost = true;
    autoPausedByLoss = sim.status === 'running';
    if (sim.status === 'running') {
      sim.status = 'paused';
      stopLoop();
      zeroInput();
      setStatus('paused');
    }
    ovLost.hidden = false;
  }, false);
  canvas.addEventListener('webglcontextrestored', () => {
    if (!glOk || !renderer) return;
    try {
      pcInitRenderer(renderer);
      glLost = false;
      ovLost.hidden = true;
      resize(true);
      if (autoPausedByLoss && sim.status === 'paused') {
        autoPausedByLoss = false;
        sim.status = 'running';
        setStatus('running');
        focusGame();
        startLoop();
      }
      drawOnce(0);
    } catch (err) {
      glLost = false;
      ovLost.hidden = true;
      showNoGl();
    }
  }, false);

  function showNoGl() {
    glOk = false;
    renderer = null;
    stopLoop();
    root.classList.add('nogl');
    ovGl.hidden = false;
  }

  // ---------- test hooks ----------
  function getState() {
    const snap = pcSnapshot(sim);
    snap.manual = manual;
    snap.gl = glOk && !glLost;
    snap.renderScale = renderScale;
    snap.dpr = renderer ? renderer.dpr : 1;
    snap.canvas = renderer ? [renderer.W, renderer.H] : null;
    snap.tris = renderer ? renderer.tris : 0;
    snap.art = renderer ? renderer.art : null;
    snap.animT = renderer ? +renderer.animT.toFixed(4) : 0;
    snap.animSeed = renderer ? renderer.animSeed : 0;
    snap.loop = !!rafId;
    snap.finished = finished;
    snap.finishCount = finishCount;
    snap.winOverlay = !ovWin.hidden;
    snap.endOverlay = !ovEnd.hidden;
    return snap;
  }
  window.__patchworkCove = {
    start(seed) { startRun(seed); return getState(); },
    pause() { pauseRun(); return getState(); },
    resume() { resumeRun(); return getState(); },
    restart(seed) { restartRun(seed); return getState(); },
    getState,
    setInput(o) { pcSetInput(sim, o || {}); },
    step(n, opts) {
      manual = true;
      stopLoop();
      const count = Math.max(0, Math.floor(Number(n) || 0));
      const render = !opts || opts.render !== false;
      if (sim.status === 'running') {
        for (let i = 0; i < count && sim.status === 'running'; i++) pcStepSim(sim, PC_DT);
      }
      if (sim.status === 'ended') {
        finishRun('ended', render);
      } else if (sim.status === 'won') {
        finishRun('won', render);
      } else {
        if (render) drawOnce(0);
        pcUpdateHud(sim, hudEls);
        syncSr();
      }
      return getState();
    },
    getSummary() { return pcSummarize(sim); },
    probePixels() {
      if (!renderer || !glOk || glLost) return { ok: false, reason: glLost ? 'context-lost' : 'no-webgl' };
      resize(false);
      return pcProbePixels(renderer, sim);
    },
    setArtTime(t) { if (renderer) { renderer.animT = Number(t) || 0; drawOnce(0); } return renderer ? renderer.animT : 0; },
    artTimeline(n) { return renderer ? pcArtTimeline(renderer.animSeed, Math.max(0, Math.floor(Number(n) || 0))) : []; },
    defaultSeed: PC_DEFAULT_SEED,
    urlSeed,
    version: 1,
  };

  // ---------- boot ----------
  async function boot() {
    // Viewport meta only when the game is the top-level document: inside an embed iframe the
    // iframe's own CSS box is the viewport (a viewport meta there would rescale the layout).
    try {
      if (window.top === window && !document.querySelector('meta[name="viewport"]')) {
        const mv = document.createElement('meta');
        mv.name = 'viewport';
        mv.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
        document.head.appendChild(mv);
      }
    } catch (e) { /* ignore */ }
    touchMode = detectTouch();
    root.classList.toggle('touch', touchMode);
    setHint();
    setSeedLabels();
    pcUpdateHud(sim, hudEls);
    let gl = null;
    if (!noWebgl) {
      try { gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false }); }
      catch (err) { gl = null; }
    }
    if (gl) {
      try {
        let art = artParam;
        if (art === 'bob') {
          try { await pcLoadBobArt(); } catch (err) { art = 'classic'; }
        }
        renderer = pcCreateRenderer(gl, canvas, art, animSeed);
        glOk = true;
      } catch (err) {
        renderer = null; glOk = false;
      }
    }
    if (renderer && glOk) {
      root.dataset.status = 'ready';
      resize(true);
      pcResetVisual(renderer, sim);
      drawOnce(0);
      // Iframes can be laid out after their document boots (e.g. 1x1 at first paint): track the
      // container size and re-check once after boot so the canvas always fills the frame.
      if ('ResizeObserver' in window) {
        try { new ResizeObserver(() => { resize(false); }).observe(root); } catch (err) { /* ignore */ }
      }
      setTimeout(() => { resize(false); if (!rafId) drawOnce(0); }, 80);
    } else {
      showNoGl();
    }
    document.documentElement.dataset.gameReady = '1';
  }
  boot();
})();
