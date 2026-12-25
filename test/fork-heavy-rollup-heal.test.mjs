import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import {
  resolveHeavyTrajectoryRollupRecord,
  resolveLocalTranscriptRollupRecord,
} from '../src/daemon/telemetry-rollup-helpers.mjs';
import { fetchUsageRollupBatch } from '../src/daemon/telemetry-service.mjs';
import { HEAVY_TRAJECTORY_DB_BYTES } from '../src/daemon/telemetry-scope.mjs';
import { putUsageDiskCache } from '../src/daemon/telemetry-cache.mjs';
import { MetricsStore } from '../vendor/pulse-dashboard/sidecars/panel/store.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const usageCore = require(path.join(ROOT, 'usage-core.js'));
const skinDep = require(path.join(ROOT, 'vendor', 'pulse-dashboard', 'capsule-skin.js'));
const speedCardDep = require(path.join(ROOT, 'vendor', 'pulse-dashboard', 'telemetry-speed-card.js'));
const sqDep = speedCardDep?.sideQuestionCid;

const FORK_ID = '55555555-aaaa-4555-8555-555555555555';
const PARENT_ID = '44444444-aaaa-4444-8444-444444444444';

function writeForkTranscript(homeDir, cid, lines) {
  const dir = path.join(homeDir, '.gemini', 'antigravity', 'brain', cid, '.system_generated', 'logs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'transcript.jsonl'), lines.join('\n') + '\n', 'utf8');
}

function makeTelWithCache(homeDir) {
  const scopeMap = new Map();
  return {
    scopeMap,
    tel: {
      _rootDir: ROOT,
      _localConversationHomeDir: homeDir,
      _disableHeavyDiskStat: true,
      _usageDiskCache: new Map([['local', scopeMap]]),
      _backendSummariesCache: new Map(),
      _heavyTrajectoryIds: new Set(),
      discoverLocalAppConversations: async () => ({ conversations: [] }),
    },
  };
}

function makeRichNode(tagName = 'DIV') {
  const attrs = new Map();
  const styles = new Map();
  const stylePrio = new Map();
  const classes = new Set();
  const children = [];
  const listeners = new Map();
  const styleObj = {
    setProperty(k, v, p = '') { styles.set(String(k), String(v)); stylePrio.set(String(k), String(p || '')); },
    getPropertyValue(k) { return styles.get(String(k)) || ''; },
    getPropertyPriority(k) { return stylePrio.get(String(k)) || ''; },
    removeProperty(k) { styles.delete(String(k)); stylePrio.delete(String(k)); },
  };
  const matchSimple = (el, sel) => {
    let s = String(sel || '').trim();
    if (!s) return false;
    if (s.includes(',')) return s.split(',').some((p) => matchSimple(el, p));
    if (/\s+/.test(s)) {
      const parts = s.split(/\s+/);
      if (!matchSimple(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        let ok = false;
        while (cur) {
          if (matchSimple(cur, parts[i])) { ok = true; cur = cur.parentElement; break; }
          cur = cur.parentElement;
        }
        if (!ok) return false;
      }
      return true;
    }
    const attrRe = /\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
    const attrChecks = [...s.matchAll(attrRe)];
    s = s.replace(attrRe, '');
    const idChecks = [...s.matchAll(/#([a-zA-Z0-9_-]+)/g)];
    s = s.replace(/#[a-zA-Z0-9_-]+/g, '');
    const clsChecks = [...s.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    s = s.replace(/\.[a-zA-Z0-9_-]+/g, '').trim();
    if (s && s !== '*' && el.tagName !== s.toUpperCase()) return false;
    for (const [, id] of idChecks) if (el.id !== id) return false;
    for (const [, cls] of clsChecks) if (!el.classList.contains(cls)) return false;
    for (const [, k, v] of attrChecks) {
      if (!el.hasAttribute(k)) return false;
      if (v !== undefined && el.getAttribute(k) !== v) return false;
    }
    return true;
  };
  const node = {
    nodeType: 1,
    tagName: String(tagName || 'DIV').toUpperCase(),
    nodeName: String(tagName || 'DIV').toUpperCase(),
    children,
    childNodes: children,
    parentNode: null,
    parentElement: null,
    isConnected: true,
    hidden: false,
    textContent: '',
    shadowRoot: null,
    style: styleObj,
    get id() { return attrs.get('id') || ''; },
    set id(v) { if (v) attrs.set('id', String(v)); else attrs.delete('id'); },
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
    classList: {
      add(...cs) { for (const c of cs) if (c) classes.add(String(c)); },
      remove(...cs) { for (const c of cs) classes.delete(String(c)); },
      contains(c) { return classes.has(String(c)); },
      toggle(c, on) { const next = on === undefined ? !classes.has(c) : !!on; next ? classes.add(c) : classes.delete(c); },
    },
    setAttribute(k, v) { const ks = String(k); attrs.set(ks, String(v)); if (ks === 'hidden') node.hidden = true; },
    getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
    hasAttribute(k) { const ks = String(k); return ks === 'hidden' ? (node.hidden || attrs.has('hidden')) : attrs.has(ks); },
    removeAttribute(k) { const ks = String(k); attrs.delete(ks); if (ks === 'hidden') node.hidden = false; },
    appendChild(ch) {
      if (!ch) return ch;
      if (ch.parentNode?.children) {
        const idx = ch.parentNode.children.indexOf(ch);
        if (idx >= 0) ch.parentNode.children.splice(idx, 1);
      }
      ch.parentNode = node;
      ch.parentElement = node.nodeType === 1 ? node : null;
      ch.isConnected = node.isConnected;
      children.push(ch);
      return ch;
    },
    insertBefore(ch, ref) {
      const idx = children.indexOf(ref);
      if (idx < 0) return node.appendChild(ch);
      ch.parentNode = node;
      ch.parentElement = node.nodeType === 1 ? node : null;
      ch.isConnected = node.isConnected;
      children.splice(idx, 0, ch);
      return ch;
    },
    removeChild(ch) {
      const idx = children.indexOf(ch);
      if (idx >= 0) children.splice(idx, 1);
      if (ch) { ch.parentNode = null; ch.parentElement = null; ch.isConnected = false; }
      return ch;
    },
    remove() {
      if (node.parentNode?.removeChild) node.parentNode.removeChild(node);
      else { node.parentNode = null; node.parentElement = null; node.isConnected = false; }
    },
    contains(other) {
      if (other === node) return true;
      return children.some((c) => c === other || c.contains?.(other));
    },
    matches(sel) { return matchSimple(node, sel); },
    closest(sel) {
      let cur = node;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel)) out.push(c);
          walk(c);
        }
      };
      walk(node);
      return out;
    },
    querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
    getElementById(id) { return node.querySelector(`#${id}`); },
    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
    removeEventListener(t, fn) {
      const arr = listeners.get(t);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const list = [...(listeners.get(ev.type) || [])];
      for (const fn of list) fn(ev);
    },
    getBoundingClientRect() { return { left: 0, top: 0, width: 720, height: 120, right: 720, bottom: 120 }; },
    attachShadow(init) {
      const sr = makeRichNode('#shadow-root');
      sr.nodeType = 11;
      sr.mode = init?.mode || 'open';
      sr.host = node;
      node.shadowRoot = sr;
      return sr;
    },
  };
  return node;
}

test('#510: heavy fork (trajectoryType=22) prefers transcript.jsonl even when GM RPC returns parent history, and stamps forkSliced:1', async (t) => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-fork-510-'));
  t.after(() => fs.rmSync(tmpHome, { recursive: true, force: true }));

  const ts = '2026-12-22T10:15:00.000Z';
  const baseSec = Math.floor(Date.parse(ts) / 1000);
  writeForkTranscript(tmpHome, FORK_ID, [
    JSON.stringify({
      step_index: 17080,
      created_at: ts,
      model: 'gemini-4-hydrogen-high',
      input_tokens: 15_000_000,
      output_tokens: 700_000,
    }),
  ]);

  const { tel, scopeMap } = makeTelWithCache(tmpHome);
  scopeMap.set(FORK_ID, {
    stepCount: 17184,
    lastModifiedSec: baseSec,
    dbSize: 308 * 1024 * 1024,
    dbMtimeSec: baseSec,
    record: {
      cascadeId: FORK_ID,
      stepCount: 17184,
      lastModifiedSec: baseSec,
      calls: 5104,
      days: { '2026-12-22': { calls: 5104, input: 1_560_000_000, output: 390_000, cacheRead: 0, cacheWrite: 0, total: 1_560_390_000, hours: { 10: 5104 }, models: {} } },
    },
  });

  const heavyRes = await resolveHeavyTrajectoryRollupRecord({
    id: FORK_ID,
    client: {
      call: async (method) => {
        if (method === 'PeekContextState') return { stepCount: 17184 };
        if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
          return {
            numTotalSteps: 17184,
            numTotalGeneratorMetadata: 1,
            trajectory: {
              generatorMetadata: [{
                stepIndices: [1],
                chatModel: { model: 'gemini-4-carbon-high', usage: { inputTokens: 1_560_000_000, outputTokens: 390_000 } },
              }],
            },
          };
        }
        return {};
      },
    },
    usageCore,
    diskHit: scopeMap.get(FORK_ID),
    sanitizeUsageRecord: (_id, r) => r,
    summaryStub: { stepCount: 17184 },
    stepCount: 17184,
    isForkConv: true,
    effSubagent: false,
    effParentId: PARENT_ID,
    workspace: 'demo',
    diskMeta: { dbSize: HEAVY_TRAJECTORY_DB_BYTES + 1024, dbMtimeSec: baseSec },
    tel,
    scopeKey: 'local',
    lastModifiedSec: baseSec,
    allowDiskCache: true,
    writeMeta: { dbSize: HEAVY_TRAJECTORY_DB_BYTES + 1024, dbMtimeSec: baseSec, wsResolved: 1 },
    putUsageDiskCache,
    homeDir: tmpHome,
  });

  assert.equal(heavyRes.mode, 'full');
  assert.equal(heavyRes.heavyCircuitOpen, true);
  assert.equal(heavyRes.subagent, false);
  assert.equal(heavyRes.record.forkSliced, 1);
  assert.equal(heavyRes.record.calls, 1);
  assert.equal(heavyRes.record.days['2026-12-22'].total, 15_700_000);
  const cached = scopeMap.get(FORK_ID);
  assert.equal(cached?.forkSliced, 1);
  assert.equal(cached?.record?.days['2026-12-22'].total, 15_700_000);
});

