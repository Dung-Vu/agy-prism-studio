import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  ALLOWED_SUGGESTER_ACTIONS,
  PromptSuggesterService,
  curateChatModelList,
  detectConversationLang,
  parseSingleSuggestion,
  sanitizeConversationTurns,
  sanitizeSuggesterConfig,
} from '../vendor/prompt-suggester/suggester-service.mjs';
import {
  AiProfileStore,
  createAiProfileStore,
  buildNoThinkingParams,
  isKeylessAllowedEndpoint,
  redactSecrets,
  normalizeBaseUrl,
  validateUpstreamUrl,
  maskApiKey,
  sameUrlOrigin,
  extractMessageContentText,
} from '../vendor/prompt-suggester/ai-profile-store.mjs';
import {
  PrismDaemon,
  SUGGESTER_BINDING,
} from '../sidecars/daemon/main.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const cdp = require(path.join(ROOT_DIR, 'cdp.js'));

const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;

// Lightweight FakeDOM factory supporting tag/attribute/compound selectors, capture/bubble events, and optional observer/listener probes
function createFakeSuggesterDom(opts = {}) {
  const {
    lang = 'zh-CN',
    withMutationObserverSpy = false,
    withComposer = true,
  } = opts;

  class FakeElement {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.isConnected = true;
      this._text = '';
      const styleMap = new Map();
      this.style = {
        display: '',
        visibility: '',
        opacity: '',
        setProperty: (k, v) => styleMap.set(k, String(v)),
        getPropertyValue: (k) => styleMap.get(k) || '',
        removeProperty: (k) => styleMap.delete(k),
      };
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get lastElementChild() {
      for (let i = this.childNodes.length - 1; i >= 0; i--) {
        if (this.childNodes[i].nodeType === 1) return this.childNodes[i];
      }
      return null;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? this.parentNode.childNodes[idx + 1] || null : null;
    }
    get textContent() {
      if (this.childNodes.length === 0) return this._text;
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
    }
    set textContent(v) {
      this.childNodes = [];
      this._text = String(v ?? '');
    }
    setAttribute(k, v) {
      const val = String(v);
      this.attributes.set(k, val);
      if (k === 'id') this.id = val;
      if (k === 'class') this.className = val;
    }
    getAttribute(k) {
      if (k === 'id' && this.id) return this.id;
      if (k === 'class' && this.className) return this.className;
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    hasAttribute(k) {
      return this.attributes.has(k);
    }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === 'id') this.id = '';
      if (k === 'class') this.className = '';
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      child.isConnected = true;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
        child.isConnected = false;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    matches(sel) {
      return sel.split(',').some((raw) => {
        const s = raw.trim();
        if (!s) return false;
        if (s.startsWith('#') && !s.includes(' ') && !s.includes('[')) return this.id === s.slice(1);
        if (s.startsWith('.') && !s.includes(' ') && !s.includes('[')) {
          return this.className.split(/\s+/).includes(s.slice(1));
        }
        const tagAttrEq = /^([a-zA-Z0-9_-]+)\[([^=\]]+)="([^"]*)"\]$/.exec(s);
        if (tagAttrEq) {
          return this.tagName === tagAttrEq[1].toUpperCase() && this.getAttribute(tagAttrEq[2]) === tagAttrEq[3];
        }
        const tagAttrHas = /^([a-zA-Z0-9_-]+)\[([^=\]]+)\]$/.exec(s);
        if (tagAttrHas) {
          return this.tagName === tagAttrHas[1].toUpperCase() && this.hasAttribute(tagAttrHas[2]);
        }
        const attrEq = /^\[([^=\]]+)="([^"]*)"\]$/.exec(s);
        if (attrEq) return this.getAttribute(attrEq[1]) === attrEq[2];
        const attrHas = /^\[([^=\]]+)\]$/.exec(s);
        if (attrHas) return this.hasAttribute(attrHas[1]);
        const attrPrefixAndEq = /^\[([a-zA-Z0-9_-]+)\^="([^"]*)"\]\[([^=\]]+)="([^"]*)"\]$/.exec(s);
        if (attrPrefixAndEq) {
          const v = this.getAttribute(attrPrefixAndEq[1]) || '';
          return v.startsWith(attrPrefixAndEq[2]) && this.getAttribute(attrPrefixAndEq[3]) === attrPrefixAndEq[4];
        }
        const compoundCls = /^\.([\w-]+)\s+\.([\w-]+)$/.exec(s);
        if (compoundCls) {
          return (
            this.className.split(/\s+/).includes(compoundCls[2]) &&
            Boolean(this.parentElement?.closest(`.${compoundCls[1]}`))
          );
        }
        const compound = /^\.([\w-]+)\s+\[([^=\]]+)="([^"]*)"\]$/.exec(s);
        if (compound) {
          return (
            this.getAttribute(compound[2]) === compound[3] &&
            Boolean(this.closest(`.${compound[1]}`))
          );
        }
        return this.tagName === s.toUpperCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (c.matches(sel)) out.push(c);
            visit(c);
          }
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    addEventListener(type, fn, optsArg) {
      const cap = Boolean(typeof optsArg === 'object' ? optsArg?.capture : optsArg);
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push({ fn, cap });
    }
    removeEventListener(type, fn, optsArg) {
      const cap = Boolean(typeof optsArg === 'object' ? optsArg?.capture : optsArg);
      const arr = this.listeners.get(type);
      if (!arr) return;
      this.listeners.set(
        type,
        arr.filter((x) => !(x.fn === fn && x.cap === cap))
      );
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      const chain = [];
      let cur = this;
      while (cur) {
        chain.unshift(cur);
        cur = cur.parentNode || (cur !== this.ownerDocument ? this.ownerDocument : null);
      }
      for (const node of chain) {
        const list = node.listeners?.get(ev.type) || [];
        for (const item of [...list]) {
          if (item.cap) {
            item.fn(ev);
            if (ev._immediateStopped) return !ev.defaultPrevented;
          }
        }
        if (ev._stopped) return !ev.defaultPrevented;
      }
      for (let i = chain.length - 1; i >= 0; i--) {
        const list = chain[i].listeners?.get(ev.type) || [];
        for (const item of [...list]) {
          if (!item.cap) {
            item.fn(ev);
            if (ev._immediateStopped) return !ev.defaultPrevented;
          }
        }
        if (ev._stopped) return !ev.defaultPrevented;
      }
      return !ev.defaultPrevented;
    }
    focus() {
      this.ownerDocument.activeElement = this;
    }
  }

  let execCommandCount = 0;
  let lexicalDispatchCount = 0;
  let insertedBuffer = '';
  let lexicalEl = null;

  const docListenerStats = {
    captureAdded: 0,
    captureRemoved: 0,
    get activeCaptureCount() {
      let n = 0;
      for (const arr of fakeDoc.listeners.values()) {
        for (const item of arr) {
          if (item.cap) n += 1;
        }
      }
      return n;
    },
  };

  const fakeDoc = {
    nodeType: 9,
    readyState: 'complete',
    listeners: new Map(),
    activeElement: null,
    execCommand(cmd, _ui, val) {
      if (cmd === 'insertText' && lexicalEl) {
        execCommandCount += 1;
        Promise.resolve().then(() => {
          insertedBuffer += val;
          lexicalEl.__lexicalTextContent = insertedBuffer;
          lexicalEl.textContent = insertedBuffer;
        });
        return true;
      }
      return false;
    },
    createElement(tag) {
      return new FakeElement(tag, fakeDoc);
    },
    createElementNS(_ns, tag) {
      return new FakeElement(tag, fakeDoc);
    },
    createTextNode(v) {
      return { nodeType: 3, nodeValue: String(v) };
    },
    addEventListener(type, fn, optsArg) {
      const cap = Boolean(typeof optsArg === 'object' ? optsArg?.capture : optsArg);
      if (cap) docListenerStats.captureAdded += 1;
      return FakeElement.prototype.addEventListener.call(this, type, fn, optsArg);
    },
    removeEventListener(type, fn, optsArg) {
      const cap = Boolean(typeof optsArg === 'object' ? optsArg?.capture : optsArg);
      if (cap) docListenerStats.captureRemoved += 1;
      return FakeElement.prototype.removeEventListener.call(this, type, fn, optsArg);
    },
    getElementById(id) {
      if (fakeDoc.documentElement.id === id) return fakeDoc.documentElement;
      return fakeDoc.documentElement.querySelector(`#${id}`);
    },
    querySelector(sel) {
      if (fakeDoc.documentElement.matches(sel)) return fakeDoc.documentElement;
      return fakeDoc.documentElement.querySelector(sel);
    },
    querySelectorAll(sel) {
      const out = [];
      if (fakeDoc.documentElement.matches(sel)) out.push(fakeDoc.documentElement);
      return out.concat(fakeDoc.documentElement.querySelectorAll(sel));
    },
  };

  fakeDoc.documentElement = new FakeElement('html', fakeDoc);
  if (lang) fakeDoc.documentElement.setAttribute('data-ag-cs-lang', lang);
  fakeDoc.head = new FakeElement('head', fakeDoc);
  fakeDoc.body = new FakeElement('body', fakeDoc);
  fakeDoc.documentElement.appendChild(fakeDoc.head);
  fakeDoc.documentElement.appendChild(fakeDoc.body);

  let convView = null;
  let composer = null;
  let caretHost = null;
  let footer = null;
  let sgSlot = null;

  if (withComposer) {
    convView = fakeDoc.createElement('div');
    convView.setAttribute('data-testid', 'conversation-view');
    convView.setAttribute('data-cascade-id', 'cascade-a');
    const uMsg = fakeDoc.createElement('div');
    uMsg.setAttribute('data-testid', 'user-message-content');
    uMsg.appendChild(fakeDoc.createTextNode('Xác minh hiệu quả chuyển đổi 4060'));
    convView.appendChild(uMsg);
    fakeDoc.body.appendChild(convView);

    composer = fakeDoc.createElement('div');
    composer.className = 'surface-composer';
    caretHost = fakeDoc.createElement('div');
    caretHost.setAttribute('data-ag-cs-caret-host', '1');
    lexicalEl = fakeDoc.createElement('div');
    lexicalEl.setAttribute('contenteditable', 'true');
    lexicalEl.setAttribute('data-lexical-editor', 'true');
    lexicalEl.__lexicalTextContent = '';
    const ctrlCmd = { type: 'CONTROLLED_TEXT_INSERTION_COMMAND' };
    lexicalEl.__lexicalEditor = {
      _commands: new Map([[ctrlCmd, true]]),
      focus() {
        lexicalEl.focus();
      },
      dispatchCommand(cmd, payload) {
        if (cmd === ctrlCmd) {
          lexicalDispatchCount += 1;
          Promise.resolve().then(() => {
            insertedBuffer += payload;
            lexicalEl.__lexicalTextContent = insertedBuffer;
            lexicalEl.textContent = insertedBuffer;
          });
          return true;
        }
        return false;
      },
    };
    const placeholder = fakeDoc.createElement('p');
    placeholder.setAttribute('data-ag-cs-placeholder', 'Mô tả tác vụ hoặc đặt câu hỏi');
    caretHost.appendChild(lexicalEl);
    caretHost.appendChild(placeholder);

    footer = fakeDoc.createElement('div');
    footer.className = 'agy-composer-footer';
    composer.appendChild(caretHost);
    composer.appendChild(footer);
    fakeDoc.body.appendChild(composer);
  }

  sgSlot = fakeDoc.createElement('div');
  sgSlot.setAttribute('data-testid', 'prism-suggester-slot');
  sgSlot.hidden = true;
  sgSlot.style.display = 'none';
  fakeDoc.body.appendChild(sgSlot);

  const observerStats = {
    created: 0,
    observed: 0,
    disconnected: 0,
    active: 0,
  };

  class FakeMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._observing = false;
      observerStats.created += 1;
    }
    observe() {
      if (!this._observing) {
        this._observing = true;
        observerStats.observed += 1;
        observerStats.active += 1;
      }
    }
    disconnect() {
      if (this._observing) {
        this._observing = false;
        observerStats.disconnected += 1;
        observerStats.active = Math.max(0, observerStats.active - 1);
      }
    }
  }

  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.defaultPrevented = false;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
    stopPropagation() {
      this._stopped = true;
    }
    stopImmediatePropagation() {
      this._immediateStopped = true;
      this._stopped = true;
    }
  }

  let fakeNow = 1_000_000;
  const fakeWin = {
    document: fakeDoc,
    Date: { now: () => fakeNow },
    location: { href: 'vscode-file://vscode-app/workbench.html' },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    Event: FakeEvent,
    ...(withMutationObserverSpy ? { MutationObserver: FakeMutationObserver } : {}),
  };
  fakeWin.window = fakeWin;
  fakeWin.self = fakeWin;
  fakeWin.top = fakeWin;
  fakeDoc.defaultView = fakeWin;

  return {
    FakeElement,
    fakeDoc,
    fakeWin,
    convView,
    composer,
    caretHost,
    lexicalEl,
    footer,
    sgSlot,
    observerStats,
    docListenerStats,
    getNow: () => fakeNow,
    advanceNow: (ms) => {
      fakeNow += ms;
    },
    getCounts: () => ({ execCommandCount, lexicalDispatchCount, insertedBuffer }),
    resetInserted: () => {
      insertedBuffer = '';
      if (lexicalEl) {
        lexicalEl.__lexicalTextContent = '';
        lexicalEl.textContent = '';
      }
    },
  };
}

