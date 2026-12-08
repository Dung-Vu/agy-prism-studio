import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const builders = require('../src/channels/builders-ch24.cjs');
const cgI18n = require('../vendor/context-guard/context-guard-i18n.js');
const cgShield = require('../vendor/context-guard/context-guard-shield.js');
const cgClient = require('../vendor/context-guard/context-guard-client.js');

const CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const HTML_SINK_RE = /\.\s*(?:innerHTML|outerHTML)\s*[+]?=|\.\s*insertAdjacentHTML\s*\(/;

function createMockCgEnv({ cascadeId = 'cid-guard-1', language = 'en' } = {}) {
  let listenerBalance = 0;

  function makeEl(tagName = 'div') {
    const attrs = new Map();
    const handlers = new Map();
    const children = [];
    let _text = '';
    const el = {
      tagName: tagName.toUpperCase(), nodeType: 1, id: '', className: '',
      children, childNodes: children, parentNode: null, hidden: false, disabled: false,
      isConnected: true, value: '', style: {}, shadowRoot: null,
      get textContent() { return _text || children.map((c) => c.textContent).join(''); },
      set textContent(v) { _text = String(v ?? ''); },
      setAttribute(k, v) { attrs.set(String(k), String(v)); if (k === 'id') el.id = String(v); },
      getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
      hasAttribute(k) { return attrs.has(String(k)); },
      removeAttribute(k) { attrs.delete(String(k)); },
      appendChild(c) { if (!c) return c; c.parentNode = el; c.isConnected = el.isConnected; children.push(c); return c; },
      append(...nodes) { for (const n of nodes) el.appendChild(n); },
      insertBefore(n, ref) {
        n.parentNode = el; n.isConnected = el.isConnected;
        const idx = children.indexOf(ref);
        if (idx >= 0) children.splice(idx, 0, n); else children.push(n);
        return n;
      },
      remove() {
        if (el.parentNode) {
          const i = el.parentNode.children.indexOf(el);
          if (i >= 0) el.parentNode.children.splice(i, 1);
          el.parentNode = null;
        }
        el.isConnected = false;
      },
      contains(node) { return node === el || children.some((c) => c === node || c.contains?.(node)); },
      matches(sel) {
        return String(sel).split(',').map((s) => s.trim()).filter(Boolean).some((p) => {
          if (p.startsWith('#')) return el.id === p.slice(1);
          if (p.startsWith('.')) return el.className.split(/\s+/).includes(p.slice(1));
          const ma = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(p);
          if (ma) return ma[2] !== undefined ? el.getAttribute(ma[1]) === ma[2] : el.hasAttribute(ma[1]);
          const mp = /^\[([a-zA-Z0-9_-]+)\*="([^"]*)"\]$/.exec(p);
          if (mp) return String(el.getAttribute(mp[1]) || '').includes(mp[2]);
          const ms = /^\[([a-zA-Z0-9_-]+)\^="([^"]*)"\]$/.exec(p);
          if (ms) return String(el.getAttribute(ms[1]) || '').startsWith(ms[2]);
          const mb = /^([a-zA-Z0-9]+)\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(p);
          if (mb) return el.tagName.toLowerCase() === mb[1].toLowerCase() && (mb[3] !== undefined ? el.getAttribute(mb[2]) === mb[3] : el.hasAttribute(mb[2]));
          return el.tagName.toLowerCase() === p.toLowerCase();
        });
      },
      closest(sel) { for (let cur = el; cur; cur = cur.parentNode) { if (cur.matches?.(sel)) return cur; } return null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => { for (const c of n.children || []) { if (c.matches?.(sel)) out.push(c); walk(c); } };
        walk(el);
        return out;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      addEventListener(ev, fn, opts) { if (!handlers.has(ev)) handlers.set(ev, []); handlers.get(ev).push({ fn, opts }); listenerBalance += 1; },
      removeEventListener(ev, fn) {
        const arr = handlers.get(ev);
        if (!arr) return;
        const i = arr.findIndex((x) => x.fn === fn);
        if (i >= 0) { arr.splice(i, 1); listenerBalance -= 1; }
      },
      dispatchEvent(ev) {
        const evt = typeof ev === 'object' ? ev : { type: String(ev) };
        if (!evt.target) evt.target = el;
        evt.preventDefault = evt.preventDefault || (() => {});
        evt.stopPropagation = evt.stopPropagation || (() => {});
        for (const h of [...(handlers.get(evt.type) || [])]) h.fn(evt);
        return true;
      },
      click() { el.dispatchEvent({ type: 'click', target: el }); },
      focus() {}, blur() {},
    };
    return el;
  }

  class ViewportProto {
    constructor() { this._scrollTop = 180; this.scrollHeight = 2000; this.clientHeight = 500; }
    get scrollTop() { return this._scrollTop; }
    set scrollTop(v) { this._scrollTop = Math.max(0, Number(v) || 0); }
    scrollTo(_x, y) { this._scrollTop = Number(y) || 0; }
    scroll(_x, y) { this._scrollTop = Number(y) || 0; }
    scrollBy(_x, y) { this._scrollTop += Number(y) || 0; }
  }

  const html = makeEl('html');
  if (language) html.setAttribute('data-ag-cs-lang', language);
  const head = makeEl('head'), body = makeEl('body');
  html.append(head, body);

  const convView = makeEl('div');
  convView.setAttribute('data-testid', 'conversation-view');
  if (cascadeId) convView.setAttribute('data-cascade-id', cascadeId);

  const viewport = Object.assign(Object.create(ViewportProto.prototype), makeEl('div'), { _scrollTop: 180, scrollHeight: 2000, clientHeight: 500 });
  viewport.setAttribute('data-testid', 'autoscroll-viewport');
  const uBubble = makeEl('div');
  uBubble.setAttribute('data-testid', 'user-message-bubble');
  uBubble.textContent = 'Refactor scheduler with secret sk-abcdefghijklmnopqrstuvwxyz1234 and Bearer token_secret_value_123';
  const aBubble = makeEl('div');
  aBubble.setAttribute('data-testid', 'planner-response-text');
  aBubble.textContent = 'Finished step 1.';

  const inputBox = makeEl('div');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  const editor = makeEl('textarea');
  editor.setAttribute('data-testid', 'composer-editor-input');
  inputBox.appendChild(editor);
  convView.append(viewport, uBubble, aBubble, inputBox);
  body.appendChild(convView);

  const pulseHost = makeEl('div');
  pulseHost.setAttribute('id', 'ag-prism-pulse-bar');
  const shadow = makeEl('shadow-root');
  const ctxCard = makeEl('div'); ctxCard.setAttribute('id', 'context-card');
  const ctxNote = makeEl('div'); ctxNote.setAttribute('id', 'context-note');
  ctxCard.appendChild(ctxNote);
  shadow.appendChild(ctxCard);
  shadow.getElementById = (id) => shadow.querySelector(`#${id}`);
  pulseHost.shadowRoot = shadow;
  body.appendChild(pulseHost);

  const ssMap = new Map();
  const ss = { getItem: (k) => (ssMap.has(k) ? ssMap.get(k) : null), setItem: (k, v) => ssMap.set(k, String(v)), removeItem: (k) => ssMap.delete(k) };
  const doc = {
    documentElement: html, head, body, title: 'Antigravity',
    createElement: (t) => makeEl(t),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    getElementById: (id) => html.querySelector(`#${id}`),
    addEventListener: (ev, fn, o) => html.addEventListener(ev, fn, o),
    removeEventListener: (ev, fn, o) => html.removeEventListener(ev, fn, o),
    dispatchEvent: (ev) => html.dispatchEvent(ev),
  };

  const domBusSubs = new Set();
  const win = {
    document: doc,
    location: { protocol: 'https:', href: 'https://127.0.0.1/?project=p1', pathname: '/', search: '?project=p1', hash: '' },
    navigator: { language: language || '' },
    sessionStorage: ss, top: null, self: null,
    Event: class MockEvent { constructor(type) { this.type = type; } },
    __agPrismDomBus: { subscribe(_name, cb) { domBusSubs.add(cb); return () => domBusSubs.delete(cb); } },
    get domBusCount() { return domBusSubs.size; },
    get listenerBalance() { return listenerBalance; },
  };
  win.top = win; win.self = win;
  return { win, doc, editor, convView, viewport, shadow, ctxCard, body, makeEl, sessionStorage: ss };
}

