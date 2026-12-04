import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const runtime = require(path.join(ROOT, 'vendor', 'host-i18n', 'host-i18n-runtime.js'));
const settingsPanel = require(path.join(ROOT, 'settings-panel.js'));
const i18nLocales = require(path.join(ROOT, 'i18n-locales.js'));
const i18nCore = require(path.join(ROOT, 'i18n-core.js'));

function createTestEnv(initialTime = 1000) {
  let now = initialTime;
  let nextTimerId = 1;
  const timers = new Map();
  let observerInstances = [];
  const docListeners = new Map();
  const winListeners = new Map();

  function makeText(val) {
    const node = {
      nodeType: 3,
      _nodeValue: String(val),
      parentElement: null,
      parentNode: null,
      isConnected: true,
      get nodeValue() {
        return this._nodeValue;
      },
      set nodeValue(v) {
        const next = String(v);
        if (this._nodeValue === next) return;
        this._nodeValue = next;
        notifyObservers({ type: 'characterData', target: this });
      },
      get textContent() {
        return this._nodeValue;
      },
      set textContent(v) {
        this.nodeValue = v;
      },
      get previousSibling() {
        if (!this.parentNode) return null;
        const list = this.parentNode.childNodes;
        const idx = list.indexOf(this);
        return idx > 0 ? list[idx - 1] : null;
      },
      get nextSibling() {
        if (!this.parentNode) return null;
        const list = this.parentNode.childNodes;
        const idx = list.indexOf(this);
        return idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
      },
    };
    return node;
  }

  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const childNodes = [];
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      isContentEditable: Boolean(opts.isContentEditable || attrs.get('contenteditable') === 'true'),
      parentElement: null,
      parentNode: null,
      isConnected: true,
      childNodes,
      style: {
        _props: {},
        setProperty(k, v) { this._props[k] = String(v); },
        removeProperty(k) { delete this._props[k]; },
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      get children() {
        return childNodes.filter((c) => c.nodeType === 1);
      },
      get firstChild() {
        return childNodes[0] || null;
      },
      get lastElementChild() {
        const ch = this.children;
        return ch[ch.length - 1] || null;
      },
      get previousSibling() {
        if (!this.parentNode) return null;
        const list = this.parentNode.childNodes;
        const idx = list.indexOf(this);
        return idx > 0 ? list[idx - 1] : null;
      },
      get previousElementSibling() {
        if (!this.parentNode) return null;
        const list = this.parentNode.children;
        const idx = list.indexOf(this);
        return idx > 0 ? list[idx - 1] : null;
      },
      get nextSibling() {
        if (!this.parentNode) return null;
        const list = this.parentNode.childNodes;
        const idx = list.indexOf(this);
        return idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
      },
      get textContent() {
        return childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
      set textContent(v) {
        childNodes.length = 0;
        const txt = makeText(v);
        txt.parentElement = this;
        txt.parentNode = this;
        childNodes.push(txt);
        notifyObservers({ type: 'childList', target: this, addedNodes: [txt], removedNodes: [] });
      },
      append(...nodes) {
        for (const n of nodes) {
          const item = typeof n === 'string' ? makeText(n) : n;
          item.parentElement = this;
          item.parentNode = this;
          childNodes.push(item);
          notifyObservers({ type: 'childList', target: this, addedNodes: [item], removedNodes: [] });
        }
        return this;
      },
      appendChild(n) {
        return this.append(n);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'contenteditable') this.isContentEditable = String(v) === 'true';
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
      toggleAttribute(k, force) {
        const on = force === undefined ? !attrs.has(k) : Boolean(force);
        if (on) attrs.set(k, '');
        else attrs.delete(k);
        return on;
      },
      addEventListener() {},
      removeEventListener() {},
      closest(sel) {
        let cur = this;
        while (cur) {
          if (this._matchSelector && this._matchSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      _matchSimple(node, simple) {
        if (!node || node.nodeType !== 1) return false;
        let rest = simple;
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
            const m = /^\[([^\]=]+)(?:="([^"]*)")?\]/.exec(rest);
            if (!m) return false;
            const ok = m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
            if (!ok) return false;
            rest = rest.slice(m[0].length);
          } else {
            return false;
          }
        }
        return true;
      },
      _matchSelector(node, sel) {
        return sel.split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
          const tokens = part.split(/\s+/).filter(Boolean);
          if (tokens.length === 0) return false;
          if (!this._matchSimple(node, tokens[tokens.length - 1])) return false;
          let cur = node.parentElement;
          for (let ti = tokens.length - 2; ti >= 0; ti--) {
            while (cur && !this._matchSimple(cur, tokens[ti])) {
              cur = cur.parentElement;
            }
            if (!cur) return false;
            cur = cur.parentElement;
          }
          return true;
        });
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (this._matchSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    if (opts.text !== undefined) {
      const txt = makeText(opts.text);
      txt.parentElement = el;
      txt.parentNode = el;
      childNodes.push(txt);
    }
    return el;
  }

  function notifyObservers(mutation) {
    for (const obs of observerInstances) {
      if (!obs.connected) continue;
      obs.queue.push(mutation);
    }
  }

  function flushObservers() {
    for (const obs of observerInstances) {
      if (!obs.connected || obs.queue.length === 0) continue;
      const batch = obs.queue.splice(0);
      obs.cb(batch);
    }
  }

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      this.options = null;
      this.queue = [];
      observerInstances.push(this);
    }
    observe(_target, options) {
      this.connected = true;
      this.options = options;
    }
    disconnect() {
      this.connected = false;
    }
  }

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  html.append(head, body);

  const doc = {
    readyState: 'complete',
    hidden: false,
    documentElement: html,
    head,
    body,
    createElement: (t) => makeEl(t),
    getElementById(id) {
      return html.querySelector('#' + id);
    },
    querySelector(s) {
      return html.querySelector(s);
    },
    querySelectorAll(s) {
      return html.querySelectorAll(s);
    },
    addEventListener(ev, fn, opts) {
      const key = `${ev}:${Boolean(opts && (opts === true || opts.capture))}`;
      if (!docListeners.has(key)) docListeners.set(key, new Set());
      docListeners.get(key).add(fn);
    },
    removeEventListener(ev, fn, opts) {
      const key = `${ev}:${Boolean(opts && (opts === true || opts.capture))}`;
      docListeners.get(key)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const cap of [true, false]) {
        const key = `${ev.type}:${cap}`;
        for (const fn of [...(docListeners.get(key) || [])]) fn(ev);
      }
    },
  };

  const win = {
    document: doc,
    location: { href: 'vscode-file://vscode-app/workbench.html' },
    MutationObserver: MockMutationObserver,
    addEventListener(ev, fn, opts) {
      const key = `${ev}:${Boolean(opts && (opts === true || opts.capture))}`;
      if (!winListeners.has(key)) winListeners.set(key, new Set());
      winListeners.get(key).add(fn);
    },
    removeEventListener(ev, fn, opts) {
      const key = `${ev}:${Boolean(opts && (opts === true || opts.capture))}`;
      winListeners.get(key)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const cap of [true, false]) {
        const key = `${ev.type}:${cap}`;
        for (const fn of [...(winListeners.get(key) || [])]) fn(ev);
      }
    },
  };

  function setTimeoutFn(fn, ms = 0) {
    const id = nextTimerId++;
    timers.set(id, { fn, runAt: now + ms, isRaf: false });
    return id;
  }
  function clearTimeoutFn(id) {
    timers.delete(id);
  }
  function rafFn(fn) {
    const id = nextTimerId++;
    timers.set(id, { fn, runAt: now + 16, isRaf: true });
    return id;
  }
  function cancelRafFn(id) {
    timers.delete(id);
  }
  function advanceTime(ms) {
    const targetTime = now + ms;
    while (true) {
      flushObservers();
      let earliest = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.runAt <= targetTime && (!earliest || entry.runAt < earliest.entry.runAt)) {
          earliest = { id, entry };
        }
      }
      if (!earliest) break;
      now = Math.max(now, earliest.entry.runAt);
      timers.delete(earliest.id);
      earliest.entry.fn();
    }
    now = targetTime;
    flushObservers();
  }
  function flushRafOnly() {
    flushObservers();
    const rafEntries = [];
    for (const [id, entry] of timers.entries()) {
      if (entry.isRaf) rafEntries.push({ id, entry });
    }
    for (const item of rafEntries) {
      timers.delete(item.id);
      item.entry.fn();
    }
    flushObservers();
  }

  return {
    win,
    doc,
    makeEl,
    makeText,
    timers,
    observerInstances,
    docListeners,
    winListeners,
    nowFn: () => now,
    setNow: (v) => { now = v; },
    setTimeoutFn,
    clearTimeoutFn,
    rafFn,
    cancelRafFn,
    advanceTime,
    flushObservers,
    flushRafOnly,
  };
}

test('dictionary hygiene: vendor/host-i18n/vi.json has 4804 exact + 461 patterns, 0 CJK, zero private terms, LF/no-BOM JSON, and safe regexes', () => {
  const dictPath = path.join(ROOT, 'vendor', 'host-i18n', 'vi.json');
  const raw = fs.readFileSync(dictPath, 'utf8');
  assert.equal(raw.startsWith('\uFEFF'), false, 'vi.json must not have UTF-8 BOM');
  assert.equal(raw.includes('\r\n'), false, 'vi.json must use LF line endings');

  const dict = JSON.parse(raw);
  const exactKeys = Object.keys(dict.exact || {});
  assert.equal(exactKeys.length, 4804);
  assert.equal((dict.patterns || []).length, 461);
  assert.equal(dict.exact['Unlock the power of agent swarms.'], 'Mở khóa sức mạnh cộng tác của Swarm Agent.');
  assert.ok(
    dict.exact["Live view of the native swarm board, roster and @mention graph for the current conversation's swarm."]?.includes('Swarm'),
    'Swarm sidecar description must be translated while preserving Swarm'
  );
  assert.equal(dict.exact['Switch to RTL text direction'], 'Chuyển sang hướng chữ phải sang trái (RTL)');
  assert.equal(dict.exact['Select Environment'], 'Chọn môi trường');
  assert.equal(dict.exact['Clone from Remote'], 'Clone từ xa');
  assert.equal(
    dict.exact['Agent finished. Queued messages send after background work finishes.'],
    'Agent đã hoàn tất. Tin nhắn trong hàng đợi sẽ gửi sau khi tác vụ nền xong.'
  );
  assert.equal(dict.exact['System UI'], 'Font hệ thống');
  assert.equal(dict.exact['Prevent sleep'], 'Ngăn chế độ ngủ');

  const eng = runtime.createHostI18nEngine(dict);
  assert.equal(eng.translate('Select Sidebar Item 3'), 'Chọn mục thanh bên 3');
  assert.equal(eng.translate('Work locally on main'), 'Làm việc cục bộ trên main');
  assert.equal(eng.translate('3 of 8'), 'Lượt 3 / 8');
  assert.equal(eng.translate('Created worker alpha'), null, 'Negative lookahead must keep Swarm "Created worker ..." untranslated');
  assert.equal(eng.translate('Created 2026-11-24'), 'Đã tạo 2026-11-24');

  const privRe = /ema-persona|emoji_emma|C:\\Users\\Administrator|\/Users\/|\/home\/|\.hermes|agy-prism-studio/i;
  const cjkRe = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  for (const k of exactKeys) {
    assert.equal(privRe.test(k) || privRe.test(dict.exact[k]), false, `Private term leaked in exact: ${k}`);
    assert.equal(cjkRe.test(dict.exact[k]), false, `CJK leaked in vi.json exact: ${k} => ${dict.exact[k]}`);
  }
  const nestedRe = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/;
  for (const p of dict.patterns) {
    assert.equal(privRe.test(p.regex) || privRe.test(p.replacement), false, `Private term in pattern: ${p.regex}`);
    assert.equal(nestedRe.test(p.regex), false, `Nested quantifier ReDoS risk: ${p.regex}`);
    assert.doesNotThrow(() => new RegExp(p.regex));
  }
});

test('runtime translates exact, pattern, attributes, multi-text merge, inline reorder, and destroy() restores 100% losslessly with zero DOM pollution', () => {
  const env = createTestEnv();
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  const navBtn = env.makeEl('button', {
    text: 'Settings',
    attrs: { title: 'Open Settings', 'aria-label': 'Settings', 'data-tooltip': 'Settings' },
  });
  const patternDiv = env.makeEl('div', { text: '5 minutes ago' });
  const multiTextDiv = env.makeEl('div');
  const t1 = env.makeText('All ');
  const t2 = env.makeText('3');
  const t3 = env.makeText('s run as Flash.');
  multiTextDiv.append(t1, t2, t3);

  const inlineWrap = env.makeEl('div');
  const i1 = env.makeText('Also includes');
  const iSpan = env.makeEl('span', { text: 'Global Permissions' });
  const i2 = env.makeText('when working in this project.');
  inlineWrap.append(i1, iSpan, i2);

  env.doc.body.append(navBtn, patternDiv, multiTextDiv, inlineWrap);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'auto',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  const st = inst.getStatus();
  assert.equal(st.active, true);
  assert.equal(st.status, 'active');
  assert.equal(st.yielded, false);
  assert.ok(st.translatedCount >= 5);
  assert.equal(env.doc.documentElement.getAttribute('data-ag-prism-host-i18n'), 'active');

  assert.equal(navBtn.textContent, 'Cài đặt');
  assert.equal(navBtn.getAttribute('aria-label'), 'Cài đặt');
  assert.equal(navBtn.getAttribute('data-tooltip'), 'Cài đặt');
  assert.equal(patternDiv.textContent, '5 phút trước');
  assert.notEqual(multiTextDiv.textContent, 'All 3s run as Flash.');
  assert.equal(i1.nodeValue, 'Cũng bao gồm');
  assert.equal(i2.nodeValue, 'khi làm việc trong dự án này.');

  // Verify zero private property pollution on DOM nodes
  for (const key of Object.keys(navBtn)) {
    assert.equal(key.startsWith('_agy'), false, `DOM pollution found: ${key}`);
  }
  for (const key of Object.keys(t1)) {
    assert.equal(key.startsWith('_agy'), false, `TextNode pollution found: ${key}`);
  }

  assert.ok((env.docListeners.get('pointerenter:true')?.size || 0) >= 1, 'capture pointerenter must be registered');
  assert.ok((env.winListeners.get('blur:false')?.size || 0) >= 1, 'blur listener must be registered');

  // Verify 100% lossless restore on destroy()
  inst.destroy();
  const after = inst.getStatus();
  assert.equal(after.active, false);
  assert.equal(after.status, 'off');
  assert.equal(after.translatedCount, 0);
  assert.equal(env.doc.documentElement.getAttribute('data-ag-prism-host-i18n'), null);

  assert.equal(navBtn.textContent, 'Settings');
  assert.equal(navBtn.getAttribute('aria-label'), 'Settings');
  assert.equal(navBtn.getAttribute('data-tooltip'), 'Settings');
  assert.equal(patternDiv.textContent, '5 minutes ago');
  assert.equal(t1.nodeValue, 'All ');
  assert.equal(t2.nodeValue, '3');
  assert.equal(t3.nodeValue, 's run as Flash.');
  assert.equal(i1.nodeValue, 'Also includes');
  assert.equal(i2.nodeValue, 'when working in this project.');
  assert.equal(env.timers.size, 0, 'All timers/rAF must be cleared after destroy()');
  assert.equal(env.docListeners.get('pointerenter:true')?.size || 0, 0);
  assert.equal(env.winListeners.get('blur:false')?.size || 0, 0);
});

test('Layer 1 auto-yield: known global flags, root attributes, and html[lang="zh-CN"]', () => {
  const dict = { exact: { Settings: 'Cài đặt' }, patterns: [] };

  for (const flag of ['__AGY_I18N_INITIALIZED__', '__ANTIGRAVITY_CN__', '__I18N_PATCHED__']) {
    const env = createTestEnv();
    env.win[flag] = true;
    const btn = env.makeEl('button', { text: 'Settings' });
    env.doc.body.append(btn);

    const inst = runtime.mountHostI18n({
      root: env.win,
      doc: env.doc,
      dict,
      mode: 'auto',
      nowFn: env.nowFn,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
      rafFn: env.rafFn,
      cancelRafFn: env.cancelRafFn,
    });
    assert.equal(inst.getStatus().status, 'yielded');
    assert.equal(inst.getStatus().yielded, true);
    assert.equal(inst.getStatus().reason, 'external-ui-zh');
    assert.equal(env.observerInstances.length, 0, 'Must NOT mount MutationObserver when Layer 1 yields');
    assert.equal(btn.textContent, 'Settings');
    assert.equal(env.doc.documentElement.getAttribute('data-ag-prism-host-i18n'), 'yielded');
  }

  // html[lang="zh-CN"]
  const envLang = createTestEnv();
  envLang.doc.documentElement.setAttribute('lang', 'zh-CN');
  const btnLang = envLang.makeEl('button', { text: 'Settings' });
  envLang.doc.body.append(btnLang);
  const instLang = runtime.mountHostI18n({
    root: envLang.win,
    doc: envLang.doc,
    dict,
    mode: 'auto',
  });
  assert.equal(instLang.getStatus().status, 'yielded');
  assert.equal(instLang.getStatus().reason, 'external-ui-zh');
  assert.equal(envLang.observerInstances.length, 0);
});

test('Layer 2 zero-signature unknown external plugin auto-yield via Chrome UI sampling', () => {
  const dict = { exact: { Settings: 'Cài đặt', Cancel: 'Hủy', Save: 'Lưu' }, patterns: [] };

  // Case A: >= 3 Chrome UI controls in zh and >= 25% ratio (no global flags, no html[lang])
  const envA = createTestEnv();
  const nav = envA.makeEl('nav');
  nav.append(
    envA.makeEl('button', { text: '\u504f\u597d\u8bbe\u7f6e' }),
    envA.makeEl('button', { text: '\u65b0\u5efa\u5bf9\u8bdd' }),
    envA.makeEl('button', { text: '\u6269\u5c55\u7ba1\u7406' }),
    envA.makeEl('button', { text: 'Save' }),
    envA.makeEl('button', { text: 'Cancel' })
  );
  // Put English inside conversation-view so chat messages don't pollute Chrome sampling
  const chat = envA.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  for (let i = 0; i < 20; i++) {
    chat.append(envA.makeEl('button', { text: `Message action ${i}` }));
  }
  envA.doc.body.append(nav, chat);

  const instA = runtime.mountHostI18n({
    root: envA.win,
    doc: envA.doc,
    dict,
    mode: 'auto',
    nowFn: envA.nowFn,
    setTimeoutFn: envA.setTimeoutFn,
    clearTimeoutFn: envA.clearTimeoutFn,
  });
  assert.equal(instA.getStatus().status, 'yielded');
  assert.equal(instA.getStatus().reason, 'external-ui-zh');
  assert.equal(envA.observerInstances.length, 0);

  // Case B: >= 3 zh controls in aside meeting >= 25% ratio
  const envB = createTestEnv();
  const aside = envB.makeEl('aside');
  aside.append(
    envB.makeEl('button', { text: '\u8bbe\u7f6e' }),
    envB.makeEl('button', { text: '\u5de5\u4f5c\u533a' }),
    envB.makeEl('button', { text: '\u7ec8\u7aef' })
  );
  for (let i = 0; i < 6; i++) {
    aside.append(envB.makeEl('button', { text: `Workspace Item ${i}` }));
  }
  envB.doc.body.append(aside);
  const instB = runtime.mountHostI18n({ root: envB.win, doc: envB.doc, dict, mode: 'auto' });
  assert.equal(instB.getStatus().status, 'yielded');
  assert.equal(instB.getStatus().reason, 'external-ui-zh');

  // Case C: Only 1 non-English user-name button & rest English -> must NOT false-trigger yield
  const envC = createTestEnv();
  const header = envC.makeEl('header');
  header.append(
    envC.makeEl('button', { text: '\u5f20\u4e09' }),
    envC.makeEl('button', { text: 'Settings' }),
    envC.makeEl('button', { text: 'Save' }),
    envC.makeEl('button', { text: 'Cancel' })
  );
  envC.doc.body.append(header);
  const instC = runtime.mountHostI18n({
    root: envC.win,
    doc: envC.doc,
    dict,
    mode: 'auto',
    nowFn: envC.nowFn,
    setTimeoutFn: envC.setTimeoutFn,
    clearTimeoutFn: envC.clearTimeoutFn,
    rafFn: envC.rafFn,
    cancelRafFn: envC.cancelRafFn,
  });
  assert.equal(instC.getStatus().status, 'active');
  assert.equal(header.children[1].textContent, 'Cài đặt');
  instC.destroy();
});

test('Layer 2b delayed external plugin within 1200ms triggers auto-yield and lossless rollback', () => {
  const env = createTestEnv(1000);
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu' }, patterns: [] };

  const btn1 = env.makeEl('button', { text: 'Settings' });
  const btn2 = env.makeEl('button', { text: 'File' });
  const btn3 = env.makeEl('button', { text: 'Edit' });
  env.doc.body.append(btn1, btn2, btn3);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'auto',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });
  assert.equal(inst.getStatus().status, 'active');
  assert.equal(btn1.textContent, 'Cài đặt');

  // External plugin boots 300ms later and writes external localized text to host chrome nodes
  env.advanceTime(300);
  btn2.firstChild.nodeValue = '\u6587\u4ef6';
  btn3.firstChild.nodeValue = '\u7f16\u8f91';
  env.flushObservers();

  const st = inst.getStatus();
  assert.equal(st.status, 'yielded');
  assert.equal(st.reason, 'external-ui-zh');
  assert.equal(st.active, false);
  // Our translated btn1 must be rolled back to its original English!
  assert.equal(btn1.textContent, 'Settings');
  // External plugin's nodes remain untouched
  assert.equal(btn2.textContent, '\u6587\u4ef6');
  assert.equal(btn3.textContent, '\u7f16\u8f91');
});

test('Layer 3 Ping-Pong Circuit Breaker: single-node >= 3 conflicts exempts node; global >= 5 nodes triggers conflict-breaker destroy()', () => {
  const env = createTestEnv(5000);
  const dict = {
    exact: {
      Settings: 'Cài đặt',
      Save: 'Lưu',
      Cancel: 'Hủy',
      Open: 'Mở',
      Close: 'Đóng',
      Copy: 'Sao chép',
      Delete: 'Xóa',
    },
    patterns: [],
  };

  // Use mode:'on' to verify breaker still works even when initial auto-yield is skipped!
  const nodes = ['Settings', 'Save', 'Cancel', 'Open', 'Close', 'Copy', 'Delete'].map((t) =>
    env.makeEl('button', { text: t })
  );
  env.doc.body.append(...nodes);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });
  assert.equal(inst.getStatus().status, 'active');
  assert.equal(nodes[0].textContent, 'Cài đặt');

  // Normal React update (Settings -> Saved? use Cancel) must NOT count as conflict
  nodes[6].firstChild.nodeValue = 'Save';
  env.advanceTime(50);
  assert.equal(nodes[6].textContent, 'Lưu');
  assert.equal(inst.getStatus().status, 'active');

  // Single-node ping-pong 3 times on nodes[0]: external keeps reverting translated label -> 'Settings'
  for (let i = 0; i < 3; i++) {
    nodes[0].firstChild.nodeValue = 'Settings';
    env.advanceTime(100);
  }
  assert.equal(inst.getStatus().status, 'active', '1 conflicted node must not trip global 5-node breaker');
  assert.equal(nodes[0].textContent, 'Settings', 'Conflicted node must be exempted and stop fighting');

  // Now 4 more distinct nodes enter genuine ping-pong (>= 2 reverts within 3000ms, total 5 conflicted nodes)
  const origWords = ['Save', 'Cancel', 'Open', 'Close'];
  for (let round = 0; round < 2; round++) {
    for (let idx = 1; idx <= 4; idx++) {
      nodes[idx].firstChild.nodeValue = origWords[idx - 1];
      env.advanceTime(50);
    }
  }

  const finalSt = inst.getStatus();
  assert.equal(finalSt.status, 'yielded');
  assert.equal(finalSt.reason, 'conflict-breaker');
  assert.equal(finalSt.active, false);
  assert.equal(env.doc.documentElement.getAttribute('data-ag-prism-host-i18n'), 'yielded');
  // Remaining unaffected nodes like nodes[5] ('Copy' -> 'Sao chép') must be cleanly restored to original!
  assert.equal(nodes[5].textContent, 'Copy');
});

test('strict isolation boundaries: Prism UI, code/editors, inputs, model selector, and chat prose remain untouched', () => {
  const env = createTestEnv();
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu', Auto: 'Tự động', Copy: 'Sao chép' }, patterns: [] };

  const prismSec = env.makeEl('div', { id: 'ag-cs-settings-sec' });
  prismSec.append(env.makeEl('button', { text: 'Settings' }));
  const prismCls = env.makeEl('div', { className: 'ag-prism-sidebar-studio' });
  prismCls.append(env.makeEl('span', { text: 'Save' }));
  const prismAttr = env.makeEl('div', { attrs: { 'data-ag-prism-ui': '1' } });
  prismAttr.append(env.makeEl('span', { text: 'Copy' }));

  const codeEl = env.makeEl('code', { text: 'Settings' });
  const preEl = env.makeEl('pre', { text: 'Save' });
  const monacoEl = env.makeEl('div', { className: 'monaco-editor' });
  monacoEl.append(env.makeEl('span', { text: 'Copy' }));
  const inputEl = env.makeEl('input', { attrs: { value: 'Settings' } });
  const editableEl = env.makeEl('div', { attrs: { contenteditable: 'true' }, text: 'Settings' });

  const modelTrigger = env.makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Auto' });
  const modelPanel = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-panel' } });
  modelPanel.append(env.makeEl('span', { text: 'Auto' }));
  const effortEl = env.makeEl('div', { attrs: { 'data-effort': 'high' }, text: 'Settings' });

  const chatProse = env.makeEl('div', { attrs: { 'data-markdown-root': 'true' } });
  chatProse.append(env.makeEl('p', { text: 'Settings' }));
  const convView = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const chatPara = env.makeEl('p', { text: 'Settings' });
  const chatBtn = env.makeEl('button', { text: 'Copy' });
  convView.append(chatPara, chatBtn);

  env.doc.body.append(
    prismSec,
    prismCls,
    prismAttr,
    codeEl,
    preEl,
    monacoEl,
    inputEl,
    editableEl,
    modelTrigger,
    modelPanel,
    effortEl,
    chatProse,
    convView
  );

  const inst = runtime.mountHostI18n({ root: env.win, doc: env.doc, dict, mode: 'on' });
  assert.equal(prismSec.textContent, 'Settings');
  assert.equal(prismCls.textContent, 'Save');
  assert.equal(prismAttr.textContent, 'Copy');
  assert.equal(codeEl.textContent, 'Settings');
  assert.equal(preEl.textContent, 'Save');
  assert.equal(monacoEl.textContent, 'Copy');
  assert.equal(editableEl.textContent, 'Settings');
  assert.equal(modelTrigger.textContent, 'Auto');
  assert.equal(modelPanel.textContent, 'Auto');
  assert.equal(effortEl.textContent, 'Settings');
  assert.equal(chatProse.textContent, 'Settings');
  assert.equal(chatPara.textContent, 'Settings');
  assert.equal(chatBtn.textContent, 'Sao chép', 'Interactive host action button in conversation chrome still translates');

  inst.destroy();
  assert.equal(chatBtn.textContent, 'Copy');
});

