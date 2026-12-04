// Runtime 300Hz Class-A hot-path regression tests (#189/PR #193 JS decoupling, MRI Top 1/2/5/6, PR #153/#180/#188/#192)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
const rippleCore = require(path.join(ROOT, 'ripple-core.js'));
const { createHomeRippleController } = require(path.join(ROOT, 'home-ripple-host.js'));
const { createPrismRimCanvasController } = require(path.join(ROOT, 'prism-rim-canvas.js'));
require(path.join(ROOT, 'conv-aura.js'));
const { createConvAuraController } = globalThis.__agPrismConvAura;
const { createHostEnhancerController } = require(path.join(ROOT, 'host-workbench-enhancer.js'));
const hostI18nRuntime = require(path.join(ROOT, 'vendor', 'host-i18n', 'host-i18n-runtime.js'));
const { REMOVE_EXPRESSION } = require(path.join(ROOT, 'src', 'channels', 'teardown.cjs'));

function createLiteDom() {
  const matchSimple = (el, seg) => {
    let s = seg.trim();
    if (!s || el.nodeType !== 1) return false;
    const tm = /^[a-zA-Z0-9-]+/.exec(s);
    if (tm) {
      if (el.tagName !== tm[0].toUpperCase()) return false;
      s = s.slice(tm[0].length);
    }
    while (s) {
      if (s[0] === '.') {
        const m = /^\.([a-zA-Z0-9_\\[\]-]+)/.exec(s);
        if (!m) return false;
        const cls = m[1].replace(/\\/g, '');
        if (!el.classList.contains(cls)) return false;
        s = s.slice(m[0].length);
      } else if (s[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(s);
        if (!m || el.id !== m[1]) return false;
        s = s.slice(m[0].length);
      } else if (s[0] === '[') {
        const m = /^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/.exec(s);
        if (!m) return false;
        const [, k, v1, v2, v3] = m;
        const val = v1 ?? v2 ?? v3;
        if (val === undefined) { if (!el.hasAttribute(k)) return false; }
        else if (el.getAttribute(k) !== val) return false;
        s = s.slice(m[0].length);
      } else if (s.startsWith(':not(')) {
        const end = s.indexOf(')');
        if (end < 0) return false;
        const inner = s.slice(5, end);
        if (matchSimple(el, inner)) return false;
        s = s.slice(end + 1);
      } else {
        return false;
      }
    }
    return true;
  };
  const matchChain = (el, chain) => {
    const parts = chain.trim().split(/\s*>\s*/);
    const matchDesc = (node, part) => {
      const segs = part.trim().split(/\s+/);
      if (!matchSimple(node, segs[segs.length - 1])) return false;
      let cur = node.parentElement;
      for (let i = segs.length - 2; i >= 0; i--) {
        let ok = false;
        while (cur) { if (matchSimple(cur, segs[i])) { ok = true; cur = cur.parentElement; break; } cur = cur.parentElement; }
        if (!ok) return false;
      }
      return true;
    };
    if (!matchDesc(el, parts[parts.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      if (!cur || !matchDesc(cur, parts[i])) return false;
      cur = cur.parentElement;
    }
    return true;
  };
  const matchesSel = (el, sel) => String(sel || '').split(',').some((p) => p.trim() && matchChain(el, p));
  const listenersOf = new WeakMap();
  const mkNode = (nodeType, tag = '') => {
    const attrs = new Map(), cls = new Set(), evMap = new Map();
    const styleMap = new Map();
    const n = {
      nodeType,
      tagName: tag.toUpperCase(),
      nodeValue: '',
      childNodes: [],
      parentNode: null,
      ownerDocument: null,
      hidden: false,
      clientWidth: 800,
      clientHeight: 600,
      scrollWidth: 800,
      scrollHeight: 600,
      scrollTop: 0,
      dataset: new Proxy({}, {
        get: (_, k) => attrs.get('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())),
        set: (_, k, v) => { attrs.set('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()), String(v)); return true; },
      }),
      style: new Proxy({}, {
        get: (_, k) => {
          if (k === 'setProperty') return (pk, pv) => styleMap.set(String(pk), String(pv));
          if (k === 'getPropertyValue') return (pk) => styleMap.get(String(pk)) || '';
          if (k === 'removeProperty') return (pk) => styleMap.delete(String(pk));
          return styleMap.get(String(k)) || '';
        },
        set: (_, k, v) => { styleMap.set(String(k), String(v)); return true; },
      }),
      classList: {
        add: (...cs) => { cs.forEach((c) => c && cls.add(c)); attrs.set('class', [...cls].join(' ')); },
        remove: (...cs) => { cs.forEach((c) => cls.delete(c)); attrs.set('class', [...cls].join(' ')); },
        contains: (c) => cls.has(c),
      },
      get parentElement() { return n.parentNode?.nodeType === 1 ? n.parentNode : null; },
      get children() { return n.childNodes.filter((c) => c.nodeType === 1); },
      get firstChild() { return n.childNodes[0] || null; },
      get firstElementChild() { return n.children[0] || null; },
      get lastElementChild() { const ch = n.children; return ch[ch.length - 1] || null; },
      get nextSibling() { const a = n.parentNode?.childNodes; const i = a ? a.indexOf(n) : -1; return i >= 0 ? a[i + 1] || null : null; },
      get nextElementSibling() { let c = n.nextSibling; while (c && c.nodeType !== 1) c = c.nextSibling; return c || null; },
      get previousElementSibling() { const ch = n.parentElement?.children; const i = ch ? ch.indexOf(n) : -1; return i > 0 ? ch[i - 1] : null; },
      get isConnected() { let c = n; while (c) { if (c === doc.documentElement) return true; c = c.parentNode; } return false; },
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v || '')); },
      get className() { return attrs.get('class') || ''; },
      set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); attrs.set('class', [...cls].join(' ')); },
      get textContent() {
        if (n.nodeType === 3) return n.nodeValue;
        return n.childNodes.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        if (n.nodeType === 3) { n.nodeValue = String(v ?? ''); return; }
        n.childNodes.length = 0;
        if (v) { const t = doc.createTextNode(String(v)); t.parentNode = n; n.childNodes.push(t); }
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => {
        attrs.set(k, String(v));
        if (k === 'class') { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); }
      },
      removeAttribute: (k) => { attrs.delete(k); if (k === 'class') cls.clear(); },
      hasAttribute: (k) => attrs.has(k),
      matches: (sel) => matchesSel(n, sel),
      closest: (sel) => { let c = n; while (c && c.nodeType === 1) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      contains: (other) => { let c = other; while (c) { if (c === n) return true; c = c.parentNode; } return false; },
      appendChild: (c) => {
        if (c.parentNode) { const i = c.parentNode.childNodes.indexOf(c); if (i >= 0) c.parentNode.childNodes.splice(i, 1); }
        c.parentNode = n; c.ownerDocument = doc; n.childNodes.push(c); return c;
      },
      insertBefore: (c, ref) => {
        if (c.parentNode) { const i = c.parentNode.childNodes.indexOf(c); if (i >= 0) c.parentNode.childNodes.splice(i, 1); }
        c.parentNode = n; c.ownerDocument = doc;
        const idx = ref ? n.childNodes.indexOf(ref) : -1;
        if (idx >= 0) n.childNodes.splice(idx, 0, c); else n.childNodes.push(c);
        return c;
      },
      removeChild: (c) => { const i = n.childNodes.indexOf(c); if (i >= 0) n.childNodes.splice(i, 1); c.parentNode = null; return c; },
      remove: () => { if (n.parentNode) n.parentNode.removeChild(n); },
      querySelectorAll: (sel) => {
        const out = [];
        const walk = (p) => { for (const c of p.childNodes) { if (c.nodeType === 1) { if (matchesSel(c, sel)) out.push(c); walk(c); } } };
        walk(n);
        return out;
      },
      querySelector: (sel) => n.querySelectorAll(sel)[0] || null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: n.clientWidth, height: n.clientHeight, right: n.clientWidth, bottom: n.clientHeight }),
      addEventListener: (t, fn) => { if (!evMap.has(t)) evMap.set(t, new Set()); evMap.get(t).add(fn); },
      removeEventListener: (t, fn) => { evMap.get(t)?.delete(fn); },
      dispatchEvent: (ev) => {
        const e = { target: n, preventDefault() {}, stopPropagation() {}, ...ev };
        for (const fn of [...(evMap.get(e.type) || [])]) fn(e);
      },
    };
    listenersOf.set(n, evMap);
    return n;
  };
  const docEv = new Map();
  const doc = {
    hidden: false,
    readyState: 'complete',
    activeElement: null,
    documentElement: null,
    head: null,
    body: null,
    createElement: (tag) => { const e = mkNode(1, tag); e.ownerDocument = doc; return e; },
    createTextNode: (txt) => { const t = mkNode(3, ''); t.nodeValue = String(txt ?? ''); t.ownerDocument = doc; return t; },
    getElementById: (id) => doc.documentElement.querySelector(`#${id}`),
    querySelector: (sel) => doc.documentElement.querySelector(sel),
    querySelectorAll: (sel) => doc.documentElement.querySelectorAll(sel),
    hasFocus: () => true,
    addEventListener: (t, fn) => { if (!docEv.has(t)) docEv.set(t, new Set()); docEv.get(t).add(fn); },
    removeEventListener: (t, fn) => { docEv.get(t)?.delete(fn); },
    dispatchEvent: (ev) => {
      const e = { preventDefault() {}, stopPropagation() {}, ...ev };
      for (const fn of [...(docEv.get(e.type) || [])]) fn(e);
    },
    _listeners: docEv,
  };
  doc.documentElement = mkNode(1, 'html');
  doc.documentElement.ownerDocument = doc;
  doc.head = doc.createElement('head');
  doc.body = doc.createElement('body');
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  return { doc, listenersOf };
}

