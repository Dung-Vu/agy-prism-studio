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

// -- P0-1: host-i18n-runtime.js vi/en 0 CJK injection and cross-TextNode rewrite guards --
test('P0-1: host-i18n-runtime.js injects 0 Chinese into vi locale with Type/Also-includes localization', () => {
  const revSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'reverse-patterns.js'), 'utf8');
  const rtSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'host-i18n-runtime.js'), 'utf8');
  const viDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  const runForLocale = (locale, dict) => {
    const doc = makeMiniDoc();
    // Case 1: plan-command-fyi-alert (matches real DOM <span>Type <code>/plan</code> to plan</span>)
    const alertDiv = doc.createElement('div');
    alertDiv.setAttribute('data-testid', 'plan-command-fyi-alert');
    const pAlert = doc.createElement('span');
    pAlert.appendChild(doc.createTextNode('Type'));
    const codeSpan = doc.createElement('code');
    codeSpan.appendChild(doc.createTextNode('/plan'));
    pAlert.appendChild(codeSpan);
    pAlert.appendChild(doc.createTextNode(' to plan'));
    alertDiv.appendChild(pAlert);
    doc.body.appendChild(alertDiv);

    // Case 2: Also includes ... when working in this project.
    const incDiv = doc.createElement('div');
    incDiv.appendChild(doc.createTextNode('Also includes'));
    const chip = doc.createElement('span');
    chip.appendChild(doc.createTextNode('AGENTS.md'));
    incDiv.appendChild(chip);
    incDiv.appendChild(doc.createTextNode('when working in this project.'));
    doc.body.appendChild(incDiv);

    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      document: doc,
      Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
      NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
      MutationObserver: class { observe() {} disconnect() {} },
      performance: { now: () => 0 },
      requestAnimationFrame: (fn) => setTimeout(fn, 0),
      cancelAnimationFrame: clearTimeout,
      location: { href: 'vscode-file://vscode-app/index.html', protocol: 'vscode-file:' },
      navigator: { language: locale },
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(revSrc, sandbox);
    vm.runInNewContext(rtSrc, sandbox);
    const factory = sandbox.__agPrismHostI18nFactory;
    assert.equal(typeof factory.mountHostI18n, 'function');
    const inst = factory.mountHostI18n({ window: sandbox, document: doc, dict, mode: 'on', locale });
    const out = { alertText: alertDiv.textContent, incText: incDiv.textContent };
    inst.destroy();
    return out;
  };

  const viOut = runForLocale('vi', viDict);
  assert.equal(CJK_RE.test(viOut.alertText), false, `vi plan-command-fyi-alert leaked Chinese: ${viOut.alertText}`);
  assert.equal(CJK_RE.test(viOut.incText), false, `vi Also-includes leaked Chinese: ${viOut.incText}`);
  assert.ok(viOut.alertText.includes('Nhập'), `vi alert should translate Type -> Nhập, got: ${viOut.alertText}`);
  assert.ok(viOut.incText.includes('Cũng bao gồm') && viOut.incText.includes('khi làm việc trong dự án này.'), `vi sandwich rewrite missing, got: ${viOut.incText}`);
});

