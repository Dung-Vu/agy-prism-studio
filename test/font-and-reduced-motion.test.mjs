// Issue #101 (in-page ignore OS prefers-reduced-motion toggle) & beta.4 settings extension end-to-end tests
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createSettingsMiniDom } from './helpers/mini-dom.mjs';
import { collectNativePluginEntries } from '../scripts/build-common.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const cdp = require(path.join(ROOT, 'cdp.js'));
const rmGuard = require(path.join(ROOT, 'src', 'runtime', 'reduced-motion-guard.js'));
const i18nExt = require(path.join(ROOT, 'src', 'runtime', 'i18n-ext-beta4.js'));
const settingsExt = require(path.join(ROOT, 'src', 'runtime', 'settings-ext-beta4.js'));
const settingsPanel = require(path.join(ROOT, 'settings-panel.js'));
const i18nLocales = require(path.join(ROOT, 'i18n-locales.js'));
const i18nCore = require(path.join(ROOT, 'i18n-core.js'));
const motionEngine = require(path.join(ROOT, 'motion-engine.js'));
const pulseVialBridge = require(path.join(ROOT, 'pulse-vial-bridge.js'));

const CANONICAL_LOCALES = ['vi', 'en'];
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const FORBIDDEN_TERM_RE = /\u516b\u65b9\u65c5\u4eba|octopath/i;

function createFakeDom(initialHtmlAttrs = {}) {
  const mkNode = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const kids = [];
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      value: '',
      hidden: false,
      style: {
        setProperty(k, v) { this[k] = String(v); },
        removeProperty(k) { delete this[k]; },
      },
      dataset: {},
      children: kids,
      parentNode: null,
      parentElement: null,
      get firstChild() { return kids[0] || null; },
      get nextSibling() {
        const p = this.parentNode;
        if (!p) return null;
        const idx = p.children.indexOf(this);
        return idx >= 0 ? p.children[idx + 1] || null : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') el.id = String(v);
        if (k === 'hidden') el.hidden = true;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'hidden') el.hidden = false;
      },
      appendChild(c) {
        if (c.parentNode && c.parentNode !== el) c.remove();
        c.parentNode = el;
        c.parentElement = el;
        kids.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentNode) c.remove();
        const idx = kids.indexOf(ref);
        c.parentNode = el;
        c.parentElement = el;
        if (idx < 0) kids.push(c);
        else kids.splice(idx, 0, c);
        return c;
      },
      removeChild(c) {
        const idx = kids.indexOf(c);
        if (idx >= 0) kids.splice(idx, 1);
        c.parentNode = null;
        c.parentElement = null;
        return c;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatchEvent(ev) {
        for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev);
        return true;
      },
      querySelectorAll(sel) {
        const parts = String(sel || '').split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            const hit = parts.some((p) => {
              if (p.startsWith('#')) return ch.id === p.slice(1);
              if (p.startsWith('[') && p.endsWith(']')) {
                const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(p);
                return Boolean(m && (m[2] !== undefined ? ch.getAttribute(m[1]) === m[2] : ch.hasAttribute(m[1])));
              }
              return false;
            });
            if (hit) out.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    };
    return el;
  };

  const html = mkNode('html');
  const head = mkNode('head');
  const body = mkNode('body');
  for (const [k, v] of Object.entries(initialHtmlAttrs)) html.setAttribute(k, v);
  html.appendChild(head);
  html.appendChild(body);
  const docListeners = new Map();
  const doc = {
    documentElement: html,
    head,
    body,
    createElement: (t) => mkNode(t),
    getElementById: (id) => html.querySelector('#' + id),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(t, fn) {
      if (!docListeners.has(t)) docListeners.set(t, new Set());
      docListeners.get(t).add(fn);
    },
    dispatchEvent(ev) {
      for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev);
      return true;
    },
  };
  return { doc, html, head, body };
}