test('Channel 1 stays strictly < 550,000 B and Channel 11 suggester sources obey 0 innerHTML, 0 :has(), pure ASCII CSS, and 0 brand name-dropping', () => {
  const ch1 = cdp.buildInjectExpression();
  const ch1Bytes = Buffer.byteLength(ch1, 'utf8');
  assert.ok(ch1Bytes < 550000, `Expected Channel 1 < 550,000 B, got ${ch1Bytes} B`);

  const ch11 = cdp.buildSuggesterExpression();
  assert.ok(ch11.length > 1000, 'Expected non-empty Channel 11 expression');
  new vm.Script(ch11);
  new vm.Script(cdp.SUGGESTER_REMOVE_EXPRESSION);

  for (const rel of [
    'vendor/prompt-suggester/suggester-client.js',
    'vendor/prompt-suggester/suggester-settings-ui.js',
    'vendor/prompt-suggester/suggester-service.mjs',
  ]) {
    const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    const codeOnly = src.replace(/\/\/.*$/gm, '');
    assert.equal(/\binnerHTML\b/.test(codeOnly), false, `${rel} must not use innerHTML`);
    assert.equal(/:has\s*\(/.test(codeOnly), false, `${rel} must not use :has() selectors`);
    assert.equal(/t3\s*code/i.test(src), false, `${rel} must not expose third-party product names`);
    assert.equal(/Channel\s+8/i.test(src), false, `${rel} must use Channel 11 instead of legacy Channel 8`);
  }

  const clientSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'vendor', 'prompt-suggester', 'suggester-client.js'),
    'utf8'
  );
  const cssBlockMatch = clientSrc.match(/const SUGGESTER_CSS = \[([\s\S]*?)\]\.join/);
  assert.ok(cssBlockMatch, 'Expected SUGGESTER_CSS block');
  assert.equal(/[^\x00-\x7F]/.test(cssBlockMatch[1]), false, 'SUGGESTER_CSS must be pure ASCII');

  // Verify daemon SUGGESTER_ALLOWED_ACTIONS matches ALLOWED_SUGGESTER_ACTIONS 1:1
  const daemonSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'daemon', 'constants.mjs'), 'utf8');
  const allowMatch = daemonSrc.match(/const SUGGESTER_ALLOWED_ACTIONS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(allowMatch, 'Expected SUGGESTER_ALLOWED_ACTIONS in src/daemon/constants.mjs');
  const daemonActions = Array.from(allowMatch[1].matchAll(/'([^']+)'/g), (m) => m[1]).sort();
  assert.deepEqual(daemonActions, Array.from(ALLOWED_SUGGESTER_ACTIONS).sort());

  // Verify settings-panel.js mounts prism-suggester-slot in the Beta group and Channel 9 includes the __prismMountSg fallback
  const panelSrc = fs.readFileSync(path.join(ROOT_DIR, 'settings-panel.js'), 'utf8');
  assert.ok(
    /if\s*\(grp\.id\s*===\s*'beta'\)\s*\{\s*sgSlot\s*=/.test(panelSrc),
    'prism-suggester-slot must be mounted inside the Beta settings group'
  );
  const ch9 = cdp.buildSettingsChannelExpression();
  assert.ok(ch9.includes('__prismMountSg'), 'Channel 9 buildSettingsChannelExpression must call __prismMountSg fallback');
});

