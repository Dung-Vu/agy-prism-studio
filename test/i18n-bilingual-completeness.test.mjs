// Frontend UI bilingual vi + en completeness and zero-CJK-leak regression tests
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runBroadcastConfigRefresh } from '../src/daemon/channel-sync-engine.mjs';
import { computeSpecCfgSig } from '../src/daemon/channel-coordinator.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const LOCALES_2 = ['vi', 'en'];
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const BANNED_RE = /\u516b\u65b9\u65c5\u4eba|octopath/i;

function makeMiniNode(tagName, nodeType = 1, textValue = '') {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const styleObj = {
    _props: new Map(),
    setProperty(k, v) { this._props.set(k, String(v)); },
    removeProperty(k) { this._props.delete(k); },
    getPropertyValue(k) { return this._props.get(k) || ''; },
  };
  const node = {
    nodeType,
    tagName: nodeType === 1 ? String(tagName || 'DIV').toUpperCase() : undefined,
    nodeName: nodeType === 1 ? String(tagName || 'DIV').toUpperCase() : '#text',
    parentNode: null,
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; },
    childNodes: [],
    get children() { return this.childNodes.filter((c) => c.nodeType === 1); },
    get childElementCount() { return this.children.length; },
    get firstChild() { return this.childNodes[0] || null; },
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; },
    get nextSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.childNodes.indexOf(this);
      return i >= 0 ? this.parentNode.childNodes[i + 1] || null : null;
    },
    get isConnected() {
      let c = this;
      while (c) {
        if (c._isRootDoc) return true;
        c = c.parentNode;
      }
      return false;
    },
    _nodeValue: String(textValue || ''),
    get nodeValue() { return this.nodeType === 3 ? this._nodeValue : null; },
    set nodeValue(v) { if (this.nodeType === 3) this._nodeValue = String(v ?? ''); },
    get textContent() {
      if (this.nodeType === 3) return this._nodeValue;
      return this.childNodes.map((c) => c.textContent).join('');
    },
    set textContent(v) {
      if (this.nodeType === 3) {
        this._nodeValue = String(v ?? '');
      } else {
        for (const c of this.childNodes) c.parentNode = null;
        this.childNodes = [];
        const s = String(v ?? '');
        if (s) this.appendChild(makeMiniNode('', 3, s));
      }
    },
    get className() { return [...classes].join(' '); },
    set className(v) {
      classes.clear();
      for (const tok of String(v || '').split(/\s+/).filter(Boolean)) classes.add(tok);
    },
    classList: {
      add(...ts) { for (const t of ts) if (t) classes.add(t); },
      remove(...ts) { for (const t of ts) classes.delete(t); },
      contains(t) { return classes.has(t); },
      toggle(t, force) {
        const next = force !== undefined ? Boolean(force) : !classes.has(t);
        if (next) classes.add(t);
        else classes.delete(t);
        return next;
      },
    },
    style: styleObj,
    dataset: {},
    disabled: false,
    title: '',
    placeholder: '',
    value: '',
    type: '',
    id: '',
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      const idx = ref ? this.childNodes.indexOf(ref) : -1;
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    },
    setAttribute(k, v) {
      const s = String(v);
      attrs.set(k, s);
      if (k === 'id') this.id = s;
      else if (k === 'class') this.className = s;
      else if (k === 'title') this.title = s;
      else if (k === 'placeholder') this.placeholder = s;
    },
    getAttribute(k) {
      if (k === 'id' && this.id) return this.id;
      if (k === 'class' && classes.size) return this.className;
      if (k === 'title' && this.title) return this.title;
      if (k === 'placeholder' && this.placeholder) return this.placeholder;
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) { return this.getAttribute(k) !== null; },
    removeAttribute(k) {
      attrs.delete(k);
      if (k === 'id') this.id = '';
      else if (k === 'title') this.title = '';
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const arr = listeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatch(ev, extra = {}) {
      const evt = {
        type: ev,
        target: this,
        currentTarget: this,
        prevented: false,
        stopped: false,
        preventDefault() { this.prevented = true; },
        stopPropagation() { this.stopped = true; },
        stopImmediatePropagation() { this.stopped = true; },
        ...extra,
      };
      for (const fn of (listeners.get(ev) || []).slice()) fn(evt);
      return evt;
    },
    contains(other) {
      let c = other;
      while (c) {
        if (c === this) return true;
        c = c.parentNode;
      }
      return false;
    },
    matches(sel) {
      if (!sel) return false;
      const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
      return parts.some((p) => {
        if (p.startsWith('#')) return this.id === p.slice(1);
        if (p.startsWith('.')) return classes.has(p.slice(1));
        const dm = p.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (dm) {
          const val = this.getAttribute(dm[1]);
          return dm[2] === undefined ? val !== null : val === dm[2];
        }
        return this.tagName === p.toUpperCase();
      });
    },
    closest(sel) {
      let c = this;
      while (c && c.nodeType === 1) {
        if (c.matches(sel)) return c;
        c = c.parentElement;
      }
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
    getBoundingClientRect() { return { left: 20, top: 40, right: 276, bottom: 720, width: 256, height: 680 }; },
    focus() {},
    select() {},
    click() { this.dispatch('click'); },
    showPopover() {},
    hidePopover() {},
  };
  return node;
}

