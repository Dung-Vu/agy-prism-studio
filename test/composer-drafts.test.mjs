// AGY Prism Studio -- Ch25 composerDrafts unit & regression suite
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const domMod = require(path.join(ROOT, 'vendor', 'composer-drafts', 'composer-drafts-dom.js'));
const client = require(path.join(ROOT, 'vendor', 'composer-drafts', 'composer-drafts-client.js'));
const ch25Builder = require(path.join(ROOT, 'src', 'channels', 'builders-ch25.cjs'));
const { extractTargetCodeHash } = await import('../src/daemon/channel-coordinator.mjs');
const {
  ComposerDraftsStore,
  DRAFTS_STORE_FILENAME,
  DRAFTS_MAX_CHARS,
  DRAFTS_MAX_ENTRIES,
  DRAFTS_MAX_FILE_BYTES,
  resolveComposerDraftsStorePath,
} = await import('../src/daemon/composer-drafts-store.mjs');
const {
  DRAFTS_BINDING,
  COMPOSER_DRAFTS_BINDING,
  COMPOSER_DRAFTS_MAX_PAYLOAD,
  handleComposerDraftsBinding,
} = await import('../src/daemon/composer-drafts-rpc.mjs');

const LITERAL_CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const makeTmpDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const readRaw = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function flushMicrotasks() {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}
async function canSymlink(dir) {
  const target = path.join(dir, 'sym-target.txt');
  const link = path.join(dir, 'sym-link.txt');
  try {
    fs.writeFileSync(target, 'x', 'utf8');
    fs.symlinkSync(target, link, 'file');
    fs.unlinkSync(link);
    fs.unlinkSync(target);
    return true;
  } catch {
    try { fs.unlinkSync(target); } catch {}
    return false;
  }
}
function fakeEvent(type, props = {}) {
  return { type, bubbles: true, composedPath: () => [props.target], preventDefault() {}, stopPropagation() {}, ...props };
}
function createFakeEnv({ pathname = '/c/abc', search = '', hash = '', excludedSel = '' } = {}) {
  const actions = [], loads = [];
  const winH = new Map(), docH = new Map(), edH = new Map(), rootH = new Map();
  const reg = (m, t, fn) => (m.get(t) || m.set(t, []).get(t)).push(fn);
  const unreg = (m, t, fn) => { const a = m.get(t) || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); };
  const fire = (m, ev) => { for (const fn of [...(m.get(ev.type) || [])]) fn(ev); return true; };

  const excludedNode = { isExcluded: true };
  const editor = {
    tagName: 'TEXTAREA', value: '', hidden: false, isConnected: true, style: {}, selectionStart: 0, selectionEnd: 0,
    closest: (sel) => (excludedSel && String(sel).includes(excludedSel) ? excludedNode : null),
    getAttribute: () => null, setAttribute: () => {}, contains: (n) => n === editor,
    addEventListener: (t, fn) => reg(edH, t, fn),
    removeEventListener: (t, fn) => unreg(edH, t, fn),
    dispatchEvent: (ev) => fire(edH, ev),
  };
  const root = {
    tagName: 'DIV', hidden: false, isConnected: true, style: {},
    closest: () => null, getAttribute: () => null, contains: (n) => n === editor,
    querySelectorAll: (sel) => (String(sel).includes('textarea') || String(sel).includes('contenteditable') ? (excludedSel ? [] : [editor]) : []),
    addEventListener: (t, fn) => reg(rootH, t, fn),
    removeEventListener: (t, fn) => unreg(rootH, t, fn),
    dispatchEvent: () => true,
  };
  const doc = {
    hidden: false, visibilityState: 'visible', documentElement: { isConnected: true },
    addEventListener: (t, fn) => reg(docH, t, fn),
    removeEventListener: (t, fn) => unreg(docH, t, fn),
    querySelectorAll: (sel) => (String(sel).includes('agent-input-box') || String(sel).includes('agentSidePanelInputBox') ? [root] : []),
    querySelector: () => null,
  };
  const win = {
    location: { pathname, search, hash },
    document: doc,
    Event: function FakeEvent(t, i) { return fakeEvent(t, i || {}); },
    InputEvent: function FakeInputEvent(t, i) { return fakeEvent(t, i || {}); },
    MutationObserver: null,
    history: { pushState() {}, replaceState() {} },
    addEventListener: (t, fn) => reg(winH, t, fn),
    removeEventListener: (t, fn) => unreg(winH, t, fn),
    dispatchEvent(typeOrEv) {
      const ev = typeof typeOrEv === 'string' ? fakeEvent(typeOrEv) : typeOrEv;
      return fire(winH, ev);
    },
  };
  const call = (action, payload) => {
    actions.push({ action, payload });
    if (action === 'drafts-load') return new Promise((resolve) => loads.push({ scopeKey: payload.scopeKey, resolve }));
    return Promise.resolve({ ok: true });
  };
  return {
    win, doc, root, editor, actions, call,
    takeLoad(sk) { const i = loads.findIndex((l) => l.scopeKey === sk && !l.taken); if (i < 0) return null; loads[i].taken = true; return loads[i]; },
    typeInto(text) { editor.value = text; editor.dispatchEvent(fakeEvent('input', { target: editor })); },
  };
}

