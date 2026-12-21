import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));

const I18N_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-i18n.js');
const STYLES_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-styles.js');
const SHARE_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-share-card.js');
const ACTIONS_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-actions.js');
const ZONES_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-zones.js');
const TURN_BAR_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-turn-bar.js');
const BRIDGE_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-host-bridge.js');
const BTW_PATH = path.join(ROOT, 'context-menu-btw.js');
const OMNI_PATH = path.join(ROOT, 'vendor', 'omni-viewer', 'omni-client.js');

const stylesMod = require(STYLES_PATH);
const i18nMod = require(I18N_PATH);
const shareMod = require(SHARE_PATH);
const actionsMod = require(ACTIONS_PATH);
const zonesMod = require(ZONES_PATH);
const turnBarMod = require(TURN_BAR_PATH);
const btwMod = require(BTW_PATH);

function createCtxUiEnv({ lang = 'vi' } = {}) {
  const winListeners = [];
  const docListeners = [];
  const clipboardWrites = [];
  let selText = '';

  const matchOne = (el, sel) => {
    if (!el || el.nodeType !== 1) return false;
    const s = sel.trim();
    if (!s) return false;
    if (s.includes(',')) return s.split(',').some((p) => matchOne(el, p));
    if (s.includes(' ')) {
      const parts = s.split(/\s+/).filter(Boolean);
      if (!matchOne(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (cur && !matchOne(cur, parts[i])) cur = cur.parentElement;
        if (!cur) return false;
        cur = cur.parentElement;
      }
      return true;
    }
    let rem = s;
    for (const nm of rem.matchAll(/:not\(([^)]+)\)/g)) {
      if (matchOne(el, nm[1])) return false;
    }
    rem = rem.replace(/:not\([^)]+\)/g, '');
    const tm = rem.match(/^[a-zA-Z0-9-]+/);
    if (tm) {
      if (el.tagName.toLowerCase() !== tm[0].toLowerCase()) return false;
      rem = rem.slice(tm[0].length);
    }
    for (const im of rem.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
      if (el.id !== im[1]) return false;
    }
    rem = rem.replace(/#[a-zA-Z0-9_-]+/g, '');
    for (const cm of rem.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!el.classList.contains(cm[1])) return false;
    }
    rem = rem.replace(/\.[a-zA-Z0-9_-]+/g, '');
    for (const am of rem.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)) {
      if (!el.hasAttribute(am[1])) return false;
      if (am[2] !== undefined && el.getAttribute(am[1]) !== am[2]) return false;
    }
    return true;
  };

  function mk(tag) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      parentElement: null,
      isConnected: false,
      style: { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } },
      classList: {
        add: (...cs) => { cs.forEach((c) => c && classes.add(c)); attrs.set('class', [...classes].join(' ')); },
        remove: (...cs) => { cs.forEach((c) => classes.delete(c)); attrs.set('class', [...classes].join(' ')); },
        contains: (c) => classes.has(c),
        toggle: (c, f) => { const on = f === undefined ? !classes.has(c) : Boolean(f); if (on) classes.add(c); else classes.delete(c); attrs.set('class', [...classes].join(' ')); return on; },
      },
      get id() { return attrs.get('id') || ''; },
      set id(v) { if (v) attrs.set('id', String(v)); else attrs.delete('id'); },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
        if (classes.size) attrs.set('class', [...classes].join(' '));
        else attrs.delete('class');
      },
      _txt: '',
      get textContent() { return this._txt + this.children.map((c) => c.textContent).join(''); },
      set textContent(v) { this.children = []; this._txt = String(v ?? ''); },
      get firstChild() { return this.children[0] || null; },
      get nextElementSibling() {
        const sibs = this.parentNode?.children || [];
        const i = sibs.indexOf(this);
        return i >= 0 ? sibs[i + 1] || null : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'class') this.className = String(v);
        if (k === 'id') attrs.set('id', String(v));
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); if (k === 'class') classes.clear(); },
      appendChild(ch) {
        if (ch.parentNode) ch.parentNode.removeChild(ch);
        ch.parentNode = this;
        ch.parentElement = this;
        this.children.push(ch);
        const setConn = (n, val) => { n.isConnected = val; for (const c of n.children || []) setConn(c, val); };
        if (this.isConnected) setConn(ch, true);
        return ch;
      },
      insertBefore(ch, ref) {
        if (!ref) return this.appendChild(ch);
        if (ch.parentNode) ch.parentNode.removeChild(ch);
        const idx = this.children.indexOf(ref);
        if (idx < 0) return this.appendChild(ch);
        ch.parentNode = this;
        ch.parentElement = this;
        this.children.splice(idx, 0, ch);
        const setConn = (n, val) => { n.isConnected = val; for (const c of n.children || []) setConn(c, val); };
        if (this.isConnected) setConn(ch, true);
        return ch;
      },
      removeChild(ch) {
        const i = this.children.indexOf(ch);
        if (i >= 0) this.children.splice(i, 1);
        ch.parentNode = null;
        ch.parentElement = null;
        const setConn = (n) => { n.isConnected = false; for (const c of n.children || []) setConn(c); };
        setConn(ch);
        return ch;
      },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      contains(target) {
        let cur = target;
        while (cur) { if (cur === this) return true; cur = cur.parentNode; }
        return false;
      },
      matches(sel) { return matchOne(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) { if (cur.nodeType === 1 && matchOne(cur, sel)) return cur; cur = cur.parentElement; }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (c.nodeType === 1) { if (matchOne(c, sel)) out.push(c); walk(c); }
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
      removeEventListener(t, fn) {
        const arr = listeners.get(t);
        if (!arr) return;
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      },
      click() {
        const ev = { type: 'click', target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} };
        for (const fn of [...(listeners.get('click') || [])]) fn(ev);
      },
      focus() {},
      getBoundingClientRect() { return { left: 100, top: 200, right: 320, bottom: 230, width: 220, height: 180 }; },
    };
    return el;
  }

  const html = mk('html');
  html.isConnected = true;
  html.setAttribute('data-ag-cs-lang', lang);
  const head = mk('head');
  const body = mk('body');
  html.appendChild(head);
  html.appendChild(body);

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    visibilityState: 'visible',
    createElement: mk,
    createElementNS: (_ns, t) => mk(t),
    createTextNode: (v) => ({ nodeType: 3, textContent: String(v ?? ''), parentNode: null, parentElement: null }),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener(type, fn, opts) { docListeners.push({ type, fn, opts }); },
    removeEventListener(type, fn) {
      const i = docListeners.findIndex((r) => r.type === type && r.fn === fn);
      if (i >= 0) docListeners.splice(i, 1);
    },
  };

  const nav = {
    language: lang === 'vi' ? 'vi-VN' : 'en-US',
    clipboard: {
      async writeText(t) { clipboardWrites.push(String(t)); },
      async readText() { return clipboardWrites.at(-1) || ''; },
    },
  };

  const win = {
    document: doc,
    navigator: nav,
    location: { pathname: '/c/cid-ui-1' },
    innerWidth: 1280,
    innerHeight: 800,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    getSelection: () => ({ isCollapsed: !selText, toString: () => selText }),
    addEventListener(type, fn, opts) { winListeners.push({ type, fn, opts }); },
    removeEventListener(type, fn) {
      const i = winListeners.findIndex((r) => r.type === type && r.fn === fn);
      if (i >= 0) winListeners.splice(i, 1);
    },
    __agPrismContextMenuI18n: i18nMod,
    __agPrismContextMenuStyles: stylesMod,
    __agPrismContextMenuShareCard: shareMod,
    __agPrismContextMenuActions: actionsMod,
    __agPrismContextMenuZones: zonesMod,
    __agPrismContextMenuTurnBar: turnBarMod,
  };

  const ctl = btwMod.createContextMenuController({
    doc,
    win,
    nav,
    loc: win.location,
    i18n: i18nMod,
    styles: stylesMod,
    zones: zonesMod,
    actions: actionsMod,
    turnBar: turnBarMod,
    stepDelayMs: 0,
  });

  return { doc, win, mk, ctl, winListeners, docListeners, clipboardWrites, setSelection: (s) => { selText = s; } };
}

