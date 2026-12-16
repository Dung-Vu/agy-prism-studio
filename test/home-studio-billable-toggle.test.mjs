// Issue #422 & #367 regression suite: Home Studio Total | Billable free-cache toggle + Models click-to-focus highlight (bilingual vi + en, 0 CJK)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const usageCore = require(path.join(ROOT, 'usage-core.js'));
const homeStorage = require(path.join(ROOT, 'src', 'runtime', 'home-studio-storage.js'));
const homeStudioPanel = require(path.join(ROOT, 'home-studio-panel.js'));
const cdp = require(path.join(ROOT, 'cdp.js'));

function createStudioDom({ throwOnSvgClassName = true } = {}) {
  const storeMem = new Map();
  let activeElement = null;
  function makeNode(tag, ns = '') {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const styleProps = new Map();
    let cls = '';
    const node = {
      tagName: String(tag || 'div').toUpperCase(),
      namespaceURI: ns,
      id: '',
      value: '',
      title: '',
      type: '',
      hidden: false,
      disabled: false,
      clientWidth: 460,
      children,
      parentElement: null,
      parentNode: null,
      _text: '',
      style: {
        setProperty: (k, v) => styleProps.set(k, String(v)),
        getPropertyValue: (k) => styleProps.get(k) || '',
        removeProperty: (k) => styleProps.delete(k),
      },
      get isConnected() {
        let cur = this;
        while (cur) { if (cur === root) return true; cur = cur.parentElement || cur.parentNode; }
        return false;
      },
      get childElementCount() { return children.length; },
      get previousSibling() {
        const s = this.parentElement?.children || [];
        const i = s.indexOf(this);
        return i > 0 ? s[i - 1] : null;
      },
      get nextSibling() {
        const s = this.parentElement?.children || [];
        const i = s.indexOf(this);
        return i >= 0 && i + 1 < s.length ? s[i + 1] : null;
      },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v ?? ''); },
      focus() { activeElement = node; },
      appendChild(ch) {
        if (!ch) return ch;
        if (ch._isFrag) { for (const fc of [...ch.children]) node.appendChild(fc); return ch; }
        ch.parentElement = ch.parentNode = node;
        children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        if (!ch) return ch;
        const oldIdx = children.indexOf(ch);
        if (oldIdx >= 0) children.splice(oldIdx, 1);
        ch.parentElement = ch.parentNode = node;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, ch);
        else children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const idx = children.indexOf(ch);
        if (idx >= 0) children.splice(idx, 1);
        if (ch) ch.parentElement = ch.parentNode = null;
        return ch;
      },
      replaceChildren(...next) { children.length = 0; this._text = ''; for (const n of next) node.appendChild(n); },
      contains(t) { return t === node || children.some((c) => typeof c.contains === 'function' && c.contains(t)); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); if (k === 'class') cls = String(v); },
      getAttribute(k) { return k === 'class' ? (cls || null) : (attrs.has(k) ? attrs.get(k) : null); },
      hasAttribute: (k) => attrs.has(k),
      removeAttribute(k) { attrs.delete(k); if (k === 'class') cls = ''; },
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); },
      removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); },
      listenerCount: (ev) => listeners.get(ev)?.size || 0,
      dispatchEvent(evObj) {
        const ev = typeof evObj === 'string' ? { type: evObj } : evObj;
        let stopped = false;
        const wrap = { ...ev, target: ev.target || node, stopPropagation() { stopped = true; } };
        for (let cur = node; cur && !stopped; cur = cur.parentElement) {
          for (const fn of cur._getListeners?.(wrap.type) || []) fn(wrap);
        }
      },
      _getListeners: (ev) => listeners.get(ev),
      click() { node.dispatchEvent({ type: 'click', target: node }); },
      querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.trim().split(/\s+/);
        const matchOne = (c, s) => {
          const m = s.match(/^(?:\.([a-zA-Z0-9_-]+))?(?:\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\])?$/);
          if (m && (m[1] || m[2])) {
            if (m[1] && !String(c.getAttribute('class') || '').split(/\s+/).includes(m[1])) return false;
            if (m[2]) return m[3] !== undefined ? c.getAttribute(m[2]) === m[3] : c.hasAttribute(m[2]);
            return true;
          }
          return c.tagName === s.toUpperCase();
        };
        const walk = (n) => {
          for (const c of n.children || []) {
            if (parts.length === 1) {
              if (matchOne(c, parts[0])) out.push(c);
            } else if (matchOne(c, parts[parts.length - 1])) {
              let p = c.parentElement, pi = parts.length - 2;
              while (p && pi >= 0) { if (matchOne(p, parts[pi])) pi -= 1; p = p.parentElement; }
              if (pi < 0) out.push(c);
            }
            walk(c);
          }
        };
        walk(node);
        return out;
      },
    };
    if (ns === 'http://www.w3.org/2000/svg' && throwOnSvgClassName) {
      Object.defineProperty(node, 'className', {
        get() { return { baseVal: cls }; },
        set() { throw new TypeError('Cannot set property className of #<SVGElement> which has only a getter'); },
      });
    } else {
      Object.defineProperty(node, 'className', {
        get() { return cls; },
        set(v) { cls = String(v || ''); attrs.set('class', cls); },
      });
    }
    return node;
  }
  const root = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body');
  const home = makeNode('div');
  home.className = 'agy-home';
  const greeting = makeNode('div');
  greeting.setAttribute('data-testid', 'home-greeting');
  home.appendChild(greeting);
  body.appendChild(home);
  root.appendChild(head);
  root.appendChild(body);
  const doc = {
    title: 'agy-prism-studio - Antigravity',
    documentElement: root,
    head,
    body,
    get activeElement() { return activeElement; },
    createElement: (t) => makeNode(t),
    createElementNS: (ns, t) => makeNode(t, ns),
    createDocumentFragment: () => ({ _isFrag: true, children: [], appendChild(ch) { this.children.push(ch); return ch; } }),
    getElementById: (id) => root.querySelectorAll(`[id="${id}"]`)[0] || null,
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: root.addEventListener.bind(root),
    removeEventListener: root.removeEventListener.bind(root),
    listenerCount: root.listenerCount.bind(root),
    dispatchEvent: root.dispatchEvent.bind(root),
  };
  return {
    doc, root, home, storeMem,
    storage: {
      getItem: (k) => (storeMem.has(k) ? storeMem.get(k) : null),
      setItem: (k, v) => storeMem.set(k, String(v)),
    },
  };
}