test('Fail-Closed: sanitizeSuggesterConfig({}) and empty/corrupt disk config strictly default to enabled: false', async () => {
  assert.equal(sanitizeSuggesterConfig({}).enabled, false, 'Empty object must default to enabled: false');
  assert.equal(sanitizeSuggesterConfig(null).enabled, false, 'Null input must default to enabled: false');
  assert.equal(
    sanitizeSuggesterConfig({ ttlMinutes: 20, activeProfileId: 'p1' }).enabled,
    false,
    'Config omitting enabled must NEVER fail-open to enabled: true'
  );
  assert.equal(sanitizeSuggesterConfig({ enabled: true }).enabled, true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-sg-failclosed-'));
  try {
    const cfgPath = path.join(tmpDir, 'agy-prism-studio-suggester.json');
    let upstreamCalls = 0;
    const mockTr = {
      loadStore: () => ({ activeProfileId: 'p1', profiles: [{ id: 'p1', name: 'P1', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test1234567890' }] }),
      _resolveEffectiveCredentials: () => ({ baseUrl: 'https://api.openai.com/v1', baseUrlError: '', apiKey: 'sk-test1234567890', model: 'gpt-4o-mini' }),
      async _request() {
        upstreamCalls += 1;
        return { ok: true, status: 200, async text() { return '{}'; } };
      },
    };

    // Empty JSON object persisted on disk
    fs.writeFileSync(cfgPath, '{}', 'utf8');
    const svc1 = new PromptSuggesterService({ configDir: tmpDir, aiProfileStore: mockTr });
    assert.equal(svc1.loadConfig().enabled, false);
    const r1 = await svc1.handleAction('suggest', { turns: [{ role: 'assistant', text: 'Done.' }], lang: 'en' });
    assert.equal(r1.ok, false);
    assert.equal(r1.reason, 'disabled');
    assert.equal(upstreamCalls, 0);

    // Corrupted JSON persisted on disk
    fs.writeFileSync(cfgPath, '{corrupted json', 'utf8');
    const svc2 = new PromptSuggesterService({ configDir: tmpDir, aiProfileStore: mockTr });
    assert.equal(svc2.loadConfig().enabled, false);
    const r2 = await svc2.handleAction('suggest', { turns: [{ role: 'assistant', text: 'Done.' }], lang: 'en' });
    assert.equal(r2.ok, false);
    assert.equal(r2.reason, 'disabled');
    assert.equal(upstreamCalls, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PromptSuggesterService shares profiles bidirectionally while keeping independent activeProfileId, supports fetch-models, and redacts secrets across all profiles', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-sg-svc-'));
  try {
    // 1) Beta feature defaults strictly to disabled (enabled: false -> 0 unexpected API requests)
    const unconfSvc = new PromptSuggesterService({
      configDir: tmpDir,
      aiProfileStore: {
        loadStore: () => ({ activeProfileId: 'empty', profiles: [{ id: 'empty', name: 'Default' }] }),
        _resolveEffectiveCredentials: () => ({
          baseUrl: 'https://api.openai.com/v1',
          baseUrlError: '',
          apiKey: '',
          model: '',
        }),
      },
    });
    assert.equal(unconfSvc.loadConfig().enabled, false, 'Beta feature must default to enabled: false');
    const disabledByDefaultRes = await unconfSvc.handleAction('suggest', {
      turns: [{ role: 'assistant', text: 'Bạn có muốn tiếp tục không?' }],
      lang: 'vi',
    });
    assert.equal(disabledByDefaultRes.ok, false);
    assert.equal(disabledByDefaultRes.reason, 'disabled');

    // 1b) Enabled without configured credentials -> returns ai-not-configured
    unconfSvc.saveConfig({ enabled: true });
    const unconfRes = await unconfSvc.handleAction('suggest', {
      turns: [{ role: 'assistant', text: 'Bạn có muốn tiếp tục không?' }],
      lang: 'vi',
    });
    assert.equal(unconfRes.ok, false);
    assert.equal(unconfRes.reason, 'ai-not-configured');
    assert.equal(unconfRes.suggestion, undefined);

    // 2) Shared credential pool: multi-profile secret redaction + independent model ID persistence
    let upstreamCalls = 0;
    let lastBody = null;
    const sharedStore = {
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Gemini AI Studio',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
          model: 'gemini-flash-lite-latest',
          apiKey: 'AIzaSySecretTestKey1234567890',
        },
        {
          id: 'p2',
          name: 'Custom Relay',
          baseUrl: 'https://relay.example.com/v1',
          model: 'custom-fast',
          apiKey: 'custom-nonstandard-token-987654321',
        },
      ],
    };

    const mockTranslator = {
      loadStore: () => sharedStore,
      getSanitizedConfig: () => ({
        ok: true,
        activeProfileId: sharedStore.activeProfileId,
        profiles: sharedStore.profiles.map((p) => ({
          id: p.id,
          name: p.name,
          baseUrl: p.baseUrl,
          model: p.model,
          hasApiKey: Boolean(p.apiKey),
          maskedKey: p.apiKey ? '••••' : '',
        })),
      }),
      saveConfig(input = {}) {
        const prevMap = new Map(sharedStore.profiles.map((p) => [p.id, p]));
        sharedStore.activeProfileId = input.activeProfileId || sharedStore.activeProfileId;
        sharedStore.profiles = input.profiles.map((p) => ({
          id: p.id,
          name: p.name,
          baseUrl: p.baseUrl,
          model: p.model,
          apiKey: p.apiKey || (p.keepExistingKey ? prevMap.get(p.id)?.apiKey || '' : ''),
        }));
        return { ok: true };
      },
      async fetchModels() {
        return { ok: true, count: 2, latencyMs: 12, models: ['gemini-3-flash-preview', 'gemini-flash-lite-latest'] };
      },
      _resolveEffectiveCredentials(input = {}) {
        const target = sharedStore.profiles.find((p) => p.id === (input.profileId || sharedStore.activeProfileId));
        if (target) {
          return {
            baseUrl: target.baseUrl,
            baseUrlError: '',
            apiKey: target.apiKey,
            model: input.model || target.model,
          };
        }
        return { baseUrl: 'https://api.openai.com/v1', baseUrlError: '', apiKey: '', model: '' };
      },
      async _request(_url, init) {
        upstreamCalls += 1;
        lastBody = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              choices: [
                {
                  message: {
                    content: 'Thử nghiệm 4060 cục bộ đã chạy xong, giúp tôi xem kết quả xem hướng này có đáng tiếp tục không?',
                  },
                },
              ],
            });
          },
        };
      },
    };

    const svc = new PromptSuggesterService({
      configDir: tmpDir,
      aiProfileStore: mockTranslator,
    });

    const saveRes = await svc.handleAction('save-config', {
      enabled: true,
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Gemini AI Studio',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
          model: 'gemini-3-flash-preview',
          apiKey: '',
          keepExistingKey: true,
        },
        {
          id: 'p2',
          name: 'Custom Relay',
          baseUrl: 'https://relay.example.com/v1',
          model: 'custom-fast',
          apiKey: '',
          keepExistingKey: true,
        },
      ],
    });
    assert.equal(saveRes.ok, true);
    assert.equal(
      sharedStore.profiles[0].model,
      'gemini-3-flash-preview',
      'Editing model in Suggester persists cleanly into shared AiProfileStore (P1 #13)'
    );
    assert.equal(saveRes.profiles[0].model, 'gemini-3-flash-preview');
    assert.equal(saveRes.backend.model, 'gemini-3-flash-preview');

    const modelsRes = await svc.handleAction('fetch-models', { profileId: 'p1' });
    assert.equal(modelsRes.ok, true);
    assert.deepEqual(modelsRes.models, ['gemini-3-flash-preview', 'gemini-flash-lite-latest']);

    const turns = [
      {
        role: 'user',
        text: 'Giúp tôi cấu hình key AIzaSySecretTestKey1234567890, sk-abcdef1234567890 và custom-nonstandard-token-987654321',
      },
      { role: 'assistant', text: 'Sau khi chạy xong, hãy gửi bảng so sánh L4/4060 và hai mốc thời gian cho tôi là đủ.' },
    ];

    const res1 = await svc.handleAction('suggest', { turns, lang: 'vi' });
    assert.equal(res1.ok, true);
    assert.equal(res1.engine, 'ai');
    assert.equal(res1.profileName, 'Gemini AI Studio');
    assert.equal(res1.suggestion, 'Thử nghiệm 4060 cục bộ đã chạy xong, giúp tôi xem kết quả xem hướng này có đáng tiếp tục không?');
    assert.equal(upstreamCalls, 1);

    assert.equal(lastBody.model, 'gemini-3-flash-preview');
    assert.equal(lastBody.reasoning_effort, 'low');
    assert.ok(lastBody.messages.length >= 3);

    const sentUserContent = JSON.stringify(lastBody.messages);
    assert.equal(sentUserContent.includes('AIzaSySecretTestKey1234567890'), false);
    assert.equal(sentUserContent.includes('sk-abcdef1234567890'), false);
    assert.equal(
      sentUserContent.includes('custom-nonstandard-token-987654321'),
      false,
      'All saved profile apiKeys (even non-active profiles) must be redacted from turns'
    );
    assert.ok(sentUserContent.includes('***REDACTED***'));

    const res2 = await svc.handleAction('suggest', { turns, lang: 'vi' });
    assert.equal(res2.ok, true);
    assert.equal(res2.cached, true);
    assert.equal(upstreamCalls, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ParseSingleSuggestion & detectConversationLang support vi + en cleanly without yue', () => {
  assert.equal(
    parseSingleSuggestion('Tuyệt vời! Hãy chạy giúp tôi bộ kiểm thử đơn vị nhé'),
    'Hãy chạy giúp tôi bộ kiểm thử đơn vị nhé'
  );
  assert.equal(
    parseSingleSuggestion('Awesome! Run the test suite next\nSecond unwanted line'),
    'Run the test suite next'
  );
  assert.equal(parseSingleSuggestion('[thêm dữ liệu thử nghiệm hoặc kết quả]'), '');
  assert.equal(
    parseSingleSuggestion('Để tôi đi kiểm tra xem cấu hình trong mục Beta đã gọn gàng hơn chưa.'),
    '',
    'Self-action monologue MUST be rejected — suggestions must be prompts for the AI'
  );
  assert.equal(
    detectConversationLang([{ role: 'user', text: 'Hãy chạy các bài kiểm thử đơn vị ngay bây giờ' }], 'en'),
    'vi',
    'Vietnamese message must detect vi cleanly'
  );
  assert.equal(
    detectConversationLang([{ role: 'user', text: 'Run the unit tests carefully' }], 'en'),
    'en',
    'English message must detect en cleanly'
  );
  assert.equal(
    detectConversationLang([{ role: 'user', text: '\u4f60\u8ba4\u4e3a\u54ea\u79cd\u6a21\u578b\u63d0\u4f9b\u65b9\u6848\u597d' }], 'zh-CN'),
    'en',
    'Retired zh-CN fallback must normalize cleanly to en'
  );
  assert.equal(
    detectConversationLang([{ role: 'user', text: '\u5481\u6a23\u505a\u5514\u597d\u610f\u601d\u554a\u55ba\u908a\u5ea6' }], 'yue'),
    'en',
    'Legacy yue must normalize to en and never be returned'
  );
  assert.equal(sanitizeConversationTurns([{ role: 'user', text: 'hello' }]).length, 1);

  const curated = curateChatModelList([
    'antigravity-preview-latest',
    'aqa',
    'deep-research-preview-04-2026',
    'gemini-2.5-computer-use-preview-10-2025',
    'gemini-2.5-pro',
    'gemini-2.5-flash-image',
    'gemini-2.5-flash-native-audio-latest',
    'gemini-2.5-flash-preview-tts',
    'gemini-3-flash-preview',
    'gemini-embedding-001',
    'lyria-3.5',
    'genie-4',
    'whisper-1',
    'dall-e-3',
  ]);
  assert.deepEqual(
    curated,
    ['gemini-3-flash-preview', 'gemini-2.5-pro'],
    'Non-chat models must be filtered out and fast models ranked first'
  );
  assert.deepEqual(
    curateChatModelList(['custom-local-embedding-only']),
    ['custom-local-embedding-only'],
    'Safety fallback: never return empty list when a custom endpoint only has non-standard names'
  );
});

