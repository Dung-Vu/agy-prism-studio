import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cdp = require('../cdp.js');
const i18nCore = require('../i18n-core.js');
const i18nLocales = require('../i18n-locales.js');
const settingsPanel = require('../settings-panel.js');
const { PrismDaemon } = await import('../sidecars/daemon/main.mjs');

function createMockDomEnv(initialTheme = 'dark') {
  const storeMap = new Map([['ag-prism:settings-open', '1']]);
  const storage = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v)),
    removeItem: (k) => storeMap.delete(k),
  };

  function matchesSimple(el, rawSel) {
    const sel = rawSel.trim();
    if (!sel) return false;
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    let rest = sel;
    let tagPart = '';
    const tagMatch = rest.match(/^[a-zA-Z0-9-]+/);
    if (tagMatch) {
      tagPart = tagMatch[0].toUpperCase();
      rest = rest.slice(tagMatch[0].length);
    }
    if (tagPart && el.tagName !== tagPart) return false;
    const clsMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    for (const m of clsMatches) {
      if (!el.classList.contains(m[1])) return false;
    }
    const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
    for (const m of attrMatches) {
      const k = m[1];
      const v = m[2];
      if (!el._attrs.has(k)) return false;
      if (v !== undefined && el._attrs.get(k) !== v) return false;
    }
    return true;
  }

  function matchesChain(el, selectorList) {
    const groups = selectorList.split(',').map((s) => s.trim()).filter(Boolean);
    return groups.some((chain) => {
      const parts = chain.split(/\s+/);
      let cur = el;
      for (let i = parts.length - 1; i >= 0; i--) {
        if (!cur) return false;
        if (i === parts.length - 1) {
          if (!matchesSimple(cur, parts[i])) return false;
          cur = cur.parentElement;
        } else {
          while (cur && !matchesSimple(cur, parts[i])) cur = cur.parentElement;
          if (!cur) return false;
          cur = cur.parentElement;
        }
      }
      return true;
    });
  }

  function makeElement(tag, ownerDoc) {
    const clsSet = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      ownerDocument: ownerDoc,
      id: '',
      _className: '',
      _text: '',
      innerHTML: '',
      hidden: false,
      disabled: false,
      value: '',
      files: null,
      style: {},
      children: [],
      parentElement: null,
      parentNode: null,
      _attrs: attrs,
      get isConnected() {
        let p = el;
        while (p) {
          if (p === ownerDoc.documentElement) return true;
          p = p.parentElement;
        }
        return false;
      },
      get className() {
        return el._className;
      },
      set className(v) {
        el._className = String(v || '');
        clsSet.clear();
        for (const c of el._className.split(/\s+/).filter(Boolean)) clsSet.add(c);
      },
      get textContent() {
        if (el.children.length === 0) return el._text;
        return el._text + el.children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        el._text = String(v ?? '');
        el.children.length = 0;
      },
      classList: {
        add: (...cs) => {
          cs.forEach((c) => c && clsSet.add(c));
          el._className = [...clsSet].join(' ');
        },
        remove: (...cs) => {
          cs.forEach((c) => clsSet.delete(c));
          el._className = [...clsSet].join(' ');
        },
        contains: (c) => clsSet.has(c),
        toggle: (c, force) => {
          const on = force === undefined ? !clsSet.has(c) : Boolean(force);
          if (on) clsSet.add(c);
          else clsSet.delete(c);
          el._className = [...clsSet].join(' ');
          return on;
        },
      },
      setAttribute(k, v) {
        const s = String(v);
        attrs.set(k, s);
        if (k === 'id') el.id = s;
        if (k === 'hidden') el.hidden = true;
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'hidden') el.hidden = false;
      },
      toggleAttribute(k, force) {
        const on = force === undefined ? !attrs.has(k) : Boolean(force);
        if (on) attrs.set(k, '');
        else attrs.delete(k);
        return on;
      },
      appendChild(child) {
        if (!child) return child;
        if (child.parentElement) child.remove();
        child.parentElement = el;
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = el.children.indexOf(child);
        if (idx >= 0) {
          el.children.splice(idx, 1);
          child.parentElement = null;
          child.parentNode = null;
        }
        return child;
      },
      remove() {
        if (el.parentElement) el.parentElement.removeChild(el);
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (matchesChain(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const c of node.children) {
            if (matchesChain(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        const evt = ev || { type: 'click' };
        evt.target = evt.target || el;
        evt.stopPropagation = evt.stopPropagation || (() => {});
        evt.preventDefault = evt.preventDefault || (() => {});
        for (const fn of listeners.get(evt.type) || []) {
          fn(evt);
        }
      },
      click() {
        el.dispatchEvent({ type: 'click' });
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 60, height: 28 }),
    };
    return el;
  }

  const doc = {
    documentElement: null,
    head: null,
    body: null,
    createElement: (tag) => makeElement(tag, doc),
    getElementById(id) {
      return doc.documentElement.querySelector('#' + id);
    },
    querySelectorAll(sel) {
      return doc.documentElement.querySelectorAll(sel);
    },
    querySelector(sel) {
      return doc.documentElement.querySelector(sel);
    },
  };
  doc.documentElement = makeElement('html', doc);
  doc.documentElement.setAttribute('data-ag-cs-theme', initialTheme);
  doc.head = makeElement('head', doc);
  doc.body = makeElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  // Build host Appearance dialog structure expected by mountOrSyncSettingsSection
  const dialog = makeElement('div', doc);
  dialog.setAttribute('role', 'dialog');
  const panel = makeElement('div', doc);
  panel.className = 'p-6';
  const h2 = makeElement('h2', doc);
  h2.textContent = 'Appearance';
  const hostSpace = makeElement('div', doc);
  hostSpace.className = 'space-y-2';
  panel.appendChild(h2);
  panel.appendChild(hostSpace);
  dialog.appendChild(panel);
  doc.body.appendChild(dialog);

  const clipboardWrites = [];
  const win = {
    document: doc,
    localStorage: storage,
    navigator: {
      clipboard: {
        writeText: (txt) => {
          clipboardWrites.push(String(txt));
          return Promise.resolve();
        },
      },
    },
  };

  return { doc, win, storage, clipboardWrites };
}