test('#510: fork with effForkBase <= 0 and no transcript.jsonl never stamps forkSliced:1 or caches unsliced parent history', async (t) => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-fork-noslice-'));
  t.after(() => fs.rmSync(tmpHome, { recursive: true, force: true }));

  const baseSec = Math.floor(Date.parse('2026-12-22T10:15:00.000Z') / 1000);
  const { tel, scopeMap } = makeTelWithCache(tmpHome);
  tel.ensureLsClient = async () => ({
    server: { mode: 'ls-rpc', scopeKey: 'local' },
    call: async (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            [FORK_ID]: { stepCount: 17184, trajectoryType: 22, lastModifiedTime: { seconds: String(baseSec) } },
          },
        };
      }
      if (method === 'GetCascadeTrajectory') {
        return {
          numTotalSteps: 17184,
          trajectory: {
            cascadeId: FORK_ID,
            trajectoryType: 22,
            steps: [],
            generatorMetadata: [{
              stepIndices: [1],
              chatModel: { model: 'gemini-4-carbon-high', usage: { inputTokens: 1_560_000_000, outputTokens: 0 } },
            }],
          },
        };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        return {
          numTotalSteps: 17184,
          numTotalGeneratorMetadata: 1,
          generatorMetadata: [{
            stepIndices: [1],
            chatModel: { model: 'gemini-4-carbon-high', usage: { inputTokens: 1_560_000_000, outputTokens: 0 } },
          }],
        };
      }
      return {};
    },
  });

  const batch = await fetchUsageRollupBatch(
    tel,
    [{ id: FORK_ID, stepCount: 17184, lastModifiedSec: baseSec, trajectoryType: 22 }],
    { scopeKey: 'local' }
  );
  assert.equal(batch.records[0].mode, 'error');
  assert.equal(batch.records[0].error, 'fork_slice_unavailable');
  assert.equal(scopeMap.has(FORK_ID), false, 'Unsliced parent history must NOT be written into disk cache');

  const blocked = await resolveLocalTranscriptRollupRecord({
    tel, id: FORK_ID, isForkConv: true, scopeKey: 'local',
  });
  assert.equal(blocked, null);
});

