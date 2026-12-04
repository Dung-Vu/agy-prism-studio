import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const cdp = require(path.join(ROOT, 'cdp.js'));
const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
const rippleCore = require(path.join(ROOT, 'ripple-core.js'));
const cssFlatten = require(path.join(ROOT, 'src', 'compiler', 'css-flatten.cjs'));
const cssPack = require(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'));

function makeClock(startNow = 1000) {
  let now = startNow;
  let seq = 1;
  const timers = new Map();
  const rafs = new Map();
  return {
    get now() { return now; },
    set now(v) { now = v; },
    timers,
    rafs,
    performance: { now: () => now },
    setTimeout(fn, ms = 0) {
      const id = seq++;
      const delay = Math.max(0, Number(ms) || 0);
      timers.set(id, { fn, ms: delay, due: now + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) {
      const id = seq++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { rafs.delete(id); },
    advance(deltaMs, tickMs = 16.5) {
      const end = now + deltaMs;
      while (now < end) {
        let nextTimer = null;
        for (const [id, t] of timers.entries()) {
          if (t.due <= end && (!nextTimer || t.due < nextTimer.t.due)) nextTimer = { id, t };
        }
        const nextRafTime = rafs.size > 0 ? Math.min(end, now + tickMs) : Infinity;
        if (nextTimer && nextTimer.t.due <= nextRafTime) {
          now = nextTimer.t.due;
          timers.delete(nextTimer.id);
          nextTimer.t.fn();
        } else if (nextRafTime < Infinity) {
          now = nextRafTime;
          const list = [...rafs.entries()];
          rafs.clear();
          for (const [, fn] of list) fn(now);
        } else {
          now = end;
        }
      }
    },
  };
}

function makeBus() {
  const m = new Map();
  return {
    add(t, fn) { if (!m.has(t)) m.set(t, new Set()); m.get(t).add(fn); },
    remove(t, fn) { m.get(t)?.delete(fn); },
    dispatch(t, ev = {}) { for (const fn of [...(m.get(t) || [])]) fn(ev); },
  };
}

function createSpy2dContext(counters) {
  return {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: false,
    clearRect() { counters.clearRect += 1; },
    fillRect() { counters.fillRect += 1; },
    fillText() { counters.fillText += 1; },
    strokeRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    arcTo() {},
    roundRect() {},
    rect() {},
    clip() {},
    fill() { counters.fill += 1; },
    stroke() { counters.stroke += 1; },
    save() {},
    restore() {},
    translate() {},
    scale() {},
    setTransform() {},
    drawImage() {},
    createLinearGradient() { return { addColorStop() {} }; },
    createRadialGradient() { return { addColorStop() {} }; },
    createImageData(w, h) {
      counters.createImageData += 1;
      return { width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) };
    },
    getImageData(_x, _y, w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) };
    },
    putImageData() { counters.putImageData += 1; },
  };
}

function makeFakeEl(tag, docRef, opts = {}) {
  const attrs = new Map();
  const bus = makeBus();
  const kids = [];
  const cls = new Set(String(opts.className || '').split(/\s+/).filter(Boolean));
  const counters2d = opts.counters2d || { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
  let ctx2dCache = null;

  const el = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    dataset: {},
    width: tag === 'canvas' ? (opts.cw ?? 300) : undefined,
    height: tag === 'canvas' ? (opts.ch ?? 150) : undefined,
    clientWidth: opts.w ?? 1200,
    clientHeight: opts.h ?? 720,
    hidden: false,
    isConnected: true,
    parentNode: null,
    parentElement: null,
    ownerDocument: docRef,
    children: kids,
    style: {
      setProperty(k, v) { this[k] = String(v); },
      removeProperty(k) { delete this[k]; },
      getPropertyValue(k) { return this[k] || ''; },
    },
    classList: {
      add(...a) { a.forEach((c) => c && cls.add(c)); },
      remove(...a) { a.forEach((c) => cls.delete(c)); },
      contains: (c) => cls.has(c),
    },
    get className() { return Array.from(cls).join(' '); },
    set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); },
    get firstChild() { return kids[0] || null; },
    get firstElementChild() { return kids[0] || null; },
    get nextElementSibling() {
      const p = el.parentElement;
      if (!p) return null;
      const i = p.children.indexOf(el);
      return i >= 0 ? p.children[i + 1] || null : null;
    },
    setAttribute(k, v) {
      const s = String(v);
      attrs.set(k, s);
      if (k === 'data-ag-cs-perf-mode') el.dataset.agCsPerfMode = s;
      if (k === 'class') el.className = s;
    },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) {
      attrs.delete(k);
      if (k === 'data-ag-cs-perf-mode') delete el.dataset.agCsPerfMode;
    },
    appendChild(c) { c.parentNode = c.parentElement = el; c.isConnected = true; kids.push(c); return c; },
    insertBefore(c, ref) {
      c.parentNode = c.parentElement = el;
      c.isConnected = true;
      const idx = ref ? kids.indexOf(ref) : -1;
      if (idx >= 0) kids.splice(idx, 0, c);
      else kids.push(c);
      return c;
    },
    replaceChild(n, o) {
      const idx = kids.indexOf(o);
      if (idx >= 0) { kids[idx] = n; o.parentNode = o.parentElement = null; o.isConnected = false; }
      else kids.push(n);
      n.parentNode = n.parentElement = el;
      n.isConnected = true;
      return o;
    },
    replaceWith(n) { if (el.parentNode) el.parentNode.replaceChild(n, el); },
    remove() {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
      }
      el.parentNode = el.parentElement = null;
      el.isConnected = false;
    },
    addEventListener(t, fn) { bus.add(t, fn); },
    removeEventListener(t, fn) { bus.remove(t, fn); },
    dispatch(t, ev = {}) { bus.dispatch(t, ev); },
    getBoundingClientRect() {
      return opts.rect || { left: 0, top: 0, width: el.clientWidth || 1200, height: el.clientHeight || 720, right: el.clientWidth || 1200, bottom: el.clientHeight || 720 };
    },
    matches(sel) {
      if (!sel) return false;
      return sel.split(',').some((raw) => {
        const s = raw.trim();
        if (!s) return false;
        if (s.startsWith('.')) return cls.has(s.slice(1));
        const m = s.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
        if (m) return el.hasAttribute(m[1]) && (m[2] === undefined || el.getAttribute(m[1]) === m[2]);
        return el.tagName === s.toUpperCase();
      });
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    getContext(type) {
      if (typeof opts.getContext === 'function') return opts.getContext(type, el);
      if (type === '2d') {
        if (!ctx2dCache) ctx2dCache = createSpy2dContext(counters2d);
        return ctx2dCache;
      }
      return null;
    },
    _counters2d: counters2d,
  };
  return el;
}

