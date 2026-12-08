// Domain regression tests: conversation entry bottom-pin anchoring (PR #172) & Ch14 crystal-prism-core.js migration
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { collectStaticRuntimeChannelEntries } from '../scripts/build-common.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));

function createStreamPinHarness() {
  const src = fs.readFileSync(path.join(ROOT, 'stream-choreography.js'), 'utf8');
  const rafs = [];
  const timers = new Map();
  let nextTimerId = 1;
  let now = 1000;
  let roInstances = [];
  const vpListeners = new Map();
  const listenerOptsLog = [];
  const orderLog = [];

  const vp = {
    tagName: 'DIV',
    nodeType: 1,
    isConnected: true,
    clientHeight: 600,
    scrollHeight: 2400,
    scrollTop: 1800,
    firstElementChild: { tagName: 'DIV', nodeType: 1, isConnected: true },
    getAttribute: (k) => (k === 'data-testid' ? 'autoscroll-viewport' : null),
    getBoundingClientRect: () => {
      orderLog.push('read:vp');
      return { top: 0, bottom: 600, height: 600 };
    },
    addEventListener(type, fn, opts) {
      listenerOptsLog.push({ type, opts });
      if (!vpListeners.has(type)) vpListeners.set(type, new Set());
      vpListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      vpListeners.get(type)?.delete(fn);
    },
  };

  const fakeDoc = {
    documentElement: { getAttribute: () => 'ultra' },
    body: {},
    activeElement: null,
    querySelectorAll: () => [],
  };

  const mkBtn = (id, tid, expanded, growBy, topY, { stealFocus = false, nativeAnchor = false } = {}) => {
    const attrs = new Map([['data-testid', tid], ['aria-expanded', expanded]]);
    let blurred = 0;
    const btn = {
      id,
      tagName: 'BUTTON',
      nodeType: 1,
      isConnected: true,
      get blurred() { return blurred; },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      hasAttribute: (k) => attrs.has(k),
      closest: (s) => (s.includes('autoscroll-viewport') ? vp : null),
      getBoundingClientRect: () => {
        orderLog.push(`read:${id}`);
        return { top: topY, bottom: topY + 24, height: 24 };
      },
      blur() {
        blurred++;
        if (fakeDoc.activeElement === btn) fakeDoc.activeElement = null;
      },
      click() {
        orderLog.push(`click:${id}`);
        attrs.set('aria-expanded', 'true');
        vp.scrollHeight += growBy;
        if (nativeAnchor) vp.scrollTop += growBy;
        if (stealFocus) fakeDoc.activeElement = btn;
      },
      querySelectorAll: () => [],
    };
    return btn;
  };

  const convEl = {
    tagName: 'DIV',
    nodeType: 1,
    isConnected: true,
    getAttribute: (k) => (k === 'data-testid' ? 'conversation-view' : null),
    querySelector: (s) => (s.includes('autoscroll-viewport') ? vp : null),
  };

  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.disconnected = false;
      roInstances.push(this);
    }
    observe(el) { this.observed.push(el); }
    disconnect() { this.disconnected = true; this.cb = null; }
  }

  const sb = {
    document: fakeDoc,
    window: {},
    performance: { now: () => now },
    requestAnimationFrame: (fn) => { rafs.push(fn); return rafs.length; },
    cancelAnimationFrame: (id) => { if (id > 0 && rafs[id - 1]) rafs[id - 1] = null; },
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, due: now + (ms || 0) });
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
    ResizeObserver: FakeResizeObserver,
    addEventListener() {},
    removeEventListener() {},
    Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(src, sb);

  let destroyed = false;
  const ctl = sb.__agPrismStreamChoreography.createStreamChoreographyController({
    isDestroyed: () => destroyed,
    isMotionStandardOrUltra: () => true,
    isMotionUltra: () => true,
    isConvRunning: () => false,
    isThoughtIsolatedNode: () => false,
    isThoughtMutationRecord: () => false,
    isManagedThoughtPanel: () => false,
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    runGuardedMut: (fn) => fn(),
  });

  const flushRafs = () => {
    let guard = 0;
    while (rafs.length && guard++ < 64) {
      const fn = rafs.shift();
      if (typeof fn === 'function') fn();
    }
  };
  const advanceTime = (ms) => {
    now += ms;
    for (const [id, item] of [...timers.entries()]) {
      if (item.due <= now) {
        timers.delete(id);
        item.fn();
      }
    }
  };
  const totalVpListeners = () => {
    let n = 0;
    for (const s of vpListeners.values()) n += s.size;
    return n;
  };

  return {
    ctl, vp, convEl, fakeDoc, mkBtn, vpListeners, listenerOptsLog, orderLog,
    roInstances, flushRafs, advanceTime, totalVpListeners,
    setDestroyed: (v) => { destroyed = v; },
  };
}