test('#510: Home Studio hasUsageUpgrade allows smaller forkSliced:1 record to overwrite polluted 1.6B archived cache', async () => {
  const hsSrc = fs.readFileSync(path.join(ROOT, 'home-studio-panel.js'), 'utf8');
  const storageSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'home-studio-storage.js'), 'utf8');
  const lsMap = new Map();
  const dirtyRec = {
    cascadeId: FORK_ID,
    stepCount: 17184,
    lastModifiedSec: 1766398500,
    calls: 5104,
    archived: true,
    subagent: false,
    days: { '2026-12-22': { calls: 5104, input: 1_560_000_000, output: 390_000, cacheRead: 0, cacheWrite: 0, total: 1_560_390_000, hours: { 10: 5104 }, models: {} } },
  };
  lsMap.set('ag-prism:trajRollup.v1', JSON.stringify({ [FORK_ID]: dirtyRec }));

  const healedRec = {
    cascadeId: FORK_ID,
    stepCount: 105,
    lastModifiedSec: 1766398500,
    calls: 34,
    archived: true,
    subagent: false,
    forkSliced: 1,
    days: { '2026-12-22': { calls: 34, input: 15_000_000, output: 700_000, cacheRead: 0, cacheWrite: 0, total: 15_700_000, hours: { 10: 34 }, models: {} } },
  };

  let bridgeCalls = 0;
  const fakeLs = {
    getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: (k) => lsMap.delete(k),
  };
  const win = {
    location: { href: 'http://localhost/' },
    __agPrismUsageBridge: {
      isOnline: () => true,
      listSummaries: async () => {
        bridgeCalls += 1;
        if (bridgeCalls === 1) {
          return { ok: true, scopeKey: 'local', summaries: [], records: [{ id: FORK_ID, archived: true, record: healedRec }] };
        }
        return {
          ok: true, scopeKey: 'local', summaries: [],
          records: [{ id: FORK_ID, archived: true, record: { ...healedRec, calls: 1, days: { '2026-12-22': { calls: 1, input: 100, output: 0, cacheRead: 0, cacheWrite: 0, total: 100, hours: { 10: 1 }, models: {} } } } }],
        };
      },
    },
  };
  const doc = {
    title: 'Antigravity',
    documentElement: { setAttribute() {}, getAttribute: () => null, removeAttribute() {} },
    querySelector: () => null,
    head: null,
    body: null,
  };
  const sb = {
    window: win, document: doc, localStorage: fakeLs, globalThis: win,
    Date, Math, Number, String, Boolean, Object, Array, Map, Set, WeakMap, Promise, JSON, RegExp, Error,
    setTimeout, clearTimeout, console,
  };
  win.window = win;
  win.globalThis = win;
  win.document = doc;
  win.localStorage = fakeLs;
  vm.createContext(sb);
  vm.runInContext(storageSrc, sb, { filename: 'home-studio-storage.js' });
  vm.runInContext(hsSrc, sb, { filename: 'home-studio-panel.js' });

  const OTHER_ID = '66666666-aaaa-4666-8666-666666666666';
  const ctl = win.__agPrismHomeStudioPanel.createHomeStudioPanelController({
    usageCore,
    getHomeLayout: () => 'studio',
    getLang: () => 'en',
    uiText: () => ({}),
    getDisplayName: () => '',
    ensureHooks: () => ({ store: { getState: () => ({ trajectorySummaries: { summaries: { [OTHER_ID]: { stepCount: 1, lastModifiedSec: 1766398500 } } } }) } }),
    canMountRealCanvas: () => false,
    setAttrIfChanged: () => {},
    runGuardedMut: (fn) => fn(),
  });
  await ctl.refreshUsageRollup(true);
  const afterHeal = JSON.parse(lsMap.get('ag-prism:trajRollup.v1'));
  assert.equal(afterHeal[FORK_ID].forkSliced, 1);
  assert.equal(afterHeal[FORK_ID].days['2026-12-22'].total, 15_700_000, 'Healed smaller forkSliced:1 record must overwrite dirty 1.6B cache');
  assert.equal(afterHeal[FORK_ID].calls, 34);

  await ctl.refreshUsageRollup(true);
  const afterSecond = JSON.parse(lsMap.get('ag-prism:trajRollup.v1'));
  assert.equal(afterSecond[FORK_ID].days['2026-12-22'].total, 15_700_000, 'Monotonic guard must stay intact once both records have forkSliced:1');
});