// ── Bug 1: 60Hz VSync (16.5ms) never drops to 30fps; 120/240/300Hz locks <=60fps; balanced/quality stay full-speed ──
test('Bug 1: 60Hz VSync (16.5ms) never beats down to 30fps in performance mode while 120/240/300Hz cap <=60fps and balanced/quality stay uncapped', () => {
  // 1) dom-bus tier throttle table
  assert.equal(domBusMod.PERF_CAPS_TABLE.performance.minFrameGapMs, 14.5, 'dom-bus performance minFrameGapMs must leave 14.5ms VSync margin');
  assert.equal(domBusMod.PERF_CAPS_TABLE.balanced.minFrameGapMs, 0, 'balanced must keep 0ms unthrottled');
  assert.equal(domBusMod.PERF_CAPS_TABLE.quality.minFrameGapMs, 0, 'quality must keep 0ms unthrottled');

  const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'), 'utf8');
  const hostSrc = fs.readFileSync(path.join(ROOT, 'home-ripple-host.js'), 'utf8');
  const auraSrc = fs.readFileSync(path.join(ROOT, 'conv-aura.js'), 'utf8');

  // 2) ripple-worker render loop uses g * 0.88 VSync margin while getPerfMinGapMs keeps 16.67 / 0 semantics
  assert.ok(workerSrc.includes('n-lD<g*.88'), 'ripple-worker internal rAF throttle must apply 0.88 VSync margin');

  // 3) home-ripple-host measured frame rates at 60Hz (16.5ms), 120Hz, 240Hz, 300Hz
  {
    const clock = makeClock(1000);
    const docBus = makeBus();
    const winBus = makeBus();
    const mos = [];
    const doc = { hidden: false };
    const html = makeFakeEl('html', doc);
    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    const body = makeFakeEl('body', doc);
    const home = makeFakeEl('div', doc, { className: 'agy-home', w: 1280, h: 720 });
    html.appendChild(body);
    body.appendChild(home);
    doc.documentElement = html;
    doc.body = body;
    doc.createElement = (t) => makeFakeEl(t, doc);
    doc.querySelector = (s) => (s === '.agy-home' ? home : null);
    doc.querySelectorAll = () => [];
    doc.addEventListener = (t, fn) => docBus.add(t, fn);
    doc.removeEventListener = (t, fn) => docBus.remove(t, fn);

    const sb = {
      document: doc,
      devicePixelRatio: 2,
      performance: clock.performance,
      requestAnimationFrame: clock.requestAnimationFrame,
      cancelAnimationFrame: clock.cancelAnimationFrame,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      ResizeObserver: class { observe() {} disconnect() {} },
      MutationObserver: class { constructor(cb) { this.cb = cb; mos.push(this); } observe() {} disconnect() {} },
      addEventListener: (t, fn) => winBus.add(t, fn),
      removeEventListener: (t, fn) => winBus.remove(t, fn),
      Math, Number, String, Boolean, Array, Object, Map, Set,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(workerSrc, sb);
    vm.runInNewContext(hostSrc, sb);

    assert.equal(sb.__agPrismRippleWorker.getPerfMinGapMs(doc), 16.67);
    let fieldDraws = 0;
    const mockRc = {
      RIPPLE: { cellWidth: 18, cellHeight: 24 },
      parseCssColorToRgb: () => [200, 210, 220],
      createWaveField: () => ({ active: () => true, disturb() {}, advance() {}, skimmer() {} }),
      createGlyphField: () => ({
        mode: 'webgl2',
        resize() {},
        invalidate() {},
        draw() { fieldDraws += 1; },
        needsDraw: () => true,
        busy: () => true,
        setCalmZones() {},
        releaseBackingStore() {},
        dispose() {},
      }),
      mountBrandHorizonGlow: () => ({
        mode: 'webgl2',
        resize() {},
        invalidate() {},
        draw() {},
        clear() {},
        releaseBackingStore() {},
        dispose() {},
      }),
    };

    const ctl = sb.__agPrismHomeRippleHost.createHomeRippleController({
      rippleCore: mockRc,
      isDestroyed: () => false,
      isAllowed: () => true,
      isConvAllowed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    });
    ctl.sync();
    // 60Hz real VSync 16.5ms: must never drop to 30fps!
    const d0 = fieldDraws;
    clock.advance(1000, 16.5);
    const fps60 = fieldDraws - d0;
    assert.ok(fps60 >= 55 && fps60 <= 62, `home-ripple-host performance 60Hz (16.5ms) must stay ~60fps instead of 30fps, got ${fps60}`);

    // 120Hz (8.33ms) / 240Hz (4.17ms) / 300Hz (3.33ms): cleanly locked around 60fps
    for (const [hz, dt] of [[120, 8.333], [240, 4.167], [300, 3.333]]) {
      const before = fieldDraws;
      clock.advance(1000, dt);
      const fps = fieldDraws - before;
      assert.ok(fps >= 45 && fps <= 62, `home-ripple-host performance ${hz}Hz must stay ~60fps, got ${fps}`);
    }

    // balanced / quality stay unthrottled at 240Hz
    for (const mode of ['balanced', 'quality']) {
      html.setAttribute('data-ag-cs-perf-mode', mode);
      assert.equal(sb.__agPrismRippleWorker.getPerfMinGapMs(doc), 0);
      const before = fieldDraws;
      clock.advance(1000, 4.167);
      const fps = fieldDraws - before;
      assert.ok(fps >= 200, `home-ripple-host ${mode} at 240Hz must stay unthrottled, got ${fps}`);
    }
    ctl.unmount();
  }

  // 4) conv-aura at 60Hz (16.5ms) never drops to 30fps, and 300Hz stays <=60fps
  {
    const clock = makeClock(1000);
    const doc = { hidden: false, hasFocus: () => true };
    const html = makeFakeEl('html', doc);
    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    const seat = makeFakeEl('div', doc, { w: 900, h: 600 });
    const convView = makeFakeEl('div', doc, { w: 900, h: 600 });
    convView.setAttribute('data-testid', 'conversation-view');
    const stopBtn = makeFakeEl('button', doc);
    stopBtn.setAttribute('data-testid', 'stop-button');
    seat.appendChild(convView);
    convView.appendChild(stopBtn);
    doc.documentElement = html;
    doc.createElement = (t) => makeFakeEl(t, doc);
    doc.querySelector = () => null;
    doc.querySelectorAll = (sel) => (sel.includes('conversation-view') ? [convView] : sel.includes('stop-button') ? [stopBtn] : []);
    doc.addEventListener = () => {};
    doc.removeEventListener = () => {};

    const sb = {
      document: doc,
      devicePixelRatio: 2,
      performance: clock.performance,
      requestAnimationFrame: clock.requestAnimationFrame,
      cancelAnimationFrame: clock.cancelAnimationFrame,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      ResizeObserver: class { observe() {} disconnect() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      addEventListener() {},
      removeEventListener() {},
      WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean, Date,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(workerSrc, sb);
    vm.runInNewContext(auraSrc, sb);

    let glowDraws = 0;
    const ctl = sb.__agPrismConvAura.createConvAuraController({
      isDestroyed: () => false,
      isHomeRippleEnabled: () => true,
      isMotionStandardOrUltra: () => true,
      isDarkTheme: () => true,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getSpectrumMode: () => 'default',
      isWindowFocused: () => true,
      rippleCore: {
        resolveHorizonDpr: (raw, sc) => Math.min(raw, 2) * sc,
        mountBrandHorizonGlow: (cv) => ({
          mode: 'webgl2',
          resize(w, h, dpr) { cv.width = Math.max(1, Math.round(w * dpr)); cv.height = Math.max(1, Math.round(h * dpr)); },
          releaseBackingStore() { cv.width = cv.height = 0; },
          invalidate() {},
          clear() {},
          draw() { glowDraws += 1; },
          drawStaticSnapshot() { glowDraws += 1; },
          dispose() {},
        }),
      },
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    ctl.sync();

    const d60 = glowDraws;
    clock.advance(1000, 16.5);
    const fps60 = glowDraws - d60;
    assert.ok(fps60 >= 55 && fps60 <= 62, `conv-aura performance 60Hz (16.5ms) must stay ~60fps instead of 30fps, got ${fps60}`);

    const d300 = glowDraws;
    clock.advance(1000, 3.333);
    const fps300 = glowDraws - d300;
    assert.ok(fps300 <= 60 && fps300 >= 50, `conv-aura performance 300Hz must cap <=60fps, got ${fps300}`);
    ctl.unmount();
  }
});

// ── Bug 2: Hot-switching performanceMode immediately resyncs optics / ripple / aura / rim + CdpClient.cs no-domBus fallback ──
test('Bug 2: hot-switching performanceMode immediately syncs ripple/aura/rim/optics without restart and CdpClient.cs has no-domBus fallback', () => {
  const uiSrc = fs.readFileSync(path.join(ROOT, 'ui-runtime.js'), 'utf8');
  const domBusSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'), 'utf8');
  const i18nCoreSrc = fs.readFileSync(path.join(ROOT, 'i18n-core.js'), 'utf8');
  const clock = makeClock(1000);
  const lsMap = new Map();
  const doc = { hidden: false, readyState: 'complete', hasFocus: () => true };
  const html = makeFakeEl('html', doc);
  const head = makeFakeEl('head', doc);
  const body = makeFakeEl('body', doc, { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);
  doc.documentElement = html;
  doc.head = head;
  doc.body = body;
  doc.createElement = (t) => makeFakeEl(t, doc);
  doc.getElementById = (id) => html.querySelector(`#${id}`);
  doc.querySelector = (s) => html.querySelector(s);
  doc.querySelectorAll = (s) => html.querySelectorAll(s);
  doc.addEventListener = () => {};
  doc.removeEventListener = () => {};

  const calls = { rippleSync: 0, rippleRefresh: 0, auraSync: 0, auraRefresh: 0, rimInvalidate: 0, caretBump: 0 };
  const sb = {
    document: doc,
    devicePixelRatio: 2,
    performance: clock.performance,
    requestAnimationFrame: clock.requestAnimationFrame,
    cancelAnimationFrame: clock.cancelAnimationFrame,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    localStorage: {
      getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
      setItem: (k, v) => lsMap.set(k, String(v)),
      removeItem: (k) => lsMap.delete(k),
    },
    navigator: { language: 'en-US', deviceMemory: 16, hardwareConcurrency: 16 },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    ResizeObserver: class { observe() {} disconnect() {} },
    WeakSet, WeakMap, Set, Map, Array, Object, Math, Number, String, Boolean, Date, JSON, RegExp, Promise, Error,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(domBusSrc, sb);
  vm.runInNewContext(i18nCoreSrc, sb);
  sb.__agPrismHomeRippleHost = {
    createHomeRippleController: () => ({
      sync() { calls.rippleSync += 1; },
      park() {},
      unmount() {},
      refreshTheme() { calls.rippleRefresh += 1; },
      triggerLiftoffBurst() {},
      triggerTideSwell() {},
      getMount: () => null,
    }),
  };
  sb.__agPrismConvAura = {
    createConvAuraController: () => ({
      prime() {},
      sync() { calls.auraSync += 1; },
      park() {},
      unmount() {},
      refreshTheme() { calls.auraRefresh += 1; },
      triggerStart() {},
      triggerLiftoffEbb() {},
      advancePhase: () => 'off',
      getInstance: () => null,
    }),
  };
  sb.__agPrismRimCanvas = {
    createPrismRimCanvasController: () => ({
      onPointerMove() {},
      cancelPendingRaf() {},
      pauseForOverlay() {},
      teardown() {},
      markDirty() {},
      invalidateMetrics() { calls.rimInvalidate += 1; },
      mountNewBoxes() {},
      rescanNow() {},
      getLastPointerPos: () => ({ x: -9999, y: -9999 }),
    }),
  };
  sb.__agPrismSmoothCaret = {
    createSmoothCaretController: () => ({
      measureSnapshot: () => [],
      applyMutations() {},
      sync() {},
      queue() {},
      teardown() {},
      bumpMetricsEpoch() { calls.caretBump += 1; },
    }),
  };
  vm.runInNewContext(uiSrc, sb);
  sb.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, performanceMode: 'balanced', language: 'en', codeHash: cdp.resolveCurrentBundleCodeHash() });
  assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');

  // Hot-switch balanced -> performance (settings panel saveSettingsBatch path)
  const snap1 = { ...calls };
  sb.__agPrism.saveSettingsBatch({ performanceMode: 'performance' });
  assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
  assert.ok(calls.rippleSync > snap1.rippleSync, 'Hot-switching to performance must trigger rippleCtl.sync()');
  assert.ok(calls.rippleRefresh > snap1.rippleRefresh, 'Hot-switching to performance must trigger rippleCtl.refreshTheme()');
  assert.ok(calls.auraSync > snap1.auraSync, 'Hot-switching to performance must trigger convAuraCtl.sync()');
  assert.ok(calls.auraRefresh > snap1.auraRefresh, 'Hot-switching to performance must trigger convAuraCtl.refreshTheme()');
  assert.ok(calls.rimInvalidate > snap1.rimInvalidate, 'Hot-switching to performance must trigger prismRimCtl.invalidateMetrics()');
  assert.ok(calls.caretBump > snap1.caretBump, 'Hot-switching to performance must trigger smoothCaretCtl.bumpMetricsEpoch()');

  // Hot-switch back to balanced -> immediately resyncs full quality
  const snap2 = { ...calls };
  sb.__agPrism.saveSettingsBatch({ performanceMode: 'balanced' });
  assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');
  assert.ok(calls.rippleSync > snap2.rippleSync && calls.rippleRefresh > snap2.rippleRefresh);
  assert.ok(calls.auraSync > snap2.auraSync && calls.auraRefresh > snap2.auraRefresh);
  assert.ok(calls.rimInvalidate > snap2.rimInvalidate);

  // configRefresh sets data-ag-cs-perf-mode even without domBus and stays < 4,000 B
  delete sb.__agDomBus;
  delete sb.__agPrismDomBus;
  const refreshExpr = cdp.buildConfigRefreshExpression({ performanceMode: 'performance' });
  assert.ok(Buffer.byteLength(refreshExpr, 'utf8') < 4000, `configRefresh size must be < 4,000 B, got ${Buffer.byteLength(refreshExpr, 'utf8')}`);
  const rr = vm.runInNewContext(refreshExpr, sb);
  assert.equal(rr.refreshed, true);
  assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
  sb.__agPrism.destroy();

  // CdpClient.cs BuildConfigRefreshExpression includes data-ag-cs-perf-mode fallback when domBus is absent
  const cdpCs = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const refIdx = cdpCs.indexOf('public static string BuildConfigRefreshExpression(');
  const endIdx = cdpCs.indexOf('public static string BuildOmniClientExpression(', refIdx);
  assert.ok(refIdx > 0 && endIdx > refIdx);
  const refBlock = cdpCs.slice(refIdx, endIdx);
  assert.ok(refBlock.includes('applyPerformanceMode') && refBlock.includes('data-ag-cs-perf-mode'), 'CdpClient.cs refresh must include domBus.applyPerformanceMode and fallback data-ag-cs-perf-mode');
});

// ── Bug 3: Under performance/eco, WebGL2 failure or contextlost never falls back to CPU 2D software rendering; stays 0-CPU static ──
test('Bug 3: performance/eco blocks CPU 2D fallback on WebGL2 failure or contextlost across ripple-core, worker, host & conv-aura while balanced/quality keep 2D fallback', () => {
  // 1) Direct ripple-core check
  for (const perfMode of ['performance', 'eco']) {
    const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
    const doc = { hidden: false };
    doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
    const html = makeFakeEl('html', doc);
    html.setAttribute('data-ag-cs-perf-mode', perfMode);
    doc.documentElement = html;
    const cv = doc.createElement('canvas');
    const waves = rippleCore.createWaveField(10, 8);

    const field = rippleCore.createGlyphField(cv, 10, 8, waves, {});
    assert.equal(field.mode, 'none', `ripple-core createGlyphField must return mode='none' on WebGL2 failure in ${perfMode}`);
    const fieldPrefer2D = rippleCore.createGlyphField(cv, 10, 8, waves, { prefer2D: true });
    assert.equal(fieldPrefer2D.mode, 'none', `ripple-core createGlyphField must not fall back to CPU 2D on prefer2D in ${perfMode}`);

    const glow = rippleCore.mountBrandHorizonGlow(cv, { width: 640, height: 240 });
    assert.equal(glow.mode, 'none', `ripple-core mountBrandHorizonGlow must return mode='none' on WebGL2 failure in ${perfMode}`);
    const glowPrefer2D = rippleCore.mountBrandHorizonGlow(cv, { width: 640, height: 240, prefer2D: true });
    assert.equal(glowPrefer2D.mode, 'none', `ripple-core mountBrandHorizonGlow must not fall back to CPU 2D on prefer2D in ${perfMode}`);
    assert.equal(counters.putImageData, 0, `${perfMode} tier must keep 0 putImageData`);
    assert.equal(counters.createImageData, 0, `${perfMode} tier must keep 0 createImageData`);
  }

  // balanced / quality preserve existing 2D graceful fallback
  for (const richMode of ['balanced', 'quality']) {
    const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
    const doc = { hidden: false };
    doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
    const html = makeFakeEl('html', doc);
    html.setAttribute('data-ag-cs-perf-mode', richMode);
    doc.documentElement = html;
    const cv = doc.createElement('canvas');
    const field = rippleCore.createGlyphField(cv, 8, 6, rippleCore.createWaveField(8, 6), {});
    const glow = rippleCore.mountBrandHorizonGlow(cv, { width: 320, height: 120 });
    assert.equal(field.mode, '2d', `${richMode} tier keeps 2D fallback when WebGL2 fails`);
    assert.equal(glow.mode, '2d', `${richMode} tier glow keeps 2D fallback when WebGL2 fails`);
    field.dispose();
    glow.dispose();
  }

  // 1b) ripple-worker mountManagedField / mountManagedGlow refuse forced 2D fallback in performance tier
  {
    const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'), 'utf8');
    const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
    const doc = { hidden: false };
    doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
    const html = makeFakeEl('html', doc);
    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    doc.documentElement = html;
    const sb = { document: doc, Math, Number, String, Boolean, Array, Object, Map, Set };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(workerSrc, sb);
    let cv = doc.createElement('canvas');
    let swaps = 0;
    const sw = () => { swaps += 1; cv = doc.createElement('canvas'); return cv; };
    const mf = sb.__agPrismRippleWorker.mountManagedField({
      getCanvas: () => cv, swapCanvas: sw, cols: 8, rows: 6, dpr: 1, waves: rippleCore.createWaveField(8, 6),
      rippleCore, doc, prefer2D: false, allowWorker: false,
    });
    const mg = sb.__agPrismRippleWorker.mountManagedGlow({
      getCanvas: () => cv, swapCanvas: sw, rippleCore, doc, prefer2D: false, allowWorker: false,
    });
    assert.equal(mf.mode, 'none', 'ripple-worker mountManagedField must stay mode=none in performance tier');
    assert.equal(mg.mode, 'none', 'ripple-worker mountManagedGlow must stay mode=none in performance tier');
    assert.equal(swaps, 0, 'Must never swapCanvas to 2D after WebGL2 failure in performance tier');
  }

  // 2) home-ripple-host + real ripple-core: WebGL2 fail -> 0-CPU static; hot-switching balanced <-> performance toggles 2D cleanly
  {
    const hostSrc = fs.readFileSync(path.join(ROOT, 'home-ripple-host.js'), 'utf8');
    const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'), 'utf8');
    const coreSrc = fs.readFileSync(path.join(ROOT, 'ripple-core.js'), 'utf8');
    const clock = makeClock(1000);
    const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
    const doc = { hidden: false };
    const html = makeFakeEl('html', doc);
    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    const body = makeFakeEl('body', doc);
    const home = makeFakeEl('div', doc, { className: 'agy-home', w: 800, h: 600 });
    html.appendChild(body);
    body.appendChild(home);
    doc.documentElement = html;
    doc.body = body;
    doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
    doc.querySelector = (s) => (s === '.agy-home' ? home : null);
    doc.querySelectorAll = () => [];
    doc.addEventListener = () => {};
    doc.removeEventListener = () => {};

    const sb = {
      document: doc,
      devicePixelRatio: 2,
      performance: clock.performance,
      requestAnimationFrame: clock.requestAnimationFrame,
      cancelAnimationFrame: clock.cancelAnimationFrame,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      ResizeObserver: class { observe() {} disconnect() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      addEventListener() {},
      removeEventListener() {},
      Math, Number, String, Boolean, Array, Object, Map, Set, Float32Array, Uint8Array, Uint8ClampedArray, Uint32Array,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(coreSrc, sb);
    vm.runInNewContext(workerSrc, sb);
    vm.runInNewContext(hostSrc, sb);

    const ctl = sb.__agPrismHomeRippleHost.createHomeRippleController({
      rippleCore: sb.__agCsRippleCore,
      isDestroyed: () => false,
      isAllowed: () => true,
      isConvAllowed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    });
    ctl.sync();
    clock.advance(100, 16);
    const m = ctl.getMount();
    assert.equal(m.field.mode, 'none', 'home-ripple-host performance tier without WebGL2 must keep field.mode=none');
    assert.equal(m.glow.mode, 'none', 'home-ripple-host performance tier without WebGL2 must keep glow.mode=none');
    assert.equal(m.canvas.style.display, 'none', 'Field canvas must be hidden when no renderer is active');
    assert.equal(m.glowCanvas.style.display, 'none', 'Glow canvas must be hidden when no renderer is active');
    assert.equal(m.sleeping, true, 'Must enter 0fps sleep immediately when no renderer is active');
    assert.equal(clock.rafs.size, 0, 'Must have 0 pending rAFs once sleeping');
    assert.equal(counters.putImageData, 0, 'Performance tier must maintain 0 putImageData throughout');

    // Hot-switch to balanced -> restores 2D fallback; hot-switch back to performance -> discards 2D and returns to 0-CPU static
    html.setAttribute('data-ag-cs-perf-mode', 'balanced');
    ctl.refreshTheme();
    assert.equal(m.field.mode, '2d');
    assert.equal(m.glow.mode, '2d');

    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    ctl.refreshTheme();
    assert.equal(m.field.mode, 'none');
    assert.equal(m.glow.mode, 'none');
    assert.equal(m.sleeping, true);
    assert.equal(clock.rafs.size, 0);
    ctl.unmount();

    // 2b) WebGL2 succeeds initially in performance tier then hits 2x webglcontextlost -> never fall back to 2D, stop at 0fps
    let lostF = null, lostG = null;
    const lostRc = {
      ...sb.__agCsRippleCore,
      createGlyphField(cv, cols, rows, waves, opts) {
        if (opts?.prefer2D) return sb.__agCsRippleCore.createGlyphField(cv, cols, rows, waves, opts);
        lostF = opts?.onContextLost || null;
        return { mode: 'webgl2', resize() {}, invalidate() {}, draw() {}, needsDraw: () => false, busy: () => false, setCalmZones() {}, releaseBackingStore() {}, dispose() {} };
      },
      mountBrandHorizonGlow(cv, opts) {
        if (opts?.prefer2D) return sb.__agCsRippleCore.mountBrandHorizonGlow(cv, opts);
        lostG = opts?.onContextLost || null;
        return { mode: 'webgl2', resize() {}, invalidate() {}, draw() {}, clear() {}, releaseBackingStore() {}, dispose() {} };
      },
    };
    const ctlLost = sb.__agPrismHomeRippleHost.createHomeRippleController({
      rippleCore: lostRc,
      isDestroyed: () => false,
      isAllowed: () => true,
      isConvAllowed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    });
    ctlLost.sync();
    assert.equal(ctlLost.getMount().field.mode, 'webgl2');
    lostF?.(); lostG?.();
    clock.advance(40, 16);
    lostF?.(); lostG?.();
    clock.advance(40, 16);
    assert.equal(ctlLost.getMount().field.mode, 'none', 'Consecutive contextlost in performance tier must never degrade to CPU 2D');
    assert.equal(ctlLost.getMount().glow.mode, 'none', 'Consecutive glow contextlost in performance tier must never degrade to CPU 2D');
    assert.equal(ctlLost.getMount().sleeping, true);
    assert.equal(clock.rafs.size, 0);
    ctlLost.unmount();
  }

  // 3) conv-aura + real ripple-core: performance WebGL2 fail stops at 0fps; balanced keeps 2D
  {
    const auraSrc = fs.readFileSync(path.join(ROOT, 'conv-aura.js'), 'utf8');
    const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'), 'utf8');
    const coreSrc = fs.readFileSync(path.join(ROOT, 'ripple-core.js'), 'utf8');
    const clock = makeClock(1000);
    const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
    const doc = { hidden: false, hasFocus: () => true };
    const html = makeFakeEl('html', doc);
    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    const seat = makeFakeEl('div', doc, { w: 800, h: 600 });
    const convView = makeFakeEl('div', doc, { w: 800, h: 600 });
    convView.setAttribute('data-testid', 'conversation-view');
    const stopBtn = makeFakeEl('button', doc);
    stopBtn.setAttribute('data-testid', 'stop-button');
    seat.appendChild(convView);
    convView.appendChild(stopBtn);
    doc.documentElement = html;
    doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
    doc.querySelector = () => null;
    doc.querySelectorAll = (sel) => (sel.includes('conversation-view') ? [convView] : sel.includes('stop-button') ? [stopBtn] : []);
    doc.addEventListener = () => {};
    doc.removeEventListener = () => {};

    const sb = {
      document: doc,
      devicePixelRatio: 2,
      performance: clock.performance,
      requestAnimationFrame: clock.requestAnimationFrame,
      cancelAnimationFrame: clock.cancelAnimationFrame,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      ResizeObserver: class { observe() {} disconnect() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      addEventListener() {},
      removeEventListener() {},
      WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean, Date, Float32Array, Uint8Array, Uint8ClampedArray, Uint32Array,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(coreSrc, sb);
    vm.runInNewContext(workerSrc, sb);
    vm.runInNewContext(auraSrc, sb);

    const ctl = sb.__agPrismConvAura.createConvAuraController({
      isDestroyed: () => false,
      isHomeRippleEnabled: () => true,
      isMotionStandardOrUltra: () => true,
      isDarkTheme: () => true,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getSpectrumMode: () => 'default',
      isWindowFocused: () => true,
      rippleCore: sb.__agCsRippleCore,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    ctl.sync();
    clock.advance(200, 16);
    const inst = ctl.getInstance();
    assert.equal(inst.glow.mode, 'none', 'conv-aura performance tier without WebGL2 must keep glow.mode=none');
    assert.equal(inst.canvas.style.display, 'none');
    assert.equal(inst.sleeping, true);
    assert.equal(clock.rafs.size, 0);
    assert.equal(clock.timers.size, 0);
    assert.equal(counters.putImageData, 0);
    ctl.unmount();
  }
});

// ── Bug 4: performance-only load shedding (prism-rim-canvas zeroed, dual-mascot-rig DPR<=1, style.css focused rules), 0 impact on balanced/quality ──
test('Bug 4: performance-only drains disable prism-rim-canvas, cap dual-mascot-rig DPR to 1, and scope style.css decorations while leaving balanced/quality intact', () => {
  // 1) prism-rim-canvas: draws normally in balanced/quality; zeroes and releases in performance/eco; restores on balanced
  {
    const rimSrc = fs.readFileSync(path.join(ROOT, 'prism-rim-canvas.js'), 'utf8');
    const clock = makeClock(1000);
    const doc = { hidden: false };
    const html = makeFakeEl('html', doc);
    html.setAttribute('data-ag-cs-ambient', '1');
    html.setAttribute('data-ag-cs-motion', 'ultra');
    html.setAttribute('data-ag-cs-theme', 'dark');
    html.setAttribute('data-ag-cs-perf-mode', 'balanced');
    const box = makeFakeEl('div', doc, {
      className: 'surface-composer-card',
      rect: { left: 100, top: 100, width: 400, height: 80, right: 500, bottom: 180 },
    });
    box.setAttribute('data-ag-cs-prism-box', '1');
    const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
    doc.documentElement = html;
    doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters });
    doc.getElementById = () => null;
    doc.querySelectorAll = (sel) => {
      if (sel.includes('data-ag-cs-prism-box')) return [box];
      if (sel.includes('ag-cs-prism-rim-cv')) return box.children.filter((c) => c.classList.contains('ag-cs-prism-rim-cv'));
      return [];
    };
    doc.addEventListener = () => {};
    doc.removeEventListener = () => {};

    const sb = {
      document: doc,
      devicePixelRatio: 2,
      performance: clock.performance,
      requestAnimationFrame: clock.requestAnimationFrame,
      cancelAnimationFrame: clock.cancelAnimationFrame,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      getComputedStyle: () => ({ borderRadius: '14px', getPropertyValue: () => '' }),
      addEventListener() {},
      removeEventListener() {},
      Math, Number, String, Boolean, Array, Object, Map, Set,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(rimSrc, sb);

    const ctl = sb.__agPrismRimCanvas.createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getAmbientIntensity: () => 1,
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    ctl.onPointerMove({ clientX: 220, clientY: 140, target: box });
    clock.advance(40, 16);
    const cv = box.querySelector('.ag-cs-prism-rim-cv');
    assert.ok(cv && cv.width > 0 && cv.height > 0, 'balanced tier must draw pointer-tracking prism Canvas');
    assert.ok(counters.stroke > 0 || counters.fill > 0, 'balanced tier must render prism glow');

    // Switch to performance -> invalidateMetrics immediately zeroes & releases canvas
    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    ctl.invalidateMetrics();
    assert.equal(cv.width, 0, 'performance tier must zero prism Canvas width');
    assert.equal(cv.height, 0, 'performance tier must zero prism Canvas height');
    const drawsAtPerf = counters.stroke + counters.fill;
    ctl.onPointerMove({ clientX: 260, clientY: 140, target: box });
    clock.advance(80, 16);
    assert.equal(counters.stroke + counters.fill, drawsAtPerf, 'Pointer move in performance tier must trigger 0 prism redraws');
    assert.equal(clock.rafs.size, 0, 'Pointer move in performance tier must schedule 0 rAFs');

    // Switch back to quality -> restores pointer-tracking prism completely
    html.setAttribute('data-ag-cs-perf-mode', 'quality');
    ctl.invalidateMetrics();
    ctl.onPointerMove({ clientX: 280, clientY: 140, target: box });
    clock.advance(40, 16);
    assert.ok(cv.width > 0 && cv.height > 0, 'Switching back to quality must restore prism Canvas');
    assert.ok(counters.stroke + counters.fill > drawsAtPerf, 'Switching back to quality must resume prism drawing');
    ctl.teardown();
  }

  // 2) dual-mascot-rig: on 2x HiDPI, performance caps DPR=1 (96x84), balanced/quality keep DPR=2 (192x168), hot-switch rescales live
  {
    const rigSrc = fs.readFileSync(path.join(ROOT, 'dual-mascot-rig.js'), 'utf8');
    const mountAt = (perfMode) => {
      const clock = makeClock(1000);
      const mos = [];
      const doc = { hidden: false };
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-perf-mode', perfMode);
      const body = makeFakeEl('body', doc);
      const host = makeFakeEl('div', doc, { w: 480, h: 120 });
      html.appendChild(body);
      body.appendChild(host);
      doc.documentElement = html;
      doc.body = body;
      doc.createElement = (t) => makeFakeEl(t, doc);
      doc.querySelector = () => null;
      doc.querySelectorAll = () => [];
      doc.addEventListener = () => {};
      doc.removeEventListener = () => {};

      const sb = {
        document: doc,
        devicePixelRatio: 2,
        performance: clock.performance,
        requestAnimationFrame: clock.requestAnimationFrame,
        cancelAnimationFrame: clock.cancelAnimationFrame,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        setInterval: () => 1,
        clearInterval() {},
        addEventListener() {},
        removeEventListener() {},
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
        MutationObserver: class { constructor(cb) { this.cb = cb; mos.push(this); } observe() {} disconnect() {} },
        ResizeObserver: class { observe() {} disconnect() {} },
        Math, Number, String, Boolean, Array, Object, Map, Set, WeakMap, WeakSet, Date, encodeURIComponent,
      };
      sb.window = sb;
      sb.globalThis = sb;
      doc.defaultView = sb;
      vm.runInNewContext(rigSrc, sb);
      const rig = sb.__agDualMascotRig.mountDualMascotStage(host, { mode: 'crab' });
      const actorCvs = host.querySelectorAll('canvas').filter((c) => c.width > 0);
      return { rig, html, mos, actorCvs };
    };

    const perf = mountAt('performance');
    assert.ok(perf.actorCvs.length >= 2);
    assert.equal(perf.actorCvs[0].width, 96, 'performance tier on 2x screen must lock main mascot Canvas width to DPR=1 (96)');
    assert.equal(perf.actorCvs[0].height, 84, 'performance tier on 2x screen must lock main mascot Canvas height to DPR=1 (84)');
    perf.rig.dispose();

    for (const mode of ['balanced', 'quality']) {
      const rich = mountAt(mode);
      assert.equal(rich.actorCvs[0].width, 192, `${mode} tier on 2x screen must keep main mascot Canvas DPR=2 (192)`);
      assert.equal(rich.actorCvs[0].height, 168, `${mode} tier on 2x screen must keep main mascot Canvas DPR=2 (168)`);
      // Hot-switch to performance -> attribute observer scales DPR down to 1 live
      rich.html.setAttribute('data-ag-cs-perf-mode', 'performance');
      for (const mo of rich.mos) mo.cb([{ type: 'attributes', attributeName: 'data-ag-cs-perf-mode', target: rich.html }]);
      assert.equal(rich.actorCvs[0].width, 96, `${mode} -> performance hot-switch must live-scale mascot Canvas width to 96`);
      assert.equal(rich.actorCvs[0].height, 84, `${mode} -> performance hot-switch must live-scale mascot Canvas height to 84`);
      rich.rig.dispose();
    }
  }

  // 3) Flattened style.css check: disables decorative blur/scroll-timeline/sheen only in performance scope while preserving loading spinners & balanced/quality
  {
    const rawCss = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
    const flatCss = cssPack.minifyCss(cssFlatten.flattenNestedCss(cssPack.minifyCss(rawCss)));
    assert.ok(flatCss.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"] [data-testid="conversation-view"]::before{animation:none!important;animation-timeline:auto!important;opacity:0!important}'));
    assert.ok(flatCss.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"] :is(.ag-cs-model-glyph,[data-ag-cs-sonar="1"]){filter:none!important;animation:none!important}'));
    assert.ok(flatCss.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"] .ag-cs-liftoff-veil{display:none!important}'));
    assert.ok(flatCss.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"] :is([data-ag-overview-running="1"],[data-ag-sp-running="1"],[data-ag-cs-caustic="1"],[data-ag-cs-fiber-camp])::after{animation:none!important}'));

    // Focused performance rule must not hide or pause status loading spinner semantics
    const perfLine = rawCss
      .split('\n')
      .find((l) => l.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"]') && l.includes('.ag-cs-liftoff-veil')) || '';
    assert.ok(perfLine, 'Focused performance load-shedding rule must exist');
    assert.equal(perfLine.includes('status-loading-spinner'), false, 'Focused performance rule must keep loading spinner visible');
    assert.equal(perfLine.includes('input-cancel-button'), false, 'Focused performance rule must keep stop button visible');

    // Default balanced/quality @supports scroll-driven header and model-glyph rules stay intact
    assert.ok(rawCss.includes('@supports (animation-timeline:scroll()){html[data-ag-cs-style] [data-testid="conversation-view"]::before{opacity:0;animation:ag-cs-top-fade linear both;animation-timeline:scroll(nearest block);animation-range:0px 28px}}'));
  }
});