test('Ch24 i18n is strictly bilingual vi+en (vi default, en fallback) and all 5 files obey hygiene & size laws', () => {
  assert.deepEqual([...cgI18n.LOCALES], ['vi', 'en']);
  assert.equal(cgI18n.resolveLocaleIdx('vi'), 0);
  assert.equal(cgI18n.resolveLocaleIdx('vi-VN'), 0);
  assert.equal(cgI18n.resolveLocaleIdx('tieng viet'), 0);
  assert.equal(cgI18n.resolveLocaleIdx('en'), 1);
  assert.equal(cgI18n.resolveLocaleIdx('en-US'), 1);
  assert.equal(cgI18n.resolveLocaleIdx('', null, null), 0, 'empty locale defaults to vi');
  assert.equal(cgI18n.resolveLocaleIdx('fr-FR'), 1, 'unsupported locale falls back to en');
  assert.equal(cgI18n.resolveLocaleIdx('yue-HK'), 1, 'yue falls back to en');

  const { doc: viDoc, win: viWin } = createMockCgEnv({ language: 'vi' });
  assert.equal(cgI18n.resolveLocaleIdx('auto', viDoc, viWin), 0);
  const { doc: enDoc, win: enWin } = createMockCgEnv({ language: 'en' });
  assert.equal(cgI18n.resolveLocaleIdx('auto', enDoc, enWin), 1);

  for (const [key, vals] of Object.entries(cgI18n.COPY)) {
    assert.equal(vals.length, 2, `COPY.${key} must have exactly 2 columns [vi, en]`);
    for (const v of vals) {
      assert.ok(typeof v === 'string' && v.length > 0, `COPY.${key} must be non-empty`);
      assert.equal(CJK_RE.test(v), false, `COPY.${key} leaked CJK`);
    }
    assert.equal(cgI18n.getCopyText(key, 0), vals[0]);
    assert.equal(cgI18n.getCopyText(key, 1), vals[1]);
    assert.equal(cgI18n.getCopyText(key, 99), vals[1]);
  }

  for (const rel of [
    'vendor/context-guard/context-guard-i18n.js',
    'vendor/context-guard/context-guard-shield.js',
    'vendor/context-guard/context-guard-client.js',
    'src/channels/builders-ch24.cjs',
    'test/context-guard.test.mjs',
  ]) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    const txt = buf.toString('utf8');
    assert.ok(buf.length <= 40960, `${rel} exceeds 40KB (${buf.length} B)`);
    assert.ok(txt.split('\n').length <= 800, `${rel} exceeds 800 lines (${txt.split('\n').length})`);
    assert.equal(txt.includes('\r'), false, `${rel} contains CRLF`);
    assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false, `${rel} has UTF-8 BOM`);
    assert.equal(CJK_RE.test(txt), false, `${rel} contains CJK/fullwidth chars`);
    if (!rel.startsWith('test/')) {
      assert.equal(HTML_SINK_RE.test(txt), false, `${rel} must have 0 HTML sink writes`);
      assert.equal(/:has\(/.test(txt), false, `${rel} must contain 0 :has(`);
      assert.equal(/\beval\s*\(|\bnew\s+Function\b/.test(txt), false, `${rel} must contain 0 eval/new Function`);
      assert.equal(/new\s+(?:win\.)?MutationObserver\b/.test(txt), false, `${rel} must contain 0 MutationObserver`);
    }
  }
});

