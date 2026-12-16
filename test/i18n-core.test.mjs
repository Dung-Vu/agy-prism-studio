import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const i18nCore = require('../i18n-core.js');
const i18nLocales = require('../i18n-locales.js');
const settingsPanel = require('../settings-panel.js');
const pulseInlineFallback = require('../vendor/pulse-dashboard/inline-fallback.js');

function createMiniDom() {
  const FILTER_ACCEPT = 1;
  const FILTER_REJECT = 2;
  const FILTER_SKIP = 3;
  const SHOW_TEXT = 4;
  const SHOW_ELEMENT = 1;

  function makeText(text) {
    return {
      nodeType: 3,
      nodeValue: String(text),
      parentElement: null,
      parentNode: null,
      isConnected: true,
      childNodes: [],
      children: [],
    };
  }

  function matchesSimple(node, simple) {
    let rest = simple.trim();
    if (!rest) return false;
    const tagM = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagM) {
      if (node.tagName !== tagM[0].toUpperCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    while (rest) {
      if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=*^$]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const ok = m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(node, sel) {
    if (!node || node.nodeType !== 1) return false;
    return sel.split(',').some((part) => {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (!tokens.length || !matchesSimple(node, tokens[tokens.length - 1])) return false;
      let cur = node.parentElement;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimple(cur, tokens[idx])) idx--;
        cur = cur.parentElement;
      }
      return idx < 0;
    });
  }

  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const childNodes = [];
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      parentElement: null,
      parentNode: null,
      isConnected: true,
      childNodes,
      get children() {
        return childNodes.filter((c) => c.nodeType === 1);
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
      append(...nodes) {
        for (const n of nodes) {
          const item = typeof n === 'string' ? makeText(n) : n;
          item.parentElement = this;
          item.parentNode = this;
          childNodes.push(item);
        }
        return this;
      },
      appendChild(n) {
        return this.append(n);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      matches(sel) {
        return matchesSelector(this, sel);
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes) {
            if (c.nodeType === 1) {
              if (matchesSelector(c, sel)) out.push(c);
              walk(c);
            }
          }
        };
        walk(this);
        return out;
      },
      get textContent() {
        return childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
    };
    if (opts.text) el.append(makeText(opts.text));
    return el;
  }

  let activeObserverCb = null;
  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
    }
    observe() {
      activeObserverCb = this.cb;
    }
    disconnect() {
      if (activeObserverCb === this.cb) activeObserverCb = null;
    }
  }

  const html = makeEl('html', { attrs: { lang: 'en' } });
  const body = makeEl('body');
  html.append(body);

  const doc = {
    nodeType: 9,
    documentElement: html,
    body,
    get childNodes() {
      return [html];
    },
    defaultView: { MutationObserver: MockMutationObserver },
    createTreeWalker(root, whatToShow, filter) {
      const list = [];
      const accept = (n) => {
        if (n.nodeType === 1 && !(whatToShow & SHOW_ELEMENT)) return FILTER_SKIP;
        if (n.nodeType === 3 && !(whatToShow & SHOW_TEXT)) return FILTER_SKIP;
        if (filter && typeof filter.acceptNode === 'function') return filter.acceptNode(n);
        return FILTER_ACCEPT;
      };
      const traverse = (node) => {
        for (const ch of node.childNodes) {
          const res = accept(ch);
          if (res === FILTER_REJECT) continue;
          if (res === FILTER_ACCEPT) list.push(ch);
          if (ch.nodeType === 1) traverse(ch);
        }
      };
      traverse(root);
      let idx = -1;
      return {
        currentNode: null,
        nextNode() {
          idx += 1;
          if (idx >= list.length) return false;
          this.currentNode = list[idx];
          return true;
        },
      };
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
  };

  return {
    doc,
    html,
    body,
    makeEl,
    makeText,
    NodeFilter: { SHOW_TEXT, SHOW_ELEMENT, FILTER_ACCEPT, FILTER_REJECT },
    MutationObserver: MockMutationObserver,
    emitMutation(records) {
      if (activeObserverCb) activeObserverCb(records);
    },
  };
}