test('Issue #101 Schema contract: ignoreReducedMotion defaults/validators, retired font overrides absent, and native host fonts preserved', () => {
  assert.equal(cdp.DEFAULT_CONFIG.ignoreReducedMotion, false);
  assert.equal(cdp.DEFAULT_CONFIG.chatFont, undefined);
  assert.equal(cdp.DEFAULT_CONFIG.chatFontCustom, undefined);
  assert.equal(cdp.DEFAULT_CONFIG.codeFont, undefined);
  assert.equal(cdp.DEFAULT_CONFIG.codeFontCustom, undefined);

  assert.equal(cdp.VALIDATORS.ignoreReducedMotion, 'boolean');
  assert.equal(cdp.validateConfigEntry('ignoreReducedMotion', true), true);
  assert.equal(cdp.validateConfigEntry('ignoreReducedMotion', false), true);
  assert.equal(cdp.validateConfigEntry('chatFont', 'noto-sans'), false);
  assert.equal(cdp.validateConfigEntry('codeFont', 'custom'), false);

  const exampleCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  assert.equal(exampleCfg.ignoreReducedMotion, false);
  assert.equal('chatFont' in exampleCfg, false);
  assert.equal('codeFont' in exampleCfg, false);

  // Issue #200 + native host font preservation: style.css must never force font-family !important onto code blocks or .xterm
  const mainCssText = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.equal(mainCssText.includes('data-ag-cs-code-font'), false, 'style.css must not include retired codeFont override rules');
  for (const line of mainCssText.split('\n').filter((l) => l.includes('font-family:') && l.includes('!important'))) {
    assert.equal(/\.xterm(?:-rows)?\b/.test(line), false, `Issue #200: style.css font-family !important rule must not target .xterm/.xterm-rows: ${line}`);
  }
  assert.ok(mainCssText.includes('.monaco-editor .view-lines,[data-testid="background-task-command"]'), 'style.css must preserve code block & Monaco ligature/tab-size rule');
});

test('Issue #101 in-page ignoreReducedMotion honors motionLevel="off" top priority, dispatches live event, and syncs across runtime modules with 0 Emulation.*', () => {
  const { doc, html } = createFakeDom({ 'data-ag-cs-motion': 'ultra' });
  const winEvents = [];
  const win = {
    document: doc,
    matchMedia: () => ({ matches: true }),
    dispatchEvent(ev) { winEvents.push(ev); return true; },
  };
  doc.defaultView = win;

  // 1) Default (ignoreReducedMotion=false): honors system prefers-reduced-motion: reduce
  assert.equal(rmGuard.isReducedMotion(doc, win), true);

  // 2) Enable ignoreReducedMotion=true: ignores system prefers-reduced-motion and fires ag-prism-rm-change
  rmGuard.applyIgnoreReducedMotion(true, doc, win);
  assert.equal(html.getAttribute('data-ag-cs-ignore-rm'), '1');
  assert.equal(rmGuard.isReducedMotion(doc, win), false);
  assert.equal(winEvents.length, 1);
  assert.equal(winEvents[0].type, 'ag-prism-rm-change');
  assert.equal(winEvents[0].detail.ignoreReducedMotion, true);
  assert.equal(winEvents[0].detail.reduced, false);

  // 3) motionLevel === 'off' ALWAYS takes highest precedence even when ignoreReducedMotion=true!
  html.setAttribute('data-ag-cs-motion', 'off');
  assert.equal(rmGuard.isReducedMotion(doc, win), true, 'motionLevel="off" must override ignoreReducedMotion=true');

  // 4) Switch back to standard -> resumes ignoring system reduced motion
  html.setAttribute('data-ag-cs-motion', 'standard');
  assert.equal(rmGuard.isReducedMotion(doc, win), false);

  // 5) Toggle off -> removes attribute and respects system again
  rmGuard.applyIgnoreReducedMotion(false, doc, win);
  assert.equal(html.hasAttribute('data-ag-cs-ignore-rm'), false);
  assert.equal(rmGuard.isReducedMotion(doc, win), true);
  assert.equal(winEvents.length, 2);

  // 6) motion-engine.js obeys data-ag-cs-ignore-rm & motion=off priority
  const prevDoc = globalThis.document;
  const prevMatch = globalThis.matchMedia;
  const prevGuard = globalThis.__agPrismReducedMotion;
  globalThis.document = doc;
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.__agPrismReducedMotion = rmGuard.isReducedMotion;
  try {
    html.setAttribute('data-ag-cs-motion', 'ultra');
    assert.equal(motionEngine.getMotionTier(), 'off');
    rmGuard.applyIgnoreReducedMotion(true, doc, win);
    assert.equal(motionEngine.getMotionTier(), 'ultra');
    html.setAttribute('data-ag-cs-motion', 'off');
    assert.equal(motionEngine.getMotionTier(), 'off');
  } finally {
    globalThis.document = prevDoc;
    globalThis.matchMedia = prevMatch;
    if (prevGuard === undefined) delete globalThis.__agPrismReducedMotion;
    else globalThis.__agPrismReducedMotion = prevGuard;
  }

  // 7) pulse-vial-bridge.js obeys __agPrismReducedMotion & data-ag-cs-ignore-rm
  const pvWin = {
    document: doc,
    matchMedia: () => ({ matches: true }),
    __agPrismReducedMotion: () => rmGuard.isReducedMotion(doc, pvWin),
    addEventListener() {},
    removeEventListener() {},
  };
  html.setAttribute('data-ag-cs-motion', 'ultra');
  html.removeAttribute('data-ag-cs-ignore-rm');
  const pvInst = pulseVialBridge.mountPulseVialBridge({ win: pvWin, doc, autoPoll: false, allowMultiple: true });
  assert.equal(pvInst.getDebugState().motionTier, 'off');
  html.setAttribute('data-ag-cs-ignore-rm', '1');
  assert.equal(pvInst.getDebugState().motionTier, 'ultra');
  html.setAttribute('data-ag-cs-motion', 'off');
  assert.equal(pvInst.getDebugState().motionTier, 'off');
  pvInst.destroy();

  // 8) Verify style.css @media (prefers-reduced-motion:reduce) has :root:not([data-ag-cs-ignore-rm="1"]) guard
  const cssText = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.ok(
    cssText.includes('@media (prefers-reduced-motion:reduce){:root:not([data-ag-cs-ignore-rm="1"]){'),
    'style.css prefers-reduced-motion block must be guarded by :root:not([data-ag-cs-ignore-rm="1"])'
  );

  // 9) Zero CDP Emulation.* references across src/runtime/
  for (const name of ['reduced-motion-guard.js', 'i18n-ext-beta4.js', 'settings-ext-beta4.js']) {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'runtime', name), 'utf8');
    assert.equal(/Emulation\./i.test(src), false, `${name} must never reference CDP Emulation.*`);
    assert.equal(/innerHTML|outerHTML|insertAdjacentHTML/.test(src), false, `${name} must have 0 HTML sink usage`);
    assert.equal(FORBIDDEN_TERM_RE.test(src), false, `${name} must contain 0 forbidden terms`);
  }
});