test('0fps hibernation on document.hidden / window blur and resume scan on focus', () => {
  const env = createTestEnv(1000);
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu' }, patterns: [] };

  const btn1 = env.makeEl('button', { text: 'Settings' });
  env.doc.body.append(btn1);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });
  assert.equal(btn1.textContent, 'Cài đặt');

  // Hide document -> subsequent mutations must NOT schedule rAF
  env.doc.hidden = true;
  env.doc.dispatchEvent({ type: 'visibilitychange' });
  const btn2 = env.makeEl('button', { text: 'Save' });
  env.doc.body.append(btn2);
  env.advanceTime(100);
  assert.equal(btn2.textContent, 'Save', 'Must not translate while hidden (0fps sleep)');

  // Restore visibility -> automatically catches up
  env.doc.hidden = false;
  env.doc.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(btn2.textContent, 'Lưu');

  // Window blur -> pause, focus -> resume
  env.win.dispatchEvent({ type: 'blur' });
  const btn3 = env.makeEl('button', { text: 'Settings' });
  env.doc.body.append(btn3);
  env.advanceTime(100);
  assert.equal(btn3.textContent, 'Settings');
  env.win.dispatchEvent({ type: 'focus' });
  assert.equal(btn3.textContent, 'Cài đặt');

  inst.destroy();
});

test('Channel 4 isolation: main bundle < 690 KiB without dict, shouldEnableHostI18n gating (incl. off reverse-restore), and auto+en 0 B fail-closed', () => {
  const mainExpr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  const mainBytes = Buffer.byteLength(mainExpr, 'utf8');
  assert.ok(mainBytes <= 704000, `Main bundle must stay <= 704,000 B, got ${mainBytes}`);
  assert.ok(mainBytes < 690 * 1024, `Main bundle must stay < 690 KiB, got ${mainBytes}`);
  assert.equal(mainExpr.includes('mountHostI18n'), false, 'Main bundle must NOT contain Channel 4 runtime');
  assert.equal(mainExpr.includes('Mở khóa sức mạnh cộng tác'), false, 'Main bundle must NOT contain vi.json entries');

  assert.equal(cdp.DEFAULT_CONFIG.hostLocalization, 'auto');
  assert.deepEqual(cdp.VALIDATORS.hostLocalization, ['auto', 'on', 'off']);

  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'off', language: 'vi' }), true);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'off', language: 'en' }), true);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'on', language: 'en' }), true);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'vi' }), true);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }, 'vi-VN'), true);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'tr' }), false);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'zh-CN' }), false);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'en' }), false);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'zh-TW' }), false);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }, 'zh-CN'), false);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }, 'en-US'), false);
  assert.equal(path.basename(cdp.getHostI18nDictionaryPath({ language: 'vi' })), 'vi.json');
  assert.equal(path.basename(cdp.getHostI18nDictionaryPath({ language: 'en' })), 'vi.json');
  assert.equal(path.basename(cdp.getHostI18nDictionaryPath({ language: 'auto' }, 'vi-VN')), 'vi.json');

  const offExpr = cdp.buildHostI18nExpression({ hostLocalization: 'off', language: 'vi' });
  assert.ok(Buffer.byteLength(offExpr, 'utf8') > 100000, 'off mode must mount Channel 4 for reverse English restore');
  assert.doesNotThrow(() => new vm.Script(offExpr));
  assert.equal(cdp.buildHostI18nExpression({ hostLocalization: 'auto', language: 'en' }), '');
  assert.equal(cdp.buildHostI18nExpression({ hostLocalization: 'auto', language: 'zh-TW' }), '');
  assert.equal(cdp.buildHostI18nExpression({ hostLocalization: 'auto', language: 'auto' }, 'en-US'), '');

  const ch4Expr = cdp.buildHostI18nExpression({ hostLocalization: 'auto', language: 'vi' });
  assert.ok(Buffer.byteLength(ch4Expr, 'utf8') > 100000 && Buffer.byteLength(ch4Expr, 'utf8') <= 573440);
  assert.doesNotThrow(() => new vm.Script(ch4Expr));
  assert.doesNotThrow(() => new vm.Script(cdp.HOST_I18N_REMOVE_EXPRESSION));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('__agPrismHostI18n'));

  // Execute Channel 4 expression end-to-end inside isolated VM
  const env = createTestEnv();
  const btn = env.makeEl('button', { text: 'Settings' });
  env.doc.body.append(btn);
  const sandbox = {
    window: env.win,
    globalThis: env.win,
    document: env.doc,
    MutationObserver: env.win.MutationObserver,
    setTimeout: env.setTimeoutFn,
    clearTimeout: env.clearTimeoutFn,
  };
  env.win.window = env.win;
  env.win.globalThis = env.win;
  const res = vm.runInNewContext(ch4Expr, sandbox);
  assert.equal(res.ok, true);
  assert.equal(res.status, 'active');
  assert.equal(btn.textContent, 'Cài đặt');

  // Remove expression restores DOM cleanly
  vm.runInNewContext(cdp.HOST_I18N_REMOVE_EXPRESSION, sandbox);
  assert.equal(btn.textContent, 'Settings');
});

test('settings-panel renders hostLocalization 3-state control and displays yielded hint when data-ag-prism-host-i18n="yielded"', () => {
  const env = createTestEnv();
  const dialog = env.makeEl('div', { attrs: { role: 'dialog' } });
  const panel = env.makeEl('div', { className: 'p-6' });
  const h2 = env.makeEl('h2', { text: 'Appearance' });
  const anchor = env.makeEl('div', { className: 'space-y-2' });
  panel.append(h2, anchor);
  dialog.append(panel);
  env.doc.body.append(dialog);
  env.doc.documentElement.setAttribute('data-ag-prism-host-i18n', 'yielded');

  const saved = [];
  const origDoc = globalThis.document;
  globalThis.document = env.doc;
  try {
    settingsPanel.mountOrSyncSettingsSection({
      version: '1.0.4',
      getLang: () => 'vi',
      uiText: (l) => i18nLocales.getUiStrings(l),
      isZh: () => false,
      i18nCore,
      formatSettingsSummary: () => 'Obsidian · Bạch tinh · Đầy đủ',
      resolveSettingRowActiveValue: (k) => (k === 'hostLocalization' ? 'auto' : undefined),
      isSettingButtonMatch: (k, vJson, cur) => vJson === JSON.stringify(cur),
      saveSetting: (k, v) => saved.push([k, v]),
      saveSettingsBatch: () => {},
      getThoughtTranslateMode: () => 'off',
      handledGroupClicks: new WeakSet(),
      runSettingsGroupGlide: () => {},
      runGuardedMut: (fn) => fn(),
    });
    env.doc.getElementById('ag-cs-settings-sec')?.__ensureFoldBody?.();
  } finally {
    globalThis.document = origDoc;
  }

  const row = env.doc.querySelector('[data-ag-cs-row="hostLocalization"]');
  assert.ok(row, 'hostLocalization row must be rendered in settings-panel');
  const desc = row.querySelector('[data-k="d"]');
  assert.equal(desc.textContent, 'Đã phát hiện bản dịch ngoài — tự động nhường', `Expected yielded hint, got: ${desc.textContent}`);
  const buttons = row.querySelectorAll('button[data-ag-cs-key="hostLocalization"]');
  assert.equal(buttons.length, 3);
  assert.deepEqual(
    buttons.map((b) => JSON.parse(b.getAttribute('data-ag-cs-val'))),
    ['auto', 'on', 'off']
  );
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
});


test('[P0-1] shouldEnableHostI18n resolves LANG=vi_VN.UTF-8 and skips LC_ALL=C.UTF-8 / POSIX fallback', () => {
  const prevLcAll = process.env.LC_ALL;
  const prevLcMsg = process.env.LC_MESSAGES;
  const prevLang = process.env.LANG;
  try {
    process.env.LC_ALL = '';
    process.env.LC_MESSAGES = '';
    process.env.LANG = 'vi_VN.UTF-8';
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), true);

    process.env.LANG = 'vi_VN.utf8';
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), true);

    process.env.LANG = 'en_US.UTF-8';
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), false);

    // LC_ALL=C.UTF-8 must be ignored so Intl fallback or LANG isn't poisoned by POSIX C locale
    const origIntl = Intl.DateTimeFormat;
    Intl.DateTimeFormat = function () {
      return { resolvedOptions: () => ({ locale: 'vi-VN' }) };
    };
    cdp._setWindowsUiLocaleReaderForTest(() => '');
    try {
      process.env.LC_ALL = 'C.UTF-8';
      process.env.LC_MESSAGES = 'POSIX';
      process.env.LANG = 'C';
      assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), true);
    } finally {
      Intl.DateTimeFormat = origIntl;
      cdp._setWindowsUiLocaleReaderForTest(null);
    }

    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }, 'vi_VN.UTF-8'), true);
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }, 'zh_CN.UTF-8'), false);
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }, 'C.UTF-8'), false);
  } finally {
    if (prevLcAll === undefined) delete process.env.LC_ALL; else process.env.LC_ALL = prevLcAll;
    if (prevLcMsg === undefined) delete process.env.LC_MESSAGES; else process.env.LC_MESSAGES = prevLcMsg;
    if (prevLang === undefined) delete process.env.LANG; else process.env.LANG = prevLang;
  }
});