// -- P0-2: settings-panel.js STORAGE_WB_UI vi + en completeness --
test('P0-2: settings-panel.js STORAGE_WB_UI supports vi + en with 0 CJK', () => {
  const src = fs.readFileSync(path.join(ROOT, 'settings-panel.js'), 'utf8');
  const m = src.match(/const STORAGE_WB_UI = O\.freeze\(\{[\s\S]*?\n  \}\);\s*\n\s*const getStorageWbUi = [\s\S]*?\n  \};/);
  assert.ok(m, 'STORAGE_WB_UI and getStorageWbUi must exist in settings-panel.js');
  const ctx = { O: Object };
  vm.runInNewContext(`${m[0]}\nthis.STORAGE_WB_UI = STORAGE_WB_UI; this.getStorageWbUi = getStorageWbUi;`, ctx);
  const ui = ctx.STORAGE_WB_UI;
  assert.equal(Object.prototype.hasOwnProperty.call(ui, 'yue'), false, 'no standalone yue in STORAGE_WB_UI');
  const baseKeys = Object.keys(ui.en).sort();
  assert.ok(baseKeys.length >= 10);
  for (const lang of LOCALES_2) {
    assert.ok(ui[lang], `STORAGE_WB_UI missing ${lang}`);
    assert.deepEqual(Object.keys(ui[lang]).sort(), baseKeys, `STORAGE_WB_UI keys mismatch for ${lang}`);
    const dumped = JSON.stringify(ui[lang]);
    assert.equal(BANNED_RE.test(dumped), false, `banned word in STORAGE_WB_UI.${lang}`);
    assert.equal(CJK_RE.test(dumped), false, `CJK leak in STORAGE_WB_UI.${lang}: ${dumped}`);
    assert.strictEqual(ctx.getStorageWbUi(lang), ui[lang], `getStorageWbUi(${lang}) must resolve to ui[${lang}]`);
  }
  assert.notEqual(ui.vi.summary, ui.en.summary, 'vi STORAGE_WB_UI.summary must be localized Vietnamese');
  assert.ok(ui.vi.summary.includes('lưu trữ'), 'vi STORAGE_WB_UI.summary should be Vietnamese');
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
  assert.ok(Buffer.byteLength(ch12, 'utf8') <= 57344, `Ch12 homeStudio exceeded 57,344 B: ${Buffer.byteLength(ch12, 'utf8')}`);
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

// ── P1-5: periodic-2d-view.js & periodic-picker.js + periodic-i18n-9loc.js ──
test('P1-5: periodic-2d-view & 3D periodic-picker support vi + en with 0 CJK', () => {
  const cdp = require('../cdp.js');
  const p2dSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'periodic-picker', 'periodic-2d-view.js'), 'utf8');
  const i18n9 = require('../vendor/periodic-picker/periodic-i18n-9loc.js');

  // 1) periodic-2d-view.js vi accents & copy
  assert.ok(p2dSrc.includes('Bảng tuần hoàn') && p2dSrc.includes('Mức độ suy nghĩ'), 'periodic-2d-view.js must include Vietnamese copy');
  assert.ok(p2dSrc.includes('Phi kim hoạt động') && p2dSrc.includes('Kim loại chuyển tiếp'), 'periodic-2d-view.js must include Vietnamese element groups');

  // 2) periodic-i18n-9loc.js vi + en + 0 CJK
  assert.equal(Object.prototype.hasOwnProperty.call(i18n9.PACKS, 'yue'), false);
  for (const lang of LOCALES_2) {
    const pk = i18n9.getPack(lang);
    assert.ok(pk && pk.groups && pk.eff && pk.elTag && pk.elLore && pk.elScenes && pk.auxTag && pk.auxScenes, `missing pack fields for ${lang}`);
    const dumped = JSON.stringify(pk);
    assert.equal(BANNED_RE.test(dumped), false, `banned word in periodic-i18n-9loc.${lang}`);
    assert.equal(CJK_RE.test(dumped), false, `CJK leak in periodic-i18n-9loc.${lang}`);
    // Verify sliceRuntimeScript works and Ch8 3D fits budget
    const sliceJs = i18n9.sliceRuntimeScript(lang);
    const sb = {};
    sb.globalThis = sb;
    sb.window = sb;
    vm.runInNewContext(sliceJs, sb);
    assert.ok(sb.__agPeriodicI18n9Loc && typeof sb.__agPeriodicI18n9Loc.getPack === 'function');
    const ch8 = cdp.buildPeriodicPickerExpression({ language: lang, periodicModelPicker: 'keyboard3d' }, { noDiskCache: true });
    assert.ok(Buffer.byteLength(ch8, 'utf8') <= 839680, `Ch8 3D (${lang}) exceeded 839,680 B: ${Buffer.byteLength(ch8, 'utf8')}`);
  }
});

