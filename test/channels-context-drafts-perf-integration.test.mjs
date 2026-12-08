// Integration tests for Ch15 workbench helpers + Ch24 contextGuard + Ch25 composerDrafts daemon RPC + Ch26 hostPerf + Settings UI
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import {
  PrismDaemon,
  DRAFTS_BINDING as MAIN_DRAFTS_BINDING,
  COMPOSER_DRAFTS_BINDING as MAIN_COMPOSER_DRAFTS_BINDING,
} from '../sidecars/daemon/main.mjs';
import { DRAFTS_BINDING as CONST_DRAFTS_BINDING } from '../src/daemon/constants.mjs';
import { ComposerDraftsStore } from '../src/daemon/composer-drafts-store.mjs';
import { createManifest } from '../scripts/build-common.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const settingsPanel = require(path.join(ROOT, 'settings-panel.js'));
const settingsExtBeta4 = require(path.join(ROOT, 'src', 'runtime', 'settings-ext-beta4.js'));
const i18nExtBeta4 = require(path.join(ROOT, 'src', 'runtime', 'i18n-ext-beta4.js'));

function makeMiniEl(tag, doc) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    ownerDocument: doc,
    parentElement: null,
    parentNode: null,
    children,
    style: {},
    textContent: '',
    className: '',
    tabIndex: 0,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    appendChild(child) {
      if (child.parentElement) {
        const idx = child.parentElement.children.indexOf(child);
        if (idx >= 0) child.parentElement.children.splice(idx, 1);
      }
      child.parentElement = el;
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (child.parentElement) {
        const oldIdx = child.parentElement.children.indexOf(child);
        if (oldIdx >= 0) child.parentElement.children.splice(oldIdx, 1);
      }
      const idx = ref ? children.indexOf(ref) : -1;
      child.parentElement = el;
      child.parentNode = el;
      if (idx >= 0) children.splice(idx, 0, child);
      else children.push(child);
      return child;
    },
    get nextSibling() {
      if (!el.parentElement) return null;
      const list = el.parentElement.children;
      const idx = list.indexOf(el);
      return idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
    },
    remove() {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
        el.parentNode = null;
      }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      for (const fn of listeners.get('click') || []) fn({ stopPropagation() {}, detail: 1 });
    },
    matches(sel) {
      const s = sel.trim();
      if (s.startsWith('.')) return el.className.split(/\s+/).includes(s.slice(1));
      const mAttr = /^([a-z0-9_-]*)\[([a-z0-9_-]+)(?:="([^"]*)")?\]$/i.exec(s);
      if (mAttr) {
        if (mAttr[1] && el.tagName !== mAttr[1].toUpperCase()) return false;
        if (!attrs.has(mAttr[2])) return false;
        return mAttr[3] === undefined || attrs.get(mAttr[2]) === mAttr[3];
      }
      const mMulti = /^button\[data-ag-cs-ext-key="([^"]+)"\](?:\[data-ag-cs-ext-role="([^"]+)"\])?(?:\[data-ag-cs-ext-thr="([^"]+)"\])?$/i.exec(s);
      if (mMulti) {
        if (el.tagName !== 'BUTTON' || attrs.get('data-ag-cs-ext-key') !== mMulti[1]) return false;
        if (mMulti[2] && attrs.get('data-ag-cs-ext-role') !== mMulti[2]) return false;
        if (mMulti[3] && attrs.get('data-ag-cs-ext-thr') !== mMulti[3]) return false;
        return true;
      }
      return el.tagName === s.toUpperCase();
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(el);
      return out;
    },
    querySelector(sel) {
      return el.querySelectorAll(sel)[0] || null;
    },
  };
  return el;
}