function makeMiniDoc() {
  const html = makeMiniNode('html');
  html._isRootDoc = true;
  const head = makeMiniNode('head');
  const body = makeMiniNode('body');
  html.appendChild(head);
  html.appendChild(body);
  const docListeners = new Map();
  const doc = {
    documentElement: html,
    head,
    body,
    title: 'Antigravity',
    hidden: false,
    activeElement: null,
    createElement: (tag) => makeMiniNode(tag, 1),
    createElementNS: (_ns, tag) => makeMiniNode(tag, 1),
    createTextNode: (t) => makeMiniNode('', 3, t),
    getElementById: (id) => html.querySelector('#' + id),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const arr = docListeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatch(ev, extra = {}) {
      const evt = {
        type: ev,
        target: extra.target || body,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {},
        ...extra,
      };
      for (const fn of (docListeners.get(ev) || []).slice()) fn(evt);
      return evt;
    },
    createTreeWalker(root, whatToShow) {
      const nodes = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (whatToShow === 4) {
            if (c.nodeType === 3) nodes.push(c);
          } else if (whatToShow === 1) {
            if (c.nodeType === 1) nodes.push(c);
          } else {
            nodes.push(c);
          }
          walk(c);
        }
      };
      walk(root);
      let idx = -1;
      return {
        nextNode() {
          idx += 1;
          return idx < nodes.length ? nodes[idx] : null;
        },
      };
    },
  };
  return doc;
}

// -- P0-2: Prism Dock storage/archive & Ch9 bridge vi + en completeness --
test('P0-2: Prism Dock storage/archive i18n and Ch9 settings bridge support vi + en with 0 CJK', () => {
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'settings-panel.js'), 'utf8');
  assert.equal(CJK_RE.test(bridgeSrc), false, 'settings-panel.js must contain 0 CJK');
  assert.ok(bridgeSrc.includes('L10N') && bridgeSrc.includes('vi:') && bridgeSrc.includes('en:'), 'settings-panel.js must carry bilingual vi + en bridge copy');

  const enBox = { globalThis: null };
  enBox.globalThis = enBox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-en.js'), 'utf8'), enBox);
  const viBox = { globalThis: null };
  viBox.globalThis = viBox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-vi.js'), 'utf8'), viBox);

  const packs = { en: enBox.__agPrismDockI18n.packs.en, vi: viBox.__agPrismDockI18n.packs.vi };
  assert.equal(Object.prototype.hasOwnProperty.call(packs, 'yue'), false, 'no standalone yue in dock i18n packs');
  const storageKeys = Object.keys(packs.en).filter((k) => /arch|storage|backup|snap|reset/i.test(k)).sort();
  assert.ok(storageKeys.length >= 15, `Expected >= 15 storage/archive/backup dock i18n keys, got ${storageKeys.length}`);
  for (const lang of LOCALES_2) {
    for (const k of storageKeys) {
      const val = packs[lang][k];
      assert.ok(typeof val === 'string' && val.trim().length > 0, `Missing dock i18n key ${k} for ${lang}`);
      assert.equal(BANNED_RE.test(val), false, `banned word in dock-i18n-${lang}.${k}`);
      assert.equal(CJK_RE.test(val), false, `CJK leak in dock-i18n-${lang}.${k}: ${val}`);
    }
  }
  const viJoined = storageKeys.map((k) => packs.vi[k]).join(' ').toLowerCase();
  assert.ok(viJoined.includes('lưu trữ') || viJoined.includes('sao lưu'), 'vi storage/archive dock copy should be localized Vietnamese');
});

