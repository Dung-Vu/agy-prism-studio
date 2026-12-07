// N8 module tests: zero-risk standard read-only low-end hardware tier + PR #126 Class-A 2D gradient cache & offscreen visibility
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const cdp = require(path.join(ROOT, 'cdp.js'));
const schema = require(path.join(ROOT, 'src', 'config', 'schema.cjs'));
const { createCh1Templates } = require(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'));
const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
const crystalCore = require(path.join(ROOT, 'crystal-prism-core.js'));
const { createPrismRimCanvasController } = require(path.join(ROOT, 'prism-rim-canvas.js'));

function createMockBrowserSandbox({ navigator: navObj = {}, localStorageInit = null } = {}) {
  const attrs = new Map();
  const dataset = {};
  const lsStore = new Map(Object.entries(localStorageInit || {}));
  const localStorage = {
    getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => { lsStore.set(String(k), String(v)); },
    removeItem: (k) => { lsStore.delete(String(k)); },
    _dump: () => Object.fromEntries(lsStore.entries()),
  };
  const makeNode = (tag) => {
    const m = new Map();
    const kids = [];
    const cls = new Set();
    const styleMap = new Map();
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      id: '',
      textContent: '',
      children: kids,
      parentNode: null,
      parentElement: null,
      isConnected: true,
      dataset: tag === 'html' ? dataset : {},
      style: {
        setProperty(k, v) { styleMap.set(k, String(v)); },
        getPropertyValue(k) { return styleMap.get(k) || ''; },
        removeProperty(k) { styleMap.delete(k); },
      },
      classList: {
        contains: (c) => cls.has(c),
        add: (...a) => a.forEach((c) => cls.add(c)),
        remove: (...a) => a.forEach((c) => cls.delete(c)),
      },
      setAttribute(k, v) {
        const s = String(v);
        if (tag === 'html') {
          attrs.set(k, s);
          if (k === 'data-ag-cs-perf-mode') dataset.agCsPerfMode = s;
        } else {
          m.set(k, s);
        }
      },
      getAttribute(k) {
        if (tag === 'html') return attrs.has(k) ? attrs.get(k) : null;
        return m.has(k) ? m.get(k) : null;
      },
      hasAttribute(k) { return tag === 'html' ? attrs.has(k) : m.has(k); },
      removeAttribute(k) {
        if (tag === 'html') {
          attrs.delete(k);
          if (k === 'data-ag-cs-perf-mode') delete dataset.agCsPerfMode;
        } else {
          m.delete(k);
        }
      },
      appendChild(c) { c.parentNode = c.parentElement = node; kids.push(c); return c; },
      remove() {
        node.isConnected = false;
        if (node.parentNode) {
          const i = node.parentNode.children.indexOf(node);
          if (i >= 0) node.parentNode.children.splice(i, 1);
          node.parentNode = node.parentElement = null;
        }
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 }),
      get lastElementChild() { return kids[kids.length - 1] || null; },
    };
    return node;
  };
  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body');
  body.classList.add('monaco-workbench');
  html.appendChild(head);
  html.appendChild(body);
  const byIdMap = new Map();
  const doc = {
    hidden: false,
    readyState: 'complete',
    title: 'Antigravity',
    documentElement: html,
    head,
    body,
    adoptedStyleSheets: [],
    hasFocus: () => true,
    createElement(tag) {
      const n = makeNode(tag);
      return new Proxy(n, {
        set(t, prop, val) {
          t[prop] = val;
          if (prop === 'id' && val) byIdMap.set(String(val), t);
          return true;
        },
      });
    },
    createElementNS: (_ns, tag) => makeNode(tag),
    getElementById: (id) => byIdMap.get(String(id)) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const sb = {
    document: doc,
    location: { href: 'vscode-file://vscode-app/index.html', pathname: '/' },
    navigator: { language: 'en-US', ...navObj },
    localStorage,
    devicePixelRatio: 2,
    innerWidth: 1440,
    innerHeight: 900,
    performance: { now: () => 1000 },
    CSSStyleSheet: class { replaceSync(css) { this.cssText = css; } },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
    console: { log() {}, warn() {}, error() {} },
    Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, Promise, RegExp, JSON, Proxy, Error, Float32Array, Uint8Array, Uint32Array, Uint8ClampedArray, Symbol,
  };
  doc.defaultView = sb;
  sb.window = sb;
  sb.globalThis = sb;
  return { sb, doc, html, localStorage };
}