test('usage-core aggregateUsageRollup metricMode="billable" strips free cacheRead while keeping cacheHitRate, sessions, and raw records intact', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  const dToday = usageCore.homeDayKey(now);
  const dPrev = usageCore.homeDayKey(new Date('2026-12-13T12:00:00Z'));

  const records = [
    {
      cascadeId: 'main-a',
      subagent: false,
      workspace: 'agy-prism-studio',
      days: {
        [dToday]: {
          calls: 2,
          input: 1000,
          cacheRead: 18000,
          cacheWrite: 500,
          output: 500,
          total: 20000,
          hours: { 10: 2 },
          models: {
            'Gemini 4 Neon': { calls: 2, input: 1000, cacheRead: 18000, cacheWrite: 500, output: 500, total: 20000 },
          },
        },
        [dPrev]: {
          calls: 1,
          input: 3000,
          cacheRead: 0,
          cacheWrite: 1000,
          output: 1000,
          total: 5000,
          hours: { 9: 1 },
          models: {
            'Claude Opus 4.6': { calls: 1, input: 3000, cacheRead: 0, cacheWrite: 1000, output: 1000, total: 5000 },
          },
        },
      },
    },
    {
      cascadeId: 'sub-a',
      subagent: true,
      parentId: 'main-a',
      days: {
        [dToday]: {
          calls: 1,
          input: 400,
          cacheRead: 9000,
          cacheWrite: 100,
          output: 500,
          total: 10000,
          hours: { 10: 1 },
          models: {
            'Gemini 4 Neon': { calls: 1, input: 400, cacheRead: 9000, cacheWrite: 100, output: 500, total: 10000 },
          },
        },
      },
    },
  ];
  const snapshotBefore = JSON.stringify(records);

  const allAgg = usageCore.aggregateUsageRollup(records, 'all', 0, 'en', now, { metricMode: 'all' });
  assert.equal(allAgg.metricMode, 'all');
  assert.equal(allAgg.tokens, 35000);
  assert.equal(allAgg.mainTokens, 25000);
  assert.equal(allAgg.subagentTokens, 10000);
  assert.equal(allAgg.models[0].id, 'Gemini 4 Neon');
  assert.equal(allAgg.models[0].tokens, 30000);
  assert.equal(allAgg.models[1].id, 'Claude Opus 4.6');
  assert.equal(allAgg.models[1].tokens, 5000);
  assert.equal(allAgg.workspaces[0].tokens, 35000);
  assert.equal(allAgg.grid.cells.find((c) => c.date === dToday).tokens, 30000);
  assert.equal(allAgg.modelDays.find((d) => d.date === dToday).models['Gemini 4 Neon'], 30000);

  const billAgg = usageCore.aggregateUsageRollup(records, 'all', 0, 'en', now, { metricMode: 'billable' });
  assert.equal(billAgg.metricMode, 'billable');
  assert.equal(billAgg.tokens, 8000);
  assert.equal(billAgg.mainTokens, 7000);
  assert.equal(billAgg.subagentTokens, 1000);
  assert.equal(billAgg.sessions, 1, 'Session count must stay unchanged in billable mode');
  assert.equal(billAgg.activeDays, 2, 'Active day count must stay unchanged in billable mode');
  assert.equal(billAgg.cacheHitRate, allAgg.cacheHitRate, 'Cache hit rate must remain unchanged in billable mode');
  assert.equal(billAgg.models[0].id, 'Claude Opus 4.6');
  assert.equal(billAgg.models[0].tokens, 5000);
  assert.equal(billAgg.models[1].id, 'Gemini 4 Neon');
  assert.equal(billAgg.models[1].tokens, 3000);
  assert.equal(billAgg.workspaces[0].tokens, 8000);
  assert.equal(billAgg.grid.cells.find((c) => c.date === dToday).tokens, 3000);
  assert.equal(billAgg.modelDays.find((d) => d.date === dToday).models['Gemini 4 Neon'], 3000);
  assert.match(billAgg.funBook || '', /billable token usage/i);
  assert.equal(JSON.stringify(records), snapshotBefore, 'Raw usage records must never be mutated');
});