// -- P0-3: usage-core.js vi + en full coverage and Ch12 within budget --
test('P0-3: usage-core.js covers vi + en with 0 CJK', () => {
  const usageCore = require('../usage-core.js');
  const cdp = require('../cdp.js');
  const nowMs = Date.UTC(2026, 4, 10, 12, 0, 0);
  const sampleRecs = [{
    cascadeId: 'c1',
    days: {
      '2026-05-10': {
        input: 50000, output: 10000, cacheRead: 20000, cacheWrite: 5000, total: 85000, calls: 4,
        hours: Object.assign(new Array(24).fill(0), { 14: 4 }),
        models: { 'Gemini 4 Neon': { input: 50000, output: 10000, cacheRead: 20000, cacheWrite: 5000, total: 85000, calls: 4 } },
      },
    },
  }];
  const exhaustGroup = { id: 'g', windows: { '5h': { remaining: 0.2, resetAt: nowMs + 3600000 } } };
  const okGroup = { id: 'g', windows: { '5h': { remaining: 0.85, resetAt: nowMs + 7200000 } } };
  const idleGroup = { id: 'g', windows: { '5h': { remaining: 1, resetAt: nowMs + 7200000 } } };

  for (const lang of LOCALES_2) {
    assert.equal(usageCore.resolveLang(lang), lang);
    const vals = [
      usageCore.homeRangeLabel('all', lang),
      usageCore.homeRangeLabel('30d', lang),
      usageCore.homeRangeLabel('7d', lang),
      usageCore.formatHomeHour(14, lang),
      usageCore.shortEta(3720000, lang),
      usageCore.shortEta(0, lang),
      usageCore.quotaGroupLabel({}, lang),
      usageCore.fmtResetTime(Math.floor(nowMs / 1000) + 3720, lang, Math.floor(nowMs / 1000)),
      usageCore.fmtResetTime(Math.floor(nowMs / 1000) - 10, lang, Math.floor(nowMs / 1000)),
      usageCore.aggregateUsageRollup(sampleRecs, 'all', 0.01, lang, new Date(nowMs)).funBook,
      usageCore.groupQuotaPace(exhaustGroup, lang, nowMs).label,
      usageCore.groupQuotaPace(exhaustGroup, lang, nowMs).detail,
      usageCore.groupQuotaPace(okGroup, lang, nowMs).label,
      usageCore.groupQuotaPace(okGroup, lang, nowMs).detail,
      usageCore.groupQuotaPace(idleGroup, lang, nowMs).label,
    ];
    for (const v of vals) {
      assert.ok(typeof v === 'string' && v.length > 0, `usage-core empty string for ${lang}`);
      assert.equal(BANNED_RE.test(v), false, `banned word in usage-core (${lang}): ${v}`);
      assert.equal(CJK_RE.test(v), false, `CJK leak in usage-core (${lang}): ${v}`);
    }
  }
  assert.equal(usageCore.homeRangeLabel('all', 'vi'), 'Tất cả');
  assert.notEqual(usageCore.quotaGroupLabel({}, 'vi'), usageCore.quotaGroupLabel({}, 'en'));
  assert.notEqual(usageCore.shortEta(0, 'vi'), usageCore.shortEta(0, 'en'));
  assert.ok(usageCore.shortEta(3720000, 'vi').includes('giờ'), 'vi ETA should use giờ');
  assert.ok(usageCore.aggregateUsageRollup(sampleRecs, 'all', 0.01, 'vi', new Date(nowMs)).funBook.includes('lượng token'));

  const ch12 = cdp.buildHomeStudioChannelExpression({ language: 'vi' }, { noDiskCache: true });
  assert.ok(Buffer.byteLength(ch12, 'utf8') <= 77824, `Ch12 homeStudio exceeded 77,824 B: ${Buffer.byteLength(ch12, 'utf8')}`);
});