test('vi + en i18n-ext-beta4 completeness: 0 CJK leakage in vi/en, 0 yue, 0 forbidden terms', () => {
  assert.deepEqual([...i18nExt.LOCALES], CANONICAL_LOCALES);
  const keys = Object.keys(i18nExt.TABLE);
  assert.ok(keys.length >= 16);

  for (const k of keys) {
    assert.equal(i18nExt.TABLE[k].length, CANONICAL_LOCALES.length, `Key ${k} must have exactly 2 locale entries [vi, en]`);
  }

  for (const loc of CANONICAL_LOCALES) {
    const dict = i18nExt.getStrings(loc);
    for (const k of keys) {
      assert.ok(typeof dict[k] === 'string' && dict[k].trim().length > 0, `i18n-ext-beta4[${loc}].${k} must be non-empty`);
      assert.equal(FORBIDDEN_TERM_RE.test(dict[k]), false, `Forbidden term in ${loc}.${k}`);
      assert.equal(CJK_RE.test(dict[k]), false, `CJK char leaked into ${loc}.${k}: "${dict[k]}"`);
    }
  }
  assert.equal(i18nExt.normalizeLocale('vi-VN'), 'vi');
  assert.equal(i18nExt.normalizeLocale('yue'), 'en');
  assert.equal(i18nExt.normalizeLocale('tr-TR'), 'en');
});