test('stream-choreography: entry bottom pin across ResizeObserver + multi-frame auto-unfold + blur focus guard + read-before-write', () => {
  const h = createStreamPinHarness();
  const innerBtns = [
    h.mkBtn('hist-0', 'tool-group-collapsible', 'false', 900, -1200),
    h.mkBtn('hist-1', 'tool-group-collapsible', 'false', 800, -400),
    h.mkBtn('last-0', 'tool-group-collapsible', 'false', 500, 460, { stealFocus: true }),
    h.mkBtn('last-1', 'tool-group-collapsible', 'false', 400, 520),
  ];
  const scope = { nodeType: 1, isConnected: true, querySelectorAll: (s) => (s.includes('tool-group-collapsible') ? innerBtns : []) };
  const outer = h.mkBtn('outer', 'worked-for-collapsible', 'true', 0, 420);
  outer.nextElementSibling = scope;
  h.fakeDoc.querySelectorAll = (s) => (s.includes('worked-for-collapsible') ? [outer] : []);

  assert.equal(h.ctl.armConvEntryBottomPin(h.convEl), true);
  assert.equal(h.ctl.isConvEntryPinActive(h.vp), true);
  assert.equal(h.roInstances.length, 1);
  assert.equal(h.roInstances[0].observed[0], h.vp.firstElementChild);

  // Verify all 3 user-interrupt listeners use { passive: true, once: true }
  assert.deepEqual(
    h.listenerOptsLog.map((x) => x.type).sort(),
    ['pointerdown', 'touchstart', 'wheel']
  );
  for (const item of h.listenerOptsLog) {
    assert.equal(item.opts?.passive, true);
    assert.equal(item.opts?.once, true);
  }

  // Auto-stay pinned to bottom after ResizeObserver height growth
  h.vp.scrollHeight += 350;
  h.roInstances[0].cb?.();
  assert.equal(h.vp.scrollTop, h.vp.scrollHeight - h.vp.clientHeight);

  // Multi-frame auto-expand keeps bottom pin without measuring button/viewport rects and blurs newly focused trigger
  h.orderLog.length = 0;
  h.ctl.syncWorkedForAutoUnfold();
  assert.equal(h.orderLog.some((x) => x.startsWith('read:')), false, 'Unfold must not measure button/viewport rectangles');

  h.flushRafs();
  assert.equal(h.vp.scrollTop, h.vp.scrollHeight - h.vp.clientHeight);
  assert.equal(innerBtns[2].blurred, 1, 'Focus-stealing auto-unfold trigger must be blurred immediately');
  assert.equal(h.fakeDoc.activeElement, null);

  // Auto-release ResizeObserver and all event listeners after idle window timeout
  h.advanceTime(1500);
  assert.equal(h.ctl.isConvEntryPinActive(h.vp), false);
  assert.equal(h.roInstances[0].disconnected, true);
  assert.equal(h.totalVpListeners(), 0);
});

