import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const BRIDGE_PATH = path.join(ROOT_DIR, 'pulse-vial-bridge.js');

const bridgeMod = require(BRIDGE_PATH);
const vialCore = require(path.join(ROOT_DIR, 'vial-core.js'));

function createPulseMockEnv({ cascadeId = '11111111-2222-4333-8444-555555555555', externalPulse = false } = {}) {
  const winListeners = new Map();
  const docListeners = new Map();
  const storageData = new Map();
  const rafQueue = new Map();
  let nextRafId = 1;

  function createStyleObj(owner) {
    const props = new Map();
    const syncAttr = () => {
      const css = [...props.entries()].map(([k, v]) => `${k}:${v}`).join(';');
      if (css) owner._attrs.set('style', css);
      else owner._attrs.delete('style');
    };
    return new Proxy(
      {
        setProperty(k, v) {
          props.set(k, String(v));
          syncAttr();
        },
        getPropertyValue(k) {
          return props.get(k) || '';
        },
        removeProperty(k) {
          props.delete(k);
          syncAttr();
        },
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          if (typeof prop === 'string') return props.get(prop) || '';
          return undefined;
        },
        set(target, prop, value) {
          if (typeof prop === 'string') {
            if (value === '' || value == null) props.delete(prop);
            else props.set(prop, String(value));
            syncAttr();
          }
          return true;
        },
      }
    );
  }

  function matchSingleToken(el, token) {
    if (!token || !el._attrs) return false;
    let rest = token.trim();
    if (!rest) return false;
    if (rest.includes('>') || rest.includes(' ')) return false;

    const tagMatch = rest.match(/^[a-zA-Z0-9-]+/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }

    const idMatches = [...rest.matchAll(/#([a-zA-Z0-9_-]+)/g)];
    for (const m of idMatches) {
      if (el.getAttribute('id') !== m[1]) return false;
    }

    const clsMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    if (clsMatches.length) {
      const list = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
      for (const m of clsMatches) {
        if (!list.includes(m[1])) return false;
      }
    }

    const attrMatches = [...rest.matchAll(/\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]\s]+)["']?)?\]/g)];
    for (const m of attrMatches) {
      if (!el.hasAttribute(m[1])) return false;
      if (m[2] !== undefined && el.getAttribute(m[1]) !== m[2]) return false;
    }

    return true;
  }

  function matchesSelector(el, selector) {
    return String(selector)
      .split(',')
      .some((part) => {
        const p = part.trim();
        if (p.includes('>')) {
          const segs = p.split(/\s*>\s*/);
          let cur = el;
          for (let i = segs.length - 1; i >= 0; i--) {
            if (!cur || !matchSingleToken(cur, segs[i])) return false;
            cur = cur.parentNode;
          }
          return true;
        }
        return matchSingleToken(el, p);
      });
  }

  function walkTree(rootNode, cb) {
    for (const child of rootNode.children || []) {
      cb(child);
      walkTree(child, cb);
    }
  }

  function createNode(tagName, attrs = {}) {
    const _attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: String(tagName).toUpperCase(),
      _attrs,
      children: [],
      parentNode: null,
      parentElement: null,
      shadowRoot: null,
      isConnected: true,
      textContent: '',
      hidden: false,
      get id() {
        return _attrs.get('id') || '';
      },
      set id(v) {
        _attrs.set('id', String(v));
      },
      get className() {
        return _attrs.get('class') || '';
      },
      set className(v) {
        _attrs.set('class', String(v));
      },
      get firstChild() {
        return el.children[0] || null;
      },
      get nextSibling() {
        if (!el.parentNode) return null;
        const idx = el.parentNode.children.indexOf(el);
        return idx >= 0 && idx + 1 < el.parentNode.children.length ? el.parentNode.children[idx + 1] : null;
      },
      dataset: new Proxy(
        {},
        {
          get(_, prop) {
            const k = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
            return _attrs.get(k);
          },
          set(_, prop, val) {
            const k = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
            _attrs.set(k, String(val));
            return true;
          },
        }
      ),
      setAttribute(k, v) {
        if (k === 'hidden') el.hidden = true;
        _attrs.set(k, String(v));
      },
      getAttribute(k) {
        return _attrs.has(k) ? _attrs.get(k) : null;
      },
      hasAttribute(k) {
        return _attrs.has(k);
      },
      removeAttribute(k) {
        if (k === 'hidden') el.hidden = false;
        _attrs.delete(k);
      },
      appendChild(child) {
        if (child.parentNode) child.remove();
        child.parentNode = el;
        child.parentElement = el.tagName === '#SHADOW-ROOT' ? null : el;
        child.isConnected = el.isConnected;
        el.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return el.appendChild(child);
        const idx = el.children.indexOf(ref);
        if (idx < 0) return el.appendChild(child);
        if (child.parentNode) child.remove();
        child.parentNode = el;
        child.parentElement = el.tagName === '#SHADOW-ROOT' ? null : el;
        child.isConnected = el.isConnected;
        el.children.splice(idx, 0, child);
        return child;
      },
      removeChild(child) {
        const idx = el.children.indexOf(child);
        if (idx >= 0) {
          el.children.splice(idx, 1);
          child.parentNode = null;
          child.parentElement = null;
          child.isConnected = false;
        }
        return child;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      attachShadow({ mode }) {
        const sr = createNode('#shadow-root');
        sr.mode = mode;
        sr.host = el;
        sr.isConnected = el.isConnected;
        el.shadowRoot = sr;
        return sr;
      },
      getElementById(targetId) {
        let hit = null;
        walkTree(el, (n) => {
          if (!hit && n.getAttribute('id') === targetId) hit = n;
        });
        return hit;
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const res = [];
        walkTree(el, (n) => {
          if (matchesSelector(n, sel)) res.push(n);
        });
        return res;
      },
      matches(sel) {
        return matchesSelector(el, sel);
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(evt) {
        const e = {
          target: el,
          preventDefault() {},
          stopPropagation() {},
          ...evt,
        };
        for (const fn of [...(listeners.get(e.type) || [])]) fn(e);
      },
      getContext(kind) {
        if (kind !== '2d') return null;
        return {
          save() {},
          restore() {},
          setTransform() {},
          clearRect() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          arcTo() {},
          closePath() {},
          fill() {},
          stroke() {},
          translate() {},
          rotate() {},
          ellipse() {},
          fillRect() {},
          fillText() {},
          drawImage() {},
          createLinearGradient() {
            return { addColorStop() {} };
          },
        };
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: Number(_attrs.get('width')) || 96, height: Number(_attrs.get('height')) || 220 };
      },
    };
    el.style = createStyleObj(el);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'text') el.textContent = String(v);
      else el.setAttribute(k, v);
    }
    return el;
  }

  const docRoot = createNode('html');
  const body = createNode('body', { class: 'theme-dark' });
  docRoot.appendChild(body);

  const cascadeWrap = createNode('div', cascadeId ? { 'data-cascade-id': cascadeId } : {});
  body.appendChild(cascadeWrap);

  function buildPulseStatusBar(ext = externalPulse) {
    const barHost = createNode(
      'div',
      ext
        ? { id: 'ag-pulse-status-bar' }
        : {
            id: 'ag-prism-pulse-bar',
            'data-ag-prism-pulse-bar': 'true',
          }
    );
    const sr = barHost.attachShadow({ mode: 'open' });

    const bar = createNode('div', { class: 'bar' });
    const speedChip = createNode('button', { class: 'chip', 'data-card': 'speed' });
    speedChip.appendChild(createNode('svg'));
    speedChip.appendChild(createNode('span', { class: 'rounds dim', id: 'rounds', text: '3r' }));
    speedChip.appendChild(createNode('strong', { id: 'tps', text: '42.0' }));
    speedChip.appendChild(createNode('span', { text: 'tok/s' }));
    const cacheChip = createNode('button', { class: 'chip', 'data-card': 'cache' });
    cacheChip.appendChild(createNode('svg'));
    cacheChip.appendChild(createNode('span', { class: 'cache-total', id: 'cache-total', text: '181.3M tok' }));
    cacheChip.appendChild(createNode('span', { class: 'dim', text: '·' }));
    cacheChip.appendChild(createNode('span', { 'data-i18n': 'cache', text: 'Cache Hit' }));
    cacheChip.appendChild(createNode('strong', { id: 'cache-rate', text: '86.9%' }));
    const ctxChip = createNode('button', { class: 'chip', 'data-card': 'context' });
    ctxChip.appendChild(createNode('span', { class: 'context-ring', id: 'context-ring' }));
    ctxChip.appendChild(createNode('span', { class: 'context-label', 'data-i18n': 'contextShort', text: 'Ctx' }));
    ctxChip.appendChild(createNode('strong', { id: 'context-percent', text: '46%' }));
    bar.appendChild(speedChip);
    bar.appendChild(cacheChip);
    bar.appendChild(ctxChip);
    sr.appendChild(bar);

    const speedCard = createNode('section', { class: 'card', id: 'speed-card', hidden: '' });
    speedCard.appendChild(createNode('dd', { id: 'ttft', text: '0.92s' }));
    speedCard.appendChild(createNode('dd', { id: 'latest-rate', text: '55.2 tok/s' }));
    sr.appendChild(speedCard);

    const ctxCard = createNode('section', { class: 'card context-card', id: 'context-card' });
    ctxCard.hidden = false;
    ctxCard.style.left = '980px';
    const heading = createNode('div', { class: 'heading' });
    const titleSpan = createNode('span', { text: 'Context window' });
    heading.appendChild(titleSpan);
    ctxCard.appendChild(heading);
    ctxCard.appendChild(createNode('strong', { id: 'context-summary', text: '46% used · 54% left' }));
    ctxCard.appendChild(createNode('p', { id: 'context-tokens', text: '118K / 256K tok' }));
    const track = createNode('div', { class: 'track', id: 'context-track' });
    const fill = createNode('i', { id: 'context-fill' });
    fill.style.width = '46%';
    track.appendChild(fill);
    ctxCard.appendChild(track);
    const dl = createNode('dl');
    dl.appendChild(createNode('dd', { id: 'context-model', text: 'Gemini 4 Carbon High' }));
    ctxCard.appendChild(dl);
    ctxCard.appendChild(createNode('p', { class: 'footnote', id: 'context-note', text: 'Latest request estimate' }));
    sr.appendChild(ctxCard);

    return barHost;
  }

  let pulseHostEl = buildPulseStatusBar();
  cascadeWrap.appendChild(pulseHostEl);

  const doc = {
    hidden: false,
    documentElement: docRoot,
    body,
    createElement: (tag) => createNode(tag),
    getElementById(id) {
      return docRoot.getElementById(id);
    },
    querySelector(sel) {
      return docRoot.querySelector(sel);
    },
    querySelectorAll(sel) {
      return docRoot.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchDocEvent(evt) {
      for (const fn of [...(docListeners.get(evt.type) || [])]) fn(evt);
    },
  };

  const storage = {
    getItem: (k) => (storageData.has(k) ? storageData.get(k) : null),
    setItem: (k, v) => storageData.set(k, String(v)),
    removeItem: (k) => storageData.delete(k),
  };

  let schemeOverride = 'dark';
  const win = {
    document: doc,
    localStorage: storage,
    innerWidth: 1280,
    devicePixelRatio: 1,
    __agPulseRuntimeVersion: 'pulse-runtime-v083-intact',
    __agVialCore: vialCore,
    __agPrismCapsuleSkin: require('../vendor/pulse-dashboard/capsule-skin.js'),
    location: { pathname: `/c/${cascadeId}` },
    setScheme(s) {
      schemeOverride = s;
    },
    getComputedStyle() {
      return {
        colorScheme: schemeOverride || '',
        getPropertyValue: (p) => (p === '--pulse-scheme' ? schemeOverride : ''),
      };
    },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame(cb) {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
    stepRaf(nowMs) {
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb(nowMs);
      return entries.length;
    },
    getPendingRafCount: () => rafQueue.size,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchWindowEvent(evt) {
      for (const fn of [...(winListeners.get(evt.type) || [])]) fn(evt);
    },
  };

  return {
    win,
    doc,
    storage,
    cascadeWrap,
    buildPulseStatusBar,
    getPulseHost: () => pulseHostEl,
    replacePulseHost() {
      pulseHostEl.remove();
      pulseHostEl.isConnected = false;
      pulseHostEl = buildPulseStatusBar();
      cascadeWrap.appendChild(pulseHostEl);
      return pulseHostEl;
    },
  };
}

test('pulse-vial-bridge stays strictly under 36,864 bytes budget, avoids innerHTML, and supports browser UMD + CJS', () => {
  const src = fs.readFileSync(BRIDGE_PATH, 'utf8');
  const byteSize = Buffer.byteLength(src.replace(/\r\n/g, '\n'), 'utf8');
  assert.ok(byteSize < 36864, `Expected < 36864 bytes, got ${byteSize}`);
  assert.equal(src.includes('.innerHTML'), false, 'Bridge must use TrustedHTML-safe DOM creation without innerHTML');

  assert.equal(bridgeMod.STORAGE_KEY, 'agCs.pulseVialMode.v1');
  assert.equal(bridgeMod.HOST_ID, 'ag-prism-pulse-bar');
  assert.equal(typeof bridgeMod.mountPulseVialBridge, 'function');

  const sandbox = { window: {} };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(src, sandbox);
  assert.equal(typeof sandbox.window.__agCsPulseVialBridge?.mountPulseVialBridge, 'function');
});

test('peaceful coexistence: skins #ag-prism-pulse-bar with all 8 render IDs while leaving external #ag-pulse-status-bar ShadowRoot untouched', async () => {
  const env = createPulseMockEnv();
  const originalHost = env.getPulseHost();
  const sr = originalHost.shadowRoot;

  // External #ag-pulse-status-bar placed BEFORE Prism's bar in DOM order must be ignored completely by vial bridge
  const extBar = env.doc.createElement('div');
  extBar.id = 'ag-pulse-status-bar';
  extBar.setAttribute('data-ag-pulse-bar', 'true');
  const extSr = extBar.attachShadow({ mode: 'open' });
  const extNativeStyle = env.doc.createElement('style');
  extNativeStyle.textContent = '.ext-card{color:red}';
  extSr.appendChild(extNativeStyle);
  env.cascadeWrap.insertBefore(extBar, originalHost);

  let lastInput = null;
  env.win.agPulseHost = {
    getMetrics: async (input) => {
      lastInput = input;
      return {
        connection: 'live',
        speed: {
          tps: 58.6,
          latestTps: 64.2,
          ttftSeconds: 0.76,
          modelSeconds: 4.2,
          toolSeconds: 1.4,
          rounds: 3,
          context: {
            usedTokens: 133120,
            maxTokens: 256000,
            remainingTokens: 122880,
            usedFraction: 0.52,
            remainingFraction: 0.48,
            model: 'Claude Opus 4.6',
            sampledAt: new Date().toISOString(),
            source: 'rpc',
          },
        },
      };
    },
  };

  const prevDoc = globalThis.document;
  globalThis.document = env.doc;
  let bridge;
  try {
    bridge = bridgeMod.mountPulseVialBridge({
      win: env.win,
      doc: env.doc,
      storage: env.storage,
      vialCore,
      autoPoll: false,
      allowMultiple: true,
    });
    const st = await bridge.sync();

    assert.equal(env.getPulseHost(), originalHost, 'Host #ag-prism-pulse-bar node must not be replaced');
    assert.equal(extSr.querySelector('style[data-ag-cs-pulse-style="1"]'), null, 'External #ag-pulse-status-bar shadowRoot must NEVER be injected with Prism skin');
    assert.equal(extBar.hasAttribute('data-pv-mode'), false, 'External #ag-pulse-status-bar must NEVER receive data-pv-* attributes');
    assert.equal(env.win.__agPulseRuntimeVersion, 'pulse-runtime-v083-intact', 'Runtime version must remain untouched');
    assert.equal(lastInput?.conversationId, '11111111-2222-4333-8444-555555555555', 'Must pass valid conversationId GUID');

    const requiredIds = [
      'context-percent',
      'context-ring',
      'context-summary',
      'context-tokens',
      'context-model',
      'context-note',
      'context-fill',
      'context-track',
    ];
    for (const id of requiredIds) {
      const node = sr.getElementById(id);
      assert.ok(node, `Original #${id} must never be deleted from shadowRoot`);
      node.textContent = node.textContent;
      node.style.setProperty('--test-noop', '1');
    }

    assert.equal(st.attached, true);
    assert.equal(st.mode, 'vial');
    assert.equal(st.vialMounted, true);
    assert.equal(st.camp, 'claude');
    assert.equal(st.critical, false);
    assert.equal(st.streaming, true);
    assert.ok(Math.abs(st.ratios[0] + st.ratios[1] + st.ratios[2] - 0.52) < 1e-6);

    const styleEl = sr.querySelector('style[data-ag-cs-pulse-style="1"]');
    assert.ok(styleEl && styleEl.textContent.includes('#context-track'), 'Must inject smooth CSS hiding style');
    assert.equal(styleEl.textContent.includes('Consolas'), false, 'Must replace legacy Consolas with modern UI sans + tabular-nums');
    assert.ok(styleEl.textContent.includes('rgba(255,255,255,.06)'), 'Rail must use subtle 1px divider');
    assert.ok(styleEl.textContent.includes('box-shadow:none'), 'Vial well must float cleanly without dark pit shadow in dark mode');
    assert.ok(styleEl.textContent.includes('.pv-btn::before') && styleEl.textContent.includes('.card-language'));
    assert.equal(originalHost.style.getPropertyValue('--pv-tint'), '#3186ff');
    assert.equal(st.vialDebug.fallingCount, 0);
    const segColors = [...sr.querySelectorAll('[data-layer-slice]')].map((n) => n.style.getPropertyValue('--sc'));
    assert.deepEqual(segColors, ['#1b49b2', '#3186ff', '#5cc6fc']);
    const card = sr.getElementById('context-card');
    assert.equal(card.getAttribute('data-ag-pulse-vial-mode'), 'vial');
    assert.equal(card.getAttribute('data-ag-pulse-card-width'), '396');
    assert.equal(card.style.getPropertyValue('--pv-cx'), '-108px');

    const toggleBtn = sr.querySelector('[data-ag-pulse-vial-toggle="1"]');
    assert.equal(toggleBtn?.textContent, 'Vial', 'Unset language must default cleanly to English without Chinese leak');
    const canvas = sr.querySelector('canvas[data-vial-canvas="true"]');
    assert.ok(canvas);

    const heading = card.querySelector('.heading');
    heading.dispatchEvent({ type: 'pointerdown', clientX: 200 });
    env.win.dispatchWindowEvent({ type: 'pointermove', clientX: 226 });
    env.win.dispatchWindowEvent({ type: 'pointerup', clientX: 226 });
    const afterDrag = bridge.getDebugState();
    assert.ok(afterDrag.vialDebug.waveEnergy > 0.5);
  } finally {
    bridge?.destroy();
    globalThis.document = prevDoc;
  }
});

test('true 0fps sleep & 0ms wake: pauses requestAnimationFrame when vial.isSettled() === true and wakes immediately on pointer/data/poll activity', async () => {
  const env = createPulseMockEnv();
  // Static non-streaming snapshot (stale sampledAt, latestTps = 0 => streaming = false)
  env.win.agPulseHost = {
    getMetrics: async () => ({
      connection: 'live',
      speed: {
        tps: 44.0,
        latestTps: 0,
        ttftSeconds: 0.55,
        rounds: 2,
        context: {
          usedTokens: 128000,
          maxTokens: 512000,
          usedFraction: 0.25,
          model: 'Gemini 4 Carbon',
          sampledAt: '2020-01-01T00:00:00Z',
        },
      },
    }),
  };

  const prevDoc = globalThis.document;
  delete globalThis.document;
  let bridge;
  try {
    bridge = bridgeMod.mountPulseVialBridge({
      win: env.win,
      doc: env.doc,
      storage: env.storage,
      vialCore,
      autoPoll: true,
      pollIntervalMs: 1200,
      allowMultiple: true,
    });
    await bridge.sync();

    // Before 1.1s entrance completes, rAF remains active
    assert.equal(bridge.getDebugState().rafActive, true, 'rAF must run during initial entry convergence');

    // Advance past 1.1s settle window (+45ms x 35 frames = 1.57s)
    let tNow = 1000;
    for (let i = 0; i < 40 && env.win.getPendingRafCount() > 0; i++) {
      tNow += 45;
      env.win.stepRaf(tNow);
    }

    const slept = bridge.getDebugState();
    assert.equal(slept.vialSettled, true, 'Vial must settle once calm and >=1.1s');
    assert.equal(slept.rafActive, false, 'tickR must stop scheduling rAF (0fps true sleep!)');
    assert.equal(env.win.getPendingRafCount(), 0, 'Pending rAF queue must be completely empty (0fps)');

    // Pointer enters card -> immediate 0ms tickR wake
    const card = env.getPulseHost().shadowRoot.getElementById('context-card');
    card.dispatchEvent({ type: 'pointerenter' });
    assert.equal(bridge.getDebugState().rafActive, true, 'Pointer enter on card must wake tickR in 0ms');

    // When card is closed & idle, polling backs off to 3000ms; suspends 100% on document.hidden / telemetry="off"
    card.hidden = true;
    env.win.__agPulseExternalBridge({ event: 'card' });
    assert.equal(bridge.getDebugState().rafActive, false, 'Closing card must immediately stop rAF');
    assert.equal(bridge.getDebugState().pollIntervalMs, 3000, 'Closed idle card must stretch poll interval to 3000ms');

    env.doc.hidden = true;
    env.doc.dispatchDocEvent({ type: 'visibilitychange' });
    assert.equal(bridge.getDebugState().pollSuspended, true, 'document.hidden must suspend background polling completely');
    assert.equal(bridge.getDebugState().pollIntervalMs, 0);

    env.doc.hidden = false;
    env.doc.documentElement.setAttribute('data-ag-cs-telemetry', 'off');
    await bridge.sync();
    assert.equal(bridge.getDebugState().pollSuspended, true, 'data-ag-cs-telemetry="off" must suspend polling & rAF');
  } finally {
    bridge?.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('dual daylight presets: syncs data-ag-cs-light-preset="crystal|alabaster" to ShadowHost with #FFFFFF card & recessed porcelain/linen well', async () => {
  const env = createPulseMockEnv();
  const observerRecords = [];
  env.win.MutationObserver = class {
    constructor(cb) {
      this.cb = cb;
      observerRecords.push(this);
    }
    observe() {}
    disconnect() {}
  };

  env.win.setScheme('light');
  env.doc.body.className = 'theme-light';
  const host = env.getPulseHost();
  const sr = host.shadowRoot;

  const prevDoc = globalThis.document;
  delete globalThis.document;
  const bridge = bridgeMod.mountPulseVialBridge({
    win: env.win,
    doc: env.doc,
    storage: env.storage,
    vialCore,
    autoPoll: false,
    allowMultiple: true,
  });

  try {
    await bridge.sync();
    const css = sr.querySelector('style[data-ag-cs-pulse-style="1"]')?.textContent || '';
    assert.equal(css.includes('undefined'), false, 'Macro expansion must not emit undefined');
    assert.equal(css.includes('$'), false, 'All $ macros must be fully expanded');

    // Default light preset is crystal (#FFFFFF surface, cool porcelain #EEF3FA, warm linen #F2EFE7, ruler rgba(30,41,59,.62))
    assert.equal(host.getAttribute('data-pv-light'), '1');
    assert.equal(host.getAttribute('data-pv-preset'), 'crystal');
    assert.ok(css.includes('--c:#FFFFFF'), 'Light mode card must use crisp pure white #FFFFFF background');
    assert.ok(css.includes('.pv-well{width:100%;padding:2px 0;background:0 0;border:0;box-shadow:none;'), 'Base .pv-well must stay transparent and frameless');
    assert.equal(css.includes(':host([data-pv-light="1"]) .pv-well'), false, 'Light mode .pv-well must not wrap vial in a tinted rounded card box');
    assert.equal(css.includes('#EEF3FA'), false, 'Daylight Crystal .pv-well must not paint #EEF3FA outer box');
    assert.equal(css.includes('#F2EFE7'), false, 'Warm Alabaster .pv-well must not paint #F2EFE7 outer box');
    assert.ok(
      css.includes(':host(:not([data-pv-light="1"])) #context-card[data-has-quota="1"] .pv-well{background:#ffffff06;'),
      'Dark mode .pv-well quota styling must remain completely untouched'
    );
    assert.ok(css.includes('rgba(30,41,59,.62)'), 'Light mode telemetry/scale text must use crisp slate rgba(30,41,59,.62)');

    // Switch to alabaster warm preset
    env.doc.documentElement.setAttribute('data-ag-cs-light-preset', 'alabaster');
    for (const rec of observerRecords) rec.cb([]);
    assert.equal(host.getAttribute('data-pv-preset'), 'alabaster');
    assert.equal(bridge.getDebugState().lightPreset, 'alabaster');

    // Switch back to crystal
    env.doc.documentElement.setAttribute('data-ag-cs-light-preset', 'crystal');
    for (const rec of observerRecords) rec.cb([]);
    assert.equal(host.getAttribute('data-pv-preset'), 'crystal');

    bridge.destroy();
    assert.equal(host.hasAttribute('data-pv-preset'), false, 'destroy() must remove data-pv-preset cleanly');
  } finally {
    bridge.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('dual-mode toggle, DOM fallback, __agPulseExternalBridge hook, borderless stream, and cryo-lens motion tiers remain 100% intact', async () => {
  const env = createPulseMockEnv();
  const observerRecords = [];
  env.win.MutationObserver = class {
    constructor(cb) {
      this.cb = cb;
      observerRecords.push(this);
    }
    observe() {}
    disconnect() {}
  };
  let prevCalled = 0;
  const priorHook = () => {
    prevCalled++;
  };
  env.win.__agPulseExternalBridge = priorHook;

  const host = env.getPulseHost();
  const sr = host.shadowRoot;
  sr.getElementById('context-percent').textContent = '88%';
  sr.getElementById('context-model').textContent = 'Gemini 4 Carbon High';

  const prevDoc = globalThis.document;
  delete globalThis.document;
  const bridge = bridgeMod.mountPulseVialBridge({
    win: env.win,
    doc: env.doc,
    storage: env.storage,
    vialCore,
    autoPoll: false,
    allowMultiple: true,
  });

  try {
    const stCrit = await bridge.sync();
    assert.equal(stCrit.critical, true);
    assert.equal(stCrit.maxTokens, 512000);

    const css = sr.querySelector('style[data-ag-cs-pulse-style="1"]')?.textContent || '';
    assert.ok(css.includes('background:transparent!important'));
    assert.ok(css.includes(':host(:not(.icons-only))'));
    assert.ok(css.includes('transform-origin:calc(100% - 28px) 0%'));
    assert.ok(css.includes(':host([data-pv-motion="subtle"])'));
    assert.ok(css.includes(':host([data-pv-motion="off"])'));

    for (const tier of ['subtle', 'off', 'standard', 'ultra']) {
      env.doc.documentElement.setAttribute('data-ag-cs-motion', tier);
      for (const rec of observerRecords) rec.cb([]);
      assert.equal(host.getAttribute('data-pv-motion'), tier);
    }

    const toggleBtn = sr.querySelector('[data-ag-pulse-vial-toggle="1"]');
    toggleBtn.dispatchEvent({ type: 'click' });
    assert.equal(env.storage.getItem('agCs.pulseVialMode.v1'), 'bar');
    assert.equal(sr.querySelector('canvas[data-vial-canvas="true"]'), null);

    env.win.__agPulseExternalBridge({
      event: 'render',
      data: {
        speed: {
          tps: 72.4,
          latestTps: 80.1,
          ttftSeconds: 0.61,
          context: { usedTokens: 192000, maxTokens: 256000, usedFraction: 0.75, model: 'Claude Sonnet 4.6', sampledAt: new Date().toISOString() },
        },
      },
    });
    assert.equal(prevCalled, 1);
    assert.equal(bridge.getDebugState().camp, 'claude');

    bridge.destroy();
    assert.equal(env.win.__agPulseExternalBridge, priorHook);
    assert.equal(sr.querySelector('[data-ag-cs-pulse-style="1"]'), null);
    assert.equal(host.hasAttribute('data-pv-mode'), false);
  } finally {
    bridge.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('cross-closure hot re-injection idempotence: purges legacy legacy-style orphan nodes and hands off __agCsPulseBridgeInst cleanly without duplicating .pv-btn', async () => {
  const env = createPulseMockEnv();
  const host = env.getPulseHost();
  const sr = host.shadowRoot;
  const card = sr.getElementById('context-card');
  const heading = card.querySelector('.heading');

  // 1. Simulate legacy orphaned style, .pv-btn & .pv-rail left in shadowRoot (without live closure handles)
  const legacyStyle = env.doc.createElement('style');
  legacyStyle.setAttribute('data-ag-cs-pulse-style', '1');
  sr.appendChild(legacyStyle);
  const legacyBtn = env.doc.createElement('button');
  legacyBtn.className = 'pv-btn';
  legacyBtn.setAttribute('data-ag-pulse-vial-toggle', '1');
  legacyBtn.setAttribute('data-ag-cs-pulse-injected', '1');
  heading.appendChild(legacyBtn);
  const legacyRail = env.doc.createElement('aside');
  legacyRail.className = 'pv-rail';
  legacyRail.setAttribute('data-ag-cs-pulse-injected', '1');
  card.insertBefore(legacyRail, card.firstChild);

  const src = fs.readFileSync(BRIDGE_PATH, 'utf8');
  const sandbox = {
    window: env.win,
    globalThis: env.win,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Number,
  };

  const prevDoc = globalThis.document;
  delete globalThis.document;
  let lastInst = null;
  try {
    // 2. Re-run script 3 consecutive times in fresh IIFE closures to simulate live hot-reload / re-injection
    for (let run = 0; run < 3; run++) {
      vm.runInNewContext(src, sandbox);
      lastInst = env.win.__agCsPulseVialBridge.mountPulseVialBridge({
        win: env.win,
        doc: env.doc,
        storage: env.storage,
        vialCore,
        autoPoll: false,
      });
      await lastInst.sync();

      assert.equal(sr.querySelectorAll('.pv-btn').length, 1, `Run #${run + 1}: .pv-btn count must be strictly 1`);
      assert.equal(sr.querySelectorAll('style[data-ag-cs-pulse-style="1"]').length, 1, `Run #${run + 1}: style count must be strictly 1`);
      assert.equal(sr.querySelectorAll('.pv-rail').length, 1, `Run #${run + 1}: .pv-rail count must be strictly 1`);
      assert.equal(sr.querySelectorAll('.pv-cb').length, 1, `Run #${run + 1}: .pv-cb count must be strictly 1`);
      assert.equal(sr.querySelectorAll('.pv-bw').length, 1, `Run #${run + 1}: .pv-bw count must be strictly 1`);
      assert.equal(env.win.__agCsPulseBridgeInst, lastInst, 'Singleton handle must point to latest instance');
    }

    lastInst.destroy();
    assert.equal(env.win.__agCsPulseBridgeInst, undefined, 'destroy() must clear __agCsPulseBridgeInst reference');
    assert.equal(sr.querySelectorAll('.pv-btn').length, 0);
  } finally {
    lastInst?.destroy?.();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('v1.0.1 interactive slice hover, >=80% /compact button, 5h+weekly quota forecast, sibling pool switcher, Swarm split & #five-quota-section yield', async () => {
  const env = createPulseMockEnv();
  const host = env.getPulseHost();
  const sr = host.shadowRoot;
  const composerInput = env.doc.createElement('textarea');
  env.doc.body.appendChild(composerInput);

  const nowMs = Date.now();
  const capturedInputs = [];
  env.win.agPulseHost = {
    getMetrics: async (input) => {
      capturedInputs.push(input);
      return {
        connection: 'live',
        speed: {
          tps: 62.5,
          latestTps: 0,
          ttftSeconds: 0.48,
          rounds: 5,
          modelSeconds: 6.0,
          toolSeconds: 3.0,
          taskUsage: {
            subagents: 3,
            own: { totalTokens: 140000 },
            delegated: { totalTokens: 85000 },
            total: { totalTokens: 225000 },
          },
          context: {
            usedTokens: 430080,
            maxTokens: 512000,
            usedFraction: 0.84,
            model: 'Gemini 4 Carbon (High)',
            sampledAt: '2020-01-01T00:00:00Z',
          },
        },
        groups: [
          {
            id: 'gemini',
            name: 'Gemini',
            windows: {
              '5h': { available: true, id: 'gemini-5h', remaining: 0.65, resetAt: new Date(nowMs + 2 * 3600 * 1000).toISOString() },
              weekly: { available: true, id: 'gemini-weekly', remaining: 0.80, resetAt: new Date(nowMs + 4 * 86400 * 1000).toISOString() },
            },
          },
          {
            id: 'claude',
            name: 'Claude / GPT',
            windows: {
              '5h': { available: false },
              weekly: { available: true, id: 'claude-weekly', remaining: 0.25, resetAt: new Date(nowMs + 5 * 86400 * 1000).toISOString() },
            },
          },
        ],
      };
    },
  };

  const prevDoc = globalThis.document;
  delete globalThis.document;
  const bridge = bridgeMod.mountPulseVialBridge({
    win: env.win,
    doc: env.doc,
    storage: env.storage,
    vialCore,
    autoPoll: false,
    allowMultiple: true,
  });

  try {
    await bridge.sync();

    // 1. Must NEVER pass usageSync: true in background/popover getMetrics calls
    for (const inp of capturedInputs) {
      assert.equal(Boolean(inp?.usageSync), false, 'getMetrics call must never request blocking usageSync: true');
    }

    // 2. High water >= 80% exposes /compact button and fills composer on click
    const compactBtn = sr.querySelector('[data-ag-pulse-compact="1"]');
    assert.ok(compactBtn && compactBtn.hidden === false, '/compact button must be visible when fill >= 80%');
    compactBtn.dispatchEvent({ type: 'click' });
    assert.equal(composerInput.value, '/compact');

    // 3. Hovering .pv-seg updates hoveredSlice (0/1/2) & telemetry readout, and resets on pointerleave (default en without Chinese leak)
    const segs = sr.querySelectorAll('[data-layer-slice]');
    assert.equal(segs.length, 3);
    segs[2].dispatchEvent({ type: 'pointerenter' });
    assert.equal(bridge.getDebugState().hoveredSlice, 2);
    assert.match(sr.querySelector('[data-ag-pulse-telemetry="1"]').textContent, /Tool Output/);
    segs[2].dispatchEvent({ type: 'pointerleave' });
    assert.equal(bridge.getDebugState().hoveredSlice, -1);
    assert.match(sr.querySelector('[data-ag-pulse-telemetry="1"]').textContent, /TTFT/);

    // 4. Lower-half quota panel (#256): 100% true remaining solid bars (zero zebra hatch), health-tier badge (>35% ok, <=35% tight, <=15% low), sibling switcher, and pill Swarm tag
    const qtSec = sr.querySelector('[data-ag-pulse-quotas="1"]');
    assert.ok(qtSec && qtSec.hidden === false, 'Quota section must render when external #five-quota-section is absent');
    assert.equal(sr.querySelector('[data-ag-pulse-quota-title="1"]').textContent, 'Gemini');
    assert.equal(sr.querySelector('[data-ag-pulse-pace="1"]').getAttribute('data-pace'), 'ok', '>35% remaining must show calm ok badge, never anxious exhaust badge');
    assert.equal(qtSec.querySelectorAll('.pv-qrow').length, 2, 'Gemini group has both 5h and weekly windows');
    assert.equal(qtSec.querySelectorAll('.pv-qf, [data-ag-pulse-forecast]').length, 0, 'Zebra forecast hatch elements must be completely eliminated');
    assert.equal(qtSec.querySelector('[data-ag-pulse-quota-fill="5h"]')?.style?.width, '65.0%', '5h solid bar must reflect 100% true remaining quota (65.0%)');
    assert.equal(qtSec.querySelector('[data-ag-pulse-quota-fill="weekly"]')?.style?.width, '80.0%', 'Weekly solid bar must reflect 100% true remaining quota (80.0%)');
    const taskSplit = sr.querySelector('[data-ag-pulse-qtask="1"]');
    assert.equal(taskSplit.hidden, false);
    assert.match(taskSplit.textContent, /Swarm\/Sub\(3\)/);

    // Click sibling Claude pill (remaining: 0.25 <= 0.35) -> switches to Claude weekly window & amber 'tight' health tier (25.0% solid bar)
    const qTabs = sr.querySelectorAll('[data-ag-pulse-qgroup]');
    assert.equal(qTabs.length, 2);
    qTabs[1].dispatchEvent({ type: 'click' });
    assert.equal(sr.querySelector('[data-ag-pulse-quota-title="1"]').textContent, 'Claude / GPT');
    assert.equal(qtSec.querySelectorAll('.pv-qrow').length, 1, 'Claude group renders only its weekly window');
    assert.equal(sr.querySelector('[data-ag-pulse-pace="1"]').getAttribute('data-pace'), 'tight');
    assert.equal(qtSec.querySelector('[data-ag-pulse-quota-fill="weekly"]')?.style?.width, '25.0%');
    assert.equal(qtSec.querySelector('.pv-qrow')?.getAttribute('data-warn'), '1');

    // 5. If external antigravity-pulse v0.9.1 already rendered #five-quota-section, yield to avoid duplicate quota bars
    const extQuota = env.doc.createElement('section');
    extQuota.id = 'five-quota-section';
    sr.getElementById('context-card').appendChild(extQuota);
    await bridge.sync();
    assert.equal(qtSec.hidden, true, 'Must auto-hide .pv-qt when external #five-quota-section is present');
  } finally {
    bridge.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('v0.9.1 live compatibility: [data-ag-pulse-bar="true"][data-scope="main"] host, .context-hero 2-row grid, .quota-details yield, 30 --pulse-* overrides, nested #usage-dashboard ShadowRoot UD_CSS, and data-layout="blocked" guard', async () => {
  const env = createPulseMockEnv();
  const observerRecords = [];
  env.win.MutationObserver = class {
    constructor(cb) {
      this.cb = cb;
      observerRecords.push(this);
    }
    observe() {}
    disconnect() {}
  };

  // Replace default Prism bar with [data-ag-prism-pulse-bar="true"][data-scope="main"] host
  const legacyHost = env.getPulseHost();
  legacyHost.remove();
  legacyHost.isConnected = false;

  const v9Host = env.doc.createElement('div');
  v9Host.setAttribute('data-ag-prism-pulse-bar', 'true');
  v9Host.setAttribute('data-scope', 'main');
  v9Host.setAttribute('data-pulse-theme', 'dark');
  const sr = v9Host.attachShadow({ mode: 'open' });

  const bar = env.doc.createElement('div');
  bar.className = 'bar';
  const ctxChip = env.doc.createElement('button');
  ctxChip.className = 'chip';
  ctxChip.setAttribute('data-card', 'context');
  const ctxRing = env.doc.createElement('span');
  ctxRing.id = 'context-ring';
  const ctxPct = env.doc.createElement('strong');
  ctxPct.id = 'context-percent';
  ctxPct.textContent = '62%';
  ctxChip.appendChild(ctxRing);
  ctxChip.appendChild(ctxPct);
  bar.appendChild(ctxChip);
  sr.appendChild(bar);

  const card = env.doc.createElement('section');
  card.className = 'card context-card';
  card.id = 'context-card';
  card.hidden = false;
  const hero = env.doc.createElement('div');
  hero.className = 'heading context-hero';
  const heroLabel = env.doc.createElement('span');
  heroLabel.className = 'hero-label';
  heroLabel.textContent = 'Context Window';
  const heroModel = env.doc.createElement('span');
  heroModel.id = 'context-model';
  heroModel.textContent = 'Gemini 4 Carbon (High)';
  hero.appendChild(heroLabel);
  hero.appendChild(heroModel);
  card.appendChild(hero);

  const track = env.doc.createElement('div');
  track.className = 'track';
  track.id = 'context-track';
  const fill = env.doc.createElement('i');
  fill.id = 'context-fill';
  fill.style.width = '62%';
  track.appendChild(fill);
  card.appendChild(track);

  // v0.9.1 native .quota-details without legacy #five-quota-section ID
  const quotaDetails = env.doc.createElement('div');
  quotaDetails.className = 'quota-details';
  card.appendChild(quotaDetails);

  const usageEntry = env.doc.createElement('div');
  usageEntry.id = 'usage-entry';
  card.appendChild(usageEntry);
  sr.appendChild(card);

  // v0.9.1 <dialog id="usage-dashboard"> with nested shell ShadowRoot (usage-ui.cjs#L5-8)
  const usageDialog = env.doc.createElement('dialog');
  usageDialog.id = 'usage-dashboard';
  const usageShell = env.doc.createElement('div');
  const usageInnerSr = usageShell.attachShadow({ mode: 'open' });
  usageDialog.appendChild(usageShell);
  sr.appendChild(usageDialog);

  const updateDialog = env.doc.createElement('dialog');
  updateDialog.id = 'plugin-update-dialog';
  sr.appendChild(updateDialog);

  env.cascadeWrap.appendChild(v9Host);

  env.win.agPulseHost = {
    getMetrics: async () => ({
      connection: 'live',
      speed: {
        tps: 51.4,
        latestTps: 0,
        ttftSeconds: 0.62,
        rounds: 4,
        context: {
          usedTokens: 158720,
          maxTokens: 256000,
          usedFraction: 0.62,
          model: 'Gemini 4 Carbon (High)',
          sampledAt: '2020-01-01T00:00:00Z',
        },
      },
      groups: [
        {
          id: 'gemini',
          name: 'Gemini',
          windows: { '5h': { available: true, remaining: 0.72, resetAt: new Date(Date.now() + 3600e3).toISOString() } },
        },
      ],
    }),
  };

  const prevDoc = globalThis.document;
  delete globalThis.document;
  const bridge = bridgeMod.mountPulseVialBridge({
    win: env.win,
    doc: env.doc,
    storage: env.storage,
    vialCore,
    autoPoll: false,
    allowMultiple: true,
  });

  try {
    const st = await bridge.sync();
    assert.equal(st.attached, true);
    assert.equal(card.getAttribute('data-ag-pulse-card-width'), '396');
    assert.ok(hero.querySelector('.pv-acts'), '.pv-acts must mount inside .heading.context-hero');

    // .quota-details presence must suppress Prism fallback .pv-qt
    const pvQt = sr.querySelector('[data-ag-pulse-quotas="1"]');
    assert.equal(pvQt?.hidden, true, '.pv-qt must yield when v0.9.1 .quota-details exists');

    // Main stylesheet checks: 30 --pulse-* overrides, 2-row grid, blocked guard, dialogs
    const mainCss = sr.querySelector('style[data-ag-cs-pulse-style="1"]')?.textContent || '';
    assert.equal(mainCss.includes('undefined'), false);
    assert.equal(mainCss.includes('$'), false);
    assert.equal(mainCss.includes('?'), false);
    for (const token of [
      '--pulse-page:var(--pg)!important',
      '--pulse-background:var(--bg)!important',
      '--pulse-card:var(--cd)!important',
      '--pulse-border:var(--b)!important',
      '--pulse-font-mono:var(--mo)!important',
      '#context-card>.heading.context-hero{display:grid!important',
      ':host([data-layout="blocked"])',
      '#usage-dashboard',
      '#plugin-update-dialog',
    ]) {
      assert.ok(mainCss.includes(token), `Main CSS must contain ${token}`);
    }

    // Nested #usage-dashboard ShadowRoot UD_CSS check
    const udStyle = usageInnerSr.querySelector('style[data-ag-cs-pulse-style="1"]');
    assert.ok(udStyle, 'Must inject UD_CSS into #usage-dashboard nested firstElementChild.shadowRoot');
    assert.equal(udStyle.textContent.includes('undefined'), false);
    assert.equal(udStyle.textContent.includes('$'), false);
    assert.equal(udStyle.textContent.includes('?'), false);
    assert.ok(udStyle.textContent.includes('.metric{') && udStyle.textContent.includes('.heat-wrap'));

    // Live sync of palette="warm", accent="mono", corners="soft"
    env.doc.documentElement.setAttribute('data-ag-cs-palette', 'warm');
    env.doc.documentElement.setAttribute('data-ag-cs-accent', 'mono');
    env.doc.documentElement.setAttribute('data-ag-cs-corners', 'soft');
    for (const rec of observerRecords) rec.cb([]);
    assert.equal(v9Host.getAttribute('data-pv-pal'), 'warm');
    assert.equal(v9Host.getAttribute('data-pv-accent'), 'mono');
    assert.equal(v9Host.getAttribute('data-pv-corners'), 'soft');
    assert.equal(v9Host.style.getPropertyValue('--ac'), '#94a3b8');

    // Route safety guard: data-layout="blocked" treats card as closed & sleeps rAF at 0fps
    v9Host.setAttribute('data-layout', 'blocked');
    for (const rec of observerRecords) rec.cb([]);
    assert.equal(bridge.getDebugState().cardOpen, false);
    assert.equal(bridge.getDebugState().rafActive, false);

    // Clean teardown removes nested UD_CSS as well
    bridge.destroy();
    assert.equal(usageInnerSr.querySelector('style[data-ag-cs-pulse-style="1"]'), null);
  } finally {
    bridge.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('OP-5.2 / HS-8.3 / UX-9 & <36,864B gate: light+warm alabaster alignment, targetFps=60 rAF throttling, and live bilingual switching', async () => {
  const rawSrc = fs.readFileSync(BRIDGE_PATH, 'utf8');
  assert.equal(rawSrc.includes('\r'), false, 'pulse-vial-bridge.js must use LF line endings');
  assert.ok(Buffer.byteLength(rawSrc, 'utf8') < 36864, `pulse-vial-bridge.js must stay < 36,864B, got ${Buffer.byteLength(rawSrc, 'utf8')}`);
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML/.test(rawSrc), false, 'Zero innerHTML allowed');

  const env = createPulseMockEnv();
  const observerRecords = [];
  env.win.MutationObserver = class {
    constructor(cb) {
      this.cb = cb;
      observerRecords.push(this);
    }
    observe() {}
    disconnect() {}
  };

  env.win.setScheme('light');
  env.doc.body.className = 'theme-light';
  const host = env.getPulseHost();
  const sr = host.shadowRoot;

  let stepCalls = 0;
  const mockVialCore = {
    mountPhysicalWaterVial() {
      return {
        step() {
          stepCalls++;
        },
        isSettled() {
          return false;
        },
        wake() {},
        impulse() {},
        dispose() {},
        getDebugState() {
          return { rendererMode: '2d' };
        },
      };
    },
  };

  env.win.agPulseHost = {
    getMetrics: async () => ({
      connection: 'live',
      speed: {
        tps: 48.0,
        latestTps: 50.0,
        ttftSeconds: 0.4,
        rounds: 3,
        taskUsage: {
          subagents: 3,
          own: { totalTokens: 60000 },
          delegated: { totalTokens: 40000 },
          total: { totalTokens: 100000 },
        },
        context: {
          usedTokens: 220000,
          maxTokens: 256000,
          usedFraction: 0.86,
          model: 'Gemini 4 Carbon',
          sampledAt: new Date().toISOString(),
        },
      },
      groups: [
        {
          id: 'gemini',
          name: 'Gemini',
          windows: { '5h': { available: true, remaining: 0.75, resetAt: new Date(Date.now() + 7200e3).toISOString() } },
        },
      ],
    }),
  };

  const prevDoc = globalThis.document;
  delete globalThis.document;
  const bridge = bridgeMod.mountPulseVialBridge({
    win: env.win,
    doc: env.doc,
    storage: env.storage,
    vialCore: mockVialCore,
    autoPoll: false,
    allowMultiple: true,
  });

  try {
    await bridge.sync();

    // 1. OP-5.2: Light mode + palette="warm" automatically aligns data-pv-preset="alabaster" (#F2EFE7 warm well)
    assert.equal(host.getAttribute('data-pv-preset'), 'crystal');
    env.doc.documentElement.setAttribute('data-ag-cs-palette', 'warm');
    for (const rec of observerRecords) rec.cb([]);
    assert.equal(host.getAttribute('data-pv-preset'), 'alabaster');
    assert.equal(bridge.getDebugState().lightPreset, 'alabaster');

    // 2. UX-9: Unset/auto defaults cleanly to English (zero Chinese leak), plus live 8-language switching & yue->zh-CN migration
    const toggleBtn = sr.querySelector('[data-ag-pulse-vial-toggle="1"]');
    const segs = sr.querySelectorAll('[data-layer-slice]');
    const taskSplit = sr.querySelector('[data-ag-pulse-qtask="1"]');
    assert.equal(toggleBtn.textContent, 'Vial', 'Unset language must default to English without Chinese leak');
    env.doc.documentElement.setAttribute('data-ag-cs-lang', 'auto');
    for (const rec of observerRecords) rec.cb([]);
    assert.equal(toggleBtn.textContent, 'Vial', 'auto without Chinese navigator.language must stay clean English');

    for (const [langAttr, expToggle, expSplitRe, expToolRe] of [
      ['vi', 'Vial', /Chính .* Swarm\/Sub\(3\)/, /Đầu ra công cụ/],
      ['vi-VN', 'Vial', /Chính .* Swarm\/Sub\(3\)/, /Đầu ra công cụ/],
      ['en', 'Vial', /Main .* Swarm\/Sub\(3\)/, /Tool Output/],
      ['en-US', 'Vial', /Main .* Swarm\/Sub\(3\)/, /Tool Output/],
      ['zh-CN', 'Vial', /Main .* Swarm\/Sub\(3\)/, /Tool Output/],
      ['yue', 'Vial', /Main .* Swarm\/Sub\(3\)/, /Tool Output/],
      ['ja', 'Vial', /Main .* Swarm\/Sub\(3\)/, /Tool Output/],
      ['tr', 'Vial', /Main .* Swarm\/Sub\(3\)/, /Tool Output/],
    ]) {
      env.doc.documentElement.setAttribute('data-ag-cs-lang', langAttr);
      for (const rec of observerRecords) rec.cb([]);
      assert.equal(toggleBtn.textContent, expToggle, `Toggle label mismatch for ${langAttr}`);
      assert.match(taskSplit.textContent, expSplitRe, `Task split mismatch for ${langAttr}`);
      segs[2].dispatchEvent({ type: 'pointerenter' });
      assert.match(sr.querySelector('[data-ag-pulse-telemetry="1"]').textContent, expToolRe, `Telemetry hover mismatch for ${langAttr}`);
      segs[2].dispatchEvent({ type: 'pointerleave' });
    }

    // 3. HS-8.3: targetFps="60" throttles 180Hz (5ms) rAF callbacks to ~60Hz (>=15.2ms)
    env.doc.documentElement.setAttribute('data-ag-cs-target-fps', '60');
    for (const rec of observerRecords) rec.cb([]);
    assert.equal(bridge.getDebugState().targetFps, '60');

    // First frame at t=1000 executes and anchors t0=1000
    env.win.stepRaf(1000);
    const baseSteps = stepCalls;
    // Next two 180Hz ticks (+5ms, +10ms) must be skipped by throttle (<15.2ms)
    env.win.stepRaf(1005);
    env.win.stepRaf(1010);
    assert.equal(stepCalls, baseSteps, '5ms/10ms rAF ticks must be throttled when targetFps="60"');
    // At t=1016 (+16ms >= 15.2ms), frame executes cleanly
    env.win.stepRaf(1016);
    assert.equal(stepCalls, baseSteps + 1, '16ms tick must execute step cleanly under targetFps="60"');

    // 4. #256 & UX-B4: Zero zebra stripes, zero .pv-qf tick line, hidden #context-note boilerplate, no dashed .pv-qtask border, and /compact double-click safety
    const styleTxt = sr.querySelector('style[data-ag-cs-pulse-style="1"]')?.textContent || '';
    assert.equal(styleTxt.includes('repeating-linear-gradient'), false, 'Zebra hatch stripes must be 100% eliminated');
    assert.equal(styleTxt.includes('.pv-qf'), false, 'Forecast tick line must be 100% eliminated');
    assert.ok(styleTxt.includes('#context-card[data-ag-pulse-vial-mode] :is(#context-track,#context-note)'), 'Meaningless #context-note tail must be hidden');
    assert.equal(styleTxt.includes('dl.stats-grid>.span-row,.pv-qtask'), false, 'Harsh dashed line above .pv-qtask must be removed');
    const cmpBtn = sr.querySelector('[data-ag-pulse-compact="1"]');
    cmpBtn.dispatchEvent({ type: 'click' });
    cmpBtn.dispatchEvent({ type: 'click' });
  } finally {
    bridge.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('#209 live resilience: 1800ms agPulseHost timeout fallback to __agPrismMetricsBridge, unstuck "—" quota rescue, 96x220 non-zero canvas lock & hidden-host skip', async () => {
  const env = createPulseMockEnv({ externalPulse: true });
  // Create a hidden external bar FIRST in DOM order to verify fH() skips hidden/blocked bars and binds visible fallback bar!
  const hiddenExt = env.getPulseHost();
  hiddenExt.setAttribute('data-ag-prism-hidden', '1');
  hiddenExt.style.display = 'none';

  const visibleFallback = env.doc.createElement('div');
  visibleFallback.id = 'ag-prism-pulse-bar';
  visibleFallback.setAttribute('data-ag-prism-fallback', '1');
  visibleFallback.setAttribute('data-ag-prism-pulse-bar', 'true');
  const sr = visibleFallback.attachShadow({ mode: 'open' });

  const bar = env.doc.createElement('div');
  bar.className = 'bar';
  const ctxChip = env.doc.createElement('button');
  ctxChip.className = 'chip';
  ctxChip.setAttribute('data-card', 'context');
  const ctxPct = env.doc.createElement('strong');
  ctxPct.id = 'context-percent';
  ctxPct.textContent = '10%';
  ctxChip.appendChild(ctxPct);
  bar.appendChild(ctxChip);
  sr.appendChild(bar);

  const card = env.doc.createElement('section');
  card.className = 'card context-card';
  card.id = 'context-card';
  card.hidden = false;
  const heading = env.doc.createElement('div');
  heading.className = 'heading';
  card.appendChild(heading);
  const track = env.doc.createElement('div');
  track.id = 'context-track';
  card.appendChild(track);

  // Simulate external empty/stuck quota skeleton (#five-balance = '—', #week-balance = '—')
  const stuckQuotaDetails = env.doc.createElement('div');
  stuckQuotaDetails.className = 'quota-details';
  const b5 = env.doc.createElement('strong');
  b5.id = 'five-balance';
  b5.textContent = '—';
  const bw = env.doc.createElement('strong');
  bw.id = 'week-balance';
  bw.textContent = '—';
  stuckQuotaDetails.appendChild(b5);
  stuckQuotaDetails.appendChild(bw);
  card.appendChild(stuckQuotaDetails);
  sr.appendChild(card);
  env.cascadeWrap.appendChild(visibleFallback);

  // External agPulseHost hangs forever (simulating live 4.18s+ stall)
  env.win.agPulseHost = {
    getMetrics: () => new Promise(() => {}),
  };

  let fallbackCalls = 0;
  env.win.__agPrismMetricsBridge = {
    getMetrics: async () => {
      fallbackCalls += 1;
      return {
        connection: 'ok',
        speed: {
          tps: 92.4,
          latestTps: 98.1,
          ttftSeconds: 0.35,
          rounds: 6,
          taskUsage: {
            subagents: 2,
            own: { totalTokens: 80000 },
            delegated: { totalTokens: 40000 },
            total: { totalTokens: 120000 },
          },
          context: {
            usedTokens: 204800,
            maxTokens: 256000,
            usedFraction: 0.8,
            model: 'Gemini 4 Carbon High',
            sampledAt: new Date().toISOString(),
          },
        },
        groups: [
          {
            id: 'gemini',
            name: 'Gemini',
            windows: {
              '5h': { available: true, remaining: 0.64, resetAt: new Date(Date.now() + 7200e3).toISOString() },
            },
          },
        ],
      };
    },
  };

  const prevDoc = globalThis.document;
  delete globalThis.document;
  const bridge = bridgeMod.mountPulseVialBridge({
    win: env.win,
    doc: env.doc,
    storage: env.storage,
    vialCore,
    autoPoll: false,
    allowMultiple: true,
  });

  try {
    const t0 = Date.now();
    const st = await bridge.sync();
    const elapsed = Date.now() - t0;

    assert.equal(st.attached, true);
    assert.ok(fallbackCalls >= 1, 'Must fall back to __agPrismMetricsBridge when agPulseHost stalls');
    assert.ok(elapsed >= 1700 && elapsed < 3200, `Expected ~1800ms race fallback, got ${elapsed}ms`);
    assert.equal(visibleFallback.getAttribute('data-pv-mode'), 'vial', 'Must attach to visible fallback bar, skipping hidden external bar');
    assert.equal(hiddenExt.hasAttribute('data-pv-mode'), false, 'Hidden external bar must remain untouched');
    assert.equal(visibleFallback.style.getPropertyValue('flex-shrink'), '0', 'Visible non-icon bar must lock flex-shrink: 0');
    assert.equal(st.usedFraction, 0.8);
    assert.equal(st.quotaGroups, 1);

    const css = sr.querySelector('style[data-ag-cs-pulse-style="1"]')?.textContent || '';
    assert.equal(css.includes(';,--pulse-'), false, 'PV CSS variables must have zero stray commas');
    assert.ok(
      css.includes('.pv-slot,.pv-cv{width:96px!important;height:220px!important;min-width:96px;min-height:220px;flex:none;display:block}'),
      'Vial slot & canvas must lock explicit 96x220 non-zero geometry'
    );

    const cv = sr.querySelector('canvas.pv-cv');
    assert.ok(cv);
    assert.equal(cv.getAttribute('width'), '96');
    assert.equal(cv.getAttribute('height'), '220');

    // Because #five-balance & #week-balance were stuck at '—', Prism .pv-qt must automatically unhide and show live 64% quota!
    const pvQt = sr.querySelector('[data-ag-pulse-quotas="1"]');
    assert.equal(pvQt.hidden, false, 'Must rescue stuck "—" quota skeleton with live Prism quota rows');
    assert.match(pvQt.querySelector('.pv-qval')?.textContent || '', /64%/);

    // #219 guard: external Pulse orphan sweeper `[id^="ag-pulse-status-bar"],[data-ag-pulse-bar]` must NEVER match `#ag-prism-pulse-bar`!
    assert.equal(visibleFallback.hasAttribute('data-ag-pulse-bar'), false);
    assert.equal(visibleFallback.getAttribute('data-ag-prism-pulse-bar'), 'true');
  } finally {
    bridge.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('inline-fallback mounts isolated #ag-prism-pulse-bar invisible to external orphan sweeper and auto-reattaches via MutationObserver (#219)', async () => {
  const inlineMod = require('../vendor/pulse-dashboard/inline-fallback.js');
  const env = createPulseMockEnv({ externalPulse: true });
  const mutObservers = [];
  env.win.MutationObserver = class {
    constructor(cb) {
      this.cb = cb;
      mutObservers.push(this);
    }
    observe() {}
    disconnect() {
      const idx = mutObservers.indexOf(this);
      if (idx >= 0) mutObservers.splice(idx, 1);
    }
  };
  const footer = env.doc.createElement('div');
  footer.className = 'agy-composer-footer flex items-center';
  const leftSlot = env.doc.createElement('div');
  const sendBtn = env.doc.createElement('button');
  footer.appendChild(leftSlot);
  footer.appendChild(sendBtn);
  env.doc.body.appendChild(footer);

  // Mark default external #ag-pulse-status-bar with data-ag-pulse-bar to simulate live #218 collision
  const extBar = env.getPulseHost();
  extBar.setAttribute('data-ag-pulse-bar', 'true');
  extBar.setAttribute('data-layout', 'blocked');

  const ctrl = inlineMod.createTelemetryController({ window: env.win, document: env.doc });
  try {
    const st = ctrl.sync({ telemetryModule: 'on', language: 'vi' });
    assert.equal(st.mountedFallback, true);
    assert.equal(extBar.getAttribute('data-ag-prism-hidden'), '1', 'telemetryModule=on must hide external bar');

    const prismBar = env.doc.getElementById('ag-prism-pulse-bar');
    assert.ok(prismBar, 'Must mount #ag-prism-pulse-bar');
    assert.equal(prismBar.getAttribute('data-ag-prism-pulse-bar'), 'true');
    assert.equal(prismBar.getAttribute('data-ag-prism-fallback'), '1');
    assert.equal(prismBar.hasAttribute('data-ag-pulse-bar'), false, 'Must NOT carry data-ag-pulse-bar');
    assert.equal(prismBar.id.startsWith('ag-pulse-status-bar'), false, 'ID must NOT start with ag-pulse-status-bar');
    assert.equal(prismBar.parentElement, footer, 'Must seat inside .agy-composer-footer');
    assert.equal(footer.children[1], prismBar, 'Must seat before trailing send button');

    // Simulate external Pulse orphan sweeper query `[id^="ag-pulse-status-bar"],[data-ag-pulse-bar]`
    const swept = [...env.doc.querySelectorAll('[data-ag-pulse-bar="true"]'), env.doc.getElementById('ag-pulse-status-bar')].filter(Boolean);
    assert.equal(swept.includes(prismBar), false, 'External orphan sweeper query must NOT match Prism bar');

    // Simulate accidental DOM removal (e.g. React footer re-render) and verify MutationObserver auto-reattach within 80ms
    prismBar.remove();
    assert.equal(prismBar.parentElement, null);
    for (const obs of [...mutObservers]) obs.cb([]);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(prismBar.parentElement, footer, 'seatObs must auto-reattach #ag-prism-pulse-bar into .agy-composer-footer');

    // #241: Verify compact inward-right card CSS & New Conversation (.agy-home / '/') route suppression + recovery
    const shadowStyle = prismBar.shadowRoot.querySelector('style')?.textContent || '';
    assert.ok(shadowStyle.includes('box-sizing:border-box'), 'Fallback shadow CSS must enforce border-box');
    assert.ok(
      shadowStyle.includes('.card{position:absolute;right:0;left:auto;bottom:calc(100% + 10px);width:min(304px'),
      'Fallback .card must anchor right:0 inward above the trigger bar instead of viewport right:18px'
    );
    assert.equal(prismBar.shadowRoot.getElementById('context-card')?.querySelector('[data-fb-i18n="ctxHeading"]')?.textContent, 'Cửa sổ Context');
    assert.equal(prismBar.shadowRoot.getElementById('context-note')?.hidden, true, '#256: redundant telemetry sync footnote must stay hidden');

    // Switch route to New Conversation ('/' + .agy-home) -> must unmount #ag-prism-pulse-bar & suppress external bar
    const homeEl = env.doc.createElement('div');
    homeEl.className = 'agy-home';
    env.doc.body.appendChild(homeEl);
    env.win.location.pathname = '/';
    for (const obs of [...mutObservers]) obs.cb([]);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(ctrl.getState().mountedFallback, false, 'Must unmount #ag-prism-pulse-bar on New Conversation (.agy-home) page');
    assert.equal(env.doc.getElementById('ag-prism-pulse-bar'), null);
    assert.equal(extBar.getAttribute('data-ag-prism-hidden'), '1', 'External bar must stay hidden on New Conversation page');

    // Navigate back into active conversation (/c/<uuid>) -> must auto-remount within 80ms!
    homeEl.remove();
    env.win.location.pathname = '/c/11111111-2222-4333-8444-555555555555';
    for (const obs of [...mutObservers]) obs.cb([]);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(ctrl.getState().mountedFallback, true, 'Must auto-restore #ag-prism-pulse-bar when entering /c/<uuid> conversation');
    assert.ok(env.doc.getElementById('ag-prism-pulse-bar'));
  } finally {
    ctrl.destroy();
  }
});

test('WO-MAIN-001B: pulse-vial-bridge writes data-pv-warn="1" at >=80% and clears with hysteresis <=78%, plus pauses on data-ag-cs-win-blur', async () => {
  const env = createPulseMockEnv();
  let frac = 0.82;
  env.win.agPulseHost = {
    getMetrics: async () => ({
      connection: 'live',
      speed: {
        tps: 52.0,
        latestTps: 52.0,
        ttftSeconds: 0.4,
        rounds: 4,
        context: {
          usedTokens: Math.round(512000 * frac),
          maxTokens: 512000,
          usedFraction: frac,
          model: 'Gemini 4 Carbon',
          sampledAt: new Date().toISOString(),
        },
      },
    }),
  };

  const prevDoc = globalThis.document;
  delete globalThis.document;
  let bridge;
  try {
    bridge = bridgeMod.mountPulseVialBridge({
      win: env.win,
      doc: env.doc,
      storage: env.storage,
      vialCore,
      autoPoll: false,
      allowMultiple: true,
    });
    await bridge.sync();
    const host = env.getPulseHost();
    assert.equal(host.getAttribute('data-pv-warn'), '1', 'fraction >= 0.80 must stamp data-pv-warn="1"');

    // Inside hysteresis band (0.79) must keep warn active
    frac = 0.79;
    await bridge.sync();
    assert.equal(host.getAttribute('data-pv-warn'), '1', 'fraction 0.79 inside hysteresis band must preserve data-pv-warn="1"');

    // Drop to/below 0.78 clears data-pv-warn
    frac = 0.78;
    await bridge.sync();
    assert.equal(host.hasAttribute('data-pv-warn'), false, 'fraction <= 0.78 must clear data-pv-warn');

    // Re-trigger at 0.80 and verify 0.72 clears
    frac = 0.80;
    await bridge.sync();
    assert.equal(host.getAttribute('data-pv-warn'), '1', 'fraction 0.80 must re-trigger data-pv-warn="1"');
    frac = 0.72;
    await bridge.sync();
    assert.equal(host.hasAttribute('data-pv-warn'), false, 'fraction 0.72 must clear data-pv-warn');

    // Window blur gate stops rAF
    env.doc.documentElement.setAttribute('data-ag-cs-win-blur', '1');
    await bridge.sync();
    assert.equal(bridge.getDebugState().rafActive, false, 'data-ag-cs-win-blur="1" must stop vial rAF');
  } finally {
    bridge?.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('Issue #94 regression: narrow sidebar (Tier 4 <450px & ultra-narrow <396px) converges without MutationObserver microtask loop and clamps card safely', async () => {
  // Scenario A: Tier 4 narrow sidebar (footer < 450px, right: -84px, empty inline left/right)
  // Verifies convergence under both real attributeFilter (no style) and forced sync/microtask style re-entry
  async function runNarrowScenario({ viewportW, composerRight, cardWidth, baseLx, forceSyncOnStyle }) {
    const env = createPulseMockEnv();
    env.win.innerWidth = viewportW;

    const composer = env.doc.createElement('div');
    composer.className = 'surface-composer-card';
    composer.getBoundingClientRect = () => ({ left: 12, top: 480, width: composerRight - 12, height: 120, right: composerRight });
    const host = env.getPulseHost();
    host.remove();
    composer.appendChild(host);
    env.cascadeWrap.appendChild(composer);

    const sr = host.shadowRoot;
    const card = sr.getElementById('context-card');
    // Initially hidden with empty inline left/right (positioning comes from <style> in real inline-fallback / narrow sidebar)
    card.hidden = true;
    card.style.left = '';
    card.style.right = '';
    card.style.removeProperty('--pv-cx');

    // Emulate Chromium MutationObserver (supports attributeFilter + optional sync/microtask self-trigger stress mode)
    const observers = [];
    env.win.MutationObserver = class {
      constructor(cb) {
        this.cb = cb;
        this.targets = [];
        observers.push(this);
      }
      observe(target, opts) {
        this.targets.push({ target, opts: opts || {} });
      }
      disconnect() {
        this.targets = [];
      }
    };

    const notifyAttr = (target, attrName, { ignoreFilter = false, asyncMicrotask = false } = {}) => {
      for (const obs of [...observers]) {
        const hit = obs.targets.some((rec) => {
          if (rec.target !== target || !rec.opts.attributes) return false;
          if (ignoreFilter) return true;
          return !Array.isArray(rec.opts.attributeFilter) || rec.opts.attributeFilter.includes(attrName);
        });
        if (hit) {
          if (asyncMicrotask) {
            queueMicrotask(() => {
              if (rectCalls < 20) obs.cb([{ type: 'attributes', target, attributeName: attrName }]);
            });
          } else {
            obs.cb([{ type: 'attributes', target, attributeName: attrName }]);
          }
        }
      }
    };

    let rectCalls = 0;
    let pvCxWrites = 0;
    let microtaskFeedbackOnStyle = false;
    let curBaseLx = baseLx;
    let curCardWidth = cardWidth;
    let curComposerRight = composerRight;
    composer.getBoundingClientRect = () => ({ left: 12, top: 480, width: curComposerRight - 12, height: 120, right: curComposerRight });

    // getBoundingClientRect() dynamically applies current --pv-cx translate offset to mirror real layout coords
    card.getBoundingClientRect = () => {
      rectCalls++;
      const cur = parseFloat(card.style.getPropertyValue('--pv-cx')) || 0;
      const left = curBaseLx + cur;
      return { left, top: 220, width: curCardWidth, height: 284, right: left + curCardWidth };
    };

    // Intercept style.setProperty / removeProperty (wrap createStyleObj Proxy with outer Proxy to intercept method calls)
    const origStyle = card.style;
    card.style = new Proxy(origStyle, {
      get(target, prop) {
        if (prop === 'setProperty') {
          return (k, v) => {
            const prev = origStyle.getPropertyValue(k);
            origStyle.setProperty(k, v);
            if (k === '--pv-cx' && prev !== String(v)) {
              pvCxWrites++;
              if (rectCalls < 20) {
                notifyAttr(card, 'style', {
                  ignoreFilter: forceSyncOnStyle || microtaskFeedbackOnStyle,
                  asyncMicrotask: microtaskFeedbackOnStyle,
                });
              }
            }
          };
        }
        if (prop === 'removeProperty') {
          return (k) => {
            const prev = origStyle.getPropertyValue(k);
            origStyle.removeProperty(k);
            if (k === '--pv-cx' && prev) {
              pvCxWrites++;
              if (rectCalls < 20) {
                notifyAttr(card, 'style', {
                  ignoreFilter: forceSyncOnStyle || microtaskFeedbackOnStyle,
                  asyncMicrotask: microtaskFeedbackOnStyle,
                });
              }
            }
          };
        }
        const val = target[prop];
        return typeof val === 'function' ? val.bind(target) : val;
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    });

    const prevDoc = globalThis.document;
    delete globalThis.document;
    const bridge = bridgeMod.mountPulseVialBridge({
      win: env.win,
      doc: env.doc,
      storage: env.storage,
      vialCore,
      autoPoll: false,
      allowMultiple: true,
    });

    try {
      await bridge.sync();

      // Verify observer on #context-card watches hidden only (style completely removed)
      const cardObsRec = observers
        .flatMap((o) => o.targets)
        .find((rec) => rec.target === card && rec.opts.attributes);
      assert.ok(cardObsRec, 'MutationObserver must observe #context-card attributes');
      assert.ok(cardObsRec.opts.attributeFilter?.includes('hidden'), '#context-card filter must include hidden');
      assert.equal(cardObsRec.opts.attributeFilter?.includes('style'), false, '#context-card filter must exclude style to prevent self-triggering');

      // Reset counters and simulate user clicking to expand #context-card
      rectCalls = 0;
      pvCxWrites = 0;
      card.hidden = false;
      notifyAttr(card, 'hidden');
      // Drain multiple microtask rounds to verify zero microtask ping-pong loop
      for (let i = 0; i < 6; i++) await Promise.resolve();

      const callsAfterOpen = rectCalls;
      const writesAfterOpen = pvCxWrites;
      const pvCxVal = card.style.getPropertyValue('--pv-cx');
      const curOffset = parseFloat(pvCxVal) || 0;
      const finalLeft = curBaseLx + curOffset;
      const finalRight = finalLeft + curCardWidth;

      // Fire another external notification to verify idempotence with 0 extra style writes
      notifyAttr(card, 'hidden');
      for (let i = 0; i < 3; i++) await Promise.resolve();
      const writesAfterReentry = pvCxWrites;

      // Even under legacy Chromium async microtask self-trigger (ignoring attributeFilter),
      // cX() converges in <=2 passes with 0 ping-pong via baseLx = rc.left - cur and |dx - cur| > 1
      origStyle.removeProperty('--pv-cx');
      rectCalls = 0;
      pvCxWrites = 0;
      microtaskFeedbackOnStyle = true;
      notifyAttr(card, 'hidden');
      for (let i = 0; i < 8; i++) await Promise.resolve();
      const callsUnderForcedMicrotaskLoop = rectCalls;
      const writesUnderForcedMicrotaskLoop = pvCxWrites;
      microtaskFeedbackOnStyle = false;

      // Widening back into bounds (targetCx === 0) automatically clears --pv-cx
      env.win.innerWidth = 1280;
      curComposerRight = 1268;
      curBaseLx = 400;
      curCardWidth = 396;
      notifyAttr(card, 'hidden');
      for (let i = 0; i < 3; i++) await Promise.resolve();
      const pvCxAfterWiden = card.style.getPropertyValue('--pv-cx');

      return {
        callsAfterOpen,
        writesAfterOpen,
        writesAfterReentry,
        callsUnderForcedMicrotaskLoop,
        writesUnderForcedMicrotaskLoop,
        pvCxVal,
        finalLeft,
        finalRight,
        pvCxAfterWiden,
      };
    } finally {
      bridge.destroy();
      if (prevDoc !== undefined) globalThis.document = prevDoc;
    }
  }

  // 1) Tier 4 narrow sidebar (footer = 420px < 450px, right: -84px -> baseLx = 108, width = 396, right 504 overflows mxR = 418 by 86px)
  const tier4 = await runNarrowScenario({
    viewportW: 430,
    composerRight: 420,
    cardWidth: 396,
    baseLx: 108,
    forceSyncOnStyle: false,
  });
  assert.ok(tier4.callsAfterOpen >= 1 && tier4.callsAfterOpen <= 2, `Tier 4 cX() calls must converge in <=2, got ${tier4.callsAfterOpen}`);
  assert.equal(tier4.writesAfterOpen, 1, 'Tier 4 must write --pv-cx exactly once');
  assert.equal(tier4.writesAfterReentry, 1, 'Re-running cX() on Tier 4 must be idempotent with 0 extra writes');
  assert.ok(tier4.callsUnderForcedMicrotaskLoop <= 2 && tier4.writesUnderForcedMicrotaskLoop === 1, `Tier 4 forced microtask feedback must converge in <=2 calls / 1 write, got ${tier4.callsUnderForcedMicrotaskLoop}/${tier4.writesUnderForcedMicrotaskLoop}`);
  assert.equal(tier4.pvCxVal, '-86px');
  assert.ok(tier4.finalLeft >= 12 && tier4.finalRight <= 418, `Tier 4 card [${tier4.finalLeft}, ${tier4.finalRight}] must sit inside [12, 418]`);
  assert.equal(tier4.pvCxAfterWiden, '', 'Widening back into safe bounds must clear --pv-cx via cx0()');

  // 2) Ultra-narrow sidebar (< 396px, vw = 360, composerRight = 340, cardWidth = 336 => mxR - tw = 4 < 12)
  //    with sync style.setProperty MutationObserver callback: re-entry guard + baseLx converges in <=2 passes preserving left >= 12
  const ultraNarrow = await runNarrowScenario({
    viewportW: 360,
    composerRight: 340,
    cardWidth: 336,
    baseLx: 96,
    forceSyncOnStyle: true,
  });
  assert.ok(ultraNarrow.callsAfterOpen >= 1 && ultraNarrow.callsAfterOpen <= 2, `Ultra-narrow cX() calls must converge in <=2 even under forced sync style MO feedback, got ${ultraNarrow.callsAfterOpen}`);
  assert.equal(ultraNarrow.writesAfterOpen, 1, 'Ultra-narrow must write --pv-cx once without ping-pong');
  assert.equal(ultraNarrow.writesAfterReentry, 1, 'Ultra-narrow re-entry must perform 0 extra writes');
  assert.ok(ultraNarrow.callsUnderForcedMicrotaskLoop <= 2 && ultraNarrow.writesUnderForcedMicrotaskLoop === 1, `Ultra-narrow forced microtask feedback must converge in <=2 calls / 1 write, got ${ultraNarrow.callsUnderForcedMicrotaskLoop}/${ultraNarrow.writesUnderForcedMicrotaskLoop}`);
  assert.equal(ultraNarrow.pvCxVal, '-84px');
  assert.equal(ultraNarrow.finalLeft, 12, 'Ultra-narrow container must prioritize left-edge safety at 12px');
  assert.ok(ultraNarrow.finalRight <= 348, `Ultra-narrow right edge ${ultraNarrow.finalRight} must stay within viewport margin 348`);
  assert.equal(ultraNarrow.pvCxAfterWiden, '', 'Widening from ultra-narrow back to wide must clear --pv-cx');
});

test('inline-fallback renders 5h and weekly quota chips in composer bar, hides unavailable windows, warns at <=35%/<=15%, and opens context card on click', async () => {
  const inlineMod = require('../vendor/pulse-dashboard/inline-fallback.js');
  const env = createPulseMockEnv();
  const footer = env.doc.createElement('div');
  footer.className = 'agy-composer-footer flex items-center';
  footer.appendChild(env.doc.createElement('div'));
  footer.appendChild(env.doc.createElement('button'));
  env.doc.body.appendChild(footer);

  let mockGroups = [
    {
      id: 'gemini',
      name: 'Gemini',
      windows: {
        '5h': { available: true, remaining: 0.92, resetAt: Date.now() + 2 * 3600 * 1000 },
        weekly: { available: true, remaining: 0.34, resetAt: Date.now() + 3 * 86400 * 1000 },
      },
    },
    {
      id: 'claude',
      name: 'Claude / GPT',
      windows: {
        '5h': { available: true, remaining: 0.14, resetAt: Date.now() + 3600 * 1000 },
        weekly: { available: false, reason: 'unavailable' },
      },
    },
  ];
  let mockModel = 'Gemini 4 Hydrogen (High)';

  env.win.__agPrismMetricsCall = (payloadStr) => {
    const req = JSON.parse(payloadStr);
    env.win.__agPrismMetricsResolve?.(req.id, {
      connection: 'live',
      speed: {
        model: mockModel,
        tps: 64.2,
        latestTps: 64.2,
        ttftSeconds: 0.9,
        cacheHitRate: 0.95,
        context: { model: mockModel, usedFraction: 0.38, usedTokens: 194560, maxTokens: 512000, sampledAt: Date.now() },
      },
      groups: mockGroups,
    });
  };

  const ctrl = inlineMod.createTelemetryController({ window: env.win, document: env.doc });
  try {
    ctrl.sync({ telemetryModule: 'on', language: 'vi' });
    await ctrl.refresh();

    const bar = env.doc.getElementById('ag-prism-pulse-bar');
    assert.ok(bar && bar.shadowRoot);
    const sr = bar.shadowRoot;
    const fChip = sr.querySelector('[data-card="five"]');
    const wChip = sr.querySelector('[data-card="week"]');
    const sChip = sr.querySelector('[data-card="speed"]');
    assert.ok(fChip && wChip && sChip);

    const barChildren = sr.querySelector('.bar').children;
    assert.equal(barChildren[0], fChip, '5h quota chip sits first in bar (left of speed)');
    assert.equal(barChildren[1], wChip, 'weekly quota chip sits before speed chip');
    assert.equal(barChildren[2], sChip);

    // Default compact mode picks the tighter window (weekly 34% < 5h 92%) while detail card shows both
    assert.equal(fChip.hidden, true, 'default compact mode hides looser 5h chip when weekly is tighter');
    assert.equal(sr.getElementById('five-balance').textContent, '92%');
    assert.equal(fChip.getAttribute('data-warn'), null);

    assert.equal(wChip.hidden, false);
    assert.equal(sr.getElementById('week-balance').textContent, '34%');
    assert.equal(wChip.getAttribute('data-warn'), '1', '<= 35% must mark data-warn="1"');
    assert.ok((wChip.getAttribute('title') || '').includes('Tuần 34%'));
    assert.match(sr.getElementById('context-five-quota').textContent, /^92% · /);
    assert.match(sr.getElementById('context-week-quota').textContent, /^34% · /);

    // telemetryQuotaMode='both' displays both 5h and weekly chips simultaneously
    ctrl.sync({ telemetryModule: 'on', telemetryQuotaMode: 'both', language: 'vi' });
    assert.equal(fChip.hidden, false, 'both mode shows 5h chip');
    assert.equal(wChip.hidden, false, 'both mode shows weekly chip');

    // Click weekly chip -> opens context/quota detail card cleanly
    const ctxCard = sr.getElementById('context-card');
    assert.equal(ctxCard.hidden, true);
    wChip.dispatchEvent({ type: 'click' });
    assert.equal(ctxCard.hidden, false, 'clicking quota chip opens detail card');
    assert.equal(wChip.getAttribute('aria-expanded'), 'true');

    // Switch active model to Claude (critical 5h 14%, unavailable weekly) in compact mode
    ctrl.sync({ telemetryModule: 'on', telemetryQuotaMode: 'compact', language: 'vi' });
    mockModel = 'Claude Opus';
    await ctrl.refresh();
    assert.equal(fChip.hidden, false, 'compact mode shows sole available 5h chip');
    assert.equal(sr.getElementById('five-balance').textContent, '14%');
    assert.equal(fChip.getAttribute('data-warn'), '2', '<= 15% must mark data-warn="2"');
    assert.equal(wChip.hidden, true, 'unavailable weekly window must hide week chip');

    // Responsive TIER_CSS retains progressive fold hooks for speed/cache/week/five
    const cssText = sr.querySelector('style').textContent;
    assert.ok(cssText.includes('[data-card="speed"]'), 'shadow CSS must keep tier-1 fold rule for speed chip');
    assert.ok(cssText.includes('[data-card="cache"]'), 'shadow CSS must keep tier-2 fold rule for cache chip');
    assert.ok(cssText.includes('[data-card="week"]'), 'shadow CSS must keep tier-3 fold rule for week chip');
    assert.ok(cssText.includes('[data-card="five"]'), 'shadow CSS must keep tier-3 fold rule for five chip');
  } finally {
    ctrl.destroy();
  }
});

test('Vietnamese (vi / vi-VN) & English (en) 2-locale table in pulse-vial-bridge: full 19-row coverage, auto navigator fallback, 0 CJK & 0 forbidden terms', async () => {
  const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  const FORBIDDEN_RE = /\u516b\u65b9\u65c5\u4eba|octopath/i;
  const src = fs.readFileSync(BRIDGE_PATH, 'utf8');
  const mL0 = src.match(/,L0=Z\('([^']+)'\.replace/);
  assert.ok(mL0, 'L0 dictionary must exist in pulse-vial-bridge.js');
  const rows = mL0[1].replace(/~/g, '/compact').replace(/\^/g, 'Swarm/').split('|').map((r) => {
    let p = '';
    return r.split(',').map((c) => (p = c || p));
  });
  assert.equal(rows.length, 19, 'L0 must contain all 19 localization rows');
  for (let i = 0; i < rows.length; i++) {
    assert.equal(rows[i].length, 2, `L0 row ${i} must have exactly 2 locale columns (vi, en)`);
    for (let col = 0; col < 2; col++) {
      const cell = rows[i][col];
      assert.ok(typeof cell === 'string' && cell.length > 0, `L0[${i}][${col}] must be non-empty`);
      assert.equal(CJK_RE.test(cell), false, `L0[${i}][${col}] must contain 0 CJK chars: "${cell}"`);
      assert.equal(FORBIDDEN_RE.test(cell), false, `L0[${i}][${col}] must contain 0 forbidden terms: "${cell}"`);
    }
  }

  const env = createPulseMockEnv();
  const host = env.getPulseHost();
  const sr = host.shadowRoot;
  const composerInput = env.doc.createElement('textarea');
  env.doc.body.appendChild(composerInput);

  let remaining5h = 0.72;
  let remainingWk = 0.80;
  let groupId = 'gemini';
  let groupName = 'Gemini';
  env.win.navigator = { language: 'vi-VN' };
  env.win.agPulseHost = {
    getMetrics: async () => ({
      connection: 'live',
      speed: {
        tps: 60.0,
        latestTps: 0,
        ttftSeconds: 0.45,
        rounds: 4,
        modelSeconds: 5.0,
        toolSeconds: 2.5,
        taskUsage: {
          subagents: 2,
          own: { totalTokens: 120000 },
          delegated: { totalTokens: 60000 },
          total: { totalTokens: 180000 },
        },
        context: {
          usedTokens: 430080,
          maxTokens: 512000,
          usedFraction: 0.84,
          model: 'Gemini 4 Carbon (High)',
          sampledAt: '2020-01-01T00:00:00Z',
        },
      },
      groups: [
        {
          id: groupId,
          name: groupName,
          windows: {
            '5h': { available: true, remaining: remaining5h, resetAt: new Date(Date.now() + 3600e3).toISOString() },
            weekly: { available: true, remaining: remainingWk, resetAt: new Date(Date.now() + 3 * 86400e3).toISOString() },
          },
        },
      ],
    }),
  };

  const prevDoc = globalThis.document;
  delete globalThis.document;
  const bridge = bridgeMod.mountPulseVialBridge({
    win: env.win,
    doc: env.doc,
    storage: env.storage,
    vialCore,
    autoPoll: false,
    allowMultiple: true,
  });

  try {
    // 1) auto + navigator.language='vi-VN' resolves cleanly to Vietnamese (index 0)
    env.doc.documentElement.setAttribute('data-ag-cs-lang', 'auto');
    await bridge.sync();

    const toggleBtn = sr.querySelector('[data-ag-pulse-vial-toggle="1"]');
    const cmpBtn = sr.querySelector('[data-ag-pulse-compact="1"]');
    const paceBadge = sr.querySelector('[data-ag-pulse-pace="1"]');
    const qLabels = [...sr.querySelectorAll('.pv-qlbl')].map((n) => n.textContent);
    const taskSplit = sr.querySelector('[data-ag-pulse-qtask="1"]');
    const segs = sr.querySelectorAll('[data-layer-slice]');
    const telReadout = sr.querySelector('[data-ag-pulse-telemetry="1"]');

    assert.equal(toggleBtn.textContent, 'Vial');
    assert.equal(cmpBtn.getAttribute('title'), 'Chèn /compact');
    assert.equal(paceBadge.textContent, 'Dồi dào');
    assert.deepEqual(qLabels, ['Khung 5h', 'Hằng tuần']);
    assert.match(taskSplit.textContent, /Chính .* Swarm\/Sub\(2\)/);

    const expectedSlices = [/Hệ thống & quy tắc/, /Tin nhắn/, /Đầu ra công cụ/];
    const renderedTexts = [toggleBtn.textContent, cmpBtn.getAttribute('title'), paceBadge.textContent, ...qLabels, taskSplit.textContent];
    for (let i = 0; i < 3; i++) {
      segs[i].dispatchEvent({ type: 'pointerenter' });
      assert.match(telReadout.textContent, expectedSlices[i]);
      renderedTexts.push(telReadout.textContent);
      segs[i].dispatchEvent({ type: 'pointerleave' });
    }

    // 2) Explicit vi-VN & tight/low quota badges + /compact click feedback + Bar mode label
    env.doc.documentElement.setAttribute('data-ag-cs-lang', 'vi-VN');
    remaining5h = 0.25;
    await bridge.sync();
    assert.equal(paceBadge.textContent, 'Còn ít');
    renderedTexts.push(paceBadge.textContent);

    remaining5h = 0.10;
    await bridge.sync();
    assert.equal(paceBadge.textContent, 'Quota thấp');
    renderedTexts.push(paceBadge.textContent);

    cmpBtn.dispatchEvent({ type: 'click' });
    assert.equal(cmpBtn.textContent, '✓ Đã chèn');
    renderedTexts.push(cmpBtn.textContent);

    toggleBtn.dispatchEvent({ type: 'click' });
    assert.equal(toggleBtn.textContent, 'Thanh');
    renderedTexts.push(toggleBtn.textContent);

    for (const txt of renderedTexts) {
      assert.equal(CJK_RE.test(txt), false, `Vietnamese UI leaked CJK: "${txt}"`);
      assert.equal(FORBIDDEN_RE.test(txt), false, `Vietnamese UI leaked forbidden term: "${txt}"`);
    }
  } finally {
    bridge.destroy();
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('BTW focus transfers the live vial and retains the main pane snapshot until teardown', async () => {
  const { win, doc, cascadeWrap, getPulseHost, buildPulseStatusBar } = createPulseMockEnv();
  const main = getPulseHost();
  const panel = doc.createElement('section');
  panel.setAttribute('data-testid', 'side-question-panel');
  const editor = doc.createElement('textarea');
  const side = buildPulseStatusBar();
  side.removeAttribute('id');
  side.setAttribute('data-ag-prism-pulse-bar', 'true');
  panel.appendChild(editor);
  panel.appendChild(side);
  cascadeWrap.appendChild(panel);
  const skin = host => host.shadowRoot.querySelector('style[data-pv-static="1"]');
  const inst = bridgeMod.mountPulseVialBridge({ win, doc, autoPoll: false });
  try {
    await inst.sync();
    win.__agPulseExternalBridge({ event: 'render', host: main, data: { speed: { context: { usedFraction: .81 } } } });
    doc.dispatchDocEvent({ type: 'focusin', target: editor });
    await inst.sync();
    assert.ok(inst.getActiveHost() === side, 'editor focus must select the BTW host');
    assert.match(skin(main).textContent, /--capsule-fill:81\.0%/);
    assert.match(skin(main).textContent, /--capsule-tint:#f59e0b/);
    assert.ok(!main.shadowRoot.querySelector('canvas'));
    assert.ok(side.shadowRoot.querySelector('canvas'));
    assert.ok(!skin(side));

    main.setAttribute('data-pulse-theme', 'light');
    doc.documentElement.setAttribute('data-ag-cs-accent', 'iris');
    win.__agPulseExternalBridge({ event: 'render', host: main, data: { speed: { context: { usedFraction: .72 } } } });
    assert.match(skin(main).textContent, /--capsule-tint:#7c3aed/);
    assert.match(skin(main).textContent, /--capsule-fill:72\.0%/);

    doc.dispatchDocEvent({ type: 'pointerdown', target: main });
    await inst.sync();
    assert.ok(inst.getActiveHost() === main);
    assert.ok(!skin(main));
    assert.ok(main.shadowRoot.querySelector('canvas'));
    assert.ok(skin(side));

    doc.documentElement.setAttribute('data-ag-cs-telemetry', 'off');
    await inst.sync();
    assert.ok(!skin(side));
    assert.ok(!main.shadowRoot.querySelector('canvas'));
    assert.equal(win.getPendingRafCount(), 0);
  } finally {
    inst.destroy();
  }
});

test('Vial clears cached quotas when a different account returns an empty snapshot', async () => {
  const env = createPulseMockEnv();
  let snap = { quotaContext: 'first', groups: [{ id: 'gemini' }] };
  env.win.agPulseHost = { getMetrics: async () => ({ groups: [{ id: 'local-account' }] }) };
  env.win.__agPrismMetricsBridge = { getMetrics: async () => snap };
  const bridge = bridgeMod.mountPulseVialBridge({ win: env.win, doc: env.doc, autoPoll: false, allowMultiple: true });
  try {
    assert.equal((await bridge.sync()).quotaGroups, 1);
    const cache = env.win.__agPrismMetricsLast;
    assert.equal(cache.quotaContext, 'first');
    cache.set('another-conversation', { snap });
    snap = { quotaContext: 'second', groups: [] };
    assert.equal((await bridge.sync()).quotaGroups, 0);
    assert.equal(cache.has('another-conversation'), false);
    assert.equal(cache.quotaContext, 'second');
  } finally { bridge.destroy(); }
});

test('PR #219 hardening: missing __agPrismCapsuleSkin fallback, shadowRoot/querySelector guards, and teardown cleanup', async () => {
  // 1) pulse-vial-bridge works safely when __agPrismCapsuleSkin is missing or empty
  const vm = await import('node:vm');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const pvbSrc = fs.readFileSync(path.join(process.cwd(), 'pulse-vial-bridge.js'), 'utf8');
  const env = createPulseMockEnv();
  env.win.__agPrismCapsuleSkin = undefined;
  const ctx = {
    globalThis: env.win,
    window: env.win,
    document: env.doc,
    setTimeout,
    clearTimeout,
    Promise,
    Date,
    Math,
    Number,
    Map,
    Proxy,
    Event: env.win.Event,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(pvbSrc, ctx);
  assert.equal(typeof ctx.__agCsPulseVialBridge?.mountPulseVialBridge, 'function');
  const noSkinBridge = ctx.__agCsPulseVialBridge.mountPulseVialBridge({ win: env.win, doc: env.doc, autoPoll: false, allowMultiple: true });
  try {
    const dbg = await noSkinBridge.sync();
    assert.equal(dbg.attached, true);
  } finally {
    noSkinBridge.destroy();
  }

  // 2) capsule-skin guards null shadowRoot and supports querySelector fallback without getElementById
  const skinMod = require('../vendor/pulse-dashboard/capsule-skin.js');
  const { doc } = createPulseMockEnv();
  const skins = skinMod.createStaticSkins(doc, () => 'obsidian', () => 'follow');
  skins.paint(null, 0.5);
  skins.paint({ shadowRoot: null }, 0.5);
  const fakeHost = doc.createElement('div');
  fakeHost.setAttribute('id', 'ag-prism-pulse-bar');
  const children = [];
  const pctNode = { textContent: '42%' };
  fakeHost.shadowRoot = {
    querySelector: (sel) => (sel === '#context-percent' ? pctNode : null),
    appendChild: (el) => { children.push(el); return el; },
  };
  skins.paint(fakeHost);
  assert.equal(children.length, 1);
  assert.equal(children[0].getAttribute('data-pv-static'), '1');
  assert.match(children[0].textContent, /--capsule-fill:42\.0%/);

  // 3) channel-teardowns TELEMETRY_REMOVE_EXPRESSION removes residual style[data-pv-static="1"] inside shadowRoots
  const teardowns = require('../src/channels/channel-teardowns.cjs');
  const tdEnv = createPulseMockEnv();
  const host = tdEnv.getPulseHost();
  const residualStyle = tdEnv.doc.createElement('style');
  residualStyle.setAttribute('data-pv-static', '1');
  host.shadowRoot.appendChild(residualStyle);
  const docResidual = tdEnv.doc.createElement('style');
  docResidual.setAttribute('data-pv-static', '1');
  tdEnv.doc.body.appendChild(docResidual);
  assert.ok(host.shadowRoot.querySelector('style[data-pv-static="1"]'));
  assert.ok(tdEnv.doc.querySelector('style[data-pv-static="1"]'));
  vm.runInNewContext(teardowns.TELEMETRY_REMOVE_EXPRESSION, { window: tdEnv.win, globalThis: tdEnv.win, document: tdEnv.doc });
  assert.equal(host.shadowRoot.querySelector('style[data-pv-static="1"]'), null);
  assert.equal(tdEnv.doc.querySelector('style[data-pv-static="1"]'), null);
});

test('P2-22 regressions: pulse-vial-bridge quota tab listeners flush on re-render (0 unbounded growth) & out-of-order __agPrismMetricsResolve restores cleanly', async () => {
  const env = createPulseMockEnv();
  const origResolve = () => 'original';
  env.win.__agPrismMetricsResolve = origResolve;
  const pendingCalls = [];
  env.win.__agPrismMetricsCall = (raw) => {
    pendingCalls.push(JSON.parse(raw));
  };
  // Disable agPulseHost so bridge uses __agPrismMetricsCall/__agPrismMetricsResolve directly
  delete env.win.agPulseHost;

  const nowMs = Date.now();
  // Track click listener registrations/removals across created buttons (verifies o3 flushes .pv-qtab listeners)
  let totalButtonClicksAdded = 0;
  let totalButtonClicksRemoved = 0;
  let activeButtonClickListeners = 0;
  const origCreateEl = env.doc.createElement.bind(env.doc);
  env.doc.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (String(tag).toLowerCase() === 'button') {
      const origAdd = el.addEventListener.bind(el);
      const origRem = el.removeEventListener.bind(el);
      el.addEventListener = (t, fn, opts) => {
        if (t === 'click') {
          totalButtonClicksAdded += 1;
          activeButtonClickListeners += 1;
        }
        return origAdd(t, fn, opts);
      };
      el.removeEventListener = (t, fn, opts) => {
        if (t === 'click') {
          totalButtonClicksRemoved += 1;
          activeButtonClickListeners = Math.max(0, activeButtonClickListeners - 1);
        }
        return origRem(t, fn, opts);
      };
    }
    return el;
  };

  const makeSnap = (frac, idx = 0) => ({
    quotaContext: `acct-${idx % 2}`,
    groups: [
      {
        id: 'gemini',
        name: 'Gemini',
        windows: {
          '5h': { available: true, id: 'gemini-5h', remaining: frac, resetAt: new Date(nowMs + 3600000).toISOString() },
        },
      },
      {
        id: 'claude',
        name: 'Claude',
        windows: {
          '5h': { available: true, id: 'claude-5h', remaining: 0.6, resetAt: new Date(nowMs + 7200000).toISOString() },
        },
      },
    ],
    speed: { context: { usedFraction: 0.4, usedTokens: 40000, maxTokens: 100000, model: 'Gemini' } },
    sig: `sig-${frac}-${idx}`,
  });

  const bridge = bridgeMod.mountPulseVialBridge({ win: env.win, doc: env.doc, autoPoll: false, allowMultiple: true });
  try {
    // 1) Out-of-order concurrent metrics requests (id2 resolves BEFORE id1) must both complete and restore origResolve
    const p1 = bridge.sync();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(pendingCalls.length >= 1, 'Expected at least 1 __agPrismMetricsCall');
    const req1 = pendingCalls[0];
    // Switch cascadeId on a second concurrent bridge sharing env.win so inflight keys differ (true overlapping IDs)
    const env2 = createPulseMockEnv({ cascadeId: '22222222-2222-4333-8444-555555555555' });
    const bridge2 = bridgeMod.mountPulseVialBridge({ win: env.win, doc: env2.doc, autoPoll: false, allowMultiple: true });
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(pendingCalls.length >= 2, 'Expected 2nd concurrent __agPrismMetricsCall with distinct cascadeId');
    const req2 = pendingCalls[pendingCalls.length - 1];
    assert.notEqual(req2.id, req1.id, 'Concurrent metrics calls must allocate distinct request IDs');

    // Resolve req2 BEFORE req1 (out-of-order!)
    env.win.__agPrismMetricsResolve(req2.id, makeSnap(0.75, 1));
    env.win.__agPrismMetricsResolve(req1.id, makeSnap(0.8, 2));
    await p1;
    bridge2.destroy();
    assert.equal(
      env.win.__agPrismMetricsResolve,
      origResolve,
      'Out-of-order resolution must cleanly restore original window.__agPrismMetricsResolve with 0 wrapper leak'
    );

    // 2) Repeated quota re-renders genuinely render 2 .pv-qtab buttons and flush previous listeners (0 unbounded growth)
    const sr = env.getPulseHost().shadowRoot;
    assert.equal(sr.querySelectorAll('[data-ag-pulse-qgroup]').length, 2, 'Must render 2 quota group tabs');
    for (let i = 0; i < 12; i += 1) {
      const sp = bridge.sync();
      await new Promise((r) => setTimeout(r, 5));
      const latest = pendingCalls[pendingCalls.length - 1];
      if (latest && typeof env.win.__agPrismMetricsResolve === 'function') {
        env.win.__agPrismMetricsResolve(latest.id, makeSnap(0.5 + (i % 4) * 0.1, i + 3));
      }
      await sp;
    }
    assert.ok(
      totalButtonClicksAdded >= 24,
      `Expected >=24 quota tab click registrations across 12 re-renders (got ${totalButtonClicksAdded})`
    );
    assert.ok(
      totalButtonClicksRemoved >= 20,
      `Expected stale quota tab click listeners to be removed on re-render (removed=${totalButtonClicksRemoved}, added=${totalButtonClicksAdded})`
    );
    assert.ok(
      activeButtonClickListeners <= 6,
      `Quota tab click listeners must stay bounded after 12 re-renders (got ${activeButtonClickListeners})`
    );
  } finally {
    bridge.destroy();
  }
  assert.equal(activeButtonClickListeners, 0, 'destroy() must remove all button click listeners');
  assert.equal(env.win.__agPrismMetricsResolve, origResolve, 'destroy() must leave original __agPrismMetricsResolve intact');
});
