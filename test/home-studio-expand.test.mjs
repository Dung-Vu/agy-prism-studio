// Regression tests for Home Studio expandable two-column dashboard mode (Ch12)
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const usageCore = require(path.join(ROOT, 'usage-core.js'));
const homeExpand = require(path.join(ROOT, 'src', 'runtime', 'home-studio-expand.js'));
const homeStudio = require(path.join(ROOT, 'home-studio-panel.js'));
const cdp = require(path.join(ROOT, 'cdp.js'));

function makeNode(tag, attrs = {}) {
  const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  const listeners = new Map();
  const styleProps = new Map();
  const node = {
    tagName: String(tag || 'div').toUpperCase(),
    children: [],
    parentElement: null,
    textContent: '',
    title: '',
    type: '',
    value: '',
    disabled: false,
    isConnected: false,
    offsetWidth: 0,
    style: {
      transition: '', transform: '', transformOrigin: '', clipPath: '', willChange: '',
      width: '', height: '', left: '', bottom: '', background: '',
      setProperty(k, v) { styleProps.set(k, String(v)); },
      getPropertyValue(k) { return styleProps.get(k) || ''; },
      removeProperty(k) { styleProps.delete(k); },
    },
    get className() { return attrMap.get('class') || ''; },
    set className(v) { attrMap.set('class', String(v || '')); },
    get id() { return attrMap.get('id') || ''; },
    set id(v) { attrMap.set('id', String(v || '')); },
    get firstChild() { return this.children[0] || null; },
    get childElementCount() { return this.children.length; },
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
    },
    get previousSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx > 0 ? this.parentElement.children[idx - 1] : null;
    },
    setAttribute(k, v) { attrMap.set(k, String(v)); },
    getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
    hasAttribute(k) { return attrMap.has(k); },
    removeAttribute(k) { attrMap.delete(k); },
    appendChild(child) {
      if (!child) return child;
      if (child.tagName === '#FRAGMENT') {
        for (const sub of [...child.children]) this.appendChild(sub);
        child.children.length = 0;
        return child;
      }
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = this;
      this.children.push(child);
      setConnectedTree(child, this.isConnected);
      return child;
    },
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentElement) child.parentElement.removeChild(child);
      const idx = this.children.indexOf(ref);
      child.parentElement = this;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      setConnectedTree(child, this.isConnected);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentElement = null;
        setConnectedTree(child, false);
      }
      return child;
    },
    replaceChildren(...items) {
      for (const c of [...this.children]) this.removeChild(c);
      for (const it of items) this.appendChild(it);
    },
    remove() { if (this.parentElement) this.parentElement.removeChild(this); },
    contains(target) {
      let cur = target;
      while (cur) { if (cur === this) return true; cur = cur.parentElement; }
      return false;
    },
    addEventListener(ev, fn) {
      const list = listeners.get(ev) || [];
      list.push(fn);
      listeners.set(ev, list);
    },
    click() {
      for (const fn of listeners.get('click') || []) fn({ target: this, currentTarget: this });
    },
    matches(sel) {
      for (const part of String(sel || '').split(',')) {
        const s = part.trim();
        if (!s) continue;
        if (s.startsWith('#')) { if (this.id === s.slice(1)) return true; }
        else if (s.startsWith('.')) {
          if (this.className.split(/\s+/).filter(Boolean).includes(s.slice(1))) return true;
        } else {
          const m = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
          if (m) {
            const [, k, val] = m;
            if (val === undefined ? this.hasAttribute(k) : this.getAttribute(k) === val) return true;
          } else if (/^[a-z][a-z0-9-]*$/i.test(s) && this.tagName === s.toUpperCase()) return true;
        }
      }
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentElement; }
      return null;
    },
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
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
  };
  return node;
}

function setConnectedTree(node, connected) {
  node.isConnected = !!connected;
  for (const c of node.children || []) setConnectedTree(c, connected);
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
  };
}

