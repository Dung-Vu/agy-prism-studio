// AGY Prism Studio — Zero-StyleRecalc 300Hz GPU Canvas Prism Rim & Orchestrator Rim Module (prism-rim-canvas.js)
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G) return;

  const LB = '59,130,246', LV = '124,58,237';
  const RIM_PALETTES = Object.fromEntries(
    (
      'default|0=rgba(255,255,255,.96)/.24=#4285F4/.5=#9B72CB/.74=#EA4335/.92=#FBBC04/1=rgba(251,188,4,0)|0=#0EA5E9/.24=#2563EB/.5=#7C3AED/.76=#E11D48/.92=#D97706/1=;' +
      'warm|0=rgba(255,246,238,.95)/.26=#F6BD60/.54=#F0A37E/.82=#D97757/1=rgba(217,119,87,0)|0=#F59E0B/.26=#D97706/.56=#EA580C/.84=#C25934/1=;' +
      'cobalt|0=rgba(240,249,255,.96)/.26=#7CE2FF/.56=#4285F4/.86=#1B49B2/1=rgba(27,73,178,0)|0=#0EA5E9/.26=#0284C7/.56=#2563EB/.86=#4F46E5/1=;' +
      'iris|0=rgba(245,243,255,.95)/.26=#DDD6FE/.56=#A58AF8/.86=#6D28D9/1=rgba(109,40,217,0)|0=#8B5CF6/.26=#7C3AED/.56=#9333EA/.86=#DB2777/1=;' +
      'amber|0=rgba(255,251,235,.95)/.26=#FDE68A/.56=#F2B84B/.86=#D97706/1=rgba(217,119,6,0)|0=#F59E0B/.26=#D97706/.56=#EA580C/.86=#B45309/1=;' +
      'mono|0=rgba(248,250,252,.92)/.28=#E2E8F0/.6=#94A3B8/.88=#64748B/1=rgba(100,116,139,0)|0=#334155/.28=#475569/.6=#64748B/.88=#94A3B8/1='
    )
      .split(';')
      .map((b) => {
        const [k, d, l] = b.split('|');
        const p = (x) => { let q = ''; return x.split('/').map((t) => { const [u, v] = t.split('='); return [+u, v ? (q = v) : q + '00']; }); };
        return [k, { dark: p(d), light: p(l) }];
      })
  );

  const isFn = (v) => typeof v === 'function', mn = Math.min, mx = Math.max, ab = Math.abs, T = (f) => { try { return f(); } catch {} };
  const ga = (e, k) => e?.getAttribute?.(k), ra = (e, k) => e?.removeAttribute?.(k), dis = (e) => !e || e.isConnected === false;
  const gbr = (e) => e?.getBoundingClientRect?.(), pNow = () => performance.now();
  const edgeD = (lx, ly, w, h) => Math.hypot(lx < 0 ? -lx : lx > w ? lx - w : 0, ly < 0 ? -ly : ly > h ? ly - h : 0);
  const addS = (g, a) => { for (let i = 0; i < a.length; i += 2) g.addColorStop(a[i], a[i + 1]); return g; };
  const palS = (g, tk, dk) => { for (const [o, c] of (RIM_PALETTES[tk] || RIM_PALETTES.default)[dk ? 'dark' : 'light']) g.addColorStop(o, c); return g; };
  const rg = (rgb, a) => `rgba(${rgb},${a.toFixed(4)})`;
  const fillRad = (ctx, cx, cy, r, w, h, st) => {
    const x0 = cx > r ? (cx - r) | 0 : 0, y0 = cy > r ? (cy - r) | 0 : 0;
    const x1 = mn(w, Math.ceil(cx + r)), y1 = mn(h, Math.ceil(cy + r));
    if (x1 <= x0 || y1 <= y0) return;
    ctx.fillStyle = addS(ctx.createRadialGradient(cx, cy, 0, cx, cy, r), st);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  };
  const CS = 'data-ag-cs-', PB = CS + 'prism-box', PM = CS + 'prism-mirror', RF = CS + 'prism-reflect', CV_A = CS + 'prism-cv', CV_C = 'ag-cs-prism-rim-cv', CV_S = '.' + CV_C;
  const CAP = { capture: true, passive: true };

  const parseAmbientScale = (r) =>
    G.__agPrismRipple?.parseAmbientScale
      ? G.__agPrismRipple.parseAmbientScale(r)
      : r == null || r === ''
      ? 1
      : mx(0, mn(1, +r > 1 ? +r / 100 : Number.isFinite(+r) ? +r : 1));

  function createPrismRimCanvasController({
    isDestroyed, isDarkTheme, motionReduced, getMinFrameGapMs, getAmbientIntensity, getAccentTone,
    canMountRealCanvas, setAttrIfChanged, runGuardedMut, getActiveCrystalTrack, setCrystalPointerClient,
    onPointerActivity, onComposerRimUpdate,
  }) {
    const ptr = { x: -9999, y: -9999 };
    let prismRaf = 0, idleT = 0, gapT = 0, drawAt = 0, pDirty = true, cacheAt = 0, rectAt = 0, dpx = -9999, dpy = -9999, brSig = '';
    let pBoxes = [], orchE = null, boxRo = null, spIoI = null, cSig = '0';
    const obsSet = new Set(), layObsSet = new Set(), trkCvs = new Set(), spObs = new Set(), spVis = new Map(), spOn = new Set();
    const rstP = () => { dpx = dpy = -9999; }, rstD = (d) => { rectAt = 0; rstP(); if (d) pDirty = true; };

    const getDoc = () => (typeof document !== 'undefined' ? document : null);
    const winOf = (d) => (typeof window !== 'undefined' ? window : d?.defaultView);
    const getHtml = () => getDoc()?.documentElement || null;
    const qsa = (s) => getDoc()?.querySelectorAll?.(s) || [];
    const unobs = (o, s, e) => { if (s.has(e)) { try { o?.unobserve?.(e); } catch {} s.delete(e); } };
    const clrOffs = (m) => { for (const f of m.values()) { try { f(); } catch {} } m.clear(); };
    const zClr = (cv) => { try { const c = cv.getContext?.('2d'); if (c && cv.width > 0 && cv.height > 0) c.clearRect(0, 0, cv.width, cv.height); } catch {} };

    const emitComp = (v) => {
      if (!isFn(onComposerRimUpdate)) return;
      const on = !!(v && v.strength > 0.015);
      const sig = on ? `1|${Math.round(v.localX / 24)}|${Math.round(v.strength * 6)}|${v.toneKey}|${v.dark ? 1 : 0}` : '0';
      if (sig === cSig) return;
      cSig = sig;
      try { onComposerRimUpdate(on ? { active: true, ...v } : { active: false, localX: -9999, strength: 0, toneKey: 'default', dark: true }); } catch {}
    };

    const readAmb = () => parseAmbientScale(getAmbientIntensity ? getAmbientIntensity() : ga(getHtml(), 'data-ag-cs-ambient'));

    const toneKeyOf = (dark) => {
      const h = getHtml(), t = getAccentTone?.() || ga(h, 'data-ag-cs-accent') || 'follow';
      if (t === 'mono' || t === 'cobalt' || t === 'iris' || t === 'amber') return t;
      const p = ga(h, 'data-ag-cs-palette') || 'obsidian';
      return p === 'warm' || p === 'claude' || (!dark && p === 'obsidian' && ga(h, 'data-ag-cs-light-preset') === 'alabaster') ? 'warm' : 'default';
    };

    const rimOff = () => {
      if (motionReduced?.()) return true;
      const h = getHtml(), m = ga(h, 'data-ag-cs-motion') || '', p = ga(h, 'data-ag-cs-perf-mode') || '';
      return m === 'off' || m === 'subtle' || p === 'performance' || p === 'eco';
    };

    const isH = () => !!(getDoc()?.hidden);
    const isWB = () => isH() || ga(getHtml(), 'data-ag-cs-win-blur') === '1';
    const isRimOn = () => !rimOff() && readAmb() > 0.001;
    const ptrIn = () => ptr.x >= -1000;
    const hasLitRim = () => pBoxes.some((e) => !e.cl) || !!(orchE && !orchE.cl);
    const dragOff = () => { const h = getHtml(); return ga(h, 'data-ag-cs-resizing') === '1' || ga(h, 'data-ag-cs-mascot-drag') === '1'; };
    const canDraw = () => !isWB() && !dragOff() && isRimOn() && ptrIn();
    const wake = () => { if (canDraw()) { drawAt = 0; schedRaf(); } };
    const clrT = (id) => (id ? (isFn(G.clearTimeout) && clearTimeout(id), 0) : 0);
    const clrIdle = () => { idleT = clrT(idleT); }, clrGap = () => { gapT = clrT(gapT); };
    const zCv = (c) => { if (c) { if (c.width || c.height) c.width = c.height = 0; if (c.style) { c.style.display = 'none'; c.style.visibility = ''; c.style.opacity = ''; } } };
    const zEnt = (e, all) => { if (e && (all || e.cl)) { e._s = ''; e._gc = null; e.cl = true; zCv(e.cv); } };
    const rstBr = () => { for (const e of pBoxes) e.br = -1; };
    const offRim = () => { clrRaf(); clrAll(1); };
    const hidRim = () => { clrRaf(); shrinkRims(1); };
    const cGrad = (e, slot, key, build) => { const c = e._gc || (e._gc = Object.create(null)), h = c[slot]; return h && h.k === key ? h.g : (c[slot] = { k: key, g: build() }).g; };

    const shrinkRims = (all) => {
      clrIdle(); rstP();
      if (!all && isDestroyed()) return;
      for (const e of pBoxes) zEnt(e, all);
      zEnt(orchE, all);
      if (all) { emitComp(null); for (const c of trkCvs) zCv(c); qsa(CV_S).forEach?.(zCv); }
    };
    const armIdle = () => {
      if (isDestroyed() || !isFn(G.setTimeout)) return;
      const ok = (e) => e?.cl && e.cv && (e.cv.width > 0 || e.cv.height > 0);
      if (!ok(orchE) && !pBoxes.some(ok)) return clrIdle();
      if (!idleT) idleT = setTimeout(() => shrinkRims(0), 1800);
    };

    const clrEnt = (e) => {
      const cv = e?.cv, st = cv?.style;
      if (!e) return;
      e._s = '';
      if (e.ctx && cv?.width > 0 && cv.height > 0 && !e.cl) T(() => e.ctx.clearRect(0, 0, cv.width, cv.height));
      e.cl = true;
      if (st && st.display !== 'none') st.display = 'none';
    };

    const clrAll = (immediateShrink = false) => {
      rstP(); pBoxes.forEach(clrEnt); clrEnt(orchE); emitComp(null);
      (trkCvs.size ? trkCvs : qsa(CV_S)).forEach?.(zClr);
      if (immediateShrink) shrinkRims(1); else armIdle();
    };

    const rmCv = (cv) => {
      if (!cv) return;
      trkCvs.delete(cv);
      const host = cv.parentElement;
      zClr(cv);
      zCv(cv);
      cv.remove?.();
      if (host?.hasAttribute?.(CV_A)) ra(host, CV_A);
    };

    const addObs = (box, map, set, bus, ro, cb) => {
      if (bus?.observeSize) { if (!map.has(box)) T(() => map.set(box, bus.observeSize(box, cb))); }
      else if (ro && !set.has(box)) T(() => { ro.observe(box); set.add(box); });
    };
    const pruneObs = (map, set, ro, keep) => {
      for (const [el, off] of [...map]) if (!keep(el)) { T(off); map.delete(el); }
      if (ro) for (const el of [...set]) if (!keep(el)) unobs(ro, set, el);
    };
    const pruneDet = (trk) => {
      const keepBox = (b) => !dis(b) && ga(b, PB) === '1', keepTrk = (b) => !dis(b) && (ga(b, PB) === '1' || b === trk);
      if (pBoxes.length) {
        let kept = null;
        for (let i = 0; i < pBoxes.length; i++) {
          const e = pBoxes[i];
          if (e && keepBox(e.box)) { if (kept) kept.push(e); }
          else { if (!kept) kept = pBoxes.slice(0, i); if (e?.cv) rmCv(e.cv); }
        }
        if (kept) pBoxes = kept;
      }
      if (orchE && (dis(orchE.box) || (trk && orchE.box !== trk))) { if (orchE.cv) rmCv(orchE.cv); orchE = null; }
      pruneObs(szOffs, obsSet, boxRo, keepTrk);
      pruneObs(laySzOffs, layObsSet, boxRo, (c) => !dis(c));
    };

    const prOrp = (fullScan = true) => {
      const trk = getActiveCrystalTrack?.() || null;
      pruneDet(trk);
      const d = getDoc();
      if (!d || !isFn(d.querySelectorAll)) return;
      const keepHost = (h) => !dis(h) && (ga(h, PB) === '1' || (trk && h === trk));
      if (!fullScan) {
        for (const cv of [...trkCvs]) if (dis(cv) || !keepHost(cv.parentElement)) rmCv(cv);
        return;
      }
      for (const cv of [...trkCvs]) if (dis(cv)) trkCvs.delete(cv);
      qsa(CV_S).forEach((cv) => { if (!keepHost(cv.parentElement)) rmCv(cv); else trkCvs.add(cv); });
      qsa(`[${CV_A}]`).forEach((h) => { if (!keepHost(h) || !h.querySelector?.(CV_S)) ra(h, CV_A); });
    };

    const ensureCv = (hostEl) => {
      if (!hostEl || !canMountRealCanvas(hostEl)) return null;
      let cv = null;
      for (let c = hostEl.firstElementChild; c; c = c.nextElementSibling) if (c.classList?.contains(CV_C)) { cv = c; break; }
      if (!cv) {
        cv = document.createElement('canvas');
        cv.className = CV_C;
        cv.width = cv.height = 0;
        cv.setAttribute('aria-hidden', 'true');
        cv.setAttribute('data-ag-no-i18n', '');
        const st = cv.style;
        if (st?.setProperty) {
          for (const p of 'position:absolute|inset:0|width:100%|height:100%|pointer-events:none'.split('|')) { const [k, v] = p.split(':'); st.setProperty(k, v); }
          for (const k of ['margin', 'padding', 'border']) st.setProperty(k, '0', 'important');
        }
        if (st) st.display = 'none';
        hostEl.appendChild(cv);
      }
      trkCvs.add(cv);
      const ctx = isFn(cv.getContext) ? cv.getContext('2d') : null;
      if (!ctx || !isFn(ctx.createRadialGradient)) { cv.remove(); return null; }
      setAttrIfChanged(hostEl, CV_A, '1');
      return { cv, ctx };
    };

    const strokeRR = (ctx, x, y, w, h, r) => {
      ctx.beginPath();
      if (isFn(ctx.roundRect)) { ctx.roundRect(x, y, w, h, r); return; }
      const cr = mx(0, mn(r, w * 0.5, h * 0.5));
      ctx.moveTo(x + cr, y);
      ctx.arcTo(x + w, y, x + w, y + h, cr);
      ctx.arcTo(x + w, y + h, x, y + h, cr);
      ctx.arcTo(x, y + h, x, y, cr);
      ctx.arcTo(x, y, x + w, y, cr);
      ctx.closePath();
    };

    const traceGhost = (ctx, s) => {
      ctx.beginPath();
      const pts = [0, 0, 0, 13.8, 3.6, 10.5, 6.1, 15.6, 8, 14.7, 5.5, 9.6, 10.1, 9.6];
      ctx.moveTo(0, 0);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * s, pts[i + 1] * s);
      ctx.closePath();
    };

    const drawRefl = (e, ctx, gx, gy, w, h, dpr, dark, effA, rW, rH, lx, ly) => {
      if ((rW || 0) * (rH || 0) > 120000) return;
      const dO = edgeD(lx, ly, rW, rH);
      if (dO > 42) return;
      const a = effA * mx(0, 1 - dO / 42) * (dark ? 1 : 0.62);
      if (a <= 0.01) return;
      const rx = gx + 3.2 * dpr, ry = gy + 4.2 * dpr, gk = `${dpr}|${dark ? 1 : 0}`;
      const cx = rx + 2 * dpr, cy = ry + 3 * dpr, rr = 26 * dpr;
      const x0 = cx > rr ? (cx - rr) | 0 : 0, y0 = cy > rr ? (cy - rr) | 0 : 0;
      const x1 = mn(w, Math.ceil(cx + rr)), y1 = mn(h, Math.ceil(cy + rr));
      ctx.save(); ctx.globalAlpha = (ctx.globalAlpha ?? 1) * a;
      const iz = `rgba(${LB},0)`;
      if (x1 > x0 && y1 > y0) {
        ctx.save(); ctx.translate(cx, cy);
        ctx.fillStyle = cGrad(e, 'rr', gk, () => addS(ctx.createRadialGradient(0, 0, 0, 0, 0, rr), dark ? [0, rg('248,252,255', 0.135), 0.45, rg('216,232,252', 0.05), 1, 'rgba(200,220,250,0)'] : [0, rg(LB, 0.08), 0.45, rg(LV, 0.038), 1, iz]));
        ctx.fillRect(x0 - cx, y0 - cy, x1 - x0, y1 - y0);
        ctx.restore();
      }
      const drawL = (slot, ox, oy, s, lx1, ly1, st) => {
        ctx.save(); ctx.translate(rx + ox * dpr, ry + oy * dpr); traceGhost(ctx, s);
        ctx.fillStyle = cGrad(e, slot, gk, () => addS(ctx.createLinearGradient(0, 0, lx1 * s, ly1 * s), st)); ctx.fill(); ctx.restore();
      };
      drawL('rl1', -0.55, -0.55, 1.18 * dpr, 8, 16, dark ? [0, rg('232,242,255', 0.055), 0.55, rg('204,224,248', 0.024), 1, 'rgba(180,205,238,0)'] : [0, rg(LV, 0.06), 0.55, rg(LB, 0.028), 1, iz]);
      drawL('rl2', 0, 0, 1.04 * dpr, 7, 15, dark ? [0, rg('252,254,255', 0.115), 0.45, rg('222,235,252', 0.048), 1, rg('190,210,240', 0.006)] : [0, rg('14,165,233', 0.1), 0.45, rg('37,99,235', 0.045), 1, iz]);
      ctx.restore();
    };

    const paintRim = (e, active, lx, ly, radius, dark, toneKey = 'default', amb = 1) => {
      if (dragOff()) return true;
      if (!e || !e.ctx || !e.cv || !e.rect) return false;
      if (!active || amb <= 0.001) { clrEnt(e); return true; }
      const isM = !!e.mm, isRB = !isM && !!e.rb, isRT = !isM && !!e.rt, ip = e.ip || 0;
      const effA = mx(0, mn(1, amb * (!isM && toneKey === 'mono' ? 0.58 : 1)));
      if (!isRB && !isRT) {
        const dEdge = edgeD(lx, ly, e.rect.width, e.rect.height);
        const maxDrawR = isM ? mx(radius, dark ? 210 : 200) : radius;
        if (dEdge >= maxDrawR) { clrEnt(e); return true; }
      }
      let aR = 0;
      if (isRB || isRT) {
        const ob = ly - e.rect.height, ot = -ly;
        const att = isRT
          ? (ot > 150 ? mx(0, 1 - (ot - 150) / 190) : ob > 0 ? mx(0, 1 - ob / 80) : 1)
          : (ob > 150 ? mx(0, 1 - (ob - 150) / 190) : ly < 0 ? mx(0, 1 + ly / 80) : 1);
        aR = effA * (dark ? 0.46 : 0.76) * att;
        if (aR <= 0.004) { clrEnt(e); return true; }
      }
      const dprCap = busOf()?.getAdaptiveDprCap?.(1.5) || 1.5;
      const dpr = mn(winOf()?.devicePixelRatio || G.devicePixelRatio || 1, dprCap);
      const w = mx(4, Math.round((e.rect.width + ip) * dpr));
      const h = mx(4, Math.round((e.rect.height + ip) * dpr));
      const cssR = e.br >= 0 ? e.br : 10;
      const sig = `${w}|${h}|${radius}|${dark ? 1 : 0}|${isM ? 'm' : toneKey}|${isRB ? 'b' : isRT ? 't' : ''}|${effA.toFixed(3)}|${cssR}|${ip}`;
      const stC = e.cv.style, hCv = stC && (stC.display === 'none' || stC.visibility === 'hidden' || stC.opacity === '0');
      if (!e.cl && !hCv && e.cv.width === w && e.cv.height === h && e._s === sig && ab(lx - e._x) < 0.5 && ab(ly - e._y) < 0.5) return true;
      if (hCv) { if (stC.display === 'none') stC.display = ''; if (stC.visibility === 'hidden') stC.visibility = ''; if (stC.opacity === '0') stC.opacity = ''; }
      if (e.cv.width !== w || e.cv.height !== h) { e.cv.width = w; e.cv.height = h; }
      e.cl = false; e._s = sig; e._x = lx; e._y = ly;
      const ctx = e.ctx;
      ctx.clearRect(0, 0, w, h);
      const padOff = ip * 0.5, gx = (lx + padOff) * dpr, gy = (ly + padOff) * dpr, gr = radius * dpr;
      const inset = (ip ? 1 : 0.75) * dpr, rw = mx(2, w - inset * 2), rh = mx(2, h - inset * 2), rr = mn(rw * 0.5, rh * 0.5, cssR * dpr);
      const prevA = ctx.globalAlpha, resA = () => { ctx.globalAlpha = prevA !== undefined ? prevA : 1; return true; };
      const canClip = isFn(ctx.save) && isFn(ctx.clip), canTr = isFn(ctx.save) && isFn(ctx.translate) && isFn(ctx.restore);
      const strokeRad = (slot, key, tx, ty, rad, lw, al, mk) => {
        if (canTr) {
          const g = cGrad(e, slot, key, () => mk(0, 0, rad));
          ctx.save(); ctx.globalAlpha = al; ctx.translate(tx, ty);
          strokeRR(ctx, inset - tx, inset - ty, rw, rh, rr);
          ctx.lineWidth = lw; ctx.strokeStyle = g; ctx.stroke(); ctx.restore();
        } else {
          ctx.globalAlpha = al; strokeRR(ctx, inset, inset, rw, rh, rr);
          ctx.lineWidth = lw; ctx.strokeStyle = mk(tx, ty, rad); ctx.stroke();
        }
      };

      if (isM) {
        if (canClip && isFn(ctx.fillRect)) {
          ctx.save();
          strokeRR(ctx, 0, 0, w, h, mn(w * 0.5, h * 0.5, cssR * dpr));
          ctx.clip();
          fillRad(ctx, gx, gy, (dark ? 210 : 200) * dpr, w, h, dark ? [0, rg('238,245,255', 0.068 * effA), 0.42, rg('206,224,250', 0.026 * effA), 0.8, rg('180,202,238', 0.006 * effA), 1, 'rgba(180,202,238,0)'] : [0, rg(LB, 0.062 * effA), 0.46, rg(LV, 0.035 * effA), 1, `rgba(${LB},0)`]);
          if (isFn(ctx.translate) && isFn(ctx.createLinearGradient)) drawRefl(e, ctx, gx, gy, w, h, dpr, dark, effA, e.rect.width, e.rect.height, lx, ly);
          ctx.restore();
        }
        const mSt = dark ? [0, 'rgba(255,255,255,.95)', .24, 'rgba(232,240,252,0.56)', .54, 'rgba(186,202,228,.18)', .85, 'rgba(148,168,198,.03)', 1, 'rgba(148,168,198,0)'] : [0, '#0EA5E9', .26, '#2563EB', .56, '#7C3AED', .84, 'rgba(2,132,199,.38)', 1, '#0284C700'];
        strokeRad('ms', `${gr}|${dark ? 1 : 0}`, gx, gy, gr, (dark ? 1.35 : 1.45) * dpr, dark ? effA : mn(.88, effA * .84), (x, y, rad) => addS(ctx.createRadialGradient(x, y, 0, x, y, rad), mSt));
        return resA();
      }

      if (isRB || isRT) {
        const gyR = isRT ? -16 * dpr : h + 16 * dpr, grR = (dark ? mx(radius * 1.15, 220) : mx(radius * 1.1, 200)) * dpr;
        if (aR > 0.004) {
          strokeRad(isRT ? 'rt' : 'rb', `${grR}|${dark ? 1 : 0}|${toneKey}`, gx, gyR, grR, (dark ? 1.15 : 1.4) * dpr, aR, (x, y, rad) => palS(ctx.createRadialGradient(x, y, 0, x, y, rad), toneKey, dark));
          if (canClip) {
            ctx.save(); strokeRR(ctx, inset, inset, rw, rh, rr); ctx.clip();
            const wh = mn(rh, (isRT ? 16 : 14) * dpr), wc = dark ? '255,255,255' : '59,130,246', wr = mx(grR * 0.72, 160 * dpr);
            const wy = isRT ? -2 * dpr : h + 2 * dpr, yTop = isRT ? inset : mx(0, h - wh), wa = (isRT ? (dark ? 0.085 : 0.095) : 0.032) * aR;
            if (canTr) {
              ctx.globalAlpha = wa;
              if (isRT && isFn(ctx.scale) && wr > 0 && wh > 0) {
                ctx.translate(gx, inset); ctx.scale(1, wh / wr);
                ctx.fillStyle = cGrad(e, 'rwt', `${wr}|${dark ? 1 : 0}`, () => addS(ctx.createRadialGradient(0, 0, 0, 0, 0, wr), [0, `rgba(${wc},1)`, 0.55, `rgba(${wc},0.32)`, 1, `rgba(${wc},0)`]));
                ctx.fillRect(-gx, 0, w, wr);
              } else {
                ctx.translate(gx, wy);
                ctx.fillStyle = cGrad(e, isRT ? 'rwt' : 'rw', `${wr}|${dark ? 1 : 0}`, () => addS(ctx.createRadialGradient(0, 0, 0, 0, 0, wr), [0, `rgba(${wc},1)`, 1, `rgba(${wc},0)`]));
                ctx.fillRect(-gx, yTop - wy, w, wh);
              }
            } else {
              ctx.globalAlpha = 1;
              ctx.fillStyle = addS(ctx.createRadialGradient(gx, wy, 0, gx, wy, wr), [0, rg(wc, wa), 1, `rgba(${wc},0)`]);
              ctx.fillRect(0, yTop, w, wh);
            }
            ctx.restore();
          }
          if (isFn(ctx.createLinearGradient) && isFn(ctx.save)) {
            const mkG = cGrad(e, isRT ? 'mkt' : 'mk', `${h}`, () =>
              addS(ctx.createLinearGradient(0, isRT ? 0 : h, 0, isRT ? h : 0), [0, 'rgba(0,0,0,1)', .22, 'rgba(0,0,0,.68)', .48, 'rgba(0,0,0,0)', 1, 'rgba(0,0,0,0)'])
            );
            ctx.save(); ctx.globalCompositeOperation = 'destination-in'; ctx.globalAlpha = 1; ctx.fillStyle = mkG; ctx.fillRect(0, 0, w, h); ctx.restore();
          }
        }
        return resA();
      }

      strokeRad('nm', `${gr}|${dark ? 1 : 0}|${toneKey}`, gx, gy, gr, (dark ? 1.45 : 1.55) * dpr, dark ? effA : mn(.92, effA * .86), (x, y, rad) => palS(ctx.createRadialGradient(x, y, 0, x, y, rad), toneKey, dark));
      return resA();
    };

    const busOf = () => { const w = winOf(); return G.__agDomBus || G.__agPrismDomBus || w?.__agDomBus || w?.__agPrismDomBus || null; };
    const szOffs = new Map(), laySzOffs = new Map(), visOffs = new Map();
    const curBrSig = () => { const h = getHtml(); return `${ga(h, CS + 'corners') || ''}|${ga(h, CS + 'theme') || ''}|${ga(h, CS + 'palette') || ''}|${ga(h, 'data-ag-prism-mode') || ''}`; };
    const onResize = (arg) => {
      if (isDestroyed()) return;
      rstD(1);
      const es = Array.isArray(arg) && arg.length ? arg : arg?.entry?.target ? [arg.entry] : null;
      if (es) {
        const ts = new Set(es.map((x) => x?.target).filter(Boolean));
        if (ts.size) { for (const e of pBoxes) if (ts.has(e.box)) e.br = -1; } else rstBr();
      } else rstBr();
      if (!prismRaf && isFn(G.requestAnimationFrame) && (hasLitRim() || ptrIn())) wake();
    };
    const ensureRo = () => {
      if (busOf()?.observeSize) return null;
      if (boxRo || !isFn(G.ResizeObserver)) return boxRo;
      boxRo = new ResizeObserver(onResize);
      return boxRo;
    };

    const readRad = (el, fb) => {
      if (!el || !isFn(G.getComputedStyle)) return fb;
      try { const v = parseFloat(getComputedStyle(el).borderTopLeftRadius || ''); return Number.isFinite(v) && v >= 0 ? v : fb; } catch { return fb; }
    };

    const spOk = (e) => !dis(e) && !busOf()?.isSkipped?.(e) && !e.hidden && ga(e, 'aria-hidden') !== 'true' && ga(e, 'data-state') !== 'closed' && ga(e, 'aria-expanded') !== 'false' && e.style?.display !== 'none' && e.style?.visibility !== 'hidden' && !/(?:^|\s)(?:hidden|sr-only|grid-rows-\[0fr\]|h-0|max-h-0)(?:\s|$)/.test(e.className || '');
    const inVp = (r) => !!(r && r.width >= 4 && r.height >= 4 && r.bottom > 0 && r.right > 0 && r.top < (G.innerHeight || 900) && r.left < (G.innerWidth || 1440));
    const spIo = () => {
      if (busOf()?.observeVisibility) return null;
      if (spIoI || !isFn(G.IntersectionObserver)) return spIoI;
      try {
        spIoI = new IntersectionObserver((es) => {
          if (isDestroyed()) return;
          let ch = 0;
          for (const en of es) {
            const t = en?.target, br = en?.boundingClientRect;
            if (!t) continue;
            const on = en.isIntersecting && (!br || (br.width >= 4 && br.height >= 4)) ? 1 : 0;
            if (spVis.get(t) !== on) { spVis.set(t, on); ch = 1; }
          }
          if (ch) { pDirty = true; syncSp(0); }
        });
      } catch { spIoI = null; }
      return spIoI;
    };
    const scanSp = (rd) => {
      const ps = Array.from(qsa('[data-testid="step-plan"]')), des = new Set(), rcs = new Map();
      const bus = busOf();
      if (isRimOn() && !isWB()) {
        for (let i = ps.length - 1; i >= 0 && des.size < 2; i--) {
          const e = ps[i];
          if (!spOk(e) || (spVis.has(e) && !spVis.get(e))) continue;
          if (rd && e.getBoundingClientRect && !bus?.isSkipped?.(e)) {
            const r = e.getBoundingClientRect();
            if (!inVp(r)) continue;
            rcs.set(e, r); des.add(e);
          } else if (spVis.get(e) || (!rd && spOn.has(e))) des.add(e);
        }
      }
      return { ps, des, rcs };
    };
    const applySp = (ps, des) => {
      const bus = busOf(), pSet = new Set(ps);
      if (bus?.observeVisibility) {
        for (const p of ps) if (!visOffs.has(p)) {
          visOffs.set(p, bus.observeVisibility(p, (st) => {
            if (isDestroyed()) return;
            const br = st?.detail?.boundingClientRect;
            const on = st.visible && (!br || (br.width >= 4 && br.height >= 4)) ? 1 : 0;
            if (spVis.get(p) !== on) { spVis.set(p, on); pDirty = true; syncSp(0); }
          }));
        }
        for (const [o, off] of [...visOffs]) if (!pSet.has(o) || dis(o)) {
          T(off);
          visOffs.delete(o); spVis.delete(o);
        }
      } else {
        const io = ps.length ? spIo() : spIoI;
        if (io) {
          for (const p of ps) if (!spObs.has(p)) T(() => { io.observe(p); spObs.add(p); });
          for (const o of [...spObs]) if (!pSet.has(o) || dis(o)) { unobs(io, spObs, o); spVis.delete(o); }
        }
      }
      for (const s of [...spOn]) if (!des.has(s)) {
        spOn.delete(s);
        T(() => { ra(s, PB); ra(s, PM); s.style?.removeProperty?.('--ag-px'); s.style?.removeProperty?.('--ag-py'); });
      }
      for (const s of des) {
        setAttrIfChanged(s, PB, '1');
        setAttrIfChanged(s, PM, '1');
        spOn.add(s);
      }
    };
    const syncSp = (rd) => {
      if (isDestroyed()) return;
      const { ps, des } = scanSp(rd);
      if (!ps.length && !spOn.size && !spObs.size && !visOffs.size) return;
      runGuardedMut(() => { applySp(ps, des); prOrp(false); });
    };

    const rfBox = (now, allowRd) => {
      const bus = busOf(), bSig = curBrSig();
      if (bSig !== brSig) { brSig = bSig; rstBr(); }
      const sp = scanSp(allowRd), ro = ensureRo(), prevM = new Map(), nextObs = new Set(), next = [], bSet = new Set(), bList = [];
      for (const e of pBoxes) prevM.set(e.box, e);
      for (const b of qsa(`[${PB}="1"]`)) if ((!spOn.has(b) || sp.des.has(b)) && !bSet.has(b)) { bSet.add(b); bList.push(b); }
      for (const s of sp.des) if (!bSet.has(s)) { bSet.add(s); bList.push(s); }
      const trk = getActiveCrystalTrack ? getActiveCrystalTrack() : null;
      let nextO = null;
      const pre = bList.map((box) => {
        const prev = prevM.get(box), sk = !!bus?.isSkipped?.(box);
        const br = prev && prev.br >= 0 ? prev.br : (allowRd ? readRad(box, 10) : -1);
        return [box, prev, br, sk ? null : (sp.rcs.get(box) || (allowRd && gbr(box) || null))];
      });
      const oRect = trk && allowRd && !bus?.isSkipped?.(trk) && gbr(trk) || null;
      const mkEntry = (box, rect, prev, ip, br, mm = false, rb = false, rt = false) => {
        nextObs.add(box); addObs(box, szOffs, obsSet, bus, ro, onResize);
        const reuse = !!(prev?.cv?.isConnected), rim = reuse ? prev : ensureCv(box);
        return {
          box, rect, cv: rim?.cv || null, ctx: rim?.ctx || null, ip, mm, rb, rt, br,
          cl: prev ? !!prev.cl : !(rim?.cv?.width > 0 && rim?.cv?.height > 0), _s: prev?._s || '',
          _x: prev?._x ?? -9999, _y: prev?._y ?? -9999, _gc: reuse ? (prev._gc || null) : null, px: prev?.px || '', py: prev?.py || '',
        };
      };
      runGuardedMut(() => {
        if (sp.ps.length || spOn.size || spObs.size || visOffs.size) applySp(sp.ps, sp.des);
        for (const [box, prev, br, rect] of pre) {
          const isHp = !!(box.classList?.contains?.('ag-cs-home-panel'));
          if (isHp && ga(box, PM) !== '1') setAttrIfChanged(box, PM, '1');
          const mM = ga(box, PM) === '1' || isHp, rf = mM ? '' : ga(box, RF), rB = rf === 'bottom', rT = rf === 'top';
          const pad = mM || isHp || ga(box, 'data-testid') === 'step-plan' ? 0 : 2;
          next.push(mkEntry(box, rect, prev, pad, br, mM, rB, rT));
        }
        if (trk) nextO = mkEntry(trk, oRect, orchE?.box === trk ? orchE : null, 0, 999, false, false, false);
        pruneObs(szOffs, obsSet, ro, (el) => nextObs.has(el));
        const layNext = new Set(), addLay = (c) => { if (c && !dis(c) && !nextObs.has(c)) layNext.add(c); };
        for (const c of T(() => qsa(LAY_SEL)) || []) addLay(c);
        for (const b of nextObs) { addLay(T(() => b.closest?.('[data-tiling-pane]'))); addLay(T(() => b.closest?.('[data-testid="conversation-view"]'))); addLay(b.parentElement); }
        for (const c of layNext) addObs(c, laySzOffs, layObsSet, bus, ro, onResize);
        pruneObs(laySzOffs, layObsSet, ro, (el) => layNext.has(el));
        prOrp();
      });
      pBoxes = next; orchE = nextO; pDirty = false; cacheAt = now;
    };

    const rdRec = (t) => {
      const b = busOf();
      for (const e of pBoxes) if (e.box?.getBoundingClientRect && !b?.isSkipped?.(e.box)) e.rect = e.box.getBoundingClientRect();
      if (orchE?.box?.getBoundingClientRect && !b?.isSkipped?.(orchE.box)) orchE.rect = orchE.box.getBoundingClientRect();
      rectAt = t || performance.now() || 1;
    };

    const flushPtr = (rafNow) => {
      prismRaf = 0;
      if (isDestroyed()) return;
      if (isH()) return shrinkRims(1);
      if (isWB()) return;
      if (dragOff()) { pDirty = true; return; }
      const amb = readAmb();
      if (rimOff() || amb <= 0.001) {
        runGuardedMut(() => { prOrp(); clrAll(true); });
        return;
      }
      const now = typeof rafNow === 'number' && rafNow > 0 ? rafNow : performance.now();
      const minGap = mx(0, Number(getMinFrameGapMs?.() ?? 0) || 0);
      if (minGap > 0 && drawAt > 0 && now - drawAt < minGap) {
        if (isFn(G.setTimeout)) { if (!gapT) gapT = setTimeout(() => { gapT = 0; if (!isDestroyed() && canDraw()) schedRaf(); }, mx(1, Math.ceil(minGap - (now - drawAt)))); }
        else schedRaf();
        return;
      }
      clrGap(); drawAt = now;
      const { x, y } = ptr, allowRd = ptrIn(), bus = busOf(), hasRo = !!(boxRo || szOffs.size > 0), trk = getActiveCrystalTrack ? getActiveCrystalTrack() : null;
      if (pDirty || !pBoxes.length || (!hasRo && now - cacheAt > 2500) || trk !== (orchE ? orchE.box : null) || pBoxes.some((e) => dis(e.box) || ga(e.box, PB) !== '1' || e.rb !== (!e.mm && ga(e.box, RF) === 'bottom') || e.rt !== (!e.mm && ga(e.box, RF) === 'top') || (e.cv && e.cv.isConnected === false) || (allowRd && (e.br < 0 || (!e.rect && !bus?.isSkipped?.(e.box)))))) {
        rfBox(now, allowRd); rectAt = allowRd ? now : 0;
      } else if (allowRd && (!rectAt || now - rectAt >= (hasRo ? 500 : 64))) rdRec(now);
      const dark = isDarkTheme(), tk = toneKeyOf(dark);
      let compRim = null;
      const drawEntry = (e, maxR, gradR, vx, vy, minW) => {
        const r = allowRd ? e.rect : null;
        let inR = false, lx = -9999, ly = -9999;
        if (r && r.width >= 4 && r.height >= 4 && (!minW || r.width >= minW)) {
          const hit = e.rb
            ? x >= r.left - 240 && x <= r.right + 240 && y >= r.top - 80 && y <= r.bottom + 340
            : e.rt
            ? x >= r.left - 240 && x <= r.right + 240 && y >= r.top - 340 && y <= r.bottom + 80
            : x >= r.left - maxR && x <= r.right + maxR && y >= r.top - maxR && y <= r.bottom + maxR;
          if (hit) { inR = true; lx = x - r.left; ly = y - r.top; }
        }
        if (!e.mm && !e.rb && !e.rt && e.box?.classList?.contains?.('surface-composer-card')) {
          const st = inR && ab(ly) < 220 ? mn(1, amb * (tk === 'mono' ? 0.62 : 1)) * (1 - ab(ly) / 220) : 0;
          if (!compRim || st > compRim.strength) compRim = { localX: lx, strength: st, toneKey: tk, dark };
        }
        if (e.ctx && paintRim(e, inR, lx, ly, gradR, dark, tk, amb)) return;
        const nx = inR ? `${lx.toFixed(1)}px` : '-9999px', ny = inR ? `${ly.toFixed(1)}px` : '-9999px';
        if (e.px !== nx) { e.px = nx; e.box.style.setProperty(vx, nx); }
        if (e.py !== ny) { e.py = ny; e.box.style.setProperty(vy, ny); }
      };
      runGuardedMut(() => {
        const bMax = dark ? 280 : 260, bGrad = dark ? 240 : 220;
        for (const e of pBoxes) drawEntry(e, bMax, bGrad, '--ag-px', '--ag-py', 0);
        if (orchE) { drawEntry(orchE, 120, 96, '--orch-px', '--orch-py', 10); setCrystalPointerClient?.(x, y); }
      });
      if (allowRd) { dpx = x; dpy = y; } else rstP();
      emitComp(compRim);
      armIdle();
    };

    const schedRaf = () => { if (!prismRaf && !gapT && isFn(G.requestAnimationFrame)) prismRaf = requestAnimationFrame(flushPtr); };
    const clrRaf = () => { clrGap(); if (prismRaf) { isFn(G.cancelAnimationFrame) && cancelAnimationFrame(prismRaf); prismRaf = 0; } };

    const SB_SPLIT = '[data-testid="sidebar-split"]>div:first-child', LAY_SEL = SB_SPLIT + ',[data-testid="aux-pane-split"],.agy-sheet';
    const SB_SEL = 'aside,' + SB_SPLIT + ',[data-testid="conversation-row-sidebar"],[data-testid="project-header"],[data-hover-card-popup]';
    let sbT = null, sbR = false, sbAt = 0;
    const inSb = (t, now) => (t && t === sbT && now - sbAt < 120) ? sbR : (sbT = t || null, sbAt = now, sbR = !!T(() => t?.closest?.(SB_SEL)));
    const farRect = (e, d, px0 = ptr.x, py0 = ptr.y) => { const r = e?.rect; return !!(r && !dis(e.box) && (r.width < 4 || r.height < 4 || px0 < r.left - d || px0 > r.right + d || py0 < r.top - d || py0 > r.bottom + d)); };
    const farAll = (px0 = ptr.x, py0 = ptr.y) => rectAt > 0 && pBoxes.every((e) => e.cl && farRect(e, 360, px0, py0)) && (!orchE || (orchE.cl && farRect(orchE, 200, px0, py0)));

    const onPointerMove = (ev) => {
      if (isDestroyed() || isWB()) return;
      const x = Number(ev.clientX), y = Number(ev.clientY);
      ptr.x = x; ptr.y = y;
      if (dragOff()) { pDirty = true; return; }
      const now = pNow(), rimOn = isRimOn();
      if (inSb(ev?.target, now)) { ptr.x = ptr.y = -9999; rstP(); if (rimOn && hasLitRim()) schedRaf(); else clrRaf(); onPointerActivity?.(now); return; }
      if (rimOn && !prismRaf) {
        if (!pDirty && dpx > -9000 && ab(x - dpx) < 0.5 && ab(y - dpy) < 0.5) { onPointerActivity?.(now); return; }
        const idleBoxes = !pDirty && !hasLitRim() && ((pBoxes.length > 0 && farAll(x, y)) || (!pBoxes.length && !orchE && !(getActiveCrystalTrack?.()) && cacheAt > 0 && now - cacheAt < 2500));
        if (!idleBoxes) schedRaf();
      }
      onPointerActivity?.(now);
    };

    const onLeave = () => { if (!isDestroyed() && !isWB()) { ptr.x = ptr.y = -9999; rstP(); schedRaf(); } };
    const onVis = () => {
      if (isDestroyed()) return;
      if (isH()) hidRim();
      else if (!isWB() && isRimOn() && ptrIn()) { drawAt = 0; rstP(); schedRaf(); }
    };
    const onWinBlur = () => { if (!isDestroyed()) { clrRaf(); clrAll(); } };
    const syncBusRects = () => { if (!isDestroyed() && canDraw() && !rectAt) rdRec(); };
    const ancOf = (a, b) => { if (!a || !b) return false; if (isFn(a.contains)) return a.contains(b); for (let c = b; c; c = c.parentElement) if (c === a) return true; return false; };
    const isRootT = (t, d, w) => !t || t === d || t === d?.documentElement || t === d?.body || t === w;
    const onScroll = (ev) => {
      if (isDestroyed()) return;
      const t = ev?.target, d = getDoc(), w = winOf(d);
      if (!isRootT(t, d, w) && !pBoxes.some((e) => ancOf(t, e?.box)) && !ancOf(t, orchE?.box)) return;
      rstD();
      if (canDraw() && (pBoxes.length || orchE)) {
        if (!hasLitRim() && !orchE && pBoxes.every((e) => dis(e.box))) return;
        const bus = busOf();
        if (bus?.measure) bus.measure('rim:rects', syncBusRects);
        schedRaf();
      }
    };
    const ANIM_IGN = '.ag-cs-smooth-caret,[data-lexical-editor="true"],[contenteditable="true"],.ag-cs-crab,[data-testid="status-loading-spinner"]';
    const GEOM_TR = /^(?:width|height|(?:max|min)-(?:width|height)|padding|margin|border-(?:width|top-width|right-width|bottom-width|left-width|radius)|flex|grid|inset|top|left|right|bottom|transform|translate|scale)(?:-|$)/i;
    const onAnimEnd = (ev) => {
      if (isDestroyed()) return;
      const pName = ev?.type === 'transitionend' ? (ev.propertyName || '') : '';
      if (pName && (!GEOM_TR.test(pName) || /color/i.test(pName))) return;
      const t = ev?.target, d = getDoc();
      if (isRootT(t, d, null) || (t.nodeType !== undefined && t.nodeType !== 1)) return;
      if (t.classList?.contains?.('ag-cs-smooth-caret') || T(() => t.closest?.(ANIM_IGN))) return;
      const hit = (b) => !!(b && (b === t || ancOf(t, b))), inB = (b) => !!(b && b !== t && ancOf(b, t));
      const anyL = (it) => { for (const c of it) if (!dis(c) && (c === t || ancOf(t, c) || ancOf(c, t))) return true; return false; };
      let layHit = false;
      if (!pBoxes.some((e) => hit(e?.box)) && !hit(orchE?.box)) {
        if (pBoxes.some((e) => inB(e?.box)) || inB(orchE?.box) || !(layHit = anyL(laySzOffs.keys()) || anyL(layObsSet))) return;
      }
      if (/border.*radius/i.test(pName)) { for (const e of pBoxes) if (hit(e?.box)) e.br = -1; pDirty = true; }
      const wakeOk = hasLitRim() || (ptrIn() && (layHit || /transform|translate|scale/i.test(pName) || !farAll()) && canDraw());
      rstD();
      if (wakeOk) wake();
    };
    const bindEv = (m) => {
      const d = getDoc(), w = winOf(d);
      if (d?.[m]) {
        d[m]('visibilitychange', onVis);
        d[m]('transitionend', onAnimEnd, CAP);
        d[m]('animationend', onAnimEnd, CAP);
      }
      d?.documentElement?.[m]?.('pointerleave', onLeave);
      if (w?.[m]) {
        w[m]('blur', onWinBlur);
        w[m]('scroll', onScroll, CAP);
        w[m]('resize', onResize, CAP);
      }
    };
    bindEv('addEventListener');

    const invalidateMetrics = () => {
      rstD(1); rstBr();
      if (isDestroyed()) return;
      runGuardedMut(() => { prOrp(); if (isH()) hidRim(); else if (!isRimOn()) offRim(); else wake(); });
    };

    const mountNewBoxes = () => {
      rstD(1);
      if (isDestroyed()) return;
      if (isH()) return hidRim();
      if (!isRimOn()) return runGuardedMut(() => { prOrp(false); offRim(); });
      runGuardedMut(() => {
        prOrp(false);
        for (const box of qsa(`[${PB}="1"]`)) if (!dis(box) && ga(box, CV_A) !== '1') ensureCv(box);
        if (!isWB() && !dragOff() && (ptrIn() || hasLitRim())) { drawAt = 0; schedRaf(); }
      });
    };

    const rescanNow = () => {
      rstD(1); sbT = null; sbAt = 0;
      if (isDestroyed()) return;
      if (isH()) return hidRim();
      if (!isRimOn()) return runGuardedMut(() => { prOrp(false); offRim(); });
      const now = pNow();
      rfBox(now, ptrIn());
      rectAt = ptrIn() ? now : 0;
      wake();
    };

    const markDirty = (deferRaf) => {
      pDirty = true; sbT = null; sbAt = 0; rstBr(); rstP();
      if (isDestroyed()) return;
      if (deferRaf && prismRaf) { clrRaf(); schedRaf(); }
      syncSp(0);
      runGuardedMut(() => {
        prOrp(false);
        if (!isRimOn()) return offRim();
        if (!deferRaf && canDraw()) {
          let hasNew = false;
          for (const box of qsa(`[${PB}="1"]`)) if (!dis(box) && ga(box, CV_A) !== '1') { ensureCv(box); hasNew = true; }
          if (hasNew) { rectAt = 0; drawAt = 0; schedRaf(); }
        }
      });
    };

    const syncRimHook = () => { if (!isDestroyed()) rescanNow(); };
    const setSyncHook = (on) => {
      const w = winOf();
      for (const t of [G, w !== G ? w : null]) {
        if (!t) continue;
        if (on) T(() => { t.__agPrismRimSync = syncRimHook; });
        else if (t.__agPrismRimSync === syncRimHook) T(() => { delete t.__agPrismRimSync; });
      }
    };
    setSyncHook(true);

    const teardown = () => {
      setSyncHook(false);
      clrRaf(); emitComp(null); bindEv('removeEventListener'); shrinkRims(1); trkCvs.clear();
      sbT = null; sbAt = 0; rectAt = 0; rstP();
      clrOffs(szOffs); clrOffs(laySzOffs);
      if (boxRo) { T(() => boxRo.disconnect()); boxRo = null; }
      obsSet.clear(); layObsSet.clear();
      clrOffs(visOffs);
      if (spIoI) { T(() => spIoI.disconnect()); spIoI = null; }
      spObs.clear(); spVis.clear();
      for (const s of spOn) T(() => { ra(s, PB); ra(s, PM); });
      spOn.clear();
      const d = getDoc();
      if (d) {
        d.getElementById?.('ag-prism-dyn-vars')?.remove?.();
        qsa(CV_S).forEach?.((n) => n.remove?.());
        qsa(`[${CV_A}]`).forEach?.((e) => ra(e, CV_A));
      }
      pBoxes = []; orchE = null;
    };

    return {
      onPointerMove, cancelPendingRaf: clrRaf,
      pauseForOverlay: () => { if (!isDestroyed() && isWB()) { clrRaf(); clrAll(isH()); } },
      teardown, markDirty, invalidateMetrics, mountNewBoxes, rescanNow, getLastPointerPos: () => ptr,
    };
  }

  const api = { createPrismRimCanvasController };
  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agPrismRimCanvas = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