test('Home Studio renders monochrome Total | Billable toggle across vi + en, persists agCs.homeTokenScope.v1, and updates KPI + Models chart', async () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLs = globalThis.localStorage;
  const prevRaf = globalThis.requestAnimationFrame;

  const env = createStudioDom();
  const dToday = usageCore.homeDayKey(new Date());
  const nowSec = Math.floor(Date.now() / 1000);
  const sampleRec = {
    cascadeId: 'conv-422',
    stepCount: 4,
    lastModifiedSec: nowSec,
    gmCount: 2,
    subagent: false,
    workspace: 'agy-prism-studio',
    calls: 2,
    days: {
      [dToday]: {
        calls: 2,
        input: 2000,
        cacheRead: 25000,
        cacheWrite: 1000,
        output: 1000,
        total: 29000,
        hours: { 11: 2 },
        models: {
          'Gemini 4 Neon': { calls: 2, input: 2000, cacheRead: 25000, cacheWrite: 1000, output: 1000, total: 29000 },
        },
      },
    },
  };
  env.storage.setItem('test:422:rollup', JSON.stringify({ 'conv-422': sampleRec }));

  globalThis.document = env.doc;
  globalThis.localStorage = env.storage;
  globalThis.requestAnimationFrame = (fn) => fn();
  globalThis.window = {
    document: env.doc,
    localStorage: env.storage,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    __agPrismHomeStorage: homeStorage,
  };

  let curLang = 'en';
  try {
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore,
      storageUsageCacheKey: 'test:422:rollup',
      isDestroyed: () => false,
      getHomeLayout: () => 'studio',
      getLang: () => curLang,
      uiText: () => ({}),
      getDisplayName: () => 'Dev',
      ensureHooks: () => null,
      canMountRealCanvas: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });

    // 1) Default mode is 'all' -> KPI shows 29k
    ctl.renderHomePanel(true);
    const allBtn = env.home.querySelector('[data-metric-mode="all"]');
    const billBtn = env.home.querySelector('[data-metric-mode="billable"]');
    assert.ok(allBtn && billBtn, 'Total | Billable segmented capsule must render in toolbar');
    assert.equal(allBtn.textContent, 'Total');
    assert.equal(billBtn.textContent, 'Billable');
    assert.match(billBtn.getAttribute('title') || billBtn.title || '', /cache/i);
    assert.equal(allBtn.hasAttribute('data-active'), true);
    assert.equal(billBtn.hasAttribute('data-active'), false);
    assert.equal(env.home.querySelector('[data-stat="tokens"] .ag-cs-home-stat-value').textContent, '29k');

    // 2) Click Billable -> persists agCs.homeTokenScope.v1, restores focus, updates KPI to 4k (2k+1k+1k)
    billBtn.focus();
    billBtn.click();
    assert.equal(env.storage.getItem('agCs.homeTokenScope.v1'), 'billable');
    const billBtn2 = env.home.querySelector('[data-metric-mode="billable"]');
    assert.equal(billBtn2.hasAttribute('data-active'), true);
    assert.equal(billBtn2.getAttribute('aria-pressed'), 'true');
    assert.equal(env.doc.activeElement, billBtn2, 'Focus must be preserved on clicked metric button across re-render');
    assert.equal(env.home.querySelector('[data-stat="tokens"] .ag-cs-home-stat-label').textContent, 'Billable tokens');
    assert.equal(env.home.querySelector('[data-stat="tokens"] .ag-cs-home-stat-value').textContent, '4k');
    assert.equal(env.home.querySelector('.ag-cs-home-fun'), null, '4k billable tokens (< 7607 min book) hides funBook');
    env.home.querySelector('[data-metric-mode="all"]').click();
    assert.match(env.home.querySelector('.ag-cs-home-fun')?.textContent || '', /used ~1× the tokens in/i);
    env.home.querySelector('[data-metric-mode="billable"]').click();

    // 3) Models tab updates daily bar tooltip + model split input (3k in = input 2k + cacheWrite 1k, excluding 25k cacheRead)
    env.home.querySelector('[data-tab="models"]').click();
    assert.ok(env.home.querySelector('[data-ag-token-scope="1"]'), 'Capsule stays visible on Models tab');
    assert.equal(env.home.querySelector('.ag-cs-home-models-wrap').getAttribute('data-metric-mode'), 'billable');
    assert.match(env.home.querySelector('.ag-cs-home-chart-col').title, /4k/);
    const billSplit = env.home.querySelector('.ag-cs-home-model-split').textContent;
    assert.match(billSplit, /^3k in · 1k out · 89% Cache$/);

    // Switch back to All on Models tab -> input returns to 28k (2k+25k+1k)
    env.home.querySelector('[data-metric-mode="all"]').click();
    assert.equal(env.storage.getItem('agCs.homeTokenScope.v1'), 'all');
    assert.match(env.home.querySelector('.ag-cs-home-chart-col').title, /29k/);
    assert.match(env.home.querySelector('.ag-cs-home-model-split').textContent, /^28k in · 1k out · 89% Cache$/);

    // 4) Quotas tab hides the token metric capsule
    env.home.querySelector('[data-tab="quotas"]').click();
    assert.equal(env.home.querySelector('[data-ag-token-scope="1"]'), null, 'Quotas tab must hide Total | Billable capsule');

    // 5) Bilingual vi + en completeness & strict 0 CJK
    env.home.querySelector('[data-tab="overview"]').click();
    env.home.querySelector('[data-metric-mode="billable"]').click();
    const hanRe = /[\u3400-\u9FFF\uF900-\uFAFF]/;
    for (const [loc, expAll, expBill, expKpi] of [
      ['vi', 'Tổng', 'Tính phí', 'Token tính phí'],
      ['en', 'Total', 'Billable', 'Billable tokens'],
    ]) {
      curLang = loc;
      ctl.renderHomePanel(true);
      const aTxt = env.home.querySelector('[data-metric-mode="all"]').textContent;
      const bTxt = env.home.querySelector('[data-metric-mode="billable"]').textContent;
      const kLbl = env.home.querySelector('[data-stat="tokens"] .ag-cs-home-stat-label').textContent;
      assert.equal(aTxt, expAll);
      assert.equal(bTxt, expBill);
      assert.equal(kLbl, expKpi);
      assert.equal(hanRe.test(aTxt + bTxt + kLbl), false, `${loc} labels must contain 0 CJK`);
    }
    ctl.dispose();

    // 6) Fresh controller boot restores persisted 'billable' from localStorage automatically
    curLang = 'en';
    const ctl2 = homeStudioPanel.createHomeStudioPanelController({
      usageCore,
      storageUsageCacheKey: 'test:422:rollup',
      isDestroyed: () => false,
      getHomeLayout: () => 'studio',
      getLang: () => curLang,
      uiText: () => ({}),
      getDisplayName: () => 'Dev',
      ensureHooks: () => null,
      canMountRealCanvas: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    ctl2.renderHomePanel(true);
    assert.equal(env.home.querySelector('[data-metric-mode="billable"]').hasAttribute('data-active'), true);
    assert.equal(env.home.querySelector('[data-stat="tokens"] .ag-cs-home-stat-value').textContent, '4k');
    ctl2.dispose();

    // 7) Monochrome CSS & zero Ch1 schema pollution + compiled Ch12 bundle check
    const panelSrc = fs.readFileSync(path.join(ROOT, 'home-studio-panel.js'), 'utf8');
    assert.ok(panelSrc.includes('.ag-cs-home-metrics{'));
    assert.equal(/\.ag-cs-home-metric[^{]*\{[^}]*(?:#[0-9a-f]{3,8}|rgb|hsl|blue|cyan|neon)/i.test(panelSrc), false, 'Total | Billable capsule must stay strictly monochrome grayscale');
    assert.equal('homeTokenScope' in cdp.CONFIG_SCHEMA, false, 'Billable toggle must occupy 0 B in Ch1 CONFIG_SCHEMA');
    const ch12Spec = cdp.findChannel('homeStudio');
    const ch12Expr = cdp.buildHomeStudioChannelExpression({ homeLayout: 'studio', language: 'vi' }, { noDiskCache: true });
    const ch12Bytes = Buffer.byteLength(ch12Expr, 'utf8');
    assert.ok(ch12Bytes <= ch12Spec.budgetBytes, `Ch12 homeStudio ${ch12Bytes} B must fit budget ${ch12Spec.budgetBytes} B`);

    const ch12Dom = createStudioDom();
    const ch12Sb = {
      window: null,
      document: ch12Dom.doc,
      localStorage: ch12Dom.storage,
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (fn) => fn(),
      DecompressionStream,
      TextDecoder,
      Uint8Array,
      atob,
      Map,
      Set,
      Intl,
    };
    ch12Sb.window = ch12Sb;
    ch12Sb.globalThis = ch12Sb;
    const ch12Res = vm.runInNewContext(ch12Expr, ch12Sb);
    assert.notEqual(ch12Res?.status, 'error', `Ch12 compiled expression must eval cleanly: ${ch12Res?.error || ''}`);
    const ch12Core = ch12Sb.__agCsUsageCore;
    assert.ok(ch12Core && typeof ch12Core.aggregateUsageRollup === 'function', 'Compiled Ch12 must expose __agCsUsageCore');
    const billRec = [{
      cascadeId: 'conv-ch12-fun',
      stepCount: 2,
      lastModifiedSec: nowSec,
      gmCount: 1,
      subagent: false,
      workspace: 'agy-prism-studio',
      calls: 1,
      days: {
        [dToday]: {
          calls: 1,
          input: 5000,
          cacheRead: 20000,
          cacheWrite: 1000,
          output: 2000,
          total: 28000,
          hours: { 11: 1 },
          models: { 'Gemini 4 Neon': { calls: 1, input: 5000, cacheRead: 20000, cacheWrite: 1000, output: 2000, total: 28000 } },
        },
      },
    }];
    const ch12TotVi = ch12Core.aggregateUsageRollup(billRec, 'all', 0, 'vi', new Date(), { metricMode: 'all', bookPick: 0 });
    const ch12BillVi = ch12Core.aggregateUsageRollup(billRec, 'all', 0, 'vi', new Date(), { metricMode: 'billable', bookPick: 0 });
    const ch12BillEn = ch12Core.aggregateUsageRollup(billRec, 'all', 0, 'en', new Date(), { metricMode: 'billable', bookPick: 0 });
    assert.match(ch12TotVi.funBook || '', /Đã dùng .* lượng token của/);
    assert.match(ch12BillVi.funBook || '', /Lượng token tính phí tương đương/, 'Compiled Ch12 billable mode must retain Vietnamese billable funBook');
    assert.match(ch12BillEn.funBook || '', /Your billable token usage equals/, 'Compiled Ch12 billable mode must retain English billable funBook');
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevLs === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLs;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
  }
});

test('PR #367 Models click-to-focus: stacked bar, SVG trend dot & legend row bi-directional focus + toggle/blank/ESC reset & hygiene', async () => {
  const storageBuf = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'home-studio-storage.js'));
  assert.ok(storageBuf.length <= 40960, `home-studio-storage.js must stay <= 40,960 B, got ${storageBuf.length}`);
  const storageTxt = storageBuf.toString('utf8');
  assert.equal(/[\u3400-\u9FFF\uF900-\uFAFF]/.test(storageTxt), false, 'home-studio-storage.js must have 0 CJK');
  for (const loc of ['vi', 'en']) {
    const row = homeStorage.MODELS_CHART_I18N[loc];
    assert.ok(row && row.focusLabel && row.resetAll, `Missing Models chart i18n for ${loc}`);
  }

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLs = globalThis.localStorage;
  const prevRaf = globalThis.requestAnimationFrame;
  const env = createStudioDom({ throwOnSvgClassName: true });
  globalThis.document = env.doc;
  globalThis.window = {
    localStorage: env.storage,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    __agPrismHomeStorage: homeStorage,
  };
  globalThis.localStorage = env.storage;
  globalThis.requestAnimationFrame = (fn) => fn();

  try {
    const day0 = usageCore.homeDayKey(new Date(Date.now() - 86400000 * 2));
    const day1 = usageCore.homeDayKey(new Date(Date.now() - 86400000));
    const day2 = usageCore.homeDayKey(new Date());
    const focusUsageCore = {
      ...usageCore,
      aggregateUsageRollup: () => ({
        workspaces: [],
        sessions: 3,
        activeSessions: 3,
        archivedSessions: 0,
        calls: 4,
        tokens: 6500,
        subagentTokens: 0,
        cacheHitRate: 0.5,
        activeDays: 3,
        model: 'claude-sonnet-4',
        grid: { cells: [] },
        models: [
          { id: 'claude-sonnet-4', tokens: 2900, sessions: 2, input: 1900, output: 1000, cacheHitRate: 0.5 },
          { id: 'gemini-2.5-pro', tokens: 2600, sessions: 2, input: 1800, output: 800, cacheHitRate: 0.5 },
          { id: 'gpt-5', tokens: 1000, sessions: 2, input: 600, output: 400, cacheHitRate: 0.5 },
        ],
        modelDays: [
          { date: day0, models: { 'gemini-2.5-pro': 1000, 'claude-sonnet-4': 500 } },
          { date: day1, models: { 'claude-sonnet-4': 2400, 'gpt-5': 600 } },
          { date: day2, models: { 'gemini-2.5-pro': 1600, 'gpt-5': 400 } },
        ],
      }),
    };
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore: focusUsageCore,
      isDestroyed: () => false,
      getHomeLayout: () => 'studio',
      getLang: () => 'vi',
      uiText: () => ({}),
      getDisplayName: () => '',
      ensureHooks: () => null,
      canMountRealCanvas: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });

    ctl.renderHomePanel(true);
    env.home.querySelector('[data-tab="models"]').click();

    const wrap = env.home.querySelector('.ag-cs-home-models-wrap');
    const focusBar = env.home.querySelector('.ag-cs-home-focus-bar');
    const linePath = env.home.querySelector('.ag-cs-home-chart-line');
    const allSegs = env.home.querySelectorAll('.ag-cs-home-chart-seg');
    const allDots = env.home.querySelectorAll('.ag-cs-home-chart-dot');
    const allRows = env.home.querySelectorAll('.ag-cs-home-model');
    assert.ok(wrap && focusBar && linePath && allSegs.length >= 6 && allDots.length === 3 && allRows.length === 3);
    assert.equal(wrap.getAttribute('data-has-focus'), '0');
    assert.equal(focusBar.hidden, true);
    const overviewLineD = linePath.getAttribute('d');

    // A) Click stacked bar segment -> focuses claude-sonnet-4 across bars, SVG dots & rows, updates trend path
    const claudeSeg = env.home.querySelector('.ag-cs-home-chart-seg[data-model-id="claude-sonnet-4"]');
    claudeSeg.click();
    assert.equal(wrap.getAttribute('data-has-focus'), '1');
    assert.equal(wrap.getAttribute('data-focused-model'), 'claude-sonnet-4');
    assert.equal(focusBar.hidden, false);
    assert.match(focusBar.textContent, /claude-sonnet-4/);
    assert.notEqual(linePath.getAttribute('d'), overviewLineD, 'Focused single model must update SVG trend path');
    for (const el of [...allSegs, ...allDots, ...allRows]) {
      const expected = el.getAttribute('data-model-id') === 'claude-sonnet-4' ? 'active' : 'dim';
      assert.equal(el.getAttribute('data-focus'), expected);
    }
    assert.equal(env.doc.listenerCount('keydown'), 1, 'ESC listener attaches only when focused');

    // B) Re-clicking same model (via legend row) restores full overview
    env.home.querySelector('.ag-cs-home-model[data-model-id="claude-sonnet-4"]').click();
    assert.equal(wrap.getAttribute('data-has-focus'), '0');
    assert.equal(focusBar.hidden, true);
    assert.equal(linePath.getAttribute('d'), overviewLineD);
    assert.equal(env.doc.listenerCount('keydown'), 0, 'ESC listener detaches cleanly on reset');

    // C) Click SVG trend dot -> focus gemini-2.5-pro -> click Reset button
    const gemDot = env.home.querySelector('.ag-cs-home-chart-dot[data-model-id="gemini-2.5-pro"]');
    assert.ok(gemDot);
    gemDot.click();
    assert.equal(wrap.getAttribute('data-focused-model'), 'gemini-2.5-pro');
    env.home.querySelector('[data-ag-hs-focus-reset="1"]').click();
    assert.equal(wrap.getAttribute('data-has-focus'), '0');

    // D) Focus gpt-5 -> press Escape restores overview
    env.home.querySelector('.ag-cs-home-model[data-model-id="gpt-5"]').click();
    assert.equal(wrap.getAttribute('data-focused-model'), 'gpt-5');
    env.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
    assert.equal(wrap.getAttribute('data-has-focus'), '0');
    assert.equal(env.doc.listenerCount('keydown'), 0);

    // E) Focus -> blank click resets overview; dispose removes any leftover listener
    env.home.querySelector('.ag-cs-home-model[data-model-id="gpt-5"]').click();
    wrap.click();
    assert.equal(wrap.getAttribute('data-has-focus'), '0');
    env.home.querySelector('.ag-cs-home-model[data-model-id="gpt-5"]').click();
    ctl.dispose();
    assert.equal(env.doc.listenerCount('keydown'), 0);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.localStorage = prevLs;
    globalThis.requestAnimationFrame = prevRaf;
  }
});