test('Ch24 builder defaults off to 0B, compiles <= 64 KiB with targetHash, mounts in VM, and cleans up with 0 residue', () => {
  assert.equal(builders.shouldEnableContextGuard({}), false);
  assert.equal(builders.shouldEnableContextGuard({ contextGuard: 'off' }), false);
  assert.equal(builders.shouldEnableContextGuard({ contextGuard: false }), false);
  assert.equal(builders.shouldEnableContextGuard({ contextGuard: 'on' }), true);
  assert.equal(builders.shouldEnableContextGuard({ contextGuard: true }), true);
  assert.equal(builders.buildContextGuardChannelExpression({}), '');
  assert.equal(builders.buildContextGuardChannelExpression({ contextGuard: 'off' }), '');

  const code = builders.buildContextGuardChannelExpression(
    { contextGuard: 'on', compactThreshold: '85', language: 'vi' },
    { noCache: true }
  );
  const compiledBytes = Buffer.byteLength(code, 'utf8');
  assert.ok(compiledBytes > 1000 && compiledBytes <= 65536, `Ch24 payload ${compiledBytes} B must be <= 65536 B`);
  assert.match(code, /\bconst\s+targetHash\s*=\s*"([^"]+)"/);
  assert.equal(HTML_SINK_RE.test(code), false);
  assert.equal(/:has\(/.test(code), false);
  assert.equal(CJK_RE.test(code), false);

  const factoryBuilder = builders.createContextGuardChannelBuilder({
    readConfig: () => ({ contextGuard: 'on', compactThreshold: '90', language: 'en' }),
  });
  assert.equal(factoryBuilder.shouldEnableContextGuard(), true);
  assert.ok(factoryBuilder.buildContextGuardChannelExpression({ noCache: true }).length > 1000);

  const { win, doc, sessionStorage, ctxCard } = createMockCgEnv({ language: 'vi' });
  const ctx = vm.createContext({
    globalThis: null, window: win, document: doc, sessionStorage,
    setTimeout, clearTimeout, setInterval, clearInterval, URL, Map, Set, Promise, Object, Array, JSON, Error, Date, Number, String, Boolean, RegExp, Math, Symbol,
  });
  ctx.globalThis = ctx; ctx.window = win; win.globalThis = ctx;

  const res = vm.runInContext(code, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.status, 'mounted');
  assert.ok(ctx.__agPrismContextGuard);
  assert.equal(win.__agSessionGuardOwner, 'agy-prism-studio');
  assert.equal(ctx.__agPrismContextGuard.getDebugState().threshold, '85');
  const sec = ctxCard.querySelector('[data-testid="ag-prism-context-guard-sec"]');
  assert.ok(sec);
  assert.equal(sec.querySelector('.ag-pcg-lbl').textContent, cgI18n.COPY.title[0]);
  assert.equal(win.domBusCount, 1);

  const reuseRes = vm.runInContext(code, ctx);
  assert.equal(reuseRes.ok, true);
  assert.equal(reuseRes.reused, true);

  // Live config off skips & tears down cleanly
  win.__agPrism = { getState: () => ({ cfg: { contextGuard: 'off' } }) };
  const offRes = vm.runInContext(code, ctx);
  assert.equal(offRes.ok, true);
  assert.equal(offRes.status, 'off');
  assert.equal(offRes.skippedByLiveCfg, true);
  delete win.__agPrism;

  // Remount then verify CONTEXT_GUARD_REMOVE_EXPRESSION removes all globals & DOM nodes
  assert.equal(vm.runInContext(code, ctx).status, 'mounted');
  const rmRes = vm.runInContext(builders.CONTEXT_GUARD_REMOVE_EXPRESSION, ctx);
  assert.equal(rmRes.ok, true);
  assert.equal(rmRes.status, 'off');
  for (const k of ['__agPrismContextGuard', '__agPrismContextGuardShield', '__agPrismContextGuardFactory', '__agPrismContextGuardI18n', '__agPrismContextGuardPending']) {
    assert.equal(ctx[k], undefined);
    assert.equal(win[k], undefined);
  }
  assert.equal(win.__agSessionGuardOwner, undefined);
  assert.equal(ctxCard.querySelector('[data-testid="ag-prism-context-guard-sec"]'), null);
  assert.equal(win.domBusCount, 0);
});