// ── P1-6: effort-slider/effort-i18n.js & upstream-client.js vi + en ──
test('P1-6: effort-slider supports vi + en in settings panel with 0 CJK', () => {
  const effortI18n = require('../vendor/effort-slider/effort-i18n.js');
  const upstreamSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  const cdp = require('../cdp.js');

  const table = effortI18n.EFFORT_SETTINGS_I18N;
  assert.ok(table && typeof table === 'object');
  assert.equal(Object.prototype.hasOwnProperty.call(table, 'yue'), false);
  const baseKeys = Object.keys(table.en).sort();
  assert.ok(baseKeys.length >= 16);
  for (const lang of LOCALES_2) {
    const pk = effortI18n.getPack(lang);
    assert.ok(pk, `effort-i18n missing ${lang}`);
    assert.deepEqual(Object.keys(pk).sort(), baseKeys, `effort-i18n key mismatch for ${lang}`);
    const dumped = JSON.stringify(pk);
    assert.equal(BANNED_RE.test(dumped), false, `banned word in effort-i18n.${lang}`);
    assert.equal(CJK_RE.test(dumped), false, `CJK leak in effort-i18n.${lang}`);
  }
  assert.notEqual(table.vi.closeBtn, table.en.closeBtn, 'vi effort-i18n.closeBtn must be localized');
  assert.notEqual(table.vi.resetBtn, table.en.resetBtn, 'vi effort-i18n.resetBtn must be localized');
  assert.notEqual(table.vi.motionLbl, table.en.motionLbl, 'vi effort-i18n.motionLbl must be localized');
  const ch14 = cdp.buildEffortSliderChannelExpression({ language: 'vi' }, { noDiskCache: true });
  assert.ok(Buffer.byteLength(ch14, 'utf8') <= 131072, `Ch14 effortSlider exceeded 131,072 B: ${Buffer.byteLength(ch14, 'utf8')}`);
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
    assert.equal(pSig, lang === 'auto' ? 'keyboard3d' : `keyboard3d:${lang}`);
    sbSigs.add(sSig);
    ppSigs.add(pSig);
  }
  assert.equal(sbSigs.size, 3, 'sidebar.cfgSig must distinguish vi, en, and auto');
  assert.equal(ppSigs.size, 3, 'periodicPicker.cfgSig (keyboard3d) must distinguish vi, en, and auto');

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
        for (const [otherLang, otherHash] of ppHashes.entries()) {
          assert.notEqual(ppHash, otherHash, `Ch8 3D (${lang}) must not collide with cached ${otherLang}`);
        }
        ppHashes.set(lang, ppHash);
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3) E2E runBroadcastConfigRefresh: live language switch with 3D full delivered must tear down full, reset periodicPickerFullDelivered, and remount stub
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

  assert.equal(entry.periodicPickerFullDelivered, false, 'Hot-switching language in keyboard3d must reset periodicPickerFullDelivered');
  assert.equal(entry.lastPeriodicPickerSig, `keyboard3d:en:${stubHash}`, 'lastPeriodicPickerSig must update to new language en');
  const cleanupCallIdx = evalCalls.findIndex((s) => s.includes('__agPeriodicFullLoaded') && s.includes('__agPeriodicI18n9Loc') && s.includes("status: 'off'"));
  const stubReevalIdx = evalCalls.findIndex((s, i) => i > cleanupCallIdx && s.includes('__agPrismPeriodicStub'));
  assert.ok(cleanupCallIdx >= 0, 'Must evaluate Ch8 full cleanup expression before re-arming stub on 3D language hot-switch');
  assert.ok(stubReevalIdx > cleanupCallIdx, 'Must re-evaluate stub after cleaning up old-locale 3D full bundle');
});