test('[PR #50] Windows UI Display Language overrides Intl regional format, preserves hostLocalization="off" reverse channel, and prevents daemon skippedByLiveCfg heal churn', async () => {
  const prevLcAll = process.env.LC_ALL;
  const prevLcMsg = process.env.LC_MESSAGES;
  const prevLang = process.env.LANG;
  const origIntl = Intl.DateTimeFormat;
  try {
    process.env.LC_ALL = '';
    process.env.LC_MESSAGES = '';
    process.env.LANG = '';

    // Case 1: Windows Display Language is en-US while Regional Format (Intl) is vi-VN -> auto must NOT enable vi host-i18n
    Intl.DateTimeFormat = function () {
      return { resolvedOptions: () => ({ locale: 'vi-VN' }) };
    };
    cdp._setWindowsUiLocaleReaderForTest(() => 'en-US');
    assert.equal(cdp.readWindowsPreferredUiLanguage(), 'en-US');
    assert.equal(cdp.detectSystemUiLocale(), 'en-US');
    assert.equal(cdp.resolveSystemLangNode(), 'en');
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), false);
    assert.equal(cdp.shouldEnableHostI18n({}), false);
    // CRITICAL redline: hostLocalization='off' MUST still return true to mount reverse English restoration channel
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'off', language: 'auto' }), true);
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'off', language: 'en' }), true);
    const copyEn = cdp.buildRelaunchDialogCopy('auto');
    assert.equal(copyEn.relaunchBtn, 'Relaunch Now');
    assert.equal(/[\u4e00-\u9fa5]/.test(copyEn.body), false);

    // Case 2: Windows Display Language is vi-VN while Intl is en-US -> enables vi host-i18n and Vietnamese relaunch prompt
    Intl.DateTimeFormat = function () {
      return { resolvedOptions: () => ({ locale: 'en-US' }) };
    };
    cdp._setWindowsUiLocaleReaderForTest(() => 'vi-VN');
    assert.equal(cdp.readWindowsPreferredUiLanguage(), 'vi-VN');
    assert.equal(cdp.detectSystemUiLocale(), 'vi-VN');
    assert.equal(cdp.resolveSystemLangNode(), 'vi');
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), true);
    const copyVi = cdp.buildRelaunchDialogCopy('auto');
    assert.equal(copyVi.relaunchBtn, 'Mở lại ngay');

    // Case 3: buildConfigRefreshExpression honors navigator.languages[0] for auto non-vi destroy() AND preserves setMode('off')
    const runRefresh = (cfg, nav) => {
      const calls = [];
      const refExpr = cdp.buildConfigRefreshExpression(cfg);
      const sb = {
        navigator: nav,
        document: {
          documentElement: {
            setAttribute() {},
            removeAttribute() {},
          },
          querySelectorAll: () => [],
        },
        window: null,
        globalThis: null,
        __agPrism: {
          version: cdp.PLUGIN_VERSION,
          codeHash: JSON.parse(refExpr.match(/"codeHash":"([^"]+)"/)[1] ? `"${refExpr.match(/"codeHash":"([^"]+)"/)[1]}"` : '""'),
          refreshConfig: () => true,
          getState: () => ({ cfg }),
        },
        __agPrismHostI18n: {
          setMode: (m) => calls.push(['setMode', m]),
          destroy: () => calls.push(['destroy']),
        },
      };
      sb.window = sb;
      sb.globalThis = sb;
      const res = vm.runInNewContext(refExpr, sb);
      assert.equal(res.refreshed, true);
      return calls;
    };

    assert.deepEqual(
      runRefresh({ ...cdp.DEFAULT_CONFIG, hostLocalization: 'off', language: 'auto' }, { language: 'en-US', languages: ['en-US'] }),
      [['setMode', 'off']],
      'hostLocalization="off" must invoke setMode("off"), never destroy()'
    );
    assert.deepEqual(
      runRefresh({ ...cdp.DEFAULT_CONFIG, hostLocalization: 'auto', language: 'auto' }, { language: 'vi-VN', languages: ['en-US', 'vi-VN'] }),
      [['destroy']],
      'auto mode must prioritize navigator.languages[0] and gracefully destroy() hostI18n on non-vi UI'
    );
    assert.deepEqual(
      runRefresh({ ...cdp.DEFAULT_CONFIG, hostLocalization: 'auto', language: 'auto' }, { language: 'en-US', languages: ['vi-VN', 'en-US'] }),
      [['setMode', 'auto']],
      'auto mode with vi-VN primary navigator.languages[0] keeps setMode("auto")'
    );

    // Case 4: PrismDaemon consumes skippedByLiveCfg and prevents repeated verifyAndHeal churn on the same sig
    const { PrismDaemon } = await import('../sidecars/daemon/main.mjs');
    let hostI18nEvalCount = 0;
    let currentCfg = { ...cdp.DEFAULT_CONFIG, hostLocalization: 'auto', language: 'auto', omniModule: 'off', sidebarStudio: 'off', thoughtTranslate: 'off', periodicModelPicker: 'off', mascot: 'off', homeLayout: 'off', homeMode: 'off' };
    const daemon = new PrismDaemon({ rootDir: ROOT, silent: true, enableStorageGuardTimer: false, enableAutoUpdateTimer: false });
    daemon.cdp = {
      ...cdp,
      readConfig: () => ({ ...currentCfg }),
      shouldEnableHostI18n: (c) => (c.hostLocalization === 'off' ? true : c.hostLocalization === 'on' ? true : true),
      buildHostI18nExpression: () => '(() => ({ ok: true, status: "off", skippedByLiveCfg: true }))()',
    };
    daemon.injectExpr = '(() => ({ ok: true }))()';
    daemon.hostI18nExpr = '(() => ({ ok: true, status: "off", skippedByLiveCfg: true }))()';
    const entry = {
      wsUrl: 'ws://skip-guard',
      pageId: 'p1',
      url: 'vscode-file://vscode-app/workbench.html',
      title: 'Antigravity',
      mainFrameId: 'MAIN',
      contextFrames: new Map(),
      isolatedHostI18nPaused: false,
      isolatedHostI18nNoExtCtxs: new Set(),
      scriptId: 'main-1',
      omniScriptId: null,
      lastOmniExpr: '',
      sidebarScriptId: null,
      sidebarBindingAdded: false,
      sidebarMounted: false,
      hostI18nScriptId: 'hi-1',
      hostI18nMounted: false,
      hostI18nSkippedByLiveCfg: false,
      lastHostI18nSig: '',
      lastHostI18nScriptSig: 'auto:auto',
      thoughtScriptId: null,
      thoughtMounted: false,
      inlineDiffScriptId: null,
      inlineDiffMounted: false,
      inlineDiffSkipped: true,
      wallpaperScriptId: null,
      wallpaperMounted: false,
      wallpaperSkipped: true,
      suggesterScriptId: null,
      suggesterMounted: false,
      suggesterSkipped: true,
      periodicPickerScriptId: null,
      periodicPickerMounted: false,
      mascotScriptId: null,
      mascotMounted: false,
      homeStudioScriptId: null,
      homeStudioMounted: false,
      session: {
        closed: false,
        send: async (m) => (m === 'Page.addScriptToEvaluateOnNewDocument' ? { identifier: 'hi-new' } : {}),
        evaluate: async (expr) => {
          if (expr.includes('hasHostI18n')) {
            return {
              ready: true,
              isHostDom: true,
              hasStyle: true,
              hasRuntime: true,
              hasOmni: false,
              hasSidebar: false,
              hasSidebarBridge: false,
              hasHostI18n: false,
              hostI18nMode: '',
              hasThought: false,
              hasThoughtSettingsUi: false,
              hasInlineDiff: false,
              hasWallpaper: false,
              hasWallpaperUi: false,
              hasSuggester: false,
              hasSuggesterUi: false,
              hasPeriodicPicker: false,
              hasMascot: false,
              hasHomeStudio: false,
              codeHash: daemon.cdp.buildInjectExpression ? '' : '',
              href: 'vscode-file://vscode-app/workbench.html',
            };
          }
          if (expr === daemon.hostI18nExpr) {
            hostI18nEvalCount += 1;
            return { ok: true, status: 'off', skippedByLiveCfg: true };
          }
          return { ok: true };
        },
      },
    };
    // First verify: evaluates once and records hostI18nSkippedByLiveCfg = true
    await daemon._verifyAndHealEntryUnlocked(entry);
    assert.equal(hostI18nEvalCount, 1);
    assert.equal(entry.hostI18nMounted, false);
    assert.equal(entry.hostI18nSkippedByLiveCfg, true);
    assert.equal(entry.lastHostI18nSig, 'auto:auto');

    // Second verify under same sig: MUST NOT re-evaluate hostI18nExpr (0 churn!)
    await daemon._verifyAndHealEntryUnlocked(entry);
    assert.equal(hostI18nEvalCount, 1, 'Repeated health checks under same sig must skip hostI18n heal');

    // Config changes to hostLocalization='off': sig changes -> guard clears and evaluates reverse mode
    currentCfg = { ...currentCfg, hostLocalization: 'off' };
    daemon.hostI18nExpr = '(() => ({ ok: true, status: "off-enforced" }))()';
    let offEvaluated = 0;
    const origEval = entry.session.evaluate;
    entry.session.evaluate = async (expr) => {
      if (expr.includes('off-enforced')) {
        offEvaluated += 1;
        return { ok: true, status: 'off-enforced' };
      }
      return origEval(expr);
    };
    await daemon._verifyAndHealEntryUnlocked(entry);
    assert.equal(offEvaluated, 1, 'Switching to hostLocalization="off" must bypass old skippedByLiveCfg sig');
    assert.equal(entry.hostI18nMounted, true);
    assert.equal(entry.hostI18nSkippedByLiveCfg, false);
    assert.equal(entry.lastHostI18nSig, 'off:auto');
  } finally {
    Intl.DateTimeFormat = origIntl;
    cdp._setWindowsUiLocaleReaderForTest(null);
    if (prevLcAll === undefined) delete process.env.LC_ALL; else process.env.LC_ALL = prevLcAll;
    if (prevLcMsg === undefined) delete process.env.LC_MESSAGES; else process.env.LC_MESSAGES = prevLcMsg;
    if (prevLang === undefined) delete process.env.LANG; else process.env.LANG = prevLang;
  }
});

test('[P0-2 & P1-2] buildHostI18nExpression skips subframes, foreign http localhost without DOM markers, and live localStorage English override', () => {
  const ch4Expr = cdp.buildHostI18nExpression({ hostLocalization: 'auto', language: 'vi' });

  // Subframe guard: window.self !== window.top
  const subEnv = createTestEnv();
  const subWin = { ...subEnv.win, top: {} };
  subWin.self = subWin;
  subWin.window = subWin;
  const subRes = vm.runInNewContext(ch4Expr, {
    window: subWin,
    globalThis: subWin,
    document: subEnv.doc,
    MutationObserver: subEnv.win.MutationObserver,
    setTimeout: subEnv.setTimeoutFn,
    clearTimeout: subEnv.clearTimeoutFn,
  });
  assert.equal(subRes.ok, false);
  assert.equal(subRes.status, 'skipped-subframe');

  // Foreign localhost app without DOM workbench markers
  const foreignEnv = createTestEnv();
  foreignEnv.win.location.href = 'http://127.0.0.1:3000/';
  foreignEnv.win.window = foreignEnv.win;
  foreignEnv.win.globalThis = foreignEnv.win;
  foreignEnv.win.self = foreignEnv.win;
  foreignEnv.win.top = foreignEnv.win;
  const foreignRes = vm.runInNewContext(ch4Expr, {
    window: foreignEnv.win,
    globalThis: foreignEnv.win,
    document: foreignEnv.doc,
    MutationObserver: foreignEnv.win.MutationObserver,
    setTimeout: foreignEnv.setTimeoutFn,
    clearTimeout: foreignEnv.clearTimeoutFn,
  });
  assert.equal(foreignRes.ok, false);
  assert.equal(foreignRes.status, 'skipped-non-host');

  // Live frontend cfg override (disk zh-CN vs frontend localStorage language='en')
  const liveEnEnv = createTestEnv();
  const btn = liveEnEnv.makeEl('button', { text: 'Settings' });
  liveEnEnv.doc.body.append(btn);
  liveEnEnv.win.window = liveEnEnv.win;
  liveEnEnv.win.globalThis = liveEnEnv.win;
  liveEnEnv.win.self = liveEnEnv.win;
  liveEnEnv.win.top = liveEnEnv.win;
  liveEnEnv.win.__agPrism = { getState: () => ({ cfg: { hostLocalization: 'auto', language: 'en' } }) };
  const enRes = vm.runInNewContext(ch4Expr, {
    window: liveEnEnv.win,
    globalThis: liveEnEnv.win,
    document: liveEnEnv.doc,
    MutationObserver: liveEnEnv.win.MutationObserver,
    setTimeout: liveEnEnv.setTimeoutFn,
    clearTimeout: liveEnEnv.clearTimeoutFn,
  });
  assert.equal(enRes.status, 'off');
  assert.equal(enRes.skippedByLiveCfg, true);
  assert.equal(btn.textContent, 'Settings');

  // HOST_I18N_REMOVE_EXPRESSION cleans attribute & factory
  liveEnEnv.doc.documentElement.setAttribute('data-ag-prism-host-i18n', 'active');
  liveEnEnv.win.__agPrismHostI18nFactory = {};
  vm.runInNewContext(cdp.HOST_I18N_REMOVE_EXPRESSION, {
    window: liveEnEnv.win,
    globalThis: liveEnEnv.win,
    document: liveEnEnv.doc,
  });
  assert.equal(liveEnEnv.doc.documentElement.getAttribute('data-ag-prism-host-i18n'), null);
  assert.equal(liveEnEnv.win.__agPrismHostI18nFactory, undefined);

  // buildConfigRefreshExpression includes immediate __agPrismHostI18n destroy on off
  const refreshExpr = cdp.buildConfigRefreshExpression({ hostLocalization: 'off', language: 'vi' });
  assert.ok(refreshExpr.includes('__agPrismHostI18n'));
});

test('[P0-3] sidebar user history titles, project names, editor tabs, title tag, and sidebar-split do NOT false-yield Layer 2a/2b', () => {
  const env = createTestEnv(1000);
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu', Cancel: 'Hủy' }, patterns: [] };

  const titleEl = env.makeEl('title', { text: 'Sửa lỗi kiến trúc frontend - Antigravity' });
  env.doc.head.append(titleEl);

  const split = env.makeEl('div', { attrs: { 'data-testid': 'sidebar-split' } });
  const sidebar = env.makeEl('aside');
  const projBtn = env.makeEl('button', { attrs: { 'data-testid': 'project-header' }, text: 'Dự án thử nghiệm' });
  const wsSwitch = env.makeEl('button', { attrs: { 'data-testid': 'workspace-switcher' }, text: 'Không gian kiểm thử' });
  const convList = env.makeEl('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
  for (const t of ['Sửa luồng đăng nhập', 'Tối ưu tốc độ build', 'Tái cấu trúc router', 'Kiểm thử model tự động', 'Kiểm tra quyền tài khoản']) {
    convList.append(env.makeEl('button', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: t }));
  }
  const navBtn = env.makeEl('button', { text: 'Settings' });
  const saveBtn = env.makeEl('button', { text: 'Save' });
  const cancelBtn = env.makeEl('button', { text: 'Cancel' });
  // Generic user titles must not trigger anchor false-positives
  const userTagBtn = env.makeEl('button', { text: 'Nhật ký kiểm thử model' });
  const userAutoBtn = env.makeEl('button', { text: 'Tiêu đề tạo tự động' });
  sidebar.append(projBtn, wsSwitch, convList, navBtn, saveBtn, cancelBtn, userTagBtn, userAutoBtn);

  const tabs = env.makeEl('div', { className: 'tabs-container' });
  tabs.append(env.makeEl('div', { className: 'tab-label', text: 'Tài liệu thiết kế.md' }));
  tabs.append(env.makeEl('div', { className: 'tab-label', text: 'Mô tả kiến trúc.md' }));

  split.append(sidebar, tabs);
  env.doc.body.append(split);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'auto',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  assert.equal(inst.getStatus().status, 'active', 'Must NOT yield due to localized sidebar/project/tabs');
  assert.equal(navBtn.textContent, 'Cài đặt');
  assert.equal(saveBtn.textContent, 'Lưu');
  assert.equal(projBtn.textContent, 'Dự án thử nghiệm');
  assert.equal(titleEl.textContent, 'Sửa lỗi kiến trúc frontend - Antigravity');

  // Layer 2b: async loaded conversation rows within 1200ms must NOT trigger yield!
  env.advanceTime(250);
  const asyncRow1 = env.makeEl('button', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: '\u5f02\u6b65\u52a0\u8f7d\u4f1a\u8bdd\u4e00' });
  const asyncRow2 = env.makeEl('button', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: '\u5f02\u6b65\u52a0\u8f7d\u4f1a\u8bdd\u4e8c' });
  convList.append(asyncRow1, asyncRow2);
  env.advanceTime(100);
  assert.equal(inst.getStatus().status, 'active', 'Layer 2b must ignore async conversation rows');

  inst.destroy();
});

test('[P0-4] detached nodes are pruned from WeakRef trackers and excluded from translatedCount', () => {
  const env = createTestEnv(1000);
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu', Cancel: 'Hủy' }, patterns: [] };

  const buttons = [];
  for (let i = 0; i < 10; i++) {
    const b = env.makeEl('button', { text: 'Settings' });
    buttons.push(b);
    env.doc.body.append(b);
  }

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });
  assert.equal(inst.getStatus().translatedCount, 10);

  // Detach 6 buttons (SPA route unmount)
  for (let i = 0; i < 6; i++) {
    buttons[i].isConnected = false;
    buttons[i].firstChild.isConnected = false;
  }
  assert.equal(inst.getStatus().translatedCount, 4, 'translatedCount must only count connected nodes');

  // Append disconnected node via mutation -> must not be translated
  const detachedBtn = env.makeEl('button', { text: 'Save' });
  detachedBtn.isConnected = false;
  detachedBtn.firstChild.isConnected = false;
  const liveBtn = env.makeEl('button', { text: 'Cancel' });
  env.doc.body.append(detachedBtn, liveBtn);
  env.advanceTime(50);
  assert.equal(detachedBtn.textContent, 'Save');
  assert.equal(liveBtn.textContent, 'Hủy');
  assert.equal(inst.getStatus().translatedCount, 5);

  inst.destroy();
});

test('[P0-5] React 19 multi-HostText interpolation updates cleanly without tearing sibling text nodes', () => {
  const env = createTestEnv(1000);
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  // Sibling interpolation: "All " + "3" + "s run as Flash."
  const flashDiv = env.makeEl('div');
  const f1 = env.makeText('All ');
  const f2 = env.makeText('3');
  const f3 = env.makeText('s run as Flash.');
  flashDiv.append(f1, f2, f3);

  // Countdown interpolation: "Resets in " + "5" + " minutes"
  const resetDiv = env.makeEl('div');
  const r1 = env.makeText('Resets in ');
  const r2 = env.makeText('5');
  const r3 = env.makeText(' minutes');
  resetDiv.append(r1, r2, r3);

  env.doc.body.append(flashDiv, resetDiv);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // f2 & r2 must NOT be cleared to ''
  assert.equal(f2.nodeValue, '3');
  assert.equal(r2.nodeValue, '5');

  // Simulate React updating interpolated numeric HostText nodes
  f2.nodeValue = '5';
  r2.nodeValue = '4';
  env.advanceTime(50);

  assert.equal(f2.nodeValue, '5');
  assert.equal(r2.nodeValue, '4');
  assert.ok(flashDiv.textContent.includes('5'), `Expected 5 in ${flashDiv.textContent}`);
  assert.ok(!resetDiv.textContent.includes('5 phút4'), `Must not tear into "5 phút4", got: ${resetDiv.textContent}`);

  inst.destroy();
  assert.equal(f1.nodeValue, 'All ');
  assert.equal(f2.nodeValue, '5');
  assert.equal(f3.nodeValue, 's run as Flash.');
});

test('[P1-A] Layer 3 handles childList (textContent) ping-pong and ignores single 5-button React refresh', () => {
  const env = createTestEnv(5000);
  const dict = {
    exact: { Settings: 'Cài đặt', Save: 'Lưu', Cancel: 'Hủy', Open: 'Mở', Close: 'Đóng', Copy: 'Sao chép' },
    patterns: [],
  };

  const buttons = ['Settings', 'Save', 'Cancel', 'Open', 'Close', 'Copy'].map((t) => env.makeEl('button', { text: t }));
  env.doc.body.append(...buttons);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // Single refresh of 5 buttons (recent.length === 1) must NOT trip global conflict-breaker
  const words = ['Settings', 'Save', 'Cancel', 'Open', 'Close'];
  for (let i = 0; i < 5; i++) {
    buttons[i].textContent = words[i];
  }
  env.advanceTime(50);
  assert.equal(inst.getStatus().status, 'active', 'Single refresh of 5 buttons must NOT trip conflict-breaker');
  assert.equal(buttons[0].textContent, 'Cài đặt');

  // Genuine childList (textContent) ping-pong 3 times on buttons[0] -> exempts buttons[0] without killing others
  for (let r = 0; r < 2; r++) {
    buttons[0].textContent = 'Settings';
    env.advanceTime(50);
  }
  assert.equal(inst.getStatus().status, 'active');
  assert.equal(buttons[0].textContent, 'Settings', '3-time childList ping-pong must exempt element');
  assert.equal(buttons[5].textContent, 'Sao chép');

  inst.destroy();
});

test('[P1-B] expanded safety boundaries block pills, thinking body panel, orchestrator selector, ces-/ag-anim-, and deep >128 trees while allowing thinking trigger title', () => {
  const env = createTestEnv();
  const dict = {
    exact: { Settings: 'Cài đặt', Save: 'Lưu', Copy: 'Sao chép', Auto: 'Tự động' },
    patterns: [{ regex: '^Thought\\s+for\\s+(\\d+(?:\\.\\d+)?)\\s*s$', replacement: 'Đã suy nghĩ $1 giây' }],
  };

  const convView = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const pillBtn = env.makeEl('button', { attrs: { 'data-testid': 'entity-pill' }, text: 'Settings' });
  const thinkWrap = env.makeEl('div');
  const thinkTrigger = env.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' }, text: 'Thought for 23s' });
  const thinkBody = env.makeEl('div');
  const thinkBodyPara = env.makeEl('p', { text: 'Save' });
  const thinkOverlay = env.makeEl('div', { className: 'ag-prism-thought-overlay', attrs: { 'data-op-thought': '1' }, text: 'Settings' });
  thinkBody.append(thinkBodyPara, thinkOverlay);
  thinkWrap.append(thinkTrigger, thinkBody);
  const msgBubble = env.makeEl('div', { attrs: { 'data-testid': 'user-message-bubble' } });
  msgBubble.append(env.makeEl('button', { text: 'Settings' }));
  const realChromeBtn = env.makeEl('button', { text: 'Copy' });
  convView.append(pillBtn, thinkWrap, msgBubble, realChromeBtn);

  const orchSel = env.makeEl('button', { attrs: { 'data-testid': 'model-selector-orchestrator' }, text: 'Auto' });
  const cesBox = env.makeEl('div', { className: 'ces-panel' });
  cesBox.append(env.makeEl('span', { text: 'Settings' }));
  const animBox = env.makeEl('div', { className: 'ag-anim-badge' });
  animBox.append(env.makeEl('span', { text: 'Save' }));

  // Deep >128-level tree -> Fail-Closed
  let deepRoot = env.makeEl('div');
  let cur = deepRoot;
  for (let i = 0; i < 132; i++) {
    const nxt = env.makeEl('div');
    cur.append(nxt);
    cur = nxt;
  }
  const deepLeaf = env.makeEl('span', { text: 'Settings' });
  cur.append(deepLeaf);

  env.doc.body.append(convView, orchSel, cesBox, animBox, deepRoot);

  const inst = runtime.mountHostI18n({ root: env.win, doc: env.doc, dict, mode: 'on' });
  assert.equal(pillBtn.textContent, 'Settings');
  assert.equal(thinkTrigger.textContent, 'Đã suy nghĩ 23 giây');
  assert.equal(thinkBodyPara.textContent, 'Save', 'Expanded thinking body panel must stay strictly protected');
  assert.equal(thinkOverlay.textContent, 'Settings', 'Thought translator overlay must stay strictly protected');
  assert.equal(msgBubble.textContent, 'Settings');
  assert.equal(orchSel.textContent, 'Auto');
  assert.equal(cesBox.textContent, 'Settings');
  assert.equal(animBox.textContent, 'Save');
  assert.equal(deepLeaf.textContent, 'Settings', '>128 depth must Fail-Closed');
  assert.equal(realChromeBtn.textContent, 'Sao chép');

  inst.destroy();
});

test('[P1-C, P1-D, P1-E, P1-F] hover trailing tooltip, post-1200ms observer hibernation, yielded destroy(), and attribute dynamic switch', () => {
  const env = createTestEnv(1000);
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu', Expand: 'Mở rộng', Collapse: 'Thu gọn', Copy: 'Sao chép' }, patterns: [] };

  const rootApp = env.makeEl('div', { id: 'root' });
  const bigParent = env.makeEl('div');
  for (let i = 0; i < 10; i++) bigParent.append(env.makeEl('span', { text: `Item ${i}` }));
  const hoverBtn = env.makeEl('button', { text: 'Settings', attrs: { 'aria-label': 'Expand' } });
  bigParent.append(hoverBtn);
  rootApp.append(bigParent);
  env.doc.body.append(rootApp);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // [P1-F] Host dynamically changes attribute from 'Expand' (translated 'Mở rộng') to 'Collapse' -> 'Thu gọn'
  hoverBtn.setAttribute('aria-label', 'Collapse');
  inst.scan();
  assert.equal(hoverBtn.getAttribute('aria-label'), 'Thu gọn');

  // [P1-C] Rapid hover within 120ms schedules trailing timer for delayed tooltip
  env.doc.dispatchEvent({ type: 'pointerenter', target: hoverBtn });
  env.advanceTime(30);
  const tooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'Copy' });
  env.doc.body.append(tooltip);
  env.doc.dispatchEvent({ type: 'pointerenter', target: hoverBtn });
  env.advanceTime(200);
  assert.equal(tooltip.textContent, 'Sao chép', 'Trailing hover timer must translate delayed tooltip');

  // [P1-D] After 1200ms Layer 2b window, blur disconnects MutationObserver completely
  env.advanceTime(1500);
  env.win.dispatchEvent({ type: 'blur' });
  assert.equal(env.observerInstances[0].connected, false, 'Observer must disconnect on blur after Layer 2b window');
  const hiddenBtn = env.makeEl('button', { text: 'Save' });
  env.doc.body.append(hiddenBtn);
  env.advanceTime(100);
  assert.equal(hiddenBtn.textContent, 'Save');
  env.win.dispatchEvent({ type: 'focus' });
  assert.equal(env.observerInstances[0].connected, true, 'Observer must reconnect on focus');
  assert.equal(hiddenBtn.textContent, 'Lưu');

  // [P1-F] destroy() restores dynamic attribute to 'Collapse', NOT stale 'Expand'
  inst.destroy();
  assert.equal(hoverBtn.getAttribute('aria-label'), 'Collapse');

  // [P1-E] yielded state destroy() resets status to 'off' and removes root attribute
  const yEnv = createTestEnv();
  yEnv.win.__AGY_I18N_INITIALIZED__ = true;
  const yInst = runtime.mountHostI18n({ root: yEnv.win, doc: yEnv.doc, dict, mode: 'auto' });
  assert.equal(yInst.getStatus().status, 'yielded');
  assert.equal(yEnv.doc.documentElement.getAttribute('data-ag-prism-host-i18n'), 'yielded');
  yInst.destroy();
  assert.equal(yInst.getStatus().status, 'off');
  assert.equal(yInst.getStatus().yielded, false);
  assert.equal(yEnv.doc.documentElement.getAttribute('data-ag-prism-host-i18n'), null);

  // Re-mounting over existing instance destroys old instance cleanly
  const yInst2 = runtime.mountHostI18n({ root: yEnv.win, doc: yEnv.doc, dict, mode: 'on' });
  assert.equal(yInst2.getStatus().status, 'active');
  yInst2.destroy();
});

test('[P1-1 & P2-1] settings-panel shows yield hint only when mode=auto, and daemon verifyAndHealEntry heals missing hostI18nScriptId & checks evalRes.ok', () => {
  const env = createTestEnv();
  const dialog = env.makeEl('div', { attrs: { role: 'dialog' } });
  const panel = env.makeEl('div', { className: 'p-6' });
  panel.append(env.makeEl('h2', { text: 'Appearance' }), env.makeEl('div', { className: 'space-y-2' }));
  dialog.append(panel);
  env.doc.body.append(dialog);
  env.doc.documentElement.setAttribute('data-ag-prism-host-i18n', 'yielded');

  const origDoc = globalThis.document;
  globalThis.document = env.doc;
  try {
    settingsPanel.mountOrSyncSettingsSection({
      version: '1.0.4',
      getLang: () => 'vi',
      uiText: (l) => i18nLocales.getUiStrings(l),
      isZh: () => false,
      i18nCore,
      formatSettingsSummary: () => 'Obsidian · Bạch tinh · Đầy đủ',
      resolveSettingRowActiveValue: (k) => (k === 'hostLocalization' ? 'off' : undefined),
      isSettingButtonMatch: (k, vJson, cur) => vJson === JSON.stringify(cur),
      saveSetting: () => {},
      saveSettingsBatch: () => {},
      getThoughtTranslateMode: () => 'off',
      handledGroupClicks: new WeakSet(),
      runSettingsGroupGlide: () => {},
      runGuardedMut: (fn) => fn(),
    });
    env.doc.getElementById('ag-cs-settings-sec')?.__ensureFoldBody?.();
  } finally {
    globalThis.document = origDoc;
  }

  const descOff = env.doc.querySelector('[data-ag-cs-row="hostLocalization"] [data-k="d"]').textContent;
  assert.equal(descOff.includes('tự động nhường'), false, 'Yield hint must NOT appear when hostLocalization=off');

  const daemonHealSrc =
    fs.readFileSync(path.join(ROOT, 'src', 'daemon', 'session-heal.mjs'), 'utf8') +
    '\n' +
    fs.readFileSync(path.join(ROOT, 'src', 'daemon', 'session-heal-channels.mjs'), 'utf8');
  assert.ok(daemonHealSrc.includes('!probe.hasHostI18n || !entry.hostI18nScriptId'));
  assert.ok(daemonHealSrc.includes('if (evalRes && evalRes.ok)'));
});

test('[P2-2 & P2-4] ReDoS patterns complete in linear time, English sentences are uncorrupted, and __proto__ text is safe', () => {
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));
  const engine = runtime.createHostI18nEngine(dict);

  // Ordinary English sentences must not be partially corrupted by anchored patterns #52-#56, #79, #142, #143
  assert.equal(engine.translate('Build takes 5 minutes to finish'), null);
  assert.equal(engine.translate('My task finished yesterday'), null);
  assert.equal(engine.translate('Run MOSS server finished'), 'Run MOSS server đã hoàn tất');
  assert.equal(engine.translate('When ready, It requires Docker to be installed.'), null);
  assert.equal(engine.translate('5 minutes'), '5 phút');
  assert.equal(engine.translate('Timer has expired'), 'Bộ hẹn giờ đã hết hạn');
  assert.equal(engine.translate('It requires Docker Desktop to be installed.'), 'Cần cài đặt Docker Desktop để chạy.');

  // ReDoS adversarial input stress test (< 50ms)
  const t0 = performance.now();
  assert.equal(engine.translate(' '.repeat(30000) + 'X'), null);
  assert.equal(engine.translate('It requires ' + 'a '.repeat(5000) + 'X'), null);
  assert.equal(engine.translate('Save ' + 'a '.repeat(5000) + 'Ctrl+S'), null);
  assert.equal(engine.translate('Settings' + ' '.repeat(2100)), null);
  for (const idx of [52, 53, 54, 55, 56, 79, 83, 142, 143, 195, 196, 197, 198]) {
    const re = new RegExp(dict.patterns[idx].regex);
    re.test(' '.repeat(30000) + 'finished');
    re.test(' '.repeat(30000) + 'X');
    re.test('a' + ' '.repeat(30000) + 'X');
    re.test('a '.repeat(5000) + 'X');
    re.test('It requires ' + 'a '.repeat(2000) + '!');
  }
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 100, `ReDoS stress test took too long: ${elapsed.toFixed(2)}ms`);

  // __proto__ text must not crash or misbehave in Layer 2 or engine
  const env = createTestEnv();
  const nav = env.makeEl('nav');
  nav.append(env.makeEl('button', { text: '__proto__' }), env.makeEl('button', { text: 'constructor' }));
  env.doc.body.append(nav);
  const inst = runtime.mountHostI18n({ root: env.win, doc: env.doc, dict, mode: 'auto' });
  assert.equal(inst.getStatus().status, 'active');
  assert.equal(engine.translate('__proto__'), null);
  inst.destroy();
});

function createBruteForceReferenceTranslator(dictData) {
  const exactDict = dictData.exact || {};
  const patterns = (dictData.patterns || []).concat(dictData.rules || []).map((p) => ({
    regex: new RegExp(p.regex),
    replacement: p.replacement,
  }));
  const translatedValues = Object.create(null);
  for (const k of Object.keys(exactDict)) translatedValues[exactDict[k]] = true;
  const hasOwn = Object.prototype.hasOwnProperty;
  const ZH_CHAR_RE = /[\u4e00-\u9fa5]/;
  const EN_ALPHA_RE = /[a-zA-Z]/;

  function applyPatternsBrute(text) {
    for (let idx = 0; idx < patterns.length; idx++) {
      const pat = patterns[idx];
      pat.regex.lastIndex = 0;
      if (pat.regex.test(text)) {
        pat.regex.lastIndex = 0;
        let result = text.replace(pat.regex, pat.replacement);
        for (let pi = 0; pi < patterns.length; pi++) {
          patterns[pi].regex.lastIndex = 0;
          if (patterns[pi].regex.test(result)) {
            patterns[pi].regex.lastIndex = 0;
            result = result.replace(patterns[pi].regex, patterns[pi].replacement);
          }
        }
        return result;
      }
    }
    return null;
  }

  return function bruteTranslate(rawStr) {
    if (!rawStr || typeof rawStr !== 'string' || rawStr.length > 2048) return null;
    const normalized = rawStr.replace(/\s+/g, ' ').trim();
    if (!normalized) return null;
    if (hasOwn.call(exactDict, normalized)) return exactDict[normalized];
    if (!EN_ALPHA_RE.test(normalized)) return null;
    if (translatedValues[normalized]) return null;
    if (ZH_CHAR_RE.test(normalized) && !/[a-zA-Z]{2,}/.test(normalized)) return null;

    const patRes = applyPatternsBrute(normalized);
    if (patRes !== null) return patRes;

    const punctuationMatch = normalized.match(/^([\w\s\-\/]+)([:…\.\?!]+)$/);
    if (punctuationMatch) {
      const base = punctuationMatch[1].trim();
      const punc = punctuationMatch[2];
      if (hasOwn.call(exactDict, base)) return exactDict[base] + punc;
    }

    const hotkeyMatch = normalized.match(
      /(\((?:Ctrl|Cmd|Alt|Shift)\+[^\s\)]+\)|\b(?:Ctrl|Cmd|Alt|Shift)\+[\w;:,\\/+\-]+)$/i
    );
    if (hotkeyMatch && hotkeyMatch.index > 0) {
      const cmdBase = normalized.slice(0, hotkeyMatch.index).trim();
      const hotkey = hotkeyMatch[1].trim();
      if (cmdBase && /^[\w\s\-\/]+$/.test(cmdBase) && hasOwn.call(exactDict, cmdBase)) {
        return exactDict[cmdBase] + ' ' + hotkey;
      }
    }

    if (
      normalized.includes('. ') ||
      normalized.includes('! ') ||
      normalized.includes('? ')
    ) {
      const sentences = normalized.split(/([.!?]\s+)/);
      let anyTranslated = false;
      let allTranslated = true;
      const translatedParts = [];
      for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
        const part = sentences[sIdx];
        const trimmedPart = part.trim();
        if (!trimmedPart || /^[.!?\s]+$/.test(part)) {
          translatedParts.push(part);
          continue;
        }
        let transPart =
          (hasOwn.call(exactDict, trimmedPart) ? exactDict[trimmedPart] : null) ||
          (hasOwn.call(exactDict, trimmedPart + '.') ? exactDict[trimmedPart + '.'] : null);
        if (!transPart) transPart = applyPatternsBrute(trimmedPart);
        if (!transPart) {
          const pMatch = trimmedPart.match(/^([\w\s\-\/]+)([:…\.\?!]+)$/);
          if (pMatch && hasOwn.call(exactDict, pMatch[1].trim())) {
            transPart = exactDict[pMatch[1].trim()] + pMatch[2];
          }
        }
        if (transPart) {
          anyTranslated = true;
          translatedParts.push(transPart);
        } else {
          allTranslated = false;
          translatedParts.push(part);
        }
      }
      if (anyTranslated && allTranslated) {
        return translatedParts.join('').replace(/([.!?])[.!?]+(\s*)/g, '$1$2').trim();
      }
    }
    return null;
  };
}

test('[Perf-1] pattern precheck index + bounded LRU unitCache (<= 2048) matches 405 brute-force patterns 100% byte-for-byte across full corpus + 250+ edge strings', () => {
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));
  const brute = createBruteForceReferenceTranslator(dict);
  const engine = runtime.createHostI18nEngine(dict);

  const edgeAndPatternCorpus = [
    ...Object.keys(dict.exact),
    ...Object.values(dict.exact).slice(0, 120),
    'Thought for 1h 23m 45.6s',
    'Thought for 2h 10m',
    'Thought for 3h',
    'Thought for 12m 3.5s',
    'Thought for 5m',
    'Thought for 0.8s',
    'See all (18)',
    'See all 9',
    '(4 subagents)',
    '(1 subagent)',
    '7 subagents',
    '1 subagent',
    '5 seconds ago',
    '1 second ago',
    '12 minutes ago',
    '3 hours ago',
    '2 days ago',
    '4 weeks ago',
    '6 months ago',
    '2 years ago',
    '15s ago',
    '8M ago',
    '2h ago',
    '9d ago',
    '09:15 / 12:30',
    '01:02:03 / 04:05:06',
    'Jan 5 - Feb 19',
    'Mar 3 – 12',
    'Apr 14, 2026, 10:30:00 AM',
    'Dec 1, 9:05 PM',
    'Nov 21, 2026',
    'Oct 8',
    'AM 09:30',
    'PM 11:05',
    '10:45 PM',
    '08:00:12 AM',
    '84.5% of the customization budget is available.',
    '100% of the customization budget is available',
    'of the customization budget is available.',
    'Show 6 breakdowns',
    'Hide 1 breakdown',
    'You have used some of your weekly limit, it will fully refresh in 3 days.',
    'You have used some of your 5 hour limit, it will fully refresh in 2h 10m.',
    'You have used some of your 5-hour limit, it will fully refresh in 45m',
    'You have hit your 5-hour limit, so the weekly limit does not currently apply. Your 5-hour limit will refresh in 1h.',
    'You have hit your 5-hour limit, it will refresh in 2h 15m. If on a supported paid plan, you can use AI credits in the interim.',
    'You have hit your weekly limit, it will refresh in 4 days',
    '3 days, 4 hours',
    '2 hours, 15 minutes',
    '7 days',
    '1 hour',
    '45 minutes',
    '12 files changed',
    '40 insertions(+)',
    '8 deletions(-)',
    'Step 2 of 5',
    'Task 7 running',
    'Saved at 14:22:09',
    '3 active subagents',
    'Created 4 files',
    'Modified 1 file',
    'Thinking for 1h 2m 3s',
    'Thinking for 2m 10s',
    'Stopped after 8 steps',
    'Scan the code to open this device in ',
    'to browse the store, or add a custom server via the MCP config.',
    'Also includes global settings when working in this project',
    'Mode: Inherit General',
    'It requires Docker Desktop to be installed.',
    'Configure browser subagent',
    'Configure the browser subagent.',
    'Configure the browser subagent. It requires Chrome',
    'It requires',
    'Manage project folders, agent settings, and permissions.',
    'No folders added yet',
    '+ Add Folder',
    'Permanently delete my-workspace?',
    'Shortcuts for quick navigation and control.',
    'for quick navigation and control',
    'LAYOUT CONTROLS',
    'Layout CONTROLS',
    'Attach screenshot (optional)',
    'Attach a screenshots (optional)',
    'Please list the steps to reproduce the issue',
    'Describe the bug you encountered...',
    'Describe the bug you encountered',
    'STEPS TO REPRODUCE',
    'Steps to Reproduce',
    'Steps to reproduce',
    'Enter Queues after the turn',
    'Alt+Enter Sends immediately',
    'Shift+Enter On empty prompt, sends next in queue',
    'Ctrl+Enter Queues after the turn',
    'Cmd+Enter Sends immediately',
    'On empty prompt, sends next in queue',
    'Queues after the turn',
    'Sends immediately',
    'Models within this group: Gemini, Claude',
    'Inherits default settings.',
    'Inherits your General settings',
    'Your quota for this model is running low.',
    'Your quota for this model has run out',
    'View Usage',
    'Sends after agent finishes working.',
    'Send Now',
    'Select Project Ctrl+K',
    'Select Model Cmd+M',
    'Cancel (Ctrl+C)',
    'Copy Project Name',
    '4 tasks running',
    'Ran npm test',
    'Explored 12 files',
    'Explored src/core',
    'Edited cdp.js',
    'Viewed README.md',
    'Ran 3 commands',
    'Explored 2 tasks',
    'Timed 30 seconds',
    'Timed 5 minutes',
    '  Timer has expired',
    'Inherits your "General" settings when working in this project.',
    'Browser settings have moved to the Browser section of General settings.',
    'Worked for 1h 5m 9s',
    'Stopped after 2d 3h 4m',
    'Worked for 1d 2h 3m',
    'Message from coordinator',
    'Executing task: lint & test',
    'Record Audio Ctrl+R',
    'Create New Project',
    'Create Project',
    'New Terminal Ctrl+Shift+`',
    'Add Terminal Ctrl+Shift+P',
    'Add Context @file',
    '2 agents running',
    'Inherits your global permissions when working in this project.',
    'Also includes Global Permissions when working in this project. Learn more.',
    'Resets in 2d 5h 12m.',
    'resets in 4h, 20m',
    'Resets in 15 mins, 30 secs',
    'Resets in less than a minute.',
    'resets in a few seconds',
    'Resets soon.',
    'Refreshes in 1d 2h 3m',
    'refreshes in 10m',
    'Refreshes soon',
    'All scheduled tasks run as Flash.',
    'All plugins run as Pro.',
    'All automations run as Carbon.',
    'Search tasks...',
    'Search conversations…',
    'Project + Worktree',
    'Workspace + Worktree',
    'Undo to this point.',
    'Undo to here',
    'Failed to add plugin. Please try again.',
    'Failed to add plugin',
    'Mark all 12 conversations as read',
    'Mark 1 conversation as read',
    'Are you sure you want to mark all 8 conversations as read? This action cannot be undone.',
    '5 active conversations',
    '3 archived conversations',
    'Try Remote Control',
    '14 tools enabled',
    '2 tools disabled',
    'Disable bash tool for guest',
    'Enable mcp tool for workspace',
    'See less in Sidebar',
    'More actions for Agent',
    'Unnamed agent 3',
    'Unnamed Skill 1',
    'UI Extension 2',
    'Automation 4',
    'Rule 9',
    'GitHub MCP, setup required',
    'Model quota will refresh on May 1.',
    'Your quota will refresh on tomorrow.',
    '12,345 / 256,000 tokens (4.8%)',
    '(8,192 tokens) 3.2%',
    '(1,024 tokens)',
    'Rules: 1,240 tokens',
    'Custom Group: 512 tokens',
    '3 demoted',
    '2 excluded',
    '1 tool excluded',
    '8 tools',
    '2 rules exceeded the rules budget and were demoted from full inline content to a file-path pointer.',
    '1 item in MCP exceeded the customization budget and was excluded from context.',
    'Send feedback as user@example.com',
    'Branch feat/host-i18n-v2.0',
    'All changes since main',
    '3 commits to push',
    '1 commit to pull',
    'Send message Enter',
    'Send Message (Cmd+Enter)',
    'Settings:',
    'Save...',
    'Cancel?',
    'Open Settings (Ctrl+,)',
    'Settings Ctrl+Shift+P',
    'Settings. Save! Cancel?',
    'Save. Cancel.',
    '',
    '   ',
    '123456',
    'C:\\projects\\demo-app\\src\\index.js',
    '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
    'v1.0.4-rc.2+build.20261121',
    '__proto__',
    'constructor',
    'hasOwnProperty',
    'A'.repeat(600),
  ];

  // Add 220 diverse unmatched/near-miss boundary strings (optional quantifiers, partial anchors, multi-sentence docs)
  for (let i = 0; i < 220; i++) {
    edgeAndPatternCorpus.push(
      `Experimental option #${i}: Controls whether background worker #${i} caches AST symbols. Requires restart when toggled.`
    );
    edgeAndPatternCorpus.push(`Thought about ${i} items without matching duration format`);
    edgeAndPatternCorpus.push(`Janitor ${i} cleaned 10 rooms - Decibel ${i}`);
  }

  assert.ok(edgeAndPatternCorpus.length >= 4200, `Corpus should be comprehensive, got ${edgeAndPatternCorpus.length}`);

  for (const sample of edgeAndPatternCorpus) {
    const expected = brute(sample);
    const actual = engine.translate(sample);
    assert.strictEqual(actual, expected, `Mismatch for input ${JSON.stringify(sample)}: actual=${actual} vs expected=${expected}`);
  }

  // Verify bounded LRU unitCache stores null negative hits and strictly caps size <= 2048
  assert.equal(engine.maxCacheSize, 2048);
  for (let i = 0; i < 2600; i++) {
    const missKey = `Unmatched unique setting description line item #${i} with English words`;
    assert.equal(engine.translate(missKey), null);
  }
  assert.ok(engine.unitCache.size <= 2048, `unitCache must stay bounded <= 2048, got ${engine.unitCache.size}`);
  const recentMiss = 'Unmatched unique setting description line item #2599 with English words';
  assert.equal(engine.unitCache.has(recentMiss), true, 'Negative null result must be cached in unitCache');
  assert.equal(engine.unitCache.get(recentMiss), null);
});

