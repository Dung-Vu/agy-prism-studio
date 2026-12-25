import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function loadModuleInSandbox(relPath, extraCtx = {}) {
  const abs = path.join(ROOT, relPath);
  const code = fs.readFileSync(abs, 'utf8');
  const mod = { exports: {} };
  const ctx = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    module: mod,
    exports: mod.exports,
    ...extraCtx,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInContext(code, ctx, { filename: abs });
  return { exports: mod.exports, ctx };
}

test('Issue #507/#516: flattened style.css pins conversation-view & tiling-pane="top" and guards compWrap overflow', () => {
  const cssPack = require(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'));
  const cssFlatten = require(path.join(ROOT, 'src', 'compiler', 'css-flatten.cjs'));
  const rawCss = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  const flatCss = cssPack.minifyCss(cssFlatten.flattenNestedCss(cssPack.minifyCss(rawCss)));

  assert.match(
    flatCss,
    /html\[data-ag-cs-style\] \[data-testid="conversation-view"\]\{[^}]*overflow:hidden!important;overscroll-behavior:none!important/,
    'flattened style.css must lock conversation-view overflow:hidden!important and overscroll-behavior:none!important'
  );
  assert.match(
    flatCss,
    /\[data-tiling-pane="top"\]\{[^}]*overflow:hidden!important/,
    'flattened style.css must set overflow:hidden!important on [data-tiling-pane="top"]'
  );
  assert.match(
    flatCss,
    /\[data-testid="conversation-view"\]>div\.self-stretch\.min-h-0\{[^}]*flex:1 1 0%!important;min-height:0!important;overflow:hidden!important/,
    'flattened style.css must enforce flex:1 1 0%!important;min-height:0!important;overflow:hidden!important on >div.self-stretch.min-h-0'
  );
  assert.match(
    flatCss,
    /\[data-ag-cs-comp-overflow="1"\]\{max-height:min\(58vh,calc\(100% - 96px\)\)!important;overflow-y:auto!important;overscroll-behavior-y:contain!important\}/,
    'flattened style.css must cap overflowing compWrap via [data-ag-cs-comp-overflow="1"]'
  );
});

test('Issue #507/#516: ui-runtime.js resets outer scrollTop without touching autoscroll-viewport and aligns compWrap overflow threshold', () => {
  const docListeners = new Map();
  const winListeners = new Map();
  const makeNode = (tag, attrs = {}, cls = '') => {
    const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      isConnected: true,
      parentElement: null,
      parentNode: null,
      children,
      childNodes: children,
      scrollTop: 0,
      clientHeight: 0,
      scrollHeight: 0,
      className: cls,
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
      classList: {
        contains: (c) => el.className.split(/\s+/).filter(Boolean).includes(c),
        add(...cs) { el.className = [...new Set([...el.className.split(/\s+/).filter(Boolean), ...cs])].join(' '); },
        remove(...cs) { el.className = el.className.split(/\s+/).filter((x) => x && !cs.includes(x)).join(' '); },
      },
      get firstElementChild() { return children[0] || null; },
      get firstChild() { return children[0] || null; },
      appendChild(c) { c.parentElement = el; c.parentNode = el; children.push(c); return c; },
      remove() {
        if (el.parentElement) {
          const i = el.parentElement.children.indexOf(el);
          if (i >= 0) el.parentElement.children.splice(i, 1);
        }
        el.isConnected = false;
      },
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      hasAttribute: (k) => attrMap.has(k),
      setAttribute: (k, v) => attrMap.set(k, String(v)),
      removeAttribute: (k) => attrMap.delete(k),
      contains: (other) => {
        for (let cur = other; cur; cur = cur.parentElement) if (cur === el) return true;
        return false;
      },
      matches: (sel) => sel.split(',').some((raw) => {
        const s = raw.trim();
        const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(s);
        if (m) return m[2] === undefined ? el.hasAttribute(m[1]) : el.getAttribute(m[1]) === m[2];
        if (s.startsWith('.')) return el.classList.contains(s.slice(1));
        return false;
      }),
      closest: (sel) => {
        for (let cur = el; cur; cur = cur.parentElement) if (cur.matches(sel)) return cur;
        return null;
      },
      querySelectorAll: (sel) => {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); }
        };
        walk(el);
        return out;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: el.clientHeight || 600, right: 800, bottom: el.clientHeight || 600 }),
    };
    return el;
  };

  const html = makeNode('html');
  const body = makeNode('body');
  html.appendChild(body);
  const topPane = makeNode('div', { 'data-tiling-pane': 'top' });
  const convView = makeNode('div', { 'data-testid': 'conversation-view', 'data-cascade-id': 'cid-507' });
  const stage = makeNode('div', {}, 'relative self-stretch min-h-0');
  const vp = makeNode('div', { 'data-testid': 'autoscroll-viewport' });
  const compWrap = makeNode('div', {}, 'relative w-full flex-shrink-0');
  const inputBox = makeNode('div', { 'data-testid': 'agent-input-box' });
  const compCard = makeNode('div', {}, 'surface-composer-card');
  inputBox.appendChild(compCard);
  compWrap.appendChild(inputBox);
  stage.appendChild(vp);
  convView.appendChild(stage);
  convView.appendChild(compWrap);
  topPane.appendChild(convView);
  body.appendChild(topPane);

  convView.clientHeight = 700;
  convView.scrollHeight = 700;
  compWrap.scrollHeight = 140;
  vp.scrollTop = 320;
  convView.scrollTop = 180;
  topPane.scrollTop = 90;

  const doc = {
    documentElement: html,
    body,
    hidden: false,
    hasFocus: () => true,
    createElement: (t) => makeNode(t),
    getElementById: () => null,
    getElementsByClassName: (cls) => body.querySelectorAll(`.${cls}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener(type, fn, opts) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push({ fn, opts });
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (list) docListeners.set(type, list.filter((x) => x.fn !== fn));
    },
  };

  const { exports: uiMain, ctx } = loadModuleInSandbox('ui-runtime.js', {
    document: doc,
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push({ fn, opts });
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (list) winListeners.set(type, list.filter((x) => x.fn !== fn));
    },
    performance: { now: () => 1000 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    JSON,
    RegExp,
  });

  uiMain({ motionLevel: 'standard', homeLayout: 'off', telemetryModule: 'off', effortMemory: 'on' });

  // 1) Initial sync pins outer scrollTop to 0 without disturbing autoscroll-viewport, and stamps effort-memory
  assert.equal(convView.scrollTop, 0, 'conversation-view scrollTop must reset to 0 on sync');
  assert.equal(topPane.scrollTop, 0, 'tiling-pane="top" scrollTop must reset to 0 on sync');
  assert.equal(vp.scrollTop, 320, 'autoscroll-viewport scrollTop must remain untouched');
  assert.equal(compWrap.hasAttribute('data-ag-cs-comp-overflow'), false, 'short compWrap must not receive overflow clip attr');
  assert.equal(html.getAttribute('data-ag-cs-effort-memory'), 'on', 'ui-runtime must stamp data-ag-cs-effort-memory');

  // 2) Passive capture scroll listener on window resets outer scrollTop !== 0 immediately without touching autoscroll-viewport (keeping document scroll listeners at 0 when smoothCaret is off)
  const scrollEntry = (winListeners.get('scroll') || []).find((x) => x.opts?.capture && x.opts?.passive);
  assert.ok(scrollEntry, 'ui-runtime must register a capture+passive scroll pin listener in WIN_LISTENERS');
  assert.equal((docListeners.get('scroll') || []).some((x) => x.fn === scrollEntry.fn), false, 'scroll pin listener must bind on window rather than document');
  convView.scrollTop = 140;
  topPane.scrollTop = 64;
  vp.scrollTop = 410;
  scrollEntry.fn({ target: convView });
  scrollEntry.fn({ target: topPane });
  scrollEntry.fn({ target: vp });
  assert.equal(convView.scrollTop, 0);
  assert.equal(topPane.scrollTop, 0);
  assert.equal(vp.scrollTop, 410, 'scroll pin guard must never reset autoscroll-viewport');

  // 3) Tall compWrap (> 62% of cvH) stamps data-ag-cs-comp-overflow="1", then clears when shrunk
  compWrap.scrollHeight = 500;
  ctx.window.__agPrism.sync();
  assert.equal(compWrap.getAttribute('data-ag-cs-comp-overflow'), '1', 'tall compWrap must stamp data-ag-cs-comp-overflow="1"');

  compWrap.scrollHeight = 140;
  ctx.window.__agPrism.sync();
  assert.equal(compWrap.hasAttribute('data-ag-cs-comp-overflow'), false, 'shrunk compWrap must remove data-ag-cs-comp-overflow');

  // 4) #507: Minor outer scrollHeight drift (> cvH + 2) with a normal short compWrap must NOT stamp overflow clip
  convView.scrollHeight = convView.clientHeight + 12;
  compWrap.scrollHeight = 140;
  ctx.window.__agPrism.sync();
  assert.equal(compWrap.hasAttribute('data-ag-cs-comp-overflow'), false, 'short compWrap must not get overflow-y:auto on minor convView drift');

  // Short window fallback: when cvH = 150 (<= 160) and compWrap exceeds max(120, cvH - 96) = 120 with fcSH > cvH + 2, cap engages
  convView.clientHeight = 150;
  convView.scrollHeight = 200;
  compWrap.scrollHeight = 130;
  ctx.window.__agPrism.sync();
  assert.equal(compWrap.getAttribute('data-ag-cs-comp-overflow'), '1', 'short window overflowing compWrap must engage overflow cap');

  // 5) Destroy cleans both comp-overflow and effort-memory attrs and unbinds window scroll pin listener
  ctx.window.__agPrism.destroy();
  assert.equal(compWrap.hasAttribute('data-ag-cs-comp-overflow'), false, 'teardownCore must remove data-ag-cs-comp-overflow');
  assert.equal(html.hasAttribute('data-ag-cs-effort-memory'), false, 'destroy must remove data-ag-cs-effort-memory');
  assert.equal((winListeners.get('scroll') || []).length, 0, 'destroy must symmetrically unbind window scroll pin listener');
});