test('Settings beta.4 extension & Prism Dock mount ignoreReducedMotion cleanly without retired font controls and switch language live', async () => {
  const { doc } = createSettingsMiniDom();
  const state = {
    ...cdp.DEFAULT_CONFIG,
    language: 'vi',
    ignoreReducedMotion: false,
  };
  const savedCalls = [];

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevI18nExt = globalThis.__agPrismI18nExtBeta4;
  const prevSetExt = globalThis.__agPrismSettingsExtBeta4;
  const prevApplyRm = globalThis.__agPrismApplyIgnoreReducedMotion;

  const fakeWin = {
    document: doc,
    matchMedia: () => ({ matches: true }),
    __agPrismApplyIgnoreReducedMotion: (flag) => rmGuard.applyIgnoreReducedMotion(flag, doc, fakeWin),
  };
  doc.defaultView = fakeWin;
  globalThis.document = doc;
  globalThis.window = fakeWin;
  globalThis.__agPrismI18nExtBeta4 = i18nExt;
  globalThis.__agPrismSettingsExtBeta4 = settingsExt;
  globalThis.__agPrismApplyIgnoreReducedMotion = fakeWin.__agPrismApplyIgnoreReducedMotion;

  try {
    // Prepare lightweight host section with motion group anchor for settingsExt.sync()
    const sec = doc.createElement('section');
    sec.id = 'ag-cs-settings-sec';
    sec.setAttribute('data-body-built', '1');
    const motionGrp = doc.createElement('div');
    motionGrp.setAttribute('data-ag-cs-group', 'motion');
    const motionRow = doc.createElement('div');
    motionRow.setAttribute('data-ag-cs-row', 'motionLevel');
    motionGrp.appendChild(motionRow);
    sec.appendChild(motionGrp);
    doc.body.appendChild(sec);

    const runExtSync = () => settingsExt.sync(sec, {
      doc,
      win: fakeWin,
      lang: state.language,
      ui: i18nLocales.getUiStrings(state.language),
      effVal: (k) => state[k],
      saveSetting: (k, v) => { state[k] = v; savedCalls.push([k, v]); },
      saveSettingsBatch: (patch) => { Object.assign(state, patch); savedCalls.push(['batch', { ...patch }]); },
      runGuardedMut: (fn) => fn(),
    });

    runExtSync();

    // 1) ignoreReducedMotion row exists and toggles live + persists
    const rmRow = sec.querySelector('[data-ag-cs-row="ignoreReducedMotion"]');
    assert.ok(rmRow, 'ignoreReducedMotion row must mount in motion group');
    const rmOnBtn = rmRow.querySelector('button[data-ag-cs-ext-role="on"]');
    assert.ok(rmOnBtn);
    rmOnBtn.click();
    assert.equal(state.ignoreReducedMotion, true);
    assert.equal(doc.documentElement.getAttribute('data-ag-cs-ignore-rm'), '1');

    // 2) Retired chatFont & codeFont controls must stay absent in both settingsExt & Prism Dock
    assert.equal(sec.querySelector('[data-ag-cs-row="chatFont"]'), null, 'Retired chatFont row must not mount');
    assert.equal(sec.querySelector('[data-ag-cs-row="codeFont"]'), null, 'Retired codeFont row must not mount');
    const dockAppSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-appearance.js'), 'utf8');
    assert.ok(dockAppSrc.includes('ignoreReducedMotion'), 'Prism Dock appearance tab must expose ignoreReducedMotion');
    assert.equal(/\b(?:chatFont|codeFont|uiFont|terminalFont)\b/.test(dockAppSrc), false, 'Prism Dock appearance tab must omit retired font controls');

    // 3) Live in-place language switch updates extension labels cleanly (without remounting DOM)
    state.language = 'en';
    runExtSync();
    assert.equal(
      sec.querySelector('[data-ag-cs-row="ignoreReducedMotion"]').querySelector('[data-k="t"]').textContent,
      'Ignore System Reduced Motion'
    );
    assert.ok(savedCalls.length >= 1);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    if (prevI18nExt === undefined) delete globalThis.__agPrismI18nExtBeta4; else globalThis.__agPrismI18nExtBeta4 = prevI18nExt;
    if (prevSetExt === undefined) delete globalThis.__agPrismSettingsExtBeta4; else globalThis.__agPrismSettingsExtBeta4 = prevSetExt;
    if (prevApplyRm === undefined) delete globalThis.__agPrismApplyIgnoreReducedMotion; else globalThis.__agPrismApplyIgnoreReducedMotion = prevApplyRm;
  }
});