test('Ch15 workbenchEnhancer wires overlay-scrollbar-clip, host-style-index & sidebar-motion and tears down cleanly', () => {
  const ch15 = cdp.findChannel('workbenchEnhancer');
  assert.ok(ch15, 'workbenchEnhancer must be registered');
  assert.deepEqual([...ch15.files], [
    'vendor/workbench/overlay-scrollbar-clip.js',
    'src/runtime/host-style-index.js',
    'src/runtime/sidebar-motion.js',
    'host-workbench-enhancer.js',
  ]);
  assert.equal(ch15.budgetBytes, 72 * 1024);

  const expr = cdp.buildWorkbenchEnhancerChannelExpression({ ...cdp.DEFAULT_CONFIG, language: 'vi' }, { noDiskCache: true });
  assert.ok(expr.length > 0 && expr.length <= ch15.budgetBytes);

  let clipDestroyCalls = 0;
  let clipCleanCalls = 0;
  let motionStyleRemoved = false;
  let motionAttrRemoved = false;
  const mockDoc = {
    readyState: 'complete',
    title: 'Antigravity',
    documentElement: { getAttribute: () => null, setAttribute() {}, removeAttribute() {} },
    body: { classList: { contains: (c) => c === 'monaco-workbench' } },
    head: { appendChild() {} },
    styleSheets: [],
    addEventListener() {},
    removeEventListener() {},
    getElementById(id) {
      if (id === 'ag-prism-sidebar-motion-css') return { remove() { motionStyleRemoved = true; } };
      return null;
    },
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel === '[data-ag-sidebar-motion]') return [{ removeAttribute() { motionAttrRemoved = true; } }];
      return [];
    },
  };
  const sb = {
    document: mockDoc,
    location: { href: 'vscode-file://vscode-app/index.html' },
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    __agPrism: { getState: () => ({ cfg: { ...cdp.DEFAULT_CONFIG } }), syncHostEnhancer() {}, detachHostEnhancer() {} },
  };
  sb.window = sb;
  sb.globalThis = sb;
  sb.self = sb;
  sb.top = sb;

  const res = vm.runInNewContext(expr, sb);
  assert.equal(res.ok, true);
  assert.equal(res.status, 'mounted');
  assert.ok(sb.__agPrismHostEnhancer, 'Ch15 must mount __agPrismHostEnhancer');
  assert.ok(sb.__agPrismScrollbarClip, 'Ch15 must expose __agPrismScrollbarClip');
  assert.ok(sb.__agPrismHostStyleIndex, 'Ch15 must expose __agPrismHostStyleIndex');
  assert.ok(sb.__agPrismSidebarMotion, 'Ch15 must expose __agPrismSidebarMotion');

  sb.__agPrismScrollbarClip.__activeGuard = { destroy() { clipDestroyCalls += 1; } };
  sb.__agPrismScrollbarClip.c = () => { clipCleanCalls += 1; };

  const td = vm.runInNewContext(ch15.teardown, sb);
  assert.equal(td.ok, true);
  assert.equal(clipDestroyCalls, 1, 'Ch15 teardown must destroy active scrollbar clip guard');
  assert.equal(clipCleanCalls, 1, 'Ch15 teardown must invoke scrollbar clip cleanup');
  assert.equal(motionStyleRemoved, true, 'Ch15 teardown must remove #ag-prism-sidebar-motion-css');
  assert.equal(motionAttrRemoved, true, 'Ch15 teardown must remove [data-ag-sidebar-motion]');
  for (const k of ['__agPrismHostEnhancer', '__agPrismScrollbarClip', '__agPrismHostStyleIndex', '__agPrismSidebarMotion']) {
    assert.equal(sb[k], undefined, `Ch15 teardown must delete ${k}`);
  }
});