test('mountOrSyncSettingsSection mounts lean Ch9 Settings Dock Bridge in vi/en, routes to Prism Dock, and omits retired controls', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const { doc, win, storage } = createMockDomEnv('dark');
  const openedTabs = [];
  win.__agPrismDock = { open: (opts) => openedTabs.push(opts?.tab || '') };

  try {
    globalThis.document = doc;
    globalThis.window = win;
    globalThis.localStorage = storage;

    for (const lang of ['vi', 'en']) {
      const res = settingsPanel.mountOrSyncSettingsSection({
        document: doc,
        getLang: () => lang,
        getConfig: () => ({ ...cdp.DEFAULT_CONFIG, language: lang }),
      });
      assert.equal(res.mounted, true);
      assert.equal(res.locale, lang);
      const sec = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      assert.ok(sec, 'Settings Dock Bridge section must mount into Appearance dialog');
      assert.equal(sec.getAttribute('data-ag-owned'), '1');
      assert.equal(sec.getAttribute('data-ag-no-i18n'), '1');
      assert.equal(sec.getAttribute('data-ag-prism-settings-bridge'), '1');
      assert.equal(sec.getAttribute('data-ag-locale'), lang);
      assert.equal(sec.getAttribute('data-ag-cs-lang'), lang);
      const btn = sec.querySelector('[data-ag-prism-open-dock-btn="1"]');
      assert.ok(btn, 'Open Prism Dock button must mount');
      assert.equal(btn.textContent, lang === 'vi' ? 'Mở Prism Dock' : 'Open Prism Dock');
    }

    // Export omits retired thought/update/secret fields cleanly
    const exported = settingsPanel.buildSanitizedConfigExport({ palette: 'warm', omniModule: 'on', apiKey: 'sk-secret' }, '1.0.9-beta.2');
    assert.equal(exported.schema, 'agy-prism-studio-config-v1');
    assert.equal(exported.settings.palette, 'warm');
    assert.equal(exported.settings.apiKey, undefined);
    assert.equal(exported.thought, undefined);

    // openSettings routes tab aliases into __agPrismDock.open
    assert.deepEqual(settingsPanel.openSettings('wallpaper'), { ok: true, tab: 'wallpaper' });
    assert.deepEqual(settingsPanel.openSettings('system'), { ok: true, tab: 'system' });
    assert.deepEqual(openedTabs, ['wallpaper', 'system']);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('UX-A2 Effort Slider full Prism integration: data-ag-cs-motion="off", data-ag-cs-accent="mono|amber|iris|cobalt", .ces-set suppression, and English "Fixed" single-level label', () => {
  const sliderCoexist = require('../vendor/effort-slider/slider-coexist.js');
  const upstream = require('../vendor/effort-slider/upstream-client.js');

  const prevDoc = globalThis.document;
  let rootAttrs = { 'data-ag-cs-motion': 'ultra', 'data-ag-cs-accent': 'follow', 'data-ag-cs-lang': 'en' };
  const makeNode = (tag) => {
    const attrs = new Map();
    const cls = new Set();
    const children = [];
    const style = {
      setProperty(k, v) { style[k] = v; },
      removeProperty(k) { delete style[k]; },
      getPropertyValue(k) { return style[k] || ''; },
    };
    return {
      tagName: tag.toUpperCase(),
      className: '',
      innerHTML: '',
      style,
      children,
      classList: {
        add: (...cs) => cs.forEach((c) => cls.add(c)),
        remove: (...cs) => cs.forEach((c) => cls.delete(c)),
        contains: (c) => cls.has(c),
        toggle: (c, f) => (f ? cls.add(c) : cls.delete(c)),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      appendChild: (c) => { children.push(c); return c; },
      removeChild: (c) => { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); },
      remove() {},
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, width: 120, top: 0, height: 24 }),
    };
  };

  const mockDoc = {
    documentElement: {
      getAttribute: (k) => rootAttrs[k] || null,
      appendChild() {},
    },
    head: makeNode('head'),
    body: makeNode('body'),
    createElement: makeNode,
    getElementById: () => null,
    querySelectorAll: () => [],
  };
  globalThis.document = mockDoc;

  try {
    // 1. motionMode preserves crisp 'fast' detent feel by default under motion="ultra" (#242) and switches to 'quick' when 'off'
    assert.equal(upstream.motionMode({ document: mockDoc }, null, mockDoc), 'fast');
    rootAttrs['data-ag-cs-motion'] = 'off';
    assert.equal(upstream.motionMode({ document: mockDoc }, null, mockDoc), 'quick');

    // 2. valueColorFor & fillColorFor obey html[data-ag-cs-accent]
    rootAttrs['data-ag-cs-accent'] = 'mono';
    assert.equal(upstream.valueColorFor('High', 2, 3, true, false, false), '', 'Mono accent must suppress colored effort label');
    assert.equal(upstream.fillColorFor(1, 0, 0.5, false), '#d4d4d8', 'Mono accent must use silver-zinc fill');

    rootAttrs['data-ag-cs-accent'] = 'amber';
    assert.equal(upstream.valueColorFor('High', 2, 3, true, false, false), '#f59e0b');
    rootAttrs['data-ag-cs-accent'] = 'iris';
    assert.equal(upstream.valueColorFor('High', 2, 3, true, false, false), '#a78bfa');
    rootAttrs['data-ag-cs-accent'] = 'cobalt';
    assert.equal(upstream.valueColorFor('High', 2, 3, true, false, false), '#38bdf8');

    // 3. Single-level model resolves "Fixed" in English instead of hardcoded non-English text
    const singleProf = upstream.resolveModelEffortProfile(
      { selectedModel: { label: 'Gemini 4 Flash' }, effortIndex: new Map(), modelOptions: [{ label: 'Gemini 4 Flash' }] },
      { label: 'Gemini 4 Flash' },
      new Map()
    );
    assert.equal(singleProf.locked, true);
    assert.equal(singleProf.currentLabel, 'Fixed');

    // 4. Mounted slider with motion="off" forces data-energy="0" (0fps stars/sweep)
    const box = makeNode('div');
    const mounted = upstream.mountCodexEffortSlider({
      container: box,
      document: mockDoc,
      window: { document: mockDoc },
      seat: { getLevels: () => ['low', 'medium', 'high'], getIndex: () => 2, setIndex() {} },
    });
    assert.equal(box.children[0].getAttribute('data-energy'), '0', 'motion="off" must disable starfield/sweep energy');
    mounted.unmount();

    // 5. slider-coexist HIDE_CSS_TEXT covers real .ces-set class
    const styles = new Map();
    const coexistDoc = {
      ...mockDoc,
      head: { appendChild: (s) => styles.set(s.id, s) },
      getElementById: (id) => styles.get(id) || null,
    };
    const ctl = sliderCoexist.createEffortSliderController({ window: { document: coexistDoc }, document: coexistDoc });
    ctl.sync({ effortSliderModule: 'off' });
    assert.ok(styles.get('ag-prism-effort-slider-hide')?.textContent.includes('.ces-set'));
    ctl.destroy();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('lean Ch9 settings-panel bridge injects single pure-ASCII CSS, reuses DOM node idempotently, and cleans up on destroy()', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;

  const { doc, win, storage } = createMockDomEnv('dark');
  try {
    globalThis.document = doc;
    globalThis.window = win;
    globalThis.localStorage = storage;

    settingsPanel.mountOrSyncSettingsSection({ document: doc, getLang: () => 'vi' });
    const sec1 = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    const style1 = doc.getElementById('ag-prism-settings-bridge-css');
    assert.ok(sec1 && style1, 'Lean bridge must mount section and single style node');
    assert.equal(style1.textContent.includes(':has('), false, 'Bridge CSS must contain 0 :has() selectors');
    assert.equal(/[^\x09\x0a\x0d\x20-\x7e]/.test(style1.textContent), false, 'Bridge CSS must be pure ASCII');

    // Repeated sync reuses existing node without duplicating style
    settingsPanel.mountOrSyncSettingsSection({ document: doc, getLang: () => 'en' });
    const sec2 = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    assert.strictEqual(sec2, sec1, 'Repeated sync must reuse bridge section node');
    assert.equal(sec2.getAttribute('data-ag-locale'), 'en');
    assert.equal(doc.head.querySelectorAll('#ag-prism-settings-bridge-css').length, 1);

    settingsPanel.destroy(doc);
    assert.equal(doc.getElementById(settingsPanel.SETTINGS_SEC_ID), null);
    assert.equal(doc.getElementById('ag-prism-settings-bridge-css'), null);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('Channel 9 hot-reload destroys stale settings node (clearing thought handle) and PrismDaemon self-heals settings & wallpaper hashes without spinning', async () => {
  const ch9Expr = cdp.buildSettingsChannelExpression();
  const hashMatch = /const targetHash = "([^"]+)"/.exec(ch9Expr);
  assert.ok(hashMatch && hashMatch[1], 'Channel 9 expression must embed targetHash');
  const expectedHash = hashMatch[1];

  const { doc } = createMockDomEnv('dark');
  const panel = doc.querySelector('.p-6') || doc.body;
  const staleSec = doc.createElement('div');
  staleSec.id = 'ag-cs-settings-sec';
  let mascotDisposed = false;
  let wpDestroyed = false;
  let sgDestroyed = false;
  staleSec.__agMascotStageApi = { dispose() { mascotDisposed = true; } };
  const wpSlot = doc.createElement('div');
  wpSlot.setAttribute('data-testid', 'prism-wallpaper-slot');
  wpSlot.__agPrismWpUiHandle = { destroy() { wpDestroyed = true; } };
  const sgSlot = doc.createElement('div');
  sgSlot.setAttribute('data-testid', 'prism-suggester-slot');
  sgSlot.__agPrismSgUiHandle = { destroy() { sgDestroyed = true; } };
  staleSec.appendChild(wpSlot);
  staleSec.appendChild(sgSlot);
  panel.appendChild(staleSec);

  let syncCalled = false;
  let remountedWp = false;
  let remountedSg = false;

  const sandbox = {
    document: doc,
    window: null,
    globalThis: null,
    setTimeout,
    clearTimeout,
    console,
    Map,
    Set,
    WeakMap,
    WeakSet,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Math,
    Date,
    Promise,
    Error,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.top = sandbox;
  sandbox.__agPrismSettingsPanel = { __prismCodeHash: 'stale-old-hash-1286lph' };
  sandbox.__agCsLocales = { __isFullLocales: true };
  sandbox.__agPrism = {
    sync() {
      syncCalled = true;
      assert.equal(doc.getElementById('ag-cs-settings-sec'), null, 'stale #ag-cs-settings-sec must be removed before sync() rebuilds it');
      const freshSec = doc.createElement('div');
      freshSec.id = 'ag-cs-settings-sec';
      freshSec.__prismMountWp = () => { remountedWp = true; };
      freshSec.__prismMountSg = () => { remountedSg = true; };
      panel.appendChild(freshSec);
    },
  };

  const res = vm.runInNewContext(ch9Expr, sandbox);
  assert.equal(res.ok, true);
  assert.equal(res.codeHash, expectedHash);
  assert.equal(res.reused, undefined, 'stale settingsCodeHash must not be reused');
  assert.equal(mascotDisposed, true);
  assert.equal(syncCalled, true);

  const daemon = new PrismDaemon({
    rootDir: ROOT,
    enableStorageGuardTimer: false,
    enableAutoUpdateTimer: false,
    silent: true,
  });
  daemon._cdp = {
    ...cdp,
    PLUGIN_VERSION: cdp.PLUGIN_VERSION,
    readConfig: () => ({
      ...cdp.DEFAULT_CONFIG,
      mascot: 'off',
      homeLayout: 'off',
      periodicModelPicker: 'off',
      telemetryModule: 'off',
      omniModule: 'off',
      sidebarStudio: 'off',
      hostLocalization: 'off',
      thoughtTranslate: 'off',
      wallpaperModule: 'on',
      prismDock: 'off',
    }),
  };
  daemon.channelOrchestrator.codeHash = 'ch1-same-hash';
  daemon.channelOrchestrator.injectExpr = '(() => ({ status: "ok" }))()';

  const makeEntry = (probeResult, extra = {}) => {
    const events = [];
    const entry = {
      wsUrl: 'ws://127.0.0.1/page/1',
      pageId: 'p1',
      title: 'Antigravity',
      url: 'https://127.0.0.1:13605/c/1',
      sidebarHostVerified: true,
      inlineDiffSkipped: true,
      wallpaperSkipped: true,
      suggesterSkipped: true,
      ...extra,
      session: {
        closed: false,
        evaluate: async (expr) => {
          if (typeof expr === 'string' && expr.includes('__agPrismWallpaper') && !expr.includes('hasWallpaperUi')) {
            events.push('wp-eval');
            return { ok: true, status: 'mounted' };
          }
          return probeResult;
        },
        send: async (method, params) => {
          if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
            events.push(`rm:${params.identifier}`);
            return {};
          }
          if (method === 'Page.addScriptToEvaluateOnNewDocument') {
            events.push('add-doc-script');
            return { identifier: 'wp-script-new' };
          }
          if (method === 'Runtime.evaluate' && params?.expression?.includes('__agPrismSettingsPanel')) {
            events.push('ch9-deliver');
            return { result: { value: { ok: true, codeHash: expectedHash } } };
          }
          return { result: { value: null } };
        },
      },
    };
    return { entry, events };
  };

  const baseProbe = {
    ready: true,
    isHostDom: true,
    prismAttr: cdp.PLUGIN_VERSION,
    hasPrism: true,
    hasRepoBridge: true,
    hasThoughtBridge: true,
    hasUsageBridge: true,
    hasLegacyCss: false,
    codeHash: 'ch1-same-hash',
  };

  // Case A: Fresh page (never opened settings) -> 0 Channel 9 delivery
  const fresh = makeEntry({ ...baseProbe, hasSettingsPanel: false, hasSettingsDialog: false, settingsCodeHash: '', needsSettingsChannel: false });
  await daemon.verifyAndHealEntry(fresh.entry, true);
  assert.equal(fresh.events.filter((e) => e === 'ch9-deliver').length, 0);

  // Case B: Previously opened settings (now closed), stale settingsCodeHash -> 1 Channel 9 delivery
  const staleClosed = makeEntry({ ...baseProbe, hasSettingsPanel: true, hasSettingsDialog: false, settingsCodeHash: '1286lph', needsSettingsChannel: false });
  await daemon.verifyAndHealEntry(staleClosed.entry, true);
  assert.equal(staleClosed.events.filter((e) => e === 'ch9-deliver').length, 1);

  // Case C: Up-to-date settingsCodeHash -> 0 Channel 9 delivery
  const upToDate = makeEntry({ ...baseProbe, hasSettingsPanel: true, hasSettingsDialog: true, settingsCodeHash: expectedHash, needsSettingsChannel: false });
  await daemon.verifyAndHealEntry(upToDate.entry, true);
  assert.equal(upToDate.events.filter((e) => e === 'ch9-deliver').length, 0);

  // Case D: Non-settings dialog without settings panel/hash -> must NOT falsely trigger settingsHashMismatch
  const nonSettingsDialog = makeEntry({ ...baseProbe, hasSettingsPanel: false, hasSettingsDialog: true, settingsCodeHash: '', needsSettingsChannel: false });
  await daemon.verifyAndHealEntry(nonSettingsDialog.entry, true);
  assert.equal(nonSettingsDialog.events.filter((e) => e === 'ch9-deliver').length, 0);

  // Case E & F: Stale wallpaperCodeHash + stale settingsCodeHash -> replaces wallpaperScriptId, evaluates wallpaperExpr BEFORE Channel 9, and stops spinning once hash matches
  const wpExprNew = '(() => { const targetHash = "wp-hash-new"; window.__agPrismWallpaper = { __prismCodeHash: targetHash }; return { ok: true }; })()';
  daemon.channelOrchestrator.setChannelExpr('wallpaper', wpExprNew);
  daemon.channelOrchestrator.setChannelHashSource('wallpaper', wpExprNew);
  daemon.channelOrchestrator.setChannelHash('wallpaper', 'wp-hash-new');
  const wpHeal = makeEntry(
    {
      ...baseProbe,
      hasWallpaper: true,
      hasWallpaperUi: true,
      wallpaperCodeHash: 'wp-hash-old',
      hasSettingsPanel: true,
      hasSettingsDialog: true,
      settingsCodeHash: '1286lph',
      needsSettingsChannel: false,
    },
    {
      wallpaperSkipped: false,
      wallpaperMounted: true,
      wallpaperScriptId: 'wp-script-old',
      lastWallpaperScriptHash: 'wp-hash-old',
    }
  );
  await daemon.verifyAndHealEntry(wpHeal.entry, true);
  assert.ok(wpHeal.events.includes('rm:wp-script-old'), 'must remove stale wallpaperScriptId on hash mismatch');
  assert.equal(wpHeal.entry.wallpaperScriptId, 'wp-script-new');
  assert.equal(wpHeal.entry.lastWallpaperScriptHash, 'wp-hash-new');
  assert.ok(wpHeal.events.includes('wp-eval'), 'must evaluate wallpaperExpr on wallpaperHashMismatch to break infinite spin');
  assert.ok(wpHeal.events.includes('ch9-deliver'));
  assert.ok(
    wpHeal.events.indexOf('wp-eval') < wpHeal.events.indexOf('ch9-deliver'),
    'Channel 9 delivery must run AFTER wallpaper hot-reload to avoid double rebuild'
  );

  // Follow-up probe with updated wallpaperCodeHash must NOT re-evaluate or spin
  wpHeal.events.length = 0;
  wpHeal.entry.session.evaluate = async () => ({
    ...baseProbe,
    hasWallpaper: true,
    hasWallpaperUi: true,
    wallpaperCodeHash: 'wp-hash-new',
    hasSettingsPanel: true,
    hasSettingsDialog: true,
    settingsCodeHash: expectedHash,
    needsSettingsChannel: false,
  });
  await daemon.verifyAndHealEntry(wpHeal.entry, true);
  assert.equal(wpHeal.events.length, 0, 'Once wallpaperCodeHash matches, verifyAndHealEntry must settle with 0 further heals');

  await daemon.stop(false, { skipAutoArchive: true });
});

test('Prism Dock schema & prism-dock-reset filter regression for ext-beta4 settings and periodicModelPicker 3-state roundtrip', async () => {
  const { filterValidPreferencePatch } = await import('../src/daemon/prism-dock-reset.mjs');
  const { buildSanitizedConfigExport } = settingsPanel;
  const dockStore = require('../vendor/prism-dock/dock-store.js');

  const defaults = dockStore.DEFAULT_CONFIG;
  assert.equal(defaults.telemetryQuotaMode, 'compact');
  assert.equal(defaults.telemetryPassiveQuotaOnly, false);
  assert.equal(defaults.projectPartitions, 'off');
  assert.equal(defaults.performanceMode, 'balanced');
  assert.equal(defaults.ignoreReducedMotion, false);
  assert.equal(defaults.chatFont, undefined);
  assert.equal(defaults.codeFont, undefined);
  assert.equal(defaults.periodicModelPicker, 'standard');

  for (const ppMode of ['standard', 'keyboard3d', 'off']) {
    const exp = buildSanitizedConfigExport(
      { periodicModelPicker: ppMode, telemetryQuotaMode: 'both', projectPartitions: 'on', performanceMode: 'performance' },
      '1.0.8'
    );
    assert.equal(exp.settings.periodicModelPicker, ppMode);
    const imp = filterValidPreferencePatch(exp.settings);
    assert.equal(imp.patch.periodicModelPicker, ppMode);
    assert.equal(imp.patch.telemetryQuotaMode, 'both');
    assert.equal(imp.patch.projectPartitions, 'on');
    assert.equal(imp.patch.performanceMode, 'performance');
  }

  const legacyCases = [
    ['on', 'standard'],
    ['2d', 'standard'],
    ['lowpower', 'standard'],
    ['true', 'standard'],
    ['3d', 'keyboard3d'],
    ['3D', 'keyboard3d'],
    ['false', 'off'],
    [false, 'off'],
  ];
  for (const [rawVal, expected] of legacyCases) {
    const res = cdp.reconcileConfigAliases({ periodicModelPicker: rawVal });
    assert.equal(res.periodicModelPicker, expected, `periodicModelPicker=${JSON.stringify(rawVal)} must reconcile to ${expected}`);
  }

  const invalid = filterValidPreferencePatch({
    telemetryQuotaMode: 'full',
    projectPartitions: 'maybe',
    performanceMode: 'turbo',
    ignoreReducedMotion: 'yes',
    chatFont: 'comic-sans',
    codeFont: 'unknown-font',
    periodicModelPicker: 'hologram',
  });
  assert.equal(Object.keys(invalid.patch).length, 0);
  assert.ok(invalid.rejectedKeys.length >= 7);
});

test('mountOrSyncSettingsSection mounts via Vietnamese Giao diện fallback and prioritizes data-prism-anchor="appearance"', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;

  const runMount = (setupDialog) => {
    const { doc, win, storage } = createMockDomEnv('dark');
    globalThis.document = doc;
    globalThis.window = win;
    globalThis.localStorage = storage;
    setupDialog(doc);
    settingsPanel.mountOrSyncSettingsSection({
      document: doc,
      getLang: () => 'vi',
      getConfig: () => ({ ...cdp.DEFAULT_CONFIG, language: 'vi' }),
    });
    return doc;
  };

  try {
    const docVi = runMount((doc) => {
      const h2 = doc.querySelector('[role="dialog"] h2');
      h2.textContent = 'Giao diện';
    });
    assert.ok(docVi.getElementById(settingsPanel.SETTINGS_SEC_ID), 'Settings bridge must mount on Vietnamese Giao diện heading');

    const docAnchored = runMount((doc) => {
      const dlg = doc.querySelector('[role="dialog"]');
      const firstH2 = dlg.querySelector('h2');
      firstH2.textContent = 'Appearance';
      const secondPanel = doc.createElement('div');
      secondPanel.className = 'p-6';
      secondPanel.id = 'anchored-target-panel';
      const anchoredH2 = doc.createElement('h2');
      anchoredH2.textContent = 'Custom Renamed Appearance';
      anchoredH2.setAttribute('data-prism-anchor', 'appearance');
      const space = doc.createElement('div');
      space.className = 'space-y-2';
      secondPanel.appendChild(anchoredH2);
      secondPanel.appendChild(space);
      dlg.appendChild(secondPanel);
    });
    const mounted = docAnchored.getElementById(settingsPanel.SETTINGS_SEC_ID);
    assert.ok(mounted, 'Settings bridge must mount via data-prism-anchor="appearance"');
    assert.equal(mounted.closest('div.p-6')?.id, 'anchored-target-panel', 'Anchored heading must take priority over targetTitles fallback');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.localStorage = prevStorage;
  }
});

test('Wave 1 P0.5 & P1 UX: Home Studio [data-ag-cs-open-settings="1"] shortcut and Prism Dock About tab stay clean with 0 retired links', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;

  const { doc, win, storage } = createMockDomEnv('dark');
  globalThis.document = doc;
  globalThis.window = win;
  globalThis.localStorage = storage;

  try {
    const homeStudio = require('../home-studio-panel.js');
    const usageCore = require('../usage-core.js');
    const home = doc.createElement('div');
    home.className = 'agy-home';
    home.insertBefore = (node) => home.appendChild(node);
    const greeting = doc.createElement('div');
    greeting.setAttribute('data-testid', 'home-greeting');
    home.appendChild(greeting);
    doc.body.appendChild(home);
    const homeCtl = homeStudio.createHomeStudioPanelController({
      usageCore,
      getHomeLayout: () => 'studio',
      getLang: () => 'en',
      uiText: (l) => i18nLocales.getUiStrings(l),
      getDisplayName: () => '',
      ensureHooks: () => {},
      canMountRealCanvas: () => false,
      runGuardedMut: (fn) => fn(),
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    });
    homeCtl.renderHomePanel(home);
    const openBtn = home.querySelector('[data-ag-cs-open-settings="1"]');
    assert.ok(openBtn, 'Home Studio must render compact [data-ag-cs-open-settings="1"] shortcut button');
    delete win.__agPrismOpenSettingsIntent;
    openBtn.click();
    assert.ok(typeof win.__agPrismOpenSettingsIntent === 'number' && win.__agPrismOpenSettingsIntent > 0, 'Clicking Home Studio Settings button must set __agPrismOpenSettingsIntent');
    homeCtl.dispose();

    const fsMod = require('node:fs');
    const aboutSrc = fsMod.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-system-about.js'), 'utf8');
    assert.equal(/updateChannel|checkForUpdates|github\.com\/.*releases/i.test(aboutSrc), false, 'Prism Dock About module must omit retired updater links');
    assert.ok(aboutSrc.includes('AGY Prism Studio') || aboutSrc.includes('about'), 'Prism Dock About module must exist cleanly');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.localStorage = prevStorage;
  }
});