test('1. Builder: off-state 0 B, on-state <= 32 KiB, targetHash parity, VM mount/reuse/teardown & hygiene', () => {
  assert.equal(DRAFTS_STORE_FILENAME, 'agy-prism-studio-drafts.json');
  assert.equal(path.basename(resolveComposerDraftsStorePath()), 'agy-prism-studio-drafts.json');
  assert.equal(DRAFTS_BINDING, '__agPrismComposerDraftsRpc');
  assert.equal(COMPOSER_DRAFTS_BINDING, DRAFTS_BINDING);
  assert.equal(ch25Builder.DRAFTS_BINDING, DRAFTS_BINDING);

  assert.equal(ch25Builder.shouldEnableComposerDrafts({ composerDrafts: 'off' }), false);
  assert.equal(ch25Builder.shouldEnableComposerDrafts({}), false);
  assert.equal(ch25Builder.buildComposerDraftsChannelExpression({ composerDrafts: 'off' }), '');
  assert.equal(ch25Builder.shouldEnableComposerDrafts({ composerDrafts: 'on' }), true);
  assert.equal(ch25Builder.shouldEnableComposerDrafts({ composerDrafts: true }), true);
  const expr = ch25Builder.buildComposerDraftsChannelExpression({ composerDrafts: 'on', language: 'vi' }, { noCache: true });
  const bytes = Buffer.byteLength(expr, 'utf8');
  assert.ok(bytes > 0 && bytes <= 32768, `Ch25 bundle ${bytes} B > 32 KiB`);
  for (const sym of ['__agPrismComposerDrafts', '__agPrismComposerDraftsDom', 'retryPendingLoad']) assert.ok(expr.includes(sym));
  const extractedHash = extractTargetCodeHash(expr);
  assert.ok(extractedHash && extractedHash.length > 0);
  // VM dual-file mount, reuse & full 6-global teardown
  const env = createFakeEnv({ pathname: '/c/vm-check' });
  env.doc.documentElement = { isConnected: true, hasAttribute: (k) => k === 'data-ag-prism-host', getAttribute: () => '1' };
  Object.assign(env.win, {
    document: env.doc, globalThis: env.win, window: env.win,
    Promise, Map, Set, WeakSet, WeakRef, URLSearchParams, Symbol, setTimeout, clearTimeout,
    Object, String, Number, Boolean, Array, Date, Math, JSON,
    __agPrism: { getState: () => ({ cfg: { composerDrafts: 'on', language: 'vi' } }) },
  });
  const ctx = vm.createContext(env.win), mountRes = vm.runInContext(expr, ctx);
  assert.equal(mountRes.ok, true); assert.equal(mountRes.status, 'mounted');
  assert.equal(mountRes.codeHash, extractedHash);
  assert.equal(ctx.__agPrismComposerDrafts.__prismCodeHash, extractedHash);
  assert.equal(typeof ctx.__agPrismComposerDraftsDom?.resolveDraftScopeKey, 'function');
  let retryHits = 0; const origRetry = ctx.__agPrismComposerDrafts.retryPendingLoad;
  ctx.__agPrismComposerDrafts.retryPendingLoad = () => { retryHits += 1; return origRetry(); };
  const reuseRes = vm.runInContext(expr, ctx);
  assert.equal(reuseRes.ok, true); assert.equal(reuseRes.reused, true); assert.equal(retryHits, 1);
  const removeRes = vm.runInContext(ch25Builder.COMPOSER_DRAFTS_REMOVE_EXPRESSION, ctx);
  assert.equal(removeRes.ok, true); assert.equal(removeRes.status, 'off');
  for (const key of ['__agPrismComposerDrafts', '__agPrismComposerDraftsFactory', '__agPrismComposerDraftsDom', '__agPrismComposerDraftsBridge', '__agPrismComposerDraftsResolve', '__agPrismComposerDraftsPending']) {
    assert.equal(ctx[key], undefined, `teardown must delete global ${key}`);
  }

  // Hygiene & Law 2 / Law 6b / Law 9c checks on all 6 new files
  for (const rel of [
    'vendor/composer-drafts/composer-drafts-dom.js', 'vendor/composer-drafts/composer-drafts-client.js',
    'src/daemon/composer-drafts-store.mjs', 'src/daemon/composer-drafts-rpc.mjs',
    'src/channels/builders-ch25.cjs', 'test/composer-drafts.test.mjs',
  ]) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    const txt = buf.toString('utf8');
    assert.ok(txt.split('\n').length <= 800 && buf.length <= 40960, `${rel} exceeds 800L/40KB`);
    assert.equal(buf.includes(0x0d), false, `${rel} LF only`);
    assert.equal(buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false, `${rel} no BOM`);
    assert.equal(LITERAL_CJK_RE.test(txt), false, `${rel} 0 CJK`);
    if (!rel.startsWith('test/')) {
      assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(txt), false, `${rel} 0 HTML sink`);
      assert.equal(txt.includes(':has(') || txt.includes('prismDock') || txt.includes('ag-prism-dock'), false, `${rel} clean`);
    }
    if (rel.startsWith('vendor/')) assert.equal(txt.includes('characterData'), false, `${rel} no characterData`);
  }
});