// -- P0-4: sidebar-client.js + sidebar-i18n.json + Ch3 vi + en independent switching --
test('P0-4: sidebar-client + sidebar-i18n.json + Ch3 support vi + en independently with 0 CJK leaks', async () => {
  const cdp = require('../cdp.js');
  const dictPath = path.join(ROOT, 'vendor', 'sidebar-studio', 'sidebar-i18n.json');
  const clientSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'sidebar-studio', 'sidebar-client.js'), 'utf8');
  const dict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));

  assert.equal(Object.prototype.hasOwnProperty.call(dict, 'yue'), false, 'no standalone yue in sidebar-i18n.json');
  assert.equal(/content:"[^"]*[\u3400-\u9FFF]/.test(clientSrc), false, 'CLIENT_CSS must not contain hardcoded Chinese content');

  const baseKeys = Object.keys(dict.en).sort();
  assert.ok(baseKeys.length >= 200);
  for (const lang of LOCALES_2) {
    assert.ok(dict[lang], `sidebar-i18n.json missing ${lang}`);
    assert.deepEqual(Object.keys(dict[lang]).sort(), baseKeys, `sidebar-i18n.json key mismatch for ${lang}`);
    const dumped = JSON.stringify(dict[lang]);
    assert.equal(BANNED_RE.test(dumped), false, `banned word in sidebar-i18n.json.${lang}`);
    assert.equal(CJK_RE.test(dumped), false, `CJK leak in sidebar-i18n.json.${lang}`);
  }
  assert.notEqual(dict.vi.newChat, dict.en.newChat, 'vi newChat must be localized');
  assert.notEqual(dict.vi.polTitle, dict.en.polTitle, 'vi polTitle must be localized');

  // Runtime test across vi & en via real Ch3 expression
  const { SIDEBAR_BINDING } = require('../src/config/schema.cjs');
  for (const lang of LOCALES_2) {
    const ch3 = cdp.buildSidebarStudioExpression(null, null, { noDiskCache: true, config: { sidebarStudio: 'on', language: lang } });
    const bytes = Buffer.byteLength(ch3, 'utf8');
    assert.ok(bytes > 20000 && bytes <= 147456, `Ch3 (${lang}) out of budget: ${bytes} B`);
    assert.equal(/setPrefValues?/i.test(ch3), false, `Ch3 (${lang}) must never contain setPrefValue`);

    const doc = makeMiniDoc();
    doc.documentElement.setAttribute('data-ag-cs-style', '1');
    doc.documentElement.setAttribute('data-ag-cs-lang', lang);
    const rootEl = doc.createElement('div');
    rootEl.id = 'root';
    const layoutEl = doc.createElement('div');
    const nativeSb = doc.createElement('aside');
    nativeSb.setAttribute('data-testid', 'conversation-list-sidebar');
    layoutEl.appendChild(nativeSb);
    const mainEl = doc.createElement('main');
    const runningBox = doc.createElement('div');
    runningBox.id = 'antigravity.agentSidePanelInputBox';
    const runningTrig = doc.createElement('button');
    runningTrig.setAttribute('data-testid', 'model-selector-trigger');
    runningBox.appendChild(runningTrig);
    mainEl.appendChild(runningBox);
    layoutEl.appendChild(mainEl);
    rootEl.appendChild(layoutEl);
    doc.body.appendChild(rootEl);

    const snap = {
      schemaVersion: 2,
      storeId: `store-i18n-${lang}`,
      rev: 1,
      activeMode: 'chat',
      currentView: '/',
      navRev: 1,
      draftRev: 1,
      chatDraft: { kind: 'knowledge', folderId: null, sparkProjectId: null },
      chatPolicy: {},
      knowledgeFolders: [],
      sparkProjects: [],
      assignments: {},
      chatSidebar: {
        knowledge: { rootItems: [{ cascadeId: 'chat-1', title: 'Sample Chat', updatedAt: Date.now() }], folders: [] },
        spark: { projects: [] },
        archived: { items: [], totalCount: 0 },
      },
      prefs: {},
    };

    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      MutationObserver: class { observe() {} disconnect() {} },
      performance: { now: () => 0 },
      requestAnimationFrame: (fn) => setTimeout(fn, 0),
      cancelAnimationFrame: clearTimeout,
      document: doc,
      location: { href: 'vscode-file://vscode-app/index.html', protocol: 'vscode-file:', pathname: '/' },
      navigator: { language: lang },
      getComputedStyle: () => ({ position: 'static' }),
      __agPrism: { getState: () => ({ cfg: { sidebarStudio: 'on', language: lang } }) },
      [SIDEBAR_BINDING]: (raw) => {
        const req = JSON.parse(raw);
        setTimeout(() => {
          sandbox.__agPrismSidebarResolve?.(req.id, { ok: true, snapshot: snap, result: {} });
        }, 0);
      },
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(ch3, sandbox);
    await new Promise((r) => setTimeout(r, 45));

    // Verify rendered Chat Home & Sidebar UI text match target locale
    const home = doc.body.querySelector('[data-testid="prism-live-chat-home"]');
    assert.ok(home, `Ch3 (${lang}) must mount Chat Home`);
    const pane = doc.body.querySelector('[data-testid="prism-bipolar-chat-pane"]');
    assert.ok(pane, `Ch3 (${lang}) must mount Chat Pane`);

    const modelBtn = home.querySelectorAll('.ag-prism-ghost-btn').find((b) => b.textContent.includes('Gemini'));
    assert.ok(modelBtn, `Ch3 (${lang}) model button must exist`);
    modelBtn.dispatch('click');
    const pop = doc.body.querySelector('[data-testid="prism-chat-home-model-menu"]');
    assert.ok(pop, `Ch3 (${lang}) model menu must open`);

    const policyBtn = pane.querySelector('[data-testid="prism-sb-policy-btn"]');
    assert.ok(policyBtn, `Ch3 (${lang}) policy button must exist`);
    policyBtn.dispatch('click');
    const modal = doc.body.querySelector('.ag-prism-modal-wide');
    assert.ok(modal, `Ch3 (${lang}) policy modal must open`);

    const renderedText = [pane.textContent, home.textContent, pop.textContent, modal.textContent].join('\n');
    assert.ok(pane.textContent.includes(dict[lang].newChat), `Ch3 (${lang}) pane missing newChat "${dict[lang].newChat}"`);
    assert.ok(pop.textContent.includes(dict[lang].modelsTitle), `Ch3 (${lang}) model menu missing modelsTitle "${dict[lang].modelsTitle}"`);
    assert.ok(pop.textContent.includes(dict[lang].effortTitle), `Ch3 (${lang}) model menu missing effortTitle "${dict[lang].effortTitle}"`);
    assert.ok(modal.textContent.includes(dict[lang].polTitle), `Ch3 (${lang}) modal missing polTitle "${dict[lang].polTitle}"`);
    const styleEl = doc.head.querySelector('#ag-prism-sidebar-studio-css');
    assert.ok(styleEl && styleEl.textContent.includes(JSON.stringify(dict[lang].phAskShort)), `Ch3 (${lang}) CSS var missing localized placeholder`);
    assert.equal(CJK_RE.test(renderedText), false, `Ch3 (${lang}) rendered DOM leaked Chinese:\n${renderedText.slice(0, 300)}`);
    if (lang === 'en') {
      assert.equal(pane.textContent.includes('Chat mới'), false, 'Ch3 (en) must not fall back to vi');
      assert.equal(modal.textContent.includes('Khả năng & Tiện ích Chat'), false, 'Ch3 (en) modal must not fall back to vi');
    }
    sandbox.__agPrismSidebar?.destroy?.();
  }
});