function createHarness({ initialStorage = {}, lang = 'vi' } = {}) {
  const html = makeNode('html');
  html.isConnected = true;
  const head = makeNode('head');
  const body = makeNode('body');
  const home = makeNode('div', { class: 'agy-home' });
  const greeting = makeNode('div', { 'data-testid': 'home-greeting' });
  home.appendChild(greeting);
  body.appendChild(home);
  html.appendChild(head);
  html.appendChild(body);

  const doc = {
    documentElement: html,
    head,
    body,
    title: 'agy-prism-studio',
    activeElement: null,
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    createDocumentFragment: () => makeNode('#FRAGMENT'),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
  };
  const ls = createMemoryStorage(initialStorage);
  let rimSyncCalls = 0;

  const sampleQuotas = [
    {
      id: 'gemini-pro',
      name: 'Gemini Pro',
      models: ['gemini-3.5-pro'],
      windows: {
        '5h': { remainingFraction: 0.82, resetAt: Date.now() + 2 * 3600000 + 18 * 60000 },
        weekly: { remainingFraction: 0.68, resetAt: Date.now() + 4 * 86400000 },
      },
    },
    {
      id: 'claude-sonnet',
      name: 'Claude',
      models: ['claude-4.5-sonnet'],
      windows: {
        '5h': { remainingFraction: 0.28, resetAt: Date.now() + 95 * 60000 },
        weekly: { remainingFraction: 0.12, resetAt: Date.now() + 3 * 86400000 },
      },
    },
    {
      id: 'gemini-argon',
      name: 'Gemini Flash (Argon)',
      models: ['gemini-3-flash'],
      fiveHour: { remainingFraction: 0.55, resetAt: Date.now() + 42 * 60000 },
      weekly: { available: false, remainingFraction: 0 },
    },
    {
      id: 'expired-pool',
      name: 'Other Pool',
      windows: { '5h': { remainingFraction: 0.1, resetAt: Date.now() - 5000 } },
    },
  ];

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLs = globalThis.localStorage;
  const fakeWin = {
    document: doc,
    location: { href: 'vscode-file://vscode-app/index.html' },
    __agPrismRimSync: () => { rimSyncCalls += 1; },
    agPulseHost: { getMetrics: async () => ({ groups: sampleQuotas }) },
    __agPrismUsageBridge: {
      isOnline: () => true,
      listSummaries: async () => ({
        scopeKey: 'local',
        summaries: [{ id: 'conv-1', workspace: 'agy-prism-studio', stepCount: 12, lastModifiedSec: Math.floor(Date.now() / 1000) }],
        records: [{
          id: 'conv-1',
          archived: false,
          record: {
            cascadeId: 'conv-1',
            workspace: 'agy-prism-studio',
            calls: 128,
            days: {
              [usageCore.homeDayKey(new Date())]: {
                calls: 128, total: 2450000, input: 1600000, output: 350000, cacheRead: 1380000,
                models: { 'Gemini 4 Neon': { calls: 90, total: 1850000 }, 'Claude 4.5 Sonnet': { calls: 38, total: 600000 } },
              },
            },
          },
        }],
      }),
      fetchBatch: async () => ({ ok: true, records: [] }),
    },
  };

  globalThis.document = doc;
  globalThis.window = fakeWin;
  globalThis.localStorage = ls;

  const ctl = homeStudio.createHomeStudioPanelController({
    usageCore,
    isDestroyed: () => false,
    getHomeLayout: () => 'studio',
    getLang: () => lang,
    uiText: () => ({}),
    getDisplayName: () => 'Dev',
    ensureHooks: () => ({ store: { getState: () => ({ trajectorySummaries: { summaries: {} } }) } }),
    canMountRealCanvas: () => false,
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    runGuardedMut: (fn) => fn(),
  });

  const restore = () => {
    ctl.dispose();
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevLs === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLs;
  };

  return { ctl, doc, html, home, ls, fakeWin, restore, getRimSyncCalls: () => rimSyncCalls };
}