test('detectLowEndHardware: accurately detects low-end devices, 0 false positives on 8-core+/8GB+, 0 OS probes & 0 telemetry', () => {
  // Low-end hardware matches
  assert.equal(domBusMod.detectLowEndHardware({ deviceMemory: 2, hardwareConcurrency: 4 }), true);
  assert.equal(domBusMod.detectLowEndHardware({ deviceMemory: 4, hardwareConcurrency: 8 }), true, '4GB RAM must be classified as low-end');
  assert.equal(domBusMod.detectLowEndHardware({ deviceMemory: 4 }), true);
  assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 4 }), true, '4 cores without >=8GB RAM must be classified as low-end');
  assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 2, deviceMemory: 0 }), true);
  assert.equal(domBusMod.detectLowEndHardware({ navigator: { deviceMemory: 4, hardwareConcurrency: 4 } }), true);
  assert.equal(domBusMod.detectLowEndHardware({ renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))' }), true);
  assert.equal(domBusMod.detectLowEndHardware({ glRenderer: 'llvmpipe (LLVM 15.0, 256 bits)' }), true);

  // Mid/high-end 300Hz devices and unknown env strictly return false (never falsely downgrade)
  assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 8, deviceMemory: 8 }), false);
  assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 16, deviceMemory: 8 }), false);
  assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 12, deviceMemory: 16 }), false);
  assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 8 }), false);
  assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 4, deviceMemory: 8 }), false, 'Explicit >=8GB RAM must not be misclassified by core count');
  assert.equal(domBusMod.detectLowEndHardware({}), false, 'Empty env conservatively returns false');
  assert.equal(domBusMod.detectLowEndHardware({ deviceMemory: -2, hardwareConcurrency: 'invalid' }), false);

  // Zero privacy exfiltration / zero OS probes / zero extra WebGL contexts / zero PR #126 frame-drop misdetection
  const domBusSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'), 'utf8');
  const ch1TplSrc = fs.readFileSync(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'), 'utf8');
  for (const [name, src] of [['dom-bus.js', domBusSrc], ['ch1-templates.cjs', ch1TplSrc]]) {
    assert.equal(/\b(?:child_process|execSync|execFile|spawnSync|wmic|Get-CimInstance|Get-WmiObject|powershell|reg\.exe|WScript)\b/i.test(src), false, `${name} must never invoke OS/WMI/PS probes`);
    assert.equal(/\b(?:fetch|XMLHttpRequest|sendBeacon|WebSocket)\s*\(/.test(src), false, `${name} must never send hardware info over network`);
    assert.equal(/getContext\s*\(\s*['"]webgl/i.test(src), false, `${name} must never allocate extra WebGL context`);
    assert.equal(/localStorage\.setItem/.test(src), false, `${name} must never persist hardware info to localStorage`);
    assert.equal(/\bfEmaDt\b/.test(src), false, `${name} must not introduce PR #126 30Hz frame-drop heuristic`);
  }
});

test('Cross-platform Schema default stability + isPerformanceModeExplicit / resolveEffectivePerformanceMode / resolvePerfModeAutoTag contracts', () => {
  // Schema defaults remain unchanged
  assert.equal(cdp.DEFAULT_CONFIG.performanceMode, 'balanced');
  assert.equal(cdp.DEFAULT_CONFIG.motionLevel, 'ultra');
  assert.equal(cdp.DEFAULT_CONFIG.targetFps, '180');

  // isPerformanceModeExplicit distinguishes explicit values from default/auto
  assert.equal(schema.isPerformanceModeExplicit(null), false);
  assert.equal(schema.isPerformanceModeExplicit({}), false);
  assert.equal(schema.isPerformanceModeExplicit({ palette: 'warm' }), false);
  assert.equal(schema.isPerformanceModeExplicit({ performanceMode: '' }), false);
  assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'auto' }), false);
  assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'balanced' }), true);
  assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'quality' }), true);
  assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'performance' }), true);
  assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'eco' }), true);

  // resolveEffectivePerformanceMode pure evaluation
  const lowEnv = { deviceMemory: 4, hardwareConcurrency: 4 };
  const highEnv = { deviceMemory: 8, hardwareConcurrency: 16 };
  assert.equal(domBusMod.resolveEffectivePerformanceMode(undefined, { explicit: false, env: lowEnv }), 'performance');
  assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: false, env: lowEnv }), 'performance');
  assert.equal(domBusMod.resolveEffectivePerformanceMode('auto', { explicit: false, env: lowEnv }), 'performance');
  assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: false, env: highEnv }), 'balanced');
  assert.equal(domBusMod.resolveEffectivePerformanceMode('auto', { explicit: false, env: highEnv }), 'balanced');
  // Explicit user preference always wins, even on low-end hardware
  assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: true, env: lowEnv }), 'balanced');
  assert.equal(domBusMod.resolveEffectivePerformanceMode('quality', { explicit: true, env: lowEnv }), 'quality');
  assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: false, savedMode: 'balanced', env: lowEnv }), 'balanced');
  assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: false, savedMode: 'balanced', forceAuto: true, env: lowEnv }), 'performance');

  // Real on-disk config.json detection (missing file / missing key / explicit balanced / explicit auto)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-n8-cfg-'));
  try {
    const tpl = createCh1Templates({
      rootDir: tmpDir,
      pluginVersion: cdp.PLUGIN_VERSION,
      readConfig: () => ({ ...cdp.DEFAULT_CONFIG }),
      resolveCurrentBundleCodeHash: () => 'test-hash',
      detectSystemUiLocale: () => 'en-US',
    });
    // 1) Missing config.json -> auto default (1)
    assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }), 1);
    assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }, null), 1);
    // 2) Legacy config.json without performanceMode key -> auto default (1)
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ palette: 'warm' }), 'utf8');
    assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }), 1);
    assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }, null), 1);
    // 3) User explicitly wrote performanceMode: 'balanced' -> locked explicit (0)
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ palette: 'warm', performanceMode: 'balanced' }), 'utf8');
    assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }), 0);
    assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }, null), 0);
    // 4) User explicitly wrote performanceMode: 'auto' -> explicit auto (2)
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ palette: 'warm', performanceMode: 'auto' }), 'utf8');
    assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }), 2);
    assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }, null), 2);
    // 5) Partial explicit patch { palette: 'warm', performanceMode: 'balanced' } -> locked explicit (0)
    assert.equal(tpl.resolvePerfModeAutoTag({ palette: 'warm', performanceMode: 'balanced' }), 0);
    assert.equal(tpl.resolvePerfModeAutoTag({ palette: 'warm' }), 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('E2E Ch1 inject & configRefresh: low-end auto-selects performance, high-end keeps balanced, explicit user choice never overridden', () => {
  // 1) Low-end device (4GB RAM / 4 cores) + implicit performanceMode -> resolves to performance tier
  {
    const { sb, html, localStorage } = createMockBrowserSandbox({ navigator: { deviceMemory: 4, hardwareConcurrency: 4 } });
    const expr = cdp.buildInjectExpression({ palette: 'obsidian', language: 'en' }, { noDiskCache: true });
    const res = vm.runInNewContext(expr, sb);
    assert.equal(res.status, 'ok');
    assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'performance');
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
    assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).maxFps, 60);
    assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).maxDpr, 1);
    assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).disableHeavyBlur, true);
    // localStorage contains no hardware probe keys
    const lsDump = JSON.stringify(localStorage._dump());
    assert.equal(/deviceMemory|hardwareConcurrency/i.test(lsDump), false);

    // User selects balanced in settings panel -> incremental refresh takes effect immediately and is never overridden
    const refBalanced = cdp.buildConfigRefreshExpression({ performanceMode: 'balanced' });
    const r1 = vm.runInNewContext(refBalanced, sb);
    assert.equal(r1.refreshed, true);
    assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'balanced');
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');

    // Switching to quality -> equally respected 100%
    const refQuality = cdp.buildConfigRefreshExpression({ performanceMode: 'quality' });
    const r2 = vm.runInNewContext(refQuality, sb);
    assert.equal(r2.refreshed, true);
    assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'quality');
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'quality');

    sb.__agPrism.destroy();
  }

  // 2) High-end device (16 cores / 8GB+) + same default config -> stays on balanced tier
  {
    const { sb, html } = createMockBrowserSandbox({ navigator: { deviceMemory: 8, hardwareConcurrency: 16 } });
    const expr = cdp.buildInjectExpression({ palette: 'obsidian', language: 'en' }, { noDiskCache: true });
    const res = vm.runInNewContext(expr, sb);
    assert.equal(res.status, 'ok');
    assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'balanced');
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');
    assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).maxFps, 180);
    assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).disableHeavyBlur, false);
    sb.__agPrism.destroy();
  }

  // 3) Low-end device + explicit initial performanceMode: 'balanced' / 'quality' -> respected without override
  for (const explicitMode of ['balanced', 'quality']) {
    const { sb, html } = createMockBrowserSandbox({ navigator: { deviceMemory: 2, hardwareConcurrency: 2 } });
    const expr = cdp.buildInjectExpression({ palette: 'obsidian', language: 'en', performanceMode: explicitMode }, { noDiskCache: true });
    const res = vm.runInNewContext(expr, sb);
    assert.equal(res.status, 'ok');
    assert.equal(sb.__agPrism.getState().cfg.performanceMode, explicitMode, `Explicit ${explicitMode} must not be overridden on low-end hardware`);
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), explicitMode);
    sb.__agPrism.destroy();
  }
});