test('2. Store: atomic 0o600 write, prototype-pollution guard, limits, oversize recovery, merge & symlink rejection', async (t) => {
  const dir = makeTmpDir('agy-drafts-store-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, DRAFTS_STORE_FILENAME);
  const store = new ComposerDraftsStore({ filePath: file });

  store.upsert('c:1', 'hello', 1000);
  const raw = readRaw(file);
  assert.equal(raw.version, 1);
  assert.equal(raw.entries['c:1'].text, 'hello');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    entries: { __proto__: { text: 'evil', updatedAt: 1 }, constructor: { text: 'evil', updatedAt: 1 }, prototype: { text: 'evil', updatedAt: 1 }, 'c:1': { text: 'safe', updatedAt: 2 } },
  }), 'utf8');
  assert.equal(store.load('c:1').text, 'safe');
  for (const k of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(Object.prototype.hasOwnProperty.call(store.entries, k), false);
  }
  assert.equal({}.text, undefined);
  assert.deepEqual(store.upsert('', 'x'), { ok: false, error: 'invalid_scope_key' });
  assert.deepEqual(store.load('bad key'), { ok: false, error: 'invalid_scope_key', text: '', found: false });

  // Truncation > 32768 chars & 80-entry FIFO eviction
  store.upsert('c:big', 'x'.repeat(40000), 1);
  assert.equal(store.load('c:big').text.length, DRAFTS_MAX_CHARS);
  for (let i = 0; i < 90; i++) store.upsert(`c:${i}`, `draft-${i}`, 1000 + i);
  const trimmed = readRaw(file).entries;
  assert.equal(Object.keys(trimmed).length, DRAFTS_MAX_ENTRIES);
  assert.equal(Object.prototype.hasOwnProperty.call(trimmed, 'c:0'), false);
  assert.ok(Object.prototype.hasOwnProperty.call(trimmed, 'c:89'));

  // 1 MiB byte cap & oversize recovery (explicit clear required)
  const fileBytes = path.join(dir, 'bytes.json'), sBytes = new ComposerDraftsStore({ filePath: fileBytes });
  for (let i = 0; i < 40; i++) sBytes.upsert(`c:${i}`, 'y'.repeat(DRAFTS_MAX_CHARS), 2000 + i);
  assert.ok(fs.statSync(fileBytes).size <= DRAFTS_MAX_FILE_BYTES);
  const fileOver = path.join(dir, 'oversize.json');
  fs.writeFileSync(fileOver, 'x'.repeat(DRAFTS_MAX_FILE_BYTES + 2048), 'utf8');
  const sOver = new ComposerDraftsStore({ filePath: fileOver });
  assert.throws(() => sOver.upsert('c:rec', 'fresh', 500), /too large/);
  assert.equal(fs.statSync(fileOver).size, DRAFTS_MAX_FILE_BYTES + 2048);
  sOver.clear();
  assert.equal(sOver.upsert('c:rec', 'fresh', 500).ok, true);
  assert.equal(sOver.load('c:rec').text, 'fresh');

  // Multi-window merge & scope-level delta preservation
  const fileMulti = path.join(dir, 'multi.json'), seed = new ComposerDraftsStore({ filePath: fileMulti });
  seed.upsert('c:init', 'seed-init', 100); seed.upsert('c:pre-del', 'ext-del', 101); seed.upsert('c:del-a', 'del-by-a', 102);
  const storeA = new ComposerDraftsStore({ filePath: fileMulti, debounceMs: 200 }), storeB = new ComposerDraftsStore({ filePath: fileMulti, debounceMs: 10 });
  t.after(() => { storeA.dispose({ flush: false }); storeB.dispose({ flush: false }); });
  assert.equal((await storeA.loadAsync('c:init')).text, 'seed-init');
  await storeA.upsertAsync('c:dirty-a', 'from-a', 200, 1, 'cliA'); await storeA.deleteAsync('c:del-a', 2, 'cliA');
  storeB.upsert('c:ext-keep', 'from-b', 300); storeB.delete('c:pre-del');
  await storeA.flush();
  const after = new ComposerDraftsStore({ filePath: fileMulti });
  assert.equal(after.load('c:ext-keep').text, 'from-b'); assert.equal(after.load('c:pre-del').found, false);
  assert.equal(after.load('c:dirty-a').text, 'from-a'); assert.equal(after.load('c:del-a').found, false);

  // Symlink rejection (sync & async)
  if (await canSymlink(dir)) {
    const target = path.join(dir, 'sym-real.json'), link = path.join(dir, 'sym-drafts.json');
    fs.writeFileSync(target, '{"version":1,"entries":{}}', 'utf8');
    fs.symlinkSync(target, link, 'file');
    const symSync = new ComposerDraftsStore({ filePath: link }), symRe = /symbolic link|non-regular/i;
    for (const fn of [() => symSync.load('c:1'), () => symSync.upsert('c:1', 'x'), () => symSync.purgeDraftsSync()]) assert.throws(fn, symRe);
    const symAsync = new ComposerDraftsStore({ filePath: link, debounceMs: 10 });
    t.after(() => symAsync.dispose({ flush: false }));
    for (const fn of [() => symAsync.loadAsync('c:1'), () => symAsync.upsertAsync('c:1', 'x'), () => symAsync.deleteAsync('c:1'), () => symAsync.clearAsync()]) await assert.rejects(fn, symRe);
    assert.equal(fs.existsSync(target), true);
  }
});

