import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const I18N_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-i18n.js');
const SHARE_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-share-card.js');
const ACTIONS_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-actions.js');
const ZONES_PATH = path.join(ROOT, 'vendor', 'context-menu', 'context-menu-zones.js');
const BTW_PATH = path.join(ROOT, 'context-menu-btw.js');

function matchSingle(node, sel) {
  if (!node || node.nodeType !== 1) return false;
  let rem = sel.trim();
  if (!rem) return false;
  const tm = rem.match(/^[a-zA-Z0-9-]+/);
  if (tm) {
    if (node.tagName.toLowerCase() !== tm[0].toLowerCase()) return false;
    rem = rem.slice(tm[0].length);
  }
  for (const im of rem.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
    if (node.id !== im[1]) return false;
  }
  rem = rem.replace(/#[a-zA-Z0-9_-]+/g, '');
  for (const cm of rem.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    if (!String(node.attrs.class || '').split(/\s+/).includes(cm[1])) return false;
  }
  rem = rem.replace(/\.[a-zA-Z0-9_-]+/g, '');
  for (const am of rem.matchAll(/\[([a-zA-Z0-9_-]+)(?:([\^$*])?="([^"]*)")?\]/g)) {
    const val = node.getAttribute(am[1]);
    if (val === null) return false;
    if (am[3] !== undefined) {
      if (am[2] === '^' && !val.startsWith(am[3])) return false;
      else if (am[2] === '$' && !val.endsWith(am[3])) return false;
      else if (am[2] === '*' && !val.includes(am[3])) return false;
      else if (!am[2] && val !== am[3]) return false;
    }
  }
  return true;
}

function matchSel(node, sel) {
  return String(sel || '').split(',').some((raw) => {
    const s = raw.trim();
    if (!s) return false;
    if (s.includes(' ')) {
      const parts = s.split(/\s+/).filter(Boolean);
      if (!matchSingle(node, parts[parts.length - 1])) return false;
      let cur = node.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (cur && !matchSingle(cur, parts[i])) cur = cur.parentElement;
        if (!cur) return false;
        cur = cur.parentElement;
      }
      return true;
    }
    return matchSingle(node, s);
  });
}

function makeNode(tag, attrs = {}, text = '') {
  const n = {
    nodeType: 1,
    tagName: String(tag || 'div').toUpperCase(),
    attrs: { ...attrs },
    children: [],
    parentNode: null,
    parentElement: null,
    isConnected: true,
    style: {},
    _txt: String(text || ''),
    get id() { return this.attrs.id || ''; },
    set id(v) { this.attrs.id = String(v); },
    get className() { return this.attrs.class || ''; },
    set className(v) { this.attrs.class = String(v); },
    get textContent() { return this._txt + this.children.map((c) => c.textContent).join(''); },
    set textContent(v) { this.children = []; this._txt = String(v ?? ''); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? String(this.attrs[k]) : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
    removeAttribute(k) { delete this.attrs[k]; },
    appendChild(ch) {
      ch.parentNode = this;
      ch.parentElement = this;
      this.children.push(ch);
      return ch;
    },
    removeChild(ch) {
      const i = this.children.indexOf(ch);
      if (i >= 0) this.children.splice(i, 1);
      ch.parentNode = null;
      ch.parentElement = null;
      return ch;
    },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    matches(s) { return matchSel(this, s); },
    closest(s) {
      let cur = this;
      while (cur) { if (cur.nodeType === 1 && matchSel(cur, s)) return cur; cur = cur.parentElement; }
      return null;
    },
    querySelectorAll(s) {
      const out = [];
      const walk = (x) => {
        for (const c of x.children || []) {
          if (c.nodeType === 1) { if (matchSel(c, s)) out.push(c); walk(c); }
        }
      };
      walk(this);
      return out;
    },
    querySelector(s) { return this.querySelectorAll(s)[0] || null; },
    contains(t) {
      let cur = t;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    },
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect() { return { left: 100, top: 100, width: 200, height: 150 }; },
  };
  return n;
}

function makeDoc() {
  const html = makeNode('html', { 'data-ag-cs-lang': 'vi' });
  const body = makeNode('body');
  const root = makeNode('div', { id: 'root' });
  body.appendChild(root);
  html.appendChild(body);
  const doc = {
    documentElement: html,
    body,
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };
  return { doc, html, body, root };
}

function loadContextModules(extra = {}) {
  const sb = { console, setTimeout, clearTimeout, URL, Map, Set, Object, Array, Number, String, Math, Int32Array, Blob, ...extra };
  sb.window = sb.window || sb;
  sb.globalThis = sb;
  vm.runInNewContext(fs.readFileSync(I18N_PATH, 'utf8'), sb);
  vm.runInNewContext(fs.readFileSync(SHARE_PATH, 'utf8'), sb);
  vm.runInNewContext(fs.readFileSync(ACTIONS_PATH, 'utf8'), sb);
  vm.runInNewContext(fs.readFileSync(ZONES_PATH, 'utf8'), sb);
  return {
    i18n: sb.__agPrismContextMenuI18n,
    share: sb.__agPrismContextMenuShareCard,
    actions: sb.__agPrismContextMenuActions,
    zones: sb.__agPrismContextMenuZones,
    sb,
  };
}

test('1. Zone 1 deep-first priority: diff-chip > file-chip > link > image > code-block > message-bubble', () => {
  const { zones } = loadContextModules();
  const { doc, root } = makeDoc();

  const conv = makeNode('div', { 'data-testid': 'conversation-view' });
  const msg = makeNode('div', { 'data-testid': 'assistant-message' }, 'Updated files');
  const diffChip = makeNode('span', { 'data-ag-diff-chip': '1' });
  const diffInner = makeNode('span', { 'data-testid': 'diff-line-count' }, '+4 -1');
  diffChip.appendChild(diffInner);

  const filePill = makeNode('button', { class: 'inline-pill', 'data-uri': 'file:///repo/app.js' }, 'app.js');
  const linkEl = makeNode('a', { href: 'https://example.com/docs' }, 'Docs');
  const imgEl = makeNode('img', { src: 'data:image/png;base64,AAA', alt: 'shot.png' });
  const pre = makeNode('pre');
  const code = makeNode('code', { class: 'language-js' }, 'const ok = 1;');
  pre.appendChild(code);

  msg.appendChild(diffChip);
  msg.appendChild(filePill);
  msg.appendChild(linkEl);
  msg.appendChild(imgEl);
  msg.appendChild(pre);
  conv.appendChild(msg);
  root.appendChild(conv);

  assert.equal(zones.detectContextZone(diffInner, '', { doc })?.kind, 'diff-chip');
  assert.equal(zones.detectContextZone(filePill, '', { doc })?.kind, 'file-chip');
  assert.equal(zones.detectContextZone(linkEl, '', { doc })?.kind, 'link');
  assert.equal(zones.detectContextZone(imgEl, '', { doc })?.kind, 'image');
  assert.equal(zones.detectContextZone(code, '', { doc })?.kind, 'code-block');
  assert.equal(zones.detectContextZone(msg, '', { doc })?.kind, 'message-bubble');
  assert.equal(zones.detectContextZone(msg, 'selected text', { doc })?.selectedText, 'selected text');
});

test('2. Zone 2 (sidebar yield), Zone 3 (composer) & Zone 4 (aux) detection + browser-hole/iframe bypass', () => {
  const { zones } = loadContextModules();
  const { doc, root } = makeDoc();

  const sidebar = makeNode('aside');
  const sbRow = makeNode('div', { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': 'cid-99' }, 'Session');
  sidebar.appendChild(sbRow);

  const compBox = makeNode('div', { 'data-testid': 'agent-input-box' });
  const compEd = makeNode('div', { contenteditable: 'true' }, 'draft text');
  compBox.appendChild(compEd);

  const strip = makeNode('div', { 'data-side-panel-strip': 'true' });
  const tab = makeNode('button', { 'data-tab-id': 'file__1', role: 'tab' }, 'index.html');
  strip.appendChild(tab);

  const auxBody = makeNode('div', { 'data-side-panel-body': 'true' });
  const auxImg = makeNode('img', { src: 'data:image/png;base64,BBB' });
  auxBody.appendChild(auxImg);

  const iframe = makeNode('iframe');
  const hole = makeNode('div', { class: 'browser-hole-ancestor', 'data-has-browser-hole': 'true' });
  const holeChild = makeNode('div');
  hole.appendChild(holeChild);

  for (const x of [sidebar, compBox, strip, auxBody, iframe, hole]) root.appendChild(x);

  assert.equal(zones.detectContextZone(sbRow, '', { doc }), null, 'Sidebar must yield completely to native host menu');
  assert.equal(zones.detectContextZone(compEd, '', { doc })?.zone, 'composer');
  assert.equal(zones.detectContextZone(tab, '', { doc })?.kind, 'aux-tab');
  assert.equal(zones.detectContextZone(auxImg, '', { doc })?.kind, 'aux-image');
  assert.equal(zones.detectContextZone(iframe, '', { doc }), null, 'iframe must bypass');
  assert.equal(zones.detectContextZone(holeChild, '', { doc }), null, 'browser-hole must bypass');
});

test('3. buildMenuSpec enforces <=4 quickActions, zero quickAction/item duplicates, and zero excluded Ch23/Ch27/Ch28/Ch29 actions', () => {
  const { zones } = loadContextModules();
  const { doc, root } = makeDoc();
  const conv = makeNode('div', { 'data-testid': 'conversation-view' });
  const msg = makeNode('div', { 'data-testid': 'assistant-message' }, 'Hello');
  const code = makeNode('code', { class: 'language-js' }, 'const a = 1;');
  const pre = makeNode('pre');
  pre.appendChild(code);
  const diffChip = makeNode('span', { 'data-ag-diff-chip': '1' });
  const filePill = makeNode('button', { class: 'inline-pill', 'data-uri': 'file:///repo/demo.ts' }, 'demo.ts');
  const compBox = makeNode('div', { 'data-testid': 'agent-input-box' });
  const compEd = makeNode('div', { contenteditable: 'true' }, 'hello world');
  compBox.appendChild(compEd);
  for (const x of [msg, pre, diffChip, filePill]) conv.appendChild(x);
  root.appendChild(conv);
  root.appendChild(compBox);

  const forbiddenIds = new Set(['annotate', 'startCapture', 'promptEnhance', 'sideStage', 'codexFlow', 'forkSubmenu']);
  for (const [node, sel] of [[msg, ''], [msg, 'quoted text'], [code, ''], [diffChip, ''], [filePill, ''], [compEd, 'hello']]) {
    const det = zones.detectContextZone(node, sel, { doc });
    const spec = zones.buildMenuSpec(det, { doc });
    assert.ok(spec, `Expected spec for ${det.zone}:${det.subzone}`);
    assert.ok(spec.quickActions.length <= 4, 'Quick rail must stay <= 4 buttons');
    const qIds = new Set(spec.quickActions.map((q) => q.id));
    for (const it of spec.items) {
      assert.equal(qIds.has(it.id), false, `Duplicate action ${it.id} across quickActions and items in ${det.subzone}`);
      assert.equal(forbiddenIds.has(it.id), false, `Forbidden action ${it.id} leaked into ${det.subzone}`);
    }
    for (const q of spec.quickActions) {
      assert.equal(forbiddenIds.has(q.id), false, `Forbidden quickAction ${q.id} leaked into ${det.subzone}`);
    }
  }
});

test('4. Ch16 yields cleanly to self-owned controls, Ch14 Effort Slider & 3P [data-ag-ext-plugin="1"] even inside Shadow DOM', () => {
  const { zones } = loadContextModules();
  const { doc, root } = makeDoc();

  const compBox = makeNode('div', { 'data-testid': 'agent-input-box' });
  const compEd = makeNode('div', { contenteditable: 'true' }, 'hello');
  const effortRow = makeNode('div', { class: 'ces-ag-effort-row' });
  const effortChild = makeNode('span', {}, 'High');
  effortRow.appendChild(effortChild);
  const panelShell = makeNode('div', { 'data-ces-panel-shell': '1' });
  compBox.appendChild(compEd);
  compBox.appendChild(effortRow);
  compBox.appendChild(panelShell);

  const convBox = makeNode('div', { 'data-testid': 'conversation-view' });
  const msgNode = makeNode('div', { 'data-testid': 'assistant-message' }, 'hello world');
  const extPlugin = makeNode('div', { 'data-ag-ext-plugin': '1' });
  const extChild = makeNode('button', {}, '3P');
  extPlugin.appendChild(extChild);
  convBox.appendChild(msgNode);
  convBox.appendChild(extPlugin);
  root.appendChild(compBox);
  root.appendChild(convBox);

  for (const el of [effortRow, effortChild, panelShell, extPlugin, extChild]) {
    assert.equal(zones.detectContextZone(el, '', { doc }), null, `Must yield for ${el.className || el.tagName}`);
  }
  const shadowInner = makeNode('span', {}, 'Shadow3P');
  assert.equal(zones.detectContextZone(shadowInner, '', { doc, composedPath: [shadowInner, extPlugin, convBox] }), null);
  assert.equal(zones.detectContextZone(compEd, '', { doc })?.zone, 'composer');
  assert.equal(zones.detectContextZone(msgNode, '', { doc })?.zone, 'conversation');

  // End-to-end window capture check: Ch16 must NOT call preventDefault/stopPropagation on [data-ag-ext-plugin="1"]
  const winCapListeners = new Map();
  const fakeWin = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, fn, opts) {
      if (typeof opts === 'boolean' ? opts : opts?.capture) {
        if (!winCapListeners.has(type)) winCapListeners.set(type, new Set());
        winCapListeners.get(type).add(fn);
      }
    },
    removeEventListener(type, fn, opts) {
      if (typeof opts === 'boolean' ? opts : opts?.capture) winCapListeners.get(type)?.delete(fn);
    },
    getSelection: () => ({ isCollapsed: true, toString: () => '' }),
  };
  const btwSb = { console, setTimeout, clearTimeout, URL, window: fakeWin, Map, Set, Object, Array, Number, String, Math };
  btwSb.globalThis = btwSb;
  vm.runInNewContext(fs.readFileSync(I18N_PATH, 'utf8'), btwSb);
  vm.runInNewContext(fs.readFileSync(SHARE_PATH, 'utf8'), btwSb);
  vm.runInNewContext(fs.readFileSync(ACTIONS_PATH, 'utf8'), btwSb);
  vm.runInNewContext(fs.readFileSync(ZONES_PATH, 'utf8'), btwSb);
  vm.runInNewContext(fs.readFileSync(BTW_PATH, 'utf8'), btwSb);
  btwSb.__agPrismContextMenu.destroy();

  const ctl = btwSb.__agPrismContextMenu.createContextMenuController({
    doc,
    win: fakeWin,
    zones: btwSb.__agPrismContextMenuZones,
    i18n: btwSb.__agPrismContextMenuI18n,
    stepDelayMs: 0,
  });
  try {
    let stopCount = 0;
    const extEv = {
      type: 'contextmenu',
      target: extPlugin,
      clientX: 120,
      clientY: 200,
      shiftKey: false,
      defaultPrevented: false,
      composedPath: () => [extChild, extPlugin, convBox, root, doc.body, fakeWin],
      preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { stopCount++; },
      stopPropagation() { stopCount++; },
    };
    for (const fn of winCapListeners.get('contextmenu') || []) fn(extEv);
    assert.equal(extEv.defaultPrevented, false, 'Must yield to [data-ag-ext-plugin="1"]');
    assert.equal(stopCount, 0);
    assert.equal(ctl.isOpen(), false);
  } finally {
    ctl.destroy();
  }
});

test('5. Actions: clearComposer, pastePlainIntoComposer, and aux-tab conditional close items', async () => {
  const { zones } = loadContextModules();
  const { doc, root } = makeDoc();

  const compBox = makeNode('div', { 'data-testid': 'agent-input-box' });
  const compEd = makeNode('div', { contenteditable: 'true' }, 'old draft');
  compBox.appendChild(compEd);
  root.appendChild(compBox);

  const insertedCalls = [];
  const fakeWin = {
    document: doc,
    navigator: {
      clipboard: {
        async readText() { return 'const next = 2;'; },
        async writeText() {},
      },
    },
    __agPrismContextMenu: {
      insertTextIntoComposer(_w, _d, _ed, text) {
        insertedCalls.push(text);
        compEd.textContent = text;
        return true;
      },
      showToast() {},
    },
  };

  const compDet = zones.detectContextZone(compEd, '', { doc, win: fakeWin });
  const compSpec = zones.buildMenuSpec(compDet, {
    doc,
    win: fakeWin,
    insertTextIntoComposer: fakeWin.__agPrismContextMenu.insertTextIntoComposer,
  });
  const clearItem = compSpec.items.find((i) => i.id === 'clearComposer');
  assert.ok(clearItem, 'Composer menu with text must expose clearComposer');
  await clearItem.run();
  assert.equal(compEd.textContent, '');

  const pasteOk = await zones.pastePlainIntoComposer(compEd, 'const next = 2;', {
    doc,
    win: fakeWin,
    insertTextIntoComposer: fakeWin.__agPrismContextMenu.insertTextIntoComposer,
  });
  assert.equal(pasteOk, true);
  assert.equal(compEd.textContent, 'const next = 2;');

  // Conditional aux-tab close items: single tab only shows closeTab; multi-tab shows closeOtherTabs & closeRightTabs
  const strip1 = makeNode('div', { 'data-side-panel-strip': 'true' });
  const tOnly = makeNode('button', { 'data-tab-id': 'file__only', role: 'tab' }, 'only.ts');
  strip1.appendChild(tOnly);
  root.appendChild(strip1);
  const specOnly = zones.buildMenuSpec(zones.detectContextZone(tOnly, '', { doc, win: fakeWin }), { doc, win: fakeWin });
  assert.deepEqual([...specOnly.items.filter((i) => i.id.startsWith('close')).map((i) => i.id)], ['closeTab']);

  const tRight = makeNode('button', { 'data-tab-id': 'file__right', role: 'tab' }, 'right.ts');
  strip1.appendChild(tRight);
  const specMulti = zones.buildMenuSpec(zones.detectContextZone(tOnly, '', { doc, win: fakeWin }), { doc, win: fakeWin });
  assert.deepEqual(
    [...specMulti.items.filter((i) => i.id.startsWith('close')).map((i) => i.id)],
    ['closeTab', 'closeOtherTabs', 'closeRightTabs']
  );
});

test('6. #463 regression: composer paste/clear work independently without Ch25 draftDom (Lexical text, image clipboard, empty toast)', async () => {
  const { zones } = loadContextModules();
  const { doc } = makeDoc();

  // 1) Lexical command insertion & clear without draftDom
  const cmdKeyIns = { type: 'CONTROLLED_TEXT_INSERTION_COMMAND' };
  const cmdKeySelAll = { type: 'SELECT_ALL_COMMAND' };
  const dispatched = [];
  const lexEd = makeNode('div', { contenteditable: 'true', 'data-lexical-editor': 'true' }, '');
  lexEd.__lexicalEditor = {
    _commands: new Map([[cmdKeyIns, []], [cmdKeySelAll, []]]),
    dispatchCommand(cmd, payload) {
      dispatched.push([cmd.type, payload]);
      if (cmd === cmdKeyIns) lexEd.textContent = payload === '' ? '' : (lexEd.textContent || '') + payload;
      return true;
    },
  };

  let clipText = 'hello-no-ch25';
  const toasts = [];
  const win1 = {
    navigator: { clipboard: { readText: async () => clipText } },
  };
  const spec1 = zones.buildMenuSpec(
    { zone: 'composer', kind: 'composer', editor: lexEd, hasSelection: false, hasText: true, target: lexEd },
    { doc, win: win1, onToast: (msg, tone) => toasts.push([msg, tone]) }
  );
  const pasteBtn1 = spec1.quickActions.find((q) => q.id === 'pastePlain');
  assert.equal(await pasteBtn1.run(), true);
  assert.equal(lexEd.textContent, 'hello-no-ch25');
  assert.deepEqual(dispatched, [['CONTROLLED_TEXT_INSERTION_COMMAND', 'hello-no-ch25']]);

  const clearBtn1 = spec1.items.find((it) => it.id === 'clearComposer');
  assert.equal(clearBtn1.run(), true);
  assert.equal(lexEd.textContent, '');
  assert.deepEqual(dispatched.slice(1), [['SELECT_ALL_COMMAND', null], ['CONTROLLED_TEXT_INSERTION_COMMAND', '']]);

  // 2) ClipboardEvent paste fallback when __lexicalEditor is absent + DataTransfer/ClipboardEvent present
  const pasteEvents = [];
  class FakeDT { constructor() { this.data = {}; this.items = { files: [], add(f) { this.files.push(f); } }; } setData(t, v) { this.data[t] = v; } }
  class FakeCE { constructor(type, init = {}) { this.type = type; this.bubbles = Boolean(init.bubbles); this.cancelable = Boolean(init.cancelable); this.clipboardData = init.clipboardData || null; this.defaultPrevented = false; } preventDefault() { this.defaultPrevented = true; } }
  class FakeFile { constructor(parts, name, opts = {}) { this.parts = parts; this.name = name; this.type = opts.type || ''; } }
  const fallbackEd = makeNode('div', { contenteditable: 'true', 'data-lexical-editor': 'true' }, '');
  fallbackEd.dispatchEvent = (ev) => {
    pasteEvents.push(ev);
    if (ev.clipboardData?.data?.['text/plain']) ev.preventDefault();
  };
  assert.equal(zones.pastePlainIntoComposer(fallbackEd, 'via-ce', { doc, win: { DataTransfer: FakeDT, ClipboardEvent: FakeCE } }), true);
  assert.equal(pasteEvents.length, 1);
  assert.equal(pasteEvents[0].clipboardData.data['text/plain'], 'via-ce');

  // 3) navigator.clipboard.read() image paste without draftDom dispatches File via ClipboardEvent('paste')
  const imgEvents = [];
  fallbackEd.dispatchEvent = (ev) => { imgEvents.push(ev); ev.preventDefault(); };
  const winImg = {
    DataTransfer: FakeDT,
    ClipboardEvent: FakeCE,
    File: FakeFile,
    navigator: {
      clipboard: {
        async read() {
          return [{ types: ['image/png'], async getType() { return { size: 4 }; } }];
        },
        async readText() { return ''; },
      },
    },
  };
  const specImg = zones.buildMenuSpec(
    { zone: 'composer', kind: 'composer', editor: fallbackEd, hasSelection: false, hasText: false, target: fallbackEd },
    { doc, win: winImg, onToast: (msg, tone) => toasts.push([msg, tone]) }
  );
  assert.equal(await specImg.quickActions.find((q) => q.id === 'pastePlain').run(), true);
  assert.equal(imgEvents.length, 1);
  assert.equal(imgEvents[0].clipboardData.items.files[0]?.name, 'paste.png');
  assert.equal(imgEvents[0].clipboardData.items.files[0]?.type, 'image/png');

  // 4) Empty clipboard emits warn toast instead of failing silently
  clipText = '';
  const specEmpty = zones.buildMenuSpec(
    { zone: 'composer', kind: 'composer', editor: lexEd, hasSelection: false, hasText: false, target: lexEd },
    { doc, win: win1, onToast: (msg, tone) => toasts.push([msg, tone]) }
  );
  assert.equal(await specEmpty.quickActions.find((q) => q.id === 'pastePlain').run(), false);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][1], 'warn');
});

