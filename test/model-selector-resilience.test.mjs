import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

globalThis.__agCodexEffortSliderDisableAutoBoot = true;
const upstreamLib = require('../vendor/effort-slider/upstream-client.js');
const sliderCoexist = require('../vendor/effort-slider/slider-coexist.js');
const mgc = require('../model-glyph-crystal.js');
const cdp = require('../cdp.js');

/**
 * Build lightweight simulated DOM supporting compound CSS selectors, classList, capture/bubble event dispatch, and React Fiber attachment.
 */
function createSimEnv(options = {}) {
  const listenersByNode = new WeakMap();
  const winListeners = new Map();
  let fakeNow = 1000;
  let rafSeq = 0;
  const rafQueue = [];

  function makeClassList(el) {
    const tokens = () => String(el.className || '').trim().split(/\s+/).filter(Boolean);
    return {
      add(...cls) {
        const s = new Set(tokens());
        cls.forEach((c) => c && s.add(c));
        el.className = Array.from(s).join(' ');
      },
      remove(...cls) {
        const drop = new Set(cls);
        el.className = tokens().filter((c) => !drop.has(c)).join(' ');
      },
      contains(c) {
        return tokens().includes(c);
      },
      toggle(c, force) {
        const has = tokens().includes(c);
        const on = force === undefined ? !has : Boolean(force);
        if (on) this.add(c);
        else this.remove(c);
        return on;
      },
    };
  }

  function matchSimple(node, sel) {
    if (!node || node.nodeType !== 1) return false;
    let rest = sel.trim();
    if (!rest) return false;
    // tag prefix
    const tagM = rest.match(/^([a-zA-Z0-9_-]+)/);
    if (tagM) {
      if (node.tagName !== tagM[1].toUpperCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    while (rest.length > 0) {
      if (rest[0] === '#') {
        const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:(\^?=)"([^"]*)")?\]/);
        if (!m) return false;
        const val = node.getAttribute(m[1]);
        if (val === null) return false;
        if (m[2] === '=' && val !== m[3]) return false;
        if (m[2] === '^=' && !val.startsWith(m[3])) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(node, selectorList) {
    return String(selectorList)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .some((sel) => matchSimple(node, sel));
  }

  function makeEl(tag, opts = {}) {
    const attrs = new Map();
    const styleProps = new Map();
    const listeners = { capture: new Map(), bubble: new Map() };
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      childNodes: [],
      parentNode: null,
      parentElement: null,
      isConnected: true,
      hidden: false,
      className: opts.className || '',
      _text: opts.text || '',
      _visible: opts.visible !== false,
      style: {
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        removeProperty(k) { styleProps.delete(k); },
        get color() { return styleProps.get('color') || ''; },
        set color(v) { if (v) styleProps.set('color', String(v)); else styleProps.delete('color'); },
        get opacity() { return styleProps.get('opacity') || ''; },
        set opacity(v) { if (v) styleProps.set('opacity', String(v)); else styleProps.delete('opacity'); },
        get fontWeight() { return styleProps.get('fontWeight') || ''; },
        set fontWeight(v) { if (v) styleProps.set('fontWeight', String(v)); else styleProps.delete('fontWeight'); },
        get display() { return styleProps.get('display') || ''; },
        set display(v) { if (v) styleProps.set('display', String(v)); else styleProps.delete('display'); },
        get width() { return styleProps.get('width') || ''; },
        set width(v) { styleProps.set('width', String(v)); },
        get left() { return styleProps.get('left') || ''; },
        set left(v) { styleProps.set('left', String(v)); },
        get background() { return styleProps.get('background') || ''; },
        set background(v) { styleProps.set('background', String(v)); },
      },
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get firstChild() { return el.childNodes[0] || null; },
      get firstElementChild() { return el.children[0] || null; },
      get nextSibling() {
        if (!el.parentNode) return null;
        const arr = el.parentNode.childNodes;
        const idx = arr.indexOf(el);
        return idx >= 0 ? arr[idx + 1] || null : null;
      },
      get nextElementSibling() {
        if (!el.parentNode) return null;
        const arr = el.parentNode.children;
        const idx = arr.indexOf(el);
        return idx >= 0 ? arr[idx + 1] || null : null;
      },
      get textContent() {
        if (el.childNodes.length === 0) return el._text;
        return el.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
      set textContent(v) {
        el._text = String(v ?? '');
        el.children = [];
        el.childNodes = [];
      },
      get innerHTML() { return el._innerHTML || ''; },
      set innerHTML(v) {
        el._innerHTML = String(v || '');
        if (!v) { el.children = []; el.childNodes = []; el._text = ''; }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      checkVisibility() { return el._visible; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 220, height: 28, right: 220, bottom: 28 }; },
      blur() {},
      focus() {},
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = el;
        child.parentElement = el;
        child.isConnected = el.isConnected;
        el.childNodes.push(child);
        if (child.nodeType === 1) el.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return el.appendChild(child);
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = el;
        child.parentElement = el;
        child.isConnected = el.isConnected;
        const cnIdx = el.childNodes.indexOf(ref);
        if (cnIdx >= 0) el.childNodes.splice(cnIdx, 0, child);
        else el.childNodes.push(child);
        if (child.nodeType === 1) {
          el.children = el.childNodes.filter((n) => n.nodeType === 1);
        }
        return child;
      },
      removeChild(child) {
        const ci = el.childNodes.indexOf(child);
        if (ci >= 0) el.childNodes.splice(ci, 1);
        const ei = el.children.indexOf(child);
        if (ei >= 0) el.children.splice(ei, 1);
        child.parentNode = null;
        child.parentElement = null;
        child.isConnected = false;
        return child;
      },
      remove() { if (el.parentNode) el.parentNode.removeChild(el); },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      closest(sel) {
        let cur = el;
        while (cur && cur.nodeType === 1) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      addEventListener(type, fn, useCapture) {
        const bucket = useCapture ? listeners.capture : listeners.bubble;
        if (!bucket.has(type)) bucket.set(type, []);
        bucket.get(type).push(fn);
      },
      removeEventListener(type, fn, useCapture) {
        const bucket = useCapture ? listeners.capture : listeners.bubble;
        const arr = bucket.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
      dispatchEvent(ev) {
        const pathNodes = [];
        let cur = el;
        while (cur) {
          pathNodes.unshift(cur);
          cur = cur.parentElement;
        }
        ev.target = el;
        ev.defaultPrevented = false;
        ev._stopped = false;
        ev._immStopped = false;
        ev.preventDefault = () => { ev.defaultPrevented = true; };
        ev.stopPropagation = () => { ev._stopped = true; };
        ev.stopImmediatePropagation = () => { ev._stopped = true; ev._immStopped = true; };
        for (const node of pathNodes) {
          const ls = listenersByNode.get(node);
          const fns = ls ? [...(ls.capture.get(ev.type) || [])] : [];
          for (const fn of fns) {
            if (ev._immStopped) break;
            fn(ev);
          }
          if (ev._stopped) return !ev.defaultPrevented;
        }
        for (let i = pathNodes.length - 1; i >= 0; i--) {
          const node = pathNodes[i];
          const ls = listenersByNode.get(node);
          const fns = ls ? [...(ls.bubble.get(ev.type) || [])] : [];
          for (const fn of fns) {
            if (ev._immStopped) break;
            fn(ev);
          }
          if (ev._stopped) return !ev.defaultPrevented;
        }
        return !ev.defaultPrevented;
      },
    };
    el.classList = makeClassList(el);
    listenersByNode.set(el, listeners);
    if (opts.attrs) {
      for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, v);
    }
    return el;
  }

  function makeText(v) {
    return { nodeType: 3, nodeValue: String(v), parentNode: null, parentElement: null };
  }

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  html.appendChild(head);
  html.appendChild(body);

  let lsGets = 0;
  const lsMap = new Map();
  const localStorage = {
    getItem(k) { lsGets += 1; return lsMap.has(k) ? lsMap.get(k) : null; },
    setItem(k, v) { lsMap.set(k, String(v)); },
    removeItem(k) { lsMap.delete(k); },
    get _getCount() { return lsGets; },
  };

  const observers = [];
  class FakeMO {
    constructor(cb) {
      this.cb = cb;
      this.records = [];
      observers.push(this);
    }
    observe(target, opts) { this.target = target; this.opts = opts; }
    disconnect() { this.records = []; }
    takeRecords() { const r = this.records.slice(); this.records = []; return r; }
    trigger(recs) { this.cb(recs, this); }
  }

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    activeElement: null,
    createElement: (t) => makeEl(t),
    createTextNode: (v) => makeText(v),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(t, fn, c) { html.addEventListener(t, fn, c); },
    removeEventListener(t, fn, c) { html.removeEventListener(t, fn, c); },
  };

  const win = {
    document: doc,
    localStorage,
    MutationObserver: FakeMO,
    performance: { now: () => fakeNow },
    requestAnimationFrame(cb) {
      const id = ++rafSeq;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex((r) => r.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    getComputedStyle: () => ({ backgroundColor: 'rgb(14, 14, 18)' }),
    matchMedia: () => ({ matches: false }),
    Event: class { constructor(t) { this.type = t; } },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    removeEventListener(t, fn) {
      const arr = winListeners.get(t);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
    },
    __agCodexEffortSliderDisableAutoBoot: true,
    setTimeout,
    clearTimeout,
  };
  doc.defaultView = win;

  function makeTrigger(labelText, effortText = '') {
    const btn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger', 'aria-label': `Select model, current: ${labelText}` } });
    const outer = makeEl('span', { className: 'min-w-0' });
    outer.appendChild(makeText(labelText));
    if (effortText) {
      const sp = makeEl('span', { className: 'opacity-70', text: ` ${effortText}` });
      outer.appendChild(sp);
    }
    btn.appendChild(outer);
    return btn;
  }

  function makePanel() {
    const panel = makeEl('div', { attrs: { 'data-testid': 'model-selector-panel' } });
    const listWrap = makeEl('div');
    panel.appendChild(listWrap);
    return { panel, listWrap };
  }

  function addGroupRow(listWrap, baseName, effortLabel) {
    const mi = makeEl('div', { attrs: { role: 'menuitem' }, className: 'agy-overlay-item text-secondary-foreground' });
    const gs = makeEl('span', { attrs: { 'data-testid': 'model-selector-effort-group', 'data-model-base': baseName }, text: baseName });
    const eff = makeEl('span', { text: effortLabel });
    mi.appendChild(gs);
    mi.appendChild(eff);
    listWrap.appendChild(mi);
    return { row: mi, groupSpan: gs, effortSpan: eff };
  }

  function addSingleRow(listWrap, label, omitAttr = false) {
    const attrs = { 'data-testid': 'model-selector-item' };
    if (!omitAttr) attrs['data-model-label'] = label;
    const row = makeEl('div', { attrs, text: label });
    listWrap.appendChild(row);
    return row;
  }

  function attachFiberChain(el, { selectorCtx, popoverProps, convId, globalModelCtx }) {
    const chain = [];
    if (selectorCtx) chain.push({ memoizedProps: { value: selectorCtx } });
    if (popoverProps) chain.push({ memoizedProps: popoverProps });
    if (convId !== undefined) chain.push({ memoizedProps: { conversationId: convId, placement: 'top-start' } });
    if (globalModelCtx) chain.push({ memoizedProps: { value: globalModelCtx } });
    for (let i = 0; i < chain.length - 1; i++) chain[i].return = chain[i + 1];
    el.__reactFiber$test = chain[0] || null;
  }

  function simulateNativeClick(target, nativeOnClick) {
    const pu = { type: 'pointerup', button: 0, bubbles: true };
    const mu = { type: 'mouseup', button: 0, bubbles: true };
    const ck = { type: 'click', button: 0, bubbles: true };
    const host = target.closest('[data-testid="model-selector-panel"],[role="menu"],[role="listbox"],.agy-overlay');
    let nativeCalled = false;
    const handler = (ev) => {
      nativeCalled = true;
      if (typeof nativeOnClick === 'function') nativeOnClick(ev);
    };
    if (host) host.addEventListener('click', handler, false);
    target.dispatchEvent(pu);
    target.dispatchEvent(mu);
    target.dispatchEvent(ck);
    if (host) host.removeEventListener('click', handler, false);
    return { pu, mu, ck, nativeCalled };
  }

  return {
    html, head, body, doc, win, localStorage, observers, rafQueue,
    makeEl, makeText, makeTrigger, makePanel, addGroupRow, addSingleRow, attachFiberChain, simulateNativeClick,
    advanceRaf() {
      const batch = rafQueue.splice(0, rafQueue.length);
      fakeNow += 16;
      for (const item of batch) item.cb(fakeNow);
      return batch.length;
    },
  };
}

test('Scenario 1 (Jio / Standard plan): 3.8 Flash 4-tier (incl. Minimal) stays open, Claude (Thinking)/GPT-OSS/re-click pass through to close menu', () => {
  const env = createSimEnv();
  const flashMin = { label: 'Gemini 3.8 Flash (Minimal)', modelId: 'gemini-3.8-flash-minimal', value: 1317 };
  const flashLow = { label: 'Gemini 3.8 Flash (Low)', modelId: 'gemini-3.8-flash-low', value: 1320 };
  const flashMed = { label: 'Gemini 3.8 Flash (Medium)', modelId: 'gemini-3.8-flash-medium', value: 1319 };
  const flashHigh = { label: 'Gemini 3.8 Flash (High)', modelId: 'gemini-3.8-flash-high', value: 1318 };
  const claudeSon = { label: 'Claude Sonnet 4.6 (Thinking)', modelId: 'claude-sonnet-4-6-thinking', value: 1410 };
  const claudeOpus = { label: 'Claude Opus 4.6 (Thinking)', modelId: 'claude-opus-4-6-thinking', value: 1411 };
  const gptOss = { label: 'GPT-OSS 120B (Medium)', modelId: 'gpt-oss-120b-medium', value: 342 };

  const modelOptions = [flashMin, flashLow, flashMed, flashHigh, claudeSon, claudeOpus, gptOss];
  let selectedModel = claudeSon;
  let isOpen = true;
  const committed = [];

  const selectorCtx = {
    effortIndex: new Map([['gemini-3.8-flash', new Map([['minimal', flashMin], ['low', flashLow], ['medium', flashMed], ['high', flashHigh]])]]),
    modelOptions,
    get selectedModel() { return selectedModel; },
  };
  const popoverProps = {
    modelOptions,
    get selectedModel() { return selectedModel; },
    get open() { return isOpen; },
    setIsOpen(v) { isOpen = Boolean(v); },
    setSelectedModel(opt) { selectedModel = opt; isOpen = false; },
  };
  const globalModelCtx = {
    setModelConfigByLabelForConversation(label, convId, keepOpen) {
      committed.push({ label, convId, keepOpen });
      selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
    },
  };

  const trigger = env.makeTrigger('Claude Sonnet 4.6 (Thinking)');
  env.body.appendChild(trigger);
  const { panel, listWrap } = env.makePanel();
  const flashRow = env.addGroupRow(listWrap, 'Gemini 3.8 Flash', 'Medium');
  const sonRow = env.addSingleRow(listWrap, claudeSon.label);
  const opusRow = env.addSingleRow(listWrap, claudeOpus.label);
  const gptRow = env.addSingleRow(listWrap, gptOss.label);
  env.body.appendChild(panel);
  env.attachFiberChain(panel, { selectorCtx, popoverProps, convId: 'conv-jio', globalModelCtx });

  const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
  assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1', 'Valid ctx + open panel must set data-ces-slider-ready="1"');
  assert.ok(panel.querySelector('.ces-ag-section'), 'Must mount effort slider section');

  // 1) Switching from Claude Sonnet 4.6 (Thinking) to Gemini 3.8 Flash intercepts close and syncs 4-tier slider (Minimal..High)
  const resSwitch = env.simulateNativeClick(flashRow.groupSpan, () => { isOpen = false; });
  assert.equal(resSwitch.pu._stopped, true);
  assert.equal(resSwitch.ck.defaultPrevented, true);
  assert.equal(resSwitch.nativeCalled, false, 'Switching to a new tunable multi-effort model must keep menu open');
  assert.equal(isOpen, true);
  assert.equal(committed.length, 1);
  assert.equal(committed[0].label, 'Gemini 3.8 Flash (Medium)');
  assert.equal(panel.querySelectorAll('.ces-tick').length, 4, '3.8 Flash must show 4 ticks (Minimal/Low/Medium/High)');

  // Switch via keyboard to Minimal tier to verify sync
  const sliderRoot = panel.querySelector('.ces-root');
  sliderRoot.dispatchEvent({ type: 'keydown', key: 'Home' });
  assert.equal(selectedModel.label, 'Gemini 3.8 Flash (Minimal)');
  assert.equal(panel.querySelector('.ces-ag-effort-value').textContent, 'Minimal');

  // 2) Re-clicking already-selected Gemini 3.8 Flash passes native event through so menu closes
  const resSecond = env.simulateNativeClick(flashRow.groupSpan, () => { isOpen = false; });
  assert.equal(resSecond.pu._stopped, false);
  assert.equal(resSecond.ck.defaultPrevented, false);
  assert.equal(resSecond.nativeCalled, true, 'Re-clicking already-selected model must pass through to close menu');
  assert.equal(isOpen, false);

  // 3) Reopen menu and click Claude Opus 4.6 (Thinking) or GPT-OSS 120B (Medium) -> 100% pass-through native close
  isOpen = true;
  for (const singleRow of [opusRow, gptRow, sonRow]) {
    isOpen = true;
    const r = env.simulateNativeClick(singleRow, () => { isOpen = false; });
    assert.equal(r.pu._stopped, false, `pointerup must pass through for ${singleRow.getAttribute('data-model-label')}`);
    assert.equal(r.mu._stopped, false);
    assert.equal(r.ck.defaultPrevented, false);
    assert.equal(r.nativeCalled, true);
    assert.equal(isOpen, false);
  }

  // 4) Closing panel immediately clears data-ces-slider-ready
  panel.remove();
  agObs.rescan();
  assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false);
  agObs.stop();
});


test('Scenario 2 (Ultra 20x + v2.34.0): slug effortIndex + no eKa.Provider + adjustable Orchestrator end-to-end', () => {
  const env = createSimEnv();
  const neonLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 };
  const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
  const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
  const neonXHigh = { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
  const opusLow = { label: 'Claude Opus 5.5 (Low)', modelId: 'claude-opus-5-5-low', value: 1400 };
  const opusHigh = { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', value: 1402 };
  const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };

  const planners = [neonLow, neonMed, neonHigh, neonXHigh];
  const modelOptions = [...planners, opusLow, opusHigh, orchNeon];
  let selectedModel = orchNeon;
  let isOpen = true;
  const orchSelectCalls = [];
  const unwrappedCalls = [];

  const selectorCtx = {
    effortIndex: new Map([
      ['gemini-4-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])],
      ['claude-opus-5-5', new Map([['low', opusLow], ['high', opusHigh]])],
    ]),
    modelOptions,
    get selectedModel() { return selectedModel; },
    orchestratorPlanners: planners,
    orchestratorPlannerIndex: new Map([['gemini-4-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])]]),
    orchestratorDefaultPlanner: neonXHigh,
    orchestratorPick: {
      model: null,
      select(v) { orchSelectCalls.push(v); this.model = v === 0 ? null : v; },
    },
  };
  const popoverProps = {
    modelOptions,
    get selectedModel() { return selectedModel; },
    get open() { return isOpen; },
    setIsOpen(v) { isOpen = Boolean(v); },
    setSelectedModel(opt) { unwrappedCalls.push(opt.label); selectedModel = opt; },
  };

  const trigger = env.makeTrigger('Orchestrator');
  env.body.appendChild(trigger);
  const { panel, listWrap } = env.makePanel();
  const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator' });
  listWrap.appendChild(orchRow);
  const opusRow = env.addGroupRow(listWrap, 'Claude Opus 5.5', 'High');
  env.body.appendChild(panel);
  env.attachFiberChain(panel, { selectorCtx, popoverProps, convId: 'conv-ultra' }); // no globalModelCtx (no eKa.Provider)

  const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
  assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1');
  assert.equal(panel.getAttribute('data-ces-orch-tunable'), 'true');

  // Drag/key adjust Orchestrator planner effort tier
  const sliderRoot = panel.querySelector('.ces-root');
  sliderRoot.dispatchEvent({ type: 'keydown', key: 'Home' });
  assert.equal(orchSelectCalls[0], neonLow.value, 'Orchestrator slider must invoke orchestratorPick.select');

  // Clicking the Orchestrator row itself does not swallow native event
  const rOrch = env.simulateNativeClick(orchRow, () => { isOpen = false; });
  assert.equal(rOrch.ck.defaultPrevented, false);
  assert.equal(rOrch.nativeCalled, true);

  // Clicking multi-tier Claude Opus 5.5 falls back to unwrappedSetSelectedModel and keeps menu open
  isOpen = true;
  const rOpus = env.simulateNativeClick(opusRow.groupSpan);
  assert.equal(rOpus.ck.defaultPrevented, true);
  assert.deepEqual(unwrappedCalls, ['Claude Opus 5.5 (Low)']);
  assert.equal(selectedModel.label, 'Claude Opus 5.5 (Low)');
  assert.equal(isOpen, true);

  panel.remove();
  agObs.rescan();
  assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false);
  agObs.stop();
});


test('Scenario 3 (Legacy Antigravity v2.33): display-name keys + eKa.Provider commit, strict Fail-Open on commit failure', () => {
  const env = createSimEnv();
  const hLow = { label: 'Gemini 4 Hydrogen (Low)', modelId: 'h-low', value: 1 };
  const hHigh = { label: 'Gemini 4 Hydrogen (High)', modelId: 'h-high', value: 2 };
  const cLow = { label: 'Claude 4.5 (Low)', modelId: 'c-low', value: 3 };
  const cHigh = { label: 'Claude 4.5 (High)', modelId: 'c-high', value: 4 };
  let selectedModel = hLow;
  let shouldFailCommit = false;
  const commits = [];

  const selectorCtx = {
    effortIndex: new Map([
      ['Gemini 4 Hydrogen', new Map([['low', hLow], ['high', hHigh]])],
      ['Claude 4.5', new Map([['low', cLow], ['high', cHigh]])],
    ]),
    modelOptions: [hLow, hHigh, cLow, cHigh],
    get selectedModel() { return selectedModel; },
  };
  const globalModelCtx = {
    setModelConfigByLabelForConversation(label, convId, keepOpen) {
      if (shouldFailCommit) throw new Error('boom');
      commits.push({ label, convId, keepOpen });
      selectedModel = selectorCtx.modelOptions.find((o) => o.label === label) || selectedModel;
    },
  };

  const trigger = env.makeTrigger('Gemini 4 Hydrogen', 'Low');
  env.body.appendChild(trigger);
  const { panel, listWrap } = env.makePanel();
  const cRow = env.addGroupRow(listWrap, 'Claude 4.5', 'High');
  env.body.appendChild(panel);
  env.attachFiberChain(panel, { selectorCtx, convId: 'conv-233', globalModelCtx });

  const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
  const rOk = env.simulateNativeClick(cRow.groupSpan);
  assert.equal(rOk.ck.defaultPrevented, true);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].keepOpen, true);

  // Simulate commit failure -> switching to another unselected row must Fail-Open to native click
  shouldFailCommit = true;
  const hRow = env.addGroupRow(listWrap, 'Gemini 4 Hydrogen', 'Low');
  const rFail = env.simulateNativeClick(hRow.groupSpan);
  assert.equal(rFail.ck.defaultPrevented, false, 'Failed _commitAgOpt must NOT swallow click');
  assert.equal(rFail.nativeCalled, true, 'Failed _commitAgOpt must fall through to native click');
  agObs.stop();
});


test('Scenario 4 (Unknown legacy / future broken Fiber): 0 mounts, no data-ces-slider-ready, 0 click interception 100% pass-through', () => {
  const env = createSimEnv();
  const trigger = env.makeTrigger('Unknown Model');
  env.body.appendChild(trigger);
  const { panel, listWrap } = env.makePanel();
  const gRow = env.addGroupRow(listWrap, 'Future Model X', 'High');
  const sRow = env.addSingleRow(listWrap, 'Future Model Y');
  env.body.appendChild(panel);
  // Intentionally attach no __reactFiber$

  const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
  assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false, 'Native submenu CSS must remain unhidden when Fiber ctx is null');
  assert.equal(panel.querySelector('.ces-ag-section'), null, 'Must not mount broken slider section when ctx is null');

  for (const target of [gRow.groupSpan, sRow]) {
    const res = env.simulateNativeClick(target);
    assert.equal(res.pu._stopped, false);
    assert.equal(res.mu._stopped, false);
    assert.equal(res.ck.defaultPrevented, false);
    assert.equal(res.ck._stopped, false);
    assert.equal(res.nativeCalled, true);
  }
  agObs.stop();
});


test('Scenario 5 (Multi-trigger split + custom model + dual-Observer anti-storm + bundle budget): all contracts pass', async () => {
  const env = createSimEnv();

  // 1) Multi-trigger split: subagent trigger precedes main inside [data-testid="subagent-tab-conversation"]; panel has its own Fiber
  const subWrap = env.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-conversation' } });
  const subTrigger = env.makeTrigger('Subagent Old Model');
  subWrap.appendChild(subTrigger);
  env.body.appendChild(subWrap);

  const mainTrigger = env.makeTrigger('Main Model');
  env.body.appendChild(mainTrigger);
  const pickedTrig = upstreamLib.findAntigravityTrigger(env.doc);
  assert.equal(pickedTrig, mainTrigger, 'findAntigravityTrigger must skip subagent-tab-conversation trigger');

  // panel carries a distinct Fiber context from mainTrigger; verify getLiveContext prefers panel
  const fLow = { label: 'Gemini 3.8 Flash (Low)', modelId: 'f-low', value: 10 };
  const fHigh = { label: 'Gemini 3.8 Flash (High)', modelId: 'f-high', value: 11 };
  const customOpt = { label: 'My Custom Endpoint', modelId: 'custom-1', isCustom: true, value: 99 };
  env.attachFiberChain(mainTrigger, {
    selectorCtx: { effortIndex: new Map(), modelOptions: [customOpt], selectedModel: customOpt },
    globalModelCtx: { setModelConfigByLabelForConversation() {} },
  });
  const { panel, listWrap } = env.makePanel();
  const flashRow = env.addGroupRow(listWrap, 'Gemini 3.8 Flash', 'Low');
  const customRow = env.addSingleRow(listWrap, 'My Custom Endpoint', true); // missing data-model-label
  env.body.appendChild(panel);
  let activeModel = customOpt;
  env.attachFiberChain(panel, {
    selectorCtx: {
      effortIndex: new Map([['gemini-3.8-flash', new Map([['low', fLow], ['high', fHigh]])]]),
      modelOptions: [fLow, fHigh, customOpt],
      get selectedModel() { return activeModel; },
    },
    globalModelCtx: {
      setModelConfigByLabelForConversation(l) { activeModel = l === fHigh.label ? fHigh : fLow; },
    },
  });

  // 2) Start via slider-coexist; verify 0ms first open + 32ms coalesced throttle while menu open
  const ctl = sliderCoexist.createEffortSliderController({ window: env.win, document: env.doc });
  ctl.sync({ effortSliderModule: 'on' });
  assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1');

  // Custom model & missing data-model-label row pass through native click; fallback text match identifies active item
  assert.equal(customRow.getAttribute('data-ces-model-selected'), 'true');
  const rCustom = env.simulateNativeClick(customRow);
  assert.equal(rCustom.ck.defaultPrevented, false);
  assert.equal(rCustom.nativeCalled, true);

  // Trigger 50 high-freq DOM mutations (incl. panel changes & ignored glyph/caret nodes) -> throttled within 32ms window
  const mo = env.observers.find((o) => (o.target === env.body || o.target === env.html) && o.opts?.childList) || env.observers[0];
  assert.ok(mo, 'Expected effort-slider childList MutationObserver attached');
  const baseScans = ctl.getState().perfStats.executedScans;
  const glyphNode = env.makeEl('span', { className: 'ag-cs-panel-row-glyph' });
  panel.appendChild(glyphNode);
  for (let i = 0; i < 20; i++) mo.trigger([{ type: 'childList', target: glyphNode, addedNodes: [] }]);
  assert.equal(ctl.getState().perfStats.executedScans, baseScans, 'Ignored glyph mutations must execute 0 scans');

  for (let i = 0; i < 30; i++) mo.trigger([{ type: 'childList', target: flashRow.row, addedNodes: [] }]);
  const afterImmediate = ctl.getState().perfStats.executedScans;
  assert.ok(afterImmediate <= baseScans + 1, `Expected at most 1 immediate scan on open, got ${afterImmediate - baseScans}`);
  await new Promise((r) => setTimeout(r, 60));
  const afterWindow = ctl.getState().perfStats.executedScans;
  assert.ok(afterWindow <= baseScans + 2, `30 burst mutations inside open menu must coalesce into <=2 scans, got ${afterWindow - baseScans}`);

  // 2b) When menu detaches from DOM (outer body childList only), throttle flushes immediately to clear data-ces-slider-ready
  assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1', 'data-ces-slider-ready must be 1 while panel is mounted');
  panel.remove();
  mo.trigger([{ type: 'childList', target: env.body, addedNodes: [], removedNodes: [panel] }]);
  assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false, 'Closing model panel must immediately clear data-ces-slider-ready without waiting for destroy()');

  // 3) readSettings memory cache check: storage event invalidates once; next 20 reads do 0 extra getItem
  const getsBefore = env.localStorage._getCount;
  env.localStorage.setItem('ag.codexEffortSlider.settings.v1', JSON.stringify({ motion: 'fast', ticks: 'highlight' }));
  env.win.dispatchEvent(Object.assign(new env.win.Event('storage'), { key: 'ag.codexEffortSlider.settings.v1' }));
  for (let i = 0; i < 20; i++) {
    assert.equal(upstreamLib.motionMode(env.win, null, env.doc), 'fast');
  }
  assert.equal(env.localStorage._getCount - getsBefore, 1, 'readSettings must cache settings in memory instead of reading localStorage every frame');
  env.localStorage.setItem('ag.codexEffortSlider.settings.v1', JSON.stringify({ motion: 'quick', ticks: 'dim' }));
  env.win.dispatchEvent(Object.assign(new env.win.Event('storage'), { key: 'ag.codexEffortSlider.settings.v1' }));
  assert.equal(upstreamLib.motionMode(env.win, null, env.doc), 'quick', 'storage event must invalidate readSettings cache');
  assert.equal(env.localStorage._getCount - getsBefore, 2);

  // 4) ui-runtime OWN_PLUGIN_SELECTOR & mascot handoff animation preserved when model picker opens
  const uiSrc = fs.readFileSync(path.join(ROOT, 'ui-runtime.js'), 'utf8');
  assert.ok(uiSrc.includes('.ces-ag-section, .ces-set, #ag-codex-effort-slider-styles'));
  assert.equal(uiSrc.includes("document.querySelector?.('[data-testid=\"model-selector-panel\"]')"), false);

  // 5) model-glyph-crystal Orchestrator WebGL2 deferred first-frame rAF mount & teardown cancel
  let webglMountCalls = 0;
  const mCtl = mgc.createModelGlyphCrystalController({
    animatedIcons: null,
    crystalPrismCore: {
      mountCrystalPrismBar() {
        webglMountCalls += 1;
        return { step() {}, isIdle: () => true, setPointerClient() {}, setReduceMotion() {}, wake() {}, dispose() {} };
      },
    },
    isDestroyed: () => false,
    isComposerRestyleEnabled: () => true,
    isZh: () => true,
    isDarkTheme: () => true,
    motionReduced: () => false,
    getMinFrameGapMs: () => 0,
    canMountRealCanvas: () => true,
    getLastPointerPos: () => null,
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
  });
  const orchPanelEnv = createSimEnv();
  const { panel: orchPanel, listWrap: orchWrap } = orchPanelEnv.makePanel();
  const orchItem = orchPanelEnv.makeEl('button', { attrs: { 'data-selected': 'true' }, text: 'Orchestrator' });
  orchWrap.appendChild(orchItem);
  orchPanelEnv.body.appendChild(orchPanel);
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  globalThis.document = orchPanelEnv.doc;
  globalThis.requestAnimationFrame = orchPanelEnv.win.requestAnimationFrame.bind(orchPanelEnv.win);
  globalThis.cancelAnimationFrame = orchPanelEnv.win.cancelAnimationFrame.bind(orchPanelEnv.win);
  try {
    mCtl.syncModelSelectorPanel({ isOrchestrator: true, brand: 'antigravity', tier: 'auto' });
    assert.equal(webglMountCalls, 0, 'First menu open must defer heavy WebGL2 shader compile to next rAF frame');
    mCtl.teardownCrystalMount();
    orchPanelEnv.advanceRaf();
    assert.equal(webglMountCalls, 0, 'teardownCrystalMount must cancel pending mountRafId before rAF fires');
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }

  // 6) Bundle size budget & REMOVE_EXPRESSION cleanup check
  const expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  const bytes = Buffer.byteLength(expr, 'utf8');
  assert.ok(bytes < 690 * 1024, `Default bundle must be strictly < 706,560 B (690 KiB), got ${bytes}`);
  assert.ok(bytes <= 704000, `Default bundle must stay <= 704,000 B, got ${bytes}`);
  const pulseBytes = fs.statSync(path.join(ROOT, 'pulse-vial-bridge.js')).size;
  assert.ok(pulseBytes < 36864, `pulse-vial-bridge.js must stay < 36,864 B, got ${pulseBytes}`);
  assert.ok(cdp.REMOVE_EXPRESSION.includes("'data-ces-slider-ready'"));

  ctl.destroy();
  assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false);
});

test('Scenario 6 (Pro plan matrix): Argon/Flash/Claude/GPT-OSS & Argon-only Orchestrator (no Carbon); disabled models never commit & Fail-Open 100%', () => {
  const env = createSimEnv();
  const argLow = { label: 'Gemini 4 Argon (Low)', modelId: 'gemini-4-argon-low', value: 1201 };
  const argMed = { label: 'Gemini 4 Argon (Medium)', modelId: 'gemini-4-argon-medium', value: 1202 };
  const argHigh = { label: 'Gemini 4 Argon (High)', modelId: 'gemini-4-argon-high', value: 1203 };
  const flashLow = { label: 'Gemini 3.8 Flash (Low)', modelId: 'gemini-3.8-flash-low', value: 1320 };
  const flashHigh = { label: 'Gemini 3.8 Flash (High)', modelId: 'gemini-3.8-flash-high', value: 1318 };
  const claudeSon = { label: 'Claude Sonnet 4.6 (Thinking)', modelId: 'claude-sonnet-4-6-thinking', value: 1410 };
  const gptOss = { label: 'GPT-OSS 120B (Medium)', modelId: 'gpt-oss-120b-medium', value: 342 };
  const neonLockedLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534, disabled: true };
  const neonLockedHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, disabled: true };
  const proDisabledLow = { label: 'Gemini 4 Pro Locked (Low)', modelId: 'gemini-4-pro-locked-low', value: 1550 };
  const proDisabledHigh = { label: 'Gemini 4 Pro Locked (High)', modelId: 'gemini-4-pro-locked-high', value: 1551 };
  const orchArgon = { label: 'Orchestrator (Argon)', modelId: 'gemini-pro-orchestrator-argon', value: 1299 };

  const planners = [argLow, argMed, argHigh]; // Argon only (no Carbon)
  const modelOptions = [
    argLow, argMed, argHigh, flashLow, flashHigh, claudeSon, gptOss,
    neonLockedLow, neonLockedHigh, proDisabledLow, proDisabledHigh, orchArgon,
  ];
  let selectedModel = orchArgon;
  let isOpen = true;
  const commits = [];
  const orchPicks = [];

  const selectorCtx = {
    effortIndex: new Map([
      ['gemini-4-argon', new Map([['low', argLow], ['medium', argMed], ['high', argHigh]])],
      ['gemini-3.8-flash', new Map([['low', flashLow], ['high', flashHigh]])],
      ['gemini-4-neon', new Map([['low', neonLockedLow], ['high', neonLockedHigh]])],
      ['gemini-4-pro-locked', new Map([['low', proDisabledLow], ['high', proDisabledHigh]])],
    ]),
    modelOptions,
    get selectedModel() { return selectedModel; },
    orchestratorPlanners: planners,
    orchestratorPlannerIndex: new Map([['gemini-4-argon', new Map([['low', argLow], ['medium', argMed], ['high', argHigh]])]]),
    orchestratorDefaultPlanner: argMed,
    orchestratorPick: { model: null, select(v) { orchPicks.push(v); this.model = v === 0 ? null : v; } },
  };
  const globalModelCtx = {
    setModelConfigByLabelForConversation(label) {
      commits.push(label);
      selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
    },
  };

  const trigger = env.makeTrigger('Orchestrator');
  env.body.appendChild(trigger);
  const { panel, listWrap } = env.makePanel();
  const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator' });
  listWrap.appendChild(orchRow);
  const argonRow = env.addGroupRow(listWrap, 'Gemini 4 Argon', 'Medium');
  const flashRow = env.addGroupRow(listWrap, 'Gemini 3.8 Flash', 'Low');
  env.addSingleRow(listWrap, claudeSon.label);
  env.addSingleRow(listWrap, gptOss.label);
  const neonAttrDisabledRow = env.addGroupRow(listWrap, 'Gemini 4 Neon', 'High');
  neonAttrDisabledRow.row.setAttribute('aria-disabled', 'true');
  const dataDisabledRow = env.addGroupRow(listWrap, 'Gemini 4 Pro Locked', 'Low');
  dataDisabledRow.row.setAttribute('data-disabled', '');
  env.body.appendChild(panel);
  env.attachFiberChain(panel, { selectorCtx, convId: 'conv-pro', globalModelCtx });

  const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
  assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1');

  // 1) Argon-only Orchestrator slider works cleanly with no Carbon null dereference
  const sliderRoot = panel.querySelector('.ces-root');
  assert.equal(panel.querySelectorAll('.ces-tick').length, 3);
  sliderRoot.dispatchEvent({ type: 'keydown', key: 'End' });
  assert.equal(orchPicks[0], argHigh.value);

  // 2) Disabled rows (aria-disabled="true" / targetOption.disabled===true / data-disabled) never call _commitAgOpt & Fail-Open 100%
  const commitsBeforeDisabled = commits.length;
  for (const disTarget of [neonAttrDisabledRow.groupSpan, dataDisabledRow.groupSpan]) {
    const rDis = env.simulateNativeClick(disTarget, () => { isOpen = false; });
    assert.equal(rDis.pu._stopped, false);
    assert.equal(rDis.mu._stopped, false);
    assert.equal(rDis.ck.defaultPrevented, false);
    assert.equal(rDis.nativeCalled, true);
  }
  assert.equal(commits.length, commitsBeforeDisabled, 'Disabled/restricted models must NEVER call _commitAgOpt');

  // 3) Switching to adjustable Gemini 4 Argon & Gemini 3.8 Flash syncs slider and keeps menu open
  isOpen = true;
  const rArg = env.simulateNativeClick(argonRow.groupSpan);
  assert.equal(rArg.ck.defaultPrevented, true);
  assert.equal(selectedModel.label, 'Gemini 4 Argon (Medium)');
  assert.equal(isOpen, true);

  const rFlash = env.simulateNativeClick(flashRow.groupSpan);
  assert.equal(rFlash.ck.defaultPrevented, true);
  assert.equal(selectedModel.label, 'Gemini 3.8 Flash (Low)');
  assert.equal(panel.querySelectorAll('.ces-tick').length, 2);

  agObs.stop();
});