test('[Perf-2] 500 unmatched long English descriptions run significantly faster with index + negative cache (0 regex on warm pass) & O(1) boundary depth propagation', () => {
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));
  const brute = createBruteForceReferenceTranslator(dict);
  const engine = runtime.createHostI18nEngine(dict);

  const unmatchedDescriptions = Array.from({ length: 500 }, (_, i) =>
    `Configure workspace indexing strategy for partition #${i}. When enabled, background watchers coalesce rapid filesystem events and skip generated build directories during active compilation.`
  );

  // Warm up JIT minimally
  for (let i = 0; i < 10; i++) {
    brute(unmatchedDescriptions[i]);
  }

  const tBrute0 = performance.now();
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < unmatchedDescriptions.length; i++) {
      assert.equal(brute(unmatchedDescriptions[i]), null);
    }
  }
  const bruteElapsedMs = performance.now() - tBrute0;

  const tOpt0 = performance.now();
  // Pass 1: cold pass (exercises first-char bucket + literal anchor indexOf precheck + multi-sentence break)
  for (let i = 0; i < unmatchedDescriptions.length; i++) {
    assert.equal(engine.translate(unmatchedDescriptions[i]), null);
  }
  const optColdMs = performance.now() - tOpt0;

  // Instrument regex.test to prove 0 regex executions on subsequent passes via negative unitCache
  let warmRegexCalls = 0;
  const origTests = engine.patterns.map((p) => p.regex.test);
  for (const p of engine.patterns) {
    const orig = p.regex.test;
    p.regex.test = function (str) {
      warmRegexCalls++;
      return orig.call(this, str);
    };
  }

  let optWarmMs = 0;
  try {
    const tWarm0 = performance.now();
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < unmatchedDescriptions.length; i++) {
        assert.equal(engine.translate(unmatchedDescriptions[i]), null);
      }
    }
    optWarmMs = performance.now() - tWarm0;
  } finally {
    engine.patterns.forEach((p, idx) => {
      p.regex.test = origTests[idx];
    });
  }

  const optTotalMs = optColdMs + optWarmMs;
  assert.equal(warmRegexCalls, 0, 'Second encounter of unmatched strings must hit negative unitCache with 0 regex executions');
  assert.ok(
    optTotalMs < bruteElapsedMs * 0.45,
    `Expected indexed + negative-cached engine (${optTotalMs.toFixed(2)}ms) to be >2.2x faster than brute-force (${bruteElapsedMs.toFixed(2)}ms)`
  );

  // Verify O(1) amortized boundary depth propagation eliminates O(N * D) repeated parent walks
  const env = createTestEnv();
  let cur = env.doc.body;
  for (let d = 0; d < 35; d++) {
    const wrap = env.makeEl('div');
    cur.append(wrap);
    cur = wrap;
  }
  let parentReads = 0;
  const countWrappedParent = (node) => {
    let _p = node.parentElement;
    Object.defineProperty(node, 'parentElement', {
      get() {
        parentReads++;
        return _p;
      },
      set(v) {
        _p = v;
      },
      configurable: true,
    });
  };
  let anc = cur;
  while (anc && anc !== env.doc.documentElement) {
    countWrappedParent(anc);
    anc = anc.parentNode;
  }
  for (let i = 0; i < 80; i++) {
    const btn = env.makeEl('button', { text: 'Settings' });
    cur.append(btn);
    countWrappedParent(btn);
  }
  parentReads = 0;
  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict: { exact: { Settings: 'Cài đặt' }, patterns: [] },
    mode: 'on',
  });
  assert.equal(inst.getStatus().translatedCount, 80);
  // Old O(N * D) climbed 35 ancestors * (80 elements + 80 text nodes) > 5,600 parentElement reads.
  // Amortized O(1) propagation only reads parentElement for applyTextWrite conflict state (~80 reads).
  assert.ok(parentReads < 350, `Expected amortized O(1) parent reads (< 350), got ${parentReads}`);
  inst.destroy();
});

test('[Perf-3] scanFloatingContainers skips [role="dialog"] & dialog portals, performs 0 disconnect/reconnect when empty, and hoverHandler early-exits on dialog body', () => {
  const env = createTestEnv(1000);
  const dict = {
    exact: { Settings: 'Cài đặt', Save: 'Lưu', Copy: 'Sao chép', Open: 'Mở', Delete: 'Xóa' },
    patterns: [],
  };

  const topBtn = env.makeEl('button', { text: 'Settings' });
  const dialog = env.makeEl('div', { attrs: { role: 'dialog' } });
  const dialogBody = env.makeEl('div', { className: 'p-6' });
  for (let i = 0; i < 6; i++) dialogBody.append(env.makeEl('div', { text: `Section ${i}` }));
  const dialogLabel = env.makeEl('span', { text: 'Save' });
  dialogBody.append(dialogLabel);
  dialog.append(dialogBody);

  const dialogPortal = env.makeEl('div', { attrs: { 'data-floating-ui-portal': '' } });
  const innerDialog = env.makeEl('div', { attrs: { role: 'dialog' } });
  const innerDialogSpan = env.makeEl('span', { text: 'Open' });
  innerDialog.append(innerDialogSpan);
  dialogPortal.append(innerDialog);

  const ignoredPrism = env.makeEl('div', { className: 'ag-cs-panel', text: 'Copy' });
  env.doc.body.append(topBtn, dialog, dialogPortal, ignoredPrism);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  assert.equal(dialogLabel.textContent, 'Lưu');
  assert.equal(innerDialogSpan.textContent, 'Mở');

  // Quietly reset raw _nodeValue without firing MO to detect if hover/scanFloatingContainers re-scans dialogs
  dialogLabel.firstChild._nodeValue = 'Save';
  innerDialogSpan.firstChild._nodeValue = 'Open';

  const obs = env.observerInstances[0];
  let disconnectCalls = 0;
  let observeCalls = 0;
  const origDisconnect = obs.disconnect.bind(obs);
  const origObserve = obs.observe.bind(obs);
  obs.disconnect = () => {
    disconnectCalls++;
    origDisconnect();
  };
  obs.observe = (t, o) => {
    observeCalls++;
    origObserve(t, o);
  };

  // 1. Hovering disconnected node, Prism-owned node, [role="dialog"] root, or dialog layout container -> early exit (0 timers, 0 disconnect)
  const detached = env.makeEl('button', { text: 'Delete' });
  detached.isConnected = false;
  env.doc.dispatchEvent({ type: 'pointerenter', target: detached });
  env.doc.dispatchEvent({ type: 'pointerenter', target: ignoredPrism });
  env.doc.dispatchEvent({ type: 'pointerenter', target: dialog });
  env.doc.dispatchEvent({ type: 'pointerenter', target: dialogBody });
  assert.equal(env.timers.size, 0, 'Early-exited pointerenter must not schedule hover timers');
  assert.equal(disconnectCalls, 0);
  assert.equal(observeCalls, 0);

  // 2. Hovering topBtn runs leading target scan (1 disconnect/observe), then trailing scanFloatingContainers finds 0 non-dialog candidates -> 0 extra disconnect/observe!
  env.advanceTime(200);
  disconnectCalls = 0;
  observeCalls = 0;
  env.doc.dispatchEvent({ type: 'pointerenter', target: topBtn });
  assert.equal(disconnectCalls, 1, 'Leading small-target hover scan runs once');
  assert.equal(observeCalls, 1);

  // Now advance past trailing 50ms timer -> scanFloatingContainers runs with only dialog & dialogPortal in DOM
  disconnectCalls = 0;
  observeCalls = 0;
  env.advanceTime(100);
  assert.equal(disconnectCalls, 0, 'scanFloatingContainers with empty non-dialog candidates must do 0 disconnectObserver()');
  assert.equal(observeCalls, 0, 'scanFloatingContainers with empty non-dialog candidates must do 0 reconnectObserver()');
  assert.equal(dialogLabel.textContent, 'Save', '[role="dialog"] must NOT be re-scanned by scanFloatingContainers');
  assert.equal(innerDialogSpan.textContent, 'Open', '[data-floating-ui-portal] wrapping [role="dialog"] must NOT be re-scanned');

  // 3. Genuine small floating listbox / menu portal still translates cleanly
  const listbox = env.makeEl('div', { attrs: { role: 'listbox' } });
  const optItem = env.makeEl('div', { attrs: { role: 'option' }, text: 'Delete' });
  listbox.append(optItem);
  env.doc.body.append(listbox);
  // Simulate un-observed late render by resetting before hover trailing scan
  env.timers.clear();
  env.advanceTime(200);
  const latePopup = env.makeEl('div', { attrs: { 'data-floating-ui-portal': '' } });
  const lateMenu = env.makeEl('div', { attrs: { role: 'menu' }, text: 'Copy' });
  latePopup.append(lateMenu);
  // Insert while observer temporarily off to prove scanFloatingContainers itself translates both without duplicate work
  origDisconnect();
  obs.connected = true;
  observingHack: {
    env.doc.body.childNodes.push(latePopup);
    latePopup.parentElement = env.doc.body;
    latePopup.parentNode = env.doc.body;
  }
  env.doc.dispatchEvent({ type: 'pointerenter', target: topBtn });
  env.advanceTime(120);
  assert.equal(lateMenu.textContent, 'Sao chép', 'Non-dialog floating portal / menu must still translate on hover');

  inst.destroy();
});

test('[Perf-4] macOS data-ag-cs-win-blur="1" 0fps hibernation & wake, streaming MO fast-path 0-rAF, and 5ms / <=80-node time-slicing', () => {
  let perfClock = 1000;
  const env = createTestEnv(1000);
  const dict = {
    exact: { Settings: 'Cài đặt', Save: 'Lưu', Cancel: 'Hủy', Copy: 'Sao chép', Open: 'Mở' },
    patterns: [],
  };

  const convView = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const prose = env.makeEl('div', { className: 'markdown-body' });
  const streamText = env.makeText('Streaming token 0');
  const streamP = env.makeEl('p');
  streamP.append(streamText);
  prose.append(streamP);
  convView.append(prose);
  env.doc.body.append(convView);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'auto',
    nowFn: env.nowFn,
    perfNowFn: () => perfClock,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // Advance past 1200ms Layer 2b window
  env.advanceTime(1300);
  assert.equal(env.timers.size, 0);

  // 1. Streaming MO fast-path: 40 characterData + childList mutations inside conversation prose must queue 0 rAFs!
  for (let i = 1; i <= 40; i++) {
    streamText.nodeValue = `Streaming token ${i} Settings Save`;
    prose.append(env.makeEl('span', { text: 'Cancel' }));
  }
  env.flushObservers();
  assert.equal(env.timers.size, 0, 'Streaming mutations inside ignored/conversation prose must fast-skip with 0 rAF scheduled');

  // 2. macOS CalculateNativeWinOcclusion: data-ag-cs-win-blur="1" triggers true MO disconnect 0fps sleep
  env.doc.documentElement.setAttribute('data-ag-cs-win-blur', '1');
  const sleepBtn = env.makeEl('button', { text: 'Save' });
  env.doc.body.append(sleepBtn);
  env.flushObservers();
  assert.equal(env.observerInstances[0].connected, false, 'MO must disconnect when data-ag-cs-win-blur="1" is detected');
  assert.equal(env.timers.size, 0, '0 rAF/timers while hibernating on data-ag-cs-win-blur="1"');
  assert.equal(sleepBtn.textContent, 'Save');

  // Clearing data-ag-cs-win-blur and firing focus immediately wakes, reconnects MO, and catches up missed DOM
  env.doc.documentElement.removeAttribute('data-ag-cs-win-blur');
  env.win.dispatchEvent({ type: 'focus' });
  assert.equal(env.observerInstances[0].connected, true, 'MO must reconnect immediately when win-blur clears on focus');
  assert.equal(sleepBtn.textContent, 'Lưu', 'Missed button during win-blur hibernation must translate on wake');

  // 3. Frame node cap (<= 80 nodes/frame): inserting 180 buttons processes at most 80 in frame 1, finishing across frames
  const bulkBtns = [];
  for (let i = 0; i < 180; i++) {
    const b = env.makeEl('button', { text: 'Copy' });
    bulkBtns.push(b);
    env.doc.body.append(b);
  }
  env.flushObservers();
  assert.ok(env.timers.size >= 1, 'Pending rAF scheduled for bulk mutation');
  env.flushRafOnly();
  const translatedAfterFrame1 = bulkBtns.filter((b) => b.textContent === 'Sao chép').length;
  assert.ok(
    translatedAfterFrame1 > 0 && translatedAfterFrame1 <= 80,
    `Single frame must cap at <= 80 nodes, got ${translatedAfterFrame1}`
  );
  env.advanceTime(100);
  assert.equal(bulkBtns.filter((b) => b.textContent === 'Sao chép').length, 180, 'All 180 buttons finish across subsequent rAF frames');

  // 4. Time-slice budget (< 5ms/frame): simulate 1.5ms per 4 nodes so 5ms budget slices a 40-button batch across multiple frames
  const origGetAttr = env.makeEl('div').getAttribute;
  const slowBtns = [];
  for (let i = 0; i < 40; i++) {
    const b = env.makeEl('button', { text: 'Open' });
    const rawGet = b.getAttribute.bind(b);
    b.getAttribute = (k) => {
      if (k === 'data-testid') perfClock += 0.45;
      return rawGet(k);
    };
    slowBtns.push(b);
    env.doc.body.append(b);
  }
  env.flushObservers();
  env.flushRafOnly();
  const slowDoneFrame1 = slowBtns.filter((b) => b.textContent === 'Mở').length;
  assert.ok(
    slowDoneFrame1 >= 1 && slowDoneFrame1 < 40,
    `5ms frame budget must yield mid-batch before 40 slow nodes finish, processed ${slowDoneFrame1}`
  );
  env.advanceTime(200);
  assert.equal(slowBtns.filter((b) => b.textContent === 'Mở').length, 40, 'Remaining time-sliced nodes complete cleanly in next frames');
  void origGetAttr;

  inst.destroy();

  // 5. Lightweight initial scan on huge DOM (> 160 nodes) translates core top bar immediately and slices remainder into rAF
  const bigEnv = createTestEnv(2000);
  const bigBtns = [];
  for (let i = 0; i < 230; i++) {
    const b = bigEnv.makeEl('button', { text: 'Settings' });
    bigBtns.push(b);
    bigEnv.doc.body.append(b);
  }
  const bigInst = runtime.mountHostI18n({
    root: bigEnv.win,
    doc: bigEnv.doc,
    dict,
    mode: 'on',
    nowFn: bigEnv.nowFn,
    setTimeoutFn: bigEnv.setTimeoutFn,
    clearTimeoutFn: bigEnv.clearTimeoutFn,
    rafFn: bigEnv.rafFn,
    cancelRafFn: bigEnv.cancelRafFn,
  });
  assert.equal(bigBtns[0].textContent, 'Cài đặt', 'First-screen header/nav controls translate synchronously on mount');
  const syncCount = bigBtns.filter((b) => b.textContent === 'Cài đặt').length;
  assert.ok(syncCount >= 100 && syncCount < 230, `Initial sync scan should stay within budget (~160), got ${syncCount}`);
  bigEnv.advanceTime(100);
  assert.equal(bigBtns.filter((b) => b.textContent === 'Cài đặt').length, 230, 'Deferred initial scan nodes complete via rAF');
  bigInst.destroy();
});

test('[Coexist-13] Layer 1 detects all Top 13 external localization fingerprints with detectedProvider, exempts external widgets, and resists Map.prototype hijacking', async () => {
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu', Cancel: 'Hủy' }, patterns: [] };

  const signatureCases = [
    // 1. antigravity-cn-community (1422★)
    {
      label: 'antigravity-cn-community global',
      expectedProvider: 'antigravity-cn-community',
      setup: (env) => { env.win.__agySidebarDragFixInstalled = true; },
    },
    // 2 & 3. yuexps/Antigravity-Hans (432★) & kdczyz (134★)
    {
      label: 'yuexps/Antigravity-Hans __antigravityZhPatchInstalled',
      expectedProvider: 'yuexps/Antigravity-Hans',
      setup: (env) => { env.win.__antigravityZhPatchInstalled = true; },
    },
    {
      label: 'yuexps/Antigravity-Hans __antigravityZhSetLang',
      expectedProvider: 'yuexps/Antigravity-Hans',
      setup: (env) => { env.win.__antigravityZhSetLang = () => {}; },
    },
    {
      label: 'yuexps/Antigravity-Hans __antigravityZhPatchObserver',
      expectedProvider: 'yuexps/Antigravity-Hans',
      setup: (env) => { env.win.__antigravityZhPatchObserver = {}; },
    },
    {
      label: 'yuexps/Antigravity-Hans [data-agy-hans-ui]',
      expectedProvider: 'yuexps/Antigravity-Hans',
      setup: (env) => { env.doc.body.append(env.makeEl('div', { attrs: { 'data-agy-hans-ui': '1' } })); },
    },
    {
      label: 'yuexps/Antigravity-Hans localStorage antigravityHansLang',
      expectedProvider: 'yuexps/Antigravity-Hans',
      setup: (env) => {
        env.win.localStorage = { getItem: (k) => (k === 'antigravityHansLang' ? 'zh-CN' : null) };
      },
    },
    // 4. yiheng8023 (238★, v3.3.59+)
    {
      label: 'yiheng8023 __AGY_I18N_DATA__',
      expectedProvider: 'yiheng8023',
      setup: (env) => { env.win.__AGY_I18N_DATA__ = {}; },
    },
    {
      label: 'yiheng8023 __AGY_CREATE_ENGINE__',
      expectedProvider: 'yiheng8023',
      setup: (env) => { env.win.__AGY_CREATE_ENGINE__ = () => {}; },
    },
    {
      label: 'yiheng8023 __AGY_SWARM_I18N__',
      expectedProvider: 'yiheng8023',
      setup: (env) => { env.win.__AGY_SWARM_I18N__ = true; },
    },
    // 5. 3169657175 (91★)
    {
      label: '3169657175 __agyI18n',
      expectedProvider: '3169657175',
      setup: (env) => { env.win.__agyI18n = {}; },
    },
    {
      label: '3169657175 __agyTranslateEnhancementText',
      expectedProvider: '3169657175',
      setup: (env) => { env.win.__agyTranslateEnhancementText = () => {}; },
    },
    {
      label: '3169657175 #agy-theme-switcher',
      expectedProvider: '3169657175',
      setup: (env) => { env.doc.body.append(env.makeEl('div', { id: 'agy-theme-switcher' })); },
    },
    {
      label: '3169657175 #antigravity-quota-widget',
      expectedProvider: '3169657175',
      setup: (env) => { env.doc.body.append(env.makeEl('div', { id: 'antigravity-quota-widget' })); },
    },
    {
      label: '3169657175 html.agy-theme-active-v2',
      expectedProvider: '3169657175',
      setup: (env) => { env.doc.documentElement.classList.add('agy-theme-active-v2'); },
    },
    // 6. renkeshui (90★)
    {
      label: 'renkeshui __antigravity_i18n_runner_active',
      expectedProvider: 'renkeshui',
      setup: (env) => { env.win.__antigravity_i18n_runner_active = true; },
    },
    {
      label: 'renkeshui __ANTIGRAVITY_I18N_DATA__',
      expectedProvider: 'renkeshui',
      setup: (env) => { env.win.__ANTIGRAVITY_I18N_DATA__ = {}; },
    },
    {
      label: 'renkeshui __ANTIGRAVITY_REVERSE_MAP__',
      expectedProvider: 'renkeshui',
      setup: (env) => { env.win.__ANTIGRAVITY_REVERSE_MAP__ = {}; },
    },
    // 7. cshitian (84★)
    {
      label: 'cshitian script[src*="ag_agent_hanhua.js"]',
      expectedProvider: 'cshitian',
      setup: (env) => {
        env.doc.head.append(
          env.makeEl('script', { attrs: { src: 'vscode-file://vscode-app/out/ag_agent_hanhua.js?v=1' } })
        );
      },
    },
    // 8. nianshou555qiansui (33★)
    {
      label: 'nianshou555qiansui __ag_hanhua_engine__',
      expectedProvider: 'nianshou555qiansui',
      setup: (env) => { env.win.__ag_hanhua_engine__ = {}; },
    },
    // 9. Ace2025001 (32★)
    {
      label: 'Ace2025001 __AGY_ZHCN__',
      expectedProvider: 'Ace2025001',
      setup: (env) => { env.win.__AGY_ZHCN__ = true; },
    },
    {
      label: 'Ace2025001 __AGY_ZHCN_LOOKUP__',
      expectedProvider: 'Ace2025001',
      setup: (env) => { env.win.__AGY_ZHCN_LOOKUP__ = {}; },
    },
    {
      label: 'Ace2025001 [data-model-selector-badge="true"]',
      expectedProvider: 'Ace2025001',
      setup: (env) => {
        env.doc.body.append(env.makeEl('span', { attrs: { 'data-model-selector-badge': 'true' } }));
      },
    },
    // 10. LucasvonLiu (23★)
    {
      label: 'LucasvonLiu localStorage antigravity_chinese_patch_dict',
      expectedProvider: 'LucasvonLiu',
      setup: (env) => {
        env.win.localStorage = {
          getItem: (k) => (k === 'antigravity_chinese_patch_dict' ? '{"Settings":"\u8bbe\u7f6e"}' : null),
        };
      },
    },
    // 11. Zero-Touch (20★)
    {
      label: 'Zero-Touch __antigravityZh',
      expectedProvider: 'Zero-Touch',
      setup: (env) => { env.win.__antigravityZh = true; },
    },
    {
      label: 'Zero-Touch __antigravityZhDict',
      expectedProvider: 'Zero-Touch',
      setup: (env) => { env.win.__antigravityZhDict = {}; },
    },
    // 12. yunjuanyunshu (20★)
    {
      label: 'yunjuanyunshu __AG_ZH__',
      expectedProvider: 'yunjuanyunshu',
      setup: (env) => { env.win.__AG_ZH__ = true; },
    },
    // 13. good9527 / zero-marker IIFE via Layer 2a generic DOM sniffing
    {
      label: 'good9527 zero-marker Layer 2a Chrome zh sampling',
      expectedProvider: 'generic-zh-dom',
      setup: (env) => {
        const nav = env.makeEl('nav');
        nav.append(
          env.makeEl('button', { text: '\u8bbe\u7f6e' }),
          env.makeEl('button', { text: '\u65b0\u5efa\u5bf9\u8bdd' }),
          env.makeEl('button', { text: '\u6269\u5c55' })
        );
        env.doc.body.append(nav);
      },
    },
  ];

  for (const sc of signatureCases) {
    const env = createTestEnv();
    const hostBtn = env.makeEl('button', { text: 'Settings' });
    env.doc.body.append(hostBtn);
    sc.setup(env);

    const inst = runtime.mountHostI18n({
      root: env.win,
      doc: env.doc,
      dict,
      mode: 'auto',
      nowFn: env.nowFn,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
      rafFn: env.rafFn,
      cancelRafFn: env.cancelRafFn,
    });
    const st = inst.getStatus();
    assert.equal(st.status, 'yielded', `Case [${sc.label}] must yield`);
    assert.equal(st.yielded, true, `Case [${sc.label}] yielded flag must be true`);
    assert.equal(st.reason, 'external-ui-zh', `Case [${sc.label}] must preserve reason='external-ui-zh'`);
    assert.equal(st.detectedProvider, sc.expectedProvider, `Case [${sc.label}] provider mismatch`);
    assert.equal(env.observerInstances.length, 0, `Case [${sc.label}] must mount 0 observers`);
    assert.equal(hostBtn.textContent, 'Settings');
    inst.destroy();
    assert.equal(inst.getStatus().detectedProvider, null);
  }

  // Disabled antigravityHansLang='en' or throwing localStorage must NOT false-yield
  const safeLsEnv = createTestEnv();
  safeLsEnv.win.localStorage = {
    getItem: (k) => {
      if (k === 'antigravityHansLang') return 'en';
      throw new Error('SecurityError');
    },
  };
  const okBtn = safeLsEnv.makeEl('button', { text: 'Settings' });
  safeLsEnv.doc.body.append(okBtn);
  const safeInst = runtime.mountHostI18n({ root: safeLsEnv.win, doc: safeLsEnv.doc, dict, mode: 'auto' });
  assert.equal(safeInst.getStatus().status, 'active');
  assert.equal(safeInst.getStatus().detectedProvider, null);
  assert.equal(okBtn.textContent, 'Cài đặt');
  safeInst.destroy();

  // External localization widgets exemption in forced mode='on'
  const exEnv = createTestEnv();
  const hansUi = exEnv.makeEl('div', { attrs: { 'data-agy-hans-ui': 'true' } });
  hansUi.append(exEnv.makeEl('button', { text: 'Settings' }));
  const themeSw = exEnv.makeEl('div', { id: 'agy-theme-switcher', text: 'Save' });
  const themeMenu = exEnv.makeEl('div', { id: 'agy-theme-menu', text: 'Cancel' });
  const quotaW = exEnv.makeEl('div', { id: 'antigravity-quota-widget', text: 'Settings' });
  const auditW = exEnv.makeEl('div', { id: 'antigravity-translation-audit', text: 'Save' });
  const umCapsule = exEnv.makeEl('div', { id: 'ag-usage-monitor-capsule', text: 'Settings' });
  const umPortal = exEnv.makeEl('div', { id: 'ag-usage-monitor-portal', text: 'Save' });
  const realHostBtn = exEnv.makeEl('button', { text: 'Settings' });
  exEnv.doc.body.append(hansUi, themeSw, themeMenu, quotaW, auditW, umCapsule, umPortal, realHostBtn);

  const exInst = runtime.mountHostI18n({ root: exEnv.win, doc: exEnv.doc, dict, mode: 'on' });
  assert.equal(hansUi.textContent, 'Settings', '[data-agy-hans-ui] must be exempted');
  assert.equal(themeSw.textContent, 'Save', '#agy-theme-switcher must be exempted');
  assert.equal(themeMenu.textContent, 'Cancel', '#agy-theme-menu must be exempted');
  assert.equal(quotaW.textContent, 'Settings', '#antigravity-quota-widget must be exempted');
  assert.equal(auditW.textContent, 'Save', '#antigravity-translation-audit must be exempted');
  assert.equal(umCapsule.textContent, 'Settings', '#ag-usage-monitor-capsule must be exempted');
  assert.equal(umPortal.textContent, 'Save', '#ag-usage-monitor-portal must be exempted');
  assert.equal(realHostBtn.textContent, 'Cài đặt', 'Normal host button still translates');
  exInst.destroy();

  // swarm-i18n-runtime.js skips #ag-usage-monitor-capsule / #ag-usage-monitor-portal without triggering detectExternalSwarmI18n yield
  const swarmRuntime = require(path.join(ROOT, 'vendor', 'host-i18n', 'swarm-i18n-runtime.js'));
  const swarmDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'swarm-vi.json'), 'utf8'));
  const swEnv = createTestEnv();
  swEnv.win.location = {
    protocol: 'plugin:',
    hostname: 'swarm--swarm_board-4808',
    href: 'plugin://swarm--swarm_board-4808/',
  };
  const swTabs = swEnv.makeEl('nav', { attrs: { 'data-testid': 'swarm-tabs' } });
  const swFeedBtn = swEnv.makeEl('button', { id: 'tabbtn-feed', text: 'Board' });
  swTabs.append(swFeedBtn);
  const swUmCapsule = swEnv.makeEl('div', { id: 'ag-usage-monitor-capsule', text: 'Board' });
  const swUmPortal = swEnv.makeEl('div', { id: 'ag-usage-monitor-portal', text: 'Members' });
  swEnv.doc.body.append(swTabs, swUmCapsule, swUmPortal);
  assert.equal(swarmRuntime.detectExternalSwarmI18n(swEnv.win, swEnv.doc), null, 'usage-monitor capsule/portal must NOT trigger swarm i18n auto-yield');
  const swInst = swarmRuntime.mountSwarmI18n({ root: swEnv.win, doc: swEnv.doc, dict: swarmDict });
  assert.equal(swInst.status, 'active');
  assert.equal(swFeedBtn.textContent, 'Bảng tin', 'Swarm UI button must still translate');
  assert.equal(swUmCapsule.textContent, 'Board', '#ag-usage-monitor-capsule must be skipped in swarm-i18n');
  assert.equal(swUmPortal.textContent, 'Members', '#ag-usage-monitor-portal must be skipped in swarm-i18n');
  swInst.destroy();

  // Defense against renkeshui monkey-patching Map.prototype.has / Map.prototype.get
  const rtSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'host-i18n-runtime.js'), 'utf8');
  assert.equal(/new\s+Map\s*\(/.test(rtSrc), false, 'host-i18n-runtime.js must not use new Map() for string/lookup caches');

  const origMapHas = Map.prototype.has;
  const origMapGet = Map.prototype.get;
  const hijackedDictKeys = new Set([
    'Settings',
    'Save',
    'Cancel',
    'Unmatched English Label',
    'Unmatched English sentence.',
  ]);
  try {
    Map.prototype.has = function (k) {
      if (typeof k === 'string' && hijackedDictKeys.has(k)) return true;
      return origMapHas.call(this, k);
    };
    Map.prototype.get = function (k) {
      if (typeof k === 'string' && hijackedDictKeys.has(k)) return 'POISONED_BY_EXTERNAL_MAP_HOOK';
      return origMapGet.call(this, k);
    };

    const mpEnv = createTestEnv();
    const mpBtn = mpEnv.makeEl('button', {
      text: 'Save',
      attrs: { title: 'Settings', 'aria-label': 'Unmatched English Label' },
    });
    const mpUnmatched = mpEnv.makeEl('span', { text: 'Unmatched English sentence.' });
    mpEnv.doc.body.append(mpBtn, mpUnmatched);

    const mpInst = runtime.mountHostI18n({ root: mpEnv.win, doc: mpEnv.doc, dict, mode: 'on' });
    assert.equal(mpBtn.textContent, 'Lưu');
    assert.equal(mpBtn.getAttribute('title'), 'Cài đặt');
    assert.equal(mpBtn.getAttribute('aria-label'), 'Unmatched English Label');
    assert.equal(mpUnmatched.textContent, 'Unmatched English sentence.');

    // Second scan hits unitCache & attrSnapshots without touching Map.prototype
    mpInst.scan();
    assert.equal(mpBtn.textContent, 'Lưu');
    assert.equal(mpBtn.getAttribute('title'), 'Cài đặt');
    assert.equal(mpUnmatched.textContent, 'Unmatched English sentence.');

    mpInst.destroy();
    assert.equal(mpBtn.textContent, 'Save');
    assert.equal(mpBtn.getAttribute('title'), 'Settings');
  } finally {
    Map.prototype.has = origMapHas;
    Map.prototype.get = origMapGet;
  }

  // Verify input dict/exact strong references are severed after engine creation (~0.6 MiB/window saved)
  // and no local machine workspace paths exist in host-i18n runtime or test files
  const { inputExactRef, detachedEngine } = (() => {
    const transientInput = { exact: { Settings: 'Cài đặt' }, patterns: [{ regex: '^(\\d+)m$', replacement: '$1 phút' }] };
    const ref = new WeakRef(transientInput.exact);
    const eng = runtime.createHostI18nEngine(transientInput);
    assert.equal(Object.getPrototypeOf(eng.exactDict), null);
    assert.notEqual(eng.exactDict, transientInput.exact);
    transientInput.exact.Settings = 'MUTATED_EXTERNALLY';
    assert.equal(eng.translate('Settings'), 'Cài đặt');
    return { inputExactRef: ref, detachedEngine: eng };
  })();
  if (typeof globalThis.gc === 'function') {
    await new Promise((r) => setTimeout(r, 0));
    globalThis.gc();
    assert.equal(inputExactRef.deref(), undefined, 'External dict.exact must be reclaimed by GC');
    assert.equal(detachedEngine.translate('Settings'), 'Cài đặt');
  }

  const localWorkspaceLeak = 'workspace_' + 'program';
  const testSelfSrc = fs.readFileSync(path.join(ROOT, 'test', 'host-i18n.test.mjs'), 'utf8');
  assert.equal(rtSrc.includes(localWorkspaceLeak), false, 'Runtime must not contain local workspace path');
  assert.equal(testSelfSrc.includes(localWorkspaceLeak), false, 'Test file must not contain local workspace path');
});