test('3. Store async: coalescing, cache hit, clientId+rev isolation, clearAsync/shutdown drain & Node 22 ref timer', async (t) => {
  const dir = makeTmpDir('agy-drafts-async-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, DRAFTS_STORE_FILENAME);
  const beforeExitBase = process.listenerCount('beforeExit');

  // Per-(scopeKey, clientId) monotonic rev isolation & 8-client FIFO eviction
  const revStore = new ComposerDraftsStore({ filePath: path.join(dir, 'rev.json') });
  assert.equal(revStore.upsert('c:x', 'win-a', 100, 10, 'win_a').ok, true);
  assert.deepEqual(revStore.upsert('c:x', 'old-a', 90, 5, 'win_a'), { ok: true, stale: true, scopeKey: 'c:x' });
  assert.deepEqual(revStore.delete('c:x', 5, 'win_a'), { ok: true, stale: true, scopeKey: 'c:x', deleted: false });
  assert.equal(revStore.upsert('c:x', 'win-b', 110, 1, 'win_b').stale, undefined);
  assert.equal(revStore.load('c:x').text, 'win-b');
  for (let i = 1; i <= 9; i++) assert.equal(revStore.upsert('c:fifo', `v-${i}`, 200 + i, 10, `c_${i}`).stale, undefined);
  assert.equal(revStore.upsert('c:fifo', 'stale-c2', 210, 5, 'c_2').stale, true);
  assert.equal(revStore.upsert('c:fifo', 'reborn-c1', 211, 1, 'c_1').stale, undefined);
  revStore.clear();
  assert.equal(revStore.upsert('c:x', 'post-clear', 300, 1, 'win_a').stale, undefined);

  // 50 rapid upsertAsync -> 1 disk commit + clean cache hit (0 readFile) + external reload
  const store = new ComposerDraftsStore({ filePath: file, debounceMs: 40 });
  t.after(() => store.dispose({ flush: false }));
  let commits = 0;
  const origCommit = store._commitAsync.bind(store);
  store._commitAsync = async (...args) => { commits += 1; return origCommit(...args); };
  for (let i = 1; i <= 50; i++) await store.upsertAsync('c:batch', `draft-${i}`, 1000 + i, i, 'cli_b');
  assert.equal(commits, 0);
  const waitP = store.waitForPersist();
  assert.equal(store._awaitingPersist, true, 'waitForPersist must mark awaitingPersist and keep flush timer refd');
  await waitP;
  assert.equal(commits, 1);
  assert.equal(store._awaitingPersist, false);

  let reads = 0;
  const origRead = fs.promises.readFile;
  fs.promises.readFile = async (...args) => { if (args[0] === file) reads += 1; return origRead.apply(fs.promises, args); };
  t.after(() => { fs.promises.readFile = origRead; });
  assert.equal((await store.loadAsync('c:batch')).text, 'draft-50');
  assert.equal(reads, 0, 'clean cache hit must issue 0 readFile');
  new ComposerDraftsStore({ filePath: file }).upsert('c:batch', 'external-longer-update', 9999);
  assert.equal((await store.loadAsync('c:batch')).text, 'external-longer-update');
  assert.equal(reads, 1);

  // Mid-flight flush overridden by clearAsync must not resurrect
  let slowStarted, releaseSlow;
  store._commitAsync = async (entries, keepKey, iterEpoch) => {
    if (entries['c:race']) { slowStarted?.(); await new Promise((r) => { releaseSlow = r; }); }
    return origCommit(entries, keepKey, iterEpoch);
  };
  await store.upsertAsync('c:race', 'zombie', 2000, 1, 'cli_r');
  const raceGate = new Promise((r) => { slowStarted = r; });
  const flushP = store.flush();
  await raceGate;
  const clearP = store.clearAsync();
  releaseSlow();
  await Promise.all([flushP, clearP]);
  store._commitAsync = origCommit;
  assert.equal((await new ComposerDraftsStore({ filePath: file }).loadAsync('c:race')).found, false);

  // clearAsync drains before shutdown disposes + 0 lingering timers / listeners
  const file2 = path.join(dir, 'drain.json');
  new ComposerDraftsStore({ filePath: file2 }).upsert('c:old', 'erase-me', 10);
  const sDrain = new ComposerDraftsStore({ filePath: file2, debounceMs: 400 });
  t.after(() => sDrain.dispose({ flush: false }));
  let clrEntered, clrRelease;
  const enteredP = new Promise((r) => { clrEntered = r; }), origDrainCommit = sDrain._commitAsync.bind(sDrain);
  sDrain._commitAsync = async (...a) => { clrEntered(); await new Promise((r) => { clrRelease = r; }); return origDrainCommit(...a); };
  const cp = sDrain.clearAsync(); await enteredP;
  const sp = sDrain.shutdown(); await flushMicrotasks();
  assert.equal(sDrain._disposed, false, 'shutdown must wait for active clearAsync');
  clrRelease();
  const [cr, sr] = await Promise.all([cp, sp]);
  assert.deepEqual(cr, { ok: true, count: 0 });
  assert.equal(sr.ok, true); assert.equal(sDrain._disposed, true); assert.equal(sDrain._flushTimer, null);
  assert.equal(new ComposerDraftsStore({ filePath: file2 }).load('c:old').found, false);

  // disableAndPurgeAsync waits for in-flight commit then unlinks cleanly
  const file3 = path.join(dir, 'purge.json'), sPurge = new ComposerDraftsStore({ filePath: file3, debounceMs: 10 });
  let pStart, pRel;
  const pGate = new Promise((r) => { pStart = r; }), origPCommit = sPurge._commitAsync.bind(sPurge);
  sPurge._commitAsync = async (...a) => { pStart(); await new Promise((r) => { pRel = r; }); return origPCommit(...a); };
  await sPurge.upsertAsync('c:p', 'in-flight', 1, 1, 'cliP');
  const pf = sPurge.flush(); await pGate;
  const pp = sPurge.disableAndPurgeAsync({ dispose: true });
  pRel(); await Promise.all([pf.catch(() => {}), pp]);
  assert.equal(fs.existsSync(file3), false);
  assert.equal((await sPurge.upsertAsync('c:after', 'denied')).ok, false);

  store.dispose();
  assert.equal(process.listenerCount('beforeExit'), beforeExitBase);
});

test('4. DOM plain-text extraction (0 innerText reflow), Lexical/multiline write & split-pane scope isolation', () => {
  const mkNode = (tag, childNodes = [], textContent = '') => ({
    nodeType: tag ? 1 : 3, tagName: tag ? tag.toUpperCase() : undefined, childNodes, textContent,
  });
  const mkText = (t) => mkNode(null, [], t);
  const noReflow = (ed) => Object.defineProperty(ed, 'innerText', { configurable: true, get() { throw new Error('FORCED_REFLOW'); } });

  // Multiline, nested span, Vietnamese Unicode, BR edges, and placeholder emptiness
  const vnEd = noReflow({
    tagName: 'DIV',
    childNodes: [
      mkNode('P', [mkNode('SPAN', [mkText('Xin chao, ')]), mkNode('SPAN', [mkText('Tieng Viet co dau')])]),
      mkNode('P', [mkNode('BR')]),
      mkNode('P', [mkNode('SPAN', [mkText('Dong 2')]), mkNode('BR'), mkNode('SPAN', [mkText('Dong 3')])]),
    ],
    textContent: 'flat',
  });
  assert.equal(domMod.readEditorPlainText(vnEd), 'Xin chao, Tieng Viet co dau\n\nDong 2\nDong 3');
  assert.equal(domMod.readEditorPlainText(noReflow({ tagName: 'DIV', childNodes: [mkNode('P', [mkText('a'), mkNode('BR')])] })), 'a\n');
  assert.equal(domMod.readEditorPlainText(noReflow({ tagName: 'DIV', childNodes: [mkNode('P', [mkText('a'), mkNode('BR'), mkText('b')])] })), 'a\nb');
  assert.equal(domMod.readEditorPlainText(noReflow({ tagName: 'DIV', childNodes: [mkNode('P', [mkText('a'), mkNode('BR')]), mkNode('P', [mkText('b')])] })), 'a\nb');
  assert.equal(domMod.isEmptyText(domMod.readEditorPlainText(noReflow({ tagName: 'DIV', childNodes: [mkNode('P', [mkNode('BR')])] }))), true);
  assert.equal(domMod.isEmptyText('  \u200B\u200C\u200D\u2060\uFEFF \n '), true);
  assert.equal(domMod.isEmptyText('\u200Ba\uFEFF'), false);

  // Lexical ClipboardEvent paste + body-origin blur + silent preventDefault execCommand fallback
  class FakeDT { constructor() { this.m = new Map(); } setData(k, v) { this.m.set(k, v); } getData(k) { return this.m.get(k) || ''; } }
  class FakeClipEv {
    constructor(type, init) { this.type = type; this.clipboardData = init?.clipboardData || null; this.defaultPrevented = false; }
    preventDefault() { this.defaultPrevented = true; }
  }
  const mkLex = (onPaste) => ({
    tagName: 'DIV', __lexicalTextContent: '', childNodes: [], firstChild: null, blurCount: 0,
    getAttribute: (k) => (k === 'data-lexical-editor' ? 'true' : null),
    focus() {}, blur() { this.blurCount += 1; },
    appendChild(n) { this.childNodes.push(n); this.firstChild = this.childNodes[0] || null; return n; },
    removeChild(n) { const i = this.childNodes.indexOf(n); if (i >= 0) this.childNodes.splice(i, 1); this.firstChild = this.childNodes[0] || null; return n; },
    dispatchEvent(ev) { if (ev.type === 'paste' && onPaste) onPaste(ev); return !ev.defaultPrevented; },
  });
  const fakeBody = { tagName: 'BODY' };
  const fakeWin = { DataTransfer: FakeDT, ClipboardEvent: FakeClipEv };
  let pasted = '';
  const lex1 = mkLex((ev) => { pasted = ev.clipboardData.getData('text/plain'); lex1.__lexicalTextContent = pasted; ev.preventDefault(); });
  const doc1 = {
    activeElement: fakeBody, body: fakeBody, documentElement: {},
    createRange: () => ({ selectNodeContents() {} }),
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    execCommand: () => { throw new Error('must not call execCommand when paste lands'); },
  };
  assert.equal(domMod.writeEditorPlainText(fakeWin, doc1, lex1, 'row 1\n\nrow 3'), true);
  assert.equal(pasted, 'row 1\n\nrow 3');
  assert.equal(lex1.blurCount, 1);

  const lexSilent = mkLex((ev) => { ev.preventDefault(); });
  const execCalls = [];
  const doc2 = {
    activeElement: lexSilent, body: fakeBody, documentElement: {},
    createRange: () => ({ selectNodeContents() {} }),
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    execCommand: (cmd, _ui, val) => { execCalls.push([cmd, val ?? '']); return true; },
  };
  assert.equal(domMod.writeEditorPlainText(fakeWin, doc2, lexSilent, 'a\n\nb'), true);
  assert.deepEqual(execCalls, [['insertText', 'a'], ['insertLineBreak', ''], ['insertLineBreak', ''], ['insertText', 'b']]);

  // Focus preservation when another element is active -> falls back to multiline <p>+<br> DOM (0 innerHTML)
  const otherEl = { focus() {} };
  const ceEd = mkLex(null);
  ceEd.focus = () => { throw new Error('must not steal focus'); };
  const doc3 = {
    activeElement: otherEl, body: fakeBody, documentElement: {},
    createElement: (tag) => ({ nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], appendChild(n) { this.childNodes.push(n); return n; } }),
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
    execCommand: () => { throw new Error('must not execCommand while other element focused'); },
  };
  delete ceEd.__lexicalTextContent;
  assert.equal(domMod.writeEditorPlainText({}, doc3, ceEd, 'p1\n\np3'), true);
  assert.equal(domMod.readEditorPlainText(ceEd), 'p1\n\np3');
  assert.equal(doc3.activeElement, otherEl);

  // Split-pane isolation: count > 1 resolves local cascadeId and never falls back to URL
  const pane = (cid) => ({ closest: () => null, getAttribute: (k) => (k === 'data-cascade-id' ? cid : null), querySelectorAll: () => [] });
  const p1 = pane('pane-1'), pEmpty = pane('');
  const ed1 = { closest: (s) => (s.includes('conversation-view') ? p1 : null), getAttribute: () => null };
  const ed2 = { closest: (s) => (s.includes('conversation-view') ? pEmpty : null), getAttribute: () => null };
  const winUrl = { location: { pathname: '/c/url-only', search: '', hash: '' } };
  assert.equal(domMod.resolveDraftScopeKey({}, winUrl, ed1, ed1, 2), 'c:pane-1');
  assert.equal(domMod.resolveDraftScopeKey({}, winUrl, ed2, ed2, 2), '');
  assert.equal(domMod.resolveDraftScopeKey({}, { location: { pathname: '/', search: '?project=ws-alpha', hash: '' } }, ed2, ed2, 1), 'home:ws-alpha');
});