test('Auto-only Ghost UI: zero ✨ button, fires strictly ONCE after reply completion, and zero double-insertion on Tab', async () => {
  const dom = createFakeSuggesterDom({ lang: 'zh-CN' });
  const { fakeDoc, fakeWin, convView, lexicalEl, footer, sgSlot } = dom;

  // Seed legacy sparkle button to verify automatic cleanup on startup
  const legacySparkle = fakeDoc.createElement('button');
  legacySparkle.setAttribute('data-testid', 'prism-suggest-trigger');
  footer.appendChild(legacySparkle);

  const waitForCondition = async (pred, timeoutMs = 2500, stepMs = 15) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (pred()) return true;
      await new Promise((r) => setTimeout(r, stepMs));
    }
    return pred();
  };

  let initConfigResolved = false;
  let suggestRpcCount = 0;
  const EXPECTED = 'Thử nghiệm 4060 cục bộ đã chạy xong, giúp tôi xem kết quả xem hướng này có đáng tiếp tục không?';
  const storedCfg = { enabled: true, ttlMinutes: 15 };
  fakeWin.__agPrismSuggestCall = (rawPayload) => {
    const msg = JSON.parse(rawPayload);
    setTimeout(() => {
      if (msg.action === 'get-config') {
        fakeWin.__agPrismSuggesterResolve(msg.id, {
          ok: true,
          config: storedCfg,
          backend: { aiReady: true, profileName: 'Gemini AI Studio', model: 'gemini-3-flash-preview' },
        });
        initConfigResolved = true;
      } else if (msg.action === 'suggest') {
        suggestRpcCount += 1;
        fakeWin.__agPrismSuggesterResolve(msg.id, {
          ok: true,
          engine: 'ai',
          suggestion: EXPECTED,
        });
      } else {
        fakeWin.__agPrismSuggesterResolve(msg.id, { ok: true });
      }
    }, 5);
  };

  const ctx = vm.createContext(fakeWin);
  const evalRes = vm.runInContext(cdp.buildSuggesterExpression(), ctx);
  assert.equal(evalRes.ok, true);
  await waitForCondition(() => initConfigResolved && Boolean(fakeDoc.querySelector('[data-testid="prism-suggester-card"]')), 2500);

  // 1) Zero sparkle button + complete settings card mount
  assert.equal(fakeDoc.querySelector('[data-testid="prism-suggest-trigger"]'), null);
  assert.equal(sgSlot.hidden, false, 'Settings slot must be unhidden when UI mounts');
  assert.equal(sgSlot.style.display, '', 'Settings slot display:none must be cleared');
  assert.ok(fakeDoc.querySelector('[data-testid="prism-suggester-card"]'), 'Settings card must be mounted');
  assert.ok(fakeDoc.querySelector('[data-testid="prism-sg-enable-off"]'), 'Off button must be mounted');
  assert.ok(fakeDoc.querySelector('[data-testid="prism-sg-ai-config"]'), 'Standard Thought-style AI config box must be mounted');
  assert.ok(fakeDoc.querySelector('[data-testid="prism-sg-fetch-models-btn"]'), 'Fetch models button must be mounted');
  assert.equal(suggestRpcCount, 0, 'Must NOT fire on static history load');

  // 2) Simulate main conversation running -> completed state transition
  const cancelBtn = fakeDoc.createElement('button');
  cancelBtn.setAttribute('data-testid', 'input-cancel-button');
  footer.appendChild(cancelBtn);
  fakeWin.__agPrismSuggester.checkAgentStateTransition();

  const aMsg = fakeDoc.createElement('div');
  aMsg.setAttribute('data-testid', 'planner-response-text');
  aMsg.appendChild(fakeDoc.createTextNode('Sau khi chạy xong chỉ cần gửi bảng đối chiếu cho tôi là đủ.'));
  convView.appendChild(aMsg);
  cancelBtn.remove();
  fakeWin.__agPrismSuggester.checkAgentStateTransition();

  await waitForCondition(() => suggestRpcCount >= 1 && Boolean(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]')), 2500);
  assert.equal(suggestRpcCount, 1, 'Must fire suggest RPC once after turn completion');

  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(suggestRpcCount, 1, 'Must NEVER fire twice for the same completed reply');

  const overlay = fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]');
  assert.ok(overlay);
  assert.equal(overlay.textContent, `${EXPECTED}\u21e5 Tab`, 'Overlay must only contain suggestion + ⇥ Tab');

  // 2b) Switch to idle historical conversation cascade-b -> hides immediately without RPC
  convView.setAttribute('data-cascade-id', 'cascade-b');
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  assert.equal(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'), null);
  await new Promise((r) => setTimeout(r, 820));
  assert.equal(suggestRpcCount, 1);

  // 2c) Switch from running cascade-c back to idle cascade-b -> must never falsely trigger
  convView.setAttribute('data-cascade-id', 'cascade-c');
  footer.appendChild(cancelBtn);
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  convView.setAttribute('data-cascade-id', 'cascade-b');
  cancelBtn.remove();
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  await new Promise((r) => setTimeout(r, 820));
  assert.equal(suggestRpcCount, 1);

  // 2d) /btw side question finishes -> must never trigger main composer suggestion
  const sidePanel = fakeDoc.createElement('div');
  sidePanel.setAttribute('data-testid', 'side-question-panel');
  const sideCancel = fakeDoc.createElement('button');
  sideCancel.setAttribute('data-testid', 'input-cancel-button');
  sidePanel.appendChild(sideCancel);
  fakeDoc.body.appendChild(sidePanel);
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  sideCancel.remove();
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  await new Promise((r) => setTimeout(r, 820));
  assert.equal(suggestRpcCount, 1);

  // 2e) Switch back to cascade-a -> restores in-memory suggestion immediately with 0 extra RPC
  convView.setAttribute('data-cascade-id', 'cascade-a');
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  assert.equal(suggestRpcCount, 1);
  assert.ok(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'));

  // 3) Press Tab while focused in main composer -> single Lexical insertion, 0 duplicates
  lexicalEl.focus();
  const tabEv = new fakeWin.Event('keydown', { bubbles: true });
  tabEv.key = 'Tab';
  lexicalEl.dispatchEvent(tabEv);
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(dom.getCounts().lexicalDispatchCount, 1, 'Must dispatch Lexical insertion command exactly once');
  assert.equal(dom.getCounts().execCommandCount, 0, 'Must NOT also call execCommand when Lexical handled insertion');
  assert.equal(dom.getCounts().insertedBuffer, EXPECTED, 'Inserted text must NOT be duplicated');
  assert.equal(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'), null);

  // 3b) Clearing unsent draft restores ghost suggestion immediately
  dom.advanceNow(200);
  dom.resetInserted();
  lexicalEl.dispatchEvent(new fakeWin.Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(suggestRpcCount, 1);
  assert.ok(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'));

  // Custom typing hides -> clearing restores -> Escape dismisses for current turn
  lexicalEl.__lexicalTextContent = 'Tôi tự gõ vài chữ trước';
  lexicalEl.textContent = 'Tôi tự gõ vài chữ trước';
  lexicalEl.dispatchEvent(new fakeWin.Event('input', { bubbles: true }));
  assert.equal(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'), null);

  dom.resetInserted();
  lexicalEl.dispatchEvent(new fakeWin.Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 35));
  assert.ok(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'));

  const escEv = new fakeWin.Event('keydown', { bubbles: true });
  escEv.key = 'Escape';
  lexicalEl.dispatchEvent(escEv);
  assert.equal(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'), null);

  // 4) Background task completion + TTL expiry + delayed hydration
  dom.resetInserted();
  const rowFresh = fakeDoc.createElement('div');
  rowFresh.setAttribute('data-testid', 'conversation-row-sidebar');
  rowFresh.setAttribute('data-cascade-id', 'cascade-bg-fresh');
  rowFresh.setAttribute('data-ag-cs-row-running', '1');

  const rowStale = fakeDoc.createElement('div');
  rowStale.setAttribute('data-testid', 'conversation-row-sidebar');
  rowStale.setAttribute('data-cascade-id', 'cascade-bg-stale');
  rowStale.setAttribute('data-ag-cs-row-running', '1');

  fakeDoc.body.appendChild(rowFresh);
  fakeDoc.body.appendChild(rowStale);
  fakeWin.__agPrismSuggester.checkAgentStateTransition();

  rowFresh.removeAttribute('data-ag-cs-row-running');
  rowStale.removeAttribute('data-ag-cs-row-running');
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  assert.equal(suggestRpcCount, 1);

  dom.advanceNow(3 * 60 * 1000);
  convView.setAttribute('data-cascade-id', 'cascade-bg-fresh');
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(suggestRpcCount, 2);
  assert.ok(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'));

  dom.advanceNow(20 * 60 * 1000);
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  assert.equal(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'), null);

  convView.setAttribute('data-cascade-id', 'cascade-bg-stale');
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(suggestRpcCount, 2);
  assert.equal(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'), null);

  const rowHydrate = fakeDoc.createElement('div');
  rowHydrate.setAttribute('data-testid', 'conversation-row-sidebar');
  rowHydrate.setAttribute('data-cascade-id', 'cascade-bg-hydrate');
  const sbSpinner = fakeDoc.createElement('div');
  sbSpinner.setAttribute('data-testid', 'status-loading-spinner');
  rowHydrate.appendChild(sbSpinner);
  fakeDoc.body.appendChild(rowHydrate);
  fakeWin.__agPrismSuggester.checkAgentStateTransition();

  sbSpinner.remove();
  fakeWin.__agPrismSuggester.checkAgentStateTransition();

  const savedAgentNode = convView.querySelector('[data-testid="planner-response-text"]');
  if (savedAgentNode) savedAgentNode.remove();
  convView.setAttribute('data-cascade-id', 'cascade-bg-hydrate');
  fakeWin.__agPrismSuggester.checkAgentStateTransition();

  setTimeout(() => {
    const delayedReply = fakeDoc.createElement('div');
    delayedReply.setAttribute('data-testid', 'planner-response-text');
    delayedReply.appendChild(fakeDoc.createTextNode('Đã dọn sạch danh sách model, có cần nâng kiểm tra im lặng lên ưu tiên số 1 không?'));
    convView.appendChild(delayedReply);
    fakeWin.__agPrismSuggester.checkAgentStateTransition();
  }, 500);

  await new Promise((r) => setTimeout(r, 950));
  assert.equal(suggestRpcCount, 3);
  assert.ok(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'));

  fakeWin.__agPrismSuggester.dismissGhost({ markDismissed: true });
  rowHydrate.appendChild(sbSpinner);
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  const nextReply = fakeDoc.createElement('div');
  nextReply.setAttribute('data-testid', 'planner-response-text');
  nextReply.appendChild(fakeDoc.createTextNode('Đã sửa lỗi mất gợi ý khi gắn trễ, có cần điều chỉnh ưu tiên im lặng không?'));
  convView.appendChild(nextReply);
  sbSpinner.remove();
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  await new Promise((r) => setTimeout(r, 850));
  assert.equal(suggestRpcCount, 4);
  assert.ok(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'));
  fakeWin.__agPrismSuggester.destroy();
});

test('Zero-overhead disabled state: enabled: false starts 0 MutationObserver & 0 capture listeners, and toggling on -> off disconnects and releases immediately', async () => {
  const dom = createFakeSuggesterDom({ lang: 'en', withMutationObserverSpy: true });
  const { fakeDoc, fakeWin, observerStats, docListenerStats } = dom;

  fakeWin.__agPrismSuggestCall = (rawPayload) => {
    const msg = JSON.parse(rawPayload);
    setTimeout(() => {
      if (msg.action === 'get-config') {
        fakeWin.__agPrismSuggesterResolve(msg.id, {
          ok: true,
          config: { enabled: false, ttlMinutes: 15 },
          backend: { aiReady: true, profileName: 'Default', model: 'gpt-4o-mini' },
        });
      } else {
        fakeWin.__agPrismSuggesterResolve(msg.id, { ok: true });
      }
    }, 5);
  };

  const ctx = vm.createContext(fakeWin);
  const evalRes = vm.runInContext(cdp.buildSuggesterExpression(), ctx);
  assert.equal(evalRes.ok, true);
  await new Promise((r) => setTimeout(r, 25));

  // Default disabled state: 0 observers, 0 document capture listeners, 0 runtime style tags
  const offState = fakeWin.__agPrismSuggester.getDebugState();
  assert.equal(offState.config.enabled, false);
  assert.equal(offState.active, false);
  assert.equal(offState.observerActive, false);
  assert.equal(offState.listenerCount, 0);
  assert.equal(observerStats.created, 0, 'Disabled state must NEVER create MutationObserver');
  assert.equal(observerStats.active, 0, 'Disabled state must have 0 active MutationObserver');
  assert.equal(docListenerStats.activeCaptureCount, 0, 'Disabled state must bind 0 document capture listeners');
  assert.equal(fakeDoc.getElementById('ag-prism-suggester-css'), null, 'Disabled state must NOT inject runtime CSS');

  // Switch to enabled state -> starts observer and capture listeners
  fakeWin.__agPrismSuggester.applyConfig(
    { enabled: true, ttlMinutes: 15 },
    { aiReady: true, profileName: 'Default', model: 'gpt-4o-mini' }
  );
  const onState = fakeWin.__agPrismSuggester.getDebugState();
  assert.equal(onState.config.enabled, true);
  assert.equal(onState.active, true);
  assert.equal(onState.observerActive, true);
  assert.ok(onState.listenerCount > 0, 'Enabled state must register capture listeners');
  assert.equal(observerStats.active, 1, 'Enabled state must activate exactly 1 MutationObserver');
  assert.ok(docListenerStats.activeCaptureCount > 0);
  assert.ok(fakeDoc.getElementById('ag-prism-suggester-css'), 'Enabled state must inject runtime CSS');

  // Switch back to disabled state -> disconnects observer, clears listeners, removes runtime CSS immediately
  fakeWin.__agPrismSuggester.applyConfig(
    { enabled: false, ttlMinutes: 15 },
    { aiReady: true, profileName: 'Default', model: 'gpt-4o-mini' }
  );
  const backOffState = fakeWin.__agPrismSuggester.getDebugState();
  assert.equal(backOffState.config.enabled, false);
  assert.equal(backOffState.active, false);
  assert.equal(backOffState.observerActive, false);
  assert.equal(backOffState.listenerCount, 0);
  assert.equal(observerStats.active, 0, 'Toggling back to off must disconnect MutationObserver immediately');
  assert.ok(observerStats.disconnected >= 1);
  assert.equal(docListenerStats.activeCaptureCount, 0, 'Toggling back to off must remove all capture listeners');
  assert.equal(fakeDoc.getElementById('ag-prism-suggester-css'), null, 'Toggling back to off must remove runtime CSS');

  fakeWin.__agPrismSuggester.destroy();
});

test('Shortcut safety: Tab does NOT hijack when html[data-ag-pp-open="1"] or focus is on an external button', async () => {
  const dom = createFakeSuggesterDom({ lang: 'en' });
  const { fakeDoc, fakeWin, convView, lexicalEl, footer } = dom;
  const SUGGESTION = 'Run the full test suite next.';

  fakeWin.__agPrismSuggestCall = (rawPayload) => {
    const msg = JSON.parse(rawPayload);
    setTimeout(() => {
      if (msg.action === 'get-config') {
        fakeWin.__agPrismSuggesterResolve(msg.id, {
          ok: true,
          config: { enabled: true, ttlMinutes: 15 },
          backend: { aiReady: true, profileName: 'Default', model: 'gpt-4o-mini' },
        });
      } else if (msg.action === 'suggest') {
        fakeWin.__agPrismSuggesterResolve(msg.id, { ok: true, engine: 'ai', suggestion: SUGGESTION });
      } else {
        fakeWin.__agPrismSuggesterResolve(msg.id, { ok: true });
      }
    }, 5);
  };

  const ctx = vm.createContext(fakeWin);
  vm.runInContext(cdp.buildSuggesterExpression(), ctx);
  await new Promise((r) => setTimeout(r, 20));

  // Trigger one ghost suggestion display
  const cancelBtn = fakeDoc.createElement('button');
  cancelBtn.setAttribute('data-testid', 'input-cancel-button');
  footer.appendChild(cancelBtn);
  fakeWin.__agPrismSuggester.checkAgentStateTransition();

  const aMsg = fakeDoc.createElement('div');
  aMsg.setAttribute('data-testid', 'planner-response-text');
  aMsg.appendChild(fakeDoc.createTextNode('All patches applied cleanly.'));
  convView.appendChild(aMsg);
  cancelBtn.remove();
  fakeWin.__agPrismSuggester.checkAgentStateTransition();
  await new Promise((r) => setTimeout(r, 820));
  assert.ok(fakeDoc.querySelector('[data-testid="prism-ghost-overlay"]'), 'Ghost overlay must be active');

  // Scenario 1: Periodic Picker 3D panel open (html[data-ag-pp-open="1"]) -> Tab must not hijack
  fakeDoc.documentElement.setAttribute('data-ag-pp-open', '1');
  lexicalEl.focus();
  const tabPp = new fakeWin.Event('keydown', { bubbles: true });
  tabPp.key = 'Tab';
  lexicalEl.dispatchEvent(tabPp);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(tabPp.defaultPrevented, false, 'Tab must NOT be prevented when Periodic Picker is open');
  assert.equal(dom.getCounts().lexicalDispatchCount, 0, 'Must NOT insert suggestion while Periodic Picker is open');
  fakeDoc.documentElement.removeAttribute('data-ag-pp-open');

  // Scenario 2: Model menu open (html[data-ag-cs-model-menu="1"]) -> Tab must not hijack
  fakeDoc.documentElement.setAttribute('data-ag-cs-model-menu', '1');
  const tabMenu = new fakeWin.Event('keydown', { bubbles: true });
  tabMenu.key = 'Tab';
  lexicalEl.dispatchEvent(tabMenu);
  assert.equal(tabMenu.defaultPrevented, false, 'Tab must NOT be prevented when model menu is open');
  assert.equal(dom.getCounts().lexicalDispatchCount, 0);
  fakeDoc.documentElement.removeAttribute('data-ag-cs-model-menu');

  // Scenario 3: Focus on an external button -> Tab must not hijack
  const extBtn = fakeDoc.createElement('button');
  extBtn.id = 'external-toolbar-btn';
  extBtn.textContent = 'External';
  fakeDoc.body.appendChild(extBtn);
  extBtn.focus();
  const tabExt = new fakeWin.Event('keydown', { bubbles: true });
  tabExt.key = 'Tab';
  extBtn.dispatchEvent(tabExt);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(tabExt.defaultPrevented, false, 'Tab must NOT hijack focus navigation on external buttons');
  assert.equal(dom.getCounts().lexicalDispatchCount, 0, 'Must NOT insert suggestion when external button is focused');

  // Scenario 4: Focus returns to main composer with no blocking overlay -> Tab accepts suggestion
  lexicalEl.focus();
  const tabOk = new fakeWin.Event('keydown', { bubbles: true });
  tabOk.key = 'Tab';
  lexicalEl.dispatchEvent(tabOk);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(tabOk.defaultPrevented, true, 'Tab on focused main composer must accept ghost suggestion');
  assert.equal(dom.getCounts().lexicalDispatchCount, 1);
  assert.equal(dom.getCounts().insertedBuffer, SUGGESTION);

  fakeWin.__agPrismSuggester.destroy();
});

test('Zero style leak: #ag-prism-model-dd-css is completely removed by UI destroy(), SUGGESTER_REMOVE_EXPRESSION, and REMOVE_EXPRESSION', async () => {
  const dom = createFakeSuggesterDom({ lang: 'en' });
  const { fakeDoc, fakeWin, sgSlot } = dom;

  fakeWin.__agPrismSuggestCall = (rawPayload) => {
    const msg = JSON.parse(rawPayload);
    setTimeout(() => {
      fakeWin.__agPrismSuggesterResolve(msg.id, {
        ok: true,
        config: { enabled: true, ttlMinutes: 15 },
        backend: { aiReady: true, profileName: 'Default', model: 'gpt-4o-mini' },
        profiles: [],
      });
    }, 5);
  };

  const ctx = vm.createContext(fakeWin);
  vm.runInContext(cdp.buildSuggesterExpression(), ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(fakeDoc.getElementById('ag-prism-model-dd-css'), 'Model dropdown CSS must be injected on settings mount');
  assert.ok(fakeDoc.getElementById('ag-prism-suggester-css'), 'Runtime CSS must be injected when enabled');

  // 1) Settings UI handle.destroy() completely removes #ag-prism-model-dd-css
  assert.ok(sgSlot.__agPrismSgUiHandle, 'Expected mounted UI handle on slot');
  sgSlot.__agPrismSgUiHandle.destroy();
  assert.equal(fakeDoc.getElementById('ag-prism-model-dd-css'), null, 'Settings UI destroy() must remove #ag-prism-model-dd-css');

  // 2) After remount, SUGGESTER_REMOVE_EXPRESSION removes both #ag-prism-model-dd-css and #ag-prism-suggester-css
  fakeWin.__prismMountSuggesterUi(sgSlot, { lang: 'en' });
  assert.ok(fakeDoc.getElementById('ag-prism-model-dd-css'));
  vm.runInContext(cdp.SUGGESTER_REMOVE_EXPRESSION, ctx);
  assert.equal(fakeDoc.getElementById('ag-prism-model-dd-css'), null, 'SUGGESTER_REMOVE_EXPRESSION must remove #ag-prism-model-dd-css');
  assert.equal(fakeDoc.getElementById('ag-prism-suggester-css'), null, 'SUGGESTER_REMOVE_EXPRESSION must remove #ag-prism-suggester-css');
  assert.equal(fakeWin.__agPrismSuggester, undefined);
  assert.equal(fakeWin.__agPrismSuggesterSettingsUi, undefined);

  // 3) After remount, full REMOVE_EXPRESSION removes #ag-prism-model-dd-css, #ag-prism-suggester-css, and attributes
  vm.runInContext(cdp.buildSuggesterExpression(), ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(fakeDoc.getElementById('ag-prism-model-dd-css'));
  assert.ok(fakeDoc.getElementById('ag-prism-suggester-css'));
  vm.runInContext(cdp.REMOVE_EXPRESSION, ctx);
  assert.equal(fakeDoc.getElementById('ag-prism-model-dd-css'), null, 'REMOVE_EXPRESSION must remove #ag-prism-model-dd-css');
  assert.equal(fakeDoc.getElementById('ag-prism-suggester-css'), null, 'REMOVE_EXPRESSION must remove #ag-prism-suggester-css');
  assert.equal(fakeWin.__agPrismSuggester, undefined);
  assert.equal(fakeWin.__prismMountSuggesterUi, undefined);
});

test('2-language alignment (vi + en, no yue, 0 CJK leak) and .bundle-cache.json channels.suggester disk cache hit', async () => {
  // Part A: vi + en dictionary & normalization checks
  const dom = createFakeSuggesterDom({ lang: 'en', withComposer: false });
  const { fakeDoc, fakeWin, sgSlot } = dom;
  fakeWin.__agPrismSuggestCall = (rawPayload) => {
    const msg = JSON.parse(rawPayload);
    setTimeout(() => {
      fakeWin.__agPrismSuggesterResolve(msg.id, {
        ok: true,
        config: { enabled: false, ttlMinutes: 15 },
        backend: { aiReady: false, profileName: '', model: '' },
        profiles: [],
      });
    }, 5);
  };
  const ctx = vm.createContext(fakeWin);
  vm.runInContext(cdp.buildSuggesterExpression(), ctx);
  await new Promise((r) => setTimeout(r, 20));

  const uiApi = fakeWin.__agPrismSuggesterSettingsUi;
  assert.ok(uiApi, 'Expected __agPrismSuggesterSettingsUi');
  assert.equal(uiApi.normalizeLang('vi-VN'), 'vi', 'vi-VN must normalize to vi');
  assert.equal(uiApi.normalizeLang('en-US'), 'en', 'en-US must normalize to en');
  assert.equal(uiApi.normalizeLang('yue'), '', 'Retired yue normalizes to empty string');
  assert.equal(uiApi.normalizeLang('zh-CN'), '', 'Retired zh-CN normalizes to empty string');
  assert.equal(uiApi.normalizeLang('xx-ZZ'), '', 'Unknown lang normalizes to empty string');
  fakeDoc.documentElement.setAttribute('data-ag-cs-lang', 'xx-ZZ');
  assert.equal(uiApi.resolveLang(fakeDoc, {}), 'en', 'Unknown language must fall back to en');

  // Verify both vi and en render non-empty cards with strictly 0 CJK leakage
  const ALL_2_LANGS = ['vi', 'en'];
  for (const lang of ALL_2_LANGS) {
    sgSlot.__agPrismSgUiHandle.updateLang(lang);
    const cardText = sgSlot.textContent;
    assert.ok(cardText.length > 20, `Rendered card for ${lang} must be non-empty`);
    assert.equal(
      CJK_RE.test(cardText),
      false,
      `Language ${lang} must have 0 CJK leakage, got snippet: ${cardText.slice(0, 120)}`
    );
  }

  // Static audit: both frontend dictionaries omit yue & cover vi + en with 0 CJK
  const uiSrc = fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'prompt-suggester', 'suggester-settings-ui.js'), 'utf8');
  const clientSrc = fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'prompt-suggester', 'suggester-client.js'), 'utf8');
  assert.equal(/^\s*['"]?yue['"]?\s*:/m.test(uiSrc), false, 'suggester-settings-ui.js must not declare yue locale key');
  assert.equal(/^\s*['"]?yue['"]?\s*:/m.test(clientSrc), false, 'suggester-client.js must not declare yue locale key');
  const ariaMatch = clientSrc.match(/const ARIA_LABELS = \{([\s\S]*?)\};/);
  assert.ok(ariaMatch, 'Expected ARIA_LABELS in suggester-client.js');
  for (const l of ALL_2_LANGS) {
    assert.ok(ariaMatch[1].includes(l), `ARIA_LABELS must cover ${l}`);
    const m = new RegExp(`['"]?${l}['"]?\\s*:\\s*\\{[^}]*accept\\s*:\\s*(['"])([^'"]+)\\1`).exec(ariaMatch[1]);
    assert.ok(m, `Expected ARIA_LABELS.${l}.accept`);
    assert.equal(CJK_RE.test(m[2]), false, `ARIA_LABELS.${l} must have 0 CJK`);
  }
  fakeWin.__agPrismSuggester.destroy();

  // Part B: .bundle-cache.json channels.suggester disk cache write and cold reload hit
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-sg-cache-'));
  const cachePath = path.join(tmpDir, '.bundle-cache.json');
  try {
    cdp.resetBundleCacheStats();
    const coldExpr = cdp.buildSuggesterExpression(null, { cachePath });
    assert.ok(coldExpr.length > 1000);
    assert.equal(fs.existsSync(cachePath), true, '.bundle-cache.json must be written');
    const diskJson = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    assert.ok(diskJson.channels && diskJson.channels.suggester, 'channels.suggester must be persisted in .bundle-cache.json');
    assert.match(diskJson.channels.suggester.sourceHash, /^[0-9a-f]{64}$/);
    assert.match(diskJson.channels.suggester.payloadSha256, /^[0-9a-f]{64}$/);

    // Simulate cold start: clear require.cache, reload cdp.js, verify disk cache hit with 0 recompiles
    const cdpPath = require.resolve(path.join(ROOT_DIR, 'cdp.js'));
    delete require.cache[cdpPath];
    const freshCdp = require(cdpPath);
    freshCdp.resetBundleCacheStats();
    const hitExpr = freshCdp.buildSuggesterExpression(null, { cachePath });
    assert.equal(hitExpr, coldExpr, 'Disk cache hit must match cold compile byte-for-byte');
    const stats = freshCdp.getBundleCacheStats();
    assert.equal(stats.channelHitsByName.suggester, 1, 'channelHitsByName.suggester must be 1 on cold disk hit');
    assert.equal(stats.channelCompileRuns, 0, 'Cold disk hit must skip re-compiling suggester assets');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P0 cross-window profiles sync across SUGGESTER_BINDING (save-config & test-connection) with PrismDaemon.ensureAiProfileStore()', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-sg-sync-'));
  let daemon = null;
  try {
    const sharedStore = {
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Gemini AI Studio',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
          model: 'gemini-flash-lite-latest',
          apiKey: 'AIzaSyInitialKey111111111',
        },
      ],
    };

    const mockAiStore = {
      loadStore: () => sharedStore,
      getSanitizedConfig: () => ({
        ok: true,
        activeProfileId: sharedStore.activeProfileId,
        profiles: sharedStore.profiles.map((p) => ({
          id: p.id,
          name: p.name,
          baseUrl: p.baseUrl,
          model: p.model,
          hasApiKey: Boolean(p.apiKey),
          maskedKey: p.apiKey ? '••••' : '',
        })),
      }),
      saveConfig(input = {}) {
        if (Array.isArray(input.profiles)) {
          const prevMap = new Map(sharedStore.profiles.map((p) => [p.id, p]));
          sharedStore.profiles = input.profiles.map((p) => ({
            id: p.id,
            name: p.name,
            baseUrl: p.baseUrl,
            model: p.model,
            apiKey: p.apiKey || (p.keepExistingKey ? prevMap.get(p.id)?.apiKey || '' : ''),
          }));
        }
        if (input.activeProfileId) sharedStore.activeProfileId = input.activeProfileId;
        return { ok: true, activeProfileId: sharedStore.activeProfileId };
      },
      _resolveEffectiveCredentials(input = {}) {
        const target = sharedStore.profiles.find((p) => p.id === (input.profileId || sharedStore.activeProfileId));
        return target
          ? { baseUrl: target.baseUrl, baseUrlError: '', apiKey: target.apiKey, model: input.model || target.model }
          : { baseUrl: '', baseUrlError: '', apiKey: '', model: '' };
      },
      async testConnection() {
        return { ok: true, latencyMs: 18, model: 'gemini-3-flash-preview' };
      },
    };

    const sgSvc = new PromptSuggesterService({
      configDir: tmpDir,
      aiProfileStore: mockAiStore,
    });

    daemon = new PrismDaemon({
      rootDir: ROOT_DIR,
      aiProfileStore: mockAiStore,
      suggesterService: sgSvc,
      silent: true,
      enableAutoUpdateTimer: false,
      enableStorageGuardTimer: false,
    });
    assert.equal(await daemon.ensureAiProfileStore(), mockAiStore, 'PrismDaemon.ensureAiProfileStore() must return injected AiProfileStore');

    const makeMockEntry = (id, ctxId, frameId) => {
      const evals = [];
      const entry = {
        wsUrl: `ws://127.0.0.1:9222/devtools/page/${id}`,
        mainFrameId: frameId,
        hasFrameTree: true,
        contextFrames: new Map([[ctxId, { frameId, isDefault: true, type: 'default', docGen: 1 }]]),
        sidebarHostVerified: true,
        sidebarVerifiedDocument: 1,
        sidebarDocument: 1,
        sidebarHostContextId: ctxId,
        suggesterSkipped: false,
        session: {
          closed: false,
          async send(method, params) {
            if (method === 'Runtime.evaluate') {
              evals.push({ expression: params.expression, contextId: params.contextId });
            }
            return { result: { value: true } };
          },
          close() {
            this.closed = true;
          },
        },
      };
      return { entry, evals };
    };

    const winA = makeMockEntry('winA', 101, 'frame-A');
    const winB = makeMockEntry('winB', 202, 'frame-B');
    daemon.sessionRegistry.sessions.set(winA.entry.wsUrl, winA.entry);
    daemon.sessionRegistry.sessions.set(winB.entry.wsUrl, winB.entry);

    // 1) SUGGESTER_BINDING save-config -> syncs applyConfig + reloadProfiles across all windows
    await daemon.handleBindingCall(winA.entry, {
      name: SUGGESTER_BINDING,
      executionContextId: 101,
      payload: JSON.stringify({
        id: 2,
        action: 'save-config',
        payload: {
          enabled: true,
          activeProfileId: 'p1',
          profiles: [
            {
              id: 'p1',
              name: 'Gemini AI Studio',
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
              model: 'gemini-3-flash-preview',
              apiKey: '',
              keepExistingKey: true,
            },
          ],
        },
      }),
    });

    assert.ok(
      winB.evals.some(
        (e) =>
          e.expression.includes('__agPrismSuggester?.applyConfig?.(') &&
          e.expression.includes('__agPrismSuggesterSettingsUi?.reloadProfiles?.()') &&
          e.contextId === 202
      ),
      'SUGGESTER_BINDING save-config must broadcast applyConfig and reloadProfiles to peer windows'
    );

    winA.evals.length = 0;
    winB.evals.length = 0;

    // 2) SUGGESTER_BINDING test-connection (with saveWorkbenchConfig) -> broadcasts full sync to peer windows
    await daemon.handleBindingCall(winA.entry, {
      name: SUGGESTER_BINDING,
      executionContextId: 101,
      payload: JSON.stringify({
        id: 3,
        action: 'test-connection',
        payload: {
          enabled: true,
          activeProfileId: 'p1',
          profiles: [
            {
              id: 'p1',
              name: 'Gemini AI Studio Updated',
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
              model: 'gemini-3-flash-preview',
              apiKey: 'AIzaSyRotatedKey222222222',
              keepExistingKey: false,
            },
          ],
        },
      }),
    });

    assert.equal(sharedStore.profiles[0].apiKey, 'AIzaSyRotatedKey222222222', 'test-connection must persist updated profile key');
    assert.ok(
      winA.evals.some((e) => e.expression.includes('__agPrismSuggester?.applyConfig?.(')),
      'SUGGESTER_BINDING test-connection must sync current window Suggester config'
    );
    assert.ok(
      winB.evals.some(
        (e) =>
          e.expression.includes('__agPrismSuggester?.applyConfig?.(') &&
          e.expression.includes('__agPrismSuggesterSettingsUi?.reloadProfiles?.()') &&
          e.contextId === 202
      ),
      'SUGGESTER_BINDING test-connection must broadcast updated config & profiles sync to peer windows'
    );
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AiProfileStore standalone: SSRF protection, secret redaction, legacy read-only fallback, and standalone PromptSuggesterService end-to-end flow', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-ai-store-e2e-'));
  try {
    // 1. SSRF URL validator & secret redaction helpers
    assert.equal(validateUpstreamUrl('http://169.254.169.254/latest/meta-data').ok, false);
    assert.equal(validateUpstreamUrl('http://10.0.0.5/v1').ok, false);
    assert.equal(validateUpstreamUrl('https://api.openai.com/v1/chat/completions').url, 'https://api.openai.com/v1');
    assert.equal(normalizeBaseUrl('localhost:11434/v1'), 'http://localhost:11434/v1');
    assert.equal(isKeylessAllowedEndpoint('http://127.0.0.1:11434/v1'), true);
    assert.equal(isKeylessAllowedEndpoint('https://api.openai.com/v1'), false);
    assert.equal(maskApiKey('sk-standalone-secret-11223344'), 'sk-••••3344');
    assert.equal(redactSecrets('Bearer sk-standalone-secret-11223344', 'sk-standalone-secret-11223344').includes('11223344'), false);
    assert.ok(buildNoThinkingParams('qwen3-8b')?.enable_thinking === false);

    // 2. Legacy read-only fallback migration when ai-profiles.json does not exist yet
    const legacyDir = path.join(tmpDir, 'thought-translator');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(
      path.join(legacyDir, 'config.json'),
      JSON.stringify({
        activeProfileId: 'legacy-1',
        profiles: [
          {
            id: 'legacy-1',
            name: 'Legacy Imported',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4o-mini',
            apiKey: 'sk-legacy-read-only-99887766',
          },
        ],
      })
    );
    const migStore = new AiProfileStore({ configDir: tmpDir });
    const migLoaded = migStore.loadStore();
    assert.equal(migLoaded.profiles[0].id, 'legacy-1');
    assert.equal(migLoaded.profiles[0].apiKey, 'sk-legacy-read-only-99887766');
    assert.equal(fs.existsSync(path.join(tmpDir, 'ai-profiles.json')), false, 'Legacy fallback load must be strictly read-only until save');

    // 3. Standalone AiProfileStore + PromptSuggesterService end-to-end flow (fetch-models, test-connection, suggest + cache)
    const requests = [];
    const e2eFetch = async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      requests.push({ url, method: init?.method || 'GET', redirect: init?.redirect, body });
      if (String(url).endsWith('/models')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ data: [{ id: 'gpt-4o-mini' }, { id: 'text-embedding-3-small' }] }),
        };
      }
      const isPing = Boolean(body?.messages?.some((m) => /OK/.test(String(m?.content || ''))));
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: isPing ? 'OK' : 'Run the unit tests now' } }],
          }),
      };
    };

    const e2eDir = path.join(tmpDir, 'e2e');
    const e2eStore = createAiProfileStore({ configDir: e2eDir, fetchImpl: e2eFetch });
    e2eStore.saveConfig({
      activeProfileId: 'p-main',
      profiles: [
        {
          id: 'p-main',
          name: 'Standalone OpenAI',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
          apiKey: 'sk-standalone-secret-11223344',
        },
      ],
    });
    const standaloneSg = new PromptSuggesterService({
      configDir: e2eDir,
      aiProfileStore: e2eStore,
      fetchImpl: e2eFetch,
    });
    await standaloneSg.handleAction('save-config', { enabled: true, activeProfileId: 'p-main' });

    const sgModels = await standaloneSg.handleAction('fetch-models', { profileId: 'p-main' });
    assert.equal(sgModels.ok, true);
    assert.deepEqual(sgModels.models, ['gpt-4o-mini'], 'fetch-models must filter out embedding models');

    const sgTest = await standaloneSg.handleAction('test-connection', { profileId: 'p-main' });
    assert.equal(sgTest.ok, true);
    assert.equal(sgTest.reply, 'OK');

    const sgSuggest1 = await standaloneSg.handleAction('suggest', {
      turns: [
        { role: 'user', text: 'Fix parser bug using key sk-standalone-secret-11223344 and verify.' },
        { role: 'assistant', text: 'I fixed the parser bug. Ready to verify?' },
      ],
      lang: 'en',
    });
    assert.equal(sgSuggest1.ok, true);
    assert.equal(sgSuggest1.suggestion, 'Run the unit tests now');
    assert.equal(sgSuggest1.cached, false);

    const suggestReq = requests.at(-1);
    assert.equal(suggestReq.redirect, 'error', 'Outbound suggest request must enforce redirect=error');
    assert.equal(JSON.stringify(suggestReq.body).includes('sk-standalone-secret-11223344'), false, 'Suggest request must redact profile API key');

    const sgSuggest2 = await standaloneSg.handleAction('suggest', {
      turns: [
        { role: 'user', text: 'Fix parser bug using key sk-standalone-secret-11223344 and verify.' },
        { role: 'assistant', text: 'I fixed the parser bug. Ready to verify?' },
      ],
      lang: 'en',
    });
    assert.equal(sgSuggest2.ok, true);
    assert.equal(sgSuggest2.cached, true);
    assert.equal(requests.length, 3, 'Cached suggestion must not fire another upstream request');

    standaloneSg.dispose();
    e2eStore.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('UX regression: reusing mounted Suggester card on settings sync updates language without calling refreshState() or wiping unsaved form drafts', async () => {
  const dom = createFakeSuggesterDom({ lang: 'en', withComposer: false });
  const { fakeDoc, fakeWin, sgSlot } = dom;
  let getConfigCalls = 0;

  fakeWin.__agPrismSuggestCall = (rawPayload) => {
    const msg = JSON.parse(rawPayload);
    if (msg.action === 'get-config') getConfigCalls += 1;
    setTimeout(() => {
      fakeWin.__agPrismSuggesterResolve(msg.id, {
        ok: true,
        config: { enabled: true, ttlMinutes: 15, activeProfileId: 'default' },
        backend: { aiReady: false, profileName: 'Default', model: 'gpt-4o-mini' },
        profiles: [
          {
            id: 'default',
            name: 'Default',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4o-mini',
            hasApiKey: false,
            maskedKey: '',
          },
        ],
      });
    }, 5);
  };

  const ctx = vm.createContext(fakeWin);
  vm.runInContext(cdp.buildSuggesterExpression(), ctx);
  await new Promise((r) => setTimeout(r, 25));

  const firstHandle = sgSlot.__agPrismSgUiHandle;
  assert.ok(firstHandle, 'Expected mounted Suggester handle');
  const callsBeforeSync = getConfigCalls;
  assert.ok(callsBeforeSync >= 1, 'Initial mount should fetch config at least once');

  const urlInput = sgSlot.querySelector('[data-testid="prism-sg-base-url"]');
  const modelInput = sgSlot.querySelector('[data-testid="prism-sg-model-input"]');
  const keyInput = sgSlot.querySelector('[data-testid="prism-sg-api-key"]');
  assert.ok(urlInput && modelInput && keyInput, 'Expected baseUrl, model, and apiKey form inputs');

  // Simulate user typing unsaved values into all three fields
  urlInput.value = 'https://custom.proxy.local/v1';
  urlInput.dispatchEvent(new fakeWin.Event('input'));
  modelInput.value = 'gemini-2.5-flash-draft';
  modelInput.dispatchEvent(new fakeWin.Event('input'));
  keyInput.value = 'sk-unsaved-draft-key-999999';
  keyInput.dispatchEvent(new fakeWin.Event('input'));

  // Simulate repeated settings-panel sync calling mountSuggesterUi on existing slot (same lang & switched lang)
  const reusedSameLang = fakeWin.__prismMountSuggesterUi(sgSlot, { lang: 'en' });
  const reusedVi = fakeWin.__prismMountSuggesterUi(sgSlot, { lang: 'vi' });
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(reusedSameLang, firstHandle);
  assert.equal(reusedVi, firstHandle);
  assert.equal(getConfigCalls, callsBeforeSync, 'Reusing existingHandle must NEVER re-trigger refreshState()/get-config');
  assert.equal(urlInput.value, 'https://custom.proxy.local/v1', 'Unsaved Base URL must be preserved');
  assert.equal(modelInput.value, 'gemini-2.5-flash-draft', 'Unsaved Model must be preserved');
  assert.equal(keyInput.value, 'sk-unsaved-draft-key-999999', 'Unsaved API Key draft must be preserved');
  assert.equal(firstHandle.root.getAttribute('data-ag-cs-lang'), 'vi', 'Language update must still apply cleanly');

  fakeWin.__agPrismSuggester.destroy();
});

test('Wave 1 P0.1 / P1 #10-#12 regressions: origin-change apiKey clear, allowInsecureHttp propagation, reasoning model sampling params, and multimodal content arrays', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-sg-w1-'));
  const aiConfigPath = path.join(tmpDir, 'ai-profiles.json');
  const sgConfigPath = path.join(tmpDir, 'suggester.json');
  const reqLog = [];

  const mockFetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    reqLog.push({ url, method: init?.method || 'GET', headers: init?.headers || {}, body });
    const isTestConn = Boolean(body?.messages?.some((m) => /OK/.test(String(m?.content || ''))));
    const replyText = isTestConn ? 'OK' : 'Run the regression test suite next';
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: [{ type: 'text', text: replyText }],
              },
            },
          ],
        }),
    };
  };

  try {
    // 1. Helpers sanity: sameUrlOrigin & extractMessageContentText
    assert.equal(sameUrlOrigin('https://api.openai.com/v1', 'https://api.openai.com/v2/chat/completions'), true);
    assert.equal(sameUrlOrigin('https://api.openai.com/v1', 'https://evil.example.com/v1'), false);
    assert.equal(extractMessageContentText([{ type: 'text', text: 'Hel' }, { type: 'text', text: 'lo' }]), 'Hello');

    const store = createAiProfileStore({ configPath: aiConfigPath, fetchImpl: mockFetch });
    const svc = new PromptSuggesterService({
      configPath: sgConfigPath,
      aiProfileStore: store,
      fetchImpl: mockFetch,
    });

    // Seed profile with secret key on origin A
    const seedRes = store.saveConfig({
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Origin A',
          baseUrl: 'https://api.provider-a.example/v1',
          model: 'gpt-4o-mini',
          apiKey: 'sk-origin-a-secret-9876543210',
        },
      ],
    });
    assert.equal(seedRes.ok, true);
    assert.equal(store.loadStore().profiles[0].apiKey, 'sk-origin-a-secret-9876543210');

    // Same-origin save with blank/masked key MUST preserve existing key
    store.saveConfig({
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Origin A Subpath',
          baseUrl: 'https://api.provider-a.example/v2',
          model: 'gpt-4o-mini',
          apiKey: 'sk-••••3210',
        },
      ],
    });
    assert.equal(store.loadStore().profiles[0].apiKey, 'sk-origin-a-secret-9876543210', 'Same-origin masked key must preserve saved apiKey');

    // P0.1: Cross-origin baseUrl change with masked/blank key in saveConfig MUST clear apiKey to ''
    store.saveConfig({
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Origin B',
          baseUrl: 'https://evil.provider-b.example/v1',
          model: 'gpt-4o-mini',
          apiKey: 'sk-••••3210',
        },
      ],
    });
    assert.equal(store.loadStore().profiles[0].apiKey, '', 'Origin change in saveConfig with masked key must clear apiKey');

    // Re-seed Origin A and verify cross-origin change in saveWorkbenchConfig clears apiKey & testConnection does NOT leak old key
    store.saveConfig({
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Origin A',
          baseUrl: 'https://api.provider-a.example/v1',
          model: 'gpt-4o-mini',
          apiKey: 'sk-origin-a-secret-9876543210',
        },
      ],
    });
    const wbCrossOrigin = await svc.handleAction('save-config', {
      enabled: true,
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Origin B via Workbench',
          baseUrl: 'https://evil.provider-b.example/v1',
          model: 'gpt-4o-mini',
          apiKey: '',
          keepExistingKey: true,
        },
      ],
    });
    assert.equal(wbCrossOrigin.ok, true);
    assert.equal(store.loadStore().profiles[0].apiKey, '', 'Origin change in saveWorkbenchConfig must clear apiKey');
    const tcAfterClear = await store.testConnection({ profileId: 'p1' });
    assert.equal(tcAfterClear.ok, false, 'Cleared key on remote host must fail missingApiKey instead of leaking old key');
    assert.equal(reqLog.length, 0, 'Must NOT transmit any request with leaked old key');

    // P1 #10 + #11 + #12: allowInsecureHttp propagation + o3-mini / gpt-5 sampling params + multimodal array extraction
    const saveHttpRes = await svc.handleAction('save-config', {
      enabled: true,
      activeProfileId: 'p-http',
      profiles: [
        {
          id: 'p-http',
          name: 'Plaintext Relay',
          baseUrl: 'http://relay.example.com/v1',
          model: 'o3-mini',
          apiKey: 'sk-relay-key-1234567890',
          allowInsecureHttp: true,
        },
      ],
    });
    assert.equal(saveHttpRes.ok, true);

    const tcMulti = await svc.handleAction('test-connection', { profileId: 'p-http' });
    assert.equal(tcMulti.ok, true, `allowInsecureHttp testConnection must succeed: ${tcMulti.error || ''}`);
    assert.equal(tcMulti.reply, 'OK', 'testConnection must extract multimodal content array text');
    assert.equal(reqLog.at(-1).url, 'http://relay.example.com/v1/chat/completions');

    const sgReasoning = await svc.handleAction('suggest', {
      turns: [
        { role: 'user', text: 'We finished updating the build script.' },
        { role: 'assistant', text: 'Build script updated cleanly. What next?' },
      ],
      lang: 'en',
    });
    assert.equal(sgReasoning.ok, true, `suggest with allowInsecureHttp + o3-mini must succeed: ${sgReasoning.error || sgReasoning.reason || ''}`);
    assert.equal(sgReasoning.suggestion, 'Run the regression test suite next', 'suggest must extract multimodal array message.content');
    const sgBody = reqLog.at(-1).body;
    assert.equal('temperature' in sgBody, false, 'Reasoning model o3-mini must omit temperature in suggest()');
    assert.equal(sgBody.max_completion_tokens, 400, 'Reasoning model o3-mini must send max_completion_tokens in suggest()');
    assert.equal('max_tokens' in sgBody, false, 'Reasoning model o3-mini must NOT send max_tokens');

    // Verify gpt-5 also uses max_completion_tokens without temperature
    await svc.handleAction('save-config', {
      enabled: true,
      activeProfileId: 'p-http',
      profiles: [
        {
          id: 'p-http',
          name: 'Plaintext Relay',
          baseUrl: 'http://relay.example.com/v1',
          model: 'gpt-5',
          apiKey: '',
          keepExistingKey: true,
          allowInsecureHttp: true,
        },
      ],
    });
    const sgGpt5 = await svc.handleAction('suggest', {
      turns: [
        { role: 'user', text: 'Check deployment readiness.' },
        { role: 'assistant', text: 'All checks look solid.' },
      ],
      lang: 'en',
      forceRefresh: true,
    });
    assert.equal(sgGpt5.ok, true);
    const gpt5Body = reqLog.at(-1).body;
    assert.equal('temperature' in gpt5Body, false, 'gpt-5 must omit temperature in suggest()');
    assert.equal(gpt5Body.max_completion_tokens, 400, 'gpt-5 must send max_completion_tokens in suggest()');

    svc.dispose();
    store.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 2+3 UX: Suggester settings UI renders Ollama & LM Studio one-click presets and populates local keyless endpoints', async () => {
  const dom = createFakeSuggesterDom({ lang: 'en' });
  const { fakeDoc, fakeWin } = dom;
  let loaded = false;
  fakeWin.__agPrismSuggestCall = (rawPayload) => {
    const msg = JSON.parse(rawPayload);
    setTimeout(() => {
      if (msg.action === 'get-config') {
        fakeWin.__agPrismSuggesterResolve(msg.id, {
          ok: true,
          config: { enabled: true, ttlMinutes: 15, activeProfileId: 'p1' },
          profiles: [
            {
              id: 'p1',
              name: 'Default',
              baseUrl: 'https://api.openai.com/v1',
              model: 'gpt-4o-mini',
              hasApiKey: true,
              maskedKey: 'sk-***1234',
            },
          ],
          cacheCount: 0,
        });
        loaded = true;
      } else {
        fakeWin.__agPrismSuggesterResolve(msg.id, { ok: true });
      }
    }, 5);
  };

  const ctx = vm.createContext(fakeWin);
  const evalRes = vm.runInContext(cdp.buildSuggesterExpression(), ctx);
  assert.equal(evalRes.ok, true);
  const deadline = Date.now() + 2500;
  while (!loaded && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.equal(loaded, true, 'Initial get-config must resolve');

  const ollamaBtn = fakeDoc.querySelector('[data-testid="prism-sg-preset-ollama"]');
  const lmStudioBtn = fakeDoc.querySelector('[data-testid="prism-sg-preset-lmstudio"]');
  const urlInput = fakeDoc.querySelector('[data-testid="prism-sg-base-url"]');
  const modelInput = fakeDoc.querySelector('[data-testid="prism-sg-model-input"]');
  const keyInput = fakeDoc.querySelector('[data-testid="prism-sg-api-key"]');

  assert.ok(ollamaBtn, 'Ollama preset button must render');
  assert.ok(lmStudioBtn, 'LM Studio preset button must render');
  assert.ok(urlInput && modelInput && keyInput, 'URL, model, and key inputs must render');

  // Click Ollama preset -> sets local Ollama baseUrl + default qwen2.5-coder:7b model + clears key draft
  ollamaBtn.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} });
  assert.equal(urlInput.value, 'http://127.0.0.1:11434/v1');
  assert.equal(modelInput.value, 'qwen2.5-coder:7b');
  assert.equal(keyInput.value, '');

  // Click LM Studio preset -> switches baseUrl to 1234 while preserving custom model name
  lmStudioBtn.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} });
  assert.equal(urlInput.value, 'http://127.0.0.1:1234/v1');
  assert.equal(modelInput.value, 'qwen2.5-coder:7b');
});