test('Scenario 7 (R1-R5 hardening): single commit on drag release + 0 prototype tampering + startCascade stage cache + 0 direct Google calls + chunked fold', async () => {
  // R1: Drag across 4 tiers (Low -> Medium -> High -> Extra): 0 commits during pointerdown/pointermove, exactly 1 commit on pointerup
  const env = createSimEnv();
  const commits = [];
  const rowEl = env.makeEl('div', { className: 'ces-ag-effort-row' });
  const valEl = env.makeEl('span', { className: 'ces-ag-effort-value' });
  const container = env.makeEl('div', { className: 'ces-inline' });
  rowEl.appendChild(valEl);
  rowEl.appendChild(container);
  env.body.appendChild(rowEl);

  let official = 'low';
  const mountR1 = upstreamLib.mountCodexEffortSlider({
    container,
    row: rowEl,
    valueElement: valEl,
    document: env.doc,
    window: env.win,
    seat: {
      isClaude: false,
      locked: false,
      effortLevels: [
        { effort: 'low', label: 'Low' },
        { effort: 'medium', label: 'Medium' },
        { effort: 'high', label: 'High' },
        { effort: 'xhigh', label: 'Extra' },
      ],
      get currentEffort() { return official; },
      selectEffort(item) {
        const eff = typeof item === 'string' ? item : item.effort;
        commits.push(eff);
        official = eff;
      },
    },
  });
  const track = container.querySelector('.ces-track');
  assert.ok(track);
  // track rect width = 220, usable = 220 - 28 = 192, centers at x = 14, 78, 142, 206
  track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 14, pointerId: 1 });
  track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 78, pointerId: 1 });
  assert.equal(valEl.textContent, 'Medium', 'pointermove must update visual preview immediately');
  track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 142, pointerId: 1 });
  assert.equal(valEl.textContent, 'High');
  track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 206, pointerId: 1 });
  assert.equal(valEl.textContent, 'Extra');
  assert.equal(commits.length, 0, 'R1: dragging across 4 tiers must trigger 0 commits before pointerup');

  track.dispatchEvent({ type: 'pointerup', button: 0, clientX: 206, pointerId: 1 });
  assert.deepEqual(commits, ['xhigh'], 'R1: pointerup must commit exactly 1 time with final tier');

  // Drag out and back to original tier before release -> 0 commits
  track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 206, pointerId: 2 });
  track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 78, pointerId: 2 });
  track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 206, pointerId: 2 });
  track.dispatchEvent({ type: 'pointerup', button: 0, clientX: 206, pointerId: 2 });
  assert.equal(commits.length, 1, 'R1: dragging away and returning to official tier before pointerup must trigger 0 extra commits');
  mountR1.unmount();

  // R2: Zero HTMLElement.prototype.focus / Element.prototype.focus tampering in source or runtime
  const upSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  assert.equal(upSrc.includes('HTMLElement.prototype'), false, 'R2: upstream-client.js must not reference HTMLElement.prototype');
  assert.equal(upSrc.includes('Element.prototype'), false, 'R2: upstream-client.js must not reference Element.prototype');

  const envR2 = createSimEnv();
  const editor = envR2.makeEl('div', { attrs: { contenteditable: 'true' } });
  let blurCalls = 0;
  editor.blur = () => { blurCalls += 1; };
  envR2.body.appendChild(editor);
  const oLow = { label: 'Gemini 4 Neon (Low)', modelId: 'n-low', value: 1 };
  const oHigh = { label: 'Gemini 4 Neon (High)', modelId: 'n-high', value: 2 };
  const cLow = { label: 'Claude 4.5 (Low)', modelId: 'c-low', value: 3 };
  const cHigh = { label: 'Claude 4.5 (High)', modelId: 'c-high', value: 4 };
  let selR2 = oLow;
  const { panel: pR2, listWrap: lwR2 } = envR2.makePanel();
  const cRowR2 = envR2.addGroupRow(lwR2, 'Claude 4.5', 'High');
  envR2.body.appendChild(pR2);
  envR2.attachFiberChain(pR2, {
    selectorCtx: {
      effortIndex: new Map([
        ['Gemini 4 Neon', new Map([['low', oLow], ['high', oHigh]])],
        ['Claude 4.5', new Map([['low', cLow], ['high', cHigh]])],
      ]),
      modelOptions: [oLow, oHigh, cLow, cHigh],
      get selectedModel() { return selR2; },
    },
    popoverProps: {
      modelOptions: [oLow, oHigh, cLow, cHigh],
      get selectedModel() { return selR2; },
      open: true,
      setIsOpen() {},
      setSelectedModel(opt) {
        selR2 = opt;
        envR2.doc.activeElement = editor;
        editor.dispatchEvent({ type: 'focus' });
      },
    },
  });
  const protoFocus = function () {};
  const FakeHTMLElement = { prototype: { focus: protoFocus } };
  const FakeElement = { prototype: { focus: protoFocus } };
  const prevHtmlEl = globalThis.HTMLElement;
  const prevEl = globalThis.Element;
  const prevDoc = globalThis.document;
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.Element = FakeElement;
  globalThis.document = envR2.doc;
  try {
    const obsR2 = upstreamLib.installAntigravityObserver({ document: envR2.doc, window: envR2.win, MutationObserver: envR2.win.MutationObserver });
    envR2.simulateNativeClick(cRowR2.groupSpan);
    assert.equal(FakeHTMLElement.prototype.focus, protoFocus, 'R2: HTMLElement.prototype.focus must stay untouched');
    assert.equal(FakeElement.prototype.focus, protoFocus, 'R2: Element.prototype.focus must stay untouched');
    assert.ok(blurCalls >= 1, 'R2: scoped focus listener on editor must neutralize focus theft without prototype mutation');
    obsR2.stop();
  } finally {
    if (prevHtmlEl === undefined) delete globalThis.HTMLElement; else globalThis.HTMLElement = prevHtmlEl;
    if (prevEl === undefined) delete globalThis.Element; else globalThis.Element = prevEl;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }

  // R3: sidebar-client.js caches winning startCascade stage so 2nd new chat needs only 1 RPC (0 probe errors)
  const sbSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'sidebar-studio', 'sidebar-client.js'), 'utf8');
  assert.ok(sbSrc.includes('cachedStartCascadeStage'), 'R3: sidebar-client.js must cache winning startCascade stage');
  let startStageCalls = 0;
  const sbEnv = createSimEnv();
  const fakeLs = {
    async startCascade(arg) {
      startStageCalls += 1;
      // Reject stage1 (with workspace), accept stage2 (without workspace)
      if (arg.customAgentSpec && 'workspace' in arg.customAgentSpec) {
        throw new Error('unsupported workspace field');
      }
      return { cascadeId: `cid-${startStageCalls}` };
    },
    async sendUserCascadeMessage() { return {}; },
  };
  const rootEl = sbEnv.makeEl('div', { attrs: { id: 'root' } });
  rootEl.__reactFiber$r3 = {
    tag: 10,
    memoizedProps: { value: { store: { getState: () => ({ trajectorySummaries: { summaries: {} } }), subscribe: () => () => {} } } },
    sibling: {
      tag: 10,
      memoizedProps: { value: { sendUserCascadeMessage: async () => ({}) } },
      sibling: {
        tag: 10,
        memoizedProps: { value: { navigate: () => {}, subscribe: () => () => {} } },
        sibling: {
          tag: 10,
          memoizedProps: { value: { core: { projectManagementService: { projectsStateProvider: { getState: () => [] }, lsClient: fakeLs } } } },
        },
      },
    },
  };
  sbEnv.body.appendChild(rootEl);
  const sbCtx = {
    window: null,
    globalThis: null,
    document: sbEnv.doc,
    localStorage: sbEnv.localStorage,
    MutationObserver: sbEnv.win.MutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: sbEnv.win.requestAnimationFrame,
    cancelAnimationFrame: sbEnv.win.cancelAnimationFrame,
    getComputedStyle: sbEnv.win.getComputedStyle,
    performance: sbEnv.win.performance,
    setTimeout,
    clearTimeout,
    Map, Set, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON, Promise, Error, URL,
    __agPrismSidebarResolve: undefined,
    __agPrismSidebarMeta: { baseUrl: 'http://127.0.0.1:0' },
  };
  sbCtx.window = sbCtx;
  sbCtx.globalThis = sbCtx;
  const sbModalsSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'sidebar-studio', 'sidebar-client-modals.js'), 'utf8');
  vm.runInNewContext(sbModalsSrc, sbCtx);
  vm.runInNewContext(sbSrc, sbCtx);
  sbCtx.__agPrismSidebar.sync({ sidebarStudio: 'on' });
  await new Promise((r) => setTimeout(r, 15));
  const ops = sbCtx.__agPrismSidebarHostOps;
  const r1 = await ops.reserveSession({ idempotencyKey: 'r3-1', scopeRef: 's1', kind: 'knowledge', title: 'T1', dirPath: '' });
  assert.equal(r1.ok, true);
  assert.equal(startStageCalls, 2, 'First reserveSession probes stage1 -> falls back to stage2 (2 calls)');
  const r2 = await ops.reserveSession({ idempotencyKey: 'r3-2', scopeRef: 's1', kind: 'knowledge', title: 'T2', dirPath: '' });
  assert.equal(r2.ok, true);
  assert.equal(startStageCalls, 3, 'R3: second reserveSession must hit cached stage2 directly in 1 call (0 failing probes)');
  sbCtx.__agPrismSidebar.destroy();

  // R4: cdp.js main bundle has 0 direct translate.googleapis.com calls; daemon offline reports offline directly
  const expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  const googleTransRe = new RegExp(['translate', 'googleapis', 'com'].join('\\.'), 'i');
  assert.equal(googleTransRe.test(expr), false, 'R4: compiled bundle must contain zero translate.googleapis.com');
  assert.ok(Buffer.byteLength(expr, 'utf8') <= 704000, 'Default bundle must stay <= 704,000 B (< 690 KiB)');

  // R5: host-workbench-enhancer chunked fold (unused compat/inline-widget.cjs physically removed)
  const hweSrc = fs.readFileSync(path.join(ROOT, 'host-workbench-enhancer.js'), 'utf8');
  const hweEnv = createSimEnv();
  const conv = hweEnv.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const turn1 = hweEnv.makeEl('div', { attrs: { 'data-testid': 'user-input-step' } });
  const turn2 = hweEnv.makeEl('div', { attrs: { 'data-testid': 'user-input-step' } });
  conv.appendChild(turn1);
  let foldClicks = 0;
  for (let i = 0; i < 6; i++) {
    const b = hweEnv.makeEl('button', { attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'true' } });
    b.click = () => { foldClicks += 1; b.setAttribute('aria-expanded', 'false'); };
    b.compareDocumentPosition = (other) => (other === turn2 ? 2 : 4);
    conv.appendChild(b);
  }
  conv.appendChild(turn2);
  turn2.compareDocumentPosition = () => 2; // preceding relative to earlier nodes
  hweEnv.body.appendChild(conv);

  const hweSb = {
    document: hweEnv.doc,
    window: hweEnv.win,
    requestAnimationFrame: hweEnv.win.requestAnimationFrame.bind(hweEnv.win),
    cancelAnimationFrame: hweEnv.win.cancelAnimationFrame.bind(hweEnv.win),
    performance: hweEnv.win.performance,
    MutationObserver: hweEnv.win.MutationObserver,
    ResizeObserver: class { observe() {} disconnect() {} },
    getComputedStyle: hweEnv.win.getComputedStyle,
    setTimeout,
    clearTimeout,
    Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean,
  };
  hweSb.window = hweSb;
  hweSb.globalThis = hweSb;
  vm.runInNewContext(hweSrc, hweSb);
  const hweCtl = hweSb.__agPrismHostEnhancer.createHostEnhancerController({
    isDestroyed: () => false,
    isDarkTheme: () => true,
    isZh: () => true,
    getLang: () => 'zh-CN',
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    runGuardedMut: (fn) => fn(),
  });
  const totalFold = hweCtl.foldHistoricalSteps();
  assert.equal(totalFold, 6, 'R5: foldHistoricalSteps must return total matched count');
  assert.equal(foldClicks, 2, 'R5: first frame must click only 2 collapsibles');
  hweEnv.advanceRaf();
  assert.equal(foldClicks, 4, 'R5: second frame clicks next 2 collapsibles');
  hweCtl.destroy();
  hweEnv.advanceRaf();
  assert.equal(foldClicks, 4, 'R5: destroy() must cancel remaining pending foldRafId');
});