test('5. Client: debounce, 0ms clear, echo suppression, submitIntent home->c guard & excluded panels', async () => {
  for (const excl of ['side-question-panel', 'subagent-tab-composer', 'role="dialog"']) {
    const exEnv = createFakeEnv({ excludedSel: excl });
    const exRt = client.createRuntime({ window: exEnv.win, document: exEnv.doc, call: exEnv.call, config: { composerDrafts: 'on' } });
    assert.equal(exEnv.actions.length, 0, `excluded ${excl} must not load`);
    exRt.destroy();
  }

  let now = 1000;
  const env = createFakeEnv({ pathname: '/c/main' });
  const rt = client.createRuntime({ window: env.win, document: env.doc, call: env.call, now: () => now, config: { composerDrafts: 'on' } });
  await flushMicrotasks();
  env.takeLoad('c:main').resolve({ ok: true, text: 'loaded draft', found: true });
  await flushMicrotasks();
  assert.equal(env.editor.value, 'loaded draft');

  // Post-load echo within 40ms suppressed; zero-width clear deletes immediately at 0ms
  now += 15; env.editor.dispatchEvent(fakeEvent('input', { target: env.editor })); await wait(270);
  assert.equal(env.actions.filter((a) => a.action === 'drafts-upsert').length, 0);
  env.typeInto('\u200B\uFEFF  ');
  assert.equal(env.actions.filter((a) => a.action === 'drafts-delete' && a.payload.scopeKey === 'c:main').length, 1);
  // Untouched empty box blur/pagehide never emits drafts-delete
  env.win.location.pathname = '/c/untouched'; rt.refreshTarget(); await flushMicrotasks();
  env.editor.dispatchEvent(fakeEvent('blur', { target: env.editor })); env.win.dispatchEvent('pagehide');
  assert.equal(env.actions.filter((a) => a.action === 'drafts-delete' && a.payload.scopeKey === 'c:untouched').length, 0);

  // submitIntent: confirmed home->c deletes home; rejected home Enter flushes instead of deleting
  const docKeyCap = [];
  const capEnv = createFakeEnv({ pathname: '/home', search: '?project=ws-home' });
  const capDoc = { ...capEnv.doc, addEventListener(t, fn, c) { capEnv.doc.addEventListener(t, fn, c); if (c && t === 'keydown') docKeyCap.push(fn); } };
  const rt2 = client.createRuntime({ window: capEnv.win, document: capDoc, call: capEnv.call, config: { composerDrafts: 'on' } });
  await flushMicrotasks();
  capEnv.takeLoad('home:ws-home')?.resolve({ ok: true, text: '', found: false });
  await flushMicrotasks();

  capEnv.typeInto('launch prompt');
  for (const fn of docKeyCap) fn(fakeEvent('keydown', { key: 'Enter', target: capEnv.editor }));
  capEnv.editor.value = ''; capEnv.win.location.pathname = '/c/new-conv'; capEnv.win.location.search = '';
  rt2.refreshTarget(); await flushMicrotasks();
  assert.equal(capEnv.actions.filter((a) => a.action === 'drafts-upsert' && a.payload.scopeKey === 'home:ws-home').length, 0);
  assert.equal(capEnv.actions.filter((a) => a.action === 'drafts-delete' && a.payload.scopeKey === 'home:ws-home').length, 1);

  // Rejected home send (editor stays non-empty) preserves home draft via flush on switch
  capEnv.win.location.pathname = '/home'; capEnv.win.location.search = '?project=ws-keep';
  rt2.refreshTarget(); await flushMicrotasks();
  capEnv.takeLoad('home:ws-keep')?.resolve({ ok: true, text: '', found: false }); await flushMicrotasks();
  capEnv.typeInto('keep on reject');
  for (const fn of docKeyCap) fn(fakeEvent('keydown', { key: 'Enter', target: capEnv.editor }));
  capEnv.win.location.pathname = '/c/other'; capEnv.win.location.search = '';
  rt2.refreshTarget(); await flushMicrotasks();
  assert.equal(capEnv.actions.some((a) => a.action === 'drafts-upsert' && a.payload.scopeKey === 'home:ws-keep' && a.payload.text === 'keep on reject'), true);
  assert.equal(capEnv.actions.some((a) => a.action === 'drafts-delete' && a.payload.scopeKey === 'home:ws-keep'), false);
  rt.destroy(); rt2.destroy();
});