test('Ch24 countdown banner supports bilingual vi+en, Snooze 2m, Cancel, pill re-arm, Compact Now, and auto-trigger', async () => {
  let now = 10000;
  let compactCalls = 0;
  const { win, doc } = createMockCgEnv({ language: 'vi' });
  const ctrl = cgClient.createContextGuardController({
    win, doc, enabled: true, compactThreshold: '80', lang: 'vi',
    now: () => now, countdownMs: 60, scrollSettleMs: 0, snoozeMs: 120000, autoPoll: false,
    getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: 0.84, compactedCount: 0, streaming: false, draft: '', pendingApproval: false }),
    onSubmitCompact: () => { compactCalls += 1; },
  });

  await ctrl.evaluateNow();
  const banner = doc.querySelector('[data-testid="ag-prism-context-guard-countdown"]');
  assert.ok(banner);
  assert.ok(banner.querySelector('.ag-pcg-cd-msg').textContent.includes(cgI18n.COPY.countdownPrefix[0]));
  assert.equal(compactCalls, 0);
  assert.equal(ctrl.getDebugState().countdownActive, true);

  ctrl.sync({ lang: 'en' });
  assert.ok(banner.querySelector('.ag-pcg-cd-msg').textContent.includes(cgI18n.COPY.countdownPrefix[1]));

  banner.querySelector('[data-ag-pcg-act="snooze-countdown"]').click();
  assert.equal(doc.querySelector('[data-testid="ag-prism-context-guard-countdown"]'), null);
  await ctrl.evaluateNow();
  assert.equal(ctrl.getDebugState().countdownActive, false);

  now += 125000;
  await ctrl.evaluateNow();
  const banner2 = doc.querySelector('[data-testid="ag-prism-context-guard-countdown"]');
  assert.ok(banner2);
  banner2.querySelector('[data-ag-pcg-act="cancel-countdown"]').click();
  assert.equal(ctrl.getDebugState().countdownActive, false);
  await ctrl.evaluateNow();
  assert.equal(ctrl.getDebugState().countdownActive, false);

  doc.querySelector('#ag-prism-pulse-bar').shadowRoot.querySelector('button[data-ag-pcg-th="75"]').click();
  await ctrl.evaluateNow();
  const banner3 = doc.querySelector('[data-testid="ag-prism-context-guard-countdown"]');
  assert.ok(banner3);
  banner3.querySelector('[data-ag-pcg-act="compact-now"]').click();
  assert.equal(compactCalls, 1);

  const { win: w2, doc: d2 } = createMockCgEnv({ cascadeId: 'cid-auto-2', language: 'en' });
  let autoCount = 0;
  const ctrl2 = cgClient.createContextGuardController({
    win: w2, doc: d2, enabled: true, compactThreshold: '80', lang: 'en',
    countdownMs: 35, scrollSettleMs: 0, autoPoll: false,
    getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: 0.88, compactedCount: 0, streaming: false, draft: '', pendingApproval: false }),
    onSubmitCompact: () => { autoCount += 1; },
  });
  await ctrl2.evaluateNow();
  assert.equal(autoCount, 0);
  await new Promise((r) => setTimeout(r, 75));
  assert.equal(autoCount, 1);

  ctrl.destroy();
  ctrl2.destroy();
});