test('1. Ch16 CSS, modular file hygiene & compiled channel budget (<=120KB, 0B when disabled)', () => {
  const css = stylesMod.CONTEXT_MENU_CSS;
  assert.equal(/[^\x00-\x7F]/.test(css), false, 'CONTEXT_MENU_CSS must be 100% pure ASCII');
  assert.equal(/:has\(/.test(css), false, 'CONTEXT_MENU_CSS must have 0 :has(');
  assert.ok(css.includes('border-radius:12px !important'), 'Must enforce compact 12px outer radius');
  assert.ok(css.includes('min-height:28px !important'), 'Must enforce 28px compact row height');
  assert.ok(css.includes('var(--ag-prism-bg-popover)'), 'Must consume --ag-prism-bg-popover token');
  assert.ok(css.includes('.ag-cs-ctx-rail'), 'Must define top quick-action icon rail');
  assert.ok(css.includes('.ag-cs-turn-diff-btn'), 'Must style per-turn [Turn Diff] button');
  assert.ok(css.includes('.ag-cs-turn-more-btn'), 'Must style per-turn [...] button');
  assert.equal(css.includes('.is-primary'), false, 'Must abolish blue-box .is-primary highlight');

  const cjkRe = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
  for (const [abs, maxLines, maxBytes] of [
    [I18N_PATH, 800, 40960],
    [STYLES_PATH, 800, 40960],
    [SHARE_PATH, 800, 40960],
    [ACTIONS_PATH, 800, 40960],
    [ZONES_PATH, 800, 40960],
    [TURN_BAR_PATH, 800, 40960],
    [BRIDGE_PATH, 800, 40960],
    [BTW_PATH, 550, 40960],
  ]) {
    const buf = fs.readFileSync(abs);
    const src = buf.toString('utf8');
    const name = path.basename(abs);
    assert.equal(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, false, `${name} 0 BOM`);
    assert.equal(src.includes('\r\n'), false, `${name} pure LF`);
    assert.equal(cjkRe.test(src), false, `${name} 0 CJK`);
    assert.ok(src.split('\n').length <= maxLines, `${name} lines <= ${maxLines}`);
    assert.ok(buf.length <= maxBytes, `${name} bytes <= ${maxBytes}`);
    assert.equal(/\.\s*(?:innerHTML|outerHTML)\s*[+]?=(?!=)|\.\s*insertAdjacentHTML\s*\(|\bDOMParser\b/.test(src), false, `${name} 0 HTML sink`);
    assert.equal(/obsidian[- ]prism/i.test(src), false, `${name} 0 Obsidian Prism branding`);
    assert.equal(/\bspeechSynthesis\b|\bspeakText\b/.test(src), false, `${name} 0 TTS code`);
    assert.equal(/__agPrismSideStage|data-ag-ss-main-tab-btn|promptEnhancer|codexFlow|nativeSkin/.test(src), false, `${name} 0 excluded Ch23/Ch27/Ch28/Ch29 coupling`);
  }

  // Compiled Ch16 bundle stays <= 120 KB and emits 0 B when disabled
  const exprOn = cdp.buildContextMenuChannelExpression({ contextMenu: true });
  const bytesOn = Buffer.byteLength(exprOn, 'utf8');
  assert.ok(bytesOn > 20000 && bytesOn <= 122880, `Ch16 bundle ${bytesOn} B must be within 120 KB budget`);
  new vm.Script(exprOn);
  assert.equal(cdp.buildContextMenuChannelExpression({ contextMenu: false }), '', 'contextMenu:false must emit 0 B');
  assert.equal(cdp.buildContextMenuChannelExpression({ contextMenu: 'off' }), '', 'contextMenu:"off" must emit 0 B');
});

test('2. Unified Ch16 binds capture contextmenu on window, silent Shift passthrough, <=7 rows, prism-reflect bottom & submenu', () => {
  const env = createCtxUiEnv({ lang: 'vi' });
  const { doc, mk, ctl, winListeners } = env;

  const ctxRec = winListeners.find((r) => r.type === 'contextmenu');
  assert.ok(ctxRec && ctxRec.opts && ctxRec.opts.capture === true, 'Must register contextmenu on window with { capture: true }');
  assert.equal(ctl.isActive(), true);

  const conv = mk('div');
  conv.setAttribute('data-testid', 'conversation-view');
  conv.setAttribute('data-cascade-id', 'cid-m4-test');
  const msg = mk('div');
  msg.setAttribute('data-testid', 'assistant-message');
  msg.setAttribute('data-step-index', '3');
  msg.textContent = 'Refactor completed cleanly.';
  conv.appendChild(msg);
  doc.body.appendChild(conv);

  let prevented = 0, stoppedImm = 0;
  ctxRec.fn({
    target: msg, clientX: 200, clientY: 220, shiftKey: true, defaultPrevented: false,
    preventDefault() { prevented++; },
    stopImmediatePropagation() { stoppedImm++; },
    stopPropagation() {},
  });
  assert.equal(prevented, 0, 'Shift+Right-Click must pass through silently');
  assert.equal(ctl.isOpen(), false);

  const iframe = mk('iframe');
  doc.body.appendChild(iframe);
  ctxRec.fn({
    target: iframe, clientX: 100, clientY: 100, shiftKey: false, defaultPrevented: false,
    preventDefault() { prevented++; },
    stopImmediatePropagation() { stoppedImm++; },
    stopPropagation() {},
  });
  assert.equal(prevented, 0, 'iframe browser-hole must pass through untouched');
  assert.equal(ctl.isOpen(), false);

  ctxRec.fn({
    target: msg, clientX: 240, clientY: 200, shiftKey: false, defaultPrevented: false,
    preventDefault() { prevented++; },
    stopImmediatePropagation() { stoppedImm++; },
    stopPropagation() {},
  });
  assert.equal(prevented, 1);
  assert.equal(stoppedImm, 1);
  assert.equal(ctl.isOpen(), true);

  const menu = doc.querySelector('.ag-cs-ctx-menu');
  assert.ok(menu, 'Menu must mount in portal');
  assert.equal(menu.getAttribute('data-ag-cs-prism-box'), '1');
  assert.equal(menu.getAttribute('data-ag-cs-prism-reflect'), 'bottom');
  assert.equal(menu.getAttribute('data-ag-no-i18n'), '1');
  assert.equal(menu.querySelectorAll('footer, hr').length, 0, '0 <footer> Shift hint and 0 <hr>');
  assert.equal(/Shift\s*\+/i.test(menu.textContent || ''), false);

  const rail = menu.querySelector('.ag-cs-ctx-rail');
  const railBtns = menu.querySelectorAll('.ag-cs-ctx-rail-btn');
  const railLbls = menu.querySelectorAll('.ag-cs-ctx-rail-lbl');
  const mainItems = menu.querySelectorAll('.ag-cs-ctx-item');
  assert.ok(railBtns.length >= 1 && railBtns.length <= 4);
  assert.equal(rail?.getAttribute('data-count'), String(railBtns.length), 'rail must expose data-count matching action count');
  assert.equal(railLbls.length, railBtns.length, 'Every quick-action rail button must render a visible .ag-cs-ctx-rail-lbl');
  assert.ok(railLbls[0].textContent.trim().length > 0, 'Rail button label text must be non-empty');
  assert.ok(mainItems.length >= 1 && mainItems.length <= 5);
  assert.ok((railBtns.length ? 1 : 0) + mainItems.length <= 7, 'Total rows must stay <= 7');

  assert.equal(menu.querySelector('[data-ctx-action="forkSubmenu"]'), null, 'forkSubmenu retired');
  assert.equal(menu.querySelector('[data-ctx-action="shareCard"]'), null, 'long-image shareCard retired');
  const exportBtn = menu.querySelector('[data-ctx-action="exportMarkdown"]');
  assert.ok(exportBtn, 'Conversation menu must expose direct exportMarkdown action');

  ctl.sync({ enabled: false });
  assert.equal(ctl.isActive(), false);
  assert.equal(ctl.isOpen(), false);
  assert.equal(winListeners.filter((r) => r.type === 'contextmenu').length, 0);

  ctl.destroy();
  assert.equal(doc.getElementById('ag-prism-overlay-portal'), null, 'destroy() must remove empty portal');
});

test('3. Per-turn footer bar: conditional [Turn Diff] only when files modified + upward [...] menu + live vi/en switch', async () => {
  const env = createCtxUiEnv({ lang: 'vi' });
  const { doc, win, mk, ctl, clipboardWrites } = env;

  const conv = mk('div');
  conv.setAttribute('data-testid', 'conversation-view');

  const turnA = mk('div');
  turnA.setAttribute('data-testid', 'conversation-turn');
  const respA = mk('div');
  respA.setAttribute('data-testid', 'assistant-message');
  respA.textContent = 'Pure explanation answer.';
  const barA = mk('div');
  barA.setAttribute('data-testid', 'cascade-system-message-toolbar');
  barA.setAttribute('class', 'flex flex-col px-2');
  const barARow = mk('div');
  barARow.setAttribute('class', '-mx-1 flex flex-wrap items-center gap-x-1 pt-3');
  const barANative = mk('div');
  barANative.setAttribute('class', 'flex shrink-0 items-center');
  const barATs = mk('span');
  barATs.textContent = '8m ago';
  barARow.appendChild(barANative);
  barARow.appendChild(barATs);
  barA.appendChild(barARow);
  turnA.appendChild(respA);
  turnA.appendChild(barA);

  const turnB = mk('div');
  turnB.setAttribute('data-testid', 'conversation-turn');
  const respB = mk('div');
  respB.setAttribute('data-testid', 'assistant-message');
  respB.textContent = 'Updated src/app.js cleanly.';
  const barB = mk('div');
  barB.setAttribute('data-testid', 'cascade-system-message-toolbar');
  turnB.appendChild(respB);
  turnB.appendChild(barB);

  const turnC = mk('div');
  turnC.setAttribute('data-testid', 'conversation-turn');
  const diffChipC = mk('div');
  diffChipC.setAttribute('data-ag-diff-chip', '1');
  let chipCClicked = 0;
  diffChipC.click = () => { chipCClicked++; };
  const barC = mk('div');
  barC.setAttribute('data-testid', 'cascade-system-message-toolbar');
  turnC.appendChild(diffChipC);
  turnC.appendChild(barC);

  conv.appendChild(turnA);
  conv.appendChild(turnB);
  conv.appendChild(turnC);
  doc.body.appendChild(conv);

  let lsTurnDiffCalls = 0;
  win.__agPrismHostLsBridge = {
    readTurnMeta(el) {
      if (el === barB) return { cascadeId: 'cid-b', stepIndex: 7, steps: [{ toolName: 'replace_file_content', diffStats: { additions: 4, deletions: 1 } }] };
      if (el === barA) return { cascadeId: 'cid-a', stepIndex: 2, steps: [{ toolName: 'grep_search' }] };
      return null;
    },
    async callLs(method) {
      if (method === 'getTurnDiff') { lsTurnDiffCalls++; return { ok: true }; }
      return null;
    },
  };

  ctl.sync({ enabled: true });

  assert.equal(barA.querySelector('[data-ag-turn-act="turn-diff"]'), null, 'Pure Q&A turn must NOT show [Turn Diff]');
  const moreBtnA = barA.querySelector('[data-ag-turn-act="more"]');
  assert.ok(moreBtnA, 'Pure Q&A turn must mount [...]');
  assert.equal(moreBtnA.parentNode, barARow, '[...] must mount inline inside inner horizontal flex row');
  assert.equal(barARow.children.indexOf(moreBtnA) < barARow.children.indexOf(barATs), true);

  const diffBtnB = barB.querySelector('[data-ag-turn-act="turn-diff"]');
  const moreBtnB = barB.querySelector('[data-ag-turn-act="more"]');
  assert.ok(diffBtnB && moreBtnB);
  assert.equal(diffBtnB.querySelector('span').textContent, 'Thay đổi');

  const diffBtnC = barC.querySelector('[data-ag-turn-act="turn-diff"]');
  assert.ok(diffBtnC);
  diffBtnC.click();
  assert.equal(chipCClicked, 1);

  diffBtnB.click();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(lsTurnDiffCalls, 1);

  moreBtnB.click();
  const upMenu = doc.querySelector('[data-ag-turn-menu="1"]');
  assert.ok(upMenu);
  assert.equal(upMenu.getAttribute('data-ag-ctx-dir'), 'up');
  const actionIds = upMenu.querySelectorAll('[data-ctx-action]').map((b) => b.getAttribute('data-ctx-action'));
  assert.deepEqual(actionIds, ['exportMarkdown', 'btwTurn']);

  upMenu.querySelector('[data-ctx-action="exportMarkdown"]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(clipboardWrites.length, 1);
  assert.ok(clipboardWrites[0].includes('Updated src/app.js cleanly.'));

  ctl.sync({ lang: 'en' });
  assert.equal(diffBtnB.querySelector('span').textContent, 'Turn Diff');

  ctl.sync({ turnBarEnabled: false });
  assert.equal(doc.querySelectorAll('[data-ag-turn-act]').length, 0);
  assert.equal(ctl.isActive(), true);

  ctl.destroy();
  assert.equal(doc.querySelectorAll('[data-ag-turn-act]').length, 0);
});

test('4. Ch2 omni-client yields cleanly when Ch16 __agPrismContextMenu.isActive() is true', () => {
  const omniSrc = fs.readFileSync(OMNI_PATH, 'utf8');
  assert.ok(
    /function openContextMenuAt\([\s\S]{0,160}__agPrismContextMenu\?\.isActive\?\.\(\)/.test(omniSrc),
    'omni-client.js#openContextMenuAt must yield when __agPrismContextMenu.isActive() is true'
  );
});

test('5. Wave 4-B: turn-bar reads rect before appendChild and subscribes to __agDomBus low-priority throttle', () => {
  const env = createCtxUiEnv({ lang: 'en' });
  const { doc, win, mk } = env;

  const busSubs = [];
  let busUnsubbed = 0;
  win.__agDomBus = {
    subscribe(id, _cb, opts) {
      busSubs.push({ id, opts });
      return () => { busUnsubbed++; };
    },
  };

  const conv = mk('div');
  conv.setAttribute('data-testid', 'conversation-view');
  const turn = mk('div');
  turn.setAttribute('data-testid', 'conversation-turn');
  const bar = mk('div');
  bar.setAttribute('data-testid', 'cascade-system-message-toolbar');
  turn.appendChild(bar);
  conv.appendChild(turn);
  doc.body.appendChild(conv);

  const tb = turnBarMod.createTurnBarController({ doc, win });
  try {
    assert.equal(busSubs.length, 1);
    assert.equal(busSubs[0].id, 'ctx-turn-bar');
    assert.equal(busSubs[0].opts.priority, 'low');
    assert.equal(busSubs[0].opts.throttleMs, 200);

    const opOrder = [];
    const portal = mk('div');
    portal.id = 'ag-prism-overlay-portal';
    portal.setAttribute('id', 'ag-prism-overlay-portal');
    doc.body.appendChild(portal);
    const origAppend = portal.appendChild.bind(portal);
    portal.appendChild = (ch) => { opOrder.push('write:appendMenu'); return origAppend(ch); };
    const moreBtn = bar.querySelector('[data-ag-turn-act="more"]');
    moreBtn.getBoundingClientRect = () => {
      opOrder.push('read:triggerRect');
      return { left: 100, top: 300, right: 126, bottom: 326, width: 26, height: 26 };
    };
    tb.openUpwardMenu(bar, moreBtn);
    assert.ok(opOrder.indexOf('read:triggerRect') >= 0 && opOrder.indexOf('write:appendMenu') > opOrder.indexOf('read:triggerRect'));
    tb.closeMenu();
  } finally {
    tb.destroy();
    env.ctl.destroy();
  }
  assert.equal(busUnsubbed, 1);
});

test('6. PR #506: diff-chip openInSidebar uses mode:"workbench" for omni.openFile and bypasses inline-diff interception via data-ag-bypass-inline-diff', () => {
  const { createInlineDiffClient } = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-client.js'));
  const env = createCtxUiEnv({ lang: 'en' });
  const { doc, ctl } = env;
  const winListeners = [];
  const openFileCalls = [];
  const win = {
    document: doc,
    addEventListener: (t, fn, o) => winListeners.push({ t, fn, o }),
    removeEventListener: () => {},
    __agPrismInlineDiffCall: () => {},
    __agPrismHostLsBridge: { readStepMeta: () => ({ cascadeId: 'c1', stepIndex: 1, uri: '' }), callLs: async () => ({ lines: ['+ok'] }) },
  };
  const col = doc.createElement('div');
  col.className = 'flex flex-col';
  const row = doc.createElement('div');
  row.className = 'group flex w-full';
  row.setAttribute('data-ag-tool-row', '1');
  const chip = doc.createElement('button');
  chip.setAttribute('data-ag-diff-chip', '1');
  const badge = doc.createElement('span');
  badge.setAttribute('data-testid', 'diff-line-count');
  badge.textContent = '+1 -0';
  chip.appendChild(badge);
  row.appendChild(chip);
  col.appendChild(row);
  doc.body.appendChild(col);

  let nativeOpens = 0;
  chip.click = () => {
    let stopped = false;
    const ev = { target: chip, preventDefault() {}, stopPropagation() { stopped = true; }, stopImmediatePropagation() { stopped = true; } };
    for (const l of winListeners) if (l.t === 'click') l.fn(ev);
    if (!stopped) nativeOpens += 1;
  };

  const idc = createInlineDiffClient({ win, doc });
  try {
    // 1) Primary path: omni.openFile receives { mode: 'workbench' }
    const omni = { openFile: (p, opts) => { openFileCalls.push({ p, opts }); return true; } };
    const m1 = actionsMod.buildDiffChipFlatMenu(
      { zone: 'conversation', kind: 'diff-chip', target: chip, node: chip, uri: '/tmp/a.js', rawUri: '', isExpanded: false },
      { doc, win, env: { omni }, t: (k) => k, quoteToComposer: () => {}, openTurnAllDiffs: () => {} }
    );
    m1.find((i) => i.id === 'openInSidebar').run();
    assert.deepEqual(openFileCalls, [{ p: '/tmp/a.js', opts: { mode: 'workbench' } }]);

    // 2) Fallback path (no rawRef, zero global coupling): bypasses inline-diff interception and cleans attribute afterward
    const m2 = actionsMod.buildDiffChipFlatMenu(
      { zone: 'conversation', kind: 'diff-chip', target: chip, node: chip, uri: '', rawUri: '', isExpanded: false },
      { doc, win, env: {}, t: (k) => k, quoteToComposer: () => {}, openTurnAllDiffs: () => {} }
    );
    m2.find((i) => i.id === 'openInSidebar').run();
    assert.equal(nativeOpens, 1, 'openInSidebar fallback must invoke host native click');
    assert.equal(idc.getDebugState().inlineDiffToggleCount, 0, 'openInSidebar fallback must not toggle inline-diff');
    assert.equal(chip.hasAttribute('data-ag-bypass-inline-diff'), false, 'temporary bypass attribute must be cleaned after click');
  } finally {
    idc.destroy();
    ctl.destroy();
  }
});