test('7. #472/#478: safe cut keeps text on clipboard failure or changed selection, preserves Chromium indentation, and guards Lexical cut', async () => {
  const { zones } = loadContextModules();
  const { doc } = makeDoc();

  // A) Textarea cut safety scenarios
  for (const scenario of ['reject', 'missing', 'moved', 'edited', 'success']) {
    const value = '  code\n  code\n';
    const editor = makeNode('textarea', { value });
    editor.value = value;
    editor.selectionStart = 0;
    editor.selectionEnd = 7;
    let copied;
    const clipboard = scenario === 'missing' ? {} : {
      async writeText(text) {
        if (scenario === 'reject') throw new Error('blocked');
        copied = text;
        if (scenario === 'moved') { editor.selectionStart = 7; editor.selectionEnd = 14; }
        if (scenario === 'edited') editor.value += 'new';
      },
    };
    const spec = zones.buildMenuSpec(
      { zone: 'composer', editor, target: editor, hasSelection: true, hasText: true, selectedText: 'code' },
      { doc, win: { navigator: { clipboard } } }
    );
    const result = await spec.quickActions.find((q) => q.id === 'cutSelection').run();
    assert.equal(editor.value, scenario === 'success' ? value.slice(7) : value + (scenario === 'edited' ? 'new' : ''), scenario);
    assert.equal(result, scenario === 'success');
    if (result) assert.equal(copied, '  code\n');
  }

  // B) Raw text for Chromium collapsed indentation & inline style restoration
  {
    const { doc: docB } = makeDoc();
    const editor = makeNode('div', { contenteditable: 'true' }, '  abc  abc');
    editor.style = { whiteSpace: 'normal' };
    const node = { nodeType: 3 };
    editor.contains = (n) => n === node;
    const range = { startContainer: node, endContainer: node, toString: () => '  abc' };
    const sel = {
      anchorNode: node, focusNode: node, anchorOffset: 0, focusOffset: 5,
      rangeCount: 1, getRangeAt: () => range, toString: () => 'abc',
    };
    docB.getSelection = () => sel;
    let copied, duringDelete;
    docB.execCommand = () => { duringDelete = editor.style.whiteSpace; return true; };
    const win = { navigator: { clipboard: { writeText: async (text) => { copied = text; } } } };
    const spec = zones.buildMenuSpec({ zone: 'composer', editor, target: editor, hasSelection: true, hasText: true }, { doc: docB, win });
    assert.equal(await spec.quickActions.find((q) => q.id === 'cutSelection').run(), true);
    assert.equal(copied, '  abc');
    assert.equal(duringDelete, 'pre-wrap');
    assert.equal(editor.style.whiteSpace, 'normal');
  }

  // C) Lexical keeps selection until clipboard write succeeds, then deletes & toasts vi cutDone
  {
    const { doc: docC } = makeDoc();
    const cmdSelectAll = { type: 'SELECT_ALL_COMMAND' };
    const cmdInsert = { type: 'CONTROLLED_TEXT_INSERTION_COMMAND' };
    let lexText = '  alpha beta\n';
    let selRange = [0, 0];
    const textNode = { nodeType: 3 };
    const lexEd = makeNode('div', { contenteditable: 'true', 'data-lexical-editor': 'true' }, lexText);
    lexEd.contains = (n) => n === lexEd || n === textNode;
    Object.defineProperty(lexEd, 'textContent', {
      get: () => lexText,
      set: (v) => { lexText = String(v ?? ''); },
    });
    lexEd.__lexicalEditor = {
      _commands: new Map([[cmdSelectAll, []], [cmdInsert, []]]),
      dispatchCommand(cmd, payload) {
        if (cmd === cmdSelectAll) { selRange = [0, lexText.length]; return true; }
        if (cmd === cmdInsert) { lexText = lexText.slice(0, selRange[0]) + String(payload ?? '') + lexText.slice(selRange[1]); selRange = [0, 0]; return true; }
        return false;
      },
    };
    const fakeSel = {
      get isCollapsed() { return selRange[0] === selRange[1]; },
      get anchorNode() { return textNode; },
      get focusNode() { return textNode; },
      get anchorOffset() { return selRange[0]; },
      get focusOffset() { return selRange[1]; },
      get rangeCount() { return 1; },
      getRangeAt: () => ({ startContainer: textNode, endContainer: textNode, toString: () => lexText.slice(selRange[0], selRange[1]) }),
      toString: () => lexText.slice(selRange[0], selRange[1]),
    };
    docC.getSelection = () => fakeSel;
    const clipLog = [];
    const toastLog = [];
    const fakeWin = {
      document: docC,
      getSelection: () => fakeSel,
      navigator: {
        clipboard: {
          writeText: async (s) => {
            assert.equal(lexText, '  alpha beta\n', 'Lexical must keep selection until clipboard write succeeds');
            clipLog.push(s);
          },
        },
      },
    };
    const compAll = zones.buildMenuSpec(
      { zone: 'composer', editor: lexEd, target: lexEd, hasSelection: true, hasText: true },
      { doc: docC, win: fakeWin, cfg: { language: 'vi' }, onToast: (m) => toastLog.push(m) }
    );
    compAll.items.find((x) => x.id === 'selectAll').run();
    assert.deepEqual(selRange, [0, 13]);
    const origWrite = fakeWin.navigator.clipboard.writeText;
    fakeWin.navigator.clipboard.writeText = async () => { throw new Error('blocked'); };
    assert.equal(await compAll.quickActions.find((q) => q.id === 'cutSelection').run(), false);
    assert.equal(lexText, '  alpha beta\n');
    fakeWin.navigator.clipboard.writeText = origWrite;
    toastLog.length = 0;
    assert.equal(await compAll.quickActions.find((q) => q.id === 'cutSelection').run(), true);
    assert.equal(lexText, '');
    assert.deepEqual(clipLog, ['  alpha beta\n']);
    assert.equal(toastLog[0], 'Đã cắt', 'Cut must toast cutDone in vi');
  }
});