test('stream-choreography: wheel / pointerdown / touchstart yield immediately and never yank scroll back', () => {
  for (const evType of ['wheel', 'pointerdown', 'touchstart']) {
    const h = createStreamPinHarness();
    assert.equal(h.ctl.armConvEntryBottomPin(h.convEl), true);
    const ro = h.roInstances[0];
    assert.equal(h.ctl.isConvEntryPinActive(h.vp), true);

    for (const fn of [...(h.vpListeners.get(evType) || [])]) fn({});
    assert.equal(h.ctl.isConvEntryPinActive(h.vp), false, `${evType} must abort bottom pin immediately`);
    assert.equal(ro.disconnected, true, `${evType} must disconnect ResizeObserver immediately`);
    assert.equal(h.totalVpListeners(), 0, `${evType} must detach all entry-pin listeners`);

    h.vp.scrollTop = 1200;
    h.vp.scrollHeight += 500;
    h.flushRafs();
    assert.equal(h.vp.scrollTop, 1200, `After ${evType}, pending rAF/growth must not pull viewport back to bottom`);
  }
});

test('stream-choreography: history keeps native anchoring and never restores a stale scroll position', () => {
  const h = createStreamPinHarness();
  h.vp.scrollHeight = 5000;
  h.vp.scrollTop = 2000;
  assert.equal(h.ctl.armConvEntryBottomPin(h.convEl), false, 'Mid-history position must not arm bottom pin');
  assert.equal(h.roInstances.length, 0, 'Mid-history open must not allocate ResizeObserver');

  const histAbove = h.mkBtn('hist-above', 'tool-group-collapsible', 'false', 600, -300, { nativeAnchor: true });
  const belowFold = h.mkBtn('below-fold', 'tool-group-collapsible', 'false', 450, 420);
  const scope = { nodeType: 1, isConnected: true, querySelectorAll: () => [histAbove] };
  const outer = h.mkBtn('outer', 'worked-for-collapsible', 'true', 0, -350);
  outer.nextElementSibling = scope;
  h.fakeDoc.querySelectorAll = (s) => (s.includes('worked-for-collapsible') ? [outer] : []);

  h.ctl.syncWorkedForAutoUnfold();
  assert.equal(h.vp.scrollTop, 2600, 'Native anchoring must be preserved without duplicate compensation');

  // With no new height on the next frame, never overwrite scrollTop if user scrolled away
  h.vp.scrollTop = 2450;
  h.vp.scrollHeight += 400;
  h.flushRafs();
  assert.equal(h.vp.scrollTop, 2450);

  // Expansion in the lower viewport half (>=0.45) must not shift current reading position
  const scope2 = { nodeType: 1, isConnected: true, querySelectorAll: () => [belowFold] };
  const outer2 = h.mkBtn('outer2', 'worked-for-collapsible', 'true', 0, 400);
  outer2.nextElementSibling = scope2;
  h.fakeDoc.querySelectorAll = (s) => (s.includes('worked-for-collapsible') ? [outer2] : []);
  h.ctl.syncWorkedForAutoUnfold();
  h.flushRafs();
  assert.equal(h.vp.scrollTop, 2450, 'Below-fold (>=0.45) unfold must preserve current scrollTop');
});