test('Ch24/Ch25/Ch26 configRefresh toggles sync vs destroy losslessly and exports align across all surfaces', () => {
  assert.equal(cdp.DRAFTS_BINDING, '__agPrismComposerDraftsRpc');
  assert.equal(CONST_DRAFTS_BINDING, cdp.DRAFTS_BINDING);
  assert.equal(MAIN_DRAFTS_BINDING, cdp.DRAFTS_BINDING);
  assert.equal(MAIN_COMPOSER_DRAFTS_BINDING, cdp.DRAFTS_BINDING);
  assert.equal(createManifest().draftsBinding, cdp.DRAFTS_BINDING);
  assert.equal(cdp.PURGE_DATA_FILES.includes('agy-prism-studio-drafts.json'), true);

  for (const [id, chNum] of [['contextGuard', 24], ['composerDrafts', 25], ['hostPerf', 26]]) {
    const ch = cdp.findChannel(id);
    assert.ok(ch, `Channel ${id} must be registered`);
    assert.equal(ch.channelNumber, chNum);
  }

  // Test configRefresh calls sync() when enabled and destroy() when disabled
  const runRefresh = (cfgPatch) => {
    const calls = [];
    const expr = cdp.buildConfigRefreshExpression({ ...cdp.DEFAULT_CONFIG, ...cfgPatch });
    const codeHash = expr.match(/"codeHash":"([^"]+)"/)?.[1] || '';
    const liveCfg = { ...cdp.DEFAULT_CONFIG, ...cfgPatch };
    const sb = {
      document: { documentElement: { setAttribute() {}, removeAttribute() {} }, querySelectorAll: () => [] },
      __agPrism: {
        version: cdp.PLUGIN_VERSION,
        codeHash,
        refreshConfig: () => true,
        getState: () => ({ cfg: liveCfg }),
        syncTelemetry() {},
        detachTelemetry() {},
      },
      __agPrismContextGuard: { sync: () => calls.push('cg:sync'), destroy: () => calls.push('cg:destroy') },
      __agPrismComposerDrafts: { sync: () => calls.push('cd:sync'), destroy: () => calls.push('cd:destroy') },
      __agPrismHostPerf: { sync: () => calls.push('hp:sync'), destroy: () => calls.push('hp:destroy') },
      __agPrismHostMediaReclaim: { destroy: () => calls.push('hm:destroy') },
    };
    sb.window = sb;
    sb.globalThis = sb;
    const res = vm.runInNewContext(expr, sb);
    assert.equal(res.refreshed, true);
    return calls;
  };

  const onCalls = runRefresh({ contextGuard: 'on', composerDrafts: 'on', hostPerf: 'on' });
  assert.ok(onCalls.includes('cg:sync') && onCalls.includes('cd:sync') && onCalls.includes('hp:sync'));
  assert.equal(onCalls.includes('hm:destroy'), false);

  const offCalls = runRefresh({ contextGuard: 'off', composerDrafts: 'off', hostPerf: 'off' });
  assert.ok(offCalls.includes('cg:destroy') && offCalls.includes('cd:destroy') && offCalls.includes('hp:destroy') && offCalls.includes('hm:destroy'));
});