test('dom-bus conservative getAdaptiveDprCap & safe observeViewportVisibility (IntersectionObserver offscreen pause)', () => {
  const ioInstances = [];
  class MockIO {
    constructor(cb, opts) {
      this.cb = cb;
      this.opts = opts;
      this.observed = new Set();
      this.disconnected = false;
      ioInstances.push(this);
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.disconnected = true; this.observed.clear(); }
    emit(el, isIntersecting) { this.cb([{ target: el, isIntersecting }]); }
  }
  const attrs = new Map();
  const dataset = {};
  const html = {
    nodeType: 1,
    dataset,
    setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'data-ag-cs-perf-mode') dataset.agCsPerfMode = String(v); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); if (k === 'data-ag-cs-perf-mode') delete dataset.agCsPerfMode; },
  };
  const win = { IntersectionObserver: MockIO, addEventListener() {}, removeEventListener() {} };
  const doc = { documentElement: html, defaultView: win, addEventListener() {}, removeEventListener() {} };
  win.document = doc;

  const bus = domBusMod.createInstance(doc, win);
  // High-end balanced does not tighten DPR
  const highEnv = { deviceMemory: 8, hardwareConcurrency: 12 };
  const low4gEnv = { deviceMemory: 4, hardwareConcurrency: 4 };
  const low2gEnv = { deviceMemory: 2, hardwareConcurrency: 2 };
  assert.equal(bus.getAdaptiveDprCap(1.5, highEnv), 1.5);
  assert.equal(bus.getAdaptiveDprCap(2, highEnv), 2);
  assert.equal(bus.getAdaptiveDprCap(0.75, highEnv), 0.75);
  // Low-end conservatively tightens DPR
  assert.equal(bus.getAdaptiveDprCap(1.5, low4gEnv), 1.25);
  assert.equal(bus.getAdaptiveDprCap(1.5, low2gEnv), 1);
  // performance tier enforces <= 1 cap
  bus.applyPerformanceMode('performance', doc, win);
  assert.equal(bus.getAdaptiveDprCap(2, highEnv), 1);

  // observeViewportVisibility dedup & offscreen teardown
  const el = { nodeType: 1, addEventListener() {}, removeEventListener() {} };
  const states = [];
  const off = bus.observeViewportVisibility(el, (vis) => states.push(vis));
  assert.equal(ioInstances.length, 1);
  assert.equal(ioInstances[0].opts?.rootMargin, '0px');
  ioInstances[0].emit(el, true);
  ioInstances[0].emit(el, true); // deduplicate repeated state
  ioInstances[0].emit(el, false);
  ioInstances[0].emit(el, false); // deduplicate repeated state
  ioInstances[0].emit(el, true);
  assert.deepEqual(states, [true, false, true]);
  off();
  assert.equal(ioInstances[0].disconnected, true, 'Idle IntersectionObserver should disconnect after unsubscribe');
  bus.dispose(doc, win);
});