test('normalizeLanguage, LANG_OPTIONS, and UI_TABLE support vi + en with yue/legacy fallback to en', () => {
  assert.deepEqual(
    i18nCore.LANG_OPTIONS.map((o) => [o.id, o.label]),
    [
      ['vi', 'Tiếng Việt'],
      ['en', 'English'],
    ]
  );

  assert.equal(i18nCore.normalizeLanguage('vi'), 'vi');
  assert.equal(i18nCore.normalizeLanguage('vi-VN'), 'vi');
  assert.equal(i18nCore.normalizeLanguage('en'), 'en');
  assert.equal(i18nCore.normalizeLanguage('en-US'), 'en');
  assert.equal(i18nCore.normalizeLanguage('zh-CN'), 'en');
  assert.equal(i18nCore.normalizeLanguage('zh_TW'), 'en');
  assert.equal(i18nCore.normalizeLanguage('zh-Hant'), 'en');
  assert.equal(i18nCore.normalizeLanguage('zh-HK'), 'en');
  assert.equal(i18nCore.normalizeLanguage('zh-MO'), 'en');
  assert.equal(i18nCore.normalizeLanguage('yue'), 'en');
  assert.equal(i18nCore.normalizeLanguage('zh-yue'), 'en');
  assert.equal(i18nCore.normalizeLanguage('cantonese'), 'en');
  assert.equal(i18nCore.normalizeLanguage('ja-JP'), 'en');
  assert.equal(i18nCore.normalizeLanguage('ko-KR'), 'en');
  assert.equal(i18nCore.normalizeLanguage('es-ES'), 'en');
  assert.equal(i18nCore.normalizeLanguage('fr-FR'), 'en');
  assert.equal(i18nCore.normalizeLanguage('de-DE'), 'en');
  assert.equal(i18nCore.normalizeLanguage('tr-TR'), 'en');
  assert.equal(i18nCore.normalizeLanguage('turkish'), 'en');
  assert.equal(i18nCore.normalizeLanguage('türkçe'), 'en');
  assert.equal(i18nCore.normalizeLanguage(true), 'vi');
  assert.equal(i18nCore.normalizeLanguage(false), 'en');
  for (const lang of ['vi', 'en', 'zh-CN', 'zh-TW', 'ja', 'ko']) {
    assert.equal(i18nCore.isCjkLanguage(lang), false, `isCjkLanguage(${lang}) must be false`);
  }

  for (const lang of ['vi', 'en']) {
    const ui = i18nLocales.getUiStrings(lang);
    assert.ok(ui.optHost);
    assert.ok(ui.tabOverview);
    assert.ok(ui.tabModels);
    assert.ok(ui.studioPlaceholder);
    assert.ok(ui.sidebarMoreLabel);
    assert.ok(ui.omniOpenBuiltin);
  }
  const viUi = i18nLocales.getUiStrings('vi');
  assert.equal(typeof viUi.showMoreN(11), 'string');
  assert.ok(viUi.showMoreN(11).includes('11'));
  assert.ok(viUi.swarmSplitSub(72, 28).includes('72') && viUi.swarmSplitSub(72, 28).includes('28'));

  assert.equal(i18nLocales.DICT_ROWS, undefined);
  assert.equal(i18nLocales.resolveLocaleBundle, undefined);
});

test('createDomTranslator returns null and leaves Antigravity host DOM untouched (coexists with host localization)', () => {
  const { doc, html, body, makeEl, makeText } = createMiniDom();

  const dialog = makeEl('div', { attrs: { role: 'dialog' } });
  const h2 = makeEl('h2', { text: 'Appearance' });
  const workedBtn = makeEl('button', { text: 'Worked for 4m 12s' });
  const homeGreeting = makeEl('h1', { text: 'Welcome back, girl. Where should we pick up?' });
  const modelBtn = makeEl('button', {
    attrs: { 'data-testid': 'model-selector-trigger', 'aria-label': 'Select model, current: Gemini 4 Hydrogen (High)' },
  });
  const prose = makeEl('div', { className: 'prose' });
  prose.append(makeEl('code', { text: 'now' }), makeText(' text'));
  body.append(dialog, h2, workedBtn, homeGreeting, modelBtn, prose);

  const translator = i18nCore.createDomTranslator();
  assert.equal(translator, null);
  assert.equal(h2.textContent, 'Appearance');
  assert.equal(workedBtn.textContent, 'Worked for 4m 12s');
  assert.equal(homeGreeting.textContent, 'Welcome back, girl. Where should we pick up?');
  assert.equal(modelBtn.getAttribute('aria-label'), 'Select model, current: Gemini 4 Hydrogen (High)');
  assert.equal(html.getAttribute('lang'), 'en');
  assert.equal(html.hasAttribute('data-ag-cs-cjk'), false);
});