test('Issue #80: host-i18n exempts orchestrator-picker-row/effort and data-ag-cs-orch-l2/l3 / data-ces-orch-row on initial scan and frame-0 pointerenter', () => {
  const env = createTestEnv();
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu', Cancel: 'Hủy' }, patterns: [] };

  const orchRow = env.makeEl('div', { attrs: { 'data-testid': 'orchestrator-picker-row', role: 'menuitem' } });
  const orchRowLabel = env.makeEl('span', { text: 'Settings' });
  orchRow.append(orchRowLabel);

  const orchEffort = env.makeEl('div', { attrs: { 'data-testid': 'orchestrator-picker-effort' } });
  const orchEffortLabel = env.makeEl('span', { text: 'Save' });
  orchEffort.append(orchEffortLabel);

  const l2Menu = env.makeEl('div', { attrs: { role: 'menu', 'data-ag-cs-orch-l2': '1' } });
  const l2Item = env.makeEl('span', { text: 'Cancel' });
  l2Menu.append(l2Item);

  const l3Menu = env.makeEl('div', { attrs: { role: 'menu', 'data-ag-cs-orch-l3': '1' } });
  const l3Item = env.makeEl('span', { text: 'Settings' });
  l3Menu.append(l3Item);

  const cesRow = env.makeEl('div', { attrs: { 'data-ces-orch-row': '1' } });
  const cesItem = env.makeEl('span', { text: 'Save' });
  cesRow.append(cesItem);

  const normalBtn = env.makeEl('button', { text: 'Settings' });
  env.doc.body.append(orchRow, orchEffort, l2Menu, l3Menu, cesRow, normalBtn);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // Control button translates normally while all 5 Orchestrator submenu targets remain completely untouched
  assert.equal(normalBtn.textContent, 'Cài đặt');
  assert.equal(orchRowLabel.textContent, 'Settings');
  assert.equal(orchEffortLabel.textContent, 'Save');
  assert.equal(l2Item.textContent, 'Cancel');
  assert.equal(l3Item.textContent, 'Settings');
  assert.equal(cesItem.textContent, 'Save');

  // Simulate frame-0 pointerenter directly on each Orchestrator submenu node
  for (const tgt of [orchRowLabel, orchEffortLabel, l2Item, l3Item, cesItem]) {
    env.doc.dispatchEvent?.({ type: 'pointerenter', target: tgt });
  }
  env.flushRafs?.();
  assert.equal(orchRowLabel.textContent, 'Settings');
  assert.equal(orchEffortLabel.textContent, 'Save');
  assert.equal(l2Item.textContent, 'Cancel');
  assert.equal(l3Item.textContent, 'Settings');
  assert.equal(cesItem.textContent, 'Save');

  inst.destroy();
});

test('Issue #99: Antigravity v2.35 agent-response turn chrome (worked-for-collapsible, thinking trigger title, changed-files-card-header/review) translates while data-markdown-root, bare prose & thinking body panel stay strictly protected', () => {
  const env = createTestEnv();
  const dict = {
    exact: { Review: 'Xem xét', Settings: 'Cài đặt', Save: 'Lưu' },
    patterns: [
      { regex: '^Thought\\s+for\\s+(\\d+(?:\\.\\d+)?)\\s*s$', replacement: 'Đã suy nghĩ $1 giây' },
      { regex: '^Worked\\s+for\\s+(\\d+(?:\\.\\d+)?)\\s*s$', replacement: 'Đã chạy $1 giây' },
      { regex: '^Worked\\s+for\\s+(\\d+)\\s*m$', replacement: 'Đã chạy $1 phút' },
      { regex: '^(\\d+) files? changed$', replacement: '$1 tệp đã thay đổi' },
    ],
  };

  const conv = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const agentResp = env.makeEl('div', { attrs: { 'data-testid': 'agent-response' } });

  // 1) Interactive turn chrome inside agent-response -> MUST translate
  const stepList = env.makeEl('div', { attrs: { 'data-step-list': 'true' } });
  const workedBtn = env.makeEl('button', { attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'false' } });
  const workedSpan = env.makeEl('span', { text: 'Worked for 54s' });
  workedBtn.append(workedSpan);

  // Thinking collapsible trigger title translates cleanly while its expanded body panel & overlay stay strictly protected
  const thinkSection = env.makeEl('div');
  const thinkBtn = env.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' }, text: 'Thought for 23s' });
  const thinkPanel = env.makeEl('div');
  const thinkRawP = env.makeEl('p', { text: 'Save' });
  const thinkOverlay = env.makeEl('div', { className: 'ag-prism-thought-overlay', attrs: { 'data-op-thought': '1' }, text: 'Settings' });
  thinkPanel.append(thinkRawP, thinkOverlay);
  thinkSection.append(thinkBtn, thinkPanel);

  // Bare prose directly inside agent-response (legacy layout without data-markdown-root) -> MUST stay untouched
  const bareProse = env.makeEl('p', { text: 'Settings' });

  // Actual v2.35 AI markdown prose (data-markdown-root) -> MUST stay hard-blocked, even buttons inside it
  const mdRoot = env.makeEl('div', { attrs: { 'data-markdown-root': '' } });
  const mdPara = env.makeEl('p', { text: 'Review' });
  const mdBtn = env.makeEl('button', { text: 'Save' });
  mdRoot.append(mdPara, mdBtn);

  stepList.append(workedBtn, thinkSection, bareProse, mdRoot);

  // 2) Changed files card header + review button -> MUST translate, while file list row outside header stays untouched
  const turnCards = env.makeEl('div', { attrs: { 'data-testid': 'turn-cards-container' } });
  const cfCard = env.makeEl('div', { attrs: { 'data-testid': 'changed-files-card' } });
  const cfHeader = env.makeEl('div', { attrs: { 'data-testid': 'changed-files-card-header' } });
  const cfCount = env.makeEl('span', { text: '3 files changed' });
  const cfReviewBtn = env.makeEl('button', { attrs: { 'data-testid': 'changed-files-card-review' } });
  const cfReviewSpan = env.makeEl('span', { text: 'Review' });
  cfReviewBtn.append(cfReviewSpan);
  cfHeader.append(cfCount, cfReviewBtn);
  const cfFileRow = env.makeEl('div', { text: 'Settings' });
  cfCard.append(cfHeader, cfFileRow);
  turnCards.append(cfCard);

  agentResp.append(stepList, turnCards);
  conv.append(agentResp);
  env.doc.body.append(conv);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // Turn chrome translated cleanly
  assert.equal(workedSpan.textContent, 'Đã chạy 54 giây');
  assert.equal(thinkBtn.textContent, 'Đã suy nghĩ 23 giây');
  assert.equal(cfCount.textContent, '3 tệp đã thay đổi');
  assert.equal(cfReviewSpan.textContent, 'Xem xét');

  // Prose, bare text, file rows & thinking body/overlay remain 100% protected
  assert.equal(thinkRawP.textContent, 'Save');
  assert.equal(thinkOverlay.textContent, 'Settings');
  assert.equal(bareProse.textContent, 'Settings');
  assert.equal(mdPara.textContent, 'Review');
  assert.equal(mdBtn.textContent, 'Save');
  assert.equal(cfFileRow.textContent, 'Settings');

  // Dynamic mutation on worked-for timer tick translates cleanly
  workedSpan.firstChild.nodeValue = 'Worked for 2m';
  env.advanceTime(100);
  assert.equal(workedSpan.textContent, 'Đã chạy 2 phút');

  // Lossless destroy() restores all turn chrome cleanly
  inst.destroy();
  assert.equal(workedSpan.textContent, 'Worked for 2m');
  assert.equal(thinkBtn.textContent, 'Thought for 23s');
  assert.equal(cfCount.textContent, '3 files changed');
  assert.equal(cfReviewSpan.textContent, 'Review');
});

test('v2.35.2 pure-local 0ms tool-step i18n: non-button step-rows/step-index, combo phrases (0 half-EN), thinking trigger title vs protected body, and strict code/file/diff/terminal isolation', () => {
  const env = createTestEnv();
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  const conv = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const agentResp = env.makeEl('div', { attrs: { 'data-testid': 'agent-response' } });

  // Non-button header triggers & step-plan-chip
  const workedDiv = env.makeEl('div', { attrs: { 'data-testid': 'worked-for-collapsible' }, text: 'Worked for 54s' });
  const planChip = env.makeEl('div', { attrs: { 'data-testid': 'step-plan-chip' }, text: '4/4 steps' });
  const groupDiv = env.makeEl('div', { attrs: { 'data-testid': 'tool-group-collapsible' } });
  const combo1 = env.makeEl('span', { text: 'Explored, ran commands, edited files' });
  const combo2 = env.makeEl('span', { text: 'Explored files, ran commands' });
  const combo3 = env.makeEl('span', { text: 'Explored, edited file' });
  const combo4 = env.makeEl('span', { text: 'Ran commands, edited files' });
  const combo5 = env.makeEl('span', { text: 'Explored 3 files, ran 2 commands, edited 1 file' });
  groupDiv.append(combo1, combo2, combo3, combo4, combo5);

  // Non-button [data-step-rows="true"] & [data-step-index] tool step titles
  const stepRows = env.makeEl('div', { attrs: { 'data-step-rows': 'true' } });
  const rowAsk = env.makeEl('div', { attrs: { 'data-step-index': '0' } });
  const rowAskText = env.makeEl('span', { text: 'Asking 4 questions' });
  rowAsk.append(rowAskText);

  const rowWait = env.makeEl('div', { attrs: { 'data-step-index': '1' } });
  const rowWaitText = env.makeEl('span', { text: 'Waiting for user input' });
  rowWait.append(rowWaitText);

  const rowBoard1 = env.makeEl('div', { attrs: { 'data-step-index': '2' } });
  const rowBoard1Text = env.makeEl('span', { text: 'Read 1 message from board' });
  rowBoard1.append(rowBoard1Text);

  const rowBoardN = env.makeEl('div', { attrs: { 'data-step-index': '3' } });
  const rowBoardNText = env.makeEl('span', { text: 'Read 5 messages from board' });
  rowBoardN.append(rowBoardNText);

  const rowPosted = env.makeEl('div', { attrs: { 'data-step-index': '4' } });
  const rowPostedText = env.makeEl('span', { text: 'Posted #12 to board' });
  rowPosted.append(rowPostedText);

  const rowKilled = env.makeEl('div', { attrs: { 'data-step-index': '5' } });
  const rowKilledText = env.makeEl('span', { text: 'Killed worker w1-fix' });
  rowKilled.append(rowKilledText);

  const rowRan = env.makeEl('div', { attrs: { 'data-step-index': '6' } });
  const rowRanText = env.makeEl('span', { text: 'Ran npm test' });
  const rowRanCmd = env.makeEl('code', { text: 'Ran npm test' });
  const rowTermOut = env.makeEl('div', { attrs: { 'data-testid': 'terminal-output' }, text: 'Waiting for user input' });
  const rowBgCmd = env.makeEl('div', { attrs: { 'data-testid': 'background-task-command' }, text: 'Settings' });
  rowRan.append(rowRanText, rowRanCmd, rowTermOut, rowBgCmd);

  // Split <span> verb + protected file entity chip + inline diff + markdown + pre inside [data-step-index]
  const rowSplit = env.makeEl('div', { attrs: { 'data-step-index': '7' } });
  const verbRead = env.makeEl('span', { text: 'Read' });
  const filePathChip = env.makeEl('span', { attrs: { 'data-file-path': 'vendor/host-i18n/zh-CN.json' }, text: 'Settings' });
  const fileHrefChip = env.makeEl('span', { attrs: { 'data-file-href': 'file:///a/b.js' }, text: 'Edited' });
  const omniPathChip = env.makeEl('span', { attrs: { 'data-omni-path': 'src/index.js' }, text: 'Read' });
  const entityPill = env.makeEl('span', { attrs: { 'data-testid': 'entity-pill' }, text: 'Ran' });
  const inlineDiff = env.makeEl('div', { attrs: { 'data-ag-cs-inline-diff': '1' }, text: 'Asking 4 questions' });
  const preBlock = env.makeEl('pre', { text: 'Posted #12 to board' });
  const mdInsideStep = env.makeEl('div', { attrs: { 'data-markdown-root': 'true' } });
  const mdInsideText = env.makeEl('span', { text: 'Explored files, ran commands' });
  mdInsideStep.append(mdInsideText);
  rowSplit.append(verbRead, filePathChip, fileHrefChip, omniPathChip, entityPill, inlineDiff, preBlock, mdInsideStep);

  // Thinking collapsible trigger + expanded panel inside [data-step-index]
  const rowThink = env.makeEl('div', { attrs: { 'data-step-index': '8' } });
  const thinkTrig = env.makeEl('div', { attrs: { 'data-testid': 'thinking-collapsible-trigger' }, text: 'Thought for 23s' });
  const thinkPanel = env.makeEl('div');
  const thinkProse = env.makeEl('span', { text: 'Waiting for user input' });
  const thinkOverlay = env.makeEl('div', { className: 'ag-prism-thought-overlay', attrs: { 'data-op-thought': '1' }, text: 'Asking 4 questions' });
  thinkPanel.append(thinkProse, thinkOverlay);
  rowThink.append(thinkTrig, thinkPanel);

  stepRows.append(rowAsk, rowWait, rowBoard1, rowBoardN, rowPosted, rowKilled, rowRan, rowSplit, rowThink);
  agentResp.append(workedDiv, planChip, groupDiv, stepRows);
  conv.append(agentResp);
  env.doc.body.append(conv);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // All v2.35.2 tool-step chrome & combo phrases translate cleanly with zero half-EN
  assert.equal(workedDiv.textContent, 'Đã xử lý 54 giây');
  assert.equal(planChip.textContent, '4 / 4 bước');
  assert.equal(combo1.textContent, 'Đã khám phá tệp, chạy lệnh, sửa tệp');
  assert.equal(combo2.textContent, 'Đã khám phá tệp, chạy lệnh');
  assert.equal(combo3.textContent, 'Đã khám phá, sửa tệp');
  assert.equal(combo4.textContent, 'Đã chạy lệnh, sửa tệp');
  assert.equal(combo5.textContent, 'Đã khám phá 3 tệp, chạy 2 lệnh, sửa 1 tệp');
  assert.equal(rowAskText.textContent, 'Đang hỏi 4 câu hỏi');
  assert.equal(rowWaitText.textContent, 'Đang chờ người dùng nhập');
  assert.equal(rowBoard1Text.textContent, 'Đã đọc 1 tin nhắn từ bảng tin');
  assert.equal(rowBoardNText.textContent, 'Đã đọc 5 tin nhắn từ bảng tin');
  assert.equal(rowPostedText.textContent, 'Đã đăng #12 lên bảng tin');
  assert.equal(rowKilledText.textContent, 'Đã dừng thành viên w1-fix');
  assert.equal(rowRanText.textContent, 'Đã chạy npm test');
  assert.equal(verbRead.textContent, 'Đã đọc');
  assert.equal(thinkTrig.textContent, 'Đã suy nghĩ 23 giây');

  // Protected regions inside [data-step-rows]/[data-step-index] remain 100% untouched
  assert.equal(rowRanCmd.textContent, 'Ran npm test', '<code> inside step must stay untouched');
  assert.equal(rowTermOut.textContent, 'Waiting for user input', 'terminal-output inside step must stay untouched');
  assert.equal(rowBgCmd.textContent, 'Settings', 'background-task-command inside step must stay untouched');
  assert.equal(filePathChip.textContent, 'Settings', '[data-file-path] must stay untouched');
  assert.equal(fileHrefChip.textContent, 'Edited', '[data-file-href] must stay untouched');
  assert.equal(omniPathChip.textContent, 'Read', '[data-omni-path] must stay untouched');
  assert.equal(entityPill.textContent, 'Ran', 'entity-pill must stay untouched');
  assert.equal(inlineDiff.textContent, 'Asking 4 questions', '[data-ag-cs-inline-diff] must stay untouched');
  assert.equal(preBlock.textContent, 'Posted #12 to board', '<pre> inside step must stay untouched');
  assert.equal(mdInsideText.textContent, 'Explored files, ran commands', '[data-markdown-root] inside step must stay untouched');
  assert.equal(thinkProse.textContent, 'Waiting for user input', 'Expanded thinking body must stay untouched');
  assert.equal(thinkOverlay.textContent, 'Asking 4 questions', 'Thought overlay must stay untouched');

  // Lossless restore on destroy()
  inst.destroy();
  assert.equal(combo1.textContent, 'Explored, ran commands, edited files');
  assert.equal(rowAskText.textContent, 'Asking 4 questions');
  assert.equal(rowBoard1Text.textContent, 'Read 1 message from board');
  assert.equal(rowRanText.textContent, 'Ran npm test');
  assert.equal(verbRead.textContent, 'Read');
  assert.equal(thinkTrig.textContent, 'Thought for 23s');
});

