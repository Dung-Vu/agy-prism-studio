import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const cdp = require('../cdp.js');
const builders = require('../src/channels/builders-ch24.cjs');
const teardowns = require('../src/channels/channel-teardowns.cjs');
const cgI18n = require('../vendor/context-guard/context-guard-i18n.js');
const cgShield = require('../vendor/context-guard/context-guard-shield.js');
const cgClient = require('../vendor/context-guard/context-guard-client.js');

const CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const HTML_SINK_RE = /\.\s*(?:innerHTML|outerHTML)\s*[+]?=|\.\s*insertAdjacentHTML\s*\(/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CID_1 = '11111111-1111-4111-8111-111111111111';
const CID_2 = '22222222-2222-4222-8222-222222222222';
const CID_3 = '33333333-3333-4333-8333-333333333333';
const mkCtrl = (h, opts = {}) => cgClient.createContextGuardController({
  win: h.win, doc: h.doc, enabled: true, compactThreshold: '80', lang: 'en', autoPoll: false, settleMs: 0, ...opts,
});

function createMockCgEnv({ cascadeId = CID_1, language = 'en', fiberServices = null } = {}) {
  const registeredDocEvents = [], settingsCalls = [];
  let listenerBalance = 0;
  function makeEl(tagName = 'div') {
    const attrs = new Map(), handlers = new Map(), children = [];
    let _text = '';
    const el = {
      tagName: tagName.toUpperCase(), nodeType: 1, id: '', className: '',
      children, childNodes: children, parentNode: null, parentElement: null,
      hidden: false, disabled: false, isConnected: true, value: '', style: {}, shadowRoot: null,
      get firstChild() { return children[0] || null; },
      get textContent() { return _text || children.map((c) => c.textContent).join(''); },
      set textContent(v) { _text = String(v ?? ''); },
      setAttribute(k, v) { attrs.set(String(k), String(v)); if (k === 'id') el.id = String(v); },
      getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
      hasAttribute(k) { return attrs.has(String(k)); },
      removeAttribute(k) { attrs.delete(String(k)); },
      appendChild(c) { if (!c) return c; c.parentNode = c.parentElement = el; c.isConnected = el.isConnected; children.push(c); return c; },
      append(...nodes) { for (const n of nodes) el.appendChild(n); },
      insertBefore(n, ref) { n.parentNode = n.parentElement = el; n.isConnected = el.isConnected; const i = children.indexOf(ref); if (i >= 0) children.splice(i, 0, n); else children.push(n); return n; },
      remove() { if (el.parentNode) { const i = el.parentNode.children.indexOf(el); if (i >= 0) el.parentNode.children.splice(i, 1); el.parentNode = el.parentElement = null; } el.isConnected = false; },
      contains(node) { return node === el || children.some((c) => c === node || c.contains?.(node)); },
      matches(sel) {
        return String(sel).split(',').map((s) => s.trim()).filter(Boolean).some((p) => {
          if (p.startsWith('#')) return el.id === p.slice(1);
          if (p.startsWith('.')) return String(el.className || '').split(/\s+/).includes(p.slice(1));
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
      closest(sel) { for (let cur = el; cur; cur = cur.parentNode) if (cur.matches?.(sel)) return cur; return null; },
      querySelectorAll(sel) { const out = []; const walk = (n) => { for (const c of n.children || []) { if (c.matches?.(sel)) out.push(c); walk(c); } }; walk(el); return out; },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      addEventListener(ev, fn, opts) { if (!handlers.has(ev)) handlers.set(ev, []); handlers.get(ev).push({ fn, opts }); listenerBalance += 1; },
      removeEventListener(ev, fn) { const arr = handlers.get(ev); if (!arr) return; const i = arr.findIndex((x) => x.fn === fn); if (i >= 0) { arr.splice(i, 1); listenerBalance -= 1; } },
      dispatchEvent(ev) { const evt = typeof ev === 'object' ? ev : { type: String(ev) }; if (!evt.target) evt.target = el; evt.preventDefault = evt.preventDefault || (() => {}); evt.stopPropagation = evt.stopPropagation || (() => {}); for (const h of [...(handlers.get(evt.type) || [])]) h.fn(evt); return true; },
      click() { el.dispatchEvent({ type: 'click', target: el }); },
      focus() {}, blur() {},
    };
    return el;
  }

  const html = makeEl('html'), head = makeEl('head'), body = makeEl('body');
  if (language) html.setAttribute('data-ag-cs-lang', language);
  html.append(head, body);

  const convView = makeEl('div');
  convView.setAttribute('data-testid', 'conversation-view');
  if (cascadeId) convView.setAttribute('data-cascade-id', cascadeId);
  const inputBox = makeEl('div'); inputBox.setAttribute('data-testid', 'agent-input-box');
  const editor = makeEl('textarea'); editor.setAttribute('data-testid', 'composer-editor-input');
  let focusCalls = 0; editor.focus = () => { focusCalls += 1; };
  inputBox.appendChild(editor); convView.appendChild(inputBox); body.appendChild(convView);

  if (fiberServices) {
    convView.__reactFiber$root = {
      return: {
        memoizedProps: { value: fiberServices.ls ? { languageServerClient: fiberServices.ls } : {}, store: fiberServices.store, agentManager: fiberServices.agentMgr },
        return: null,
      },
      child: fiberServices.inputProps ? { memoizedProps: fiberServices.inputProps, child: null, sibling: null } : null,
    };
  }

  const pulseHost = makeEl('div'); pulseHost.setAttribute('id', 'ag-prism-pulse-bar');
  const shadow = makeEl('shadow-root'), ctxCard = makeEl('div'), ctxNote = makeEl('div');
  ctxCard.setAttribute('id', 'context-card'); ctxNote.setAttribute('id', 'context-note');
  ctxCard.appendChild(ctxNote); shadow.appendChild(ctxCard);
  shadow.getElementById = (id) => shadow.querySelector(`#${id}`);
  pulseHost.shadowRoot = shadow; body.appendChild(pulseHost);

  const doc = {
    documentElement: html, head, body, activeElement: body, title: 'Antigravity',
    createElement: (t) => makeEl(t), querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s), getElementById: (id) => html.querySelector(`#${id}`),
    addEventListener: (ev, fn, o) => { registeredDocEvents.push(ev); html.addEventListener(ev, fn, o); },
    removeEventListener: (ev, fn, o) => html.removeEventListener(ev, fn, o),
    dispatchEvent: (ev) => html.dispatchEvent(ev),
  };
  const domBusSubs = new Set();
  const win = {
    document: doc,
    location: { protocol: 'https:', href: `https://127.0.0.1/c/${cascadeId || ''}`, pathname: cascadeId ? `/c/${cascadeId}` : '/', search: '', hash: '' },
    navigator: { language: language || '' }, top: null, self: null,
    __agPrismSetting: (raw) => settingsCalls.push(JSON.parse(raw)),
    __agPrismDomBus: { subscribe(_name, cb) { domBusSubs.add(cb); return () => domBusSubs.delete(cb); } },
    get domBusCount() { return domBusSubs.size; },
    get listenerBalance() { return listenerBalance; },
    get registeredDocEvents() { return registeredDocEvents; },
  };
  win.top = win; win.self = win;
  return { win, doc, editor, convView, pulseHost, shadow, ctxCard, body, makeEl, settingsCalls, getFocusCalls: () => focusCalls };
}

test('Ch24 i18n is strictly bilingual vi+en (0 CJK), pure-ASCII monochrome CSS, and files obey size & hygiene laws', () => {
  assert.deepEqual([...cgI18n.LOCALES], ['vi', 'en']);
  assert.deepEqual([...new Set(Object.values(cgI18n.LOCALE_MAP))].sort((a, b) => a - b), [0, 1]);
  for (const [tag, exp] of [['vi', 0], ['vi-VN', 0], ['tieng viet', 0], ['en', 1], ['en-US', 1], ['', 0], ['fr-FR', 1], ['yue-HK', 1], ['ja-JP', 1]]) {
    assert.equal(cgI18n.resolveLocaleIdx(tag, null, null), exp, `resolveLocaleIdx(${tag})`);
  }
  const { doc: viDoc, win: viWin } = createMockCgEnv({ language: 'vi' });
  const { doc: enDoc, win: enWin } = createMockCgEnv({ language: 'en' });
  assert.equal(cgI18n.resolveLocaleIdx('auto', viDoc, viWin), 0);
  assert.equal(cgI18n.resolveLocaleIdx('auto', enDoc, enWin), 1);

  for (const [key, vals] of Object.entries(cgI18n.COPY)) {
    assert.equal(vals.length, 2, `COPY.${key} must have [vi, en]`);
    for (const v of vals) { assert.ok(typeof v === 'string' && v.length > 0); assert.equal(CJK_RE.test(v), false); }
    assert.equal(cgI18n.getCopyText(key, 0), vals[0]);
    assert.equal(cgI18n.getCopyText(key, 1), vals[1]);
    assert.equal(cgI18n.getCopyText(key, 99), vals[1]);
  }
  assert.equal(cgI18n.ASSETS.CARD_CSS, cgShield.CARD_CSS);
  assert.equal(/^[\x20-\x7e]*$/.test(cgI18n.ASSETS.CARD_CSS), true);
  assert.equal(/:has\(/.test(cgI18n.ASSETS.CARD_CSS), false);

  for (const rel of [
    'vendor/context-guard/context-guard-i18n.js', 'vendor/context-guard/context-guard-shield.js',
    'vendor/context-guard/context-guard-client.js', 'src/channels/builders-ch24.cjs', 'test/context-guard.test.mjs',
  ]) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    const txt = buf.toString('utf8');
    assert.ok(buf.length <= 40960, `${rel} exceeds 40KB (${buf.length} B)`);
    assert.ok(txt.split('\n').length <= 800, `${rel} exceeds 800 lines`);
    assert.equal(txt.includes('\r'), false, `${rel} contains CRLF`);
    assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false, `${rel} has BOM`);
    assert.equal(CJK_RE.test(txt), false, `${rel} contains CJK`);
    if (!rel.startsWith('test/')) {
      assert.equal(HTML_SINK_RE.test(txt), false);
      assert.equal(/:has\(/.test(txt), false);
      assert.equal(/\beval\s*\(|\bnew\s+Function\b/.test(txt), false);
      assert.equal(/new\s+(?:win\.)?MutationObserver\b/.test(txt), false);
      assert.equal(/obsidian[\s-]*prism/i.test(txt), false);
    }
  }
});

test('Ch24 3-file bundle defaults off to 0B, stays <= 64KiB, mounts #context-card with 0 overlays/key listeners, and tears down cleanly', () => {
  const ch = cdp.findChannel('contextGuard');
  assert.equal(ch.budgetBytes, 64 * 1024);
  assert.deepEqual([...ch.files], ['vendor/context-guard/context-guard-i18n.js', 'vendor/context-guard/context-guard-shield.js', 'vendor/context-guard/context-guard-client.js']);
  assert.equal(builders.shouldEnableContextGuard({}), false);
  assert.equal(builders.shouldEnableContextGuard({ contextGuard: 'off' }), false);
  assert.equal(builders.shouldEnableContextGuard({ contextGuard: 'on' }), true);
  assert.equal(builders.buildContextGuardChannelExpression({}), '');
  assert.equal(builders.buildContextGuardChannelExpression({ contextGuard: 'off' }), '');

  const code = builders.buildContextGuardChannelExpression({ contextGuard: 'on', compactThreshold: '85', language: 'vi', motionLevel: 'off' }, { noCache: true });
  const bytes = Buffer.byteLength(code, 'utf8');
  assert.ok(bytes > 1000 && bytes <= 64 * 1024, `Ch24 payload ${bytes} B must be <= 64KB`);
  assert.match(code, /\bconst\s+targetHash\s*=\s*"([^"]+)"/);
  assert.equal(HTML_SINK_RE.test(code) || /:has\(/.test(code) || CJK_RE.test(code), false);

  const { win, doc, ctxCard } = createMockCgEnv({ language: 'vi' });
  const ctx = vm.createContext({
    globalThis: null, window: win, document: doc,
    setTimeout, clearTimeout, setInterval, clearInterval, URL, Map, Set, Promise, Object, Array, JSON, Error, Date, Number, String, Boolean, RegExp, Math, Symbol,
  });
  ctx.globalThis = ctx; ctx.window = win; win.globalThis = ctx;

  const res = vm.runInContext(code, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.status, 'mounted');
  assert.equal(win.__agSessionGuardOwner, 'agy-prism-studio');
  assert.equal(ctx.__agPrismContextGuard.getDebugState().threshold, '85');
  assert.equal(doc.documentElement.getAttribute('data-cg-reduced'), '1');
  assert.equal(ctxCard.querySelector('[data-testid="ag-prism-context-guard-sec"]')?.querySelector('.ag-pcg-lbl')?.textContent, cgI18n.COPY.title[0]);
  assert.equal(doc.querySelector('[data-testid="ag-prism-context-guard-countdown"]'), null);
  assert.equal(win.registeredDocEvents.some((e) => ['keydown', 'input', 'wheel', 'touchmove', 'pointerdown'].includes(e)), false);
  assert.equal(win.domBusCount, 1);

  assert.equal(vm.runInContext(code, ctx).reused, true);
  win.__agPrism = { getState: () => ({ cfg: { contextGuard: 'off' } }) };
  const offRes = vm.runInContext(code, ctx);
  assert.equal(offRes.status, 'off');
  assert.equal(offRes.skippedByLiveCfg, true);
  delete win.__agPrism;

  assert.equal(vm.runInContext(code, ctx).status, 'mounted');
  assert.equal(vm.runInContext(teardowns.CONTEXT_GUARD_REMOVE_EXPRESSION, ctx).ok, true);
  for (const k of ['__agPrismContextGuard', '__agPrismContextGuardShield', '__agPrismContextGuardFactory', '__agPrismContextGuardI18n', '__agPrismContextGuardPending']) {
    assert.equal(ctx[k], undefined); assert.equal(win[k], undefined);
  }
  assert.equal(win.__agSessionGuardOwner, undefined);
  assert.equal(doc.documentElement.getAttribute('data-cg-reduced'), null);
  assert.equal(ctxCard.querySelector('[data-testid="ag-prism-context-guard-sec"]'), null);
  assert.equal(win.domBusCount, 0);
});

test('Ch24 silent Fiber RPC preserves draft & focus, supports 5-threshold rail + manual Compact now, and Antigravity 2.40.1+ model selection', async () => {
  const CID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const sent = [], compactInfo = { name: 'compact', type: 1, icon: 'collapse_all', description: 'Compact chat' };
  const ls = { sendUserCascadeMessage: async (p) => { sent.push(p); } };
  const store = { dispatch() {}, getState: () => ({ trajectorySummaries: { summaries: { [CID]: { status: 1 } } }, modelSelection: { byConversation: { [CID]: { value: 'MODEL_CLAUDE_SONNET' } } } }) };
  const agentMgr = { peek: () => ({ getState: () => ({ agentState: { fullyIdle: true } }) }) };
  const inputProps = { currentModelConfig: { value: 'MODEL_FALLBACK' }, slashCommandItems: [{ title: 'compact', info: compactInfo }] };

  const h = createMockCgEnv({ cascadeId: CID, language: 'en', fiberServices: { ls, store, agentMgr, inputProps } });
  h.editor.value = 'keep-my-draft';
  const ctrl = mkCtrl(h, { getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: 0.86, compactedCount: 0 }) });

  assert.deepEqual(h.ctxCard.querySelectorAll('button[data-ag-pcg-th]').map((b) => b.getAttribute('data-ag-pcg-th')), ['75', '80', '85', '90', 'off']);
  assert.equal(h.ctxCard.querySelector('button[data-ag-pcg-th="80"]').getAttribute('aria-pressed'), 'true');
  assert.equal(h.ctxCard.querySelector('.ag-pcg-lbl').textContent, cgI18n.getCopyText('title', 1));
  ctrl.sync({ lang: 'vi' }); assert.equal(h.ctxCard.querySelector('.ag-pcg-lbl').textContent, cgI18n.getCopyText('title', 0));
  ctrl.sync({ lang: 'en' });

  await ctrl.evaluateNow(); await sleep(20);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    cascadeId: CID,
    items: [{ chunk: { case: 'item', value: { scopeItem: { case: 'slashCommand', value: { info: compactInfo, argumentValues: {} } } } } }],
    media: [],
    cascadeConfig: { plannerConfig: { planModel: 'MODEL_CLAUDE_SONNET' }, conversationHistoryConfig: {} },
    deliveryStrategy: 1,
  });
  assert.equal(h.editor.value, 'keep-my-draft');
  assert.equal(h.getFocusCalls(), 0);
  assert.equal(ctrl.getStatus().state, 'compacting');
  ctrl.destroy();

  let manRpc = 0;
  const hRail = createMockCgEnv({ cascadeId: CID, language: 'vi' });
  const ctrlRail = mkCtrl(hRail, { lang: 'vi', getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: 0.5, compactedCount: 0 }), sendSilentCompactRpc: async () => { manRpc += 1; return { ok: true }; } });
  hRail.ctxCard.querySelector('button[data-ag-pcg-th="off"]').click(); await sleep(15);
  assert.equal(ctrlRail.getDebugState().threshold, 'off');
  assert.equal(ctrlRail.getStatus().state, 'off');
  assert.deepEqual(hRail.settingsCalls[0], { key: 'compactThreshold', value: 'off' });
  hRail.ctxCard.querySelector('button[data-ag-pcg-act="compact-now"]').click(); await sleep(15);
  assert.equal(manRpc, 1);
  assert.equal(ctrlRail.getStatus().state, 'compacting');
  ctrlRail.destroy();

  // Antigravity 2.40.1+ model selection: fail closed without model in auto mode; accept byConversation.value & modelOrAlias.choice.value
  const sent2401 = [], ls2401 = { sendUserCascadeMessage: async (p) => sent2401.push(p) };
  const hNoMod = createMockCgEnv({ cascadeId: CID, fiberServices: { ls: ls2401, store: { dispatch() {}, getState: () => ({ trajectorySummaries: { summaries: { [CID]: { status: 1 } } } }) } } });
  const rFail = await cgShield.sendSilentCompactRpc(hNoMod.win, hNoMod.doc, CID, hNoMod.convView, { manual: false });
  assert.equal(rFail.ok, false); assert.equal(rFail.reason, 'model-unavailable'); assert.equal(sent2401.length, 0);

  const hChoice = createMockCgEnv({ cascadeId: CID, fiberServices: { ls: ls2401, store: { dispatch() {}, getState: () => ({ modelSelection: { byConversation: { [CID]: { value: 1532 } } } }) } } });
  assert.equal((await cgShield.sendSilentCompactRpc(hChoice.win, hChoice.doc, CID, hChoice.convView, { manual: false })).ok, true);
  assert.equal(sent2401[0].cascadeConfig.plannerConfig.planModel, 1532);

  const hAlias = createMockCgEnv({ cascadeId: CID, fiberServices: { ls: ls2401, store: { dispatch() {}, getState: () => ({ userStatus: { cascadeModelConfigData: { clientModelConfigs: [{ modelOrAlias: { choice: { value: 1532 } } }] } } }) } } });
  assert.equal((await cgShield.sendSilentCompactRpc(hAlias.win, hAlias.doc, CID, hAlias.convView, { manual: false })).ok, true);
  assert.equal(sent2401[1].cascadeConfig.plannerConfig.planModel, 1532);
});