test('Ch25 composerDrafts daemon RPC binding round-trips trusted calls, rejects iframes, purges on disable, and shuts down on daemon.stop()', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-ch25-rpc-'));
  const draftsPath = path.join(tmpDir, 'agy-prism-studio-drafts.json');
  const cfgPath = path.join(tmpDir, 'config.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ ...cdp.DEFAULT_CONFIG, composerDrafts: 'on' }, null, 2) + '\n', 'utf8');

  let shutdownCalls = 0;
  const store = new ComposerDraftsStore({ filePath: draftsPath });
  const origShutdown = store.shutdown.bind(store);
  store.shutdown = async (...args) => {
    shutdownCalls += 1;
    return origShutdown(...args);
  };

  const daemon = new PrismDaemon({
    rootDir: ROOT,
    composerDraftsStore: store,
    silent: true,
    enableStorageGuardTimer: false,
    bundleCachePath: false,
  });
  let liveCfg = { ...cdp.DEFAULT_CONFIG, composerDrafts: 'on' };
  daemon._cdp = {
    ...cdp,
    CONFIG_PATH: cfgPath,
    readConfig: () => ({ ...liveCfg }),
    invalidateConfigCache: () => {
      try { liveCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch {}
    },
  };
  daemon.daemonLoop.running = true;

  const evalReplies = [];
  const entry = {
    wsUrl: 'ws://127.0.0.1:9222/devtools/page/p1',
    pageId: 'p1',
    url: 'vscode-file://vscode-app/index.html',
    title: 'Antigravity',
    session: {
      closed: false,
      close() { this.closed = true; },
      async send(method, params) {
        if (method === 'Runtime.evaluate' && typeof params?.expression === 'string') {
          evalReplies.push(params.expression);
        }
        return {};
      },
      async evaluate() { return { ok: true }; },
    },
    mainFrameId: 'MAIN_F',
    hasFrameTree: true,
    sidebarDocument: 1,
    sidebarHostVerified: true,
    sidebarVerifiedDocument: 1,
    sidebarHostContextId: 1,
    contextFrames: new Map([
      [1, { frameId: 'MAIN_F', isDefault: true, type: 'default', docGen: 1 }],
      [2, { frameId: 'SUB_F', isDefault: true, type: 'default', docGen: 1 }],
    ]),
  };

  try {
    // 1) Untrusted subframe call is silently rejected with 0 replies and 0 disk writes
    await daemon.handleBindingCall(entry, {
      name: cdp.DRAFTS_BINDING,
      payload: JSON.stringify({ id: 1, action: 'drafts-upsert', payload: { scopeKey: 'conv:bad', text: 'nope', rev: 1, clientId: 'c1' } }),
      executionContextId: 2,
    });
    assert.equal(evalReplies.length, 0, 'Untrusted subframe binding call must be rejected');
    assert.equal(fs.existsSync(draftsPath), false, 'Untrusted call must not persist drafts');

    // 2) Trusted main-frame upsert + load round-trip
    await daemon.handleBindingCall(entry, {
      name: cdp.DRAFTS_BINDING,
      payload: JSON.stringify({ id: 10, action: 'drafts-upsert', payload: { scopeKey: 'conv:alpha', text: 'hello prism draft', rev: 1, clientId: 'c1' } }),
      executionContextId: 1,
    });
    assert.equal(evalReplies.length, 1);
    assert.equal(fs.existsSync(draftsPath), true, 'Trusted upsert must persist drafts file');

    await daemon.handleBindingCall(entry, {
      name: cdp.DRAFTS_BINDING,
      payload: JSON.stringify({ id: 11, action: 'drafts-load', payload: { scopeKey: 'conv:alpha' } }),
      executionContextId: 1,
    });
    assert.equal(evalReplies.length, 2);
    assert.ok(evalReplies[1].includes('hello prism draft'), 'Trusted load must resolve saved draft text');

    // 3) Toggling composerDrafts -> off purges local drafts file and blocks subsequent RPCs
    const updated = daemon.updateConfigBatch({ composerDrafts: 'off' });
    assert.equal(updated, true);
    await daemon.shutdownComposerDrafts();
    assert.equal(fs.existsSync(draftsPath), false, 'Disabling composerDrafts must purge agy-prism-studio-drafts.json');

    const prevReplies = evalReplies.length;
    await daemon.handleBindingCall(entry, {
      name: cdp.DRAFTS_BINDING,
      payload: JSON.stringify({ id: 12, action: 'drafts-load', payload: { scopeKey: 'conv:alpha' } }),
      executionContextId: 1,
    });
    assert.equal(evalReplies.length, prevReplies, 'Stopped composerDrafts service must fail closed on RPC');

    // 4) daemon.stop() invokes store.shutdown()
    await daemon.stop(false, { skipAutoArchive: true });
    assert.ok(shutdownCalls >= 1, 'daemon.stop() must call store.shutdown()');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Settings UI (settings-ext-beta4 + i18n-ext-beta4) mounts hostPerf, contextGuard, dimmed compactThreshold & composerDrafts in vi + en', () => {
  const CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
  for (const lang of ['vi', 'en']) {
    const str = i18nExtBeta4.getStrings(lang);
    for (const key of [
      'setContextGuardTitle', 'setContextGuardDesc',
      'setCompactThresholdTitle', 'setCompactThresholdDesc', 'optCompactOff',
      'setComposerDraftsTitle', 'setComposerDraftsDesc',
      'setHostPerfTitle', 'setHostPerfDesc',
    ]) {
      assert.ok(typeof str[key] === 'string' && str[key].length > 0, `${lang}.${key} must be non-empty`);
      assert.equal(CJK_RE.test(str[key]), false, `${lang}.${key} must have 0 CJK chars`);
    }
  }

  // Verify PRISM_SETTINGS_SCHEMA accepts & exports all 4 keys
  const exported = settingsPanel.buildSanitizedConfigExport(
    { contextGuard: 'on', compactThreshold: '85', composerDrafts: 'on', hostPerf: 'off' },
    null,
    cdp.PLUGIN_VERSION
  );
  assert.equal(exported.settings.contextGuard, 'on');
  assert.equal(exported.settings.compactThreshold, '85');
  assert.equal(exported.settings.composerDrafts, 'on');
  assert.equal(exported.settings.hostPerf, 'off');

  const doc = {
    activeElement: null,
    documentElement: { setAttribute() {}, removeAttribute() {}, dataset: {} },
    createElement(tag) { return makeMiniEl(tag, doc); },
  };
  const rootEl = makeMiniEl('section', doc);
  rootEl.setAttribute('data-body-built', '1');
  const container = makeMiniEl('div', doc);
  rootEl.appendChild(container);
  for (const anchor of ['motionLevel', 'homeRipple', 'sidebarNavFold', 'telemetryModule', 'linkTarget']) {
    const row = makeMiniEl('div', doc);
    row.setAttribute('data-ag-cs-row', anchor);
    container.appendChild(row);
  }

  const cfgState = {
    performanceMode: 'balanced',
    motionLevel: 'ultra',
    ignoreReducedMotion: false,
    homeLayout: 'studio',
    homeGlow: true,
    telemetryModule: 'auto',
    telemetryQuotaMode: 'compact',
    projectPartitions: 'off',
    contextGuard: 'off',
    compactThreshold: '80',
    composerDrafts: 'off',
    hostPerf: 'on',
  };
  const saved = [];
  const prevI18n = globalThis.__agPrismI18nExtBeta4;
  globalThis.__agPrismI18nExtBeta4 = i18nExtBeta4;
  try {
    const ctx = {
      doc,
      win: globalThis,
      lang: 'vi',
      ui: { onLabel: 'Bật', offLabel: 'Tắt' },
      effVal: (k) => cfgState[k],
      saveSetting: (k, v) => { cfgState[k] = v; saved.push([k, v]); },
    };
    assert.equal(settingsExtBeta4.sync(rootEl, ctx), true);

    const hpRow = rootEl.querySelector('[data-ag-cs-row="hostPerf"]');
    const cgRow = rootEl.querySelector('[data-ag-cs-row="contextGuard"]');
    const thrRow = rootEl.querySelector('[data-ag-cs-row="compactThreshold"]');
    const cdRow = rootEl.querySelector('[data-ag-cs-row="composerDrafts"]');
    assert.ok(hpRow && cgRow && thrRow && cdRow, 'All 4 new Settings rows must mount');
    assert.equal(thrRow.getAttribute('data-ag-cs-dimmed'), '1', 'compactThreshold must be dimmed when contextGuard is off');
    assert.equal(thrRow.style.opacity, '0.55');

    // Toggle contextGuard ON -> compactThreshold un-dims immediately
    cgRow.querySelector('button[data-ag-cs-ext-key="contextGuard"][data-ag-cs-ext-role="on"]').click();
    assert.equal(cfgState.contextGuard, 'on');
    assert.equal(thrRow.getAttribute('data-ag-cs-dimmed'), null, 'compactThreshold must un-dim when contextGuard is on');
    assert.equal(thrRow.style.opacity, '');

    // Pick 90% threshold, enable composerDrafts, toggle hostPerf off
    thrRow.querySelector('button[data-ag-cs-ext-key="compactThreshold"][data-ag-cs-ext-thr="90"]').click();
    cdRow.querySelector('button[data-ag-cs-ext-key="composerDrafts"][data-ag-cs-ext-role="on"]').click();
    hpRow.querySelector('button[data-ag-cs-ext-key="hostPerf"][data-ag-cs-ext-role="off"]').click();
    assert.deepEqual(saved, [
      ['contextGuard', 'on'],
      ['compactThreshold', '90'],
      ['composerDrafts', 'on'],
      ['hostPerf', 'off'],
    ]);
  } finally {
    if (prevI18n === undefined) delete globalThis.__agPrismI18nExtBeta4;
    else globalThis.__agPrismI18nExtBeta4 = prevI18n;
  }
});