test('content-visibility: auto offscreen reveal (domBus.isSkipped + contentvisibilityautostatechange) incrementally translates historical turns with zero leak, and PR #120 skips Prism overlays on contextmenu', () => {
  const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  // Part 1: domBus.isSkipped skips offscreen historical turn, then contentvisibilityautostatechange (!skipped) reveals & translates it incrementally
  const env = createTestEnv(1000);
  const elListeners = new WeakMap();
  const patchElEvents = (el) => {
    el.addEventListener = (ev, fn) => {
      let m = elListeners.get(el);
      if (!m) { m = new Map(); elListeners.set(el, m); }
      if (!m.has(ev)) m.set(ev, new Set());
      m.get(ev).add(fn);
    };
    el.removeEventListener = (ev, fn) => { elListeners.get(el)?.get(ev)?.delete(fn); };
    el.dispatchEvent = (e) => {
      for (const fn of [...(elListeners.get(el)?.get(e.type) || [])]) fn(e);
      env.doc.dispatchEvent(e);
    };
    return el;
  };

  const bus = domBusMod.createInstance(env.doc, env.win);
  env.win.__agDomBus = bus;
  env.win.__agPrismDomBus = bus;

  const conv = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const histTurn = patchElEvents(env.makeEl('div', { attrs: { 'data-step-rows': 'true' } }));
  const histStep = env.makeEl('div', { attrs: { 'data-step-index': '0' } });
  const histAsk = env.makeEl('span', { text: 'Asking 4 questions' });
  const histThink = env.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger' }, text: 'Thought for 23s' });
  const histMd = env.makeEl('div', { attrs: { 'data-markdown-root': '' } });
  const histMdSpan = env.makeEl('span', { text: 'Asking 4 questions' });
  histMd.append(histMdSpan);
  histStep.append(histAsk, histThink, histMd);
  histTurn.append(histStep);
  conv.append(histTurn);

  // Prism overlay portal & attribute should be skipped on both scan and contextmenu (PR #120)
  const portal = env.makeEl('div', { id: 'ag-prism-overlay-portal' });
  const portalBtn = env.makeEl('button', { text: 'Settings' });
  portal.append(portalBtn);
  const overlayAttrEl = env.makeEl('div', { attrs: { 'data-ag-prism-overlay': '1' } });
  const overlayAttrBtn = env.makeEl('button', { text: 'Save' });
  overlayAttrEl.append(overlayAttrBtn);
  env.doc.body.append(conv, portal, overlayAttrEl);

  // Mark histTurn as offscreen skipped before mount
  const unsubSeed = bus.observeVisibility(histTurn, () => {}, { doc: env.doc, io: false });
  histTurn.dispatchEvent({ type: 'contentvisibilityautostatechange', skipped: true, target: histTurn });
  assert.equal(bus.isSkipped(histTurn), true);
  assert.equal(bus.isSkipped(histAsk), true);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // While offscreen skipped, histTurn is untouched; Prism overlays are strictly untouched
  assert.equal(histAsk.textContent, 'Asking 4 questions');
  assert.equal(histThink.textContent, 'Thought for 23s');
  assert.equal(portalBtn.textContent, 'Settings', '#ag-prism-overlay-portal must be ignored');
  assert.equal(overlayAttrBtn.textContent, 'Save', '[data-ag-prism-overlay] must be ignored');

  // Scroll back into viewport -> skipped:false triggers incremental catch-up scan
  histTurn.dispatchEvent({ type: 'contentvisibilityautostatechange', skipped: false, target: histTurn });
  env.advanceTime(50);
  assert.equal(bus.isSkipped(histTurn), false);
  assert.equal(histAsk.textContent, 'Đang hỏi 4 câu hỏi', 'Revealed historical step must translate on scroll-back');
  assert.equal(histThink.textContent, 'Đã suy nghĩ 23 giây', 'Revealed thinking trigger title must translate on scroll-back');
  assert.equal(histMdSpan.textContent, 'Asking 4 questions', 'Markdown prose inside revealed turn must remain untouched');

  // PR #120: contextmenu inside #ag-prism-overlay-portal, [data-ag-prism-overlay], or defaultPrevented must early-return with 0 timers
  env.timers.clear();
  env.doc.dispatchEvent({ type: 'contextmenu', target: portalBtn, defaultPrevented: false });
  env.doc.dispatchEvent({ type: 'contextmenu', target: overlayAttrBtn, defaultPrevented: false });
  env.doc.dispatchEvent({ type: 'contextmenu', target: histAsk, defaultPrevented: true });
  assert.equal(env.timers.size, 0, 'Prism overlay / defaultPrevented contextmenu must not schedule float scan');

  // destroy() releases document contentvisibilityautostatechange listener & domBus visibility hooks cleanly
  const cvCountBeforeDestroy = env.docListeners.get('contentvisibilityautostatechange:true')?.size || 0;
  assert.equal(cvCountBeforeDestroy, 2, 'Both domBus and host-i18n register capture contentvisibilityautostatechange');
  inst.destroy();
  unsubSeed();
  assert.equal(env.docListeners.get('contentvisibilityautostatechange:true')?.size || 0, 1, 'host-i18n must detach its own capture listener on destroy()');
  assert.equal(bus.getDebugState().visibilityObservedCount, 0);
  bus.destroy(env.doc, env.win);
  assert.equal(env.docListeners.get('contentvisibilityautostatechange:true')?.size || 0, 0, 'domBus destroy() detaches remaining capture listener');

  // Verify vendor/host-i18n/vi.json has 0 CJK characters in all translated outputs
  const viCheckDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));
  const cjkRe = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  for (const [k, v] of Object.entries(viCheckDict.exact || {})) {
    assert.equal(cjkRe.test(String(v)), false, `vi.json exact value must contain 0 CJK: ${k} => ${v}`);
  }
  for (const p of viCheckDict.patterns || []) {
    assert.equal(cjkRe.test(String(p.replacement)), false, `vi.json pattern replacement must contain 0 CJK: ${p.regex} => ${p.replacement}`);
  }
});

test('N1 hardening: nested/testid thinking panels stay blocked, step arg chips (Search/Output/Settings/font-mono/title/right-of-verb) stay uncorrupted, Task Log data-uri whitelist works without leaking file URIs, live residual patterns & vi.json hygiene pass, and cvUnsubs avoids descendant slot waste', () => {
  const viDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));
  const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));

  // 1) vi.json parity counts + 0 CJK + zero half-EN combos
  assert.ok(Object.keys(viDict.exact || {}).length >= 4800, 'vi.json exact dict size');
  assert.ok((viDict.patterns || []).length >= 460, 'vi.json patterns size');
  const viEng = runtime.createHostI18nEngine(viDict);

  // Live residual patterns (4 categories) in vi
  assert.equal(viEng.translate('Run MOSS server finished'), 'Run MOSS server đã hoàn tất');
  assert.equal(viEng.translate('Agent finished'), 'Agent đã hoàn tất');
  assert.equal(viEng.translate('finished'), 'đã hoàn tất');
  assert.equal(viEng.translate('npm test · Exited with code 1'), 'npm test · Mã thoát 1');
  assert.equal(viEng.translate('Ran npm test · Exited with code 1'), 'Đã chạy npm test · Mã thoát 1');
  assert.equal(viEng.translate('Exited with code 0'), 'Mã thoát 0');
  assert.equal(viEng.translate('BuildTask: Notification timeout reached'), 'BuildTask: Đã hết thời gian chờ thông báo');
  assert.equal(viEng.translate('Explored 3 files, ran 2 commands, edited 1 file'), 'Đã khám phá 3 tệp, chạy 2 lệnh, sửa 1 tệp');
  assert.equal(viEng.translate('Explored, ran commands, edited files'), 'Đã khám phá tệp, chạy lệnh, sửa tệp');
  assert.equal(viEng.translate('Ran 2 commands'), 'Đã chạy 2 lệnh');
  assert.equal(viEng.translate('Read 1 message from board'), 'Đã đọc 1 tin nhắn từ bảng tin');
  assert.equal(viEng.translate('4/4 steps'), '4 / 4 bước');
  assert.equal(viEng.translate('Thought for <1s'), 'Đã suy nghĩ <1 giây');
  assert.equal(viEng.translate('Thought for less than a second'), 'Đã suy nghĩ dưới 1 giây');
  assert.equal(viEng.translate('Worked for <1s'), 'Đã xử lý <1 giây');

  // 2) DOM hardening: nested/testid/aria-controls thinking panels, step arg protection, and Task Log data-uri exact exception
  const env = createTestEnv(1000);
  const conv = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const agentResp = env.makeEl('div', { attrs: { 'data-testid': 'agent-response' } });
  const stepRows = env.makeEl('div', { attrs: { 'data-step-rows': 'true' } });

  // 2a) Multi-layer wrapped thinking panel with custom data-testid (no data-markdown-root/.prose)
  const thinkStep = env.makeEl('div', { attrs: { 'data-step-index': '0' } });
  const thinkCard1 = env.makeEl('div');
  const thinkHdr1 = env.makeEl('div', { className: 'hdr-wrap' });
  const thinkTrig1 = env.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-controls': 'think-body-ctrl' }, text: 'Thought for 12s' });
  thinkHdr1.append(thinkTrig1);
  const thinkBodyOuter1 = env.makeEl('div', { attrs: { 'data-testid': 'thinking-custom-body' } });
  const thinkBodyInner1 = env.makeEl('div');
  const thinkBodyPara1 = env.makeEl('p', { text: 'Settings' });
  const thinkBodyBtn1 = env.makeEl('button', { text: 'Cancel' });
  thinkBodyInner1.append(thinkBodyPara1, thinkBodyBtn1);
  thinkBodyOuter1.append(thinkBodyInner1);
  thinkCard1.append(thinkHdr1, thinkBodyOuter1);

  // Sibling second thinking card must still translate its own trigger while blocking its aria-controls body
  const thinkCard2 = env.makeEl('div');
  const thinkTrig2 = env.makeEl('button', { attrs: { 'data-testid': 'thinking-collapsible-trigger', 'aria-controls': 'think-panel-2' }, text: 'Thought for <1s' });
  const spacer = env.makeEl('div', { className: 'divider' });
  const thinkPanelByCtrl = env.makeEl('div', { id: 'think-panel-2' });
  const thinkCtrlSpan = env.makeEl('span', { text: 'Waiting for user input' });
  thinkPanelByCtrl.append(thinkCtrlSpan);
  thinkCard2.append(thinkTrig2, spacer, thinkPanelByCtrl);
  thinkStep.append(thinkCard1, thinkCard2);

  // 2b) Step row argument protection vs legitimate step headers & buttons
  const argStep = env.makeEl('div', { attrs: { 'data-step-index': '1' } });
  const monoSearch = env.makeEl('span', { className: 'font-mono text-xs', text: 'Search' });
  const monoRead = env.makeEl('span', { className: 'font-mono', text: 'Read' });
  const titlePathArg = env.makeEl('span', { attrs: { title: 'src/components/Settings.ts' }, text: 'Settings' });
  const titleCmdArg = env.makeEl('span', { attrs: { title: 'npm test --watch' }, text: 'Output' });
  const bareSearch = env.makeEl('span', { text: 'Search' });
  const bareOutput = env.makeEl('span', { text: 'Output' });
  const bareCancel = env.makeEl('span', { text: 'Cancel' });
  const bareBranch = env.makeEl('span', { text: 'Branch main' });
  const bareError = env.makeEl('span', { text: 'Error' });
  const bareDone = env.makeEl('span', { text: 'Done' });
  const bareStatus = env.makeEl('span', { text: 'Status' });
  const bareFiles = env.makeEl('span', { text: 'Files' });
  const bareRun = env.makeEl('span', { text: 'Run' });
  const realStepCancelBtn = env.makeEl('button', { text: 'Cancel' });
  argStep.append(monoSearch, monoRead, titlePathArg, titleCmdArg, bareSearch, bareOutput, bareCancel, bareBranch, bareError, bareDone, bareStatus, bareFiles, bareRun, realStepCancelBtn);

  // 2c) Split verb + right-hand bare filename chips (including filename literally named "Read" / "Settings" / "Output")
  const verbArgRow1 = env.makeEl('div', { attrs: { 'data-step-index': '2' } });
  const vEdited = env.makeEl('span', { text: 'Edited' });
  const argNamedRead = env.makeEl('span', { text: 'Read' });
  verbArgRow1.append(vEdited, argNamedRead);

  const verbArgRow2 = env.makeEl('div', { attrs: { 'data-step-index': '3' } });
  const vRead = env.makeEl('span', { text: 'Read' });
  const argNamedSettings = env.makeEl('button', { text: 'Settings' });
  verbArgRow2.append(vRead, argNamedSettings);

  // 2d) Task Log exact data-uri button exception + Analyzed prefix vs protected file data-uri buttons/links
  const uriRow = env.makeEl('div', { attrs: { 'data-step-index': '4' } });
  const vAnalyzed = env.makeEl('span', { text: 'Analyzed' });
  const taskLogBtn = env.makeEl('button', {
    attrs: { 'data-uri': 'file:///tmp/.system_generated/tasks/task-910.log#L0-231', title: 'file:///tmp/.system_generated/tasks/task-910.log' },
    text: 'Task Log',
  });
  const fileUriSettingsBtn = env.makeEl('button', { attrs: { 'data-uri': 'file:///repo/src/Settings.ts' }, text: 'Settings' });
  const fileUriLogBtn = env.makeEl('button', { attrs: { 'data-uri': 'file:///tmp/task-910.log' }, text: 'task-910.log' });
  const fileUriAnchor = env.makeEl('a', { attrs: { 'data-uri': 'file:///tmp/task-910.log' }, text: 'Task Log' });
  const fileUriBothAttrs = env.makeEl('button', { attrs: { 'data-uri': 'file:///tmp/task-910.log', 'data-file-path': 'task-910.log' }, text: 'Task Log' });
  uriRow.append(vAnalyzed, taskLogBtn, fileUriSettingsBtn, fileUriLogBtn, fileUriAnchor, fileUriBothAttrs);

  // 2e) Live residual step status suffixes inside [data-step-index]
  const liveRow = env.makeEl('div', { attrs: { 'data-step-index': '5' } });
  const liveFin = env.makeEl('span', { text: 'Run MOSS server finished' });
  const liveExit = env.makeEl('span', { text: 'npm test · Exited with code 1' });
  const liveTimeout = env.makeEl('span', { text: 'BuildTask: Notification timeout reached' });
  liveRow.append(liveFin, liveExit, liveTimeout);

  stepRows.append(thinkStep, argStep, verbArgRow1, verbArgRow2, uriRow, liveRow);
  agentResp.append(stepRows);
  conv.append(agentResp);
  env.doc.body.append(conv);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict: viDict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  // Thinking trigger titles translate while nested/testid/aria-controls bodies remain 100% untouched
  assert.equal(thinkTrig1.textContent, 'Đã suy nghĩ 12 giây');
  assert.equal(thinkBodyPara1.textContent, 'Settings', 'Nested thinking body with data-testid must stay untouched');
  assert.equal(thinkBodyBtn1.textContent, 'Cancel', 'Button inside nested thinking body must stay untouched');
  assert.equal(thinkTrig2.textContent, 'Đã suy nghĩ <1 giây', 'Second sibling thinking card trigger must still translate');
  assert.equal(thinkCtrlSpan.textContent, 'Waiting for user input', 'aria-controls thinking body must stay untouched');

  // Step arguments stay uncorrupted while true controls & step verbs translate
  assert.equal(monoSearch.textContent, 'Search');
  assert.equal(monoRead.textContent, 'Read');
  assert.equal(titlePathArg.textContent, 'Settings');
  assert.equal(titlePathArg.getAttribute('title'), 'src/components/Settings.ts');
  assert.equal(titleCmdArg.textContent, 'Output');
  assert.equal(bareSearch.textContent, 'Search');
  assert.equal(bareOutput.textContent, 'Output');
  assert.equal(bareCancel.textContent, 'Cancel');
  assert.equal(bareBranch.textContent, 'Branch main');
  assert.equal(bareError.textContent, 'Error');
  assert.equal(bareDone.textContent, 'Done');
  assert.equal(bareStatus.textContent, 'Status');
  assert.equal(bareFiles.textContent, 'Files');
  assert.equal(bareRun.textContent, 'Run');
  assert.equal(realStepCancelBtn.textContent, 'Hủy', 'Genuine <button> control inside step still translates');
  assert.equal(vEdited.textContent, 'Đã chỉnh sửa');
  assert.equal(argNamedRead.textContent, 'Read', 'Filename chip right of Edited must not be translated');
  assert.equal(vRead.textContent, 'Đã đọc');
  assert.equal(argNamedSettings.textContent, 'Settings', 'File chip button right of Read must not be translated');

  // Task Log with data-uri translates cleanly; all other data-uri nodes stay strictly protected
  assert.equal(vAnalyzed.textContent, 'Đã phân tích');
  assert.equal(taskLogBtn.textContent, 'Log tác vụ');
  assert.equal(taskLogBtn.getAttribute('title'), 'file:///tmp/.system_generated/tasks/task-910.log', 'Path title on data-uri Task Log must stay untouched');
  assert.equal(fileUriSettingsBtn.textContent, 'Settings');
  assert.equal(fileUriLogBtn.textContent, 'task-910.log');
  assert.equal(fileUriAnchor.textContent, 'Task Log');
  assert.equal(fileUriBothAttrs.textContent, 'Task Log');

  // Live residual step suffixes translate cleanly
  assert.equal(liveFin.textContent, 'Run MOSS server đã hoàn tất');
  assert.equal(liveExit.textContent, 'npm test · Mã thoát 1');
  assert.equal(liveTimeout.textContent, 'BuildTask: Đã hết thời gian chờ thông báo');

  inst.destroy();
  assert.equal(taskLogBtn.textContent, 'Task Log', 'destroy() must restore Task Log losslessly');
  assert.equal(liveFin.textContent, 'Run MOSS server finished');
  assert.equal(liveExit.textContent, 'npm test · Exited with code 1');
  assert.equal(liveTimeout.textContent, 'BuildTask: Notification timeout reached');

  // 3) P2-1: cvUnsubs must NOT register redundant strong refs on skipped non-cv descendants
  const cvEnv = createTestEnv(1000);
  const elListeners = new WeakMap();
  const patchEl = (el) => {
    el.addEventListener = (ev, fn) => {
      let m = elListeners.get(el);
      if (!m) { m = new Map(); elListeners.set(el, m); }
      if (!m.has(ev)) m.set(ev, new Set());
      m.get(ev).add(fn);
    };
    el.removeEventListener = (ev, fn) => { elListeners.get(el)?.get(ev)?.delete(fn); };
    el.dispatchEvent = (e) => {
      for (const fn of [...(elListeners.get(el)?.get(e.type) || [])]) fn(e);
      cvEnv.doc.dispatchEvent(e);
    };
    return el;
  };
  const bus = domBusMod.createInstance(cvEnv.doc, cvEnv.win);
  cvEnv.win.__agDomBus = bus;
  cvEnv.win.__agPrismDomBus = bus;

  const cvConv = cvEnv.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const skippedTurn = patchEl(cvEnv.makeEl('div', { attrs: { 'data-step-rows': 'true' } }));
  const descendants = [];
  for (let i = 0; i < 30; i++) {
    const row = cvEnv.makeEl('div', { attrs: { 'data-step-index': String(i) } });
    const sp = cvEnv.makeEl('span', { text: 'Asking 4 questions' });
    row.append(sp);
    skippedTurn.append(row);
    descendants.push(sp);
  }
  cvConv.append(skippedTurn);
  cvEnv.doc.body.append(cvConv);

  const unsubSeed = bus.observeVisibility(skippedTurn, () => {}, { doc: cvEnv.doc, io: false });
  skippedTurn.dispatchEvent({ type: 'contentvisibilityautostatechange', skipped: true, target: skippedTurn });
  assert.equal(bus.isSkipped(descendants[0]), true);

  const cvInst = runtime.mountHostI18n({
    root: cvEnv.win,
    doc: cvEnv.doc,
    dict: viDict,
    mode: 'on',
    nowFn: cvEnv.nowFn,
    setTimeoutFn: cvEnv.setTimeoutFn,
    clearTimeoutFn: cvEnv.clearTimeoutFn,
    rafFn: cvEnv.rafFn,
    cancelRafFn: cvEnv.cancelRafFn,
  });
  // Trigger mutations directly on 15 descendants while ancestor turn is still skipped
  for (let i = 0; i < 15; i++) {
    const extra = cvEnv.makeEl('span', { text: 'Waiting for user input' });
    skippedTurn.children[i].append(extra);
  }
  cvEnv.advanceTime(50);
  assert.equal(bus.getDebugState().visibilityObservedCount, 1, 'Document capture handler is active; 0 redundant descendant visibility observers may be registered');

  // Reveal ancestor -> translates all descendants incrementally
  skippedTurn.dispatchEvent({ type: 'contentvisibilityautostatechange', skipped: false, target: skippedTurn });
  cvEnv.advanceTime(50);
  assert.equal(descendants[0].textContent, 'Đang hỏi 4 câu hỏi');
  assert.equal(descendants[29].textContent, 'Đang hỏi 4 câu hỏi');

  cvInst.destroy();
  unsubSeed();
  assert.equal(bus.getDebugState().visibilityObservedCount, 0);

  // Fallback path (no doc.addEventListener): deduplicates all descendants onto the single skipped ancestor cvRoot
  const fbEnv = createTestEnv(1000);
  const fbBus = domBusMod.createInstance(fbEnv.doc, fbEnv.win);
  fbEnv.win.__agDomBus = fbBus;
  const fbTurn = patchEl(fbEnv.makeEl('div', { attrs: { 'data-step-rows': 'true' } }));
  for (let i = 0; i < 10; i++) {
    const r = fbEnv.makeEl('div', { attrs: { 'data-step-index': String(i) } });
    r.append(fbEnv.makeEl('span', { text: 'Asking 4 questions' }));
    fbTurn.append(r);
  }
  fbEnv.doc.body.append(fbTurn);
  const fbSeed = fbBus.observeVisibility(fbTurn, () => {}, { doc: fbEnv.doc, io: false });
  fbTurn.dispatchEvent({ type: 'contentvisibilityautostatechange', skipped: true, target: fbTurn });
  const savedAdd = fbEnv.doc.addEventListener;
  fbEnv.doc.addEventListener = undefined;
  const fbInst = runtime.mountHostI18n({
    root: fbEnv.win,
    doc: fbEnv.doc,
    dict: viDict,
    mode: 'on',
    nowFn: fbEnv.nowFn,
    setTimeoutFn: fbEnv.setTimeoutFn,
    clearTimeoutFn: fbEnv.clearTimeoutFn,
    rafFn: fbEnv.rafFn,
    cancelRafFn: fbEnv.cancelRafFn,
  });
  for (let i = 0; i < 10; i++) fbTurn.children[i].append(fbEnv.makeEl('span', { text: 'Waiting for user input' }));
  fbEnv.advanceTime(50);
  assert.equal(fbBus.getDebugState().visibilityObservedCount, 1, 'Fallback observeVisibility must deduplicate onto skipped ancestor cvRoot, not register 10 descendants');
  fbEnv.doc.addEventListener = savedAdd;
  fbInst.destroy();
  fbSeed();
  assert.equal(fbBus.getDebugState().visibilityObservedCount, 0);
  fbBus.destroy(fbEnv.doc, fbEnv.win);
  bus.destroy(cvEnv.doc, cvEnv.win);
});

test('Visible blurred-window cold scan drains pendingNodes step rows cleanly while preserving hidden=true and performance-tier hibernation', () => {
  const dict = {
    exact: {
      Settings: 'Cài đặt',
      Save: 'Lưu',
      'Asking 4 questions': 'Đang hỏi 4 câu hỏi',
      'Waiting for user input': 'Đang chờ người dùng nhập',
    },
    patterns: [],
  };

  function buildLargeTreeWithSteps(env, buttonCount = 190, stepCount = 30) {
    const header = env.makeEl('div');
    const btns = [];
    for (let i = 0; i < buttonCount; i++) {
      const b = env.makeEl('button', { text: 'Settings' });
      btns.push(b);
      header.append(b);
    }
    const convView = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
    const stepList = env.makeEl('div', { attrs: { 'data-step-rows': 'true' } });
    const steps = [];
    for (let i = 0; i < stepCount; i++) {
      const row = env.makeEl('div', { attrs: { 'data-step-index': String(i) } });
      const sp = env.makeEl('span', { text: i % 2 === 0 ? 'Asking 4 questions' : 'Waiting for user input' });
      row.append(sp);
      stepList.append(row);
      steps.push(sp);
    }
    convView.append(stepList);
    env.doc.body.append(header, convView);
    return { btns, steps };
  }

  // 1a. Hot-inject / cold-boot on visible but unfocused window (data-ag-cs-win-blur="1", hidden=false, default balanced tier)
  const blurBootEnv = createTestEnv(1000);
  blurBootEnv.doc.documentElement.setAttribute('data-ag-cs-win-blur', '1');
  const tree1a = buildLargeTreeWithSteps(blurBootEnv);
  const inst1a = runtime.mountHostI18n({
    root: blurBootEnv.win,
    doc: blurBootEnv.doc,
    dict,
    mode: 'auto',
    nowFn: blurBootEnv.nowFn,
    setTimeoutFn: blurBootEnv.setTimeoutFn,
    clearTimeoutFn: blurBootEnv.clearTimeoutFn,
    rafFn: blurBootEnv.rafFn,
    cancelRafFn: blurBootEnv.cancelRafFn,
  });
  assert.equal(tree1a.btns[0].textContent, 'Cài đặt', 'Initial visible-blur sync budget translates top controls');
  blurBootEnv.advanceTime(1300);
  assert.equal(tree1a.btns.filter((b) => b.textContent === 'Cài đặt').length, 190, 'All deferred header buttons must drain');
  assert.equal(
    tree1a.steps.filter((s) => s.textContent === 'Đang hỏi 4 câu hỏi' || s.textContent === 'Đang chờ người dùng nhập').length,
    30,
    'All deferred conversation step rows in pendingNodes must drain cleanly even under data-ag-cs-win-blur="1"'
  );
  assert.equal(blurBootEnv.observerInstances[0].connected, false, 'After initial drain completes, MO disconnects under win-blur');
  assert.equal(blurBootEnv.timers.size, 0, '0 rAF/timers remain after drain + Layer 2b window under win-blur');

  // Subsequent mutations while still blurred still stay hibernated until focus
  const lateBtn1a = blurBootEnv.makeEl('button', { text: 'Save' });
  blurBootEnv.doc.body.append(lateBtn1a);
  blurBootEnv.advanceTime(100);
  assert.equal(lateBtn1a.textContent, 'Save', 'Regular post-boot mutation still hibernates under win-blur');
  blurBootEnv.doc.documentElement.removeAttribute('data-ag-cs-win-blur');
  blurBootEnv.win.dispatchEvent({ type: 'focus' });
  blurBootEnv.advanceTime(100);
  assert.equal(lateBtn1a.textContent, 'Lưu', 'Focus wake catches up missed DOM after win-blur');
  inst1a.destroy();

  // 1b. Mid-drain blur transition (focused on frame 0, then data-ag-cs-win-blur="1" arrives before rAF flush)
  const midBlurEnv = createTestEnv(1000);
  const tree1b = buildLargeTreeWithSteps(midBlurEnv);
  const inst1b = runtime.mountHostI18n({
    root: midBlurEnv.win,
    doc: midBlurEnv.doc,
    dict,
    mode: 'on',
    nowFn: midBlurEnv.nowFn,
    setTimeoutFn: midBlurEnv.setTimeoutFn,
    clearTimeoutFn: midBlurEnv.clearTimeoutFn,
    rafFn: midBlurEnv.rafFn,
    cancelRafFn: midBlurEnv.cancelRafFn,
  });
  const syncDone1b = tree1b.steps.filter((s) => s.textContent !== 'Asking 4 questions' && s.textContent !== 'Waiting for user input').length;
  assert.ok(syncDone1b < 30, 'Step rows exceed initial 160-node budget and are queued into pendingNodes');
  midBlurEnv.doc.documentElement.setAttribute('data-ag-cs-win-blur', '1');
  const midBlurObs = midBlurEnv.observerInstances.find((o) => o.options?.attributeFilter?.includes('data-ag-cs-win-blur'));
  midBlurObs?.cb([{ type: 'attributes', attributeName: 'data-ag-cs-win-blur' }]);
  midBlurEnv.flushObservers();
  midBlurEnv.advanceTime(200);
  assert.equal(
    tree1b.steps.filter((s) => s.textContent === 'Đang hỏi 4 câu hỏi' || s.textContent === 'Đang chờ người dùng nhập').length,
    30,
    'Mid-drain win-blur must NOT drop pendingNodes step rows half-translated'
  );
  assert.equal(midBlurEnv.observerInstances[0].connected, false, 'MO disconnects once pendingNodes finish draining under win-blur');
  assert.equal(midBlurEnv.timers.size, 0);
  inst1b.destroy();

  // 2. document.hidden === true must ALWAYS hibernate immediately (both on mount and mid-drain)
  const hiddenEnv = createTestEnv(1000);
  hiddenEnv.doc.hidden = true;
  const treeHidden = buildLargeTreeWithSteps(hiddenEnv, 10, 5);
  const instHidden = runtime.mountHostI18n({
    root: hiddenEnv.win,
    doc: hiddenEnv.doc,
    dict,
    mode: 'on',
    nowFn: hiddenEnv.nowFn,
    setTimeoutFn: hiddenEnv.setTimeoutFn,
    clearTimeoutFn: hiddenEnv.clearTimeoutFn,
    rafFn: hiddenEnv.rafFn,
    cancelRafFn: hiddenEnv.cancelRafFn,
  });
  hiddenEnv.advanceTime(200);
  assert.equal(treeHidden.btns.filter((b) => b.textContent === 'Cài đặt').length, 0, 'Hidden doc must perform 0 initial scan');
  assert.equal(treeHidden.steps.filter((s) => s.textContent === 'Đang hỏi 4 câu hỏi').length, 0);
  assert.equal(hiddenEnv.timers.size, 0, 'Hidden doc must schedule 0 timers/rAF');
  hiddenEnv.doc.hidden = false;
  hiddenEnv.doc.dispatchEvent({ type: 'visibilitychange' });
  hiddenEnv.advanceTime(100);
  assert.equal(treeHidden.btns[0].textContent, 'Cài đặt', 'Restoring visibility translates pending UI');
  assert.equal(treeHidden.steps[0].textContent, 'Đang hỏi 4 câu hỏi');
  instHidden.destroy();

  const hiddenMidEnv = createTestEnv(1000);
  const treeHiddenMid = buildLargeTreeWithSteps(hiddenMidEnv);
  const instHiddenMid = runtime.mountHostI18n({
    root: hiddenMidEnv.win,
    doc: hiddenMidEnv.doc,
    dict,
    mode: 'on',
    nowFn: hiddenMidEnv.nowFn,
    setTimeoutFn: hiddenMidEnv.setTimeoutFn,
    clearTimeoutFn: hiddenMidEnv.clearTimeoutFn,
    rafFn: hiddenMidEnv.rafFn,
    cancelRafFn: hiddenMidEnv.cancelRafFn,
  });
  hiddenMidEnv.doc.hidden = true;
  hiddenMidEnv.doc.dispatchEvent({ type: 'visibilitychange' });
  assert.equal(hiddenMidEnv.timers.size, 0, 'Becoming hidden mid-drain must cancel rAF immediately');
  assert.equal(treeHiddenMid.steps[29].textContent, 'Waiting for user input', 'Hidden mid-drain must halt immediately');
  hiddenMidEnv.doc.hidden = false;
  hiddenMidEnv.doc.dispatchEvent({ type: 'visibilitychange' });
  hiddenMidEnv.advanceTime(200);
  assert.equal(treeHiddenMid.steps[29].textContent, 'Đang chờ người dùng nhập', 'Unhiding resumes and finishes all steps');
  instHiddenMid.destroy();

  // 3. performance tier keeps strict win-blur power-saving hibernation (on mount and mid-drain)
  const perfEnv = createTestEnv(1000);
  perfEnv.doc.documentElement.setAttribute('data-ag-cs-perf-mode', 'performance');
  perfEnv.doc.documentElement.setAttribute('data-ag-cs-win-blur', '1');
  const treePerf = buildLargeTreeWithSteps(perfEnv, 10, 5);
  const instPerf = runtime.mountHostI18n({
    root: perfEnv.win,
    doc: perfEnv.doc,
    dict,
    mode: 'on',
    nowFn: perfEnv.nowFn,
    setTimeoutFn: perfEnv.setTimeoutFn,
    clearTimeoutFn: perfEnv.clearTimeoutFn,
    rafFn: perfEnv.rafFn,
    cancelRafFn: perfEnv.cancelRafFn,
  });
  perfEnv.advanceTime(200);
  assert.equal(treePerf.btns.filter((b) => b.textContent === 'Cài đặt').length, 0, 'performance tier under win-blur must skip cold scan');
  assert.equal(perfEnv.timers.size, 0);
  perfEnv.doc.documentElement.removeAttribute('data-ag-cs-win-blur');
  perfEnv.win.dispatchEvent({ type: 'focus' });
  perfEnv.advanceTime(100);
  assert.equal(treePerf.btns[0].textContent, 'Cài đặt', 'Clearing win-blur wakes performance tier');
  assert.equal(treePerf.steps[0].textContent, 'Đang hỏi 4 câu hỏi');
  instPerf.destroy();

  const perfMidEnv = createTestEnv(1000);
  perfMidEnv.doc.documentElement.setAttribute('data-ag-cs-perf-mode', 'performance');
  const treePerfMid = buildLargeTreeWithSteps(perfMidEnv);
  const instPerfMid = runtime.mountHostI18n({
    root: perfMidEnv.win,
    doc: perfMidEnv.doc,
    dict,
    mode: 'on',
    nowFn: perfMidEnv.nowFn,
    setTimeoutFn: perfMidEnv.setTimeoutFn,
    clearTimeoutFn: perfMidEnv.clearTimeoutFn,
    rafFn: perfMidEnv.rafFn,
    cancelRafFn: perfMidEnv.cancelRafFn,
  });
  perfMidEnv.doc.documentElement.setAttribute('data-ag-cs-win-blur', '1');
  const perfBlurObs = perfMidEnv.observerInstances.find((o) => o.options?.attributeFilter?.includes('data-ag-cs-win-blur'));
  perfBlurObs?.cb([{ type: 'attributes', attributeName: 'data-ag-cs-win-blur' }]);
  perfMidEnv.advanceTime(200);
  assert.equal(perfMidEnv.timers.size, 0, 'performance tier must halt mid-drain rAF immediately on win-blur');
  assert.equal(treePerfMid.steps[29].textContent, 'Waiting for user input');
  perfMidEnv.doc.documentElement.removeAttribute('data-ag-cs-win-blur');
  perfMidEnv.win.dispatchEvent({ type: 'focus' });
  perfMidEnv.advanceTime(200);
  assert.equal(treePerfMid.steps[29].textContent, 'Đang chờ người dùng nhập', 'Focus wake completes remaining steps on performance tier');
  instPerfMid.destroy();
});