test('crystal-prism-core caches 2D Canvas gradients by size/theme and invalidates cleanly on change', () => {
  let linearCreated = 0;
  let radialCreated = 0;
  let isDark = true;
  let height = 28;
  const ctx2d = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    save() {},
    restore() {},
    translate() {},
    beginPath() {},
    roundRect() {},
    clip() {},
    fillRect() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    arc() {},
    setTransform() {},
    clearRect() {},
    createLinearGradient() { linearCreated += 1; return { id: `lg-${linearCreated}`, addColorStop() {} }; },
    createRadialGradient() { radialCreated += 1; return { id: `rg-${radialCreated}`, addColorStop() {} }; },
  };
  const canvas = {
    width: 0,
    height: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 220, height }),
    getContext: (type) => (type === '2d' ? ctx2d : null),
  };

  const bar = crystalCore.mountCrystalPrismBar(canvas, {
    reduceMotion: false,
    force2D: true,
    getState: () => ({ isDark, prismStrength: 1, hideLock: true, fillRatio: 0.5, ambientIntensity: 1 }),
  });

  // First frame (hover + wake sweep): creates base + slot + gloss + wake = 4 linear gradients, spot = 1 radial gradient
  bar.setPointerClient(100, 14);
  bar.wake();
  assert.equal(bar.step(0.05), true);
  assert.equal(linearCreated, 4, 'First frame should create 4 cached linear gradients (base/slot/gloss/wake)');
  assert.equal(radialCreated, 1, 'First frame should create 1 cached radial gradient');

  // 10 consecutive pointer moves & animation frames (same size/theme) -> strictly 0 new gradient allocations!
  for (let i = 0; i < 10; i++) {
    bar.setPointerClient(60 + i * 10, 14);
    assert.equal(bar.step(0.05), true);
  }
  assert.equal(linearCreated, 4, 'Repeated redraws with same size/theme must hit linear gradient cache 100% (0 new)');
  assert.equal(radialCreated, 1, 'Repeated redraws with same size/theme must hit radial gradient cache 100% (0 new)');

  // Theme switch (dark -> light) -> base/slot/gloss 3 theme gradients invalidate & rebuild
  isDark = false;
  assert.equal(bar.step(0.05), true);
  assert.equal(linearCreated, 7, 'Theme switch must invalidate and rebuild base/slot/gloss');
  assert.equal(bar.step(0.05), true);
  assert.equal(linearCreated, 7, 'Subsequent redraw after theme switch hits cache again');

  // Height change (28 -> 36) -> base/slot/gloss 3 size-dependent gradients invalidate & rebuild
  height = 36;
  assert.equal(bar.step(0.05), true);
  assert.equal(linearCreated, 10, 'Canvas height change must invalidate and rebuild base/slot/gloss');
  assert.equal(bar.step(0.05), true);
  assert.equal(linearCreated, 10, 'Subsequent redraw after resize hits cache again');

  bar.dispose();
});