test('8. #472/#478: delayed paste cancels after edits, selection changes or detachment, including image reads', async () => {
  const { zones } = loadContextModules();
  for (const mode of ['moved', 'edited', 'detached', 'image', 'textarea', 'unchanged']) {
    const { doc } = makeDoc();
    const ed = makeNode(mode === 'textarea' ? 'textarea' : 'div', {}, 'FIRST SECOND');
    const range = { startContainer: ed, endContainer: ed, startOffset: 0, endOffset: 5 };
    doc.getSelection = () => ({ rangeCount: 1, getRangeAt: () => range });
    if (mode === 'textarea') { ed.value = ed.textContent; ed.selectionStart = 0; ed.selectionEnd = 5; }
    const pending = Promise.withResolvers();
    const clipboard = mode === 'image' ? {
      read: async () => [{ types: ['image/png'], getType: () => pending.promise }],
    } : { readText: () => pending.promise };
    let writes = 0;
    const write = () => { writes++; return true; };
    const spec = zones.buildMenuSpec({ zone: 'composer', editor: ed, target: ed, savedRange: { ...range } }, {
      doc, win: { navigator: { clipboard } },
      draftDom: { insertOrReplaceEditorPlainText: write, attachImageFileToEditor: write },
    });
    const paste = spec.quickActions.find((q) => q.id === 'pastePlain').run();
    await Promise.resolve();
    if (mode === 'edited') ed.textContent = 'FIRST EDITED';
    if (mode === 'detached') ed.isConnected = false;
    if (mode === 'moved' || mode === 'image') range.startOffset = 2;
    if (mode === 'textarea') ed.selectionEnd = 7;
    pending.resolve(mode === 'image' ? new Blob(['image']) : 'PASTE');
    assert.equal(await paste, mode === 'unchanged', mode);
    assert.equal(writes, mode === 'unchanged' ? 1 : 0, mode);
  }
});