test('#510: renderer-proxy fork with _forkSliced !== true and allGms.length > 0 avoids allGms TDZ and skips unsliced disk cache', async (t) => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-fork-tdz-'));
  t.after(() => fs.rmSync(tmpHome, { recursive: true, force: true }));

  const ts = '2026-12-22T10:20:00.000Z';
  const baseSec = Math.floor(Date.parse(ts) / 1000);
  const { tel, scopeMap } = makeTelWithCache(tmpHome);
  tel.ensureLsClient = async () => ({
    server: { mode: 'renderer-proxy', scopeKey: 'local' },
    call: async (method) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            [FORK_ID]: { stepCount: 120, trajectoryType: 22, lastModifiedTime: { seconds: String(baseSec) } },
          },
        };
      }
      return {};
    },
    trajectory: async () => ({
      numTotalSteps: 120,
      numTotalGeneratorMetadata: 1,
      trajectory: {
        cascadeId: FORK_ID,
        trajectoryType: 22,
        _forkSliced: false,
        steps: [{ metadata: { createdAt: ts, completedAt: ts } }],
        generatorMetadata: [{
          stepIndices: [1],
          chatModel: { model: 'gemini-4-carbon-high', usage: { inputTokens: 1_560_000_000, outputTokens: 0 } },
        }],
      },
    }),
  });

  const batch = await fetchUsageRollupBatch(
    tel,
    [{ id: FORK_ID, stepCount: 120, lastModifiedSec: baseSec, trajectoryType: 22 }],
    { scopeKey: 'local' }
  );
  assert.equal(batch.records[0].mode, 'full');
  assert.equal(batch.records[0].record.forkSliced, undefined, 'Unsliced renderer-proxy fork must not stamp forkSliced:1');
  assert.equal(scopeMap.has(FORK_ID), false, 'Unsliced renderer-proxy fork must not persist parent history into disk cache');
});

test('#510: MetricsStore cold-start empty_quota_groups uses short [1500, 4000, 10000, 30000]ms backoff and recovers promptly', async (t) => {
  let fakeNow = Date.parse('2026-12-25T00:00:00Z');
  const origNow = Date.now;
  Date.now = () => fakeNow;
  t.after(() => { Date.now = origNow; });

  let pollCount = 0;
  const store = new MetricsStore({
    async discover() { return { pid: 1, mode: 'renderer-proxy' }; },
    async call() {
      pollCount += 1;
      if (pollCount <= 2) {
        return { userStatus: { email: 'cold@example.com', cascadeModelConfigData: { clientModelConfigs: [] } } };
      }
      return {
        userStatus: {
          email: 'cold@example.com',
          cascadeModelConfigData: {
            clientModelConfigs: [{ label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.9, resetTime: new Date(fakeNow + 3600000).toISOString() } }],
          },
        },
      };
    },
  }, { background: null, transcripts: null });
  t.after(() => store.dispose());

  // 1st empty poll -> backoff 1500ms
  await store.refreshQuota(false);
  assert.equal(pollCount, 1);
  assert.equal(store.quotaDegraded, true);
  assert.equal(store.quotaStaleReason, 'empty_quota_groups');
  assert.equal(store.quotaDegradedRetryAfter - fakeNow, 1500);

  // Within 1500ms window -> cached degraded, no RPC
  fakeNow += 1000;
  await store.refreshQuota(false);
  assert.equal(pollCount, 1);

  // At +1500ms -> 2nd empty poll -> backoff 4000ms
  fakeNow += 501;
  await store.refreshQuota(false);
  assert.equal(pollCount, 2);
  assert.equal(store.quotaDegradedRetryAfter - fakeNow, 4000);

  // At +4000ms -> recovers cleanly with live groups
  fakeNow += 4001;
  await store.refreshQuota(false);
  assert.equal(pollCount, 3);
  assert.equal(store.quotaDegraded, false);
  assert.equal(store.quotaStaleReason, null);
  assert.equal(store.quota.length, 1);
});