test('ReDoS regression: isStepPlainTextAllowed and looksLikeStepPathOrCmd handle 50k adversarial inputs in < 50ms with 100% semantic parity', () => {
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  // 1) Semantic parity checks for isStepPlainTextAllowed
  const allowedPlain = [
    'Thought for 12s',
    'Worked for 54s',
    'Thinking...',
    'Thinking…',
    'Thought process',
    'Asking 4 questions',
    'Waiting for user input',
    'Explored 3 files, ran 2 commands',
    'Ran npm test',
    'Running build',
    'Edited foo.js',
    'Read 1 message from board',
    'Analyzed src/index.js',
    'Searched files',
    'Viewed file',
    'Listed directory',
    'Checked status',
    'Deleted temp.txt',
    'Posted #12 to board',
    'Killed worker w1',
    'Worked',
    'Timed 5s',
    'Timer has expired',
    '4/4 steps',
    '3 tasks running',
    'Outside of Project',
    'Inside of Project',
    'Task Log',
    'Task Logs',
    'Agent finished',
    'Process exited',
    'Exited with code -1',
    'Notification timeout reached',
    'finished',
    'Finished',
    'Run MOSS server finished',
    'npm test · Exited with code 1',
    'BuildTask: Notification timeout reached',
  ];
  for (const s of allowedPlain) {
    assert.equal(runtime.isStepPlainTextAllowed(s), true, `Expected step plain text allowed: ${s}`);
  }
  const blockedPlain = [
    '',
    'Settings',
    'Save',
    'unfinished',
    'My task finished yesterday',
    'npm test · Exited with code abc',
    'BuildTask: Notification timeout reached soon',
    'a'.repeat(261) + ' finished',
  ];
  for (const s of blockedPlain) {
    assert.equal(runtime.isStepPlainTextAllowed(s), false, `Expected step plain text blocked: ${s.slice(0, 40)}`);
  }

  // 2) Semantic parity checks for looksLikeStepPathOrCmd
  const matchedPathsOrCmds = [
    'C:\\repo\\file.js',
    '/usr/local/bin/node',
    './run.sh',
    '../package.json',
    '~/notes.md',
    'npm test --watch',
    'git status',
    'src/components/Settings.ts',
    'a/b',
    'foo\\bar',
    'cmd --flag-1',
    'task --dry_run',
  ];
  for (const s of matchedPathsOrCmds) {
    assert.equal(runtime.looksLikeStepPathOrCmd(s), true, `Expected step path/cmd matched: ${s}`);
  }
  const nonPathsOrCmds = [
    '',
    'Settings',
    'Task Log',
    'foo --',
    'foo --.bar',
    'a'.repeat(261) + '/b',
    'npm ' + 'a'.repeat(260),
  ];
  for (const s of nonPathsOrCmds) {
    assert.equal(runtime.looksLikeStepPathOrCmd(s), false, `Expected non-path/cmd: ${s.slice(0, 40)}`);
  }

  // 3) 50,000-char adversarial ReDoS stress tests (each individual call < 50ms)
  const advInputs = [
    'a' + ' '.repeat(50000) + 'b',
    ' '.repeat(50000) + 'b',
    'a'.repeat(50000) + '!',
  ];
  for (const input of advInputs) {
    const tPlain0 = performance.now();
    assert.equal(runtime.isStepPlainTextAllowed(input), false);
    const plainElapsed = performance.now() - tPlain0;
    assert.ok(plainElapsed < 50, `isStepPlainTextAllowed took ${plainElapsed.toFixed(2)}ms on 50k input`);

    const tPath0 = performance.now();
    assert.equal(runtime.looksLikeStepPathOrCmd(input), false);
    const pathElapsed = performance.now() - tPath0;
    assert.ok(pathElapsed < 50, `looksLikeStepPathOrCmd took ${pathElapsed.toFixed(2)}ms on 50k input`);
  }

  // 4) Full DOM mountHostI18n execution path (translateTextNode + isStepArgElementSelf + translateAttributes)
  const env = createTestEnv(1000);
  const conv = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const stepRow = env.makeEl('div', { attrs: { 'data-step-index': '0' } });
  const spans = advInputs.map((txt) => env.makeEl('span', { attrs: { title: txt }, text: txt }));
  const pathTitleSpan = env.makeEl('span', { attrs: { title: 'src/components/Settings.ts' }, text: 'Settings' });
  const normalTitleBtn = env.makeEl('button', { attrs: { title: 'Settings' }, text: 'Save' });
  stepRow.append(...spans, pathTitleSpan, normalTitleBtn);
  conv.append(stepRow);
  env.doc.body.append(conv);

  const tDom0 = performance.now();
  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });
  const domElapsed = performance.now() - tDom0;
  assert.ok(domElapsed < 50, `mountHostI18n on 50k adversarial step nodes took ${domElapsed.toFixed(2)}ms`);

  for (let i = 0; i < advInputs.length; i++) {
    assert.equal(spans[i].textContent, advInputs[i]);
    assert.equal(spans[i].getAttribute('title'), advInputs[i]);
  }
  assert.equal(pathTitleSpan.getAttribute('title'), 'src/components/Settings.ts');
  assert.equal(pathTitleSpan.textContent, 'Settings');
  assert.equal(normalTitleBtn.getAttribute('title'), 'Cài đặt');
  assert.equal(normalTitleBtn.textContent, 'Lưu');

  inst.destroy();
});

test('Sidebar chrome (Projects/Conversations/Pinned/Coordinator) translates in on/auto modes, Base UI portals translate synchronously without flash, and sidebar click rescans conversation-view with O(1) non-sidebar/off bailout', () => {
  const dict = {
    exact: {
      Projects: 'Dự án',
      Conversations: 'Cuộc trò chuyện',
      Pinned: 'Đã ghim',
      Coordinator: 'Điều phối viên',
      Collapse: 'Thu gọn',
      Rename: 'Đổi tên',
      Delete: 'Xóa',
      Review: 'Xem xét',
      Save: 'Lưu',
      Settings: 'Cài đặt',
    },
    patterns: [],
  };

  for (const activeMode of ['on', 'auto']) {
    const env = createTestEnv(1000);
    const sidebarList = env.makeEl('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
    const projHdr = env.makeEl('div', { attrs: { 'data-testid': 'section-header' } });
    const projBtn = env.makeEl('button', { text: 'Projects' });
    projHdr.append(projBtn);
    const convHdr = env.makeEl('div', { attrs: { 'data-testid': 'section-header' } });
    const convH2 = env.makeEl('h2', { text: 'Conversations' });
    convHdr.append(convH2);
    const pinnedHdr = env.makeEl('div', { attrs: { 'data-testid': 'pinned-section-header' }, text: 'Pinned' });
    const coordHdr = env.makeEl('div', { attrs: { 'data-testid': 'coordinator-section-header' }, text: 'Coordinator' });
    const projNameBtn = env.makeEl('button', { attrs: { 'data-testid': 'project-header' }, text: 'Projects' });
    const wsSwitcher = env.makeEl('button', { attrs: { 'data-testid': 'workspace-switcher' }, text: 'Settings' });
    const convRow = env.makeEl('button', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: 'Save' });
    const collapseBtn = env.makeEl('button', { text: 'Collapse' });
    const prismBtn = env.makeEl('button', { attrs: { 'data-ag-owned': '1' }, text: 'Settings' });
    sidebarList.append(projHdr, convHdr, pinnedHdr, coordHdr, projNameBtn, wsSwitcher, convRow, collapseBtn, prismBtn);

    const convView = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
    const reviewBtn = env.makeEl('button', { text: 'Review' });
    convView.append(reviewBtn);

    const outsideBtn = env.makeEl('button', { text: 'Settings' });
    env.doc.body.append(sidebarList, convView, outsideBtn);

    const inst = runtime.mountHostI18n({
      root: env.win,
      doc: env.doc,
      dict,
      mode: activeMode,
      nowFn: env.nowFn,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
      rafFn: env.rafFn,
      cancelRafFn: env.cancelRafFn,
    });

    // Advance past auto-mode Layer 2b timers so timer assertions are deterministic
    if (activeMode === 'auto') env.advanceTime(1300);

    // 1) Sidebar chrome translates cleanly while user rows/headers/Prism controls remain protected
    assert.equal(projBtn.textContent, 'Dự án');
    assert.equal(convH2.textContent, 'Cuộc trò chuyện');
    assert.equal(pinnedHdr.textContent, 'Đã ghim');
    assert.equal(coordHdr.textContent, 'Điều phối viên');
    assert.equal(collapseBtn.textContent, 'Thu gọn');
    assert.equal(projNameBtn.textContent, 'Projects', 'User project-header must remain protected');
    assert.equal(wsSwitcher.textContent, 'Settings', 'User workspace-switcher must remain protected');
    assert.equal(convRow.textContent, 'Save', 'User conversation-row-sidebar title must remain protected');
    assert.equal(prismBtn.textContent, 'Settings', 'Prism-owned sidebar button must remain protected');

    // 2) Dynamically mounted Base UI floating menu portal translates synchronously in MO microtask (0-frame flash, no rAF needed)
    const basePortal = env.makeEl('div', { attrs: { 'data-base-ui-portal': '' } });
    const focusGuard = env.makeEl('span', { attrs: { 'data-base-ui-focus-guard': '' }, text: 'Save' });
    const menu = env.makeEl('div', { attrs: { role: 'menu' } });
    const renameItem = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Rename' });
    const deleteItem = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Delete' });
    menu.append(renameItem, deleteItem);
    basePortal.append(focusGuard, menu);
    env.doc.body.append(basePortal);
    env.flushObservers();
    // Assert BEFORE advancing timers / rAF — proves synchronous zero-flash translation inside MO callback
    assert.equal(renameItem.textContent, 'Đổi tên');
    assert.equal(deleteItem.textContent, 'Xóa');
    assert.equal(focusGuard.textContent, 'Save', 'Base UI focus guard must stay untouched');

    // 2b) Dynamically appended sidebar section-header (both direct and nested wrapper) translates while user rows stay untouched
    const dynHdr = env.makeEl('div', { attrs: { 'data-testid': 'section-header' }, text: 'Conversations' });
    const dynUserRow = env.makeEl('button', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: 'Projects' });
    const nestedWrap = env.makeEl('div');
    sidebarList.append(dynHdr, dynUserRow, nestedWrap);
    env.flushObservers();
    assert.equal(dynHdr.textContent, 'Cuộc trò chuyện');
    assert.equal(dynUserRow.textContent, 'Projects');

    const nestedBtn = env.makeEl('button', { text: 'Collapse' });
    nestedWrap.append(nestedBtn);
    env.flushObservers();
    assert.equal(nestedBtn.textContent, 'Thu gọn');

    // 3) Clicking non-sidebar buttons must O(1) bail out without scheduling any timer
    env.advanceTime(50);
    assert.equal(env.timers.size, 0);
    env.doc.dispatchEvent({ type: 'click', target: outsideBtn });
    env.doc.dispatchEvent({ type: 'click', target: reviewBtn });
    env.doc.dispatchEvent({ type: 'click', target: prismBtn });
    assert.equal(env.timers.size, 0, 'Non-sidebar / Prism clicks must O(1) bail out with 0 timers');

    // 4) Left-clicking a conversation row rescans conversation-view even if pointerenter fires immediately after
    reviewBtn.firstChild._nodeValue = 'Review';
    env.doc.dispatchEvent({ type: 'click', target: convRow });
    assert.ok(env.timers.size >= 1, 'Sidebar conversation row click schedules rescan');
    env.advanceTime(5);
    env.doc.dispatchEvent({ type: 'pointerenter', target: outsideBtn });
    env.advanceTime(120);
    assert.equal(reviewBtn.textContent, 'Xem xét');

    // 5) Capture click listener is registered and cleanly removed on destroy() (0 leaks + lossless restore)
    assert.ok((env.docListeners.get('click:true')?.size || 0) >= 1, 'capture click listener must be registered');
    inst.destroy();
    assert.equal(env.docListeners.get('click:true')?.size || 0, 0, 'capture click listener must be removed on destroy()');
    assert.equal(env.timers.size, 0);
    assert.equal(projBtn.textContent, 'Projects');
    assert.equal(convH2.textContent, 'Conversations');
    assert.equal(pinnedHdr.textContent, 'Pinned');
    assert.equal(coordHdr.textContent, 'Coordinator');
    assert.equal(collapseBtn.textContent, 'Collapse');
    assert.equal(dynHdr.textContent, 'Conversations');
    assert.equal(nestedBtn.textContent, 'Collapse');
    assert.equal(renameItem.textContent, 'Rename');
    assert.equal(deleteItem.textContent, 'Delete');
  }

  // 6) In off mode, clicking sidebar conversation row must O(1) bail out with 0 timers while sidebar chrome restoration works
  const offEnv = createTestEnv(1000);
  const offSidebar = offEnv.makeEl('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
  const offHdr = offEnv.makeEl('div', { attrs: { 'data-testid': 'section-header' }, text: 'Dự án' });
  const offRow = offEnv.makeEl('button', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: 'Dự án' });
  offSidebar.append(offHdr, offRow);
  offEnv.doc.body.append(offSidebar);

  const offInst = runtime.mountHostI18n({
    root: offEnv.win,
    doc: offEnv.doc,
    dict,
    mode: 'off',
    nowFn: offEnv.nowFn,
    setTimeoutFn: offEnv.setTimeoutFn,
    clearTimeoutFn: offEnv.clearTimeoutFn,
    rafFn: offEnv.rafFn,
    cancelRafFn: offEnv.cancelRafFn,
  });
  assert.equal(offHdr.textContent, 'Projects');
  assert.equal(offRow.textContent, 'Dự án', 'off mode must still protect user conversation row');
  assert.equal(offEnv.timers.size, 0);
  offEnv.doc.dispatchEvent({ type: 'click', target: offRow });
  assert.equal(offEnv.timers.size, 0, 'off mode click must O(1) bail out with 0 timers');
  offInst.destroy();
  assert.equal(offEnv.docListeners.get('click:true')?.size || 0, 0);
});

test('External localization auto-yield for agy-powertools (__agyLocalization): auto yields initially and on delayed Layer 2b injection, while explicit on takes control', () => {
  const dict = { exact: { Settings: 'Cài đặt', Save: 'Lưu' }, patterns: [] };

  // 1) Initial Layer 1 auto-yield when __agyLocalization is present
  const envAuto = createTestEnv(1000);
  envAuto.win.__agyLocalization = { version: '1.0.0' };
  const btnAuto = envAuto.makeEl('button', { text: 'Settings' });
  envAuto.doc.body.append(btnAuto);

  const l1 = runtime.detectLayer1External(envAuto.win, envAuto.doc);
  assert.equal(l1.hit, true);
  assert.equal(l1.provider, 'agy-powertools');
  assert.equal(l1.detail, 'global:__agyLocalization');

  const instAuto = runtime.mountHostI18n({
    root: envAuto.win,
    doc: envAuto.doc,
    dict,
    mode: 'auto',
    nowFn: envAuto.nowFn,
    setTimeoutFn: envAuto.setTimeoutFn,
    clearTimeoutFn: envAuto.clearTimeoutFn,
    rafFn: envAuto.rafFn,
    cancelRafFn: envAuto.cancelRafFn,
  });
  const stAuto = instAuto.getStatus();
  assert.equal(stAuto.active, false);
  assert.equal(stAuto.status, 'yielded');
  assert.equal(stAuto.yielded, true);
  assert.equal(stAuto.detectedProvider, 'agy-powertools');
  assert.equal(btnAuto.textContent, 'Settings', 'auto mode must leave UI untouched when __agyLocalization is present');
  instAuto.destroy();

  // 2) Delayed Layer 2b arrival of __agyLocalization rolls back cleanly in auto mode
  const envLate = createTestEnv(1000);
  const btnLate = envLate.makeEl('button', { text: 'Settings' });
  envLate.doc.body.append(btnLate);
  const instLate = runtime.mountHostI18n({
    root: envLate.win,
    doc: envLate.doc,
    dict,
    mode: 'auto',
    nowFn: envLate.nowFn,
    setTimeoutFn: envLate.setTimeoutFn,
    clearTimeoutFn: envLate.clearTimeoutFn,
    rafFn: envLate.rafFn,
    cancelRafFn: envLate.cancelRafFn,
  });
  assert.equal(instLate.getStatus().status, 'active');
  assert.equal(btnLate.textContent, 'Cài đặt');
  envLate.win.__agyLocalization = { active: true };
  envLate.advanceTime(500);
  const stLate = instLate.getStatus();
  assert.equal(stLate.status, 'yielded');
  assert.equal(stLate.yielded, true);
  assert.equal(stLate.detectedProvider, 'agy-powertools');
  assert.equal(btnLate.textContent, 'Settings', 'Delayed __agyLocalization must roll back translated text losslessly');
  instLate.destroy();

  // 3) Explicit mode="on" overrides auto-yield and keeps user in control
  const envOn = createTestEnv(1000);
  envOn.win.__agyLocalization = { active: true };
  const btnOn = envOn.makeEl('button', { text: 'Save' });
  envOn.doc.body.append(btnOn);
  const instOn = runtime.mountHostI18n({
    root: envOn.win,
    doc: envOn.doc,
    dict,
    mode: 'on',
    nowFn: envOn.nowFn,
    setTimeoutFn: envOn.setTimeoutFn,
    clearTimeoutFn: envOn.clearTimeoutFn,
    rafFn: envOn.rafFn,
    cancelRafFn: envOn.cancelRafFn,
  });
  envOn.advanceTime(1300);
  const stOn = instOn.getStatus();
  assert.equal(stOn.active, true);
  assert.equal(stOn.status, 'active');
  assert.equal(stOn.yielded, false);
  assert.equal(btnOn.textContent, 'Lưu', 'Explicit mode="on" must translate even when __agyLocalization exists');
  instOn.destroy();
  assert.equal(btnOn.textContent, 'Save');
});

test('domBus omits global characterData:true and capture pointerenter O(1) skips ordinary prose while still translating trigger tooltips', () => {
  const dict = { exact: { Copy: 'Sao chép', Settings: 'Cài đặt' }, patterns: [] };
  const env = createTestEnv(1000);
  const subscriptions = [];
  env.win.__agDomBus = {
    subscribe(id, cb, opts) {
      subscriptions.push({ id, cb, opts });
      return () => {};
    },
    runChunked(items, fn) {
      for (let i = 0; i < items.length; i++) fn(items[i], i);
      return Promise.resolve();
    },
  };

  const proseWrap = env.makeEl('div', { className: 'markdown-body' });
  const proseP = env.makeEl('p', { text: 'Streaming plain paragraph content' });
  const proseSpan = env.makeEl('span', { text: 'Inline prose word' });
  proseP.append(proseSpan);
  proseWrap.append(proseP);

  const triggerBtn = env.makeEl('button', { text: 'Settings' });
  const tipHost = env.makeEl('span', { attrs: { 'data-tooltip-id': 'tip-copy' }, text: 'Copy' });
  env.doc.body.append(proseWrap, triggerBtn, tipHost);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  try {
    // 1) domBus subscription must NOT subscribe global characterData:true
    const domSub = subscriptions.find((s) => s.id === 'host-i18n-dom');
    assert.ok(domSub, 'host-i18n must subscribe via __agDomBus when available');
    assert.notEqual(domSub.opts?.observeOptions?.characterData, true, 'host-i18n-dom must not enable global characterData:true on domBus');
    assert.notEqual(domSub.opts?.characterData, true, 'host-i18n-dom opts.characterData must not be true');

    // Clear initial timers after mount
    env.advanceTime(1500);
    assert.equal(env.timers.size, 0);

    // 2) Hovering plain prose elements must O(1) bail out with 0 timers scheduled
    for (const plain of [proseWrap, proseP, proseSpan]) {
      env.doc.dispatchEvent({ type: 'pointerenter', target: plain });
    }
    assert.equal(env.timers.size, 0, 'pointerenter over plain prose div/p/span must O(1) bail out with 0 hover timers');

    // 3) Hovering real trigger (<button> or [data-tooltip-id]) still schedules delayed tooltip translation
    const lateTip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'Copy' });
    env.doc.body.childNodes.push(lateTip);
    lateTip.parentNode = env.doc.body;
    lateTip.parentElement = env.doc.body;

    env.doc.dispatchEvent({ type: 'pointerenter', target: triggerBtn });
    assert.ok(env.timers.size >= 1, 'Hovering interactive button must still schedule trailing tooltip scan');
    env.advanceTime(200);
    assert.equal(lateTip.textContent, 'Sao chép', 'Trailing scan from interactive trigger must translate delayed tooltip');
  } finally {
    inst.destroy();
  }
});