test('9. #1077 regression: collapsed Lexical clear (CLEAR_EDITOR / SELECT_ALL+REMOVE_TEXT), hover focus safety, non-poisoning failure & retryable menu', () => {
  const draftDomPath = path.join(ROOT, 'vendor', 'composer-drafts', 'composer-drafts-dom.js');
  const draftDomSrc = fs.readFileSync(draftDomPath, 'utf8');
  const loadDraftDom = (win = {}) => {
    const sb = { window: win, globalThis: win, module: { exports: {} }, exports: {}, console, Promise, Set, Map, RegExp, Object, String, Boolean, Array };
    vm.createContext(sb);
    vm.runInContext(draftDomSrc, sb, { filename: 'composer-drafts-dom.js' });
    return win.__agPrismComposerDraftsDom;
  };
  const { zones } = loadContextModules();
  const makeLexEd = (initialText, cmds, handler) => {
    const updates = [];
    const ed = makeNode('div', { contenteditable: 'true', 'data-lexical-editor': 'true' }, initialText);
    ed.__lexicalTextContent = initialText;
    ed.focus = () => { if (ed.ownerDocument) ed.ownerDocument.activeElement = ed; };
    ed.__lexicalEditor = {
      _commands: new Map(cmds.map((c) => [c, []])),
      focus: () => ed.focus(),
      update(fn, opts) { updates.push(opts); fn(); },
      dispatchCommand(cmd, payload) { return handler(cmd, payload, ed); },
    };
    return { ed, updates };
  };

  // (a) Collapsed cursor + menu button holding activeElement clears via discrete CLEAR_EDITOR_COMMAND
  {
    const { doc } = makeDoc();
    const dd = loadDraftDom({});
    doc.activeElement = makeNode('button', { role: 'menuitem' }, 'Clear');
    const clearCmd = { type: 'CLEAR_EDITOR_COMMAND' };
    const { ed, updates } = makeLexEd('draft without selection', [clearCmd], (cmd, _p, el) => {
      if (cmd === clearCmd) { el.textContent = ''; el.__lexicalTextContent = ''; return true; }
      return false;
    });
    ed.ownerDocument = doc;
    makeNode('div', { 'data-testid': 'agent-input-box' }).appendChild(ed);
    const win = { __agPrismComposerDraftsDom: dd };
    const ctx = zones.detectContextZone(ed, '', { doc, win });
    assert.equal(ctx.hasText, true);
    const clearItem = zones.buildMenuSpec(ctx, { doc, win }).items.find((it) => it.id === 'clearComposer');
    assert.equal(clearItem.disabled, false);
    assert.equal(clearItem.run(), true);
    assert.equal(ed.textContent, '');
    assert.equal(ed.__lexicalTextContent, '');
    assert.deepEqual(updates.map((o) => o && o.discrete), [true]);
  }

  // (b) Only SELECT_ALL_COMMAND + REMOVE_TEXT_COMMAND registered still clears collapsed editor
  {
    const { doc } = makeDoc();
    const dd = loadDraftDom({});
    const selCmd = { type: 'SELECT_ALL_COMMAND' };
    const remCmd = { type: 'REMOVE_TEXT_COMMAND' };
    const seq = [];
    const { ed, updates } = makeLexEd('hello remove-text', [selCmd, remCmd], (cmd, _p, el) => {
      seq.push(cmd.type);
      if (cmd === remCmd && seq.includes('SELECT_ALL_COMMAND')) { el.textContent = ''; el.__lexicalTextContent = ''; return true; }
      return true;
    });
    ed.ownerDocument = doc;
    doc.activeElement = makeNode('button', { role: 'menuitem' }, 'Clear');
    const win = { __agPrismComposerDraftsDom: dd };
    assert.equal(dd.writeEditorPlainText(win, doc, ed, '', { user: true }), true);
    assert.equal(ed.textContent, '');
    assert.equal(ed.__lexicalTextContent, '');
    assert.deepEqual(seq, ['SELECT_ALL_COMMAND', 'REMOVE_TEXT_COMMAND']);
    assert.deepEqual(updates.map((o) => o && o.discrete), [true]);
  }

  // (c) Fake paste defaultPrevented / unresponsive Lexical never lies or poisons __lexicalTextContent; menu stays retryable
  {
    const { doc } = makeDoc();
    const dd = loadDraftDom({});
    let pasteCalls = 0;
    const { ed } = makeLexEd('keep my text', [{ type: 'NOOP_CMD' }], () => false);
    ed.ownerDocument = doc;
    ed.dispatchEvent = (ev) => { pasteCalls += 1; ev.preventDefault?.(); };
    class FakeDT { setData() {} }
    class FakeCE { constructor(t, i) { this.type = t; this.clipboardData = i?.clipboardData; this.defaultPrevented = false; } preventDefault() { this.defaultPrevented = true; } }
    const win = { DataTransfer: FakeDT, ClipboardEvent: FakeCE, __agPrismComposerDraftsDom: dd };
    doc.activeElement = makeNode('button', { role: 'menuitem' }, 'Clear');
    assert.equal(dd.writeEditorPlainText(win, doc, ed, '', { user: true }), false);
    assert.equal(pasteCalls, 0, 'empty clear must never dispatch blank paste');
    assert.equal(ed.__lexicalTextContent, 'keep my text', 'failed clear must not poison __lexicalTextContent');
    assert.equal(ed.textContent, 'keep my text');
    ed.__lexicalTextContent = '';
    makeNode('div', { 'data-testid': 'agent-input-box' }).appendChild(ed);
    assert.equal(dd.readEditorPlainText(ed), 'keep my text');
    const ctxRetry = zones.detectContextZone(ed, '', { doc, win });
    assert.equal(ctxRetry.hasText, true);
    assert.equal(zones.buildMenuSpec(ctxRetry, { doc, win }).items.find((it) => it.id === 'clearComposer').disabled, false);
  }

  // (d) Plain textarea & non-Lexical contenteditable clear cleanly + unified append/insert helpers
  {
    const { doc } = makeDoc();
    const dd = loadDraftDom({});
    const ta = makeNode('textarea', {});
    ta.value = 'plain ta text';
    ta.setSelectionRange = () => {};
    assert.equal(dd.writeEditorPlainText({}, doc, ta, '', { user: true }), true);
    assert.equal(ta.value, '');

    ta.value = 'hello';
    assert.equal(dd.appendEditorPlainText({}, doc, ta, '@src/app.js '), true);
    assert.equal(ta.value, 'hello\n\n@src/app.js ');

    ta.value = 'abc def';
    ta.selectionStart = 4;
    ta.selectionEnd = 7;
    assert.equal(dd.insertOrReplaceEditorPlainText({}, doc, ta, 'XYZ', null), true);
    assert.equal(ta.value, 'abc XYZ');

    const ce = makeNode('div', { contenteditable: 'true' }, 'plain ce text');
    ce.ownerDocument = doc;
    doc.activeElement = makeNode('button', { role: 'menuitem' }, 'Clear');
    assert.equal(dd.writeEditorPlainText({}, doc, ce, '', { user: true }), true);
    assert.equal(ce.textContent, '');
  }

  // (e) context-menu-btw.js hover uses setActive(idx, 0) so hovering a menu item never steals composer focus
  const btwSrc = fs.readFileSync(BTW_PATH, 'utf8');
  assert.ok(btwSrc.includes('const setActive = (idx, fo = 1) =>'), 'setActive must gate focus behind fo flag');
  assert.equal(/btn\.onmouseenter\s*=\s*\(\)\s*=>\s*\{\s*setActive\(idx\)/.test(btwSrc), false, 'onmouseenter must pass fo=0 to avoid stealing editor focus');
  assert.equal((btwSrc.match(/setActive\(idx, 0\)/g) || []).length, 2, 'both submenu and leaf hover handlers must pass fo=0');

  // (f) omni-client.js and suggester-client.js use unified composer write & discrete Lexical update
  const omniSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'omni-viewer', 'omni-client.js'), 'utf8');
  const sugSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prompt-suggester', 'suggester-client.js'), 'utf8');
  assert.ok(omniSrc.includes('__agPrismComposerDraftsDom?.appendEditorPlainText?.(W, D, ce, mentionStr)'), 'omni-client must try composerDraftsDom.appendEditorPlainText first');
  assert.ok(sugSrc.includes('lex.update(run, { discrete: true })'), 'suggester-client must wrap CONTROLLED_TEXT_INSERTION_COMMAND in discrete lex.update');
});