test('ui-runtime integration: route jump arms bottom pin, syncBleedTables compensates new wide tables with 0 hot-path scrollHeight reads, and teardownCore releases RO/listeners', () => {
  const scSrc = fs.readFileSync(path.join(ROOT, 'stream-choreography.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(ROOT, 'ui-runtime.js'), 'utf8');

  class FakeEl {
    constructor(tag, cls = '', attrs = {}) {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.className = cls;
      this.attrs = new Map(Object.entries(attrs));
      this.children = [];
      this.parentElement = null;
      this.parentNode = null;
      this.isConnected = true;
      this.listeners = new Map();
      this.style = {
        props: new Map(),
        setProperty: (k, v) => this.style.props.set(k, String(v)),
        getPropertyValue: (k) => this.style.props.get(k) || '',
        removeProperty: (k) => this.style.props.delete(k),
      };
      this.classList = {
        contains: (c) => this.className.split(/\s+/).includes(c),
        add: (...cs) => {
          const s = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cs) s.add(c);
          this.className = [...s].join(' ');
        },
        remove: (...cs) => {
          const s = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cs) s.delete(c);
          this.className = [...s].join(' ');
        },
      };
    }
    get firstChild() { return this.children[0] || null; }
    get firstElementChild() { return this.children[0] || null; }
    get childNodes() { return this.children; }
    get previousElementSibling() {
      const p = this.parentElement;
      if (!p) return null;
      const idx = p.children.indexOf(this);
      return idx > 0 ? p.children[idx - 1] : null;
    }
    get nextElementSibling() {
      const p = this.parentElement;
      if (!p) return null;
      const idx = p.children.indexOf(this);
      return idx >= 0 && idx + 1 < p.children.length ? p.children[idx + 1] : null;
    }
    appendChild(c) {
      c.parentElement = this;
      c.parentNode = this;
      this.children.push(c);
      return c;
    }
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
      }
      this.parentElement = this.parentNode = null;
      this.isConnected = false;
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    removeAttribute(k) { this.attrs.delete(k); }
    hasAttribute(k) { return this.attrs.has(k); }
    matches(sel) {
      return sel.split(',').some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        const mAttr = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (mAttr) return mAttr[2] === undefined ? this.hasAttribute(mAttr[1]) : this.getAttribute(mAttr[1]) === mAttr[2];
        return false;
      });
    }
    closest(sel) {
      for (let cur = this; cur; cur = cur.parentElement) if (cur.matches(sel)) return cur;
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }; }
  }

  const html = new FakeEl('html');
  const body = new FakeEl('body');
  html.appendChild(body);
  const conv = new FakeEl('div', '', { 'data-testid': 'conversation-view', 'data-cascade-id': 'cid-1' });
  const vp = new FakeEl('div', '', { 'data-testid': 'autoscroll-viewport' });
  const content = new FakeEl('div', 'flex flex-col');
  let vpScrollHeight = 2000;
  let scrollHeightReads = 0;
  Object.defineProperty(vp, 'clientHeight', { value: 600, configurable: true });
  Object.defineProperty(vp, 'scrollHeight', {
    get() { scrollHeightReads++; return vpScrollHeight; },
    set(v) { vpScrollHeight = v; },
    configurable: true,
  });
  vp.scrollTop = 1400;
  vp.appendChild(content);
  conv.appendChild(vp);
  body.appendChild(conv);

  const fakeDoc = {
    documentElement: html,
    body,
    hidden: false,
    hasFocus: () => true,
    createElement: (t) => new FakeEl(t),
    getElementById: () => null,
    getElementsByClassName: (cls) => body.querySelectorAll(`.${cls}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };

  const roList = [];
  class FakeRO {
    constructor(cb) { this.cb = cb; this.disconnected = false; roList.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; this.cb = null; }
  }

  const rafQueue = [];
  const flushRafs = () => {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const fn of batch) fn(1016);
  };
  const sb = {
    document: fakeDoc,
    window: {},
    performance: { now: () => 1000 },
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    ResizeObserver: FakeRO,
    addEventListener() {},
    removeEventListener() {},
    Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(scSrc, sb);
  vm.runInNewContext(uiSrc, sb);

  // Entering a real conversation -> actualRouteJump arms bottom-pin anchor automatically
  sb.__agCsUiMain({ motionLevel: 'standard', homeLayout: 'off', telemetryModule: 'off' });
  assert.equal(roList.length, 1, 'Entering formal conversation via ui-runtime must arm entry bottom pin');
  assert.equal(roList[0].disconnected, false);

  // Simulate height growth when a new wide table sets data-ag-cs-bleed="1" -> Phase 1 read only (0 post-write FSL), next rAF pins to bottom
  const bleedWrap = new FakeEl('div', 'flex items-start');
  const origSetAttr = bleedWrap.setAttribute.bind(bleedWrap);
  bleedWrap.setAttribute = (k, v) => {
    const first = !bleedWrap.hasAttribute(k);
    origSetAttr(k, v);
    if (k === 'data-ag-cs-bleed' && first) vpScrollHeight += 420;
  };
  const tableHost = new FakeEl('div', 'md-table-host');
  bleedWrap.appendChild(tableHost);
  content.appendChild(bleedWrap);

  scrollHeightReads = 0;
  sb.window.__agPrism.sync();
  assert.equal(bleedWrap.getAttribute('data-ag-cs-bleed'), '1');
  assert.equal(scrollHeightReads, 1, 'OPT-09: syncBleedTables must read scrollHeight only once in Phase 1 (0 post-write FSL)');
  flushRafs();
  assert.equal(vp.scrollTop, vpScrollHeight - vp.clientHeight, 'New bleed table while pinned must keep viewport at bottom');

  // Re-syncing without new wide tables -> syncBleedTables hot path performs 0 scrollHeight reads
  scrollHeightReads = 0;
  sb.window.__agPrism.sync();
  flushRafs();
  assert.equal(scrollHeightReads, 0, 'syncBleedTables must perform 0 scrollHeight reads when no new wide tables exist');

  // A new table below the history viewport must not shift the current reading position.
  for (const fn of [...(vp.listeners.get('wheel') || [])]) fn({});
  vpScrollHeight = 5000;
  vp.scrollTop = 1800;
  const bleedWrap2 = new FakeEl('div', 'flex items-start');
  const origSetAttr2 = bleedWrap2.setAttribute.bind(bleedWrap2);
  bleedWrap2.setAttribute = (k, v) => {
    const first = !bleedWrap2.hasAttribute(k);
    origSetAttr2(k, v);
    if (k === 'data-ag-cs-bleed' && first) vpScrollHeight += 300;
  };
  bleedWrap2.appendChild(new FakeEl('div', 'md-table-host'));
  content.appendChild(bleedWrap2);
  scrollHeightReads = 0;
  sb.window.__agPrism.sync();
  assert.equal(scrollHeightReads, 1, 'OPT-09: mid-history syncBleedTables must read scrollHeight only once before write');
  flushRafs();
  assert.equal(vp.scrollTop, 1800, 'New bleed table below history must not shift scrollTop by whole-page growth');

  const bleedAbove = new FakeEl('div', 'flex items-start');
  const setAbove = bleedAbove.setAttribute.bind(bleedAbove);
  bleedAbove.setAttribute = (k, v) => {
    const first = !bleedAbove.hasAttribute(k);
    setAbove(k, v);
    if (k === 'data-ag-cs-bleed' && first) { vpScrollHeight += 200; vp.scrollTop += 200; }
  };
  bleedAbove.appendChild(new FakeEl('div', 'md-table-host'));
  content.appendChild(bleedAbove);
  sb.window.__agPrism.sync();
  flushRafs();
  assert.equal(vp.scrollTop, 2000, 'Native above-table compensation must be kept exactly once');

  // Re-arming bottom pin then calling destroy() -> teardownCore releases ResizeObserver and all listeners
  // Simulate returning home and re-entering conversation to re-arm RO
  conv.remove();
  const home = new FakeEl('div', 'agy-home');
  body.appendChild(home);
  sb.window.__agPrism.sync();
  home.remove();
  conv.isConnected = true;
  body.appendChild(conv);
  vp.scrollTop = vpScrollHeight - vp.clientHeight;
  sb.window.__agPrism.sync();
  assert.ok(roList.length >= 2);
  const activeRo = roList[roList.length - 1];
  assert.equal(activeRo.disconnected, false);

  sb.window.__agPrism.destroy();
  assert.equal(activeRo.disconnected, true, 'teardownCore must disconnect entry-pin ResizeObserver');
  let remainingListeners = 0;
  for (const s of vp.listeners.values()) remainingListeners += s.size;
  assert.equal(remainingListeners, 0, 'teardownCore must remove all entry-pin viewport listeners');
});

test('Ch14 (effortSlider) hosts crystal-prism-core.js with late-arrival syncMP, off=0B, clean teardown, and Ch1/Ch14 budgets', () => {
  // 1) Manifest check: moved out of Ch1 RUNTIME_PARTS, kept in DEFERRED_ROOT_MODULES & SYNC_ROOT_FILES
  assert.equal(cdp.RUNTIME_PARTS.includes('crystal-prism-core.js'), false);
  assert.equal(cdp.DEFERRED_ROOT_MODULES.includes('crystal-prism-core.js'), true);
  assert.equal(cdp.SYNC_ROOT_FILES.includes('crystal-prism-core.js'), true);

  // 2) Ch14 registry entry and 0 B when disabled
  const ch14 = cdp.findChannel('effortSlider');
  assert.ok(ch14);
  assert.equal(ch14.files[0], 'crystal-prism-core.js');
  assert.equal(ch14.budgetBytes, 144 * 1024);

  const offCfg = { ...cdp.DEFAULT_CONFIG, effortSliderModule: 'off' };
  assert.equal(ch14.shouldEnable(offCfg), false);
  assert.equal(ch14.build(offCfg, { noDiskCache: true }), '');

  // 3) Compiled size <= 144 KiB when enabled and static runtime channel contains __agCrystalPrismCore
  const onCfg = { ...cdp.DEFAULT_CONFIG, effortSliderModule: 'on' };
  const ch14Expr = ch14.build(onCfg, { noDiskCache: true });
  const ch14Bytes = Buffer.byteLength(ch14Expr, 'utf8');
  assert.ok(ch14Bytes > 0 && ch14Bytes <= 144 * 1024, `Ch14 bytes ${ch14Bytes} must be within 144 KiB`);
  assert.ok(ch14Expr.includes('__agCrystalPrismCore'), 'Ch14 bundle must include crystal-prism-core.js');

  const staticEntries = collectStaticRuntimeChannelEntries();
  const effortStatic = staticEntries.find((e) => e.name === 'runtime-channels/effortSlider.js');
  assert.ok(effortStatic && effortStatic.data.toString('utf8').includes('__agCrystalPrismCore'));

  // 4) Sandbox check: late-arriving Ch14 mounts __agCrystalPrismCore -> triggers syncAbsorbed -> dynamic mount & teardown
  const mgSrc = fs.readFileSync(path.join(ROOT, 'model-glyph-crystal.js'), 'utf8');
  const sb = {
    document: {
      readyState: 'complete',
      title: 'Antigravity',
      hidden: false,
      documentElement: {
        getAttribute: () => null,
        setAttribute() {},
        removeAttribute() {},
        hasAttribute: () => false,
        style: { setProperty() {}, removeProperty() {} },
      },
      body: { classList: { contains: () => true } },
      head: { appendChild() {} },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, setAttribute() {}, remove() {}, appendChild() {} }),
      addEventListener() {},
      removeEventListener() {},
    },
    location: { protocol: 'vscode-file:', href: 'vscode-file://antigravity' },
    performance: { now: () => 1000 },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    MutationObserver: class { observe() {} disconnect() {} },
    Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON, Float32Array,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(mgSrc, sb);

  let syncAbsorbedCalls = 0;
  let mountedCount = 0;
  const fakeCanvas = { isConnected: true, getContext: () => ({}), setAttribute() {}, getAttribute: () => null };
  const fakeTrack = { isConnected: true, className: 'ag-cs-orch-track', querySelector: () => fakeCanvas, appendChild() {} };
  const fakeBar = {
    isConnected: true,
    parentElement: null,
    getAttribute: () => null,
    setAttribute() {},
    removeAttribute() {},
    querySelector: (s) => (s.includes('ag-cs-orch-track') ? fakeTrack : fakeCanvas),
    appendChild() {},
  };
  const fakePanel = {
    isConnected: true,
    getAttribute: (k) => (k === 'data-testid' ? 'model-selector-panel' : null),
    setAttribute() {},
    removeAttribute() {},
    hasAttribute: () => false,
    closest: () => null,
    querySelector: (s) => (s.includes('orchestrator-effort-bar') ? fakeBar : null),
    querySelectorAll: () => [],
    appendChild(el) { el.parentElement = fakePanel; },
  };
  fakeBar.parentElement = fakePanel;
  sb.document.querySelector = (s) => (s.includes('model-selector-panel') ? fakePanel : null);

  const ctl = sb.__agPrismModelGlyphCrystal.createModelGlyphCrystalController({
    animatedIcons: null,
    getCrystalPrismCore: () => sb.globalThis.__agCrystalPrismCore || sb.window.__agCrystalPrismCore || null,
    isDestroyed: () => false,
    isComposerRestyleEnabled: () => true,
    getLang: () => 'vi',
    isDarkTheme: () => true,
    motionReduced: () => true,
    getMinFrameGapMs: () => 16,
    canMountRealCanvas: () => true,
    getLastPointerPos: () => ({ x: -9999, y: -9999 }),
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    getCfg: () => onCfg,
  });

  // Opening panel before Ch14 arrives: no crash and not yet mounted
  ctl.syncModelSelectorPanel({ isOrchestrator: true });
  assert.equal(sb.globalThis.__agCrystalPrismCore, undefined);

  // When Ch14 arrives, syncAbsorbed callback refreshes syncModelSelectorPanel
  sb.window.__agPrism = {
    getState: () => ({ cfg: onCfg }),
    syncAbsorbed: () => {
      syncAbsorbedCalls++;
      const realCore = sb.globalThis.__agCrystalPrismCore;
      if (realCore && !realCore.__wrappedForTest) {
        const origMount = realCore.mountCrystalPrismBar;
        realCore.mountCrystalPrismBar = (...args) => {
          mountedCount++;
          return { setReduceMotion() {}, setPointerClient() {}, wake() {}, step() {}, isIdle: () => true, dispose() {}, _orig: origMount };
        };
        realCore.__wrappedForTest = true;
      }
      ctl.syncModelSelectorPanel({ isOrchestrator: true });
    },
  };

  const mountRes = vm.runInNewContext(ch14Expr, sb);
  assert.equal(mountRes.ok, true);
  assert.ok(sb.globalThis.__agCrystalPrismCore && typeof sb.globalThis.__agCrystalPrismCore.mountCrystalPrismBar === 'function');
  assert.ok(syncAbsorbedCalls >= 1, 'Ch14 mount must notify ui-runtime syncAbsorbed');
  assert.equal(mountedCount, 1, 'Late-arriving Ch14 must mount crystal prism bar on open Orchestrator panel');

  // Teardown expression must cleanly remove __agCrystalPrismCore and __agPrismEffortSlider
  const rmRes = vm.runInNewContext(ch14.teardown, sb);
  assert.equal(rmRes.ok, true);
  assert.equal(sb.globalThis.__agCrystalPrismCore, undefined);
  assert.equal(sb.window.__agCrystalPrismCore, undefined);
  assert.equal(sb.globalThis.__agPrismEffortSlider, undefined);

  // 5) Ch1 bundle size across auto/vi/en stays well below W6 target (389,200 B) and Law 4 hard cap (390,000 B)
  for (const locale of ['auto', 'vi', 'en']) {
    const ch1Expr = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: locale }, { noDiskCache: true });
    const bytes = Buffer.byteLength(ch1Expr, 'utf8');
    assert.ok(bytes < 385000, `Ch1[${locale}] (${bytes} B) expected well below 385,000 B after offloading crystal-prism-core.js`);
    assert.equal(ch1Expr.includes('__agCrystalPrismCore = factory'), false);
  }
});