test('Model selector panel whitelist (ces-ag-panel-enhanced exemption, badges, tooltips, Usage hovercard, off restore) preserves model names, effort levels & conversation-list-sidebar boundary', () => {
  const env = createTestEnv(1000);
  const viDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  // Confirm conversation-list-sidebar remains in USER_CONTENT_BOUNDARY (PR #133 architecture preserved)
  const sidebarList = env.makeEl('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
  assert.equal(runtime.isUserContentBoundary(sidebarList), true, 'conversation-list-sidebar must stay protected in USER_CONTENT_BOUNDARY');

  const panel = env.makeEl('div', {
    className: 'flex flex-col ces-ag-panel-enhanced',
    attrs: { 'data-testid': 'model-selector-panel' },
  });
  const header = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-header' }, text: 'Model' });
  const list = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-list' } });

  const item1 = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-item' } });
  const name1 = env.makeEl('span', { text: 'Gemini 4 Argon' });
  const effort1 = env.makeEl('span', { text: 'Medium' });
  const badge1 = env.makeEl('span', { text: 'Leaving Soon' });
  item1.append(name1, effort1, badge1);

  const item2 = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-item' } });
  const name2 = env.makeEl('span', { text: 'Claude Opus 5.5' });
  const autoTag = env.makeEl('span', { text: 'Auto' });
  const badge2 = env.makeEl('span', { text: 'New' });
  item2.append(name2, autoTag, badge2);

  const item3 = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-item' } });
  const name3 = env.makeEl('span', { text: 'GPT-OSS 120B (Medium)' });
  const badge3 = env.makeEl('span', { text: 'Notice' });
  item3.append(name3, badge3);

  const item4 = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-orchestrator', role: 'menuitem' } });
  const orchLabel = env.makeEl('span', { text: 'Orchestrator' });
  const highLabel = env.makeEl('span', { text: 'High' });
  const orchBadge = env.makeEl('span', { text: 'New' });
  item4.append(orchLabel, highLabel, orchBadge);

  const effortGroup = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-effort-group' } });
  const effortSettingText = env.makeEl('span', { text: 'Save' });
  effortGroup.append(effortSettingText);

  const footerBtn = env.makeEl('button', { text: 'View Usage' });
  const depTooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'Use Hydrogen for better quality with lower quota usage. Leaving on Nov 30.' });
  const orchTooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'Offloads routine steps to a faster executor. Same quality, fewer tokens used.' });
  const neonTooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'For most deep reasoning and complex problems' });
  const carbonTooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'For your hardest, long-horizon tasks' });
  const argonTooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'The original Gemini 4 model for advanced workflows. Leaving on Nov 30.' });
  const hydroTooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'For speed and efficiency in execution tasks' });
  const gptNoticeTooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'GPT-OSS will be removed from Antigravity on November 30, 2026.' });
  const orchSubTooltip = env.makeEl('div', { attrs: { role: 'tooltip' }, text: 'Neon that may offload routine steps to Hydrogen. Same Neon-level quality, fewer tokens used.' });

  const usageCard = env.makeEl('div', { attrs: { 'data-hover-card-popup': '' } });
  const usageTitle = env.makeEl('div', { text: 'Usage' });
  const geminiGroup = env.makeEl('div', { text: 'Gemini Models' });
  const weekly1 = env.makeEl('span', { text: 'Weekly limit' });
  const reset1 = env.makeEl('span', { text: 'Resets in 5d 23h' });
  const left1 = env.makeEl('span', { text: '65% left' });
  const h5 = env.makeEl('span', { text: '5h limit' });
  const reset2 = env.makeEl('span', { text: 'Resets in 3h 3m' });
  const left2 = env.makeEl('span', { text: '80% left' });
  const claudeGroup = env.makeEl('div', { text: 'Claude and GPT models' });
  const resetSoon = env.makeEl('span', { text: 'Resets in < 1m' });
  const left3 = env.makeEl('span', { text: '100% left' });
  usageCard.append(usageTitle, geminiGroup, weekly1, reset1, left1, h5, reset2, left2, claudeGroup, resetSoon, left3);

  const otherCes = env.makeEl('div', { className: 'ces-panel' });
  const otherCesSpan = env.makeEl('span', { text: 'Model' });
  otherCes.append(otherCesSpan);

  list.append(item1, item2, item3, item4);
  panel.append(header, list, effortGroup, footerBtn, depTooltip, orchTooltip, neonTooltip, carbonTooltip, argonTooltip, hydroTooltip, gptNoticeTooltip, orchSubTooltip, usageCard);
  env.doc.body.append(panel, otherCes);

  const inst = runtime.mountHostI18n({
    root: env.win, doc: env.doc, dict: viDict, mode: 'on',
    nowFn: env.nowFn, setTimeoutFn: env.setTimeoutFn, clearTimeoutFn: env.clearTimeoutFn, rafFn: env.rafFn, cancelRafFn: env.cancelRafFn,
  });

  try {
    assert.equal(runtime.isModelSelectorElement(panel), true, 'isModelSelectorElement backward compatibility preserved');
    assert.equal(header.textContent, 'Model');
    assert.equal(badge1.textContent, 'Sắp ngừng hỗ trợ');
    assert.equal(badge2.textContent, 'Mới');
    assert.equal(orchBadge.textContent, 'Mới');
    assert.equal(badge3.textContent, 'Lưu ý');
    assert.equal(footerBtn.textContent, 'Xem mức dùng');
    assert.equal(depTooltip.textContent, 'Dùng Hydrogen để đạt chất lượng tốt hơn và tốn ít quota hơn. Ngừng hỗ trợ vào Nov 30.');
    assert.equal(orchTooltip.textContent, 'Chuyển các bước thường lệ sang trình thực thi nhanh hơn. Chất lượng giữ nguyên, tốn ít token hơn.');
    assert.equal(neonTooltip.textContent, 'Cho hầu hết tác vụ suy luận sâu và bài toán phức tạp');
    assert.equal(carbonTooltip.textContent, 'Cho các tác vụ khó nhất, kéo dài nhiều bước');
    assert.equal(argonTooltip.textContent, 'Model Gemini 4 bản gốc cho các quy trình nâng cao. Ngừng hỗ trợ vào Nov 30.');
    assert.equal(hydroTooltip.textContent, 'Cho tốc độ và hiệu quả trong tác vụ thực thi');
    assert.equal(gptNoticeTooltip.textContent, 'GPT-OSS sẽ bị gỡ khỏi Antigravity vào November 30, 2026.');
    assert.equal(orchSubTooltip.textContent, 'Neon có thể chuyển các bước thường lệ sang Hydrogen. Chất lượng tương đương cấp Neon, tốn ít token hơn.');
    assert.equal(usageTitle.textContent, 'Mức dùng');
    assert.equal(geminiGroup.textContent, 'Model Gemini');
    assert.equal(weekly1.textContent, 'Hạn mức tuần');
    assert.equal(reset1.textContent, 'Đặt lại sau 5 ngày 23 giờ');
    assert.equal(left1.textContent, 'Còn 65%');
    assert.equal(h5.textContent, 'Giới hạn 5 giờ');
    assert.equal(reset2.textContent, 'Đặt lại sau 3 giờ 3 phút');
    assert.equal(left2.textContent, 'Còn 80%');
    assert.equal(claudeGroup.textContent, 'Model Claude và GPT');
    assert.equal(resetSoon.textContent, 'Đặt lại sau < 1 phút');
    assert.equal(left3.textContent, 'Còn 100%');

    // Model names, effort levels, hard-ignored effort group & non-exempt ces-* stay untouched
    assert.equal(name1.textContent, 'Gemini 4 Argon');
    assert.equal(effort1.textContent, 'Medium');
    assert.equal(name2.textContent, 'Claude Opus 5.5');
    assert.equal(autoTag.textContent, 'Auto');
    assert.equal(name3.textContent, 'GPT-OSS 120B (Medium)');
    assert.equal(orchLabel.textContent, 'Orchestrator');
    assert.equal(highLabel.textContent, 'High');
    assert.equal(effortSettingText.textContent, 'Save');
    assert.equal(otherCesSpan.textContent, 'Model', 'Non-exempt ces-* Prism controls remain isolated');

    // Off mode cleanly restores English chrome and tooltips (including external pre-translated Chinese strings)
    inst.setMode('off');
    env.advanceTime(60);
    assert.equal(header.textContent, 'Model');
    assert.equal(badge1.textContent, 'Leaving Soon');
    assert.equal(badge2.textContent, 'New');
    assert.equal(orchBadge.textContent, 'New');
    assert.equal(badge3.textContent, 'Notice');
    assert.equal(footerBtn.textContent, 'View Usage');
    assert.equal(depTooltip.textContent, 'Use Hydrogen for better quality with lower quota usage. Leaving on Nov 30.');
    assert.equal(orchTooltip.textContent, 'Offloads routine steps to a faster executor. Same quality, fewer tokens used.');
    assert.equal(neonTooltip.textContent, 'For most deep reasoning and complex problems');
    assert.equal(argonTooltip.textContent, 'The original Gemini 4 model for advanced workflows. Leaving on Nov 30.');
    assert.equal(gptNoticeTooltip.textContent, 'GPT-OSS will be removed from Antigravity on November 30, 2026.');
    assert.equal(usageTitle.textContent, 'Usage');
    assert.equal(geminiGroup.textContent, 'Gemini Models');
    assert.equal(weekly1.textContent, 'Weekly limit');
    assert.equal(claudeGroup.textContent, 'Claude and GPT models');
  } finally {
    inst.destroy();
  }
});

test('Vietnamese (vi.json) model panel, tooltips, usage & launcher translations work with 0 CJK leakage', () => {
  const viDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));
  const viEngine = runtime.createHostI18nEngine(viDict);

  assert.equal(viEngine.translateUnit('Web'), 'Web');
  assert.equal(viEngine.translateUnit('Leaving Soon'), 'Sắp ngừng hỗ trợ');
  assert.equal(viEngine.translateUnit('Notice'), 'Lưu ý');
  assert.equal(viEngine.translateUnit('Claude and GPT Models'), 'Model Claude và GPT');
  assert.equal(viEngine.translateUnit('Gemini models'), 'Model Gemini');
  assert.equal(viEngine.translateUnit('Resets in < 1m'), 'Đặt lại sau < 1 phút');
  assert.equal(
    viEngine.translateUnit('Offloads routine steps to a faster executor. Same quality, fewer tokens used.'),
    'Chuyển các bước thường lệ sang trình thực thi nhanh hơn. Chất lượng giữ nguyên, tốn ít token hơn.'
  );
  assert.equal(
    viEngine.translateUnit('For most deep reasoning and complex problems'),
    'Cho hầu hết tác vụ suy luận sâu và bài toán phức tạp'
  );
  assert.equal(viEngine.translateText('Search Google for "ssd"'), 'Tìm "ssd" trên Google');
  assert.equal(
    viEngine.translateText('Use Hydrogen for better quality with lower quota usage. Leaving on Nov 30.'),
    'Dùng Hydrogen để đạt chất lượng tốt hơn và tốn ít quota hơn. Ngừng hỗ trợ vào Nov 30.'
  );
  assert.equal(
    viEngine.translateText('GPT-OSS 120B (Medium) will be removed from Antigravity on Dec 15.'),
    'GPT-OSS 120B (Medium) sẽ bị gỡ khỏi Antigravity vào Dec 15.'
  );

  // Verify both explicit locale:'vi' and dict-only viDict translate scoped New badge cleanly without CJK leak
  for (const explicitLocale of ['vi', undefined]) {
    const env = createTestEnv(1000);
    const panel = env.makeEl('div', { className: 'ces-ag-panel-enhanced', attrs: { 'data-testid': 'model-selector-panel' } });
    const newBadge = env.makeEl('span', { text: 'New' });
    const leavingBadge = env.makeEl('span', { text: 'Leaving Soon' });
    const noticeBadge = env.makeEl('span', { text: 'Notice' });
    const viewUsageBtn = env.makeEl('button', { text: 'View Usage' });
    const modelName = env.makeEl('span', { text: 'Gemini 4 Argon' });
    const effortTag = env.makeEl('span', { text: 'Medium' });
    const searchInput = env.makeEl('input', {
      attrs: { 'data-testid': 'new-tab-search-input', placeholder: 'Search or enter a URL', value: 'Settings' },
    });
    const webBtn = env.makeEl('button', {
      attrs: { 'data-testid': 'new-tab-result-web__search' },
      text: 'Search Google for "ssd"',
    });
    panel.append(newBadge, leavingBadge, noticeBadge, viewUsageBtn, modelName, effortTag);
    env.doc.body.append(panel, searchInput, webBtn);

    const inst = runtime.mountHostI18n({
      root: env.win, doc: env.doc, dict: viDict, mode: 'on', locale: explicitLocale,
      nowFn: env.nowFn, setTimeoutFn: env.setTimeoutFn, clearTimeoutFn: env.clearTimeoutFn, rafFn: env.rafFn, cancelRafFn: env.cancelRafFn,
    });
    try {
      assert.equal(newBadge.textContent, 'Mới');
      assert.equal(leavingBadge.textContent, 'Sắp ngừng hỗ trợ');
      assert.equal(noticeBadge.textContent, 'Lưu ý');
      assert.equal(viewUsageBtn.textContent, 'Xem mức dùng');
      assert.equal(modelName.textContent, 'Gemini 4 Argon');
      assert.equal(effortTag.textContent, 'Medium');
      assert.equal(searchInput.getAttribute('placeholder'), 'Tìm kiếm hoặc nhập URL');
      assert.equal(searchInput.getAttribute('value'), 'Settings');
      assert.equal(webBtn.textContent, 'Tìm "ssd" trên Google');
    } finally {
      inst.destroy();
    }
  }
});

test('ReDoS hardening: MODEL_PANEL_RULES.isSafeText and safeRe resist 50k adversarial inputs in linear < 10ms with <= 260 length cap', () => {
  const revPack = require(path.join(ROOT, 'vendor', 'host-i18n', 'reverse-patterns.js'));
  const rules = revPack.MODEL_PANEL_RULES;
  assert.ok(rules && typeof rules.isSafeText === 'function' && rules.safeRe instanceof RegExp);

  // Positive semantic parity (vi + en)
  for (const okText of [
    'Model', 'New', 'Mới', 'Leaving Soon', 'Sắp ngừng hỗ trợ', 'Notice', 'Lưu ý',
    'View Usage', 'Xem mức dùng', '5h limit', 'Giới hạn 5 giờ', '65% left',
    'Còn 65%', 'Resets in 5d 23h', 'Đặt lại sau < 1 phút',
    'Use Hydrogen for better quality with lower quota usage. Leaving on Nov 30.',
    'GPT-OSS will be removed from Antigravity on November 30, 2026.',
  ]) {
    assert.equal(rules.isSafeText(okText), true, `Expected safe model panel chrome text: ${okText}`);
  }

  // Negative semantic parity & 260-char hard cap
  for (const badText of ['Gemini 4 Argon', 'Claude Opus 5.5', 'Medium', 'High', 'Auto', 'Save', 'Settings', 'Resets in ' + '1'.repeat(255)]) {
    assert.equal(rules.isSafeText(badText), false, `Expected blocked model panel text: ${badText.slice(0, 40)}`);
  }

  const advInputs = [
    'a' + ' '.repeat(50000) + 'b',
    ' '.repeat(50000) + 'b',
    'a '.repeat(25000) + '!',
    '1 giờ'.repeat(10000) + 'x',
    'use ' + ' '.repeat(50000) + 'for better quality',
    'a sẽ bị '.repeat(10000) + 'x',
    'a '.repeat(25000) + 'tarihinde',
  ];
  for (const input of advInputs) {
    const t0 = performance.now();
    assert.equal(rules.isSafeText(input), false);
    const dtSafe = performance.now() - t0;
    assert.ok(dtSafe < 10, `MODEL_PANEL_RULES.isSafeText took ${dtSafe.toFixed(3)}ms on 50k input`);

    const t1 = performance.now();
    assert.equal(rules.safeRe.test(input), false);
    const dtRe = performance.now() - t1;
    assert.ok(dtRe < 10, `MODEL_PANEL_RULES.safeRe.test took ${dtRe.toFixed(3)}ms on 50k input`);
  }
});

test('HoverCard concurrent portal queue translates multiple portals within 120ms without dropping earlier portals and enforces 16-item cap with dedup', () => {
  const revPack = require(path.join(ROOT, 'vendor', 'host-i18n', 'reverse-patterns.js'));
  const viDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  // Unit check for 16-item cap & deduplication
  const q = [];
  const fakeNodes = Array.from({ length: 20 }, (_, i) => ({ nodeType: 1, id: `hc-${i}` }));
  revPack.MODEL_PANEL_RULES.queueNode(q, fakeNodes[0]);
  revPack.MODEL_PANEL_RULES.queueNode(q, fakeNodes[0]);
  assert.equal(q.length, 1, 'Duplicate HoverCard portal must not occupy extra queue slot');
  for (const n of fakeNodes) revPack.MODEL_PANEL_RULES.queueNode(q, n);
  assert.equal(q.length, 16, 'HoverCard queue must enforce strict 16-node upper bound');

  // End-to-end MO check: two portals mutating 20ms apart within 120ms debounce window
  const env = createTestEnv(1000);
  const inst = runtime.mountHostI18n({
    root: env.win, doc: env.doc, dict: viDict, mode: 'on',
    nowFn: env.nowFn, setTimeoutFn: env.setTimeoutFn, clearTimeoutFn: env.clearTimeoutFn, rafFn: env.rafFn, cancelRafFn: env.cancelRafFn,
  });
  try {
    const portal1 = env.makeEl('div', { attrs: { 'data-base-ui-portal': '' } });
    const card1 = env.makeEl('div', { attrs: { 'data-hover-card-popup': '' } });
    const card1Text = env.makeEl('span', { text: 'Weekly limit' });
    card1.append(card1Text);
    portal1.append(card1);
    env.doc.body.append(portal1);
    env.flushObservers();

    env.advanceTime(20);

    const portal2 = env.makeEl('div', { attrs: { 'data-base-ui-portal': '' } });
    const card2 = env.makeEl('div', { attrs: { 'data-hover-card-popup': '' } });
    const card2Text = env.makeEl('span', { text: '5h limit' });
    card2.append(card2Text);
    portal2.append(card2);
    env.doc.body.append(portal2);
    env.flushObservers();

    env.advanceTime(200);
    assert.equal(card1Text.textContent, 'Hạn mức tuần');
    assert.equal(card2Text.textContent, 'Giới hạn 5 giờ');
  } finally {
    inst.destroy();
  }
});

test('Launcher input placeholder-only translation protects value/other attrs, enforces ancestor Prism/External/data-uri exemptions, and supports Web / Search Google bidirectional restore', () => {
  const env = createTestEnv(1000);
  const viDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  const pane = env.makeEl('div');
  const searchInput = env.makeEl('input', {
    attrs: {
      'data-testid': 'new-tab-search-input',
      placeholder: 'Search or enter a URL',
      value: 'Settings',
      title: 'Settings',
      'aria-label': 'Save',
    },
  });
  const prismSelfInput = env.makeEl('input', {
    className: 'ag-prism-omni-input',
    attrs: { placeholder: 'Search or enter a URL' },
  });
  const prismAncestor = env.makeEl('div', { className: 'ag-prism-omni-box' });
  const prismNestedWrap = env.makeEl('div');
  const prismDescendantInput = env.makeEl('input', { attrs: { placeholder: 'Search or enter a URL' } });
  prismNestedWrap.append(prismDescendantInput);
  prismAncestor.append(prismNestedWrap);

  const extAncestor = env.makeEl('div', { id: 'agy-theme-menu' });
  const extDescendantInput = env.makeEl('input', { attrs: { placeholder: 'Search or enter a URL' } });
  extAncestor.append(extDescendantInput);

  const uriSelfInput = env.makeEl('input', { attrs: { 'data-uri': 'file:///tmp/a.ts', placeholder: 'Search or enter a URL' } });
  const uriAncestor = env.makeEl('div', { attrs: { 'data-uri': 'file:///tmp/dir' } });
  const uriDescendantInput = env.makeEl('input', { attrs: { placeholder: 'Search or enter a URL' } });
  uriAncestor.append(uriDescendantInput);

  const groupHdr = env.makeEl('div', { attrs: { 'data-testid': 'new-tab-group-Web' }, text: 'Web' });
  const webBtn = env.makeEl('button', {
    attrs: { 'data-testid': 'new-tab-result-web__search' },
    text: 'Search Google for "ssd"',
  });
  pane.append(searchInput, prismSelfInput, prismAncestor, extAncestor, uriSelfInput, uriAncestor, groupHdr, webBtn);
  env.doc.body.append(pane);

  const inst = runtime.mountHostI18n({
    root: env.win, doc: env.doc, dict: viDict, mode: 'on',
    nowFn: env.nowFn, setTimeoutFn: env.setTimeoutFn, clearTimeoutFn: env.clearTimeoutFn, rafFn: env.rafFn, cancelRafFn: env.cancelRafFn,
  });

  try {
    // Only placeholder translates on safe input; value, title & aria-label stay untouched
    assert.equal(searchInput.getAttribute('placeholder'), 'Tìm kiếm hoặc nhập URL');
    assert.equal(searchInput.getAttribute('value'), 'Settings', 'Input value must never be mutated');
    assert.equal(searchInput.getAttribute('title'), 'Settings', 'maybeTranslateInputAttrs must only translate placeholder');
    assert.equal(searchInput.getAttribute('aria-label'), 'Save', 'maybeTranslateInputAttrs must not mutate aria-label');

    // All self & ancestor Prism / External / data-uri inputs stay strictly protected
    assert.equal(prismSelfInput.getAttribute('placeholder'), 'Search or enter a URL');
    assert.equal(prismDescendantInput.getAttribute('placeholder'), 'Search or enter a URL', 'Descendant of Prism ancestor must stay untouched');
    assert.equal(extDescendantInput.getAttribute('placeholder'), 'Search or enter a URL', 'Descendant of external plugin ancestor must stay untouched');
    assert.equal(uriSelfInput.getAttribute('placeholder'), 'Search or enter a URL', 'Input with data-uri must stay untouched');
    assert.equal(uriDescendantInput.getAttribute('placeholder'), 'Search or enter a URL', 'Descendant of data-uri ancestor must stay untouched');

    assert.equal(groupHdr.textContent, 'Web');
    assert.equal(webBtn.textContent, 'Tìm "ssd" trên Google');

    // Dynamically appended safe input via MutationObserver
    const dynInput = env.makeEl('input', { attrs: { placeholder: 'Search or enter a URL', value: 'Copy', title: 'Copy' } });
    pane.append(dynInput);
    env.flushObservers();
    env.advanceTime(60);
    assert.equal(dynInput.getAttribute('placeholder'), 'Tìm kiếm hoặc nhập URL');
    assert.equal(dynInput.getAttribute('value'), 'Copy');
    assert.equal(dynInput.getAttribute('title'), 'Copy');

    // Off mode cleanly restores placeholder, Web & Search Google for
    inst.setMode('off');
    env.advanceTime(60);
    assert.equal(searchInput.getAttribute('placeholder'), 'Search or enter a URL');
    assert.equal(dynInput.getAttribute('placeholder'), 'Search or enter a URL');
    assert.equal(groupHdr.textContent, 'Web');
    assert.equal(webBtn.textContent, 'Search Google for "ssd"');

    // Localized Vietnamese placeholder injected while in off mode also reverse-restores cleanly while protecting value
    const extViInput = env.makeEl('input', { attrs: { placeholder: 'Cài đặt ứng dụng', value: 'Cài đặt' } });
    pane.append(extViInput);
    env.flushObservers();
    env.advanceTime(60);
    assert.equal(extViInput.getAttribute('placeholder'), 'App Settings');
    assert.equal(extViInput.getAttribute('value'), 'Cài đặt', 'Input value must stay untouched in off mode too');
  } finally {
    inst.destroy();
  }
});

test('host-i18n marks translated Appearance h2 with data-prism-anchor="appearance" and removes it cleanly on rollback/teardown', () => {
  const env = createTestEnv();
  const dlg = env.makeEl('div', { attrs: { role: 'dialog' } });
  const navBtn = env.makeEl('button', { text: 'Appearance' });
  const heading = env.makeEl('h2', { text: 'Appearance' });
  dlg.append(navBtn, heading);
  env.doc.body.append(dlg);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    locale: 'vi',
    dict: { exact: { Appearance: 'Giao diện' }, patterns: [] },
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  try {
    assert.equal(heading.textContent, 'Giao diện');
    assert.equal(heading.getAttribute('data-prism-anchor'), 'appearance');
    assert.equal(navBtn.textContent, 'Giao diện');
    assert.equal(navBtn.getAttribute('data-prism-anchor'), null, 'Non-heading nav element must not receive appearance anchor');

    inst.setMode('off');
    env.advanceTime(60);
    assert.equal(heading.textContent, 'Appearance');
    assert.equal(heading.getAttribute('data-prism-anchor'), null, 'Off mode rollback must remove data-prism-anchor');

    inst.setMode('on');
    env.advanceTime(60);
    assert.equal(heading.textContent, 'Giao diện');
    assert.equal(heading.getAttribute('data-prism-anchor'), 'appearance');
  } finally {
    inst.destroy();
  }

  assert.equal(heading.getAttribute('data-prism-anchor'), null, 'destroy() must remove data-prism-anchor');
  const teardownSrc = fs.readFileSync(path.join(ROOT, 'src', 'channels', 'teardown.cjs'), 'utf8');
  const chTeardownSrc = fs.readFileSync(path.join(ROOT, 'src', 'channels', 'channel-teardowns.cjs'), 'utf8');
  assert.ok(teardownSrc.includes('data-prism-anchor'), 'teardown.cjs must clear data-prism-anchor');
  assert.ok(chTeardownSrc.includes('data-prism-anchor'), 'channel-teardowns.cjs must clear data-prism-anchor');
});

test('host-i18n exempts [data-testid="commentable-content"] right-side file viewer subtree completely', () => {
  const env = createTestEnv(1000);
  const viDict = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'vi.json'), 'utf8'));

  const toolbarBtn = env.makeEl('button', { text: 'Settings' });
  const commentable = env.makeEl('div', { attrs: { 'data-testid': 'commentable-content' } });
  const nestedSpan = env.makeEl('span', { text: 'Settings', attrs: { title: 'Save', 'aria-label': 'Settings' } });
  const nestedBtn = env.makeEl('button', { text: 'Save' });
  commentable.append(nestedSpan, nestedBtn);
  env.doc.body.append(toolbarBtn, commentable);

  const inst = runtime.mountHostI18n({
    root: env.win,
    doc: env.doc,
    dict: viDict,
    mode: 'on',
    nowFn: env.nowFn,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    rafFn: env.rafFn,
    cancelRafFn: env.cancelRafFn,
  });

  try {
    assert.equal(toolbarBtn.textContent, 'Cài đặt', 'Host chrome outside commentable-content must still translate');
    assert.equal(nestedSpan.textContent, 'Settings', 'Text inside commentable-content must be completely exempt');
    assert.equal(nestedSpan.getAttribute('title'), 'Save', 'Attributes inside commentable-content must stay untouched');
    assert.equal(nestedSpan.getAttribute('aria-label'), 'Settings');
    assert.equal(nestedBtn.textContent, 'Save', 'Buttons inside commentable-content must stay untouched');

    // Dynamically appended content inside commentable-content also stays untouched
    const dynLine = env.makeEl('div', { text: 'Settings' });
    commentable.append(dynLine);
    env.flushObservers();
    env.advanceTime(80);
    assert.equal(dynLine.textContent, 'Settings');
  } finally {
    inst.destroy();
  }
});