test('10. Issue #530: readFileRef rejects prose titles with "/", native Review panel hides dead preview/external/MD actions (0 startCapture in fork)', () => {
  const { zones } = loadContextModules();
  const { doc, root } = makeDoc();

  // (a) Prose title with "/" (e.g. "For Turn / learn") inside native Review panel must NOT be treated as a workspace file path
  const sheet = makeNode('div', { class: 'agy-sheet' });
  const strip = makeNode('div', { 'data-side-panel-strip': '1', 'data-active-tab-id': 'review-changes' });
  strip.appendChild(makeNode('button', { 'data-tab-id': 'review-changes', 'aria-selected': 'true' }, 'Review'));
  const auxBody = makeNode('div', { 'data-side-panel-body': '1' });
  const diffView = makeNode('div', { 'data-testid': 'diff-view' });
  const proseBtn = makeNode('div', { title: 'For Turn / learn' }, 'Diff hunk text');
  diffView.appendChild(proseBtn);
  auxBody.appendChild(diffView);
  sheet.appendChild(strip);
  sheet.appendChild(auxBody);
  root.appendChild(sheet);

  const reviewCtx = zones.detectContextZone(proseBtn, '', { doc, win: {} });
  assert.equal(reviewCtx.zone, 'aux');
  assert.equal(reviewCtx.isNativeReview, true, 'Native Review/diff panel must be flagged isNativeReview');
  assert.equal(reviewCtx.filePath, '', 'Prose title containing "/" must not be misread as filePath');
  assert.equal(reviewCtx.isWorkspaceFile, false);

  const reviewSpec = zones.buildMenuSpec(reviewCtx, { doc, win: {}, cfg: { language: 'vi' } });
  const reviewIds = reviewSpec.items.map((x) => x.id);
  for (const deadId of ['togglePreviewSource', 'openExternal', 'exportMarkdown', 'openToc', 'startCapture']) {
    assert.equal(reviewIds.includes(deadId), false, `Native Review panel must hide ${deadId}`);
  }
  assert.ok(reviewSpec.quickActions.some((q) => q.id === 'toggleFullscreen'));

  // (b) Vietnamese Review tab label ("Xem xét" / "Thay đổi") is recognized as native review without any diff-view wrapper
  const viSheet = makeNode('div', { class: 'agy-sheet' });
  const viStrip = makeNode('div', { 'data-side-panel-strip': '1', 'data-active-tab-id': 'tab-vi' });
  viStrip.appendChild(makeNode('button', { 'data-tab-id': 'tab-vi', 'aria-selected': 'true' }, 'Thay đổi'));
  const viBody = makeNode('div', { 'data-side-panel-body': '1' });
  const viItem = makeNode('span', { title: 'Changes / Review' }, 'Plain review text');
  viBody.appendChild(viItem);
  viSheet.appendChild(viStrip);
  viSheet.appendChild(viBody);
  root.appendChild(viSheet);
  const viCtx = zones.detectContextZone(viItem, '', { doc, win: {} });
  assert.equal(viCtx.isNativeReview, true);
  assert.equal(viCtx.filePath, '');
  assert.equal(viCtx.isWorkspaceFile, false);

  // (c) Non-review auxBody with prose title="Changes / Review" still never falsely flags isWorkspaceFile
  const plainSheet = makeNode('div', { class: 'agy-sheet' });
  const plainStrip = makeNode('div', { 'data-side-panel-strip': '1', 'data-active-tab-id': 'doc-1' });
  plainStrip.appendChild(makeNode('button', { 'data-tab-id': 'doc-1', 'aria-selected': 'true' }, 'notes.md'));
  const plainBody = makeNode('div', { 'data-side-panel-body': '1' });
  const plainNode = makeNode('span', { title: 'Changes / Review' }, 'Plain text');
  plainBody.appendChild(plainNode);
  plainSheet.appendChild(plainStrip);
  plainSheet.appendChild(plainBody);
  root.appendChild(plainSheet);
  const plainCtx = zones.detectContextZone(plainNode, '', { doc, win: {} });
  assert.equal(plainCtx.isNativeReview, false);
  assert.equal(plainCtx.filePath, '');
  assert.equal(plainCtx.isWorkspaceFile, false);

  // (d) Omni workbench markdown surface with workspace file path still shows togglePreviewSource & openExternal (and never startCapture)
  const wbBody = makeNode('div', { 'data-side-panel-body': '1' });
  const omniLayer = makeNode('div', { class: 'ag-omni-aux-layer', 'data-active-mode': 'workbench', 'data-omni-path': '/repo/README.md' });
  const wbSpan = makeNode('span', { 'data-omni-path': '/repo/README.md' }, 'Hello');
  omniLayer.appendChild(wbSpan);
  wbBody.appendChild(omniLayer);
  root.appendChild(wbBody);
  const wbCtx = zones.detectContextZone(wbSpan, '', { doc, win: {} });
  assert.equal(wbCtx.isOmniWorkbench, true);
  assert.equal(wbCtx.isNativeReview, false);
  assert.equal(wbCtx.isWorkspaceFile, true);
  const wbSpec = zones.buildMenuSpec(wbCtx, { doc, win: {}, cfg: { language: 'en' } });
  const wbIds = wbSpec.items.map((x) => x.id);
  assert.ok(wbIds.includes('togglePreviewSource'), 'Omni workbench file must keep togglePreviewSource');
  assert.ok(wbIds.includes('openExternal'), 'Omni workbench file must keep openExternal');
  assert.equal(wbIds.includes('startCapture'), false, 'Fork without SideStage must never emit startCapture');
});
