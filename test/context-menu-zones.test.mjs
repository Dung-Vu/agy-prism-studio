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
