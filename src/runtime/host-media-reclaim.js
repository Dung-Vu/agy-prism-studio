// Ch26 Host Media Guardian & Holiday Snow/Frost rAF Idle Quiesce (non-destructive, off = 0 B)
(function (root, factory) {
  const api = factory();
  if (root) root.__agPrismHostMediaReclaimFactory = api;
  if (typeof window !== 'undefined' && window && window !== root) window.__agPrismHostMediaReclaimFactory = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const ATTR_OFFLOADED = 'data-ag-hp-media-offloaded';
  const CONV_VIEW_SEL = '[data-testid="conversation-view"]';
  const OVERLAY_CANVAS_SEL = '[data-testid="holiday-snow-overlay"] canvas:not(.ag-cs-snow-shed-cv),[data-testid="holiday-frost-overlay"] canvas';
  const DRAW_METHODS = ['clearRect', 'fillRect', 'strokeRect', 'drawImage', 'putImageData', 'fill', 'stroke'];
  const IDLE_QUIESCE_MS = 2500;
  const INTERACT_WINDOW_MS = 1200;
  const POINTER_BOTTOM_ZONE_PX = 260;
  const LARGE_DATA_SRC_LEN = 120000;
  const LARGE_PIXEL_AREA = 360000;
  const GIF_RE = /^data:image\/gif\b|\.gif(?:[?#]|$)/i;
  const DATA_IMG_RE = /^data:image\//i;
  const ATTR_FILTER = ['src', 'srcset', 'class', 'alt', 'data-agy-ema-rendered', 'data-agy-ema-file', 'data-testid'];

  const isFn = (v) => typeof v === 'function';
  const safe = (fn) => { try { return fn(); } catch {} };
  const isEnabledCfg = (cfg) => !cfg || (cfg.hostPerf !== 'off' && cfg.hostPerf !== false);
  const ga = (n, k) => (n && isFn(n.getAttribute) ? n.getAttribute(k) : null);
  const sa = (n, k, v) => { if (n && isFn(n.setAttribute)) safe(() => n.setAttribute(k, v)); };
  const ra = (n, k) => { if (n && isFn(n.removeAttribute)) safe(() => n.removeAttribute(k)); };
  const hasAttr = (n, k) => (n && isFn(n.hasAttribute) ? Boolean(safe(() => n.hasAttribute(k))) : ga(n, k) !== null);
  const qs = (n, s) => safe(() => (n && isFn(n.querySelector) ? n.querySelector(s) : null)) || null;
  const qsa = (n, s) => safe(() => { const l = n && isFn(n.querySelectorAll) ? n.querySelectorAll(s) : null; return l ? Array.from(l) : []; }) || [];
  const isImg = (n) => Boolean(n && (!n.nodeType || n.nodeType === 1) && String(n.tagName || '').toUpperCase() === 'IMG');
  const readSrc = (img) => (img ? (ga(img, 'src') || (typeof img.src === 'string' ? img.src : '')) : '');
  const natSize = (img) => [Number(img.naturalWidth) || 0, Number(img.naturalHeight) || 0];

  const hasClass = (el, cls) => {
    if (!el) return false;
    if (el.classList && isFn(el.classList.contains) && el.classList.contains(cls)) return true;
    const raw = typeof el.className === 'string' ? el.className : (ga(el, 'class') || '');
    return raw ? raw.split(/\s+/).includes(cls) : false;
  };

  const isInConvView = (el) => {
    if (!el || el.isConnected === false) return false;
    if (isFn(el.closest)) return Boolean(el.closest(CONV_VIEW_SEL));
    for (let c = el, i = 0; c && i < 32; c = c.parentElement || c.parentNode, i++) {
      if (ga(c, 'data-testid') === 'conversation-view') return true;
    }
    return false;
  };

  const isResponsive = (img) => (
    hasAttr(img, 'srcset') || (typeof img.srcset === 'string' && Boolean(img.srcset.trim())) ||
    (isFn(img.closest) ? Boolean(img.closest('picture')) : String(img.parentElement?.tagName || '').toUpperCase() === 'PICTURE')
  );

  const isStickerImg = (img) => {
    if (!img) return false;
    if (hasClass(img, 'agy-ema-sticker')) return true;
    if (hasAttr(img, 'data-agy-ema-rendered') || hasAttr(img, 'data-agy-ema-file')) return true;
    const alt = ga(img, 'alt') ?? (typeof img.alt === 'string' ? img.alt : '');
    return String(alt || '').trim().toLowerCase().startsWith('ema:');
  };

  function isTargetMediaImg(img) {
    if (!isImg(img) || img.isConnected === false || !isInConvView(img) || isResponsive(img) || isStickerImg(img)) return false;
    if (img.complete === false) return false;
    const [nw, nh] = natSize(img);
    if (nw <= 0) return false;
    const src = readSrc(img);
    if (!src || GIF_RE.test(src)) return false;
    return (DATA_IMG_RE.test(src) && src.length >= LARGE_DATA_SRC_LEN) || (nw * nh >= LARGE_PIXEL_AREA);
  }

  function mountHostMediaReclaim(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const doc = o.doc || (typeof document !== 'undefined' ? document : null);
    const win = o.root || (typeof window !== 'undefined' ? window : globalThis);
    const nowMs = () => (win && win.performance && isFn(win.performance.now) ? win.performance.now() : Date.now());
    const state = { status: 'active' };

    let lastConvView = null, domBusUnsub = null, fallbackMo = null, loadBound = false;
    let mountedAt = nowMs(), lastInteractAt = -1e9, lastResizeAt = -1e9, winBlurred = false;
    let origRaf = null, rafTickSeq = 0, activeRafTick = 0, snowEventsBound = false;
    const origDecodingMap = new WeakMap(), trackedImgs = new Set(), hintedImgs = new Set(), cvMap = new Map();

    const docRoot = () => doc?.documentElement || null;
    const eachImg = (node, fn) => { if (isImg(node)) fn(node); else for (const img of qsa(node, 'img')) fn(img); };
    const isAsyncDecoding = (img) => ga(img, 'decoding') === 'async' || img.decoding === 'async';

    // Non-destructive decoding="async" hinting (never mutates img.src or inline styles)
    function applyDecodingHint(img) {
      if (!img || isAsyncDecoding(img)) return;
      if (!origDecodingMap.has(img)) {
        const hadAttr = hasAttr(img, 'decoding');
        const attrVal = hadAttr ? ga(img, 'decoding') : null;
        const propVal = typeof img.decoding === 'string' ? img.decoding : undefined;
        origDecodingMap.set(img, { hadAttr, attrVal, propVal });
      }
      safe(() => { if (img.decoding !== 'async') img.decoding = 'async'; });
      sa(img, 'decoding', 'async');
      hintedImgs.add(img);
    }

    function restoreDecodingHint(img) {
      if (!img) return;
      const orig = origDecodingMap.get(img);
      if (orig) {
        if (orig.hadAttr) sa(img, 'decoding', orig.attrVal != null ? orig.attrVal : '');
        else ra(img, 'decoding');
        safe(() => {
          if (orig.propVal !== undefined) img.decoding = orig.propVal;
          else if (Object.prototype.hasOwnProperty.call(img, 'decoding')) delete img.decoding;
        });
        origDecodingMap.delete(img);
      }
      hintedImgs.delete(img);
    }

    function untrackImg(img) {
      if (!img) return;
      restoreDecodingHint(img);
      trackedImgs.delete(img);
    }

    function trackImg(img) {
      if (!img) return;
      if (hasAttr(img, ATTR_OFFLOADED)) ra(img, ATTR_OFFLOADED);
      if (!isTargetMediaImg(img)) { untrackImg(img); return; }
      trackedImgs.add(img);
      applyDecodingHint(img);
    }

    // Official holiday snow/frost canvas rAF idle quiesce (preserves first getContext opts & shared rAFs)
    const isHardPaused = () => Boolean(doc?.hidden || winBlurred || ga(docRoot(), 'data-ag-cs-win-blur') === '1');
    const isMotionSuspended = () => Boolean(isHardPaused() || ga(docRoot(), 'data-ag-cs-motion') === 'off' || ga(docRoot(), 'data-ag-cs-perf-mode') === 'performance');
    const minInitFrames = (rec) => (rec.kind === 'frost' ? 1 : 2);
    const getSnowMinGapMs = (now) => {
      const h = docRoot();
      if (ga(h, 'data-ag-cs-stream-active') === '1' || ga(h, 'data-ag-perf-busy') === '1') return 110;
      return now - lastInteractAt <= INTERACT_WINDOW_MS ? 16 : 52;
    };
    const resolveCanvasKind = (canvas) => {
      for (let cur = canvas, steps = 0; cur && steps < 8; cur = cur.parentElement, steps++) {
        if (ga(cur, 'data-testid') === 'holiday-frost-overlay') return 'frost';
      }
      return 'snow';
    };
    const canIdleFreezeCanvases = (now) => {
      if (!cvMap.size || now - Math.max(mountedAt, lastInteractAt, lastResizeAt) <= IDLE_QUIESCE_MS) return false;
      for (const rec of cvMap.values()) {
        if (rec.paintCount < minInitFrames(rec) || now - Math.max(mountedAt, lastInteractAt, rec.attachedAt, rec.lastResizeAt) <= IDLE_QUIESCE_MS) return false;
      }
      return true;
    };
    const shouldAllowCanvasPaint = (rec, now) => {
      if (state.status !== 'active') return true;
      if (isHardPaused()) return false;
      if (isMotionSuspended()) return rec.kind === 'frost' && rec.paintCount === 0;
      if (rec.paintCount < minInitFrames(rec)) return true;
      if (now - Math.max(mountedAt, lastInteractAt, rec.attachedAt, rec.lastResizeAt) > IDLE_QUIESCE_MS) return false;
      const gap = getSnowMinGapMs(now);
      return !(rec.lastPaintAt > 0 && now - rec.lastPaintAt < gap - 3);
    };
    const wrappedRaf = function guardedSnowIdleRaf(cb) {
      if (!isFn(cb) || state.status !== 'active') return origRaf.call(win, cb);
      return origRaf.call(win, (ts) => {
        activeRafTick = ++rafTickSeq;
        try { return cb(ts); } finally { activeRafTick = 0; }
      });
    };
    const markInteraction = () => { if (state.status === 'active') lastInteractAt = nowMs(); };
    const onResizeWake = () => {
      if (state.status !== 'active') return;
      lastResizeAt = nowMs();
      for (const rec of cvMap.values()) { rec.lastResizeAt = lastResizeAt; rec.paintCount = 0; }
    };
    const onWinBlur = () => { winBlurred = true; };
    const onWinFocus = () => { winBlurred = false; };
    const onPassiveMove = (ev) => {
      if (state.status !== 'active') return;
      const y = ev && ev.clientY;
      if (Number.isFinite(y) && y >= (Number(win?.innerHeight) || 900) - POINTER_BOTTOM_ZONE_PX) markInteraction();
    };
    const setSnowGuard = (on) => {
      if (on) {
        if (!origRaf && win && isFn(win.requestAnimationFrame)) { origRaf = win.requestAnimationFrame; win.requestAnimationFrame = wrappedRaf; }
        if (!snowEventsBound) {
          snowEventsBound = true;
          safe(() => { win?.addEventListener?.('resize', onResizeWake, { passive: true }); win?.addEventListener?.('blur', onWinBlur); win?.addEventListener?.('focus', onWinFocus); });
          safe(() => {
            doc?.addEventListener?.('keydown', markInteraction, { capture: true, passive: true });
            doc?.addEventListener?.('pointerdown', markInteraction, { capture: true, passive: true });
            doc?.addEventListener?.('pointermove', onPassiveMove, { capture: true, passive: true });
          });
        }
        return;
      }
      if (origRaf) { if (win && win.requestAnimationFrame === wrappedRaf) win.requestAnimationFrame = origRaf; origRaf = null; activeRafTick = 0; }
      if (snowEventsBound) {
        snowEventsBound = false;
        safe(() => { win?.removeEventListener?.('resize', onResizeWake, { passive: true }); win?.removeEventListener?.('blur', onWinBlur); win?.removeEventListener?.('focus', onWinFocus); });
        safe(() => {
          doc?.removeEventListener?.('keydown', markInteraction, { capture: true, passive: true });
          doc?.removeEventListener?.('pointerdown', markInteraction, { capture: true, passive: true });
          doc?.removeEventListener?.('pointermove', onPassiveMove, { capture: true, passive: true });
        });
      }
    };
    const unwrapCtx = (rec) => {
      if (!rec.ctx || !rec.origMethods) return;
      rec.origMethods.forEach((orig, m) => {
        if (orig.hasOwn && orig.desc) Object.defineProperty(rec.ctx, m, orig.desc);
        else delete rec.ctx[m];
      });
      rec.ctx = null; rec.origMethods = null;
    };
    const wrapCtx = (rec, ctxObj) => {
      if (!ctxObj || typeof ctxObj !== 'object' || rec.ctx === ctxObj) return;
      unwrapCtx(rec);
      rec.ctx = ctxObj; rec.origMethods = new Map();
      for (const m of DRAW_METHODS) {
        const origFn = ctxObj[m];
        if (!isFn(origFn)) continue;
        rec.origMethods.set(m, { hasOwn: Object.hasOwn(ctxObj, m), desc: Object.getOwnPropertyDescriptor(ctxObj, m) });
        ctxObj[m] = function guardedSnowDraw(...args) {
          if (state.status !== 'active' || !activeRafTick) return origFn.apply(this, args);
          const now = nowMs();
          if (rec.lastTickId !== activeRafTick) {
            rec.lastTickId = activeRafTick;
            rec.skipThisTick = !shouldAllowCanvasPaint(rec, now);
            if (rec.skipThisTick) rec.skippedFrames += 1; else { rec.paintCount += 1; rec.lastPaintAt = now; }
          }
          if (rec.skipThisTick) return;
          return origFn.apply(this, args);
        };
      }
    };
    const unwrapHostCanvas = (canvas, rec) => {
      safe(() => rec.ro?.disconnect?.());
      unwrapCtx(rec);
      if (rec.hasOwnGetCtx && rec.getCtxDesc) Object.defineProperty(canvas, 'getContext', rec.getCtxDesc);
      else if (!rec.hasOwnGetCtx) delete canvas.getContext;
      cvMap.delete(canvas);
    };
    const wrapHostCanvas = (canvas) => {
      if (!canvas || canvas.isConnected === false) return;
      const existing = cvMap.get(canvas);
      if (existing) {
        existing.kind = resolveCanvasKind(canvas);
        if ((canvas.width | 0) !== existing.lastW || (canvas.height | 0) !== existing.lastH) {
          existing.lastW = canvas.width | 0; existing.lastH = canvas.height | 0;
          existing.paintCount = 0; existing.lastResizeAt = nowMs();
        }
        return;
      }
      const origGetCtx = canvas.getContext;
      const rec = {
        kind: resolveCanvasKind(canvas), ctx: null, origMethods: null, ro: null,
        hasOwnGetCtx: Object.hasOwn(canvas, 'getContext'), getCtxDesc: Object.getOwnPropertyDescriptor(canvas, 'getContext'),
        attachedAt: nowMs(), lastResizeAt: -1e9, lastPaintAt: 0, lastTickId: -1, skipThisTick: false,
        paintCount: 0, skippedFrames: 0, lastW: canvas.width | 0, lastH: canvas.height | 0,
      };
      if (isFn(origGetCtx)) {
        canvas.getContext = function guardedSnowGetContext(type) {
          const out = origGetCtx.apply(this, arguments);
          if (type === '2d' && out && state.status === 'active') wrapCtx(rec, out);
          return out;
        };
      }
      if (isFn(win?.ResizeObserver)) {
        safe(() => { rec.ro = new win.ResizeObserver(onResizeWake); rec.ro.observe(canvas); });
      }
      cvMap.set(canvas, rec);
    };
    const syncCanvases = () => {
      const list = state.status === 'active' && doc ? qsa(doc, OVERLAY_CANVAS_SEL) : [];
      const curSet = new Set(list);
      for (const [cEl, rec] of [...cvMap.entries()]) if (!curSet.has(cEl) || cEl.isConnected === false) unwrapHostCanvas(cEl, rec);
      for (const cEl of curSet) wrapHostCanvas(cEl);
      setSnowGuard(cvMap.size > 0);
    };

    function scanNow() {
      if (state.status !== 'active' || !doc) return getStatus();
      for (const node of qsa(doc, `[${ATTR_OFFLOADED}]`)) ra(node, ATTR_OFFLOADED);
      const cv = qs(doc, CONV_VIEW_SEL);
      lastConvView = cv;
      const liveImgs = new Set(cv ? qsa(cv, 'img') : []);
      for (const prev of [...trackedImgs]) {
        if (!liveImgs.has(prev) || prev.isConnected === false || !isTargetMediaImg(prev)) untrackImg(prev);
      }
      for (const img of liveImgs) trackImg(img);
      syncCanvases();
      return getStatus();
    }

    function onIntersect(entries) {
      if (state.status !== 'active' || !Array.isArray(entries)) return;
      for (let i = 0; i < entries.length; i++) {
        const img = entries[i] && entries[i].target;
        if (!img) continue;
        if (img.isConnected === false) untrackImg(img);
        else trackImg(img);
      }
    }

    const onImgLoad = (ev) => {
      if (state.status !== 'active') return;
      const t = ev && ev.target;
      if (isImg(t)) trackImg(t);
    };

    const handleMutations = (recs) => {
      if (state.status !== 'active' || !Array.isArray(recs)) return;
      let needRescan = false, needCanvasSync = false;
      for (let i = 0; i < recs.length; i++) {
        const m = recs[i];
        if (!m) continue;
        if (m.type === 'childList') {
          for (let j = 0; m.removedNodes && j < m.removedNodes.length; j++) {
            const n = m.removedNodes[j];
            if (n === lastConvView) needRescan = true;
            eachImg(n, untrackImg);
          }
          for (let j = 0; m.addedNodes && j < m.addedNodes.length; j++) {
            const n = m.addedNodes[j];
            if (!n || n.isConnected === false) continue;
            if (!isImg(n) && (ga(n, 'data-testid') === 'conversation-view' || qs(n, CONV_VIEW_SEL))) needRescan = true;
            eachImg(n, trackImg);
          }
          needCanvasSync = true;
        } else if (m.type === 'attributes') {
          if (isImg(m.target)) trackImg(m.target);
          else if (m.attributeName === 'data-testid') needCanvasSync = true;
        }
      }
      if (needRescan) scanNow();
      else if (needCanvasSync) syncCanvases();
    };

    function attachObservers() {
      if (state.status !== 'active' || !doc) return;
      if (!loadBound) { loadBound = true; safe(() => { doc.addEventListener?.('load', onImgLoad, true); }); }
      const bus = win && win.__agPrismDomBus;
      if (!domBusUnsub && bus && isFn(bus.subscribe)) {
        safe(() => {
          domBusUnsub = bus.subscribe('host-media-reclaim', handleMutations, {
            doc, win, priority: 'low', throttleMs: 80,
            observeOptions: { childList: true, subtree: true, attributes: true, attributeFilter: ATTR_FILTER },
          });
        });
      } else if (!domBusUnsub && !fallbackMo) {
        const MO = (win && win.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
        const parent = qs(doc, CONV_VIEW_SEL)?.parentElement || doc.body || doc.documentElement;
        if (isFn(MO) && parent) safe(() => { fallbackMo = new MO(handleMutations); fallbackMo.observe(parent, { childList: true, subtree: true, attributes: true, attributeFilter: ATTR_FILTER }); });
      }
    }

    function detachObservers() {
      if (domBusUnsub) { safe(domBusUnsub); domBusUnsub = null; }
      if (fallbackMo) { safe(() => fallbackMo.disconnect?.()); fallbackMo = null; }
      if (loadBound) { loadBound = false; safe(() => { doc?.removeEventListener?.('load', onImgLoad, true); }); }
    }

    function destroy() {
      if (state.status === 'destroyed') return getStatus();
      state.status = 'destroyed';
      detachObservers();
      for (const [cEl, rec] of [...cvMap.entries()]) unwrapHostCanvas(cEl, rec);
      setSnowGuard(false);
      winBlurred = false;
      for (const img of [...hintedImgs]) restoreDecodingHint(img);
      for (const img of [...trackedImgs]) restoreDecodingHint(img);
      for (const node of qsa(doc, `[${ATTR_OFFLOADED}]`)) ra(node, ATTR_OFFLOADED);
      trackedImgs.clear();
      hintedImgs.clear();
      lastConvView = null;
      return getStatus();
    }

    function sync(nextCfg) {
      const cfg = nextCfg && typeof nextCfg === 'object' ? nextCfg : {};
      if (!isEnabledCfg(cfg)) return destroy();
      if (state.status !== 'active') mountedAt = nowMs();
      state.status = 'active';
      attachObservers();
      return scanNow();
    }

    function getStatus() {
      let skippedCanvasFrames = 0;
      cvMap.forEach((rec) => { skippedCanvasFrames += rec.skippedFrames; });
      return {
        status: state.status,
        observedCount: trackedImgs.size,
        reclaimedCount: 0,
        hintedCount: hintedImgs.size,
        hidden: Boolean(doc?.hidden),
        wrappedCanvases: cvMap.size,
        rafGuarded: Boolean(origRaf),
        idleQuiesced: canIdleFreezeCanvases(nowMs()),
        skippedCanvasFrames,
      };
    }

    function getDebugState() {
      return { destroyed: state.status === 'destroyed', hasIo: false, ioRoot: null, hasDomBus: Boolean(domBusUnsub), hasFallbackMo: Boolean(fallbackMo), ...getStatus() };
    }

    if (!isEnabledCfg(o.config)) destroy(); else sync(o.config || {});
    return { sync, destroy, scanNow, markInteraction, getStatus, getDebugState, _onIntersect: onIntersect };
  }

  return { ATTR_OFFLOADED, IDLE_QUIESCE_MS, OVERLAY_CANVAS_SEL, isTargetMediaImg, mountHostMediaReclaim };
});