// -- P1-5: periodic-2d-view.js & 3D periodic-picker (consolidated catalog, zero periodic-i18n-9loc.js) --
test('P1-5: periodic-2d-view & 3D periodic-picker support vi + en with 0 CJK', () => {
  const cdp = require('../cdp.js');
  const p2dSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'periodic-picker', 'periodic-2d-view.js'), 'utf8');
  const catalog = require('../vendor/periodic-picker/model-catalog.js');

  // 1) periodic-2d-view.js vi accents & copy (no dead toZhTwElement)
  assert.ok(p2dSrc.includes('Bảng tuần hoàn') && p2dSrc.includes('Mức độ suy nghĩ'), 'periodic-2d-view.js must include Vietnamese copy');
  assert.ok(p2dSrc.includes('Phi kim hoạt động') && p2dSrc.includes('Kim loại chuyển tiếp'), 'periodic-2d-view.js must include Vietnamese element groups');

  // 2) model-catalog.js vi + en + 0 CJK, Ch8 3D fits budget
  const catDump = JSON.stringify({ elements: catalog.ELEMENTS, groups: catalog.GROUPS, catalogVi: catalog.CATALOG_VI });
  assert.equal(BANNED_RE.test(catDump), false, 'banned word in model-catalog.js');
  assert.equal(CJK_RE.test(catDump), false, 'CJK leak in model-catalog.js');
  for (const lang of LOCALES_2) {
    const ch8 = cdp.buildPeriodicPickerExpression({ language: lang, periodicModelPicker: 'keyboard3d' }, { noDiskCache: true });
    assert.ok(Buffer.byteLength(ch8, 'utf8') <= 839680, `Ch8 3D (${lang}) exceeded 839,680 B: ${Buffer.byteLength(ch8, 'utf8')}`);
  }
});