test('Ch24 safety blockers (draft, pending approval, streaming) and Lexical rollback guard auto-compact', async () => {
  const { win, doc, body, editor, convView, makeEl } = createMockCgEnv({ cascadeId: '11111111-2222-3333-4444-555555555555' });
  let compactCalls = 0;
  const ctrl = cgClient.createContextGuardController({
    win, doc, enabled: true, compactThreshold: '80', lang: 'en',
    countdownMs: 65, scrollSettleMs: 0, autoPoll: false,
    getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: 0.9, compactedCount: 0 }),
    onSubmitCompact: () => { compactCalls += 1; },
  });
  const resetCd = () => {
    ctrl.cancelCountdown();
    doc.querySelector('#ag-prism-pulse-bar').shadowRoot.querySelector('button[data-ag-pcg-th="80"]').click();
  };

  editor.value = 'unsent user prompt';
  await ctrl.evaluateNow();
  assert.equal(ctrl.getDebugState().blockedReason, 'draft-present');
  assert.equal(ctrl.getDebugState().countdownActive, false);
  editor.value = '';

  const roCard = makeEl('div');
  roCard.setAttribute('data-testid', 'ask-question-entry-readonly');
  const disBtn = makeEl('button');
  disBtn.setAttribute('aria-disabled', 'true');
  disBtn.setAttribute('data-testid', 'run-command-button');
  roCard.appendChild(disBtn);
  convView.appendChild(roCard);
  await ctrl.evaluateNow();
  assert.equal(ctrl.getDebugState().countdownActive, true);
  roCard.remove(); resetCd();

  const liveAppr = makeEl('div');
  liveAppr.setAttribute('data-testid', 'run-command-confirm-button');
  convView.appendChild(liveAppr);
  await ctrl.evaluateNow();
  assert.equal(ctrl.getDebugState().blockedReason, 'pending-approval');
  assert.equal(ctrl.getDebugState().countdownActive, false);
  liveAppr.remove();

  const inertCancelFactories = [
    () => { const b = makeEl('button'); b.setAttribute('data-testid', 'cancel-button'); b.className = 'btn hidden'; convView.appendChild(b); return b; },
    () => { const b = makeEl('button'); b.setAttribute('data-testid', 'stop-button'); b.disabled = true; convView.appendChild(b); return b; },
    () => { const b = makeEl('button'); b.setAttribute('data-testid', 'input-cancel-button'); b.setAttribute('aria-disabled', 'true'); convView.appendChild(b); return b; },
    () => { const b = makeEl('button'); b.setAttribute('data-testid', 'cancel-button'); b.getBoundingClientRect = () => ({ width: 0, height: 0 }); convView.appendChild(b); return b; },
    () => { const d = makeEl('div'); d.setAttribute('role', 'dialog'); const b = makeEl('button'); b.setAttribute('data-testid', 'cancel-button'); d.appendChild(b); body.appendChild(d); return d; },
    () => { const o = makeEl('div'); o.className = 'agy-overlay'; const b = makeEl('button'); b.setAttribute('data-testid', 'cancel-button'); o.appendChild(b); convView.appendChild(o); return o; },
  ];
  for (const mount of inertCancelFactories) {
    const node = mount();
    await ctrl.evaluateNow();
    assert.equal(ctrl.getDebugState().blockedReason, '');
    assert.equal(ctrl.getDebugState().countdownActive, true);
    node.remove(); resetCd();
  }

  const liveCancel = makeEl('button');
  liveCancel.setAttribute('data-testid', 'cancel-button');
  liveCancel.checkVisibility = () => true;
  liveCancel.getBoundingClientRect = () => ({ width: 24, height: 24 });
  convView.appendChild(liveCancel);
  await ctrl.evaluateNow();
  assert.equal(ctrl.getDebugState().blockedReason, 'streaming');
  assert.equal(ctrl.getDebugState().countdownActive, false);
  liveCancel.remove();

  await ctrl.evaluateNow();
  assert.equal(ctrl.getDebugState().countdownActive, true);
  editor.value = 'typing mid-countdown';
  await new Promise((r) => setTimeout(r, 105));
  assert.equal(compactCalls, 0);
  assert.equal(ctrl.getDebugState().blockedReason, 'draft-present');
  ctrl.destroy();

  for (const mode of ['late-approval', 'destroy']) {
    const { win: wL, doc: dL, convView: cvL, makeEl: mkL } = createMockCgEnv({ cascadeId: '22222222-2222-3333-4444-555555555555' });
    const box = dL.querySelector('[data-testid="agent-input-box"]');
    dL.querySelector('[data-testid="composer-editor-input"]').remove();
    const lexEd = mkL('div');
    lexEd.setAttribute('data-lexical-editor', 'true');
    lexEd.setAttribute('contenteditable', 'true');
    box.appendChild(lexEd);
    let sends = 0;
    const sendBtn = mkL('button');
    sendBtn.setAttribute('data-testid', 'input-send-button');
    sendBtn.click = () => { sends += 1; };
    box.appendChild(sendBtn);

    const ctrlL = cgClient.createContextGuardController({
      win: wL, doc: dL, enabled: true, compactThreshold: '80',
      countdownMs: 0, scrollSettleMs: 0, slashPollMs: 25, slashSubmitDelayMs: 25, autoPoll: false,
    });
    const r = ctrlL.triggerSilentCompact();
    assert.equal(r.ok, true);
    assert.equal(r.pendingSlashOption, true);
    assert.equal(lexEd.textContent, '/compact');

    if (mode === 'late-approval') {
      const appr = mkL('div');
      appr.setAttribute('data-testid', 'command-approval-card');
      cvL.appendChild(appr);
      await new Promise((r2) => setTimeout(r2, 110));
      ctrlL.destroy();
    } else {
      ctrlL.destroy();
      assert.equal(lexEd.textContent, '');
      await new Promise((r2) => setTimeout(r2, 90));
    }
    assert.equal(sends, 0);
    assert.equal(lexEd.textContent, '');
  }

  // Lexical slash-chip conversion: selecting /compact replaces text with chip text "compact" & enables send-button async
  {
    const { win: wC, doc: dC, makeEl: mkC } = createMockCgEnv({ cascadeId: '33333333-3333-4444-5555-666666666666' });
    const box = dC.querySelector('[data-testid="agent-input-box"]');
    dC.querySelector('[data-testid="composer-editor-input"]').remove();
    const lexEd = mkC('div'); lexEd.setAttribute('data-lexical-editor', 'true'); lexEd.setAttribute('contenteditable', 'true'); box.appendChild(lexEd);
    let sends = 0;
    const sendBtn = mkC('button'); sendBtn.setAttribute('data-testid', 'send-button'); sendBtn.disabled = true;
    sendBtn.click = () => { sends += 1; lexEd.textContent = ''; }; box.appendChild(sendBtn);
    const opt = mkC('div'); opt.setAttribute('id', 'typeahead-item-0'); opt.setAttribute('role', 'option');
    const lbl = mkC('span'); lbl.setAttribute('data-testid', 'menu-option-label'); lbl.textContent = 'compact';
    lbl.click = () => { lexEd.textContent = '\u200Bcompact\u00A0'; setTimeout(() => { sendBtn.disabled = false; }, 20); };
    opt.appendChild(lbl); dC.body.appendChild(opt);
    const ctrlC = cgClient.createContextGuardController({
      win: wC, doc: dC, enabled: true, compactThreshold: '80',
      countdownMs: 0, scrollSettleMs: 0, slashPollMs: 10, slashSubmitDelayMs: 15, autoPoll: false,
    });
    assert.equal(ctrlC.triggerSilentCompact().ok, true);
    await new Promise((r2) => setTimeout(r2, 90));
    assert.equal(sends, 1, 'Must click send-button after Lexical converts /compact to chip text "compact"');
    assert.equal(lexEd.textContent, '');
    ctrlC.destroy();
  }
});