test('1. #189/PR #193 JS decoupling: data-ag-cs-blur-p only on performance/eco, leaf data-ag-cs-rz, sanitizeAlertCss zero :has(*) & teardown coverage', () => {
  const { doc } = createLiteDom();
  const winEv = new Map();
  const moInst = [];
  class FakeMO {
    constructor(cb) { this.cb = cb; this.connected = false; moInst.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
  }
  let now = 1000;
  const timers = new Map();
  let nextTid = 1;
  const rafs = [];
  const win = {
    document: doc,
    location: { href: 'vscode-file://host/workbench.html' },
    devicePixelRatio: 1,
    MutationObserver: FakeMO,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    performance: { now: () => now },
    getComputedStyle: () => ({ getPropertyValue: () => '', backgroundColor: 'rgb(18, 18, 22)', color: 'rgb(235, 235, 240)' }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (cb) => { rafs.push(cb); return rafs.length; },
    cancelAnimationFrame: () => {},
    setTimeout: (fn, ms) => { const id = nextTid++; timers.set(id, { fn, at: now + (ms || 0) }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    addEventListener: (t, fn) => { if (!winEv.has(t)) winEv.set(t, new Set()); winEv.get(t).add(fn); },
    removeEventListener: (t, fn) => { winEv.get(t)?.delete(fn); },
    dispatchEvent: (ev) => { for (const fn of [...(winEv.get(ev.type) || [])]) fn(ev); },
  };
  win.window = win;
  win.globalThis = win;
  win.__agPrismBootConfig = { theme: 'dark', performanceMode: 'balanced', motionLevel: 'full' };

  // Host inline <style> (no id) containing remark-github-blockquote-alert/alert.css and :has(> thead) / > *
  const rawHostStyle = doc.createElement('style');
  rawHostStyle.textContent = '/* remark-github-blockquote-alert/alert.css */ table.md-table-el:not(:has(> thead)) tr:first-child > * { font-weight: 600; }';
  doc.body.appendChild(rawHostStyle);

  const conv = doc.createElement('div');
  conv.setAttribute('data-testid', 'conversation-view');
  const tNoHead = doc.createElement('table');
  tNoHead.className = 'md-table-el';
  const tb1 = doc.createElement('tbody');
  tNoHead.appendChild(tb1);
  const tWithHead = doc.createElement('table');
  tWithHead.className = 'md-table-el';
  tWithHead.appendChild(doc.createElement('thead'));
  conv.appendChild(tNoHead);
  conv.appendChild(tWithHead);
  doc.body.appendChild(conv);

  const uiCode = fs.readFileSync(path.join(ROOT, 'ui-runtime.js'), 'utf8');
  vm.runInNewContext(uiCode, {
    window: win, document: doc, globalThis: win, self: win,
    MutationObserver: FakeMO, ResizeObserver: win.ResizeObserver, IntersectionObserver: win.IntersectionObserver,
    performance: win.performance, getComputedStyle: win.getComputedStyle, matchMedia: win.matchMedia,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout: win.setTimeout, clearTimeout: win.clearTimeout,
    setInterval: () => 1, clearInterval: () => {}, console,
  });
  assert.equal(typeof win.__agCsUiMain, 'function', 'ui-runtime should register __agCsUiMain');
  win.__agCsUiMain({ theme: 'dark', performanceMode: 'balanced', motionLevel: 'full' });
  while (rafs.length) rafs.shift()(now);
  for (const [id, t] of [...timers.entries()]) { timers.delete(id); t.fn(); }
  win.__agPrism?.sync?.();
  while (rafs.length) rafs.shift()(now);

  // 1) sanitizeAlertCss must eliminate :has(> thead) and > * and tag tables accurately
  const alertStyle = doc.getElementById('ag-prism-host-alert-css');
  assert.ok(alertStyle, 'syncHostTurbo should merge into singleton #ag-prism-host-alert-css');
  assert.ok(!alertStyle.textContent.includes(':has('), 'sanitizeAlertCss must strip :has(');
  assert.ok(!alertStyle.textContent.includes('> *'), 'sanitizeAlertCss must strip > * wildcard');
  assert.ok(alertStyle.textContent.includes('[data-ag-no-thead="1"]'), 'Must rewrite to data-ag-no-thead attribute selector');
  assert.ok(alertStyle.textContent.includes('tr:first-child>:is(th,td)'), 'Must rewrite to exact tr:first-child>:is(th,td)');
  assert.equal(tNoHead.getAttribute('data-ag-no-thead'), '1', 'Table without thead should receive data-ag-no-thead="1"');
  assert.equal(tWithHead.hasAttribute('data-ag-no-thead'), false, 'Table with thead must not receive data-ag-no-thead');

  // 2) Window blur in balanced tier: keeps data-ag-cs-win-blur="1" without setting data-ag-cs-blur-p (0 full-page recalc)
  const html = doc.documentElement;
  let winFocused = true;
  doc.hasFocus = () => winFocused;
  const flushTimers = () => { for (const [id, t] of [...timers.entries()]) { timers.delete(id); t.fn(); } };
  winFocused = false;
  win.dispatchEvent({ type: 'blur' });
  flushTimers();
  assert.equal(html.getAttribute('data-ag-cs-win-blur'), '1');
  assert.equal(html.hasAttribute('data-ag-cs-blur-p'), false, 'balanced tier blur must not set data-ag-cs-blur-p');

  // 3) Switch to performance tier: sets data-ag-cs-blur-p="1" on blur and removes it on focus
  win.__agPrism.refreshConfig({ theme: 'dark', performanceMode: 'performance', motionLevel: 'full' });
  flushTimers();
  assert.equal(html.getAttribute('data-ag-cs-blur-p'), '1', 'performance tier blur should set data-ag-cs-blur-p="1"');
  winFocused = true;
  win.dispatchEvent({ type: 'focus' });
  flushTimers();
  assert.equal(html.hasAttribute('data-ag-cs-blur-p'), false, 'Focus must clear data-ag-cs-blur-p');

  // 4) Source static verification: leaf data-ag-cs-rz + teardown.cjs full cleanup + trackActivePaneFromTarget early !chg exit
  assert.ok(uiCode.includes("RZ_A = 'data-ag-cs-rz'"), 'ui-runtime should use leaf data-ag-cs-rz');
  assert.ok(uiCode.includes('if (!chg) return false;'), 'trackActivePaneFromTarget should short-circuit on !chg');
  const rmExpr = REMOVE_EXPRESSION;
  assert.ok(rmExpr.includes('data-ag-cs-blur-p'), 'teardown must remove data-ag-cs-blur-p');
  assert.ok(rmExpr.includes('data-ag-cs-rz'), 'teardown must remove data-ag-cs-rz');
  assert.ok(rmExpr.includes('data-ag-no-thead'), 'teardown must remove data-ag-no-thead');

  win.__agPrism.destroy();
  assert.equal(html.hasAttribute('data-ag-cs-blur-p'), false);
});

test('2. MRI Top 5 & Top 1 (host-workbench-enhancer): reclaim data-ag-overview-running on hide/disconnect & navRail hover dedup with O(1) Base UI cache', () => {
  const { doc } = createLiteDom();
  let now = 5000;
  let railQsaCount = 0;
  const win = {
    document: doc,
    performance: { now: () => now },
    getComputedStyle: () => ({ getPropertyValue: () => '', display: 'block', visibility: 'visible', opacity: '1' }),
    addEventListener() {},
    removeEventListener() {},
  };
  const conv = doc.createElement('div');
  conv.setAttribute('data-testid', 'conversation-view');
  const ovShell = doc.createElement('div');
  ovShell.setAttribute('data-ag-cs-overview-shell', '1');
  const ovPanel = doc.createElement('div');
  ovPanel.setAttribute('data-testid', 'overview-panel');
  const spinner = doc.createElement('span');
  spinner.setAttribute('data-testid', 'status-loading-spinner');
  ovPanel.appendChild(spinner);
  ovShell.appendChild(ovPanel);
  conv.appendChild(ovShell);

  const rail = doc.createElement('div');
  rail.setAttribute('data-testid', 'conversation-navigator');
  const dot = doc.createElement('button');
  dot.setAttribute('data-testid', 'conversation-navigator-turn');
  dot.setAttribute('data-base-ui-tooltip-trigger', '');
  rail.appendChild(dot);
  conv.appendChild(rail);
  doc.body.appendChild(conv);

  const origRailQs = rail.querySelector.bind(rail);
  rail.querySelector = (sel) => {
    if (String(sel).includes('data-base-ui-tooltip-trigger')) railQsaCount++;
    return origRailQs(sel);
  };

  const ctl = createHostEnhancerController({
    doc,
    win,
    getConfig: () => ({ language: 'en' }),
    isDarkTheme: () => true,
    isDestroyed: () => false,
    runGuardedMut: (fn) => fn(),
  });

  // 1) Visible overview-panel with spinner -> sets data-ag-overview-running="1"
  ctl.sync({ force: true });
  assert.equal(ovShell.getAttribute('data-ag-overview-running'), '1');

  // 2) overview-panel hidden (hidden=true) -> reclaims data-ag-overview-running
  ovPanel.hidden = true;
  ctl.sync({ force: true });
  assert.equal(ovShell.hasAttribute('data-ag-overview-running'), false, 'overview-panel hidden=true must reclaim data-ag-overview-running');

  // 3) Re-shown then collapsed via display:none -> reclaims again
  ovPanel.hidden = false;
  ctl.sync({ force: true });
  assert.equal(ovShell.getAttribute('data-ag-overview-running'), '1');
  ovPanel.style.display = 'none';
  ctl.sync({ force: true });
  assert.equal(ovShell.hasAttribute('data-ag-overview-running'), false, 'overview-panel display:none must reclaim data-ag-overview-running');

  // 4) navRail pointerenter + pointerover on same target within 60ms dedupes and O(1) cache avoids repeat QSA
  railQsaCount = 0;
  rail.dispatchEvent({ type: 'pointerenter', target: rail });
  rail.dispatchEvent({ type: 'pointerover', target: rail });
  now += 30;
  rail.dispatchEvent({ type: 'pointerover', target: rail });
  assert.equal(railQsaCount, 1, 'Same-target pointerenter/pointerover within 60ms dedupes to 1 Base UI QSA');

  // 5) Removing Base UI attribute invalidates O(1) cache and opens legacy outline
  dot.removeAttribute('data-base-ui-tooltip-trigger');
  now += 40;
  rail.dispatchEvent({ type: 'pointerenter', target: dot });
  const pop = doc.querySelector('.ag-cs-nav-outline-popover');
  assert.ok(pop && !pop.hidden, 'Removing Base UI attr must invalidate cache and open legacy floating outline');

  ctl.destroy();
});

test('3. MRI Top 1 (host-i18n-runtime): repeat-hover WeakMap dedup 0 disconnect/0 QSA, silent overlay dirty-gate wakeup & rAF batching', () => {
  const { doc } = createLiteDom();
  let now = 10000;
  let disconnectCalls = 0, floatQsaCalls = 0;
  const timers = new Map();
  let nextTid = 1;
  const rafs = [];
  const obsList = [];
  class FakeMO {
    constructor(cb) { this.cb = cb; this.connected = false; obsList.push(this); }
    observe() { this.connected = true; }
    disconnect() { disconnectCalls++; this.connected = false; }
    takeRecords() { return []; }
  }
  const origQsa = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = (sel) => {
    if (String(sel).includes('[role="tooltip"]') && String(sel).includes('.monaco-hover')) floatQsaCalls++;
    return origQsa(sel);
  };
  const win = {
    document: doc,
    MutationObserver: FakeMO,
    addEventListener() {},
    removeEventListener() {},
  };
  const btn1 = doc.createElement('button');
  btn1.textContent = 'Save';
  const btn2 = doc.createElement('button');
  btn2.textContent = 'Copy';
  const btn3 = doc.createElement('button');
  btn3.textContent = 'Open';
  const btn4 = doc.createElement('button');
  btn4.textContent = 'Delete';
  doc.body.appendChild(btn1);
  doc.body.appendChild(btn2);
  doc.body.appendChild(btn3);
  doc.body.appendChild(btn4);

  const advance = (ms) => {
    now += ms;
    for (const [id, t] of [...timers.entries()]) {
      if (t.at <= now) { timers.delete(id); t.fn(); }
    }
  };
  const flushRaf = () => { while (rafs.length) rafs.shift()(); };

  const inst = hostI18nRuntime.mountHostI18n({
    root: win,
    doc,
    mode: 'on',
    dict: { exact: { Save: 'Lưu', Copy: 'Sao chép', Open: 'Mở', Delete: 'Xóa' }, patterns: [] },
    MutationObserver: FakeMO,
    nowFn: () => now,
    setTimeoutFn: (fn, ms) => { const id = nextTid++; timers.set(id, { fn, at: now + (ms || 0) }); return id; },
    clearTimeoutFn: (id) => { timers.delete(id); },
    rafFn: (cb) => { rafs.push(cb); return rafs.length; },
    cancelRafFn: () => {},
  });

  // First hover on btn1: runs 1 leading target scan and marks hoverClean
  advance(200);
  disconnectCalls = 0; floatQsaCalls = 0;
  doc.dispatchEvent({ type: 'pointerenter', target: btn1 });
  assert.equal(disconnectCalls, 1, 'First hover executes 1 leading scan');
  advance(100);
  assert.equal(floatQsaCalls, 0);

  // Repeat hover on already-clean btn1 (>60ms later, unchanged DOM): 0 disconnect, 0 QSA, 0 new timers!
  disconnectCalls = 0; floatQsaCalls = 0;
  for (let i = 0; i < 8; i++) {
    advance(200);
    doc.dispatchEvent({ type: 'pointerenter', target: btn1 });
  }
  assert.equal(disconnectCalls, 0, 'Repeat hover on clean button with unchanged DOM must do 0 disconnectObserver');
  assert.equal(floatQsaCalls, 0, 'Repeat hover with unchanged DOM must do 0 full-page overlay QSA');
  assert.equal(timers.size, 0, 'Repeat hover with unchanged DOM must not spawn redundant hoverScanTimer');

  // Trigger a leading scan with btn2 (updates lastHoverTime=now), then sweep btn3 & btn4 within 10ms (<120ms): batches into 1 rAF scan
  doc.dispatchEvent({ type: 'pointerenter', target: btn2 });
  disconnectCalls = 0;
  rafs.length = 0;
  advance(10);
  doc.dispatchEvent({ type: 'pointerenter', target: btn3 });
  advance(10);
  doc.dispatchEvent({ type: 'pointerenter', target: btn4 });
  assert.equal(disconnectCalls, 0, 'High-frequency hovers inside 120ms window must not block main thread synchronously');
  assert.equal(rafs.length, 1, 'Rapid consecutive hovers should coalesce into a single rAF');
  flushRaf();
  assert.equal(disconnectCalls, 1, 'Coalesced rAF executes only 1 target scan');

  // Silently append a new tooltip at end of body (bypassing MO) -> dirty gate invalidates and translates
  const tip = doc.createElement('div');
  tip.setAttribute('role', 'tooltip');
  tip.textContent = 'Delete';
  doc.body.childNodes.push(tip);
  tip.parentNode = doc.body;
  advance(200);
  doc.dispatchEvent({ type: 'pointerenter', target: btn1 });
  advance(120);
  assert.equal(tip.textContent, 'Xóa', 'Silent new overlay at end of body must bypass dirty gate and translate cleanly');

  inst.destroy();
});

test('4. PR #153 & PR #180 Canvas hot paths: TANH_LUT accuracy, home-ripple rectAt/!wasA, prism-rim drawRefl gradient cache (keeping isRT), conv-aura extPane/running cache', () => {
  // 4a. ripple-core TANH_LUT / fTanh accuracy and boundary clamping
  assert.equal(typeof rippleCore.fTanh, 'function', 'ripple-core should export fTanh');
  let maxErr = 0;
  for (let i = -400; i <= 400; i++) {
    const x = i / 100;
    const err = Math.abs(rippleCore.fTanh(x) - Math.tanh(x));
    if (err > maxErr) maxErr = err;
  }
  assert.ok(maxErr < 0.002, `TANH_LUT max error must be < 0.002, got ${maxErr}`);
  assert.equal(rippleCore.fTanh(99), 1);
  assert.equal(rippleCore.fTanh(-99), -1);

  // 4b. prism-rim-canvas drawRefl gradient cache (0 new linear gradients across subsequent frames) while preserving top isRT reflection
  const { doc } = createLiteDom();
  let linearCalls = 0;
  const makeCtx = () => ({
    globalAlpha: 1, globalCompositeOperation: 'source-over', lineWidth: 1, strokeStyle: '', fillStyle: '',
    clearRect() {}, beginPath() {}, roundRect() {}, moveTo() {}, arcTo() {}, closePath() {},
    save() {}, restore() {}, clip() {}, translate() {}, fillRect() {}, stroke() {},
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => { linearCalls++; return { addColorStop() {} }; },
  });
  const origCreateEl = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (tag === 'canvas') { const ctx = makeCtx(); el.getContext = () => ctx; }
    return el;
  };
  doc.documentElement.setAttribute('data-ag-cs-ambient', '1');
  doc.documentElement.setAttribute('data-ag-cs-motion', 'ultra');
  const topCard = doc.createElement('div');
  topCard.setAttribute('data-ag-cs-prism-box', '1');
  topCard.setAttribute('data-ag-cs-prism-reflect', 'top');
  topCard.getBoundingClientRect = () => ({ left: 10, top: 20, width: 320, height: 80, right: 330, bottom: 100 });
  doc.body.appendChild(topCard);

  const prevDoc = globalThis.document, prevRaf = globalThis.requestAnimationFrame, prevCancel = globalThis.cancelAnimationFrame, prevPerf = globalThis.performance;
  let now = 100;
  const rafs = [];
  globalThis.document = doc;
  globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => now };
  try {
    const ctl = createPrismRimCanvasController({
      isDestroyed: () => false, isDarkTheme: () => true, motionReduced: () => false,
      getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'follow',
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    ctl.rescanNow();
    // Frame 1 populates gradient cache (including isRT top reflection); next 4 frames hit cGrad cache with 0 new linear gradients!
    now += 16;
    ctl.onPointerMove({ clientX: 80, clientY: 60 });
    while (rafs.length) rafs.shift()(now);
    const gradsAfterFrame1 = linearCalls;
    assert.ok(gradsAfterFrame1 >= 1 && gradsAfterFrame1 <= 3, `First frame should build 1..3 cached linear gradients, got ${gradsAfterFrame1}`);
    for (let f = 1; f < 5; f++) {
      now += 16;
      ctl.onPointerMove({ clientX: 80 + f * 30, clientY: 60 });
      while (rafs.length) rafs.shift()(now);
    }
    assert.equal(linearCalls, gradsAfterFrame1, `drawRefl next 4 frames must hit cGrad cache (0 new gradients), got ${linearCalls} vs ${gradsAfterFrame1}`);
    ctl.teardown();
  } finally {
    globalThis.document = prevDoc; globalThis.requestAnimationFrame = prevRaf; globalThis.cancelAnimationFrame = prevCancel; globalThis.performance = prevPerf;
  }

  // 4c. conv-aura extPane: true skips redundant document focusin/pointerdown binds
  const { doc: docA } = createLiteDom();
  let docFocusBinds = 0, docPtrBinds = 0;
  const origAdd = docA.addEventListener.bind(docA);
  docA.addEventListener = (t, fn) => {
    if (t === 'focusin') docFocusBinds++;
    if (t === 'pointerdown') docPtrBinds++;
    origAdd(t, fn);
  };
  const auraCtl = createConvAuraController({
    rippleCore,
    isDestroyed: () => false, isAllowed: () => false, isHomeRippleEnabled: () => false, isDarkTheme: () => true, motionReduced: () => false,
    setAttrIfChanged: (e, k, v) => e.setAttribute(k, v),
    extPane: true,
    doc: docA,
  });
  auraCtl.sync();
  assert.equal(docFocusBinds, 0, 'conv-aura must not bind document focusin when extPane=true');
  assert.equal(docPtrBinds, 0, 'conv-aura must not bind document pointerdown when extPane=true');
  auraCtl.unmount();

  // 4d. home-ripple-host rectAt 1500ms cache + !wasA skips redundant fl.invalidate
  const { doc: docR } = createLiteDom();
  const home = docR.createElement('div');
  home.className = 'agy-home';
  home.clientWidth = 600; home.clientHeight = 400;
  docR.body.appendChild(home);
  let gbrCount = 0, invCount = 0, waveActive = false;
  const fakeCore = {
    RIPPLE: { cellWidth: 16, cellHeight: 20 },
    parseCssColorToRgb: () => [200, 200, 210],
    createWaveField: () => ({
      active: () => waveActive,
      disturb: () => { waveActive = true; },
      advance: () => {},
    }),
    createGlyphField: () => ({
      mode: 'webgl2',
      dispose: () => {},
      invalidate: () => { invCount++; },
      draw: () => {},
      needsDraw: () => false,
      busy: () => waveActive,
      setCalmZones: () => {},
    }),
  };
  const origCr = docR.createElement.bind(docR);
  docR.createElement = (tag) => {
    const el = origCr(tag);
    if (tag === 'canvas') {
      el.getBoundingClientRect = () => { gbrCount++; return { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }; };
    }
    return el;
  };
  const pDoc = globalThis.document, pPerf = globalThis.performance, pRaf = globalThis.requestAnimationFrame, pCaf = globalThis.cancelAnimationFrame;
  let rNow = 2000;
  globalThis.document = docR; globalThis.performance = { now: () => rNow }; globalThis.requestAnimationFrame = () => 1; globalThis.cancelAnimationFrame = () => {};
  try {
    const hc = createHomeRippleController({
      rippleCore: fakeCore, isDestroyed: () => false, isAllowed: () => true, isGlowAllowed: () => false,
      isConvAllowed: () => false, isDarkTheme: () => true, motionReduced: () => false,
      getAmbientIntensity: () => 1, setAttrIfChanged: (e, k, v) => e.setAttribute(k, v),
    });
    hc.sync();
    gbrCount = 0; invCount = 0;
    home.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 120, clientY: 120 });
    rNow += 50;
    home.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 140, clientY: 140 });
    rNow += 50;
    home.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 160, clientY: 160 });
    assert.equal(gbrCount, 1, 'Consecutive clicks within 1500ms should hit rectAt cache (only 1 getBoundingClientRect)');
    assert.equal(invCount, 1, 'When ripple is already active (wasA=true), follow-up clicks skip redundant fl.invalidate()');
    hc.unmount();
  } finally {
    globalThis.document = pDoc; globalThis.performance = pPerf; globalThis.requestAnimationFrame = pRaf; globalThis.cancelAnimationFrame = pCaf;
  }
});