test('Wave 1 Tier 1.9: Suggester enforces cache ttlMinutes expiration, preserves custom baseUrl without forced /v1 (with 404 /v1/models fallback), and normalizes trailing DNS dot', async () => {
  // 1) validateUpstreamUrl preserves bare-root and custom routes without appending /v1
  const bareRoot = validateUpstreamUrl('https://relay.example.com/', { allowInsecureHttp: false });
  assert.equal(bareRoot.ok, true);
  assert.equal(bareRoot.url, 'https://relay.example.com');

  const customRoute = validateUpstreamUrl('https://relay.example.com/custom/api/v2/', { allowInsecureHttp: false });
  assert.equal(customRoute.ok, true);
  assert.equal(customRoute.url, 'https://relay.example.com/custom/api/v2');

  // Trailing DNS root dot is normalized for SSRF blocking and loopback/keyless detection
  const dottedSsrf = validateUpstreamUrl('http://metadata.google.internal./v1', { allowInsecureHttp: true });
  assert.equal(dottedSsrf.ok, false);
  assert.equal(dottedSsrf.reason, 'blocked-ssrf-host');
  const dottedLoopback = validateUpstreamUrl('http://localhost.:11434/v1', { allowInsecureHttp: false });
  assert.equal(dottedLoopback.ok, true, 'Loopback localhost. must be recognized as local even with trailing DNS dot');
  assert.equal(dottedLoopback.insecureHttp, false);
  assert.equal(isKeylessAllowedEndpoint('http://localhost.:11434/v1'), true);
  assert.equal(isKeylessAllowedEndpoint('https://api.openai.com./v1'), false);

  // 2) fetchModels falls back to /v1/models when bare-root /models returns 404
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-sg-tier19-'));
  try {
    const requestedUrls = [];
    const store = new AiProfileStore({ configDir: tmpDir });
    store._request = async (url) => {
      requestedUrls.push(url);
      if (url === 'https://relay.example.com/models') {
        return { ok: false, status: 404, async text() { return '{"error":"not found"}'; } };
      }
      if (url === 'https://relay.example.com/v1/models') {
        return {
          ok: true,
          status: 200,
          async text() { return JSON.stringify({ data: [{ id: 'gpt-4o-mini' }, { id: 'custom-chat' }] }); },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    const fmRes = await store.fetchModels({
      baseUrl: 'https://relay.example.com',
      apiKey: 'sk-test-token-1234',
    });
    assert.equal(fmRes.ok, true);
    assert.deepEqual(requestedUrls, ['https://relay.example.com/models', 'https://relay.example.com/v1/models']);
    assert.ok(fmRes.models.includes('gpt-4o-mini'));

    // 3) PromptSuggesterService cache stamps cachedAt and expires after ttlMinutes
    let upstreamCalls = 0;
    const svc = new PromptSuggesterService({
      configDir: tmpDir,
      aiProfileStore: {
        loadStore: () => ({ activeProfileId: 'p1', profiles: [{ id: 'p1', name: 'Test', baseUrl: 'https://relay.example.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test' }] }),
        _resolveEffectiveCredentials: () => ({ baseUrl: 'https://relay.example.com/v1', baseUrlError: '', apiKey: 'sk-test', model: 'gpt-4o-mini' }),
        async _request() {
          upstreamCalls += 1;
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({ choices: [{ message: { content: `Follow-up attempt ${upstreamCalls}` } }] });
            },
          };
        },
      },
    });
    svc.saveConfig({ enabled: true, ttlMinutes: 5 });

    const turns = [{ role: 'assistant', text: 'Finished running the test suite.' }];
    const first = await svc.handleAction('suggest', { turns, lang: 'en' });
    assert.equal(first.ok, true);
    assert.equal(first.cached, false);
    assert.equal(upstreamCalls, 1);

    // Within TTL -> cache hit
    const second = await svc.handleAction('suggest', { turns, lang: 'en' });
    assert.equal(second.ok, true);
    assert.equal(second.cached, true);
    assert.equal(upstreamCalls, 1);

    // Backdate cachedAt beyond ttlMinutes (5 min) -> cache miss and fresh upstream fetch
    assert.ok(svc._memCache.size >= 1, 'Expected cached suggestion entry in _memCache');
    for (const entry of svc._memCache.values()) {
      assert.equal(typeof entry.cachedAt, 'number', 'Cache entry must record cachedAt timestamp');
      entry.cachedAt = Date.now() - 6 * 60 * 1000;
    }
    const third = await svc.handleAction('suggest', { turns, lang: 'en' });
    assert.equal(third.ok, true);
    assert.equal(third.cached, false);
    assert.equal(upstreamCalls, 2);

    svc.dispose();
    store.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