test('Ch24 scroll-shield pins viewport with 0 residue, releases on .agy-scroll-bottom, and /clear handoff redacts secrets', async () => {
  const PENDING_KEY = 'agPrism.pendingCleanRestart.v1';
  const { win, doc, viewport, editor, convView, sessionStorage, makeEl } = createMockCgEnv({ cascadeId: '', language: 'vi' });
  const hadOwnBefore = Object.prototype.hasOwnProperty.call(viewport, 'scrollTop');

  let activeShield = null;
  const shieldOpts = () => ({
    doc, nowFn: () => Date.now(), shieldMs: 500, maxMs: 2000,
    getStartCid: () => 'cid-guard-1', detectCascadeId: () => 'cid-guard-1',
    isStreaming: () => false, isDestroyed: () => false,
    onUserScrollAt: () => {}, getActiveShield: () => activeShield, setActiveShield: (h) => { activeShield = h; },
    findConvView: () => doc.querySelector('[data-testid="conversation-view"]'),
  });

  const shield = cgShield.engageScrollShield(shieldOpts());
  assert.equal(shield.active, true);
  viewport.scrollTop = 9999; viewport.scrollTo(0, 9999);
  assert.equal(viewport.scrollTop, 180);
  shield.release();
  assert.equal(shield.active, false);
  assert.equal(Object.prototype.hasOwnProperty.call(viewport, 'scrollTop'), hadOwnBefore);

  const sh2 = cgShield.engageScrollShield(shieldOpts());
  const hostScrollTo = () => 'host-owned';
  Object.defineProperty(viewport, 'scrollTo', { configurable: true, writable: true, value: hostScrollTo });
  sh2.release();
  assert.equal(viewport.scrollTo, hostScrollTo);
  delete viewport.scrollTo;

  const sh3 = cgShield.engageScrollShield(shieldOpts());
  const sbBtn = makeEl('button'); sbBtn.className = 'agy-scroll-bottom';
  convView.appendChild(sbBtn);
  doc.dispatchEvent({ type: 'pointerdown', target: sbBtn });
  assert.equal(sh3.active, false);
  sbBtn.remove();

  assert.deepEqual(cgShield.parseClearCommand('/clear'), { mode: 'keep', focus: '' });
  assert.deepEqual(cgShield.parseClearCommand('/clear blank'), { mode: 'blank', focus: '' });
  assert.deepEqual(cgShield.parseClearCommand('/clear focus tests'), { mode: 'keep', focus: 'focus tests' });
  const red = cgShield.parseClearCommand('/clear check api_key=my_secret_value_123 and https://alice:pass123@example.com/?token=tok_abc');
  assert.equal(red.focus.includes('my_secret_value_123'), false);
  assert.equal(red.focus.includes('pass123'), false);
  assert.equal(red.focus.includes('tok_abc'), false);

  let navPayload = null;
  const ctrl = cgClient.createContextGuardController({
    win, doc, enabled: true, lang: 'vi', autoPoll: false,
    clearInitialDelayMs: 15, clearRetryMs: 15,
    onNavigateNewConversation: (p) => { navPayload = p; },
  });
  editor.value = '/clear finish Ch24';
  doc.dispatchEvent({ type: 'keydown', key: 'Enter', target: editor });
  assert.equal(editor.value, '');
  assert.ok(navPayload?.prompt.includes(cgI18n.COPY.briefHead[0]));
  assert.equal(navPayload.prompt.includes('sk-abcdefghijklmnopqrstuvwxyz1234'), false);
  assert.equal(navPayload.prompt.includes('token_secret_value_123'), false);
  assert.match(navPayload.prompt, /\[REDACTED_TOKEN\]/);
  assert.match(navPayload.prompt, /Bearer \[REDACTED\]/);
  assert.ok(sessionStorage.getItem(PENDING_KEY));

  await new Promise((r) => setTimeout(r, 35));
  await ctrl.evaluateNow();
  assert.equal(editor.value, '');
  assert.ok(sessionStorage.getItem(PENDING_KEY));

  for (const b of convView.querySelectorAll('[data-testid="user-message-bubble"], [data-testid="planner-response-text"]')) b.remove();
  await new Promise((r) => setTimeout(r, 45));
  assert.ok(editor.value.includes(cgI18n.COPY.briefHead[0]));
  assert.ok(editor.value.includes('finish Ch24'));
  assert.equal(sessionStorage.getItem(PENDING_KEY), null);

  const u2 = makeEl('div'); u2.setAttribute('data-testid', 'user-message-bubble'); u2.textContent = 'pending test';
  convView.appendChild(u2); editor.value = '';
  ctrl.triggerCleanRestart({ mode: 'keep', focus: 'cancel on destroy' });
  assert.ok(sessionStorage.getItem(PENDING_KEY));
  ctrl.destroy();
  assert.equal(sessionStorage.getItem(PENDING_KEY), null);
});