test('prism-rim-canvas caches 2D gradients by size/theme, invalidates on change, and tightens DPR on low-end', () => {
  const makeCtx = () => {
    const counts = { linear: 0, radial: 0 };
    return {
      counts,
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      lineWidth: 1,
      strokeStyle: '',
      fillStyle: '',
      clearRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      arcTo() {},
      closePath() {},
      save() {},
      restore() {},
      clip() {},
      translate() {},
      fillRect() {},
      fill() {},
      stroke() {},
      createRadialGradient() { counts.radial += 1; return { addColorStop() {} }; },
      createLinearGradient() { counts.linear += 1; return { addColorStop() {} }; },
    };
  };
  const boxes = [];
  const makeEl = (tag, attrs = {}, rect = { left: 100, top: 100, width: 400, height: 80, right: 500, bottom: 180 }) => {
    const am = new Map(Object.entries(attrs));
    const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    const kids = [];
    const ctx = tag === 'canvas' ? makeCtx() : null;
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      isConnected: true,
      width: 0,
      height: 0,
      style: { setProperty() {}, removeProperty() {} },
      children: kids,
      parentElement: null,
      _rect: rect,
      classList: { contains: (c) => cls.has(c), add: (...a) => a.forEach((c) => cls.add(c)), remove: (...a) => a.forEach((c) => cls.delete(c)) },
      getAttribute: (k) => (am.has(k) ? am.get(k) : null),
      setAttribute: (k, v) => { am.set(k, String(v)); if (k === 'class') { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); } },
      removeAttribute: (k) => am.delete(k),
      hasAttribute: (k) => am.has(k),
      get firstElementChild() { return kids[0] || null; },
      get nextElementSibling() { const p = el.parentElement; if (!p) return null; const i = p.children.indexOf(el); return i >= 0 ? p.children[i + 1] || null : null; },
      appendChild(c) { c.parentElement = el; kids.push(c); return c; },
      remove() { el.isConnected = false; },
      querySelector: (s) => (s === '.ag-cs-prism-rim-cv' ? kids.find((k) => k.className === 'ag-cs-prism-rim-cv') || null : null),
      getBoundingClientRect: () => el._rect,
      getContext: () => ctx,
      _ctx: ctx,
    };
    Object.defineProperty(el, 'className', {
      get: () => Array.from(cls).join(' '),
      set: (v) => { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); },
    });
    return el;
  };

  const html = makeEl('html', { 'data-ag-cs-ambient': '1', 'data-ag-cs-motion': 'ultra', 'data-ag-cs-theme': 'dark' });
  const doc = {
    hidden: false,
    documentElement: html,
    createElement: (t) => makeEl(t),
    getElementById: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes('data-ag-cs-prism-box="1"')) return boxes.filter((b) => b.getAttribute('data-ag-cs-prism-box') === '1');
      if (sel.includes('.ag-cs-prism-rim-cv')) return boxes.map((b) => b.querySelector('.ag-cs-prism-rim-cv')).filter(Boolean);
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;
  const prevDpr = globalThis.devicePixelRatio;
  const prevBus = globalThis.__agDomBus;
  const rafs = [];
  let now = 100;
  let dark = true;

  globalThis.document = doc;
  globalThis.devicePixelRatio = 2;
  globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => now };
  globalThis.__agDomBus = {
    getAdaptiveDprCap: (base) => Math.min(base, 1), // simulate low-end DPR=1.0 cap
  };

  const queuedCard = makeEl(
    'div',
    { 'data-testid': 'queued-messages-card', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-reflect': 'bottom' },
    { left: 100, top: 200, width: 400, height: 60, right: 500, bottom: 260 }
  );
  // Mirror card area > 120000 (600x260=156000) and far from queue card (top=700 > 260+280) to avoid overlap
  const mirrorCard = makeEl(
    'div',
    { class: 'ag-cs-home-panel', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-mirror': '1' },
    { left: 100, top: 700, width: 600, height: 260, right: 700, bottom: 960 }
  );
  boxes.push(queuedCard, mirrorCard);

  const ctl = createPrismRimCanvasController({
    isDestroyed: () => false,
    isDarkTheme: () => dark,
    motionReduced: () => false,
    getMinFrameGapMs: () => 0,
    getAmbientIntensity: () => 1,
    getAccentTone: () => 'default',
    canMountRealCanvas: () => true,
    setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
    runGuardedMut: (fn) => fn(),
  });

  try {
    ctl.mountNewBoxes();
    // 1) Queue card: first frame creates 2 radial + 1 linear gradient at low-end DPR=1.0 (width = 400 + pad 2 = 402)
    ctl.onPointerMove({ clientX: 250, clientY: 255, target: queuedCard });
    while (rafs.length) rafs.shift()(now += 16);
    const qCv = queuedCard.querySelector('.ag-cs-prism-rim-cv');
    assert.equal(qCv.width, 402, 'Low-end DPR=1.0 cap must allocate 1x physical canvas width');
    assert.equal(qCv._ctx.counts.linear, 1);
    assert.equal(qCv._ctx.counts.radial, 2);

    // 5 consecutive pointer moves -> 0 new gradient allocations
    for (let i = 1; i <= 5; i++) {
      ctl.onPointerMove({ clientX: 250 + i * 15, clientY: 255, target: queuedCard });
      while (rafs.length) rafs.shift()(now += 16);
    }
    assert.equal(qCv._ctx.counts.linear, 1, 'Queue card pointer moves must reuse destination-in linear gradient 100%');
    assert.equal(qCv._ctx.counts.radial, 2, 'Queue card pointer moves must reuse radial gradients 100%');

    // Switch to light theme -> radial gradients rebuild, unchanged-height linear mask stays cached
    dark = false;
    ctl.onPointerMove({ clientX: 300, clientY: 255, target: queuedCard });
    while (rafs.length) rafs.shift()(now += 16);
    assert.equal(qCv._ctx.counts.radial, 4, 'Theme switch must rebuild queue card radial gradients');
    assert.equal(qCv._ctx.counts.linear, 1, 'Pure alpha linear mask needs no rebuild when height is unchanged');

    // Change height -> linear mask invalidates and rebuilds
    queuedCard._rect = { left: 100, top: 200, width: 400, height: 90, right: 500, bottom: 290 };
    ctl.invalidateMetrics();
    ctl.onPointerMove({ clientX: 310, clientY: 285, target: queuedCard });
    while (rafs.length) rafs.shift()(now += 16);
    assert.equal(qCv._ctx.counts.linear, 2, 'Card height change must rebuild linear mask');

    // 2) Mirror card: keeps local 210px glow (1/frame) while caching 240px outer radial gradient (2 on first frame, +1 per move, rebuilds on theme switch)
    const mCv = mirrorCard.querySelector('.ag-cs-prism-rim-cv');
    ctl.onPointerMove({ clientX: 300, clientY: 800, target: mirrorCard });
    while (rafs.length) rafs.shift()(now += 16);
    assert.equal(mCv._ctx.counts.radial, 2, 'Mirror card first frame should create 2 radial gradients (local glow + outer rim)');
    for (let i = 1; i <= 5; i++) {
      ctl.onPointerMove({ clientX: 300 + i * 20, clientY: 800, target: mirrorCard });
      while (rafs.length) rafs.shift()(now += 16);
    }
    assert.equal(mCv._ctx.counts.radial, 7, 'Mirror card 5 pointer moves hit outer rim cache 100% (+5 local glow, not +10)');
    dark = true;
    ctl.onPointerMove({ clientX: 360, clientY: 800, target: mirrorCard });
    while (rafs.length) rafs.shift()(now += 16);
    assert.equal(mCv._ctx.counts.radial, 9, 'Theme switch rebuilds mirror card outer radial gradient (+1 glow +1 outer rim)');
  } finally {
    ctl.teardown();
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
    globalThis.performance = prevPerf;
    if (prevDpr === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prevDpr;
    if (prevBus === undefined) delete globalThis.__agDomBus; else globalThis.__agDomBus = prevBus;
  }
});

test('Native C# / Swift injectors align N8 __pmAuto & resolveAutoBootPerfMode and configRefresh G.__agDomBus fallback', () => {
  const csSrc = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const swiftSrc = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Common', 'CdpClient.swift'), 'utf8');
  const ch1TplSrc = fs.readFileSync(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'), 'utf8');

  // 1) ch1-templates.cjs configRefresh supports (W.__agDomBus || G.__agDomBus) and works when only globalThis.__agDomBus exists
  assert.match(
    ch1TplSrc,
    /\(W\.__agDomBus\s*\|\|\s*G\.__agDomBus\)\?\.resolveAutoBootPerfMode\?\.\(\w+,\s*W\)/,
    'ch1-templates.cjs configRefresh must use (W.__agDomBus || G.__agDomBus) consistently with mount wrapper'
  );
  {
    const { sb, html } = createMockBrowserSandbox({ navigator: { deviceMemory: 4, hardwareConcurrency: 4 } });
    const expr = cdp.buildInjectExpression({ palette: 'obsidian', language: 'en', performanceMode: 'balanced' }, { noDiskCache: true });
    assert.equal(vm.runInNewContext(expr, sb).status, 'ok');
    assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'balanced');
    // Simulate context where only globalThis.__agDomBus is defined (window reference absent)
    const isolatedWin = { ...sb, __agDomBus: undefined };
    const refSandbox = {
      ...sb,
      window: isolatedWin,
      globalThis: { ...sb, __agDomBus: sb.__agDomBus },
    };
    const refAuto = cdp.buildConfigRefreshExpression({ performanceMode: 'auto' });
    const refRes = vm.runInNewContext(refAuto, refSandbox);
    assert.equal(refRes.refreshed, true);
    assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'performance');
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
    sb.__agPrism.destroy();
  }

  // 2) Both C# CdpClient.cs and Swift CdpClient.swift implement __pmAuto detection and resolveAutoBootPerfMode on inject/refresh
  assert.ok(csSrc.includes('public static int ResolvePerfModeAutoTag(string baseDir)'));
  assert.ok(csSrc.includes('nextCfg["__pmAuto"] = pmAuto;'));
  assert.ok(csSrc.includes('initCfg["__pmAuto"] = pmAuto;'));
  assert.ok(csSrc.includes('(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(nextCfg, window)'));
  assert.ok(csSrc.includes('(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(bootCfg, window)'));

  assert.ok(swiftSrc.includes('static func resolvePerfModeAutoTag(baseDir: String) -> Int'));
  assert.ok(swiftSrc.includes('nextCfg["__pmAuto"] = .int(Int64(pmAuto))'));
  assert.ok(swiftSrc.includes('initCfg["__pmAuto"] = .int(Int64(pmAuto))'));
  assert.ok(swiftSrc.includes('(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(nextCfg, window)'));
  assert.ok(swiftSrc.includes('(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(bootCfg, window)'));
});