test('Ch1 / Ch9 / configRefresh budgets, live incremental refresh, full teardown, and packaging coverage', () => {
  // 1) Budgets
  const ch1AutoBytes = Buffer.byteLength(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'auto' }, { noDiskCache: true }), 'utf8');
  assert.ok(ch1AutoBytes < 310000, `Ch1 auto (${ch1AutoBytes} B) must stay < 310,000 B`);
  const ch9Expr = cdp.buildSettingsChannelExpression(null, { noDiskCache: true });
  const ch9Bytes = Buffer.byteLength(ch9Expr, 'utf8');
  assert.ok(ch9Bytes <= 8192, `Ch9 lean settings bridge (${ch9Bytes} B) must stay <= 8,192 B`);
  assert.ok(ch9Expr.includes('__agPrismSettingsPanel') && ch9Expr.includes('ag-prism-settings-bridge-css'));
  const ch20Expr = cdp.buildPrismDockExpression(cdp.DEFAULT_CONFIG, { noDiskCache: true });
  assert.ok(ch20Expr.includes('ignoreReducedMotion'), 'Ch20 Prism Dock must carry ignoreReducedMotion control');

  const refreshExpr = cdp.buildConfigRefreshExpression({
    ignoreReducedMotion: true,
  });
  const refreshBytes = Buffer.byteLength(refreshExpr, 'utf8');
  assert.ok(refreshBytes < 4096, `configRefresh (${refreshBytes} B) must stay < 4,096 B`);

  // 2) Live incremental configRefresh execution applies ignoreReducedMotion
  const { doc, html } = createFakeDom({ 'data-ag-cs-style': '1' });
  const applied = { rm: null };
  const codeHash = cdp.buildConfigRefreshExpression({ palette: 'warm' }).match(/"codeHash":"([^"]+)"/)?.[1] || '';
  const refSandbox = {
    document: doc,
    window: null,
    globalThis: null,
    navigator: { language: 'en' },
  };
  refSandbox.window = {
    __agPrism: {
      version: cdp.PLUGIN_VERSION,
      codeHash,
      refreshConfig(next) { this._cfg = next; return true; },
      getState() { return { cfg: this._cfg }; },
    },
    __agPrismApplyIgnoreReducedMotion: (v) => { applied.rm = v; rmGuard.applyIgnoreReducedMotion(v, doc, refSandbox.window); },
  };
  refSandbox.globalThis = refSandbox.window;
  const refRes = vm.runInNewContext(refreshExpr, refSandbox);
  assert.equal(refRes.refreshed, true);
  assert.equal(applied.rm, true);
  assert.equal(html.getAttribute('data-ag-cs-ignore-rm'), '1');

  // 3) Full REMOVE_EXPRESSION teardown removes all globals and root attributes
  const remWin = {
    document: doc,
    __agPrismReducedMotion: rmGuard.isReducedMotion,
    __agPrismApplyIgnoreReducedMotion: rmGuard.applyIgnoreReducedMotion,
    __agPrismReducedMotionGuard: rmGuard,
    __agPrismI18nExtBeta4: i18nExt,
    __agPrismSettingsExtBeta4: settingsExt,
  };
  remWin.window = remWin;
  remWin.globalThis = remWin;
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, remWin);
  assert.equal(html.hasAttribute('data-ag-cs-ignore-rm'), false);
  for (const k of [
    '__agPrismReducedMotion',
    '__agPrismApplyIgnoreReducedMotion',
    '__agPrismReducedMotionGuard',
    '__agPrismI18nExtBeta4',
    '__agPrismSettingsExtBeta4',
  ]) {
    assert.equal(remWin[k], undefined, `REMOVE_EXPRESSION must clean global ${k}`);
  }

  // 4) Packaging automatically includes active src/runtime/*.js modules and excludes retired font-customizer.js
  const nativeEntries = new Set(collectNativePluginEntries().map((e) => e.name));
  for (const f of [
    'native-plugin/src/runtime/reduced-motion-guard.js',
    'native-plugin/src/runtime/i18n-ext-beta4.js',
    'native-plugin/src/runtime/settings-ext-beta4.js',
  ]) {
    assert.ok(nativeEntries.has(f), `Packaging missing ${f}`);
  }
  assert.equal(nativeEntries.has('native-plugin/src/runtime/font-customizer.js'), false, 'Retired font-customizer.js must not be packaged');
});