test('v1.0.1+ runtime & Prism Dock i18n keys cover vi + en (with legacy fallback to en) for presets, omni, sidebar fold & quotas', () => {
  const requiredRuntimeKeys = [
    'workspaceAll',
    'fiveHourLabel',
    'omniOpenBuiltin',
    'omniOpenPreview',
    'omniOpenExternal',
    'omniOpenBrowser',
    'omniRevealFolder',
    'omniInsertMention',
    'omniCopyLink',
    'omniCopyAbsPath',
    'omniCopyRelPath',
    'omniCopyText',
    'omniZoomDiagram',
    'omniViewWorkbench',
    'omniViewRaw',
    'sidebarMoreLabel',
    'sidebarLessLabel',
  ];
  const removedPermKeys = [
    'permPolicyTitle',
    'permAskLabel',
    'permAutoLabel',
    'permTurboLabel',
    'permAskDesc',
    'permAutoDesc',
    'permTurboDesc',
  ];
  for (const lang of ['vi', 'en', 'zh-CN', 'ja', 'ko', 'es', 'fr', 'de']) {
    const ui = i18nLocales.getUiStrings(lang);
    for (const k of requiredRuntimeKeys) {
      assert.ok(typeof ui[k] === 'string' && ui[k].trim().length > 0, `Missing ${k} for language ${lang}`);
    }
    for (const removedKey of removedPermKeys) {
      assert.equal(ui[removedKey], undefined, `Obsolete ${removedKey} must be removed for language ${lang}`);
    }
  }
  const dockEn = require('../vendor/prism-dock/dock-i18n-en.js').packs.en;
  const dockVi = require('../vendor/prism-dock/dock-i18n-vi.js').packs.vi;
  for (const [label, dict] of [['en', dockEn], ['vi', dockVi]]) {
    for (const dk of ['appAccentTone', 'appCornerStyle', 'appCodeLigatures', 'appAmbient', 'appScenePreset', 'wsOmniModule', 'wsSidebarNavFold']) {
      assert.ok(typeof dict[dk] === 'string' && dict[dk].trim().length > 0, `Missing dock key ${dk} for ${label}`);
    }
  }
});