test('Scenario 8 (Orchestrator cluster entry + right submenu keeps menu open): clicking cluster/submenu stays open with strict Fail-Open (EN+VI L3 & shared wrapper guard)', () => {
  const env = createSimEnv();
  const neonLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 };
  const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
  const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
  const neonXHigh = { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
  const carbLow = { label: 'Gemini 4 Carbon (Low)', modelId: 'gemini-4-carbon-low', value: 1520 };
  const carbMed = { label: 'Gemini 4 Carbon (Medium)', modelId: 'gemini-4-carbon-medium', value: 1521 };
  const carbHigh = { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522 };
  const opusLow = { label: 'Claude Opus 5.5 (Low)', modelId: 'claude-opus-5-5-low', value: 1400 };
  const opusMed = { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', value: 1401 };
  const opusHigh = { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', value: 1402 };
  const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };

  const planners = [neonLow, neonMed, neonHigh, neonXHigh, carbLow, carbMed, carbHigh, opusLow, opusMed, opusHigh];
  const modelOptions = [...planners, orchNeon];
  let selectedModel = neonXHigh;
  let isOpen = true;
  const commits = [];
  const orchPicks = [];

  const plannerIdx = new Map([
    ['gemini-4-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])],
    ['gemini-4-carbon', new Map([['low', carbLow], ['medium', carbMed], ['high', carbHigh]])],
    ['claude-opus-5-5', new Map([['low', opusLow], ['medium', opusMed], ['high', opusHigh]])],
  ]);
  const selectorCtx = {
    effortIndex: plannerIdx,
    modelOptions,
    get selectedModel() { return selectedModel; },
    orchestratorPlanners: planners,
    orchestratorPlannerIndex: plannerIdx,
    orchestratorDefaultPlanner: neonXHigh,
    orchestratorPick: {
      model: null,
      select(v) { orchPicks.push(v); this.model = v === 0 ? null : v; },
    },
  };
  const globalModelCtx = {
    setModelConfigByLabelForConversation(label, convId, keepOpen) {
      commits.push({ label, convId, keepOpen });
      selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
    },
  };

  const trigger = env.makeTrigger('Gemini 4 Neon', 'Extra');
  env.body.appendChild(trigger);
  const { panel, listWrap } = env.makePanel();
  const neonRow = env.addGroupRow(listWrap, 'Gemini 4 Neon', 'Extra');
  const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator Gemini 4 Neon Extra New' });
  listWrap.appendChild(orchRow);
  env.body.appendChild(panel);
  env.attachFiberChain(panel, { selectorCtx, convId: 'conv-orch-8', globalModelCtx });

  const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });

  // Verify SLIDER_CSS uses standard top-level selectors (no :is(>svg...) silently dropped by Chromium)
  const sliderStyle = env.doc.getElementById('ag-codex-effort-slider-styles');
  assert.ok(sliderStyle, 'Slider style tag must be injected');
  assert.equal(sliderStyle.textContent.includes(':is(>svg'), false, 'SLIDER_CSS must NOT contain invalid :is(>svg...) relative selector');
  assert.equal(
    sliderStyle.textContent.includes("[data-ces-orch-row='1']>svg:last-child:not(:first-child):not(.lucide-check)"),
    true,
    'SLIDER_CSS must use standard top-level selector to hide L2 chevron arrow'
  );

  // 1) First click on Orchestrator row from standard model (Gemini 4 Neon) intercepts close and keeps picker open
  const rEnterOrch = env.simulateNativeClick(orchRow, () => { isOpen = false; });
  assert.equal(rEnterOrch.pu._stopped, true);
  assert.equal(rEnterOrch.ck.defaultPrevented, true);
  assert.equal(rEnterOrch.nativeCalled, false, 'Switching from normal model to Orchestrator must keep menu open');
  assert.equal(isOpen, true);
  assert.equal(selectedModel, orchNeon);
  assert.equal(panel.getAttribute('data-ces-orch-tunable'), 'true');
  assert.equal(orchRow.getAttribute('data-ces-model-selected'), 'true');
  assert.equal(neonRow.row.getAttribute('data-ces-model-selected'), 'false');

  // 2) Second click on already-selected Orchestrator row passes native event through to close menu
  const rSecondOrch = env.simulateNativeClick(orchRow, () => { isOpen = false; });
  assert.equal(rSecondOrch.ck.defaultPrevented, false);
  assert.equal(rSecondOrch.nativeCalled, true);
  assert.equal(isOpen, false);
  isOpen = true;

  // 3) Mount right-side Orchestrator Layer 2 planner submenu (sibling portal) + Layer 3 effort submenu (Low / Medium / High) + unrelated context menu
  const subOverlay = env.makeEl('div', { className: 'agy-overlay' });
  const subMenu = env.makeEl('div', { attrs: { role: 'menu' } });
  const subNeon = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Gemini 4 Neon Medium' });
  const subCarb = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Gemini 4 Carbon Medium' });
  const subOpus = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Claude Opus 5.5 Medium' });
  const subDis = env.makeEl('div', { attrs: { role: 'menuitemradio', 'aria-disabled': 'true' }, text: 'Gemini 4 Carbon Medium' });
  subMenu.appendChild(subNeon);
  subMenu.appendChild(subCarb);
  subMenu.appendChild(subOpus);
  subMenu.appendChild(subDis);
  subOverlay.appendChild(subMenu);
  env.body.appendChild(subOverlay);

  const l3Overlay = env.makeEl('div', { className: 'agy-overlay' });
  const l3Menu = env.makeEl('div', { attrs: { role: 'menu' } });
  l3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Low' }));
  l3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Medium ✓' }));
  l3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'High' }));
  l3Overlay.appendChild(l3Menu);
  env.body.appendChild(l3Overlay);

  // Vietnamese-localized pure L3 effort submenu sharing the same outer .agy-overlay as L2 -> hide only the L3 menu, never hide shared subOverlay
  const viL3Menu = env.makeEl('div', { attrs: { role: 'menu' } });
  viL3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Thấp' }));
  viL3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Trung bình ✓' }));
  viL3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Cao' }));
  viL3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Rất cao' }));
  subOverlay.appendChild(viL3Menu);

  const unrelatedMenu = env.makeEl('div', { attrs: { role: 'menu' } });
  const copyItem = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Copy' });
  const pasteItem = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Paste' });
  unrelatedMenu.appendChild(copyItem);
  unrelatedMenu.appendChild(pasteItem);
  env.body.appendChild(unrelatedMenu);

  agObs.rescan();
  assert.equal(subMenu.getAttribute('data-ag-cs-model-submenu'), '1');
  assert.equal(subMenu.getAttribute('data-ag-cs-orch-l2'), '1');
  assert.equal(subOverlay.getAttribute('data-ag-cs-model-submenu'), '1');
  assert.equal(subNeon.getAttribute('data-ces-orch-row'), '1');
  assert.equal(subNeon.getAttribute('data-ces-model-selected'), 'true');
  assert.equal(l3Menu.getAttribute('data-ag-cs-orch-l3'), '1', 'Redundant Layer 3 effort submenu must be hidden');
  assert.equal(l3Overlay.getAttribute('data-ag-cs-orch-l3'), '1', 'Layer 3 dedicated overlay must be hidden');
  assert.equal(viL3Menu.getAttribute('data-ag-cs-orch-l3'), '1', 'Localized Vietnamese Layer 3 effort submenu must be hidden');
  assert.equal(subOverlay.hasAttribute('data-ag-cs-orch-l3'), false, 'Shared overlay containing Layer 2 must NEVER be hidden as Layer 3');
  assert.equal(unrelatedMenu.hasAttribute('data-ag-cs-model-submenu'), false, 'Unrelated context menu must never be touched');
  assert.equal(unrelatedMenu.hasAttribute('data-ag-cs-orch-l3'), false, 'Unrelated context menu must never be hidden as Layer 3');

  // 4) Clicking Claude Opus 5.5 in Layer 2 submenu intercepts pointer/mouse/click, keeps menu open & switches to claude theme
  const pdEv = { type: 'pointerdown', button: 0, bubbles: true };
  const mdEv = { type: 'mousedown', button: 0, bubbles: true };
  subOpus.dispatchEvent(pdEv);
  subOpus.dispatchEvent(mdEv);
  assert.equal(pdEv._stopped, true, 'pointerdown on Layer 2 planner must be stopped');
  assert.equal(mdEv._stopped, true, 'mousedown on Layer 2 planner must be stopped');
  assert.equal(mdEv.defaultPrevented, true, 'mousedown on Layer 2 planner must preventDefault to avoid blur-close');

  const rPickOpus = env.simulateNativeClick(subOpus, () => { isOpen = false; });
  assert.equal(rPickOpus.pu._stopped, true);
  assert.equal(rPickOpus.ck.defaultPrevented, true);
  assert.equal(rPickOpus.nativeCalled, false, 'Clicking new Orchestrator planner in submenu must keep model selector open');
  assert.equal(isOpen, true);
  assert.equal(orchPicks[orchPicks.length - 1], opusMed.value);
  assert.equal(subOpus.getAttribute('data-ces-model-selected'), 'true');
  assert.equal(subNeon.getAttribute('data-ces-model-selected'), 'false');
  assert.equal(panel.querySelector('.ces-root').getAttribute('data-theme'), 'claude');

  // Immediately adjust newly selected Claude Opus 5.5 effort tier (Home -> Low)
  panel.querySelector('.ces-root').dispatchEvent({ type: 'keydown', key: 'Home' });
  assert.equal(orchPicks[orchPicks.length - 1], opusLow.value);

  // 5) Disabled planner and unrelated menus Fail-Open 100%
  const picksBeforeDis = orchPicks.length;
  const rDis = env.simulateNativeClick(subDis, () => { isOpen = false; });
  assert.equal(rDis.ck.defaultPrevented, false);
  assert.equal(rDis.nativeCalled, true);
  assert.equal(orchPicks.length, picksBeforeDis);

  isOpen = true;
  const rCopy = env.simulateNativeClick(copyItem, () => { isOpen = false; });
  assert.equal(rCopy.ck.defaultPrevented, false);
  assert.equal(rCopy.nativeCalled, true);

  // 6) Switch back to Gemini 4 Neon, then click role-less .agy-overlay + <button> Layer 2 -> intercepts bubble, selects Orchestrator + Carbon & stays open
  subOverlay.remove();
  agObs.rescan();
  const btnOverlay = env.makeEl('div', { className: 'agy-overlay' });
  const btnNeon = env.makeEl('button', { text: 'Gemini 4 Neon Medium' });
  const btnCarb = env.makeEl('button', { text: 'Gemini 4 Carbon Medium' });
  btnOverlay.appendChild(btnNeon);
  btnOverlay.appendChild(btnCarb);
  env.body.appendChild(btnOverlay);
  agObs.rescan();
  assert.equal(btnOverlay.getAttribute('data-ag-cs-orch-l2'), '1', 'Overlay without role=menu containing button planner rows must still be detected as Layer 2');

  isOpen = true;
  const rBackNeon = env.simulateNativeClick(neonRow.groupSpan, () => { isOpen = false; });
  assert.equal(rBackNeon.ck.defaultPrevented, true);
  assert.equal(selectedModel.label.startsWith('Gemini 4 Neon'), true);
  assert.equal(isOpen, true);

  // Verify simulateNativeClick attaches bubble listener on .agy-overlay; unselected btnCarb is intercepted, re-clicking selected btnCarb Fails-Open
  const rDirectCarb = env.simulateNativeClick(btnCarb, () => { isOpen = false; });
  assert.equal(rDirectCarb.ck.defaultPrevented, true);
  assert.equal(rDirectCarb.nativeCalled, false, 'Clicking .agy-overlay button planner must intercept click before bubbling to .agy-overlay');
  assert.equal(isOpen, true);
  assert.equal(selectedModel, orchNeon);
  assert.equal(orchPicks[orchPicks.length - 1], carbMed.value);
  assert.equal(btnCarb.getAttribute('data-ces-model-selected'), 'true');

  const rRepeatCarb = env.simulateNativeClick(btnCarb, () => { isOpen = false; });
  assert.equal(rRepeatCarb.ck.defaultPrevented, false, 'Re-clicking already selected planner must Fail-Open');
  assert.equal(rRepeatCarb.nativeCalled, true, 'simulateNativeClick must actually observe bubbling on .agy-overlay when Fail-Open');

  // 7) Panel close unbinds Layer 2 listeners and clears Layer 2 / Layer 3 markers
  panel.remove();
  agObs.rescan();
  assert.equal(btnOverlay.hasAttribute('data-ag-cs-model-submenu'), false);
  assert.equal(btnOverlay.hasAttribute('data-ag-cs-orch-l2'), false);
  assert.equal(btnCarb.hasAttribute('data-ces-orch-row'), false);
  assert.equal(l3Menu.hasAttribute('data-ag-cs-orch-l3'), false);
  assert.equal(l3Overlay.hasAttribute('data-ag-cs-orch-l3'), false);

  // 8) With residual dirty attrs, stop() cleans up completely via _clrAgDom
  btnOverlay.setAttribute('data-ag-cs-model-submenu', '1');
  btnOverlay.setAttribute('data-ag-cs-orch-l2', '1');
  l3Menu.setAttribute('data-ag-cs-orch-l3', '1');
  btnCarb.setAttribute('data-ces-orch-row', '1');
  env.html.setAttribute('data-ces-slider-ready', '1');
  agObs.stop();
  assert.equal(btnOverlay.hasAttribute('data-ag-cs-model-submenu'), false);
  assert.equal(btnOverlay.hasAttribute('data-ag-cs-orch-l2'), false);
  assert.equal(l3Menu.hasAttribute('data-ag-cs-orch-l3'), false);
  assert.equal(btnCarb.hasAttribute('data-ces-orch-row'), false);
  assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false);
});