test('6. Client race guards: delete-switch safety, serialized scopeQueues, 150ms retry & unified historyHook', async () => {
  // A) Sidebar DOM clear without user edit intent or expired >1500ms must NEVER delete draft
  {
    let now = 5000;
    const env = createFakeEnv({ pathname: '/c/sw-a' });
    const observed = [];
    env.win.MutationObserver = class { constructor(cb) { this.cb = cb; } observe(t, o) { observed.push({ t, o, i: this }); } disconnect() {} };
    const rt = client.createRuntime({ window: env.win, document: env.doc, call: env.call, now: () => now, config: { composerDrafts: 'on' } });
    await flushMicrotasks();
    env.takeLoad('c:sw-a')?.resolve({ ok: true, text: 'precious A', found: true });
    await flushMicrotasks();
    const edObs = observed.find((o) => o.t === env.editor);
    assert.deepEqual(edObs.o, { childList: true, subtree: true });
    env.editor.dispatchEvent(fakeEvent('keydown', { key: 'Escape', target: env.editor }));
    env.editor.value = '';
    edObs.i.cb([]);
    env.editor.dispatchEvent(fakeEvent('blur', { target: env.editor }));
    assert.equal(env.actions.filter((a) => a.action === 'drafts-delete').length, 0);

    // Expired intent (> 1500ms) still blocked; fresh Ctrl+Z deletes immediately
    env.editor.value = 'precious A';
    env.editor.dispatchEvent(fakeEvent('keydown', { key: 'a', target: env.editor }));
    now += 1600;
    env.editor.value = '';
    edObs.i.cb([]);
    assert.equal(env.actions.filter((a) => a.action === 'drafts-delete').length, 0);

    env.editor.value = 'precious A';
    env.editor.dispatchEvent(fakeEvent('keydown', { key: 'z', ctrlKey: true, target: env.editor }));
    env.editor.value = '';
    await flushMicrotasks();
    assert.equal(env.actions.filter((a) => a.action === 'drafts-delete').length, 1);
    rt.destroy();
  }

  // B) Serialized scopeQueues: session A->B->A slow delete prevents ghost resurrection + stale intermediate write skipped
  {
    const env = createFakeEnv({ pathname: '/c/sa' });
    const disk = new Map([['c:sa', 'ghost']]);
    const deferred = [];
    const rt = client.createRuntime({
      window: env.win, document: env.doc, config: { composerDrafts: 'on' },
      call: (action, payload) => {
        env.actions.push({ action, payload });
        if (action === 'drafts-load') return Promise.resolve({ ok: true, text: disk.get(payload.scopeKey) || '', found: disk.has(payload.scopeKey) });
        if (action === 'drafts-delete') return new Promise((r) => deferred.push(() => { disk.delete(payload.scopeKey); r({ ok: true, deleted: true }); }));
        if (action === 'drafts-upsert') disk.set(payload.scopeKey, payload.text);
        return Promise.resolve({ ok: true });
      },
    });
    await flushMicrotasks();
    assert.equal(env.editor.value, 'ghost');
    env.typeInto('');
    env.win.location.pathname = '/c/sb'; rt.refreshTarget(); await flushMicrotasks();
    env.win.location.pathname = '/c/sa'; rt.refreshTarget(); await flushMicrotasks();
    assert.equal(env.actions.filter((a) => a.action === 'drafts-load' && a.payload.scopeKey === 'c:sa').length, 1);
    deferred[0]();
    await flushMicrotasks(); await flushMicrotasks();
    assert.equal(env.editor.value, '', 'deleted draft must never resurrect on quick A->B->A switch');
    rt.destroy();
  }

  // C) URL-first pushState delete flush + 150ms single delete retry across inst.disposed + outer history wrapper preserved
  {
    const env = createFakeEnv({ pathname: '/c/url-old' });
    let outerHits = 0;
    const rt = client.createRuntime({ window: env.win, document: env.doc, call: env.call, config: { composerDrafts: 'on' } });
    const ch25Push = env.win.history.pushState;
    env.win.history.pushState = function outerWrap() { outerHits += 1; return ch25Push.apply(this, arguments); };
    await flushMicrotasks();
    env.takeLoad('c:url-old')?.resolve({ ok: true, text: 'del before push', found: true });
    await flushMicrotasks();

    env.editor.dispatchEvent(fakeEvent('keydown', { key: 'Backspace', target: env.editor }));
    env.editor.value = '';
    env.win.location.pathname = '/c/url-new';
    env.win.history.pushState({}, '', '/c/url-new');
    await flushMicrotasks();
    assert.equal(env.actions.filter((a) => a.action === 'drafts-delete' && a.payload.scopeKey === 'c:url-old').length, 1);
    assert.equal(env.actions.filter((a) => a.action === 'drafts-delete' && a.payload.scopeKey === 'c:url-new').length, 0);
    rt.destroy();
    env.win.history.pushState({}, '', '/c/after-destroy');
    assert.equal(outerHits, 2, 'destroy must preserve outer history.pushState wrapper');
  }

  // D) Failed drafts-delete retries once after 150ms even after inst.disposed
  {
    const env = createFakeEnv({ pathname: '/c/rdel-1' });
    let failFirst = true, rejFirst = null;
    const rt = client.createRuntime({
      window: env.win, document: env.doc, config: { composerDrafts: 'on' },
      call: (action, payload) => {
        env.actions.push({ action, payload });
        if (action === 'drafts-load') return Promise.resolve({ ok: true, text: 'seed', found: true });
        if (action === 'drafts-delete' && failFirst) { failFirst = false; return new Promise((_r, rej) => { rejFirst = rej; }); }
        return Promise.resolve({ ok: true, deleted: true });
      },
    });
    await flushMicrotasks();
    env.typeInto('');
    env.win.location.pathname = '/c/rdel-2'; rt.refreshTarget();
    rejFirst(new Error('transient_io'));
    await flushMicrotasks();
    await wait(190);
    const dels = env.actions.filter((a) => a.action === 'drafts-delete' && a.payload.scopeKey === 'c:rdel-1');
    assert.equal(dels.length, 2);
    assert.equal(dels[1].payload.rev, dels[0].payload.rev);
    assert.equal(dels[1].payload.clientId, dels[0].payload.clientId);
    rt.destroy();
  }
});