test('Ch24 safety blockers, inert cancel filtering, subagent 120s queue horizon, manual busy queue, and RPC error cooldown', async () => {
  const h = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  let rpcCalls = 0;
  const ctrl = mkCtrl(h, { settleMs: 5000, getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: 0.9, compactedCount: 0 }), sendSilentCompactRpc: async () => { rpcCalls += 1; return { ok: true }; } });

  const inertCases = [
    () => { const b = h.makeEl('button'); b.setAttribute('data-testid', 'cancel-button'); b.className = 'btn hidden'; h.convView.appendChild(b); return b; },
    () => { const b = h.makeEl('button'); b.setAttribute('data-testid', 'stop-button'); b.disabled = true; h.convView.appendChild(b); return b; },
    () => { const b = h.makeEl('button'); b.setAttribute('data-testid', 'input-cancel-button'); b.setAttribute('aria-disabled', 'true'); h.convView.appendChild(b); return b; },
    () => { const b = h.makeEl('button'); b.setAttribute('data-testid', 'cancel-button'); b.getBoundingClientRect = () => ({ width: 0, height: 0 }); h.convView.appendChild(b); return b; },
    () => { const d = h.makeEl('div'); d.setAttribute('role', 'dialog'); const b = h.makeEl('button'); b.setAttribute('data-testid', 'cancel-button'); d.appendChild(b); h.body.appendChild(d); return d; },
    () => { const ov = h.makeEl('div'); ov.className = 'agy-overlay'; const b = h.makeEl('button'); b.setAttribute('data-testid', 'cancel-button'); ov.appendChild(b); h.convView.appendChild(ov); return ov; },
  ];
  for (const mount of inertCases) { const node = mount(); await ctrl.evaluateNow(); assert.equal(ctrl.getDebugState().blockedReason, ''); node.remove(); }

  for (const [tag, attr, val, reason] of [
    ['div', 'data-testid', 'run-command-confirm-button', 'pending-approval'],
    ['button', 'data-testid', 'cancel-button', 'streaming'],
    ['div', 'data-compacting', 'true', 'host-compacting'],
  ]) {
    const n = h.makeEl(tag); n.setAttribute(attr, val); h.convView.appendChild(n);
    await ctrl.evaluateNow();
    assert.equal(ctrl.getDebugState().blockedReason, reason);
    assert.equal(ctrl.getStatus().state, 'waiting');
    n.remove();
  }
  assert.equal(rpcCalls, 0);
  ctrl.destroy();

  // Subagent / background task active while status===1 -> queued-ls with 120s horizon (vi copy)
  let now = 10000, pct = 0.86, compactedCount = 0;
  const sentSub = [];
  const hSub = createMockCgEnv({
    cascadeId: CID_1, language: 'vi',
    fiberServices: {
      ls: { sendUserCascadeMessage: async (p) => sentSub.push(p) },
      store: { dispatch() {}, getState: () => ({ modelSelection: { byConversation: { [CID_1]: { model: 1532 } } }, trajectorySummaries: { summaries: { [CID_1]: { status: 1, notFullyIdle: true, hasRunningSubagents: true, backgroundTaskCount: 1 } } } }) },
    },
  });
  const ctrlSub = mkCtrl(hSub, { lang: 'vi', now: () => now, getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: pct, compactedCount }) });
  await ctrlSub.evaluateNow(); await sleep(20);
  assert.equal(sentSub.length, 1); assert.equal(sentSub[0].deliveryStrategy, 1);
  assert.equal(ctrlSub.getStatus().state, 'queued-ls');
  assert.equal(ctrlSub.getDebugState().backgroundHeld, true);
  assert.equal(hSub.ctxCard.querySelector('[data-ag-pcg-status="1"]').textContent, cgI18n.getCopyText('stQueuedLs', 0));
  now += 35000; await ctrlSub.evaluateNow();
  assert.equal(ctrlSub.getStatus().state, 'queued-ls'); assert.equal(ctrlSub.getDebugState().lastError, '');
  pct = 0.34; compactedCount = 1; await ctrlSub.evaluateNow();
  assert.equal(ctrlSub.getStatus().state, 'done');
  assert.equal(ctrlSub.getStatus().statusText, `${cgI18n.getCopyText('stFreed', 0)} 86%\u219234%`);
  ctrlSub.destroy();

  // Manual Compact now while busy queues in waiting with tooltip & auto-fires on idle
  let isBusy = true, busyRpc = 0;
  const hBusy = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  const ctrlBusy = mkCtrl(hBusy, { compactThreshold: 'off', getContextSnapshot: async () => ({ cascadeId: CID_1, verifiedCid: true, usedFraction: 0.4, compactedCount: 0, streaming: isBusy }), sendSilentCompactRpc: async () => { busyRpc += 1; return { ok: true }; } });
  await ctrlBusy.evaluateNow();
  hBusy.ctxCard.querySelector('button[data-ag-pcg-act="compact-now"]').click(); await sleep(15);
  assert.equal(busyRpc, 0); assert.equal(ctrlBusy.getStatus().state, 'waiting'); assert.ok(ctrlBusy.getStatus().statusTip.length > 0);
  isBusy = false; await ctrlBusy.evaluateNow(); await sleep(20);
  assert.equal(busyRpc, 1); ctrlBusy.destroy();

  // RPC failure enters error + 120s anti-storm cooldown + manual retry recovery
  let errClock = 20000, failRpc = true, attempts = 0;
  const hErr = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  const ctrlErr = mkCtrl(hErr, { now: () => errClock, getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: 0.9, compactedCount: 0 }), sendSilentCompactRpc: async () => { attempts += 1; return failRpc ? { ok: false, reason: 'rpc-unavailable' } : { ok: true }; } });
  await ctrlErr.evaluateNow(); await sleep(15);
  assert.equal(attempts, 1); assert.equal(ctrlErr.getStatus().state, 'error'); assert.equal(ctrlErr.getStatus().tone, 'warn');
  assert.equal(ctrlErr.getDebugState().lastError, 'rpc-unavailable');
  errClock += 30000; await ctrlErr.evaluateNow(); assert.equal(attempts, 1);
  failRpc = false; hErr.ctxCard.querySelector('button[data-ag-pcg-act="compact-now"]').click(); await sleep(15);
  assert.equal(attempts, 2); assert.equal(ctrlErr.getStatus().state, 'compacting'); ctrlErr.destroy();
});