test('Scenario 9 (PR #12 + Issue #16): valEl logical tier tracking + _sameEffTxt EN/VI aliases, zero English flash/rise on mount & cache clear on unmount', () => {
  const env = createSimEnv();
  const rowEl = env.makeEl('div', { className: 'ces-ag-effort-row' });
  const valEl = env.makeEl('span', { className: 'ces-ag-effort-value' });
  const container = env.makeEl('div', { className: 'ces-inline' });
  rowEl.appendChild(valEl);
  rowEl.appendChild(container);
  env.body.appendChild(rowEl);

  let official = 'medium';
  const mount = upstreamLib.mountCodexEffortSlider({
    container,
    row: rowEl,
    valueElement: valEl,
    document: env.doc,
    window: env.win,
    seat: {
      isClaude: false,
      locked: false,
      effortLevels: [
        { effort: 'minimal', label: 'Minimal' },
        { effort: 'low', label: 'Low' },
        { effort: 'medium', label: 'Medium' },
        { effort: 'high', label: 'High' },
        { effort: 'xhigh', label: 'Extra' },
      ],
      get currentEffort() { return official; },
      selectEffort() {},
    },
  });

  // 1) Initial mount fills empty valEl without replaying ces-text-rise
  assert.equal(valEl.textContent, 'Medium');
  assert.equal(valEl.classList.contains('ces-text-rise'), false, 'Initial mount must not trigger rise flicker');

  // 2) External i18n rewrites (Simplified/Traditional/Parenthesized/Unknown locale) cause 0 overwrites and 0 rise animations
  for (const localized of ['Trung bình', '(Trung bình)', 'Med', 'trung bình', 'Moyen']) {
    valEl.textContent = localized;
    mount.refresh();
    assert.equal(valEl.textContent, localized, `refresh() must preserve external translation "${localized}"`);
    assert.equal(valEl.classList.contains('ces-text-rise'), false);
    assert.equal(valEl.classList.contains('is-claude-changing'), false);
  }

  // 3) Empty DOM with non-empty target must self-heal back to target label
  valEl.textContent = '';
  mount.refresh();
  assert.equal(valEl.textContent, 'Medium', 'Empty valEl must be rewritten when logical label is non-empty');

  // 4) Genuine tier transition updates text and triggers rise animation once
  valEl.textContent = 'Trung bình';
  official = 'high';
  mount.refresh();
  assert.equal(valEl.textContent, 'High');
  assert.equal(valEl.classList.contains('ces-text-rise'), true, 'Real tier transition must still trigger rise animation');

  // Vietnamese alias for xhigh pre-populated before mount must not flash English or replay rise
  mount.unmount();
  assert.equal(valEl.__cesLastLabel, undefined, 'unmount() must clear __cesLastLabel to avoid stale cache on remount');

  valEl.classList.remove('ces-text-rise', 'is-claude-changing');
  valEl.textContent = '(Rất cao)';
  official = 'xhigh';
  const remount = upstreamLib.mountCodexEffortSlider({
    container,
    row: rowEl,
    valueElement: valEl,
    document: env.doc,
    window: env.win,
    seat: {
      isClaude: false,
      locked: false,
      effortLevels: [
        { effort: 'low', label: 'Low' },
        { effort: 'medium', label: 'Medium' },
        { effort: 'high', label: 'High' },
        { effort: 'xhigh', label: 'Extra' },
      ],
      get currentEffort() { return official; },
      selectEffort() {},
    },
  });
  assert.equal(valEl.textContent, '(Rất cao)', 'Initial mount on pre-localized Vietnamese valEl must not flash English');
  assert.equal(valEl.classList.contains('ces-text-rise'), false, 'Initial mount on pre-localized valEl must not trigger rise');
  remount.unmount();
});