test('#511/#512 + 553f8f13: inline-fallback hover bridge relatedTarget guard, data-pv-open z-index 9999, Home cold-start retry & holiday/banked-reset click-to-refresh', async () => {
  const inlineSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'pulse-dashboard', 'inline-fallback.js'), 'utf8');
  const CID = '11111111-2222-4333-8444-555555555555';
  let fakeNow = 10_000;
  let nextTimerId = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, ms = 0) => {
    const id = nextTimerId++;
    timers.set(id, { fn, due: fakeNow + Math.max(0, Number(ms) || 0) });
    return id;
  };
  const fakeClearTimeout = (id) => { timers.delete(id); };
  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };
  const advance = async (deltaMs) => {
    await flushMicrotasks();
    const target = fakeNow + deltaMs;
    while (true) {
      let earliest = null;
      for (const [id, tm] of timers) {
        if (tm.due <= target && (!earliest || tm.due < earliest.tm.due)) earliest = { id, tm };
      }
      if (!earliest) break;
      fakeNow = earliest.tm.due;
      timers.delete(earliest.id);
      earliest.tm.fn();
      await flushMicrotasks();
    }
    fakeNow = target;
    await flushMicrotasks();
  };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [fakeNow])); }
    static now() { return fakeNow; }
  }

  const sandbox = {
    Date: FakeDate, Math, Map, WeakMap, Set, Promise, Object, Array, Number, String, Boolean, RegExp, JSON,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    __agPrismCapsuleSkin: skinDep,
    __agCsTelemetrySpeedCard: speedCardDep,
    __agCsSideQuestionCid: sqDep,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(inlineSrc, sandbox);
  const { createTelemetryController } = sandbox.__agPrismTelemetry;

  const makeHarness = ({ home = false, groupsProvider = null } = {}) => {
    const html = makeRichNode('HTML');
    const head = makeRichNode('HEAD');
    const body = makeRichNode('BODY');
    html.appendChild(head);
    html.appendChild(body);
    const docListeners = new Map();
    const winListeners = new Map();
    const addL = (m, t, fn, cap) => { const k = `${t}:${!!cap}`; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(fn); };
    const rmL = (m, t, fn, cap) => { m.get(`${t}:${!!cap}`)?.delete(fn); };
    const doc = {
      documentElement: html,
      head,
      body,
      hidden: false,
      createElement: (tag) => makeRichNode(tag),
      createElementNS: (_ns, tag) => makeRichNode(tag),
      querySelector: (s) => html.querySelector(s),
      querySelectorAll: (s) => html.querySelectorAll(s),
      getElementById: (id) => html.getElementById(id),
      addEventListener: (t, fn, cap) => addL(docListeners, t, fn, cap),
      removeEventListener: (t, fn, cap) => rmL(docListeners, t, fn, cap),
      dispatchClick(target) {
        for (const fn of [...(winListeners.get('click:true') || [])]) fn({ type: 'click', target });
        for (const cap of [true, false]) {
          for (const fn of [...(docListeners.get(`click:${cap}`) || [])]) fn({ type: 'click', target });
        }
        for (const fn of [...(winListeners.get('click:false') || [])]) fn({ type: 'click', target });
      },
    };
    const calls = [];
    const win = {
      document: doc,
      location: { pathname: home ? '/' : `/c/${CID}`, href: home ? 'http://127.0.0.1/' : `http://127.0.0.1/c/${CID}` },
      addEventListener: (t, fn, cap) => addL(winListeners, t, fn, cap),
      removeEventListener: (t, fn, cap) => rmL(winListeners, t, fn, cap),
      __agPrismCapsuleSkin: skinDep,
      __agCsTelemetrySpeedCard: speedCardDep,
      __agCsSideQuestionCid: sqDep,
      __agPrismMetricsCall: (raw) => {
        const parsed = JSON.parse(raw);
        calls.push({ at: fakeNow, input: parsed.input });
        queueMicrotask(() => {
          const groups = groupsProvider ? groupsProvider(calls.length) : [{ id: 'g', label: 'Gemini', available: true, windows: { '5h': { remainingPct: 100 } } }];
          win.__agPrismMetricsResolve?.(parsed.id, {
            connection: 'live',
            quotaContext: 'local:user@example.test',
            groups,
            speed: home ? null : { conversationId: CID, model: 'Gemini 4', context: { usedTokens: 12000, maxTokens: 512000, sampledAt: fakeNow } },
          });
        });
      },
    };
    if (home) {
      const homeEl = doc.createElement('div');
      homeEl.className = 'agy-home';
      body.appendChild(homeEl);
    } else {
      const cv = doc.createElement('div');
      cv.setAttribute('data-testid', 'conversation-view');
      cv.setAttribute('data-cascade-id', CID);
      const box = doc.createElement('div');
      box.setAttribute('data-testid', 'agent-input-box');
      const footer = doc.createElement('div');
      footer.className = 'agy-composer-footer';
      footer.appendChild(doc.createElement('div'));
      footer.appendChild(doc.createElement('div'));
      box.appendChild(footer);
      cv.appendChild(box);
      body.appendChild(cv);
    }
    const ctl = createTelemetryController({ window: win, document: doc });
    ctl.sync({ telemetryModule: 'on', __fallbackDelayMs: 0 });
    return { doc, body, win, ctl, calls, docListeners, winListeners };
  };

  // A) #511 + #512: hover open sets data-pv-open="1" & z-index:9999!important; leaving chip into host/open card keeps card open; leaving outside closes cleanly
  const conv = makeHarness({ home: false });
  await advance(10);
  const host = conv.body.querySelector('#ag-prism-pulse-bar');
  assert.ok(host && host.shadowRoot, 'Telemetry host bar must mount');
  const ctxChip = host.shadowRoot.querySelector('button[data-card="context"]');
  const ctxCard = host.shadowRoot.getElementById('context-card');
  assert.ok(ctxChip && ctxCard);

  ctxChip.dispatchEvent({ type: 'pointerenter' });
  await advance(200);
  assert.equal(ctxCard.hidden, false, 'Hovering chip must open #context-card');
  assert.equal(host.getAttribute('data-pv-open'), '1', '#512: open card must stamp data-pv-open="1"');
  assert.equal(host.style.getPropertyValue('z-index'), '9999');
  assert.equal(host.style.getPropertyPriority('z-index'), 'important');

  // #511: pointerleave onto host / open card (hover bridge gap) must NOT close the popover
  ctxChip.dispatchEvent({ type: 'pointerleave', relatedTarget: host });
  await advance(300);
  assert.equal(ctxCard.hidden, false, '#511: pointerleave to host must keep popover open');
  ctxChip.dispatchEvent({ type: 'pointerleave', relatedTarget: ctxCard });
  await advance(300);
  assert.equal(ctxCard.hidden, false, '#511: pointerleave to open card must keep popover open');

  // Leaving to an unrelated outside node closes the popover and clears z-index/data-pv-open
  const outside = conv.doc.createElement('div');
  ctxCard.dispatchEvent({ type: 'pointerleave', relatedTarget: outside });
  await advance(250);
  assert.equal(ctxCard.hidden, true);
  assert.equal(host.getAttribute('data-pv-open'), null);
  assert.equal(host.style.getPropertyValue('z-index'), '');

  // B) 553f8f13: all 4 holiday-hat & banked-resets targets fire +450ms & +2200ms forced quotaRefresh, burst coalesces, rate bounded, destroy cleans up
  conv.calls.length = 0;
  const plainBtn = conv.doc.createElement('button');
  plainBtn.setAttribute('data-testid', 'unrelated-button');
  conv.body.appendChild(plainBtn);
  conv.doc.dispatchClick(plainBtn);
  await advance(3000);
  assert.equal(conv.calls.filter((c) => c.input.quotaRefresh).length, 0);

  for (const testid of ['holiday-hat-button', 'holiday-hat-celebrate-button', 'banked-reset-confirm-button', 'banked-resets-use-button']) {
    await advance(1500);
    conv.calls.length = 0;
    const btn = conv.doc.createElement('button');
    btn.setAttribute('data-testid', testid);
    const child = conv.doc.createElement('span');
    btn.appendChild(child);
    conv.body.appendChild(btn);

    const t0 = fakeNow;
    conv.doc.dispatchClick(child);
    await advance(449);
    assert.equal(conv.calls.filter((c) => c.input.quotaRefresh).length, 0);
    await advance(1);
    const first = conv.calls.filter((c) => c.input.quotaRefresh);
    assert.equal(first.length, 1);
    assert.equal(first[0].at - t0, 450);
    assert.equal(first[0].input.force, true);
    assert.equal(first[0].input.quotaRefresh, true);

    await advance(1749);
    assert.equal(conv.calls.filter((c) => c.input.quotaRefresh).length, 1);
    await advance(1);
    const both = conv.calls.filter((c) => c.input.quotaRefresh);
    assert.equal(both.length, 2);
    assert.equal(both[1].at - t0, 2200);
  }

  // Burst coalescing: 6 rapid clicks -> 2 refreshes
  await advance(1500);
  conv.calls.length = 0;
  const spamBtn = conv.doc.createElement('button');
  spamBtn.setAttribute('data-testid', 'holiday-hat-celebrate-button');
  conv.body.appendChild(spamBtn);
  for (let i = 0; i < 6; i += 1) {
    conv.doc.dispatchClick(spamBtn);
    if (i < 5) await advance(50);
  }
  const tLast = fakeNow;
  await advance(2500);
  const burstCalls = conv.calls.filter((c) => c.input.quotaRefresh);
  assert.equal(burstCalls.length, 2);
  assert.equal(burstCalls[0].at - tLast, 450);
  assert.equal(burstCalls[1].at - tLast, 2200);

  // Sustained clicks obey >= 1200ms rate bound
  await advance(1500);
  conv.calls.length = 0;
  for (let i = 0; i < 6; i += 1) {
    conv.doc.dispatchClick(spamBtn);
    await advance(500);
  }
  await advance(3000);
  const sustained = conv.calls.filter((c) => c.input.quotaRefresh);
  assert.ok(sustained.length >= 2 && sustained.length <= 4);
  for (let i = 1; i < sustained.length; i += 1) {
    assert.ok(sustained[i].at - sustained[i - 1].at >= 1200);
  }

  // destroy() clears pending timers and removes capture click listener (and leaves 0 document capture listeners)
  await advance(1500);
  conv.calls.length = 0;
  conv.doc.dispatchClick(spamBtn);
  conv.ctl.destroy();
  await advance(5000);
  assert.equal(conv.calls.filter((c) => c.input.quotaRefresh).length, 0);
  assert.equal(conv.winListeners.get('click:true')?.size || 0, 0);
  assert.equal(conv.docListeners.get('click:true')?.size || 0, 0);

  // C) Home view: cold-start empty_quota_groups retries via HQ_DELAYS [1500, 4000, 10000] AND holiday/banked-reset click triggers +450ms/+2200ms
  const homeEnv = makeHarness({
    home: true,
    groupsProvider: (n) => (n < 2 ? [] : [{ id: 'g', label: 'Gemini', available: true, windows: { '5h': { remainingPct: 95 } } }]),
  });
  await advance(10);
  assert.equal(homeEnv.calls.length, 1);
  await advance(1500);
  assert.equal(homeEnv.calls.length, 2, 'Home cold-start empty groups must retry after 1500ms');

  homeEnv.calls.length = 0;
  const homeHat = homeEnv.doc.createElement('button');
  homeHat.setAttribute('data-testid', 'banked-reset-confirm-button');
  homeEnv.body.appendChild(homeHat);
  const tHome = fakeNow;
  homeEnv.doc.dispatchClick(homeHat);
  await advance(2300);
  const homeCalls = homeEnv.calls.filter((c) => c.input.quotaRefresh);
  assert.equal(homeCalls.length, 2);
  assert.equal(homeCalls[0].at - tHome, 450);
  assert.equal(homeCalls[1].at - tHome, 2200);
  homeEnv.ctl.destroy();
});