test('Ch24 native compaction guard, fire() live re-verification, restoredFromHistory/stale filtering, and drop unlock', async () => {
  const CID = 'eeeeeeee-2222-4333-8444-555555555555';

  let now = 50000, pct = 0.88, cmpCnt = 0, nRpc = 0;
  const hNat = createMockCgEnv({ cascadeId: CID, language: 'en' });
  const ctrlNat = mkCtrl(hNat, { now: () => now, getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: pct, compactedCount: cmpCnt }), sendSilentCompactRpc: async () => { nRpc += 1; return { ok: true }; } });
  const hc = hNat.makeEl('div'); hc.setAttribute('data-compacting', 'true'); hNat.convView.appendChild(hc);
  await ctrlNat.evaluateNow(); hc.remove();
  cmpCnt = 1; pct = 0.81; await ctrlNat.evaluateNow();
  assert.equal(ctrlNat.getStatus().state, 'done');
  assert.equal(ctrlNat.getStatus().statusText, `${cgI18n.getCopyText('stFreed', 1)} 88%\u219281%`);
  assert.equal(nRpc, 0);
  now += 5500; pct = 0.83; await ctrlNat.evaluateNow(); assert.equal(ctrlNat.getStatus().state, 'idle'); assert.equal(nRpc, 0);
  now += 125000; pct = 0.84; await ctrlNat.evaluateNow(); assert.equal(nRpc, 0);
  const lagNotice = hNat.makeEl('div'); lagNotice.setAttribute('data-testid', 'cleared-step-notice'); hNat.convView.appendChild(lagNotice);
  pct = 0.89; await ctrlNat.evaluateNow(); assert.equal(ctrlNat.getDebugState().blockedReason, 'host-compacting'); assert.equal(nRpc, 0);
  assert.equal((await ctrlNat.triggerSilentCompact(CID, { manual: true })).ok, true); assert.equal(nRpc, 1);
  ctrlNat.destroy();

  for (const mode of ['drop', 'offline', 'native-compact']) {
    const hF = createMockCgEnv({ cascadeId: CID, language: 'en' });
    let step = 0, calls = 0;
    const ctrlF = mkCtrl(hF, {
      settleMs: 35,
      getContextSnapshot: async () => {
        if (step === 0) return { cascadeId: CID, verifiedCid: true, usedFraction: 0.88, compactedCount: 0, streaming: false, pendingApproval: false };
        if (mode === 'drop') return { cascadeId: CID, verifiedCid: true, usedFraction: 0.45, compactedCount: 0, streaming: false, pendingApproval: false };
        if (mode === 'offline') return { cascadeId: CID, verifiedCid: true, connection: 'offline', usedFraction: 0.88, compactedCount: 0 };
        return { cascadeId: CID, verifiedCid: true, usedFraction: 0.81, compactedCount: 1, compacted: true, estimatedAfterCompaction: true, streaming: false, pendingApproval: false };
      },
      sendSilentCompactRpc: async () => { calls += 1; return { ok: true }; },
    });
    await ctrlF.evaluateNow(); step = 1; await sleep(75);
    assert.equal(calls, 0, `fire() must cancel RPC for mode=${mode}`);
    if (mode === 'native-compact') assert.equal(ctrlF.getStatus().state, 'done');
    ctrlF.destroy();
  }

  const hHist = createMockCgEnv({ cascadeId: CID, language: 'en' });
  hHist.pulseHost.remove();
  let curPayload = null, histRpc = 0;
  hHist.win.__agPrismMetricsBridge = { getMetrics: async () => curPayload };
  const ctrlHist = mkCtrl(hHist, { sendSilentCompactRpc: async () => { histRpc += 1; return { ok: true }; } });
  for (const patch of [
    { speed: { conversationId: CID, restoredFromHistory: true, context: { usedFraction: 0.86 } } },
    { speed: { conversationId: CID, transcriptRestoredFromHistory: true, context: { usedFraction: 0.86 } } },
    { stale: true, speed: { conversationId: CID, context: { usedFraction: 0.86 } } },
    { restoredFromHistory: true, speed: { conversationId: CID, context: { usedFraction: 0.86 } } },
  ]) {
    curPayload = { connection: 'live', conversationId: CID, ...patch };
    const snap = await ctrlHist.evaluateNow();
    assert.equal(snap.verifiedCid, false); assert.equal(snap.usedPct, null);
  }
  await sleep(15); assert.equal(histRpc, 0); ctrlHist.destroy();

  const hDrop = createMockCgEnv({ cascadeId: CID, language: 'en' });
  let dClock = 100000, dFrac = 0.88, dRpc = 0;
  const ctrlDrop = mkCtrl(hDrop, { settleMs: 10, now: () => dClock, getContextSnapshot: async () => ({ cascadeId: CID, verifiedCid: true, usedFraction: dFrac, compactedCount: dRpc, streaming: false, pendingApproval: false }), sendSilentCompactRpc: async () => { dRpc += 1; return { ok: true }; } });
  await ctrlDrop.evaluateNow(); await sleep(25); assert.equal(dRpc, 1);
  dFrac = 0.73; await ctrlDrop.evaluateNow();
  assert.equal(ctrlDrop.getStatus().state, 'done'); assert.equal(ctrlDrop.getDebugState().autoSentAtPct, null);
  dClock += 125000; dFrac = 0.84; await ctrlDrop.evaluateNow(); await sleep(25); assert.equal(dRpc, 2);
  ctrlDrop.destroy();
});