test('Prism Dock store, schema.cjs validation & Ch9 bridge: strict apiKey-stripping export and allowlist-validated config patch', () => {
  const dockStore = require('../vendor/prism-dock/dock-store.js');
  const { buildSanitizedConfigExport } = settingsPanel;
  const cfgSchema = cdp.CONFIG_SCHEMA;

  assert.equal(cfgSchema.telemetryPassiveQuotaOnly.default, false);
  assert.equal(cfgSchema.homeRipple.default, true);
  assert.equal(cfgSchema.homeGlow.default, true);
  assert.deepEqual([...cfgSchema.convRipple.values], ['off', 'subtle', 'medium', 'full']);
  assert.deepEqual([...cfgSchema.darkAura.values], ['subtle', 'balanced', 'vivid']);
  assert.deepEqual([...cfgSchema.darkAuraStyle.values], ['prism', 'neon']);
  assert.equal(cfgSchema.autoArchiveOnExit.default, false);
  assert.equal(cfgSchema.effortMemory.default, 'on');
  assert.deepEqual([...cfgSchema.periodicModelPicker.values], ['standard', 'keyboard3d', 'off']);
  assert.equal(cfgSchema.hostLocalization, undefined);
  assert.equal(cfgSchema.thoughtTranslate, undefined);
  assert.equal(cfgSchema.chatFont, undefined);
  assert.equal(cfgSchema.autoUpdate, undefined);
  assert.equal(cfgSchema.updateChannel, undefined);
  assert.equal(dockStore.DEFAULT_CONFIG.language, 'vi');
  assert.equal(dockStore.DEFAULT_CONFIG.prismDockPinned, false);

  const i18nExtBeta4 = require('../src/runtime/i18n-ext-beta4.js');
  for (const lang of ['vi', 'en']) {
    const extUi = i18nExtBeta4.getStrings(lang);
    assert.ok(typeof extUi.setPeriodicPickerDesc === 'string' && extUi.setPeriodicPickerDesc.trim().length > 0, `Missing setPeriodicPickerDesc for ${lang}`);
  }

  // Export MUST strip apiKey, secret fields, and embedded tokens
  const mockSkPrefix = 'sk' + '-';
  const exported = buildSanitizedConfigExport(
    { palette: 'warm', accentTone: 'cobalt', apiKey: mockSkPrefix + 'SUPERSECRET1234567890' },
    '1.0.1'
  );
  const exportedJson = JSON.stringify(exported);
  assert.equal(exportedJson.includes('SUPERSECRET'), false);
  assert.equal(exported.thought, undefined);
  assert.equal(exported.settings.accentTone, 'cobalt');
  assert.equal(exported.version, '1.0.1');

  // schema.cjs reconcile + validateConfigEntry blocks unknown/out-of-range values and normalizes legacy aliases
  const reconciled = cdp.reconcileConfigAliases({
    palette: 'claude',
    accentTone: 'iris',
    codeLigatures: true,
    omniModule: false,
    periodicModelPicker: false,
    sidebarNavFold: true,
    mascot: 'dual',
    convRipple: true,
  });
  assert.equal(reconciled.palette, 'warm');
  assert.equal(reconciled.omniModule, 'off');
  assert.equal(reconciled.periodicModelPicker, 'off');
  assert.equal(reconciled.sidebarNavFold, 'on');
  assert.equal(reconciled.mascot, 'crab');
  assert.equal(reconciled.convRipple, 'medium');
  assert.equal(cdp.validateConfigEntry('cornerStyle', 'invalid-corner'), false);
  assert.equal(cdp.validateConfigEntry('convRipple', 'subtle'), true);

  // convRipple & darkAura/darkAuraStyle bilingual dock i18n coverage (0 CJK, 0 runtime slice leak)
  const CJK_RE_CR = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]/;
  const runtimeKeySetCr = new Set(i18nLocales.RUNTIME_UI_KEYS);
  assert.equal(runtimeKeySetCr.has('appConvRipple'), false);
  const dockEn = require('../vendor/prism-dock/dock-i18n-en.js').packs.en;
  const dockVi = require('../vendor/prism-dock/dock-i18n-vi.js').packs.vi;
  for (const [label, dict] of [['vi', dockVi], ['en', dockEn]]) {
    for (const ck of ['appConvRipple', 'appDarkAura', 'appDarkAuraStyle']) {
      assert.ok(typeof dict[ck] === 'string' && dict[ck].trim().length > 0, `Missing ${ck} for ${label}`);
      assert.equal(CJK_RE_CR.test(dict[ck]), false, `CJK leak in ${ck} (${label})`);
    }
  }
});

test('UX-1 / OP-5 / UX-4 / UX-9 regressions: sanitized config export omits retired thought block, and bilingual swarmSplitSub works cleanly', () => {
  const { buildSanitizedConfigExport } = settingsPanel;

  const fromPromise = buildSanitizedConfigExport({ palette: 'obsidian' }, Promise.resolve({ stylePreset: 'technical' }), '1.0.1');
  assert.equal(fromPromise.thought, undefined, 'Must never serialize retired thought block');
  assert.equal(fromPromise.version, '1.0.1');

  for (const lang of ['vi', 'en', 'zh-CN', 'ja', 'ko', 'es', 'fr', 'de']) {
    const ui = i18nLocales.getUiStrings(lang);
    assert.equal(ui.optFontSfmono, undefined);
    assert.equal(typeof ui.swarmSplitSub, 'function');
    const splitStr = ui.swarmSplitSub(62, 38);
    assert.ok(/\b62\s*%/.test(splitStr) && /\b38\s*%/.test(splitStr), `Unexpected swarmSplitSub(${lang}): ${splitStr}`);
  }
});