test('Home Studio defaults to compact 6-KPI view and expands into 2-column Live Quotas with localStorage memory', async () => {
  const h = createHarness({ lang: 'vi' });
  try {
    await h.ctl.refreshUsageRollup(true);
    await h.ctl.refreshLiveTelemetrySnapshot(true);
    h.ctl.renderHomePanel(true);

    const seat = h.home.querySelector('.ag-cs-home-panel-seat');
    const panel = h.home.querySelector('.ag-cs-home-panel');
    const toggleBtn = h.home.querySelector('[data-ag-hs-expand]');
    assert.ok(seat && panel && toggleBtn);
    assert.equal(seat.getAttribute('data-expanded'), null);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(h.home.querySelectorAll('.ag-cs-home-stat').length, 6);

    toggleBtn.click();
    assert.equal(h.ls.getItem(homeExpand.EXPAND_STORAGE_KEY), '1');
    assert.equal(seat.getAttribute('data-expanded'), '1');
    assert.equal(panel.getAttribute('data-expanded'), '1');
    assert.ok(h.getRimSyncCalls() >= 1, 'expand commit must invoke __agPrismRimSync');

    const split = h.home.querySelector('.ag-cs-hs-split');
    const side = h.home.querySelector('.ag-cs-hs-side');
    assert.ok(split && side);
    assert.equal(side.tagName, 'DIV', 'right Live Quotas pane must use <div role="region">, not <aside>');
    assert.equal(side.getAttribute('role'), 'region');
    assert.equal(h.home.querySelector('.ag-cs-hs-main').querySelectorAll('.ag-cs-home-stat').length, 6);

    const pools = h.home.querySelectorAll('.ag-cs-hs-pool');
    assert.equal(pools.length, 4);
    assert.equal(pools[0].querySelectorAll('.ag-cs-hs-track').length, 2);
    assert.equal(pools[1].querySelector('.ag-cs-hs-pace').getAttribute('data-pace'), 'low');
    assert.equal(pools[1].querySelectorAll('.ag-cs-hs-track')[0].getAttribute('data-warn'), '1');
    assert.equal(pools[1].querySelectorAll('.ag-cs-hs-track')[1].getAttribute('data-warn'), '2');
    assert.equal(pools[2].querySelectorAll('.ag-cs-hs-track').length, 1);
    assert.equal(pools[3].querySelectorAll('.ag-cs-hs-track')[0].getAttribute('data-warn'), null);
    assert.equal(pools[3].querySelector('.ag-cs-hs-track-pct').textContent, '100%');

    // Inspect jumps to Quotas tab while keeping expanded mode
    h.home.querySelector('[data-ag-hs-inspect]').click();
    assert.ok(h.home.querySelector('.ag-cs-quota-grid'));
    assert.equal(panel.getAttribute('data-expanded'), '1');

    // Return to Overview and collapse
    h.home.querySelector('[data-tab="overview"]').click();
    h.home.querySelector('[data-ag-hs-expand]').click();
    assert.equal(h.ls.getItem(homeExpand.EXPAND_STORAGE_KEY), '0');
    assert.equal(panel.getAttribute('data-expanded'), null);
  } finally {
    h.restore();
  }

  // Fresh boot restores remembered expanded preference
  const h2 = createHarness({ initialStorage: { [homeExpand.EXPAND_STORAGE_KEY]: '1' }, lang: 'en' });
  try {
    await h2.ctl.refreshUsageRollup(true);
    await h2.ctl.refreshLiveTelemetrySnapshot(true);
    h2.ctl.renderHomePanel(true);
    assert.equal(h2.home.querySelector('.ag-cs-home-panel').getAttribute('data-expanded'), '1');
    assert.ok(h2.home.querySelector('.ag-cs-hs-split'));
  } finally {
    h2.restore();
  }
});

test('bilingual vi+en expand dictionary is complete with 0 CJK and Ch12 bundle stays within budget', () => {
  const cjkRe = /[\u4e00-\u9fff\u3040-\u30ff]/;
  for (const loc of ['vi', 'en']) {
    const entry = homeExpand.EXPAND_I18N[loc];
    assert.ok(entry, `missing locale ${loc}`);
    for (const k of ['expand', 'collapse', 'pools', 'sync', 'inspect', 'loading', 'empty', 'fiveHour', 'weekly', 'poolCount']) {
      assert.ok(typeof entry[k] === 'string' && entry[k].trim().length > 0, `empty ${loc}.${k}`);
      assert.equal(cjkRe.test(entry[k]), false, `CJK leak in ${loc}.${k}`);
    }
  }
  const ch12 = cdp.buildHomeStudioChannelExpression({ ...cdp.DEFAULT_CONFIG, homeLayout: 'studio', language: 'vi' }, { noDiskCache: true });
  assert.ok(ch12.includes('__agPrismHomeExpand'), 'Ch12 bundle must embed home-studio-expand.js');
  assert.ok(Buffer.byteLength(ch12, 'utf8') < 76 * 1024, 'Ch12 bundle must stay under 76 KB budget');
});

test('animatePanelToggle honors motion="off" / performance mode with 0ms instant switch', () => {
  const html = makeNode('html', { 'data-ag-cs-motion': 'off' });
  const panel = makeNode('section', { class: 'ag-cs-home-panel' });
  panel.getBoundingClientRect = () => ({ left: 0, top: 0, width: 520, height: 300 });
  let committed = false;
  const res = homeExpand.animatePanelToggle(panel, true, () => { committed = true; }, { documentElement: html }, {
    requestAnimationFrame: () => 1,
    setTimeout: () => 1,
  });
  assert.equal(committed, true);
  assert.equal(res.animated, false);
  assert.equal(res.durationMs, 0);
});