test('5. PR #180/#188/#192 dom-bus lazy pruneOffUnsubs / single-timer throttle & effort-slider zero wildcard *', () => {
  const { doc } = createLiteDom();
  const winEv = new Map();
  let setTCalls = 0, clrTCalls = 0;
  const origST = globalThis.setTimeout, origCT = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { setTCalls++; return origST(fn, ms); };
  globalThis.clearTimeout = (id) => { clrTCalls++; return origCT(id); };
  const win = {
    document: doc,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    addEventListener: (t, fn) => { if (!winEv.has(t)) winEv.set(t, new Set()); winEv.get(t).add(fn); },
    removeEventListener: (t, fn) => { winEv.get(t)?.delete(fn); },
    dispatchEvent: (ev) => { for (const fn of [...(winEv.get(ev.type) || [])]) fn(ev); },
  };
  const bus = domBusMod.createInstance(doc, win);
  try {
    assert.equal(typeof bus.pruneOffUnsubs, 'function', 'dom-bus should export pruneOffUnsubs');

    // 1) Disconnected node subscriptions must be cleaned by pruneOffUnsubs
    const el1 = doc.createElement('div');
    const el2 = doc.createElement('div');
    doc.body.appendChild(el1);
    doc.body.appendChild(el2);
    const u1 = bus.observeSize(el1, () => {});
    const u2 = bus.observeSize(el2, () => {});
    el1.remove();
    const pruned = bus.pruneOffUnsubs(false);
    assert.ok(pruned >= 1, 'pruneOffUnsubs should remove detached DOM subscriptions');
    u1(); u2();

    // 2) High-frequency scroll reuses single timer without clearTimeout/setTimeout thrash
    bus.subscribe('test-sub', () => {}, { doc, win });
    setTCalls = 0; clrTCalls = 0;
    for (let i = 0; i < 20; i++) win.dispatchEvent({ type: 'scroll', target: doc.body });
    assert.equal(setTCalls, 1, 'High-frequency scroll burst should reuse 1 timer (only 1 setTimeout)');
    assert.equal(clrTCalls, 0, 'High-frequency scroll burst must not repeatedly clearTimeout');
  } finally {
    bus.dispose();
    globalThis.setTimeout = origST;
    globalThis.clearTimeout = origCT;
  }

  // 3) upstream-client.js inline CSS has 0 * wildcard selectors (preserving all 5 SLIDER_CSS rules)
  const upSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  const cssMatch = upSrc.match(/var SLIDER_CSS = "([\s\S]*?)";/);
  assert.ok(cssMatch, 'upstream-client.js should keep SLIDER_CSS rule string');
  assert.equal(/,\s*\*|\s\*\s*\{|\*\s*,/.test(cssMatch[1]), false, 'upstream-client.js SLIDER_CSS must have 0 * wildcard selectors');

  // 4) slider-coexist.js preserves domBus reuse and isIgnTarget batch cache
  const scSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'slider-coexist.js'), 'utf8');
  assert.ok(scSrc.includes('__agDomBus') && scSrc.includes('isIgnTarget(t, cache)') && scSrc.includes('cache?.get(el)'), 'slider-coexist.js should include domBus reuse and isIgnTarget cache');

  // 5) PR #192 lossless checks: model-overlay contain:layout style (keeping smooth entry) + ui-runtime read gating & removing redundant mc layout trigger
  const styleCss = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.ok(styleCss.includes('.agy-overlay[data-ag-cs-model-overlay="1"]{z-index:60!important;contain:layout style}'), 'model-overlay should enable contain:layout style isolation');
  assert.ok(styleCss.includes(':is(.agy-overlay:not([data-hover-card-popup]),div[role="dialog"]){animation:ag-cs-subtle-in'), 'subtle tier should preserve smooth overlay entry animation');
  const uiSrc = fs.readFileSync(path.join(ROOT, 'ui-runtime.js'), 'utf8');
  assert.ok(uiSrc.includes('cfg.sidebarRestyle !== false && (flags.f || flags.s || flags.r) ? sc.measureSidebarSelectionSnapshot() : null'), 'Should gate measureSidebarSelectionSnapshot when sidebarRestyle is off');
  assert.ok(uiSrc.includes('const cp = isFullSync || flags.c ? measureCrabClearanceAll(sw) : null;'), 'mc should not trigger redundant measureCrabClearanceAll');
  assert.ok(uiSrc.includes('if (f || c) syncComposers(measured, deferHeavyConvWork);'), 'modelOverlayChanged should not trigger redundant syncComposers');
});