test('Scenario 10 (PR #12 + Issue #16): unified 3-site anti-ping-pong (valEl / effortSpan / sib) + allInsideSlider guard + cache clear on close', () => {
  const env = createSimEnv();
  const neonLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 };
  const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
  const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
  const neonXHigh = { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
  const carbLow = { label: 'Gemini 4 Carbon (Low)', modelId: 'gemini-4-carbon-low', value: 1520 };
  const carbMed = { label: 'Gemini 4 Carbon (Medium)', modelId: 'gemini-4-carbon-medium', value: 1521 };
  const carbHigh = { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522 };
  const modelOptions = [neonLow, neonMed, neonHigh, neonXHigh, carbLow, carbMed, carbHigh];
  let selectedModel = neonMed;

  const selectorCtx = {
    effortIndex: new Map([
      ['gemini-4-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])],
      ['gemini-4-carbon', new Map([['low', carbLow], ['medium', carbMed], ['high', carbHigh]])],
    ]),
    modelOptions,
    get selectedModel() { return selectedModel; },
  };
  const globalModelCtx = {
    setModelConfigByLabelForConversation(label) {
      selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
    },
  };

  const trigger = env.makeTrigger('Gemini 4 Neon', 'Medium');
  const effortSpan = trigger.querySelector('span.opacity-70');
  env.body.appendChild(trigger);

  const { panel, listWrap } = env.makePanel();
  const neonRow = env.addGroupRow(listWrap, 'Gemini 4 Neon', 'Medium');
  const carbRow = env.addGroupRow(listWrap, 'Gemini 4 Carbon', 'Medium');
  env.body.appendChild(panel);
  env.attachFiberChain(panel, { selectorCtx, convId: 'conv-i18n-10', globalModelCtx });
  env.attachFiberChain(trigger, { selectorCtx, convId: 'conv-i18n-10', globalModelCtx });

  const agObs = upstreamLib.installAntigravityObserver({
    document: env.doc,
    window: env.win,
    MutationObserver: env.win.MutationObserver,
  });

  const valEl = panel.querySelector('.ces-ag-effort-value');
  assert.ok(valEl, 'Slider value element must be mounted');
  assert.equal(valEl.textContent, 'Medium');
  assert.equal(valEl.classList.contains('ces-text-rise'), false, 'Panel mount must not replay ces-text-rise');

  // Simulate external Vietnamese i18n rewriting all three sites simultaneously
  valEl.textContent = 'Trung bình';
  effortSpan.textContent = ' Trung bình';
  neonRow.effortSpan.textContent = 'Trung bình';
  carbRow.effortSpan.textContent = 'trung bình';

  let valWrites = 0, trigWrites = 0, sibWrites = 0;
  const wrapTextWrite = (el, onWrite) => {
    const desc = Object.getOwnPropertyDescriptor(el, 'textContent');
    Object.defineProperty(el, 'textContent', {
      configurable: true,
      get: desc.get,
      set(v) { onWrite(v); desc.set.call(this, v); },
    });
  };
  wrapTextWrite(valEl, () => { valWrites += 1; });
  wrapTextWrite(effortSpan, () => { trigWrites += 1; });
  wrapTextWrite(neonRow.effortSpan, () => { sibWrites += 1; });

  // Multiple rescans with unchanged tier must cause ZERO overwrites on all 3 sites
  for (let i = 0; i < 5; i += 1) agObs.rescan();
  assert.equal(valWrites, 0, 'valEl must have 0 ping-pong overwrites');
  assert.equal(trigWrites, 0, 'trigger effortSpan must have 0 ping-pong overwrites');
  assert.equal(sibWrites, 0, 'menu row sib must have 0 ping-pong overwrites');
  assert.equal(valEl.textContent, 'Trung bình');
  assert.equal(effortSpan.textContent, ' Trung bình');
  assert.equal(neonRow.effortSpan.textContent, 'Trung bình');
  assert.equal(carbRow.effortSpan.textContent, 'trung bình');

  // allInsideSlider self-trigger guard: mutations strictly inside .ces-ag-section must skip scan()
  const mo = env.observers[env.observers.length - 1];
  let getSelectedReads = 0;
  const origSelDesc = Object.getOwnPropertyDescriptor(selectorCtx, 'selectedModel');
  Object.defineProperty(selectorCtx, 'selectedModel', {
    configurable: true,
    get() { getSelectedReads += 1; return origSelDesc.get(); },
  });
  const readsBeforeInsideMut = getSelectedReads;
  mo.trigger([{ type: 'characterData', target: valEl }]);
  assert.equal(getSelectedReads, readsBeforeInsideMut, 'allInsideSlider mutation must skip scan() completely');

  // Genuine tier switch Medium -> Extra High (xhigh) must update all 3 sites cleanly
  selectedModel = neonXHigh;
  agObs.rescan();
  assert.equal(valEl.textContent, 'Extra High');
  assert.equal(effortSpan.textContent, ' Extra High');
  assert.equal(neonRow.effortSpan.textContent, 'Extra High');

  // External i18n translates Extra High -> Rất cao (Vietnamese) -> again 0 ping-pong overwrites
  valEl.textContent = 'Rất cao';
  effortSpan.textContent = ' Rất cao';
  neonRow.effortSpan.textContent = 'rất cao';
  const w1 = valWrites, w2 = trigWrites, w3 = sibWrites;
  agObs.rescan();
  agObs.rescan();
  assert.equal(valWrites, w1);
  assert.equal(trigWrites, w2);
  assert.equal(sibWrites, w3);

  // Empty DOM on sib must still be restored when logical label is non-empty
  neonRow.effortSpan.textContent = '';
  agObs.rescan();
  assert.equal(neonRow.effortSpan.textContent, 'Extra High', 'Empty sib must be restored even if __cesLastText matched');

  // Stopping observer clears __cesLastText & __cesLastLabel so remount never sees stale cache
  agObs.stop();
  assert.equal(effortSpan.__cesLastText, undefined, '_clrAgDom must clear effortSpan.__cesLastText');
  assert.equal(neonRow.effortSpan.__cesLastText, undefined, '_clrAgDom/_unmntSec must clear sib.__cesLastText');
  assert.equal(valEl.__cesLastLabel, undefined, '_unmntSec must clear valEl.__cesLastLabel');
});

test('Scenario 11 (PR #35 / Issue #34 View Usage false-positive Orchestrator L2 regression): View Usage popup containing Gemini 4 Argon quota rows must never be bound as Orchestrator L2 submenu or switch model to Orchestrator on click', () => {
  const env = createSimEnv();
  const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
  const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
  const argonHigh = { label: 'Gemini 4 Argon (High)', modelId: 'gemini-4-argon-high', value: 1417 };
  const argonMed = { label: 'Gemini 4 Argon (Medium)', modelId: 'gemini-4-argon-medium', value: 1418 };
  const argonXHigh = { label: 'Gemini 4 Argon (Extra)', modelId: 'gemini-4-argon-xhigh', value: 1419 };
  const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };

  const planners = [neonHigh, neonMed, argonHigh, argonMed, argonXHigh];
  const modelOptions = [...planners, orchNeon];
  let selectedModel = neonHigh;
  const commits = [];
  const orchPicks = [];

  const plannerIdx = new Map([
    ['gemini-4-neon', new Map([['medium', neonMed], ['high', neonHigh]])],
    ['gemini-4-argon', new Map([['medium', argonMed], ['high', argonHigh], ['xhigh', argonXHigh]])],
  ]);
  const selectorCtx = {
    effortIndex: plannerIdx,
    modelOptions,
    get selectedModel() { return selectedModel; },
    orchestratorPlanners: planners,
    orchestratorPlannerIndex: plannerIdx,
    orchestratorDefaultPlanner: neonHigh,
    orchestratorPick: {
      model: argonMed.value,
      select(v) { orchPicks.push(v); this.model = v; },
    },
  };
  const globalModelCtx = {
    setModelConfigByLabelForConversation(label, convId, keepOpen) {
      commits.push({ label, convId, keepOpen });
      selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
    },
  };

  const trigger = env.makeTrigger('Gemini 4 Neon', 'High');
  env.body.appendChild(trigger);
  const { panel, listWrap } = env.makePanel();
  env.addGroupRow(listWrap, 'Gemini 4 Neon', 'High');
  env.addGroupRow(listWrap, 'Gemini 4 Argon', 'Medium');
  const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator Gemini 4 Argon Medium New' });
  listWrap.appendChild(orchRow);
  const viewUsageRow = env.makeEl('div', { attrs: { role: 'menuitem', 'aria-haspopup': 'menu' }, text: 'View Usage' });
  panel.appendChild(viewUsageRow);
  env.body.appendChild(panel);
  env.attachFiberChain(panel, { selectorCtx, convId: 'conv-usage-11', globalModelCtx });

  // Build exact Antigravity v2.34 View Usage nested popup:
  // outer <div data-side="right" role="presentation"> wrapping <div data-side="right" tabindex="-1" role="menu" class="agy-overlay">
  const usagePositioner = env.makeEl('div', {
    className: 'z-[6000]',
    attrs: { 'data-side': 'right', 'data-align': 'start', 'data-nested': '', role: 'presentation' },
  });
  const usageMenu = env.makeEl('div', {
    className: 'agy-overlay surface-glass bg-card',
    attrs: { 'data-side': 'right', 'data-align': 'start', 'data-nested': '', tabindex: '-1', role: 'menu' },
  });
  const usageBody = env.makeEl('div', {
    text: 'UsageRefreshing...Gemini ModelsWeekly limit57% leftResets in 5d 14h5h limit97% leftResets in 4h 28mClaude and GPT modelsWeekly limit61% leftResets in 3d 12h5h limit100% leftGemini 4 Argon57% leftWeekly limit, resets in 6d 22h',
  });
  const argonLabelSpan = env.makeEl('span', { text: 'Gemini 4 Argon' });
  usageBody.appendChild(argonLabelSpan);
  usageMenu.appendChild(usageBody);
  usagePositioner.appendChild(usageMenu);
  env.body.appendChild(usagePositioner);

  // Also test a short-text quota card carrying [data-testid="quota-progress-circle"]
  const quotaCard = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
  const quotaRing = env.makeEl('div', { attrs: { 'data-testid': 'quota-progress-circle' } });
  const quotaRow = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Gemini 4 Argon' });
  quotaCard.appendChild(quotaRing);
  quotaCard.appendChild(quotaRow);
  env.body.appendChild(quotaCard);

  // Also test non-prefix container text ("Usage for Gemini 4 Argon") -> must NOT match prefix-only _mPlan
  const nonPrefixBox = env.makeEl('div', { attrs: { role: 'menu', 'data-side': 'right' } });
  const nonPrefixRow = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Usage for Gemini 4 Argon' });
  nonPrefixBox.appendChild(nonPrefixRow);
  env.body.appendChild(nonPrefixBox);

  const agObs = upstreamLib.installAntigravityObserver({
    document: env.doc,
    window: env.win,
    MutationObserver: env.win.MutationObserver,
  });
  agObs.rescan();

  // Neither the outer presentation wrapper nor the inner Usage menu / quota-progress-circle / non-prefix box may be bound as Orchestrator L2
  assert.equal(usagePositioner.hasAttribute('data-ag-cs-orch-l2'), false, 'Usage positioner must never be tagged data-ag-cs-orch-l2');
  assert.equal(usageMenu.hasAttribute('data-ag-cs-orch-l2'), false, 'Usage menu must never be tagged data-ag-cs-orch-l2');
  assert.equal(usageMenu.hasAttribute('data-ces-orch-row'), false, 'Usage menu container must never be tagged data-ces-orch-row');
  assert.equal(quotaCard.hasAttribute('data-ag-cs-orch-l2'), false, 'Quota card with quota-progress-circle must never be tagged data-ag-cs-orch-l2');
  assert.equal(nonPrefixBox.hasAttribute('data-ag-cs-orch-l2'), false, 'Non-prefix row "Usage for Gemini 4 Argon" must never match _mPlan');

  // Clicking inside the Usage panel (even without quota-progress-circle testids) must NEVER switch model to Orchestrator
  env.simulateNativeClick(argonLabelSpan, () => {});
  env.simulateNativeClick(usageMenu, () => {});
  env.simulateNativeClick(quotaRow, () => {});
  env.simulateNativeClick(nonPrefixRow, () => {});
  assert.equal(selectedModel, neonHigh, 'Active model must remain Gemini 4 Neon (High) after clicking Usage/quota panels');
  assert.equal(commits.length, 0, 'Clicking Usage panel must trigger 0 model commits');
  assert.equal(orchPicks.length, 0, 'Clicking Usage panel must trigger 0 orchestratorPick.select calls');

  // Genuine Orchestrator L2 submenu with multi-word tail effort ("Gemini 4 Argon Extra High") still works via linear tail stripping
  const realL2 = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
  const realArgon = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Gemini 4 Argon Extra High' });
  const realNeon = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Gemini 4 Neon High' });
  realL2.appendChild(realArgon);
  realL2.appendChild(realNeon);
  env.body.appendChild(realL2);
  agObs.rescan();
  assert.equal(realL2.getAttribute('data-ag-cs-orch-l2'), '1', 'Real Orchestrator L2 with multi-word tail effort must still bind');
  assert.equal(realArgon.getAttribute('data-ces-orch-row'), '1', 'Linear tail stripper must recognize "Gemini 4 Argon Extra High"');
  // Clicking the outer container realL2 directly (it === m / _isBox) must NOT trigger commit
  env.simulateNativeClick(realL2, () => {});
  assert.equal(commits.length, 0, 'Clicking outer L2 box itself must not trigger commit');

  agObs.stop();
});