// ── P1-6: Ch14 effort-slider (orch-crystal-panel.js + upstream-client.js) vi + en with 0 CJK ──
test('P1-6: effort-slider supports vi + en with 0 CJK and stays within 144 KiB Ch14 budget', () => {
  const upstreamSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  const ocpSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'orch-crystal-panel.js'), 'utf8');
  const syncSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'model-sync-helper.js'), 'utf8');
  const cdp = require('../cdp.js');

  assert.equal(fs.existsSync(path.join(ROOT, 'vendor', 'effort-slider', 'effort-i18n.js')), false, 'Dead effort-i18n.js must stay removed (B8-6b)');
  for (const [name, src] of [['upstream-client.js', upstreamSrc], ['orch-crystal-panel.js', ocpSrc], ['model-sync-helper.js', syncSrc]]) {
    assert.equal(BANNED_RE.test(src), false, `banned word in ${name}`);
    assert.equal(CJK_RE.test(src), false, `CJK leak in ${name}`);
  }
  assert.ok(ocpSrc.includes('Mức độ suy luận') && ocpSrc.includes('Reasoning Effort'), 'orch-crystal-panel.js must provide vi + en labels');
  assert.ok(upstreamSrc.includes('Rất cao') && upstreamSrc.includes('Extra High'), 'upstream-client.js must provide vi + en xhigh labels');
  const ch14 = cdp.buildEffortSliderChannelExpression({ language: 'vi' }, { noDiskCache: true });
  assert.ok(Buffer.byteLength(ch14, 'utf8') <= 147456, `Ch14 effortSlider exceeded 147,456 B: ${Buffer.byteLength(ch14, 'utf8')}`);
});