test('DEFAULT_CONFIG & config.example.json default to vi, vi+en runtime resolves auto/navigator.languages[0] with en fallback, and 6 new home keys registered cleanly', () => {
  assert.equal(cdp.DEFAULT_CONFIG.language, 'vi');
  assert.equal(cdp.DEFAULT_CONFIG.lang, 'vi');
  const exCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  assert.equal(exCfg.language, 'vi');
  assert.equal(exCfg.lang, 'vi');

  // 6 Home UI keys live in UI_TABLE & Ch12 (homeStudio) deferred slice instead of bloating Ch1 configRefresh
  const homeKeys = [
    'homeScopeAll',
    'homeScopeActive',
    'homeScopeActiveCount',
    'homeScopeArchivedCount',
    'homeLocalOnlyTag',
    'homeLocalScopeNote',
  ];
  const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
  for (const lang of ['vi', 'en']) {
    const ui = i18nLocales.getUiStrings(lang);
    const homeSlice = i18nLocales.getRuntimeUiSlice(lang, homeKeys);
    for (const k of homeKeys) {
      assert.ok(typeof ui[k] === 'string' && ui[k].trim().length > 0, `Missing ${k} in UI_TABLE for ${lang}`);
      assert.equal(homeSlice.strings[k], ui[k], `Missing ${k} in getRuntimeUiSlice(${lang}, homeKeys)`);
      assert.equal(CJK_RE.test(ui[k]), false, `CJK leak in ${k} (${lang}): ${ui[k]}`);
    }
  }
  const ch1Expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  assert.ok(Buffer.byteLength(ch1Expr, 'utf8') < 390000, 'Channel 1 bundle must stay < 390,000 B');
  const ch12Expr = cdp.buildHomeStudioChannelExpression(cdp.DEFAULT_CONFIG, { noDiskCache: true });
  for (const k of homeKeys) {
    assert.equal(ch1Expr.includes(`"${k}"`), false, `Channel 1 bootCfg __uiSlice must defer ${k} to Ch12`);
    assert.ok(ch12Expr.includes(k), `Channel 12 homeStudio must carry deferred UI key ${k}`);
  }

  // Run Channel 1 + Channel 9 settings in VM to verify auto language resolution across 8 languages
  const settingsCh9Expr = cdp.buildSettingsChannelExpression();
  const runRuntimeWithNav = (cfgOverride, navObj) => {
    const createDom = () => {
      const attrs = new WeakMap();
      const matchSimple = (el, s) => {
        if (!el || el.nodeType !== 1) return false;
        let rest = s.trim();
        const tm = /^[a-zA-Z0-9-]+/.exec(rest);
        if (tm) {
          if (el.tagName !== tm[0].toUpperCase()) return false;
          rest = rest.slice(tm[0].length);
        }
        while (rest) {
          if (rest[0] === '.') {
            const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
            if (!m || !el.classList.contains(m[1])) return false;
            rest = rest.slice(m[0].length);
          } else if (rest[0] === '#') {
            const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
            if (!m || el.id !== m[1]) return false;
            rest = rest.slice(m[0].length);
          } else if (rest[0] === '[') {
            const m = /^\[([a-zA-Z0-9_-]+)(?:=["']?([^\]"']*)["']?)?\]/.exec(rest);
            if (!m) return false;
            const cur = el.getAttribute(m[1]);
            if (m[2] === undefined ? !el.hasAttribute(m[1]) : cur !== m[2]) return false;
            rest = rest.slice(m[0].length);
          } else return false;
        }
        return true;
      };
      const matchSel = (el, sel) =>
        String(sel || '').split(',').some((part) => {
          const tokens = part.trim().split(/\s+/).filter(Boolean);
          if (!tokens.length || !matchSimple(el, tokens[tokens.length - 1])) return false;
          let cur = el.parentElement;
          for (let i = tokens.length - 2; i >= 0; i--) {
            while (cur && !matchSimple(cur, tokens[i])) cur = cur.parentElement;
            if (!cur) return false;
            cur = cur.parentElement;
          }
          return true;
        });
      class N {
        constructor(t, tag = '') {
          this.nodeType = t;
          this.tagName = tag.toUpperCase();
          this.childNodes = [];
          this.parentNode = null;
          this.dataset = {};
          this.clientWidth = 900;
          this.clientHeight = 700;
          this.width = 0;
          this.height = 0;
          this.style = { _m: new Map(), setProperty: (k, v) => this.style._m.set(k, String(v)), getPropertyValue: (k) => this.style._m.get(k) || '', removeProperty: (k) => this.style._m.delete(k) };
          const cs = new Set();
          this.classList = {
            add: (...a) => a.forEach((c) => { if (c) cs.add(c); attrs.get(this).set('class', [...cs].join(' ')); }),
            remove: (...a) => a.forEach((c) => { cs.delete(c); attrs.get(this).set('class', [...cs].join(' ')); }),
            contains: (c) => cs.has(c),
            toggle: (c, f) => { const on = f === undefined ? !cs.has(c) : Boolean(f); if (on) cs.add(c); else cs.delete(c); attrs.get(this).set('class', [...cs].join(' ')); return on; },
          };
          this._cs = cs;
          attrs.set(this, new Map());
        }
        get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
        get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
        get firstChild() { return this.childNodes[0] || null; }
        get firstElementChild() { return this.children[0] || null; }
        get isConnected() { let c = this; while (c) { if (c === doc.documentElement) return true; c = c.parentNode; } return false; }
        get className() { return this.getAttribute('class') || ''; }
        set className(v) { this._cs.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => this._cs.add(c)); attrs.get(this).set('class', [...this._cs].join(' ')); }
        get id() { return this.getAttribute('id') || ''; }
        set id(v) { this.setAttribute('id', v); }
        get textContent() { return this.nodeType === 3 ? this.nodeValue || '' : this.childNodes.map((c) => c.textContent).join(''); }
        set textContent(v) { if (this.nodeType === 3) { this.nodeValue = String(v ?? ''); return; } this.childNodes = []; if (v) this.appendChild(doc.createTextNode(v)); }
        setAttribute(k, v) { attrs.get(this).set(k, String(v)); if (k === 'class') this.className = v; }
        getAttribute(k) { return attrs.get(this).has(k) ? attrs.get(this).get(k) : null; }
        hasAttribute(k) { return attrs.get(this).has(k); }
        removeAttribute(k) { attrs.get(this).delete(k); }
        appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.childNodes.push(c); return c; }
        insertBefore(c, r) { if (!r) return this.appendChild(c); if (c.parentNode) c.parentNode.removeChild(c); const i = this.childNodes.indexOf(r); c.parentNode = this; if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c); return c; }
        removeChild(c) { const i = this.childNodes.indexOf(c); if (i >= 0) { this.childNodes.splice(i, 1); c.parentNode = null; } return c; }
        remove() { if (this.parentNode) this.parentNode.removeChild(this); }
        contains(o) { let c = o; while (c) { if (c === this) return true; c = c.parentNode; } return false; }
        addEventListener() {}
        removeEventListener() {}
        matches(s) { return matchSel(this, s); }
        closest(s) { let c = this; while (c && c.nodeType === 1) { if (matchSel(c, s)) return c; c = c.parentElement; } return null; }
        querySelectorAll(s) { const out = []; const w = (n) => { for (const c of n.childNodes) if (c.nodeType === 1) { if (matchSel(c, s)) out.push(c); w(c); } }; w(this); return out; }
        querySelector(s) { return this.querySelectorAll(s)[0] || null; }
        getBoundingClientRect() { return { left: 0, top: 0, width: 400, height: 80, right: 400, bottom: 80 }; }
        getContext() { return null; }
      }
      const doc = {
        nodeType: 9,
        readyState: 'complete',
        hidden: false,
        createElement: (t) => new N(1, t),
        createElementNS: (_ns, t) => new N(1, t),
        createTextNode: (t) => { const n = new N(3); n.nodeValue = String(t ?? ''); return n; },
        getElementById: (id) => doc.documentElement.querySelector('#' + id),
        querySelector: (s) => doc.documentElement.querySelector(s),
        querySelectorAll: (s) => doc.documentElement.querySelectorAll(s),
        addEventListener() {},
        removeEventListener() {},
      };
      doc.documentElement = doc.createElement('html');
      doc.head = doc.createElement('head');
      doc.body = doc.createElement('body');
      doc.documentElement.appendChild(doc.head);
      doc.documentElement.appendChild(doc.body);
      return doc;
    };

    const doc = createDom();
    const html = doc.documentElement;
    const home = doc.createElement('div');
    home.className = 'agy-home';
    const greeting = doc.createElement('div');
    greeting.setAttribute('data-testid', 'home-greeting');
    const h1 = doc.createElement('h1');
    h1.textContent = 'Welcome back';
    greeting.appendChild(h1);
    home.appendChild(greeting);
    const dlg = doc.createElement('div');
    dlg.setAttribute('role', 'dialog');
    const pane = doc.createElement('div');
    pane.className = 'p-6';
    const h2 = doc.createElement('h2');
    h2.textContent = 'Appearance';
    const anchor = doc.createElement('div');
    anchor.className = 'space-y-2';
    pane.appendChild(h2);
    pane.appendChild(anchor);
    dlg.appendChild(pane);
    doc.body.appendChild(home);
    doc.body.appendChild(dlg);

    const timers = new Set();
    const store = new Map();
    const sandbox = {
      window: null,
      globalThis: null,
      document: doc,
      navigator: navObj,
      location: { pathname: '/' },
      innerWidth: 1200,
      innerHeight: 800,
      devicePixelRatio: 1,
      addEventListener() {},
      removeEventListener() {},
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', getPropertyValue: () => '' }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
      ResizeObserver: class { observe() {} disconnect() {} },
      HTMLElement: Object,
      Element: Object,
      Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
      requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 4); timers.add(id); return id; },
      cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
      setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
      clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
      setInterval: () => 1,
      clearInterval: () => {},
      performance: { now: () => Date.now() },
      Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    doc.defaultView = sandbox;

    const expr = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, ...(cfgOverride || {}) });
    const res = vm.runInNewContext(expr, sandbox);
    assert.equal(res.status, 'ok');
    vm.runInNewContext(cdp.buildHomeStudioChannelExpression({ ...cdp.DEFAULT_CONFIG, ...(cfgOverride || {}) }), sandbox);
    vm.runInNewContext(settingsCh9Expr, sandbox);
    const sec = doc.getElementById('ag-cs-settings-sec');
    const langAttr = html.getAttribute('data-ag-cs-lang');
    const hasCjkAttr = html.hasAttribute('data-ag-cs-cjk');
    const bridgeBtnText = sec?.querySelector('[data-ag-prism-open-dock-btn]')?.textContent || '';
    const overviewTab = home.querySelector('.ag-cs-home-tab[data-tab="overview"]')?.textContent || '';
    const greetingText = h1.textContent;
    sandbox.__agPrism?.destroy?.();
    for (const id of timers) clearTimeout(id);
    return { langAttr, hasCjkAttr, bridgeBtnText, overviewTab, greetingText };
  };

  // Default config uses vi even when navigator.language is en-US
  const defaultViRes = runRuntimeWithNav(null, { language: 'en-US', languages: ['en-US'] });
  assert.equal(defaultViRes.langAttr, 'vi');
  assert.equal(defaultViRes.hasCjkAttr, false);

  // auto + English Windows (en-US primary, vi-VN secondary) -> English UI
  const enRes = runRuntimeWithNav({ language: 'auto', lang: 'auto' }, { language: 'en-US', languages: ['en-US', 'vi-VN'] });
  assert.equal(enRes.langAttr, 'en');
  assert.equal(enRes.hasCjkAttr, false);
  assert.equal(enRes.bridgeBtnText, 'Open Prism Dock');
  assert.equal(enRes.overviewTab, 'Overview');
  assert.equal(enRes.greetingText, "What's up next?");

  // Unsupported or retired locales -> fall back to English under auto
  const ptRes = runRuntimeWithNav({ language: 'auto', lang: 'auto' }, { language: 'pt-BR' });
  assert.equal(ptRes.langAttr, 'en');
  assert.equal(ptRes.hasCjkAttr, false);
  assert.equal(ptRes.bridgeBtnText, 'Open Prism Dock');

  assert.equal(runRuntimeWithNav({ language: 'auto', lang: 'auto' }, { language: 'vi-VN' }).langAttr, 'vi');
  assert.equal(runRuntimeWithNav({ language: 'auto', lang: 'auto' }, { language: 'fr-FR' }).langAttr, 'en');
  assert.equal(runRuntimeWithNav({ language: 'auto', lang: 'auto' }, { language: 'zh-CN' }).langAttr, 'en');
  assert.equal(runRuntimeWithNav({ language: 'auto', lang: 'auto' }, { language: 'ja-JP' }).langAttr, 'en');

  // Explicit user overrides ignore navigator.language
  assert.equal(runRuntimeWithNav({ language: 'vi', lang: 'vi' }, { language: 'en-US' }).langAttr, 'vi');
  assert.equal(runRuntimeWithNav({ language: 'en', lang: 'en' }, { language: 'vi-VN' }).langAttr, 'en');

  assert.equal(settingsPanel.buildSanitizedConfigExport({ language: 'auto' }).settings.language, 'auto');
  assert.equal(cdp.reconcileConfigAliases({ language: 'auto' }).language, 'auto');

  // pulse inline-fallback: prioritizes navigator.languages[0] & resets expLang when switching back to 'auto'
  const fbWin = {
    navigator: { language: 'vi-VN', languages: ['en-US', 'vi-VN'] },
    location: { pathname: '/' },
    document: { documentElement: { getAttribute: () => null }, querySelector: () => null, querySelectorAll: () => [] },
  };
  const fbCtrl = pulseInlineFallback.createTelemetryController({ window: fbWin, document: fbWin.document });
  fbCtrl.sync({ language: 'zh-CN', telemetryModule: 'auto' });
  fbCtrl.sync({ language: 'auto', telemetryModule: 'auto' });
  assert.ok(fbWin.agPulseHost && typeof fbWin.agPulseHost.getPreferences === 'function');
  return fbWin.agPulseHost.getPreferences().then((prefs) => {
    assert.equal(prefs.language, 'en');
    fbCtrl.destroy();
  });
});