test('7. RPC binding sanitization: trust guard, disabled/stopped, safe JSON eval, clientId+rev & EIO propagation', async (t) => {
  const dir = makeTmpDir('agy-drafts-rpc-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new ComposerDraftsStore({ filePath: path.join(dir, DRAFTS_STORE_FILENAME), debounceMs: 20 });
  t.after(() => store.dispose({ flush: false }));
  const evals = [];
  const helpers = {
    isTrustedHostContext: (_e, _c, _d, opts) => !opts?.stopped,
    sendFireAndForgetEval: async (_s, expr) => { evals.push(expr); },
  };
  let enabled = true;
  const rpc = {
    getCdp: () => ({ readConfig: () => ({ composerDrafts: enabled ? 'on' : 'off' }), shouldEnableComposerDrafts: (c) => c.composerDrafts === 'on' }),
    channelOrchestrator: { getComposerDraftsStore: () => store, ensureComposerDraftsStore: () => store, isRunning: () => true },
  };
  const entry = { session: {}, contextFrames: new Map(), sidebarDocument: 1 };

  // Safe JSON escaping against </script> breakout
  assert.equal((await handleComposerDraftsBinding(rpc, entry, JSON.stringify({ id: 7, action: 'drafts-upsert', payload: { scopeKey: 'c:1', text: '</script><b>x</b>', rev: 1, clientId: 'cid_A' } }), undefined, helpers)).ok, true);
  assert.equal(evals.length, 1); assert.ok(evals[0].includes('__agPrismComposerDraftsResolve(7')); assert.equal(evals[0].includes('</script>'), false);
  // % in URL-encoded scopeKey + invalid clientId sanitization
  assert.equal((await handleComposerDraftsBinding(rpc, entry, JSON.stringify({ id: 8, action: 'drafts-upsert', payload: { scopeKey: 'home:proj%20alpha', text: 'pct', rev: 2, clientId: 'bad space!' } }), undefined, helpers)).ok, true);
  assert.equal((await handleComposerDraftsBinding(rpc, entry, JSON.stringify({ id: 9, action: 'drafts-upsert', payload: { scopeKey: 'home:proj%20alpha', text: 'old', rev: 1, clientId: 'bad space!' } }), undefined, helpers)).stale, true);

  // Unknown action, oversized payload, disabled, untrusted & stopped guards
  assert.equal((await handleComposerDraftsBinding(rpc, entry, JSON.stringify({ id: 10, action: 'drafts-hack' }), undefined, helpers)).ok, false);
  const evalsBeforeDrop = evals.length;
  for (const [p, r, h] of [
    ['x'.repeat(COMPOSER_DRAFTS_MAX_PAYLOAD + 16), rpc, helpers],
    ['{not-json', rpc, helpers],
    [JSON.stringify({ id: 11, action: 'drafts-load', payload: { scopeKey: 'c:1' } }), rpc, { ...helpers, isTrustedHostContext: () => false }],
    [JSON.stringify({ id: 12, action: 'drafts-load', payload: { scopeKey: 'c:1' } }), { ...rpc, channelOrchestrator: { ...rpc.channelOrchestrator, services: { _composerDraftsStopped: true } } }, helpers],
  ]) await handleComposerDraftsBinding(r, entry, p, undefined, h);
  assert.equal(evals.length, evalsBeforeDrop, 'invalid/untrusted/stopped calls emit 0 replies');

  enabled = false;
  assert.deepEqual(
    await handleComposerDraftsBinding(rpc, entry, JSON.stringify({ id: 13, action: 'drafts-load', payload: { scopeKey: 'c:1' } }), undefined, helpers),
    { ok: false, error: 'composer_drafts_disabled' }
  );

  // Disk write failure rejects coalesced RPCs while preserving dirty delta for retry
  enabled = true;
  const errFile = path.join(dir, 'eio.json'), errStore = new ComposerDraftsStore({ filePath: errFile, debounceMs: 20 });
  t.after(() => errStore.dispose({ flush: false }));
  const origCommit = errStore._commitAsync.bind(errStore); let failIo = true;
  errStore._commitAsync = async (...a) => { if (failIo) throw new Error('EIO: token=sk-secret-1234567890'); return origCommit(...a); };
  const errRpc = { ...rpc, channelOrchestrator: { getComposerDraftsStore: () => errStore, isRunning: () => true } };
  const [e1, e2] = await Promise.all([
    handleComposerDraftsBinding(errRpc, entry, JSON.stringify({ id: 21, action: 'drafts-upsert', payload: { scopeKey: 'c:e1', text: 'v1', rev: 1, clientId: 'cA' } }), undefined, helpers),
    handleComposerDraftsBinding(errRpc, entry, JSON.stringify({ id: 22, action: 'drafts-upsert', payload: { scopeKey: 'c:e2', text: 'v2', rev: 1, clientId: 'cA' } }), undefined, helpers),
  ]);
  assert.equal(e1.ok, false); assert.equal(e2.ok, false); assert.match(String(e1.error), /EIO/);
  assert.equal(String(e1.error).includes('sk-secret-1234567890'), false, 'RPC error must be secret-sanitized');
  failIo = false;
  assert.equal((await handleComposerDraftsBinding(errRpc, entry, JSON.stringify({ id: 23, action: 'drafts-upsert', payload: { scopeKey: 'c:e3', text: 'v3', rev: 1, clientId: 'cA' } }), undefined, helpers)).ok, true);
  assert.equal(new ComposerDraftsStore({ filePath: errFile }).load('c:e1').text, 'v1');
  assert.equal(new ComposerDraftsStore({ filePath: errFile }).load('c:e3').text, 'v3');
});

test('8. #478: fail-closed reads preserve unreadable data and merge pending changes on recovery', async (t) => {
  const dir = makeTmpDir('agy-draft-read-'), fp = path.join(dir, DRAFTS_STORE_FILENAME);
  const s = new ComposerDraftsStore({ filePath: fp });
  t.after(() => { s.dispose({ flush: false }); fs.rmSync(dir, { recursive: true, force: true }); });
  s.upsert('c:a', 'old');
  const orig = fs.readFileSync(fp, 'utf8');
  await s.upsertAsync('c:b', 'new');
  const rf = fs.promises.readFile;
  const mock = t.mock.method(fs.promises, 'readFile', async (p, ...a) => (p === fp ? Promise.reject(new Error('EIO')) : rf(p, ...a)));
  await assert.rejects(s.flush(), /EIO/);
  mock.mock.restore();
  assert.equal(fs.readFileSync(fp, 'utf8'), orig);
  await s.flush();
  assert.equal(readRaw(fp).entries['c:a'].text, 'old');
  assert.equal(readRaw(fp).entries['c:b'].text, 'new');
  for (const bad of ['{', '{}', '{"entries":[]}', '{"version":2,"entries":{}}']) {
    fs.writeFileSync(fp, bad);
    assert.throws(() => s.upsert('c:c', 'other'));
    await assert.rejects(new ComposerDraftsStore({ filePath: fp }).upsertAsync('c:c', 'other'));
    assert.equal(fs.readFileSync(fp, 'utf8'), bad);
  }
});