test('Ch24 domBus typing isolation, instant session switch (data-cascade-id + pushState + Fiber) & cross-pane safety', async () => {
  const domBusMod = require('../src/runtime/dom-bus.js');
  const CID_1 = '11111111-1111-4111-8111-111111111111';
  const CID_2 = '22222222-2222-4222-8222-222222222222';
  const CID_3 = '33333333-3333-4333-8333-333333333333';

  const makeMoClass = (mos) => class {
    constructor(cb) { this.cb = cb; this.connected = false; mos.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
    emit(recs) { if (this.connected) this.cb(recs); }
  };

  // 1) domBus typing childList isolation + late pulse bar mount
  const e1 = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  const pulseHost = e1.doc.getElementById('ag-prism-pulse-bar');
  pulseHost.remove();
  const box1 = e1.doc.querySelector('[data-testid="agent-input-box"]');
  e1.editor.remove();
  const lexEd = e1.makeEl('div');
  lexEd.setAttribute('data-lexical-editor', 'true');
  lexEd.setAttribute('contenteditable', 'true');
  const para = e1.makeEl('p'); lexEd.appendChild(para); box1.appendChild(lexEd);
  const mos1 = []; e1.win.MutationObserver = makeMoClass(mos1);
  const bus1 = domBusMod.createInstance(e1.doc, e1.win);
  let subFilter = null, cbCount = 0;
  const origSub = bus1.subscribe.bind(bus1);
  e1.win.__agPrismDomBus = Object.assign(Object.create(bus1), {
    subscribe(id, cb, opts) { subFilter = opts?.filter || null; return origSub(id, (recs) => { cbCount += 1; return cb(recs); }, opts); },
  });
  const c1 = cgClient.createContextGuardController({ win: e1.win, doc: e1.doc, enabled: true, compactThreshold: '80', autoPoll: false });
  const typedSpan = e1.makeEl('span'); para.appendChild(typedSpan);
  const typingMut = { type: 'childList', target: para, addedNodes: [typedSpan], removedNodes: [] };
  assert.equal(subFilter(typingMut), false);
  const mo1 = mos1.find((m) => m.connected);
  mo1.emit([typingMut]);
  assert.equal(cbCount, 0);

  e1.body.appendChild(pulseHost);
  const pulseMut = { type: 'childList', target: e1.body, addedNodes: [pulseHost], removedNodes: [] };
  assert.equal(subFilter(pulseMut), true);
  mo1.emit([pulseMut]);
  assert.equal(cbCount, 1);
  assert.ok(pulseHost.shadowRoot.querySelector('[data-testid="ag-prism-context-guard-sec"]'));
  assert.equal(subFilter(pulseMut), false);
  c1.destroy(); bus1.dispose(e1.doc, e1.win);

  // 2) Instant session switch via domBus data-cascade-id + pushState + Fiber fallback
  const e2 = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  const wh = new Map();
  e2.win.addEventListener = (e, f) => { if (!wh.has(e)) wh.set(e, new Set()); wh.get(e).add(f); };
  e2.win.removeEventListener = (e, f) => wh.get(e)?.delete(f);
  const origPush = function (_s, _t, u) { if (u) e2.win.location.pathname = String(u); };
  const origReplace = function (_s, _t, u) { if (u) e2.win.location.pathname = String(u); };
  e2.win.history = { pushState: origPush, replaceState: origReplace };
  const mos2 = []; e2.win.MutationObserver = makeMoClass(mos2);
  const bus2 = domBusMod.createInstance(e2.doc, e2.win);
  e2.win.__agPrismDomBus = bus2;
  const c2 = cgClient.createContextGuardController({
    win: e2.win, doc: e2.doc, enabled: true, compactThreshold: '80', autoPoll: false, countdownMs: 8000,
    getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: cascadeId === CID_2 ? 0.14 : cascadeId === CID_3 ? 0.33 : 0.91 }),
  });
  await c2.evaluateNow();
  assert.equal(c2.getDebugState().countdownActive, true);
  e2.convView.setAttribute('data-cascade-id', CID_2);
  mos2.find((m) => m.connected).emit([{ type: 'attributes', attributeName: 'data-cascade-id', target: e2.convView }]);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(c2.getDebugState().countdownActive, false);
  assert.equal(c2.getDebugState().lastSnapshot?.cascadeId, CID_2);
  assert.equal(c2.getDebugState().lastSnapshot?.usedPct, 14);

  e2.convView.removeAttribute('data-cascade-id');
  e2.convView.__reactFiber$test = { return: { memoizedProps: { cascadeId: CID_3 } } };
  e2.win.history.pushState({}, '', '/c/' + CID_3);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(c2.getDebugState().lastSnapshot?.cascadeId, CID_3);
  assert.equal(c2.getDebugState().lastSnapshot?.usedPct, 33);
  c2.destroy(); bus2.dispose(e2.doc, e2.win);
  assert.equal(e2.win.history.pushState, origPush);
  assert.equal(e2.win.history.replaceState, origReplace);

  // 3) Cross-conversation Pulse bar ban & mid-countdown scope re-verification
  const e3 = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  e3.win.location = { pathname: '/c/' + CID_1, search: '', hash: '' };
  e3.doc.querySelector('#ag-prism-pulse-bar')?.remove?.();
  const makeBar = (id, cidAttr, pctText) => {
    const bar = e3.makeEl('div'); bar.setAttribute('id', id);
    if (cidAttr) bar.setAttribute('data-ag-prism-cid', cidAttr);
    const sr = e3.makeEl('shadow-root'), pct = e3.makeEl('strong');
    pct.setAttribute('id', 'context-percent'); pct.textContent = pctText;
    sr.appendChild(pct); sr.getElementById = (x) => sr.querySelector('#' + x);
    bar.shadowRoot = sr; return bar;
  };
  const foreignConv = e3.makeEl('div');
  foreignConv.setAttribute('data-testid', 'conversation-view');
  foreignConv.setAttribute('data-cascade-id', CID_2);
  foreignConv.appendChild(makeBar('ag-prism-pulse-bar', CID_2, '95%'));
  e3.body.append(foreignConv, makeBar('ag-pulse-status-bar', '', '96%'));

  let mode = 'timeout', compCalls = 0;
  e3.win.__agPrismMetricsBridge = {
    getMetrics: () => (mode === 'timeout' ? new Promise(() => {}) : Promise.resolve({ conversationId: CID_2, speed: { context: { usedFraction: 0.96 } } })),
  };
  const c3 = cgClient.createContextGuardController({
    win: e3.win, doc: e3.doc, enabled: true, compactThreshold: '80', lang: 'en',
    autoPoll: false, countdownMs: 45, scrollSettleMs: 0, bridgeTimeoutMs: 20,
    onSubmitCompact: () => { compCalls += 1; },
  });
  for (const m of ['timeout', 'mismatch']) {
    mode = m;
    const snap = await c3.evaluateNow();
    assert.equal(snap.verifiedCid, false);
    assert.equal(c3.getDebugState().countdownActive, false);
  }
  delete e3.win.__agPrismMetricsBridge;
  const paneBar = makeBar('ag-prism-pulse-bar-pane', CID_1, '88%');
  paneBar.setAttribute('data-ag-prism-pulse-bar', 'true');
  e3.convView.insertBefore(paneBar, e3.convView.children[0]);
  const paneSnap = await c3.evaluateNow();
  assert.equal(paneSnap.verifiedCid, true);
  assert.equal(paneSnap.usedPct, 88);
  assert.equal(c3.getDebugState().countdownActive, true);
  e3.win.location.pathname = '/c/' + CID_3;
  e3.doc.querySelector('[data-ag-pcg-act="compact-now"]').click();
  assert.equal(compCalls, 0);
  c3.destroy();
});