// -- Live language switch fingerprint convergence and zero cross-language cache pollution (Ch3 sidebar & Ch8 keyboard3d) --
test('Hot-switch language cfgSig convergence, disk/mem cache isolation, and keyboard3d full-slice invalidation', async () => {
  const cdp = require('../cdp.js');
  const sbSpec = cdp.findChannel('sidebar');
  const ppSpec = cdp.findChannel('periodicPicker');
  assert.ok(sbSpec && ppSpec);

  // 1) cfgSig must vary with language (back-compat with legacy test calls omitting language)
  assert.equal(sbSpec.cfgSig({ sidebarStudio: 'off', language: 'vi' }), 'off');
  assert.equal(sbSpec.cfgSig({ sidebarStudio: 'on' }), 'on');
  assert.equal(ppSpec.cfgSig({ periodicModelPicker: 'off', language: 'vi' }), 'off');
  assert.equal(ppSpec.cfgSig({ periodicModelPicker: 'standard', language: 'vi' }), 'standard');
  assert.equal(ppSpec.cfgSig({ periodicModelPicker: 'keyboard3d' }), 'keyboard3d');

  const sbSigs = new Set();
  const ppSigs = new Set();
  for (const lang of [...LOCALES_2, 'auto']) {
    const sSig = sbSpec.cfgSig({ sidebarStudio: 'on', language: lang });
    const pSig = ppSpec.cfgSig({ periodicModelPicker: 'keyboard3d', language: lang });
    assert.equal(sSig, lang === 'auto' ? 'on' : `on:${lang}`);
    assert.equal(pSig, 'keyboard3d');
    sbSigs.add(sSig);
    ppSigs.add(pSig);
  }
  assert.equal(sbSigs.size, 3, 'sidebar.cfgSig must distinguish vi, en, and auto');
  assert.equal(ppSigs.size, 1, 'periodicPicker.cfgSig (keyboard3d) must stay language-independent so vi<->en avoids 813 KB teardown');

  // 2) Same disk cache path + in-memory cache across consecutive language compilations never cross-pollute
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-i18n-cache-'));
  const cachePath = path.join(tmpDir, 'bundle-cache.json');
  try {
    const sbHashes = new Map();
    const ppHashes = new Map();
    for (const lang of ['vi', 'en', 'vi']) {
      const sbExpr = cdp.buildSidebarStudioExpression(null, null, { cachePath, config: { sidebarStudio: 'on', language: lang } });
      const sbHash = (sbExpr.match(/const sidebarHash = "([^"]+)"/) || [])[1] || '';
      assert.ok(sbHash, `Ch3 (${lang}) must emit sidebarHash`);
      assert.ok(sbExpr.includes(`l:${JSON.stringify(lang)}`) || sbExpr.includes(`l:"${lang}"`), `Ch3 (${lang}) must embed target lang slice`);
      if (sbHashes.has(lang)) {
        assert.equal(sbHash, sbHashes.get(lang), `Ch3 (${lang}) repeat build must stay deterministic`);
      } else {
        for (const [otherLang, otherHash] of sbHashes.entries()) {
          assert.notEqual(sbHash, otherHash, `Ch3 (${lang}) must not collide with cached ${otherLang}`);
        }
        sbHashes.set(lang, sbHash);
      }

      const ppExpr = cdp.buildPeriodicPickerExpression({ language: lang, periodicModelPicker: 'keyboard3d' }, { cachePath });
      const ppHash = (ppExpr.match(/const targetHash = "([^"]+)"/) || [])[1] || '';
      assert.ok(ppHash, `Ch8 3D (${lang}) must emit targetHash`);
      if (ppHashes.has(lang)) {
        assert.equal(ppHash, ppHashes.get(lang), `Ch8 3D (${lang}) repeat build must stay deterministic`);
      } else {
        ppHashes.set(lang, ppHash);
      }
    }
    assert.equal(ppHashes.get('vi'), ppHashes.get('en'), 'Consolidated bilingual Ch8 3D must share a deterministic targetHash across vi and en');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3) E2E runBroadcastConfigRefresh: live language switch with 3D full delivered keeps 3D bundle live (0 redundant 813 KB teardown)
  const stubExpr = cdp.buildPeriodicPickerStubExpression({ periodicModelPicker: 'keyboard3d', language: 'vi' }, { noDiskCache: true });
  const stubHash = (stubExpr.match(/const targetHash = "([^"]+)"/) || [])[1] || 'stubhash';
  const prevSig = computeSpecCfgSig(ppSpec, { periodicModelPicker: 'keyboard3d', language: 'vi' }, stubHash);
  const nextCfg = { ...cdp.DEFAULT_CONFIG, periodicModelPicker: 'keyboard3d', language: 'en', sidebarStudio: 'off', hostLocalization: 'off' };
  const evalCalls = [];
  const entry = {
    session: {
      closed: false,
      evaluate: async (expr) => {
        evalCalls.push(String(expr || ''));
        if (String(expr).includes('__agPrismConfigRefresh')) return { ok: true, refreshed: true };
        return { ok: true, status: 'stub', mode: 'keyboard3d', codeHash: stubHash };
      },
      send: async () => ({ identifier: 'script-1' }),
    },
    periodicPickerMounted: true,
    periodicPickerFullDelivered: true,
    periodicPickerScriptId: 'pp-script-1',
    lastPeriodicPickerSig: prevSig,
    lastPeriodicPickerScriptSig: prevSig,
    channelCircuits: new Map(),
  };
  const fakeCdp = {
    ...cdp,
    readConfig: () => nextCfg,
    buildConfigRefreshExpression: () => '(() => ({ ok: true, refreshed: true, __agPrismConfigRefresh: 1 }))()',
  };
  const exprMap = new Map([['periodicPicker', stubExpr]]);
  const orch = {
    _broadcastPending: false,
    _broadcastRunning: false,
    _broadcastWaiters: [],
    _configSeq: 2,
    injectExpr: '(() => ({ ok: true }))()',
    services: { omniServer: null, stopOmniServer: async () => {} },
    sessionRegistry: {
      sessions: new Map([['t1', entry]]),
      runExclusive: async (_e, fn) => fn(),
    },
    swarmManager: {
      syncSwarmSessionsForConfig: async () => {},
      syncIsolatedHostI18n: async () => ({ ok: true }),
    },
    getCdp: () => fakeCdp,
    getRegisteredChannel: (id) => cdp.findChannel(id),
    isChannelEnabled: (spec) => spec.id === 'periodicPicker',
    hasChannelFile: (spec) => spec.id === 'periodicPicker',
    ensureOmniServer: async () => null,
    ensureSidebarService: async () => null,
    getChannelExpr: (id) => exprMap.get(id) || '',
    setChannelExpr: (id, v) => { exprMap.set(id, v); return v; },
    buildChannelExpr: (spec) => (spec.id === 'periodicPicker' ? stubExpr : ''),
    getChannelExprHash: (_spec, expr) => (String(expr).match(/const targetHash = "([^"]+)"/) || [])[1] || '',
    getChannelCfgSig: (spec, cfg, expr) => computeSpecCfgSig(spec, cfg, (String(expr).match(/const targetHash = "([^"]+)"/) || [])[1] || ''),
    getChannelCleanupExpression: (spec) => (spec.id === 'periodicPicker' ? cdp.PERIODIC_PICKER_REMOVE_EXPRESSION : ''),
    invokeRebuildBundle: () => {},
  };

  await runBroadcastConfigRefresh(orch);

  assert.equal(entry.periodicPickerFullDelivered, true, 'Hot-switching vi<->en in keyboard3d must keep periodicPickerFullDelivered=true without 813 KB teardown');
  assert.equal(entry.lastPeriodicPickerSig, `keyboard3d:${stubHash}`, 'lastPeriodicPickerSig must stay language-independent across vi<->en');
  assert.equal(
    evalCalls.some((s) => s.includes('__agPeriodicFullLoaded') && s.includes("status: 'off'")),
    false,
    'Must NOT evaluate Ch8 full cleanup on vi<->en language switch because keyboard3d bundle is bilingual'
  );
  assert.equal(
    evalCalls.some((s) => s.includes('__agPrismPeriodicStub')),
    false,
    'Must NOT re-evaluate Ch8 stub on vi<->en language switch when keyboard3d is already live'
  );
});