test('#512: sidebar-client.js elevates :host z-index to 9999 when popover opens and restores cleanly on close/destroy', async () => {
  const clientSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'sidebar-studio', 'sidebar-client.js'), 'utf8');
  assert.equal(/:has\(/.test(clientSrc), false, 'sidebar-client.js must contain zero :has()');

  const pulseEl = makeRichNode('DIV');
  pulseEl.id = 'ag-prism-pulse-bar';
  const sr = pulseEl.attachShadow({ mode: 'open' });
  const ctxCard = makeRichNode('SECTION');
  ctxCard.id = 'context-card';
  ctxCard.className = 'card context-card';
  ctxCard.setAttribute('hidden', '');
  sr.appendChild(ctxCard);
  const spdCard = makeRichNode('SECTION');
  spdCard.id = 'speed-card';
  spdCard.className = 'card';
  spdCard.setAttribute('hidden', '');
  sr.appendChild(spdCard);

  const htmlEl = makeRichNode('HTML');
  htmlEl.setAttribute('data-ag-cs-style', '1');
  htmlEl.setAttribute('data-ag-cs-theme', 'light');
  const bodyEl = makeRichNode('BODY');
  bodyEl.classList.add('theme-light');
  const headEl = makeRichNode('HEAD');
  const rootEl = makeRichNode('DIV');
  rootEl.id = 'root';
  const layoutEl = makeRichNode('DIV');
  const nativeSb = makeRichNode('ASIDE');
  nativeSb.setAttribute('data-testid', 'conversation-list-sidebar');
  const mainEl = makeRichNode('MAIN');
  layoutEl.appendChild(nativeSb);
  layoutEl.appendChild(mainEl);
  rootEl.appendChild(layoutEl);
  bodyEl.appendChild(rootEl);
  bodyEl.appendChild(pulseEl);
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);

  const fakeStore = {
    getState: () => ({
      trajectorySummaries: { summaries: { 'chat-z-test': { summary: 'Z Test', lastModifiedTime: Date.now() } } },
      models: { visibleModelConfigs: [] },
    }),
    subscribe: () => () => {},
  };
  const fakeRouter = {
    state: { location: { pathname: '/c/chat-z-test' } },
    navigate: () => {},
    subscribe: () => () => {},
  };
  rootEl.__reactFiber$test = {
    tag: 10,
    memoizedProps: { value: { store: fakeStore } },
    child: { tag: 10, memoizedProps: { value: fakeRouter } },
  };

  const moInstances = [];
  class SpyMO {
    constructor(cb) { this.cb = cb; this.targets = []; this.disconnected = false; moInstances.push(this); }
    observe(t, o) { this.targets.push({ t, o }); }
    disconnect() { this.disconnected = true; }
  }

  const doc = {
    hidden: false,
    documentElement: htmlEl,
    body: bodyEl,
    head: headEl,
    activeElement: null,
    createElement: (tag) => makeRichNode(tag),
    createElementNS: (_ns, tag) => makeRichNode(tag),
    importNode: (n) => n,
    getElementById: (id) => (id === 'ag-prism-pulse-bar' ? pulseEl : id === 'root' ? rootEl : htmlEl.getElementById(id)),
    querySelector: (sel) => (sel === '[data-testid="conversation-list-sidebar"]' ? nativeSb : sel === 'main' ? mainEl : htmlEl.querySelector(sel)),
    querySelectorAll: (sel) => htmlEl.querySelectorAll(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const snap = {
    schemaVersion: 2,
    storeId: 'store-z-test',
    rev: 1,
    activeMode: 'chat',
    currentView: '/c/chat-z-test',
    chatDraft: { kind: 'knowledge', folderId: null, sparkProjectId: null },
    chatPolicy: {},
    knowledgeFolders: [],
    sparkProjects: [],
    assignments: { 'chat-z-test': { kind: 'knowledge' } },
    chatSidebar: {
      knowledge: { rootItems: [{ cascadeId: 'chat-z-test', title: 'Z Test', updatedAt: Date.now() }], folders: [] },
      spark: { projects: [] },
      archived: [],
    },
    navRev: 1,
    draftRev: 1,
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'vi' },
    location: { href: 'https://127.0.0.1:8686/c/chat-z-test', pathname: '/c/chat-z-test' },
    MutationObserver: SpyMO,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (t) => clearTimeout(t),
    getComputedStyle: () => ({ position: 'static' }),
    __agPrismSidebarBridge: { isOnline: () => true, call: async () => ({ ok: true, snapshot: snap }) },
    __agPrism: { getState: () => ({ cfg: { sidebarStudio: 'on' } }) },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInNewContext(clientSrc, sandbox, { filename: 'sidebar-client.js' });
  await new Promise((r) => setTimeout(r, 120));

  try {
    const minSt = sr.getElementById('ag-prism-chat-pulse-minimal-css');
    assert.ok(minSt, 'minimal shadow style must be mounted');
    assert.ok(
      minSt.textContent.includes(':host([data-ag-chat-minimal="1"][data-ag-chat-pulse-open="1"]),:host([data-ag-chat-minimal="1"][data-pv-open="1"]){z-index:9999!important}'),
      'shadow CSS must elevate :host z-index to 9999 on open state without :has()'
    );
    assert.equal(pulseEl.getAttribute('data-ag-chat-pulse-open'), null);
    assert.equal(pulseEl.style.getPropertyValue('z-index'), '');

    const shadowMo = moInstances.find((m) => !m.disconnected && m.targets.some((t) => t.t === sr));
    assert.ok(shadowMo, 'must observe pulse shadowRoot for card visibility');

    // Open #context-card -> host z-index elevates to 9999!important
    ctxCard.removeAttribute('hidden');
    shadowMo.cb([{ type: 'attributes', target: ctxCard, attributeName: 'hidden' }]);
    assert.equal(pulseEl.getAttribute('data-ag-chat-pulse-open'), '1');
    assert.equal(pulseEl.style.getPropertyValue('z-index'), '9999');
    assert.equal(pulseEl.style.getPropertyPriority('z-index'), 'important');

    // Close #context-card -> host z-index restores cleanly
    ctxCard.setAttribute('hidden', '');
    shadowMo.cb([{ type: 'attributes', target: ctxCard, attributeName: 'hidden' }]);
    assert.equal(pulseEl.getAttribute('data-ag-chat-pulse-open'), null);
    assert.equal(pulseEl.style.getPropertyValue('z-index'), '');

    // Open #speed-card, then destroy() -> observer disconnects and z-index/attr are cleaned up
    spdCard.removeAttribute('hidden');
    shadowMo.cb([{ type: 'attributes', target: spdCard, attributeName: 'hidden' }]);
    assert.equal(pulseEl.getAttribute('data-ag-chat-pulse-open'), '1');
    assert.equal(pulseEl.style.getPropertyValue('z-index'), '9999');

    sandbox.__agPrismSidebar.destroy();
    assert.equal(shadowMo.disconnected, true, 'destroy() must disconnect pulse shadow observer');
    assert.equal(pulseEl.getAttribute('data-ag-chat-pulse-open'), null, 'destroy() must clear data-ag-chat-pulse-open');
    assert.equal(pulseEl.style.getPropertyValue('z-index'), '', 'destroy() must restore host z-index');
  } finally {
    sandbox.__agPrismSidebar?.destroy?.();
  }
});