test('i18n-ext-beta4 vi+en periodic picker copy removes low-power wording and labels 3D as high-load (0 CJK, 0 yue)', () => {
  const i18nExt = require('../src/runtime/i18n-ext-beta4.js');
  const CANONICAL_LOCALES = ['vi', 'en'];
  const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  const LOW_POWER_RE = /\u4f4e\u529f\u8017|low[\s-]?power|\u7701\u96fb\u529b|\uc800\uc804\ub825|bajo\s+consumo|basse\s+conso|sparsam|düşük\s+güç/i;

  assert.deepEqual([...i18nExt.LOCALES], CANONICAL_LOCALES, 'i18n-ext-beta4 must declare exact vi + en locales (0 yue)');
  assert.equal(i18nExt.LOCALES.includes('yue'), false, 'i18n-ext-beta4 must not include standalone yue');

  for (const loc of CANONICAL_LOCALES) {
    const s = i18nExt.getStrings(loc);
    for (const k of ['setPeriodicPickerDesc', 'optPeriodicOff', 'optPeriodicStandard', 'optPeriodic3d']) {
      assert.ok(typeof s[k] === 'string' && s[k].trim().length > 0, `i18n-ext-beta4[${loc}].${k} must be non-empty`);
      assert.equal(LOW_POWER_RE.test(s[k]), false, `i18n-ext-beta4[${loc}].${k} must not contain low-power wording: "${s[k]}"`);
      assert.equal(CJK_RE.test(s[k]), false, `i18n-ext-beta4[${loc}].${k} must contain 0 CJK chars: "${s[k]}"`);
    }
    assert.ok(s.optPeriodic3d.includes('3D'), `optPeriodic3d[${loc}] must retain 3D identifier`);
  }

  assert.equal(i18nExt.getStrings('vi').optPeriodicStandard, 'Tiêu chuẩn (Mặc định)');
  assert.equal(i18nExt.getStrings('vi').optPeriodic3d, 'Bàn phím 3D (Tải cao)');
  assert.equal(i18nExt.getStrings('en').optPeriodicStandard, 'Standard (Default)');
  assert.equal(i18nExt.getStrings('en').optPeriodic3d, '3D Keyboard (High Load)');
});