test('Scenario 12 (Issue #80 / v2.35.1 nested Orchestrator L3 inside L2): L2 never hides, unbinds, or gets tagged orch-l3 even with 5 nested effort rows', () => {
  const env = createSimEnv();
  const neonMin = { label: 'Gemini 4 Neon (Minimal)', modelId: 'gemini-4-neon-min', value: 1531 };
  const neonLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 };
  const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
  const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
  const neonXHigh = { label: 'Gemini 4 Neon (Extra)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
  const carbMed = { label: 'Gemini 4 Carbon (Medium)', modelId: 'gemini-4-carbon-medium', value: 1521 };
  const carbHigh = { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522 };
  const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };

  const planners = [neonMin, neonLow, neonMed, neonHigh, neonXHigh, carbMed, carbHigh];
  const modelOptions = [...planners, orchNeon];
  let selectedModel = orchNeon;
  let isOpen = true;
  const orchPicks = [];

  const plannerIdx = new Map([
    ['gemini-4-neon', new Map([['minimal', neonMin], ['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])],
    ['gemini-4-carbon', new Map([['medium', carbMed], ['high', carbHigh]])],
  ]);
  const selectorCtx = {
    effortIndex: plannerIdx,
    modelOptions,
    get selectedModel() { return selectedModel; },
    orchestratorPlanners: planners,
    orchestratorPlannerIndex: plannerIdx,
    orchestratorDefaultPlanner: neonHigh,
    orchestratorPick: {
      model: neonMed.value,
      select(v) { orchPicks.push(v); this.model = v; },
    },
  };
  const globalModelCtx = {
    setModelConfigByLabelForConversation(label) {
      selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
    },
  };

  const trigger = env.makeTrigger('Orchestrator', 'Medium');
  env.body.appendChild(trigger);
  const { panel, listWrap } = env.makePanel();
  const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator Gemini 4 Neon Medium' });
  listWrap.appendChild(orchRow);
  env.body.appendChild(panel);
  env.attachFiberChain(panel, { selectorCtx, convId: 'conv-issue80-12', globalModelCtx });

  // Build exact v2.35.1 DOM: L2 positioner -> L2 menu (.agy-overlay[data-side]) -> 2 planner rows + nested L3 positioner -> L3 menu -> 5 effort rows
  // Cold-mount L2 + nested L3 simultaneously BEFORE installing observer so L2 is not yet in _boundSubs
  const l2Pos = env.makeEl('div', { attrs: { role: 'presentation', 'data-side': 'right', 'data-nested': '' } });
  const l2Menu = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
  const l2Neon = env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row', 'data-model-base': 'Gemini 4 Neon' }, text: 'Gemini 4 Neon Medium' });
  const l2Carb = env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row', 'data-model-base': 'Gemini 4 Carbon' }, text: 'Gemini 4 Carbon High' });
  l2Menu.appendChild(l2Neon);
  l2Menu.appendChild(l2Carb);

  const l3Pos = env.makeEl('div', { attrs: { role: 'presentation', 'data-side': 'right', 'data-nested': '' } });
  const l3Menu = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
  for (const tier of ['Minimal', 'Low', 'Medium', 'High', 'Extra']) {
    l3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-effort' }, text: tier }));
  }
  l3Pos.appendChild(l3Menu);
  l2Menu.appendChild(l3Pos);
  l2Pos.appendChild(l2Menu);
  env.body.appendChild(l2Pos);

  const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });

  // 1) SLIDER_CSS has 0 :has() selectors and hides L3 via html[data-ces-slider-ready='1']-gated attribute hooks without touching L2
  const css = env.doc.getElementById('ag-codex-effort-slider-styles').textContent;
  assert.equal(/:has\(/.test(css), false, 'SLIDER_CSS must contain 0 :has() selectors');
  assert.ok(
    css.includes("html[data-ces-slider-ready='1'] [data-ces-hide-panel='1'],html[data-ces-slider-ready='1'] [data-ag-cs-orch-l3='1']{display:none!important"),
    'SLIDER_CSS must suppress effort/L3 submenus via data-ces-hide-panel and data-ag-cs-orch-l3'
  );
  assert.equal(l2Menu.hasAttribute('data-ces-hide-panel'), false, 'L2 menu must NEVER be tagged data-ces-hide-panel');
  assert.equal(l2Pos.hasAttribute('data-ces-hide-panel'), false, 'Outer L2 positioner must NEVER be tagged data-ces-hide-panel');
  assert.equal(l3Menu.getAttribute('data-ces-hide-panel'), '1', 'Nested L3 menu must be tagged data-ces-hide-panel=1');
  assert.equal(l3Pos.getAttribute('data-ces-hide-panel'), '1', 'Nested L3 positioner must be tagged data-ces-hide-panel=1');

  // 2) Cold-mounted L2 with 5 nested L3 effort items stays bound as L2 and NEVER gets tagged orch-l3
  assert.equal(l2Menu.getAttribute('data-ag-cs-orch-l2'), '1', 'L2 menu must stay bound despite 5 nested L3 effort items');
  assert.equal(l2Menu.getAttribute('data-ag-cs-model-submenu'), '1');
  assert.equal(l2Pos.getAttribute('data-ag-cs-model-submenu'), '1', 'Outer L2 presentation wrapper must receive data-ag-cs-model-submenu=1');
  assert.equal(l2Menu.hasAttribute('data-ag-cs-orch-l3'), false, 'L2 menu must NEVER be tagged data-ag-cs-orch-l3');
  assert.equal(l2Pos.hasAttribute('data-ag-cs-orch-l3'), false, 'Outer L2 positioner must NEVER be tagged data-ag-cs-orch-l3');
  assert.equal(l2Neon.getAttribute('data-ces-orch-row'), '1');
  assert.equal(l2Carb.getAttribute('data-ces-orch-row'), '1');

  // 3) Nested L3 menu & its own L3 wrapper are hidden cleanly
  assert.equal(l3Menu.getAttribute('data-ag-cs-orch-l3'), '1', 'Nested L3 menu must be tagged data-ag-cs-orch-l3');
  assert.equal(l3Pos.getAttribute('data-ag-cs-orch-l3'), '1', 'Nested L3 dedicated positioner must be tagged data-ag-cs-orch-l3');

  // 4) Direct flat nested [data-testid="orchestrator-picker-effort"] container without inner [role="menu"] also never unbinds L2
  l3Pos.remove();
  const flatEffWrap = env.makeEl('div', { attrs: { 'data-testid': 'orchestrator-picker-effort' } });
  for (const tier of ['Minimal', 'Low', 'Medium', 'High', 'Extra']) {
    flatEffWrap.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: tier }));
  }
  l2Menu.appendChild(flatEffWrap);
  agObs.rescan();
  assert.equal(l2Menu.getAttribute('data-ag-cs-orch-l2'), '1', 'L2 must stay bound when flat orchestrator-picker-effort children are nested directly');
  assert.equal(l2Menu.hasAttribute('data-ag-cs-orch-l3'), false);
  assert.equal(l2Pos.hasAttribute('data-ag-cs-orch-l3'), false);
  assert.equal(flatEffWrap.getAttribute('data-ag-cs-orch-l3'), '1');

  // 5) Clicking Carbon in L2 still commits smoothly while keeping menu open
  const rCarb = env.simulateNativeClick(l2Carb, () => { isOpen = false; });
  assert.equal(rCarb.ck.defaultPrevented, true);
  assert.equal(rCarb.nativeCalled, false);
  assert.equal(isOpen, true);
  assert.equal(orchPicks[orchPicks.length - 1], carbMed.value);

  // 6) 3-layer Base-UI wrapper (#root > presentation[data-side][data-nested] > .agy-overlay[data-side] > [role=menu]): both outer layers get submenu attr, #root untouched, and cleanup is symmetric
  l2Pos.remove();
  l2Menu.isConnected = false;
  agObs.rescan();
  assert.equal(l2Pos.hasAttribute('data-ag-cs-model-submenu'), false, 'Detached outer L2 positioner must clean up data-ag-cs-model-submenu');
  const appRoot = env.makeEl('div', { attrs: { id: 'root' } });
  const l2Pos3 = env.makeEl('div', { attrs: { role: 'presentation', 'data-side': 'right', 'data-nested': '' } });
  const l2Pop3 = env.makeEl('div', { className: 'agy-overlay', attrs: { 'data-side': 'right' } });
  const l2Menu3 = env.makeEl('div', { attrs: { role: 'menu' } });
  l2Menu3.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row' }, text: 'Gemini 4 Neon Medium' }));
  l2Menu3.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row' }, text: 'Gemini 4 Carbon High' }));
  const sharedL3 = env.makeEl('div', { attrs: { role: 'menu' } });
  sharedL3.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-effort' }, text: 'Low' }));
  sharedL3.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-effort' }, text: 'High' }));
  l2Pop3.appendChild(l2Menu3);
  l2Pop3.appendChild(sharedL3);
  l2Pos3.appendChild(l2Pop3);
  appRoot.appendChild(l2Pos3);
  env.body.appendChild(appRoot);
  agObs.rescan();
  assert.equal(l2Menu3.getAttribute('data-ag-cs-orch-l2'), '1');
  assert.equal(l2Pop3.getAttribute('data-ag-cs-model-submenu'), '1');
  assert.equal(l2Pos3.getAttribute('data-ag-cs-model-submenu'), '1', 'Outer Base-UI presentation wrapper must receive data-ag-cs-model-submenu=1');
  assert.equal(appRoot.hasAttribute('data-ag-cs-model-submenu'), false, '#root must never be tagged data-ag-cs-model-submenu');
  assert.equal(l2Pop3.hasAttribute('data-ag-cs-orch-l3'), false, 'Shared overlay containing orchestrator-picker-row must never be tagged orch-l3');
  assert.equal(l2Pos3.hasAttribute('data-ag-cs-orch-l3'), false, 'Outer L2 positioner must never be tagged orch-l3');
  assert.equal(sharedL3.getAttribute('data-ag-cs-orch-l3'), '1', 'Dedicated sibling L3 effort menu must be hidden');

  agObs.stop();
  assert.equal(l2Menu3.hasAttribute('data-ag-cs-orch-l2'), false);
  assert.equal(l2Pop3.hasAttribute('data-ag-cs-model-submenu'), false);
  assert.equal(l2Pos3.hasAttribute('data-ag-cs-model-submenu'), false);
  assert.equal(sharedL3.hasAttribute('data-ag-cs-orch-l3'), false);
});