test('Ch24 shares unified Symbol.for("agPrism.historyHook") with inline-fallback & pulse-vial-bridge across any unmount order', async () => {
  const inlineMod = require('../vendor/pulse-dashboard/inline-fallback.js');
  const bridgeMod = require('../pulse-vial-bridge.js');
  const CID_A = '11111111-1111-4111-8111-111111111111';
  const CID_B = '22222222-2222-4222-8222-222222222222';
  const CID_C = '33333333-3333-4333-8333-333333333333';
  const HIST_SYM = Symbol.for('agPrism.historyHook');

  const setup = () => {
    const env = createMockCgEnv({ cascadeId: CID_A, language: 'en' });
    const { win, doc, convView } = env;
    doc.querySelector('#ag-prism-pulse-bar')?.remove?.();
    const origCreateEl = doc.createElement;
    doc.createElement = (t) => {
      const el = origCreateEl(t);
      el.attachShadow = () => { const sr = origCreateEl('shadow-root'); sr.getElementById = (id) => sr.querySelector('#' + id); el.shadowRoot = sr; return sr; };
      el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 640, bottom: 32, width: 640, height: 32 });
      el.style.setProperty = (k, v) => { el.style[k] = v; };
      el.style.removeProperty = (k) => { delete el.style[k]; };
      return el;
    };
    win.location = { pathname: '/c/' + CID_A, href: 'http://localhost/c/' + CID_A, search: '', hash: '' };
    const origPush = function (_s, _t, u) { if (u) { win.location.pathname = String(u); win.location.href = 'http://localhost' + String(u); } };
    const origReplace = function (_s, _t, u) { if (u) { win.location.pathname = String(u); win.location.href = 'http://localhost' + String(u); } };
    win.history = { pushState: origPush, replaceState: origReplace };
    win.setTimeout = setTimeout; win.clearTimeout = clearTimeout;
    const winL = new Map();
    win.addEventListener = (e, f) => { if (!winL.has(e)) winL.set(e, new Set()); winL.get(e).add(f); };
    win.removeEventListener = (e, f) => winL.get(e)?.delete(f);
    win.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };

    const shieldCalls = [], inlineCalls = [];
    win.__agPrismMetricsCall = (raw) => {
      const req = JSON.parse(raw);
      inlineCalls.push(req.input.conversationId);
      queueMicrotask(() => win.__agPrismMetricsResolve?.(req.id, {
        quotaContext: 'acct-1',
        speed: { conversationId: req.input.conversationId || CID_A, model: 'Gemini', context: { usedTokens: 100000, maxTokens: 512000, usedFraction: 0.2, sampledAt: Date.now() } },
      }));
    };
    win.agPulseHost = {
      getMetrics: async (inp) => ({ quotaContext: 'acct-1', speed: { conversationId: inp?.conversationId || CID_A, context: { usedTokens: 100000, maxTokens: 512000, usedFraction: 0.2, sampledAt: Date.now() } } }),
    };
    const inputBox = doc.querySelector('[data-testid="agent-input-box"]');
    const footer = env.makeEl('div');
    footer.className = 'agy-composer-footer';
    footer.getBoundingClientRect = () => ({ left: 0, top: 0, right: 680, bottom: 32, width: 680, height: 32 });
    footer.append(env.makeEl('div'), env.makeEl('div'));
    inputBox.appendChild(footer);
    doc.body.parentElement = doc.documentElement; convView.parentElement = doc.body;
    inputBox.parentElement = convView; footer.parentElement = inputBox;
    const oIns = footer.insertBefore; footer.insertBefore = (c, ref) => { const r = oIns(c, ref); if (c) c.parentElement = footer; return r; };
    const oApp = footer.appendChild; footer.appendChild = (c) => { const r = oApp(c); if (c) c.parentElement = footer; return r; };
    for (const n of [doc.documentElement, doc.body, convView, inputBox, env.editor, footer]) {
      n.style.setProperty = (k, v) => { n.style[k] = v; };
      n.style.removeProperty = (k) => { delete n.style[k]; };
    }

    const inlineCtl = inlineMod.createTelemetryController({ window: win, document: doc });
    inlineCtl.sync({ telemetryModule: 'on' });
    const bridge = bridgeMod.mountPulseVialBridge({ win, doc, autoPoll: false, allowMultiple: true });
    const unsubShield = cgShield.hookHistoryNav(win, () => shieldCalls.push(win.location.pathname));
    return { win, convView, origPush, origReplace, inlineCtl, bridge, unsubShield, shieldCalls, inlineCalls };
  };

  const r1 = setup();
  const h1 = r1.win[HIST_SYM];
  assert.equal(h1.listeners.size, 3);
  r1.convView.setAttribute('data-cascade-id', CID_B);
  r1.win.history.pushState({}, '', '/c/' + CID_B);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(r1.shieldCalls, ['/c/' + CID_B]);
  assert.ok(r1.inlineCalls.includes(CID_B));

  r1.unsubShield(); r1.bridge.destroy();
  assert.equal(h1.listeners.size, 1);
  r1.convView.setAttribute('data-cascade-id', CID_C);
  r1.win.history.replaceState({}, '', '/c/' + CID_C);
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(r1.inlineCalls.includes(CID_C));
  r1.inlineCtl.destroy();
  assert.equal(r1.win.history.pushState, r1.origPush);
  assert.equal(r1.win.history.replaceState, r1.origReplace);
  assert.equal(Object.prototype.hasOwnProperty.call(r1.win, HIST_SYM), false);

  const r2 = setup();
  r2.inlineCtl.destroy(); r2.bridge.destroy();
  assert.equal(r2.win[HIST_SYM].listeners.size, 1);
  r2.unsubShield();
  assert.equal(r2.win.history.pushState, r2.origPush);
  assert.equal(r2.win.history.replaceState, r2.origReplace);
  assert.equal(Object.prototype.hasOwnProperty.call(r2.win, HIST_SYM), false);
});
