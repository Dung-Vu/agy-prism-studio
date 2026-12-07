// Mascot Casting Stage (3D parallax WebGL2 + 2.5D fallback, on-demand loaded)
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G) return;

  const O = Object, M = Math, isFn = (v) => typeof v === 'function';
  const getWin = () => (typeof window !== 'undefined' ? window : G);
  const getFallbackArt = () => G.__agPrismMascotFallbackArt || getWin()?.__agPrismMascotFallbackArt || null;
  const resolveMascotArt = () => {
    const w = getWin();
    return G.__agPrismMascotArt || w?.__agPrismMascotArt || G.__agDualMascotRig?.mascotArt || w?.__agDualMascotRig?.mascotArt || getFallbackArt();
  };

  const STAGE_SLOTS = O.freeze([
    { key: 'c', toggleId: 'c', kind: 'clawd', cx: 72, i18nKey: 'mascotSpeciesCrab', fb: 'Claude Crab', hex: '#d97757', rayA: '249,115,22', rayB: '251,146,60', cheerPose: 'happy', cheerSym: 'spark' },
    { key: 'k', toggleId: 'k', kind: 'cat', cx: 196, i18nKey: 'mascotSpeciesCat', fb: 'Gemini Cat', hex: '#947fd6', rayA: '139,92,246', rayB: '56,189,248', cheerPose: 'happy', cheerSym: 'heart' },
    { key: 'd', toggleId: 'd', kind: 'dragon', cx: 320, i18nKey: 'mascotSpeciesDragon', fb: 'GPT Dragon', hex: '#d7dfef', rayA: '226,232,240', rayB: '45,212,191', cheerPose: 'dragonFlame', cheerSym: 'spark' },
    { key: 'w', toggleId: 'w', kind: 'whale', cx: 444, i18nKey: 'mascotSpeciesWhale', fb: 'DeepSeek Whale', hex: '#4e6fff', rayA: '59,130,246', rayB: '56,189,248', cheerPose: 'whaleSpout', cheerSym: 'spark' },
    { key: 'm', toggleId: 'minis', kind: 'minis', cx: 566, i18nKey: 'mascotStageMinisSlot', fb: 'Mini Crab Corner', hex: '#fb923c', rayA: '251,146,60', rayB: '245,158,11', cheerPose: 'trick', cheerSym: 'spark' },
  ]);

  const STAGE_PRESETS = [
    ['crab', 'mascotStagePresetDual', 'Classic Dual'],
    ['quad', 'mascotStagePresetQuad', 'All Four'],
    ['quad-minis', 'optMascotQuadMinis', 'Quad + Crabs'],
    ['off', 'mascotStagePresetOff', 'All Resting'],
  ];

  const createMascotCastingStage = ({
    doc,
    sec,
    foldBody,
    getMainBlocks,
    getLang,
    uiText,
    getCurMascot,
    setMascotValue,
    isLightThemeNow,
    syncRoot,
    handledGroupClicks,
    BTN,
    version,
    parseMascotSpec: parseSpecOpt,
    encodeMascotSpec: encodeSpecOpt,
    invokePrismRepoAction: invokeRepoOpt,
    skipInitialStageRequest = false,
  }) => {
    const STAGE_W = 640, STAGE_H = 360, FRAME_GAP_MS = 33;
    const win = doc.defaultView || getWin();
    const parseMascotSpec = isFn(parseSpecOpt) ? parseSpecOpt : (v) => G.__agPrismSettingsPanel?.parseMascotSpec?.(v) || { c: 1, k: 1, d: 0, w: 0, minis: false };
    const encodeMascotSpec = isFn(encodeSpecOpt) ? encodeSpecOpt : (v) => G.__agPrismSettingsPanel?.encodeMascotSpec?.(v) || 'crab';
    const invokePrismRepoAction = isFn(invokeRepoOpt) ? invokeRepoOpt : () => Promise.resolve({ offline: true });

    const sa = (e, k, v = '') => e.setAttribute(k, String(v));
    const ra = (e, k) => e.removeAttribute(k);
    const ap = (p, ...cs) => { for (const c of cs) if (c) p.appendChild(c); return p; };
    const css = (e, o) => { if (e?.style) O.assign(e.style, o); return e; };
    const mk = (tag, cls, txt, st) => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      if (txt !== undefined) el.textContent = txt;
      return st ? css(el, st) : el;
    };
    const nowMs = () => (typeof performance !== 'undefined' && isFn(performance.now) ? performance.now() : Date.now());
    const reqAF = (fn) => (win && isFn(win.requestAnimationFrame) ? win.requestAnimationFrame(fn) : typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(() => fn(nowMs()), 33));
    const canAF = (id) => {
      if (!id) return;
      if (win && isFn(win.cancelAnimationFrame)) win.cancelAnimationFrame(id);
      else if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
      else clearTimeout(id);
    };
    const isReducedMotion = () => {
      try {
        if (isFn(win?.__agPrismReducedMotion)) return Boolean(win.__agPrismReducedMotion(doc, win));
        const de = doc?.documentElement;
        if (de?.getAttribute?.('data-ag-cs-motion') === 'off') return true;
        if (de?.getAttribute?.('data-ag-cs-ignore-rm') === '1') return false;
        return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      } catch { return false; }
    };

    const BDR = '1px solid var(--ag-cs-border, rgba(148,163,184,0.28))';
    const view = mk('div', 'ag-cs-mascot-stage-view', undefined, { display: 'none', flexDirection: 'column', gap: '10px', padding: '4px 0 6px' });
    sa(view, 'data-ag-mascot-stage-view', '1');
    sa(view, 'hidden', '');
    view.hidden = true;

    // 1. Top bar
    const hdr = mk('div', '', undefined, { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' });
    sa(hdr, 'data-ag-stage-header', '1');
    const hdrLeft = mk('div', '', undefined, { display: 'flex', alignItems: 'center', gap: '8px' });
    const backBtn = mk('button', BTN, undefined, { display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '4px 10px', borderRadius: '8px', fontSize: '12px', fontWeight: '600', border: BDR, cursor: 'pointer' });
    backBtn.type = 'button';
    sa(backBtn, 'data-ag-mascot-stage-back', '1');
    const titleEl = mk('span', '', undefined, { fontSize: '13.5px', fontWeight: '700', letterSpacing: '0.01em' });
    sa(titleEl, 'data-ag-stage-title', '1');
    ap(hdrLeft, backBtn, titleEl);

    const hdrRight = mk('div', '', undefined, { display: 'flex', alignItems: 'center', gap: '6px' });
    const countPill = mk('span', '', undefined, { padding: '2px 8px', borderRadius: '999px', fontSize: '11.5px', fontWeight: '600', fontVariantNumeric: 'tabular-nums', border: '1px solid var(--ag-cs-border, rgba(148,163,184,0.26))', background: 'var(--ag-cs-surface-2, rgba(148,163,184,0.1))' });
    sa(countPill, 'data-ag-mascot-count', '1');
    const minisPill = mk('span', '', undefined, { padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: '600', border: '1px solid var(--ag-cs-border, rgba(148,163,184,0.24))' });
    sa(minisPill, 'data-ag-stage-minis-pill', '1');
    ap(hdrRight, countPill, minisPill);
    ap(hdr, hdrLeft, hdrRight);

    const hintEl = mk('div', '', undefined, { fontSize: '11.5px', opacity: '0.72', lineHeight: '1.4' });
    sa(hintEl, 'data-ag-stage-hint', '1');

    // 2. 16:9 widescreen HD-2D miniature tavern stage container
    const stageFrame = mk('div', '', undefined, { position: 'relative', width: '100%', aspectRatio: '16 / 9', borderRadius: '12px', overflow: 'hidden', border: '1px solid var(--ag-cs-border, rgba(148,163,184,0.32))', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08), 0 12px 28px rgba(0,0,0,0.32)', lineHeight: '0' });
    sa(stageFrame, 'data-ag-stage-frame', '1');

    const createStageCanvas = () => {
      const cv = mk('canvas', '', undefined, { width: '100%', height: '100%', aspectRatio: '16 / 9', display: 'block', imageRendering: 'pixelated', cursor: 'pointer' });
      sa(cv, 'data-ag-mascot-stage-canvas', '1');
      sa(cv, 'aria-label', 'Mascot Casting Stage');
      cv.width = 0; cv.height = 0;
      return cv;
    };
    let canvas = createStageCanvas();
    ap(stageFrame, canvas);

    // 3. 5-slot nameplate toggles & 4. Quick preset pills
    const dockGrid = mk('div', '', undefined, { display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '6px' });
    sa(dockGrid, 'data-ag-stage-dock', '1');
    const presetRow = mk('div', '', undefined, { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px', paddingTop: '2px' });
    sa(presetRow, 'data-ag-stage-presets', '1');
    ap(view, hdr, hintEl, stageFrame, dockGrid, presetRow);

    // Stage runtime state
    let isOpen = false, disposed = false, rafId = 0, lastDrawAt = 0, lastStepAt = 0, frameCount = 0, tickIdx = 0;
    let hoveredSlot = -1, lastArtSource = '', webglStage = null, webglBlocked = false, renderBackend = 'canvas2d';
    let ptrNormX = 0, ptrNormY = 0, ptrInside = false;

    const slotStates = STAGE_SLOTS.map((s, i) => ({
      key: s.key, light: 0, cheerUntil: 0, cheerStart: 0, farewellUntil: 0, rippleStart: 0,
      motes: Array.from({ length: 7 }, (_, j) => ({ x: (j * 17 + i * 11) % 72 - 36, y: (j * 23 + i * 19) % 210, spd: 0.24 + ((j + i) % 4) * 0.11, ph: j * 1.1 + i * 0.7 })),
      burst: [],
    }));
    const dockRefs = {}, presetBtns = [];
    const readRoster = () => parseMascotSpec(getCurMascot()) || { c: 1, k: 1, d: 0, w: 0, minis: false };
    const slotCountOf = (r, key) => (key === 'm' ? (r.minis ? 1 : 0) : r[key] > 0 ? 1 : 0);

    const triggerSlotAnim = (idx, kind, now = nowMs()) => {
      const st = slotStates[idx];
      if (!st) return;
      if (kind === 'cheer') {
        st.cheerStart = now; st.cheerUntil = now + 1150; st.farewellUntil = 0; st.rippleStart = now;
        st.burst = Array.from({ length: 9 }, (_, j) => ({ dx: (j - 4) * 5.8 + (j % 2 ? 2 : -2), vy: 0.85 + (j % 3) * 0.35, t: 0 }));
      } else if (kind === 'farewell') {
        st.farewellUntil = now + 520; st.cheerUntil = 0;
      }
    };

    const applyRosterChange = (nextRoster, ev) => {
      if (ev && typeof ev === 'object' && handledGroupClicks) handledGroupClicks.add(ev);
      const prevR = readRoster(), encoded = encodeMascotSpec(nextRoster);
      const cleanNext = parseMascotSpec(encoded) || { c: 0, k: 0, d: 0, w: 0, minis: false }, now = nowMs();
      STAGE_SLOTS.forEach((sl, idx) => {
        const before = slotCountOf(prevR, sl.key), after = slotCountOf(cleanNext, sl.key);
        if (after > before) triggerSlotAnim(idx, 'cheer', now);
        else if (after === 0 && before > 0) triggerSlotAnim(idx, 'farewell', now);
      });
      setMascotValue(encoded);
      syncStageControls();
      syncRoot();
      if (isOpen) drawStageFrame(now, true);
    };

    const toggleStageSlot = (idx, ev) => {
      const sl = STAGE_SLOTS[idx];
      if (!sl) return;
      const next = { ...readRoster() };
      if (sl.key === 'm') next.minis = !next.minis;
      else next[sl.key] = next[sl.key] > 0 ? 0 : 1;
      applyRosterChange(next, ev);
    };

    STAGE_SLOTS.forEach((sl, idx) => {
      const btn = mk('button', BTN, undefined, { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '5px', padding: '7px 6px', borderRadius: '10px', border: '1px solid var(--ag-cs-border, rgba(148,163,184,0.22))', background: 'var(--ag-cs-surface-2, rgba(148,163,184,0.06))', cursor: 'pointer', transition: 'border-color 140ms ease, background 140ms ease, box-shadow 140ms ease', minWidth: '0' });
      btn.type = 'button';
      sa(btn, 'data-ag-stage-slot', sl.key);
      sa(btn, 'data-ag-mascot-toggle', sl.toggleId);
      if (sl.key === 'm') sa(btn, 'data-ag-mascot-minis', '1');
      btn.addEventListener('pointerenter', () => { hoveredSlot = idx; if (isOpen && isReducedMotion()) drawStageFrame(nowMs(), true); });
      btn.addEventListener('pointerleave', () => { if (hoveredSlot === idx) hoveredSlot = -1; if (isOpen && isReducedMotion()) drawStageFrame(nowMs(), true); });
      btn.addEventListener('click', (ev) => { ev?.stopPropagation?.(); toggleStageSlot(idx, ev); });

      const topRow = mk('div', '', undefined, { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', width: '100%', minWidth: '0' });
      const dot = mk('span', '', undefined, { width: '7px', height: '7px', borderRadius: '2px', background: sl.hex, flexShrink: '0', boxShadow: sl.key === 'd' ? 'inset 0 0 0 1px rgba(30,25,54,0.32)' : 'none' });
      sa(dot, 'aria-hidden', 'true');
      const nameEl = mk('span', '', undefined, { fontSize: '11px', fontWeight: '700', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' });
      sa(nameEl, 'data-ag-mascot-label', sl.key);
      ap(topRow, dot, nameEl);

      const statePill = mk('span', '', undefined, { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '1px 8px', borderRadius: '999px', fontSize: '10px', fontWeight: '600', lineHeight: '1.45', border: '1px solid var(--ag-cs-border, rgba(148,163,184,0.24))', whiteSpace: 'nowrap' });
      sa(statePill, 'data-ag-stage-state', sl.key);
      ap(btn, topRow, statePill);
      dockRefs[sl.key] = { btn, dot, nameEl, statePill };
      ap(dockGrid, btn);
    });

    for (const [val, i18nKey, fb] of STAGE_PRESETS) {
      const pb = mk('button', BTN, undefined, { padding: '4px 10px', fontSize: '11px', fontWeight: '600', borderRadius: '999px', border: BDR, cursor: 'pointer', flex: '1 1 auto', textAlign: 'center' });
      pb.type = 'button'; sa(pb, 'data-ag-stage-preset', val);
      pb.addEventListener('click', (ev) => { ev?.stopPropagation?.(); applyRosterChange(parseMascotSpec(val) || { c: 0, k: 0, d: 0, w: 0, minis: false }, ev); });
      presetBtns.push({ btn: pb, val, i18nKey, fb });
      ap(presetRow, pb);
    }

    const syncStageControls = () => {
      const l = getLang(), u = uiText(l) || {}, r = readRoster(), encoded = encodeMascotSpec(r), total = r.c + r.k + r.d + r.w;
      sa(view, 'data-mascot-val', encoded);
      backBtn.textContent = `\u2190 ${u.mascotStageBackBtn || 'Back to Settings'}`;
      titleEl.textContent = u.mascotStageTitle || 'Mascot Casting Stage';
      hintEl.textContent = u.mascotStageHint || 'Click mascots in the tavern or badges below to toggle spotlights; move pointer for 3D parallax';
      countPill.textContent = String(u.mascotRosterCount || 'Main {n}/4').replace('{n}', String(total));
      sa(countPill, 'data-total', total);
      css(countPill, { borderColor: total >= 4 ? 'var(--ag-cs-accent, #60a5fa)' : 'var(--ag-cs-border, rgba(148,163,184,0.26))' });
      minisPill.textContent = `${u.mascotRosterMinis || '+3 Mini Crabs'}: ${r.minis ? (u.mascotStageActiveOn || 'On Stage') : (u.mascotStageActiveOff || 'Resting')}`;
      sa(minisPill, 'data-active', r.minis ? '1' : '0');
      css(minisPill, { borderColor: r.minis ? 'rgba(251,146,60,0.65)' : 'var(--ag-cs-border, rgba(148,163,184,0.24))', background: r.minis ? 'rgba(251,146,60,0.16)' : 'transparent' });

      for (const sl of STAGE_SLOTS) {
        const ref = dockRefs[sl.key];
        if (!ref) continue;
        const on = slotCountOf(r, sl.key) > 0;
        ref.nameEl.textContent = u[sl.i18nKey] || sl.fb;
        ref.statePill.textContent = on ? (u.mascotStageActiveOn || 'On Stage') : (u.mascotStageActiveOff || 'Resting');
        sa(ref.btn, 'aria-pressed', on); sa(ref.btn, 'data-active', on ? '1' : '0');
        if (on) sa(ref.btn, 'data-pressed'); else ra(ref.btn, 'data-pressed');
        css(ref.btn, {
          borderColor: on ? `rgba(${sl.rayA}, 0.68)` : 'var(--ag-cs-border, rgba(148,163,184,0.2))',
          background: on ? `rgba(${sl.rayA}, 0.14)` : 'var(--ag-cs-surface-2, rgba(148,163,184,0.04))',
          boxShadow: on ? `inset 0 1px 0 rgba(${sl.rayB}, 0.28), 0 0 12px rgba(${sl.rayA}, 0.14)` : 'none',
        });
        css(ref.statePill, {
          borderColor: on ? `rgba(${sl.rayB}, 0.65)` : 'var(--ag-cs-border, rgba(148,163,184,0.2))',
          background: on ? `rgba(${sl.rayA}, 0.24)` : 'transparent',
          opacity: on ? '1' : '0.68',
        });
      }

      for (const p of presetBtns) {
        p.btn.textContent = u[p.i18nKey] || p.fb;
        const act = encoded === p.val;
        sa(p.btn, 'aria-pressed', act);
        if (act) sa(p.btn, 'data-pressed'); else ra(p.btn, 'data-pressed');
        css(p.btn, {
          borderColor: act ? 'var(--ag-cs-accent, #60a5fa)' : 'var(--ag-cs-border, rgba(148,163,184,0.26))',
          background: act ? 'color-mix(in srgb, var(--ag-cs-accent, #60a5fa) 18%, transparent)' : 'transparent',
        });
      }
    };

    // Canvas coord mapping (250ms rect cache prevents pointermove reflow)
    let cRect = null, cRectAt = 0;
    const clrRect = () => { cRect = null; cRectAt = 0; };
    const getRect = () => {
      if (!isFn(canvas.getBoundingClientRect)) return null;
      const t = nowMs();
      if (cRect && t - cRectAt < 250 && cRect.width > 0 && cRect.height > 0) return cRect;
      const r = canvas.getBoundingClientRect();
      if (!r || !r.width || !r.height) return null;
      cRect = r; cRectAt = t; return r;
    };
    const pointerToNdc = (ev) => {
      const rect = ev ? getRect() : null;
      if (!rect) return null;
      const u = (ev.clientX - rect.left) / rect.width, v = (ev.clientY - rect.top) / rect.height;
      return u < 0 || u > 1 || v < 0 || v > 1 ? null : { u, v, nx: u * 2 - 1, ny: 1 - v * 2 };
    };
    const hitSlotFromEvent = (ev, prePt = null) => {
      const pt = prePt || pointerToNdc(ev);
      if (!pt) return -1;
      if (webglStage && isFn(webglStage.pickSlot)) { const hit3d = webglStage.pickSlot(pt.nx, pt.ny); if (hit3d >= 0) return hit3d; }
      return pt.v < 0.08 ? -1 : M.max(0, M.min(4, M.floor(pt.u * 5)));
    };
    const onCanvasPointerMove = (ev) => {
      if (!isOpen) return;
      const pt = pointerToNdc(ev);
      if (pt) { ptrNormX = pt.nx; ptrNormY = pt.ny; ptrInside = true; webglStage?.setPointer?.(pt.nx, pt.ny, true); }
      const hit = pt ? hitSlotFromEvent(ev, pt) : -1;
      if (hit !== hoveredSlot) { hoveredSlot = hit; if (isReducedMotion()) drawStageFrame(nowMs(), true); }
    };
    const onCanvasPointerLeave = () => {
      hoveredSlot = -1; ptrInside = false; ptrNormX = ptrNormY = 0;
      webglStage?.setPointer?.(0, 0, false);
      if (isOpen && isReducedMotion()) drawStageFrame(nowMs(), true);
    };
    const onCanvasClick = (ev) => {
      ev?.stopPropagation?.();
      if (!isOpen) return;
      clrRect();
      const hit = hitSlotFromEvent(ev);
      if (hit >= 0) toggleStageSlot(hit, ev);
    };
    const bindCanvasEvents = (cv) => {
      cv.addEventListener('pointermove', onCanvasPointerMove, { passive: true });
      cv.addEventListener('pointerleave', onCanvasPointerLeave, { passive: true });
      cv.addEventListener('click', onCanvasClick);
    };
    const unbindCanvasEvents = (cv) => {
      cv.removeEventListener?.('pointermove', onCanvasPointerMove);
      cv.removeEventListener?.('pointerleave', onCanvasPointerLeave);
      cv.removeEventListener?.('click', onCanvasClick);
    };
    bindCanvasEvents(canvas);

    const swapToFreshCanvas = () => {
      clrRect(); unbindCanvasEvents(canvas);
      const nextCv = createStageCanvas();
      if (canvas.parentNode) {
        if (isFn(canvas.parentNode.insertBefore)) canvas.parentNode.insertBefore(nextCv, canvas);
        else ap(stageFrame, nextCv);
        canvas.remove?.();
      } else ap(stageFrame, nextCv);
      canvas = nextCv; api.canvas = nextCv;
      bindCanvasEvents(canvas);
    };

    const handleWebglFallback = () => {
      webglBlocked = true;
      if (webglStage) { try { webglStage.dispose(); } catch {} webglStage = null; }
      renderBackend = 'canvas2d';
      swapToFreshCanvas();
      if (isOpen && !doc.hidden) drawStageFrame(nowMs(), true);
    };

    const ensureWebglStage = () => {
      if (webglStage || webglBlocked || disposed) return webglStage;
      const glEngine = G.__agOctopathStageWebGL || win?.__agOctopathStageWebGL;
      if (!glEngine || !isFn(glEngine.createStage)) return null;
      try {
        const inst = glEngine.createStage({
          canvas, doc, onContextLost: handleWebglFallback,
          onAtlasReady: () => { if (isOpen && !doc.hidden) drawStageFrame(nowMs(), true); },
        });
        if (inst) { webglStage = inst; renderBackend = 'webgl2'; webglStage.setPointer(ptrNormX, ptrNormY, ptrInside); return webglStage; }
      } catch {}
      renderBackend = 'canvas2d';
      return null;
    };

    const ensureCanvasBacking = () => {
      const dpr = M.min(win?.devicePixelRatio || 1, 1.5);
      const tw = M.round(STAGE_W * dpr), th = M.round(STAGE_H * dpr);
      if (canvas.width !== tw || canvas.height !== th) { canvas.width = tw; canvas.height = th; }
      return dpr;
    };

    const drawStageFrame = (now, force = false) => {
      if (!isOpen || disposed || doc.hidden || view.isConnected === false) { reclaimStageVram(); return; }
      if (!force && now - lastDrawAt < FRAME_GAP_MS) return;
      const dt = lastStepAt ? M.min(80, M.max(8, now - lastStepAt)) : 33;
      lastStepAt = now; lastDrawAt = now; frameCount += 1; tickIdx = M.floor(now / 150);

      const light = Boolean(isLightThemeNow()), reduced = isReducedMotion(), r = readRoster(), art = resolveMascotArt();
      lastArtSource = art?.source || 'unknown';

      const smoothK = M.min(1, dt / 110), slotInfos = [];
      for (let i = 0; i < STAGE_SLOTS.length; i++) {
        const sl = STAGE_SLOTS[i], st = slotStates[i], cnt = slotCountOf(r, sl.key), isHov = hoveredSlot === i;
        const targetLight = cnt > 0 ? 1 : isHov ? 0.45 : 0;
        st.light += (targetLight - st.light) * (reduced ? 1 : smoothK);
        if (M.abs(targetLight - st.light) < 0.01) st.light = targetLight;
        const cheering = st.cheerUntil > now, farewell = !cheering && st.farewellUntil > now;
        const cheerProg = cheering ? M.max(0, M.min(1, (now - st.cheerStart) / 1150)) : 0;
        const rippleProg = st.rippleStart && now - st.rippleStart < 780 ? (now - st.rippleStart) / 780 : 0;
        let pose = 'idle', jumpPx = 0, jumpWorld = 0, sym = null;
        if (cheering) {
          pose = sl.cheerPose; sym = sl.cheerSym;
          const arc = M.abs(M.sin(cheerProg * M.PI * 2));
          jumpPx = -M.round(arc * 16); jumpWorld = arc * 0.36;
        } else if (farewell) pose = 'wave';
        else if (cnt === 0) { pose = isHov ? 'tilt' : 'sleep'; if (pose === 'sleep') sym = (tickIdx + i) % 6 < 3 ? 'z1' : 'z2'; }
        else pose = isHov ? 'tilt' : 'idle';
        slotInfos.push({
          sl, st, cnt, isHov, light: st.light, cheering, farewell, cheerProg, rippleProg,
          kind: sl.kind, pose, sym, jumpPx, jumpWorld,
          breath: pose === 'idle' && (tickIdx + i * 3) % 14 === 0,
          blink: pose === 'idle' && (tickIdx + i * 5) % 22 === 0,
          animTick: tickIdx + i,
          clipTick: cheering ? M.floor((now - st.cheerStart) / 120) : tickIdx + i,
        });
      }

      // Prefer WebGL2 HD-2D 3D parallax pixel stage engine
      const glInst = ensureWebglStage();
      if (glInst && !glInst.isContextLost()) {
        if (glInst.render(now, { dt, light, reducedMotion: reduced, art, tickIdx, slotInfos })) { renderBackend = 'webgl2'; return; }
        handleWebglFallback(); return;
      }

      // 2.5D fallback engine
      renderBackend = 'canvas2d';
      const dpr = ensureCanvasBacking(), ctx = canvas.getContext?.('2d');
      if (!ctx) return;
      const hasGrad = isFn(ctx.createLinearGradient), hasRad = isFn(ctx.createRadialGradient), hasPoly = isFn(ctx.moveTo) && isFn(ctx.lineTo) && isFn(ctx.fill);
      const fr = (c, x, y, w, h) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
      const mkLG = (x0, y0, x1, y1, stops) => { const g = ctx.createLinearGradient(x0, y0, x1, y1); for (const [t, c] of stops) g.addColorStop(t, c); return g; };
      const mkRG = (x, y, r0, r1, stops) => { const g = ctx.createRadialGradient(x, y, r0, x, y, r1); for (const [t, c] of stops) g.addColorStop(t, c); return g; };

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, STAGE_W, STAGE_H);
      const parX = reduced || !ptrInside ? 0 : M.round(ptrNormX * 8);

      // Back wall, arch windows, hearth & bokeh
      fr(hasGrad ? mkLG(0, 0, 0, 248, light ? [[0, '#efe7d6'], [0.55, '#f6efe2'], [1, '#e6d8be']] : [[0, '#080b14'], [0.55, '#121829'], [1, '#1d2438']]) : (light ? '#f2eadc' : '#121726'), 0, 0, STAGE_W, 248);
      ctx.fillStyle = light ? 'rgba(138,108,72,0.06)' : 'rgba(255,255,255,0.025)';
      for (let y = 32; y < 238; y += 20) ctx.fillRect(0, y, STAGE_W, 1);
      for (const wx of [146, 494]) {
        const x0 = wx + M.round(parX * 0.35);
        fr(light ? '#cbb899' : '#252d44', x0 - 38, 34, 76, 134);
        fr(light ? '#b8d1eb' : '#102454', x0 - 32, 42, 64, 120);
        fr(light ? '#fff8dc' : '#dceeff', x0 - 12, 60, 10, 10);
        ctx.fillRect(x0 + 12, 82, 3, 3); ctx.fillRect(x0 - 16, 108, 3, 3);
      }
      const hx = 320 + M.round(parX * 0.5);
      fr(light ? '#a58d70' : '#2e3246', hx - 40, 152, 80, 96);
      fr('#181116', hx - 26, 174, 52, 72);
      fr('#e85d22', hx - 18, 212, 36, 30);
      fr('#ffbc42', hx - 10, 200 + (tickIdx % 2) * 3, 20, 34);
      if (hasRad) {
        const bokeh = [[52, 72, 16], [164, 54, 12], [274, 82, 18], [392, 60, 14], [510, 74, 16], [596, 56, 12]];
        for (let i = 0; i < bokeh.length; i++) {
          const [bx, by, br] = bokeh[i], drift = M.sin(now / 2600 + i * 1.4) * 4, px = bx + parX * 0.5;
          fr(mkRG(px, by + drift, 1, br, [[0, light ? 'rgba(245,180,92,0.18)' : 'rgba(251,191,36,0.14)'], [1, 'rgba(0,0,0,0)']]), px - br, by + drift - br, br * 2, br * 2);
        }
      }
      fr(light ? '#8c6d4f' : '#0f1320', 0, 0, STAGE_W, 14);
      fr(light ? '#b08e68' : '#232c44', 0, 14, STAGE_W, 3);

      // Perspective stage floor, front apron & raised mini-crab dais
      fr(hasGrad ? mkLG(0, 244, 0, 330, light ? [[0, '#d8c5a5'], [1, '#c4ad89']] : [[0, '#2a2029'], [1, '#18141f']]) : (light ? '#d2be9c' : '#1b1822'), 0, 244, STAGE_W, 86);
      fr(light ? 'rgba(92,66,38,0.18)' : 'rgba(255,255,255,0.06)', 0, 244, STAGE_W, 2);
      for (const py of [266, 288, 310]) ctx.fillRect(0, py, STAGE_W, 1);
      if (hasPoly && isFn(ctx.stroke)) {
        ctx.save(); ctx.strokeStyle = light ? 'rgba(92,66,38,0.14)' : 'rgba(255,255,255,0.045)'; ctx.lineWidth = 1;
        for (let i = 0; i <= 10; i++) {
          const topX = 32 + i * 57.6, botX = (topX - STAGE_W / 2) * 1.26 + STAGE_W / 2;
          ctx.beginPath(); ctx.moveTo(M.round(topX), 245); ctx.lineTo(M.round(botX), 328); ctx.stroke();
        }
        ctx.restore();
      }
      fr(light ? '#b59971' : '#322b3e', 0, 328, STAGE_W, 4);
      fr(light ? '#8d704c' : '#120f18', 0, 332, STAGE_W, 16);
      fr(light ? 'rgba(72,52,32,0.22)' : 'rgba(0,0,0,0.55)', 0, 348, STAGE_W, 12);

      const mX = 502, mW = 126, mY = 232;
      fr(light ? 'rgba(78,56,34,0.18)' : 'rgba(0,0,0,0.46)', mX - 6, mY + 12, mW + 10, 68);
      fr(light ? '#e2d0b2' : '#312b3d', mX, mY, mW, 66);
      fr(light ? '#79a878' : '#3a7d5c', mX, mY, mW, 4);
      fr(light ? '#9d7f57' : '#181421', mX, mY + 66, mW, 10);
      fr(light ? '#cfb791' : '#2a2436', mX - 12, mY + 26, 12, 44);
      fr(light ? '#9d7f57' : '#181421', mX - 12, mY + 70, 12, 6);

      // Per-slot floor halo, mascot sprite & volumetric spotlight
      for (let i = 0; i < slotInfos.length; i++) {
        const info = slotInfos[i];
        const { sl, st, cnt, isHov, cheering, farewell, pose, sym, jumpPx, breath, blink, clipTick } = info;
        const floorY = sl.key === 'm' ? 276 : 292;
        fr(light ? '#5e4934' : '#283148', sl.cx - 10, 14, 20, 6);
        fr(st.light > 0.05 ? `rgba(${sl.rayB}, ${0.35 + st.light * 0.65})` : (light ? '#9c8a74' : '#1b2030'), sl.cx - 7, 20, 14, 4);
        if (hasRad) {
          fr(mkRG(sl.cx, floorY + 2, 5, 44, [[0, light ? 'rgba(72,52,32,0.22)' : 'rgba(0,0,0,0.52)'], [1, 'rgba(0,0,0,0)']]), sl.cx - 46, floorY - 14, 92, 34);
          if (st.light > 0.03) {
            const glowR = 36 + st.light * 20, aBase = light ? 0.28 : 0.44;
            const gl = mkRG(sl.cx, floorY + 1, 2, glowR, [[0, `rgba(${sl.rayB}, ${(aBase * st.light).toFixed(3)})`], [0.55, `rgba(${sl.rayA}, ${(aBase * 0.48 * st.light).toFixed(3)})`], [1, 'rgba(0,0,0,0)']]);
            ctx.save(); ctx.translate(sl.cx, floorY + 1); ctx.scale(1, 0.38); fr(gl, -glowR, -glowR, glowR * 2, glowR * 2); ctx.restore();
          }
        }
        if (info.rippleProg > 0 && info.rippleProg < 1 && isFn(ctx.ellipse) && isFn(ctx.stroke)) {
          const rp = info.rippleProg;
          ctx.save(); ctx.strokeStyle = `rgba(${sl.rayB}, ${((1 - rp) * 0.78).toFixed(3)})`; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.ellipse(sl.cx, floorY + 1, 18 + rp * 42, 6 + rp * 15, 0, 0, M.PI * 2); ctx.stroke();
          if (rp > 0.16) {
            const rp2 = (rp - 0.16) / 0.84;
            ctx.strokeStyle = `rgba(${sl.rayA}, ${((1 - rp2) * 0.45).toFixed(3)})`; ctx.lineWidth = 1.2;
            ctx.beginPath(); ctx.ellipse(sl.cx, floorY + 1, 12 + rp2 * 32, 5 + rp2 * 11, 0, 0, M.PI * 2); ctx.stroke();
          }
          ctx.restore();
        }
        const shadeAlpha = cnt === 0 && !isHov && !farewell ? (light ? 0.56 : 0.46) : 1;
        ctx.save(); if (shadeAlpha < 1) ctx.globalAlpha = shadeAlpha;
        if (sl.key !== 'm') {
          art?.drawMainActor?.(ctx, sl.kind, pose, tickIdx + i, M.round(sl.cx / 4) - 8, M.round((floorY + jumpPx) / 4) - 10, 4, { clipTick, sym, breath, blink, noShadow: true });
        } else {
          const crabDefs = [{ id: 'cowboy', dx: -26, dy: 0, phase: 0 }, { id: 'shades', dx: 26, dy: 0, phase: 1 }, { id: 'wizard', dx: 0, dy: cnt > 0 ? -16 : 2, phase: 2 }];
          for (const cd of crabDefs) {
            const cJump = cheering ? -M.round(M.abs(M.sin((info.cheerProg + cd.phase * 0.18) * M.PI * 2)) * 12) : cnt > 0 && !reduced ? -M.round(M.max(0, M.sin(now / 420 + cd.phase * 1.6)) * 3) : 0;
            art?.drawMiniCrab?.(ctx, cd.id, cheering || isHov ? 'trick' : 'idle', M.round((sl.cx + cd.dx) / 2) - 8, M.round((floorY + cd.dy + cJump) / 2) - 8, 2);
          }
          if (cnt === 0 && !isHov && !farewell) {
            const zy = floorY - 38 - (tickIdx % 4 < 2 ? 0 : 2);
            fr(light ? '#6d6258' : '#a8a194', sl.cx + 14, zy, 6, 2);
            ctx.fillRect(sl.cx + 16, zy + 2, 2, 2); ctx.fillRect(sl.cx + 14, zy + 4, 6, 2);
          }
        }
        ctx.restore();

        if (st.light > 0.03 && hasPoly) {
          ctx.save(); if (!light) ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = hasGrad ? mkLG(sl.cx, 22, sl.cx, floorY + 10, [[0, `rgba(${sl.rayB}, ${((light ? 0.24 : 0.36) * st.light).toFixed(3)})`], [0.55, `rgba(${sl.rayA}, ${((light ? 0.11 : 0.17) * st.light).toFixed(3)})`], [1, 'rgba(0,0,0,0)']]) : `rgba(${sl.rayA}, ${(0.15 * st.light).toFixed(3)})`;
          ctx.beginPath(); ctx.moveTo(sl.cx - 12, 22); ctx.lineTo(sl.cx + 12, 22); ctx.lineTo(sl.cx + 58, floorY + 10); ctx.lineTo(sl.cx - 58, floorY + 10); ctx.closePath(); ctx.fill();
          if (hasGrad) {
            ctx.fillStyle = mkLG(sl.cx, 22, sl.cx, floorY, [[0, `rgba(${sl.rayB}, ${((light ? 0.18 : 0.28) * st.light).toFixed(3)})`], [1, 'rgba(0,0,0,0)']]);
            ctx.beginPath(); ctx.moveTo(sl.cx - 5, 22); ctx.lineTo(sl.cx + 5, 22); ctx.lineTo(sl.cx + 28, floorY + 2); ctx.lineTo(sl.cx - 28, floorY + 2); ctx.closePath(); ctx.fill();
          }
          for (const mt of st.motes) {
            if (!reduced) mt.y -= mt.spd * (dt / 16);
            if (mt.y < 0) mt.y = 210;
            const prog = mt.y / 210, tw = 0.45 + 0.55 * M.sin(now / 450 + mt.ph);
            fr(`rgba(${sl.rayB}, ${(tw * st.light * (light ? 0.65 : 0.84)).toFixed(3)})`, M.round(sl.cx + mt.x * (0.28 + prog * 0.72) + M.sin(now / 900 + mt.ph) * 4), M.round(32 + mt.y), 2, 2);
          }
          for (let bi = st.burst.length - 1; bi >= 0; bi--) {
            const b = st.burst[bi]; b.t += dt / 750;
            if (b.t >= 1) { st.burst.splice(bi, 1); continue; }
            fr(`rgba(${sl.rayB}, ${((1 - b.t) * 0.92).toFixed(3)})`, M.round(sl.cx + b.dx * (0.7 + b.t * 1.2)), M.round(floorY - 24 - b.t * 62 * b.vy), 2, 2);
          }
          ctx.restore();
        }
      }

      if (hasRad) fr(mkRG(STAGE_W / 2, STAGE_H * 0.52, STAGE_W * 0.28, STAGE_W * 0.64, [[0, 'rgba(0,0,0,0)'], [1, light ? 'rgba(92,68,42,0.16)' : 'rgba(5,7,14,0.58)']]), 0, 0, STAGE_W, STAGE_H);
    };

    const stopLoop = () => { if (rafId) { canAF(rafId); rafId = 0; } };
    const reclaimStageVram = () => {
      stopLoop();
      if (webglStage) { try { webglStage.dispose(); } catch {} webglStage = null; }
      canvas.width = 0; canvas.height = 0;
    };
    const stepLoop = (ts) => {
      rafId = 0;
      if (!isOpen || disposed || view.isConnected === false) { if (isOpen) closeStage(); else reclaimStageVram(); return; }
      if (doc.hidden) { reclaimStageVram(); return; }
      drawStageFrame(ts || nowMs(), false);
      if (isOpen && !disposed && !doc.hidden && !isReducedMotion()) rafId = reqAF(stepLoop);
    };
    const onDocKeyDown = (ev) => {
      if (!isOpen) return;
      if (view.isConnected === false) { closeStage(); return; }
      if (ev?.key === 'Escape') { ev.preventDefault?.(); ev.stopPropagation?.(); closeStage(); }
    };
    const onDocVisChange = () => {
      if (!isOpen) return;
      if (view.isConnected === false) { closeStage(); return; }
      if (doc.hidden) reclaimStageVram();
      else { drawStageFrame(nowMs(), true); if (!rafId && !isReducedMotion()) rafId = reqAF(stepLoop); }
    };

    let detachMos = [];
    const stopDetachObserver = () => {
      if (!detachMos.length) return;
      const list = detachMos; detachMos = [];
      for (let i = 0; i < list.length; i++) try { list[i].disconnect(); } catch {}
    };
    const startDetachObserver = () => {
      stopDetachObserver();
      const MO = win?.MutationObserver || (typeof MutationObserver === 'function' ? MutationObserver : null);
      if (!MO) return;
      const targets = new Set();
      for (let cur = view.parentNode || sec.parentNode, d = 0; cur && d < 24; cur = cur.parentNode, d++) {
        if (cur.nodeType === 1 || cur === doc.body) targets.add(cur);
        if (cur === doc.body) break;
      }
      if (doc.body) targets.add(doc.body);
      if (!targets.size) return;
      const onMut = () => { if (isOpen && view.isConnected === false) closeStage(); };
      for (const t of targets) try { const mo = new MO(onMut); mo.observe(t, { childList: true }); detachMos.push(mo); } catch {}
    };

    let stageLoadPromise = null, skipNextStageReq = Boolean(skipInitialStageRequest);
    const requestMascotStageIfNeeded = () => {
      if (disposed || webglBlocked || G.__agOctopathStageWebGL || win?.__agOctopathStageWebGL || stageLoadPromise) return;
      const wRef = win || getWin();
      const req = isFn(wRef?.__agPrismRepoAction)
        ? Promise.resolve().then(() => wRef.__agPrismRepoAction('request-mascot-stage'))
        : invokePrismRepoAction('request-mascot-stage', version).then((res) => {
            if (res?.offline && !G.__agOctopathStageWebGL && !wRef?.__agOctopathStageWebGL) {
              const sendSetting = wRef?.__agPrismSetting || wRef?.__agClaudeStyleSetting;
              if (isFn(sendSetting)) try { sendSetting(JSON.stringify({ action: 'request-mascot-stage' })); } catch {}
            }
            return res;
          });
      stageLoadPromise = req.then(() => {
        stageLoadPromise = null;
        if (!disposed && isOpen && !doc.hidden && !webglStage && (G.__agOctopathStageWebGL || win?.__agOctopathStageWebGL)) {
          if (renderBackend === 'canvas2d') swapToFreshCanvas();
          drawStageFrame(nowMs(), true);
          if (!rafId && !isReducedMotion()) rafId = reqAF(stepLoop);
        }
      }).catch(() => { stageLoadPromise = null; });
    };

    const openStage = () => {
      if (disposed || isOpen) return;
      isOpen = true; clrRect();
      win?.addEventListener?.('resize', clrRect, { passive: true });
      for (const blk of getMainBlocks()) { if (!blk) continue; blk.hidden = true; sa(blk, 'hidden', ''); css(blk, { display: 'none' }); }
      view.hidden = false; ra(view, 'hidden'); css(view, { display: 'flex' });
      const r = readRoster();
      STAGE_SLOTS.forEach((sl, idx) => { slotStates[idx].light = slotCountOf(r, sl.key) > 0 ? 1 : 0; slotStates[idx].cheerUntil = slotStates[idx].farewellUntil = 0; });
      syncStageControls();
      doc.addEventListener?.('keydown', onDocKeyDown, true);
      doc.addEventListener?.('visibilitychange', onDocVisChange);
      startDetachObserver();
      if (skipNextStageReq) skipNextStageReq = false;
      else requestMascotStageIfNeeded();
      if (!doc.hidden) { drawStageFrame(nowMs(), true); if (!isReducedMotion()) rafId = reqAF(stepLoop); }
    };

    const closeStage = () => {
      if (!isOpen) return;
      isOpen = false; hoveredSlot = -1; ptrInside = false; clrRect();
      win?.removeEventListener?.('resize', clrRect);
      stopDetachObserver(); reclaimStageVram();
      doc.removeEventListener?.('keydown', onDocKeyDown, true);
      doc.removeEventListener?.('visibilitychange', onDocVisChange);
      view.hidden = true; sa(view, 'hidden', ''); css(view, { display: 'none' });
      for (const blk of getMainBlocks()) { if (!blk) continue; blk.hidden = false; ra(blk, 'hidden'); css(blk, { display: '' }); }
      if (sec.isConnected !== false) syncRoot();
    };

    const disposeStage = () => {
      if (disposed) return;
      closeStage();
      win?.removeEventListener?.('resize', clrRect);
      stopDetachObserver(); disposed = true;
      unbindCanvasEvents(canvas); reclaimStageVram();
    };

    backBtn.addEventListener('click', (ev) => { ev?.stopPropagation?.(); closeStage(); });
    ap(foldBody, view);
    const api = {
      el: view, canvas, open: openStage, close: closeStage, dispose: disposeStage, sync: syncStageControls,
      isOpen: () => isOpen, getActiveRafId: () => rafId, getFrameCount: () => frameCount,
      getBackend: () => renderBackend, getWebGLStats: () => (webglStage ? webglStage.getStats() : null),
      getArtSource: () => lastArtSource || resolveMascotArt()?.source || 'ch9-fallback',
      getSlotStates: () => slotStates.map((s) => ({ key: s.key, light: s.light, cheering: s.cheerUntil > nowMs(), farewell: s.farewellUntil > nowMs() })),
      setPointer: (nx, ny, inside = true) => { ptrNormX = nx; ptrNormY = ny; ptrInside = Boolean(inside); webglStage?.setPointer?.(nx, ny, Boolean(inside)); },
      hoverSlot: (idx) => { hoveredSlot = idx; if (isOpen) drawStageFrame(nowMs(), true); },
      clickSlot: (idx) => { if (isOpen) toggleStageSlot(idx); },
      renderNow: () => { if (isOpen) drawStageFrame(nowMs(), true); },
    };
    sec.__agMascotStageApi = api;
    return api;
  };

  const exported = { STAGE_SLOTS, createMascotCastingStage, getFallbackArt, resolveMascotArt };
  G.__agPrismMascotCastingStage = exported;
  if (typeof window !== 'undefined' && window !== G) window.__agPrismMascotCastingStage = exported;
  if (typeof module === 'object' && module.exports) module.exports = exported;
})(typeof globalThis !== 'undefined' ? globalThis : window);