test('AGY v2.40.0 (#413/#429): effort-slider preserves vertical descenders (overflow-x:clip;overflow-y:visible) and model-catalog parses (Extra High)', () => {
  const clientSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  assert.ok(
    clientSrc.includes("[data-testid='model-selector-panel'] [role='menuitem']>:is(div,span):not(.shrink-0):not(.rounded-full):not([data-ces-has-icon='1']),[data-testid='model-selector-panel'] [role='menuitem'] [data-testid='model-selector-effort-group']{min-width:0;overflow-x:clip;overflow-y:visible;text-overflow:ellipsis}"),
    'effort-slider SLIDER_CSS must use overflow-x:clip;overflow-y:visible to prevent descender clipping'
  );
  const catalog = require(path.join(ROOT, 'vendor', 'periodic-picker', 'model-catalog.js'));
  const stripped = catalog.stripEffortSuffixFromLabel('Gemini 4 Carbon (Extra High)');
  assert.equal(stripped.baseName, 'Gemini 4 Carbon');
  assert.equal(stripped.effort, 'xhigh');
  assert.equal(stripped.hasExplicitEffort, true);
  const parsed = catalog.parseElementModelLabel('Gemini 4 Carbon (Extra High)');
  assert.ok(parsed, 'parseElementModelLabel must parse parenthesized (Extra High)');
  assert.equal(parsed.effort, 'xhigh');
});