test('Ch24 per-session isolation, /btw & subagent scoping vs floating main composer, domBus, Opt4 & unified historyHook', async () => {
  const domBusMod = require('../src/runtime/dom-bus.js');

  // 1) /btw & subagent tabs are side panel; floating main composer is exempted
  const hSide = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  hSide.pulseHost.remove();
  const scope = hSide.makeEl('div'); scope.setAttribute('data-side-panel-focus-scope', 'true'); hSide.doc.body.appendChild(scope);
  for (const [attr, val] of [
    ['data-side-panel-body', '1'], ['data-testid', 'side-question-tab-conversation'], ['data-testid', 'side-question-tab-content'],
    ['data-testid', 'side-question-tab-composer'], ['data-testid', 'subagent-tab-conversation'],
    ['data-testid', 'subagent-tab-content'], ['data-testid', 'subagent-tab-composer'],
  ]) {
    const box = hSide.makeEl('div'); box.setAttribute(attr, val);
    const bar = hSide.makeEl('div'); bar.setAttribute('id', 'ag-prism-pulse-bar');
    box.appendChild(bar); scope.appendChild(box);
    assert.equal(cgShield.inSidePanel(bar), true, `expected ${attr}=${val} inSidePanel=true`);
  }
  const floatHost = hSide.makeEl('div'); floatHost.setAttribute('data-testid', 'aux-pane-floating-composer');
  const mainBar = hSide.makeEl('div'); mainBar.setAttribute('id', 'ag-prism-pulse-bar');
  floatHost.appendChild(mainBar); scope.appendChild(floatHost);
  assert.equal(cgShield.inSidePanel(mainBar), false);
  assert.equal(cgShield.getPulseHost(hSide.doc, hSide.convView), mainBar);

  const pillHost = hSide.makeEl('div'); pillHost.className = 'agy-floating-composer-pill';
  const pillBar = hSide.makeEl('div'); pillBar.setAttribute('data-ag-prism-pulse-bar', 'true');
  pillHost.appendChild(pillBar); scope.appendChild(pillHost);
  assert.equal(cgShield.inSidePanel(pillBar), false);

  // 2) Per-cid inFlight lock blocks duplicate RPC across rapid A->B->A switch & foreign convView bar rejected
  const hIso = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  const foreignCv = hIso.makeEl('div'); foreignCv.setAttribute('data-testid', 'conversation-view'); foreignCv.setAttribute('data-cascade-id', CID_2);
  const foreignBar = hIso.makeEl('div'); foreignBar.setAttribute('id', 'ag-prism-pulse-bar');
  foreignCv.appendChild(foreignBar); hIso.body.appendChild(foreignCv);
  assert.equal(cgShield.getPulseHost(hIso.doc, hIso.convView), hIso.pulseHost);

  let isoRpc = 0, resolveIso;
  const ctrlIso = mkCtrl(hIso, { settleMs: 10, getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, verifiedCid: true, usedFraction: cascadeId === CID_1 ? 0.88 : 0.3, compactedCount: 0, streaming: false, pendingApproval: false }), sendSilentCompactRpc: async () => { isoRpc += 1; return new Promise((r) => { resolveIso = r; }); } });
  await ctrlIso.evaluateNow(); await sleep(25); assert.equal(isoRpc, 1);
  hIso.convView.setAttribute('data-cascade-id', CID_2); hIso.win.location.pathname = `/c/${CID_2}`; await ctrlIso.evaluateNow();
  hIso.convView.setAttribute('data-cascade-id', CID_1); hIso.win.location.pathname = `/c/${CID_1}`; await ctrlIso.evaluateNow();
  await sleep(25); assert.equal(isoRpc, 1);
  resolveIso({ ok: true }); await sleep(15); ctrlIso.destroy();

  // 3) Same-URL reused convView Fiber CID mutation aborts stale RPC
  const hRe = createMockCgEnv({ cascadeId: '', language: 'en' });
  hRe.convView.removeAttribute('data-cascade-id');
  hRe.win.location = { protocol: 'https:', href: 'https://127.0.0.1/workspace', pathname: '/workspace', search: '', hash: '' };
  let activeCid = CID_1, reRpc = 0;
  Object.defineProperty(hRe.convView, '__reactFiberReused', { enumerable: true, configurable: true, get: () => ({ return: { memoizedProps: { cascadeId: activeCid }, return: null } }) });
  const ctrlRe = mkCtrl(hRe, { settleMs: 45, getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, verifiedCid: true, usedFraction: 0.85, compactedCount: 0 }), sendSilentCompactRpc: async () => { reRpc += 1; return { ok: true }; } });
  await ctrlRe.evaluateNow(); activeCid = CID_2;
  const aborted = await ctrlRe.triggerSilentCompact(CID_1);
  assert.equal(aborted.ok, false); assert.equal(aborted.reason, 'session-changed');
  await sleep(65); assert.equal(reRpc, 0); ctrlRe.destroy();

  // 4) domBus typing isolation + instant switch + Opt4 dirty-check & idleLowBypass
  const mos = [];
  const hBus = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  hBus.pulseHost.remove();
  const lexEd = hBus.makeEl('div'); lexEd.setAttribute('data-lexical-editor', 'true'); lexEd.setAttribute('contenteditable', 'true');
  const p = hBus.makeEl('p'); lexEd.appendChild(p);
  hBus.doc.querySelector('[data-testid="agent-input-box"]').appendChild(lexEd);
  hBus.win.MutationObserver = class { constructor(cb) { this.cb = cb; this.connected = false; mos.push(this); } observe() { this.connected = true; } disconnect() { this.connected = false; } takeRecords() { return []; } emit(r) { if (this.connected) this.cb(r); } };
  const bus = domBusMod.createInstance(hBus.doc, hBus.win);
  let subFilter = null, cbCount = 0;
  const origSub = bus.subscribe.bind(bus);
  hBus.win.__agPrismDomBus = Object.assign(Object.create(bus), { subscribe(id, cb, opts) { subFilter = opts?.filter || null; return origSub(id, (recs) => { cbCount += 1; return cb(recs); }, opts); } });
  const origPush = function (_s, _t, u) { if (u) hBus.win.location.pathname = String(u); };
  const origReplace = function (_s, _t, u) { if (u) hBus.win.location.pathname = String(u); };
  hBus.win.history = { pushState: origPush, replaceState: origReplace };
  const ctrlBus = mkCtrl(hBus, { settleMs: 500, getContextSnapshot: async ({ cascadeId }) => ({ cascadeId, usedFraction: cascadeId === CID_2 ? 0.14 : cascadeId === CID_3 ? 0.33 : 0.35 }) });
  const span = hBus.makeEl('span'); p.appendChild(span);
  assert.equal(subFilter({ type: 'childList', target: p, addedNodes: [span], removedNodes: [] }), false);
  hBus.body.appendChild(hBus.pulseHost);
  const pulseMut = { type: 'childList', target: hBus.body, addedNodes: [hBus.pulseHost], removedNodes: [] };
  assert.equal(subFilter(pulseMut), true);
  mos.find((m) => m.connected).emit([pulseMut]);
  assert.equal(cbCount, 1); assert.equal(subFilter(pulseMut), false);

  await ctrlBus.evaluateNow();
  let qsaCalls = 0, cardWrites = 0;
  const lbl = hBus.ctxCard.querySelector('.ag-pcg-lbl');
  let lblVal = lbl.textContent;
  Object.defineProperty(lbl, 'textContent', { configurable: true, get: () => lblVal, set: (v) => { cardWrites += 1; lblVal = String(v ?? ''); } });
  const origQsa = hBus.doc.querySelectorAll;
  hBus.doc.querySelectorAll = (s) => { qsaCalls += 1; return origQsa(s); };
  await ctrlBus.evaluateNow();
  assert.equal(qsaCalls, 0); assert.equal(cardWrites, 0);
  hBus.doc.querySelectorAll = origQsa;

  hBus.convView.removeAttribute('data-cascade-id');
  hBus.convView.__reactFiber$t = { return: { memoizedProps: { cascadeId: CID_3 } } };
  hBus.win.history.pushState({}, '', `/c/${CID_3}`); await sleep(25);
  assert.equal(ctrlBus.getDebugState().lastSnapshot?.cascadeId, CID_3);
  assert.equal(ctrlBus.getDebugState().lastSnapshot?.usedPct, 33);
  ctrlBus.destroy(); bus.dispose(hBus.doc, hBus.win);
  assert.equal(hBus.win.history.pushState, origPush);
  assert.equal(hBus.win.history.replaceState, origReplace);

  // 5) Unified Symbol.for('agPrism.historyHook') shared across 4 clients with clean restore
  const inlineMod = require('../vendor/pulse-dashboard/inline-fallback.js');
  const bridgeMod = require('../pulse-vial-bridge.js');
  const draftsMod = require('../vendor/composer-drafts/composer-drafts-client.js');
  const HIST_SYM = Symbol.for('agPrism.historyHook');
  const eH = createMockCgEnv({ cascadeId: CID_1, language: 'en' });
  eH.pulseHost.remove();
  const origCreateEl = eH.doc.createElement;
  eH.doc.createElement = (t) => {
    const el = origCreateEl(t);
    el.attachShadow = () => { const sr = origCreateEl('shadow-root'); sr.getElementById = (id) => sr.querySelector(`#${id}`); el.shadowRoot = sr; return sr; };
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 640, bottom: 32, width: 640, height: 32 });
    el.style.setProperty = (k, v) => { el.style[k] = v; }; el.style.removeProperty = (k) => { delete el.style[k]; };
    return el;
  };
  const hPush = function (_s, _t, u) { if (u) { eH.win.location.pathname = String(u); eH.win.location.href = `http://localhost${u}`; } };
  const hReplace = function (_s, _t, u) { if (u) { eH.win.location.pathname = String(u); eH.win.location.href = `http://localhost${u}`; } };
  eH.win.history = { pushState: hPush, replaceState: hReplace };
  eH.win.setTimeout = setTimeout; eH.win.clearTimeout = clearTimeout;
  eH.win.addEventListener = () => {}; eH.win.removeEventListener = () => {};
  eH.win.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
  eH.win.__agPrismMetricsCall = (raw) => { const req = JSON.parse(raw); queueMicrotask(() => eH.win.__agPrismMetricsResolve?.(req.id, { quotaContext: 'acct-1', speed: { conversationId: req.input.conversationId || CID_1, context: { usedTokens: 100000, maxTokens: 512000, usedFraction: 0.2, sampledAt: Date.now() } } })); };
  eH.win.agPulseHost = { getMetrics: async (inp) => ({ quotaContext: 'acct-1', speed: { conversationId: inp?.conversationId || CID_1, context: { usedTokens: 100000, maxTokens: 512000, usedFraction: 0.2, sampledAt: Date.now() } } }) };
  const footer = eH.makeEl('div'); footer.className = 'agy-composer-footer'; footer.append(eH.makeEl('div'), eH.makeEl('div'));
  eH.doc.querySelector('[data-testid="agent-input-box"]').appendChild(footer);
  for (const n of [eH.doc.documentElement, eH.doc.body, eH.convView, eH.doc.querySelector('[data-testid="agent-input-box"]'), eH.editor, footer]) {
    n.style.setProperty = (k, v) => { n.style[k] = v; }; n.style.removeProperty = (k) => { delete n.style[k]; };
  }
  const inlineCtl = inlineMod.createTelemetryController({ window: eH.win, document: eH.doc });
  inlineCtl.sync({ telemetryModule: 'on' });
  const bridge = bridgeMod.mountPulseVialBridge({ win: eH.win, doc: eH.doc, autoPoll: false, allowMultiple: true });
  const shieldHits = [];
  const unsubShield = cgShield.hookHistoryNav(eH.win, () => shieldHits.push(eH.win.location.pathname));
  const draftsRt = draftsMod.createRuntime({ win: eH.win, doc: eH.doc, enabled: true, config: { composerDrafts: true }, call: () => Promise.resolve({ ok: true, draft: null }) });
  assert.equal(eH.win[HIST_SYM].listeners.size, 4);
  eH.win.history.pushState({}, '', `/c/${CID_2}`);
  assert.deepEqual(shieldHits, [`/c/${CID_2}`]);
  unsubShield(); bridge.destroy(); draftsRt.destroy(); inlineCtl.destroy();
  assert.equal(eH.win.history.pushState, hPush); assert.equal(eH.win.history.replaceState, hReplace);
  assert.equal(Object.prototype.hasOwnProperty.call(eH.win, HIST_SYM), false);
});
