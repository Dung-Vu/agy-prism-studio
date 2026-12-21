// AGY Prism Studio Phase 3A daemon layered FSM, circuit breaker, SHA-256 config fingerprint, 25Hz jitter guard, and facade compat regression tests
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import * as daemonFacade from '../sidecars/daemon/main.mjs';
import {
  PrismDaemon,
  isTrustedHostContext,
  ENTRY_FSM_STATES,
  CHANNEL_FSM_STATES,
  AWAITING_DOM_MAX_ATTEMPTS,
  CHANNEL_CIRCUIT_FAIL_THRESHOLD,
  ConfigFingerprintTracker,
  computeConfigFingerprint,
  extractSignificantTargetUrl,
  evaluateTargetInfoChange,
} from '../sidecars/daemon/main.mjs';
import { computeCoreEsmSignature } from '../src/daemon/update-storage-subsystem.mjs';
import {
  SessionRegistry,
  ChannelOrchestrator,
  TelemetrySubsystem,
  UpdateStorageSubsystem,
  RpcDispatcher,
  DaemonLoop,
} from '../src/daemon/index.mjs';
import {
  ensureEntryFsm,
  recordEntryCh1Outcome,
  onEntryDomReadySignal,
  shouldHoldAwaitingDomReinject,
  resetEntryForNewDocument,
  getChannelState,
  recordChannelSuccess,
  recordChannelFailure,
  isChannelInCooldown,
  resetAllChannelCircuits,
  CHANNEL_ERROR_MAX_CHARS,
} from '../src/daemon/session-fsm.mjs';
import { DaemonLogger, DAEMON_LOG_MAX_BYTES } from '../src/daemon/logger.mjs';
import { healSingleChannelOnEntry } from '../src/daemon/channel-sync-engine.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const cdp = require(path.join(ROOT_DIR, 'cdp.js'));

function makeTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function makeMockEntry({
  wsUrl = 'ws://127.0.0.1:9999/devtools/page/mock-1',
  pageId = 'mock-1',
  url = 'vscode-file://vscode-app/index.html#initial',
  title = 'Antigravity Workbench',
  evalHandler = async () => ({ ready: true, isHostDom: true, hasPrism: false }),
  sendHandler = async () => ({ identifier: 'script-1' }),
} = {}) {
  const sendCalls = [];
  const evalCalls = [];
  const session = {
    closed: false,
    close() {
      this.closed = true;
    },
    async send(method, params) {
      sendCalls.push({ method, params });
      return sendHandler(method, params);
    },
    async evaluate(expr, awaitPromise, timeoutMs) {
      evalCalls.push({ expr, awaitPromise, timeoutMs });
      return evalHandler(expr, awaitPromise, timeoutMs);
    },
  };
  const entry = {
    wsUrl,
    pageId,
    url,
    title,
    targetType: 'page',
    targetAttached: true,
    session,
    mainFrameId: 'MAIN_F',
    hasFrameTree: true,
    contextFrames: new Map([[1, { frameId: 'MAIN_F', isDefault: true, type: 'default' }]]),
    sidebarDocument: 1,
    sidebarHostVerified: false,
    sidebarHostContextId: 1,
    lastVerifyAt: 0,
    healthyStreak: 1,
    verifyDirty: false,
    lastVerifiedCodeHash: 'hash-ch1',
    appliedConfigSeq: 0,
    fsmState: ENTRY_FSM_STATES.PROBING_HOST,
    awaitingDomAttempts: 0,
    awaitingDomDocGen: 1,
    _domReadySignal: false,
    channelStates: Object.create(null),
    scriptId: 'ch1-script-1',
  };
  ensureEntryFsm(entry);
  return { entry, session, sendCalls, evalCalls };
}

function makeMinimalDaemon({
  rootDir = ROOT_DIR,
  cfg = null,
  injectExpr = '/* CH1_INJECT_546KB */',
  codeHash = 'hash-ch1',
} = {}) {
  const daemon = new PrismDaemon({
    rootDir: ROOT_DIR,
    silent: true,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
    bundleCachePath: false,
  });
  if (rootDir !== ROOT_DIR) {
    daemon._rootDir = rootDir;
    daemon.channelOrchestrator.setRootDir(rootDir);
    daemon.telemetrySubsystem.setRootDir(rootDir);
    daemon.updateStorageSubsystem.setRootDir(rootDir);
    daemon.relaunchGuard.setRootDir(rootDir);
  }
  daemon.daemonLoop.running = true;
  daemon.channelOrchestrator.codeHash = codeHash;
  daemon.channelOrchestrator.injectExpr = injectExpr;
  for (const ch of cdp.CHANNEL_REGISTRY) {
    daemon.channelOrchestrator.setChannelExpr(ch.id, '');
  }
  daemon.sessionRegistry.sessions = new Map();
  daemon.sessionRegistry.ignoredTargets = new Map();
  daemon.channelOrchestrator._configSeq = 0;
  daemon.channelOrchestrator._broadcastRunning = false;
  daemon.channelOrchestrator._broadcastPending = false;
  daemon.channelOrchestrator._broadcastWaiters = [];
  daemon.channelOrchestrator._configConvergenceDirty = false;
  daemon.channelOrchestrator._configFingerprintTracker = new ConfigFingerprintTracker();
  daemon.sessionRegistry._reentrantTickStreak = 0;
  daemon.sessionRegistry._lastTickFinishedAt = 0;
  daemon.sessionRegistry._discoverTimer = null;
  daemon.sessionRegistry._discoverTimerTargetAt = 0;
  daemon.sessionRegistry._managedTimers = new Set();
  daemon.channelOrchestrator._cdpFileSig = daemon._readCdpFileSig();
  const effectiveCfg = cfg || {
    ...cdp.DEFAULT_CONFIG,
    omniModule: 'off',
    sidebarStudio: 'off',
    inlineDiff: 'off',
    wallpaper: 'off',
    promptSuggester: 'off',
    periodicModelPicker: 'off',
    mascot: 'off',
    homeLayout: 'default',
    telemetryModule: 'off',
    effortSliderModule: 'off',
    workbenchEnhancer: 'off',
    contextMenu: false,
    contextGuard: 'off',
    composerDrafts: 'off',
    hostPerf: 'off',
  };
  daemon._cdp = {
    PLUGIN_VERSION: cdp.PLUGIN_VERSION,
    SETTING_BINDING: cdp.SETTING_BINDING,
    CHANNEL_REGISTRY: cdp.CHANNEL_REGISTRY,
    readConfig: () => ({ ...effectiveCfg }),
    invalidateConfigCache: () => {},
    validateConfigEntry: cdp.validateConfigEntry,
    reconcileConfigAliases: cdp.reconcileConfigAliases,
    shouldEnableOmni: () => false,
    shouldEnableSidebarStudio: () => false,
    shouldEnableInlineDiff: () => false,
    shouldEnableWallpaper: () => false,
    shouldEnableSuggester: () => false,
    shouldEnablePeriodicPicker: () => false,
    shouldEnableMascot: () => false,
    shouldEnableHomeStudio: () => false,
    shouldEnableRippleEngine: () => false,
    shouldEnableTelemetry: () => false,
    shouldEnableEffortSlider: () => false,
    shouldEnableWorkbenchEnhancer: () => false,
    shouldEnableContextMenu: () => false,
    shouldEnableContextGuard: () => false,
    shouldEnableComposerDrafts: () => false,
    shouldEnableHostPerf: () => false,
    buildConfigRefreshExpression: () => `/* CFG_SYNC ${JSON.stringify(daemon._cdp.readConfig())} */`,
  };
  daemon.rebuildBundle = () => {};
  daemon._hasInlineDiffClientFile = () => false;
  daemon._hasWallpaperClientFile = () => false;
  daemon._hasSuggesterClientFile = () => false;
  daemon._hasPeriodicPickerFile = () => false;
  daemon._hasMascotFile = () => false;
  daemon._hasHomeStudioFile = () => false;
  daemon._hasOmniClientFile = () => false;
  daemon._hasSafeV2SidebarClientFile = () => false;
  daemon.log = () => {};
  return daemon;
}

test('FSM 1: Per-Window Entry FSM caps deferred AWAITING_DOM retries <= 3, halts 546KB Ch1 reinject loop, and preserves healthyStreak backoff', async () => {
  const daemon = makeMinimalDaemon();
  let ch1InjectCount = 0;
  let ch1Reply = { status: 'deferred' };

  const { entry } = makeMockEntry({
    evalHandler: async (expr) => {
      if (expr === daemon.channelOrchestrator.injectExpr) {
        ch1InjectCount += 1;
        return ch1Reply;
      }
      // Health probe: Prism not yet mounted, but DOM belongs to host
      return {
        ready: true,
        isHostDom: true,
        href: 'vscode-file://vscode-app/index.html',
        title: 'Antigravity',
        prismAttr: '',
        hasPrism: false,
        hasRepoBridge: false,
        hasUsageBridge: false,
      };
    },
  });

  // 1st injection returns deferred -> enters AWAITING_DOM (attempts=1, healthyStreak>=1)
  const r1 = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(ch1InjectCount, 1);
  assert.equal(r1.awaitingDom, true);
  assert.equal(entry.fsmState, ENTRY_FSM_STATES.AWAITING_DOM);
  assert.equal(entry.awaitingDomAttempts, 1);
  assert.ok(entry.healthyStreak >= 1, 'deferred must NEVER reset healthyStreak to 0');

  // 5 consecutive periodic probes without domContentLoaded/load: must trigger 0 Ch1 re-injections while incrementing healthyStreak
  const streakBefore = entry.healthyStreak;
  for (let i = 0; i < 5; i += 1) {
    const res = await daemon.verifyAndHealEntry(entry, true);
    assert.equal(res.awaitingDom, true);
  }
  assert.equal(ch1InjectCount, 1, 'Periodic verify ticks while AWAITING_DOM must NOT reinject 546KB Ch1');
  assert.ok(entry.healthyStreak > streakBefore, 'healthyStreak must grow during AWAITING_DOM backoff');

  // Simulate 5 domContentLoaded/load events: advance up to AWAITING_DOM_MAX_ATTEMPTS (3), strictly blocking 4th/5th
  let allowedSignals = 0;
  for (let i = 0; i < 5; i += 1) {
    if (onEntryDomReadySignal(entry)) {
      allowedSignals += 1;
      await daemon.verifyAndHealEntry(entry, true);
    }
  }
  assert.equal(allowedSignals, AWAITING_DOM_MAX_ATTEMPTS - 1);
  assert.equal(entry.awaitingDomAttempts, AWAITING_DOM_MAX_ATTEMPTS);
  assert.equal(ch1InjectCount, AWAITING_DOM_MAX_ATTEMPTS, 'Total deferred Ch1 attempts per document must be capped at 3');
  assert.equal(shouldHoldAwaitingDomReinject(entry), true);
  assert.equal(onEntryDomReadySignal(entry), false, 'Further DOM signals after 3 retries must be rejected');

  // New document navigation -> resets attempt counter and FSM; subsequent ok enters HEALTHY_BACKOFF with verified=true
  entry.sidebarDocument += 1;
  resetEntryForNewDocument(entry);
  assert.equal(entry.awaitingDomAttempts, 0);
  assert.equal(entry.fsmState, ENTRY_FSM_STATES.PROBING_HOST);
  ch1Reply = { status: 'ok' };
  await daemon.verifyAndHealEntry(entry, true);
  assert.equal(entry.sidebarHostVerified, true);
  assert.equal(entry.fsmState, ENTRY_FSM_STATES.HEALTHY_BACKOFF);
  assert.equal(ch1InjectCount, AWAITING_DOM_MAX_ATTEMPTS + 1);
});

test('FSM 2: Per-Channel circuit breaker trips to cooldown after 3 consecutive failures without breaking window backoff, and resets on config change or navigation', async () => {
  const daemon = makeMinimalDaemon({
    cfg: {
      ...cdp.DEFAULT_CONFIG,
      omniModule: 'off',
      sidebarStudio: 'off',
      inlineDiff: 'off',
      wallpaper: 'off',
      promptSuggester: 'off',
      periodicModelPicker: 'off',
      mascot: 'crab',
      homeLayout: 'default',
      prismDock: 'off',
      hostPerf: 'off',
    },
  });
  daemon._cdp.shouldEnableMascot = () => true;
  daemon._hasMascotFile = () => true;
  daemon.channelOrchestrator.setChannelExpr('mascot', '/* MASCOT_FAIL_EXPR */');

  let mascotEvalCount = 0;
  const { entry } = makeMockEntry({
    evalHandler: async (expr) => {
      if (expr === daemon.channelOrchestrator.getChannelExpr('mascot')) {
        mascotEvalCount += 1;
        return { ok: false };
      }
      return {
        ready: true,
        isHostDom: true,
        href: 'vscode-file://vscode-app/index.html',
        title: 'Antigravity',
        prismAttr: cdp.PLUGIN_VERSION,
        hasPrism: true,
        hasRepoBridge: true,
        hasUsageBridge: true,
        hasMascot: false,
        codeHash: daemon.channelOrchestrator.codeHash,
      };
    },
  });
  entry.sidebarHostVerified = true;
  entry.fsmState = ENTRY_FSM_STATES.HEALTHY_BACKOFF;
  entry.mascotScriptId = 'ms-script-1';

  // 3 consecutive failures automatically trip circuit-breaker cooldown
  for (let i = 1; i <= CHANNEL_CIRCUIT_FAIL_THRESHOLD; i += 1) {
    await daemon.verifyAndHealEntry(entry, true);
    const st = getChannelState(entry, 'mascot');
    assert.equal(st.failCount, i);
  }
  const trippedState = getChannelState(entry, 'mascot');
  assert.equal(mascotEvalCount, 3);
  assert.equal(trippedState.status, CHANNEL_FSM_STATES.COOLDOWN);
  assert.ok(trippedState.cooldownUntil > Date.now());
  assert.equal(isChannelInCooldown(entry, 'mascot'), true);

  // Repeated verifyAndHealEntry during cooldown: skips tripped channel (0 new evaluates) while healthyStreak advances normally
  await daemon.verifyAndHealEntry(entry, true);
  await daemon.verifyAndHealEntry(entry, true);
  assert.equal(mascotEvalCount, 3, 'Circuit-broken channel must be skipped during cooldown');
  assert.ok(entry.healthyStreak >= 2, 'Single tripped channel must NOT stall whole-window healthyStreak backoff');

  // Verify config change or document navigation resets the circuit breaker immediately
  resetAllChannelCircuits(entry);
  assert.equal(isChannelInCooldown(entry, 'mascot'), false);
  assert.equal(getChannelState(entry, 'mascot').failCount, 0);
  assert.equal(getChannelState(entry, 'mascot').status, CHANNEL_FSM_STATES.OFF);

  // Trip circuit breaker again and verify document navigation also resets it
  recordChannelFailure(entry, 'mascot');
  recordChannelFailure(entry, 'mascot');
  recordChannelFailure(entry, 'mascot');
  assert.equal(isChannelInCooldown(entry, 'mascot'), true);
  entry.sidebarDocument += 1;
  resetEntryForNewDocument(entry);
  assert.equal(isChannelInCooldown(entry, 'mascot'), false);
});

test('FSM 3: SHA-256 config fingerprint suppresses delayed self-write echoes (100ms & 3000ms) while catching fast external edits (<50ms)', async () => {
  // Static assertion that wall-clock window _selfConfigWriteUntil is completely gone
  const srcFiles = [
    path.join(ROOT_DIR, 'sidecars', 'daemon', 'main.mjs'),
    ...fs
      .readdirSync(path.join(ROOT_DIR, 'src', 'daemon'))
      .filter((f) => f.endsWith('.mjs'))
      .map((f) => path.join(ROOT_DIR, 'src', 'daemon', f)),
  ];
  for (const f of srcFiles) {
    assert.equal(
      fs.readFileSync(f, 'utf8').includes('_selfConfigWriteUntil'),
      false,
      `${path.basename(f)} must not retain wall-clock _selfConfigWriteUntil`
    );
  }

  const tmpDir = makeTempDir('prism-fp-');
  try {
    const cfgPath = path.join(tmpDir, 'config.json');
    const initial = { ...cdp.DEFAULT_CONFIG, language: 'auto', telemetryModule: 'auto' };
    fs.writeFileSync(cfgPath, JSON.stringify(initial, null, 2) + '\n', 'utf8');

    const daemon = makeMinimalDaemon({ rootDir: tmpDir, cfg: initial });
    daemon._cdp.CONFIG_PATH = cfgPath;
    daemon._cdp.readConfig = () => JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    let broadcastCalls = 0;
    daemon.broadcastConfigRefresh = async () => {
      broadcastCalls += 1;
      return { synced: 0 };
    };
    daemon._syncConfigFingerprintFromDisk(cfgPath);

    // 1) Internal updateConfigBatch writes disk config
    const ok = daemon.updateConfigBatch({ language: 'vi' });
    assert.equal(ok, true);
    const seqAfterSelfWrite = daemon.channelOrchestrator._configSeq;

    // 2) Simulate AV/slow-disk fs.watch echo arriving after 100ms and 3000ms (even with reordered keys of identical semantics)
    const diskObj = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const reordered = {};
    for (const k of Object.keys(diskObj).reverse()) reordered[k] = diskObj[k];
    fs.writeFileSync(cfgPath, JSON.stringify(reordered) + '\n', 'utf8');

    assert.equal(daemon._isWatchedConfigUnchangedPeek(cfgPath), true);
    const echo100 = await daemon._handleWatchedConfigChange(cfgPath);
    assert.equal(echo100.applied, false);
    assert.equal(echo100.reason, 'fingerprint-unchanged');

    const echo3000 = await daemon._handleWatchedConfigChange(cfgPath);
    assert.equal(echo3000.applied, false);
    assert.equal(broadcastCalls, 0, 'Self-write echo must never trigger broadcastConfigRefresh');
    assert.equal(daemon.channelOrchestrator._configSeq, seqAfterSelfWrite);

    // 3) External edit arriving 0-50ms later: old 650ms wall-clock window would drop it; SHA-256 fingerprint reacts immediately
    const externalCfg = { ...diskObj, language: 'en' };
    fs.writeFileSync(cfgPath, JSON.stringify(externalCfg, null, 2) + '\n', 'utf8');
    assert.equal(daemon._isWatchedConfigUnchangedPeek(cfgPath), false);
    const extRes = await daemon._handleWatchedConfigChange(cfgPath);
    assert.equal(extRes.applied, true);
    assert.equal(broadcastCalls, 1, 'Immediate external config write must NEVER be silently dropped');
    assert.equal(daemon.channelOrchestrator._configSeq, seqAfterSelfWrite + 1);

    // 4) Pure tracker normalization consistency check
    const tracker = new ConfigFingerprintTracker({ b: 2, a: 1 });
    assert.equal(computeConfigFingerprint({ a: 1, b: 2 }), computeConfigFingerprint({ b: 2, a: 1 }));
    assert.equal(tracker.checkExternalChange('{"a":1,"b":2}').changed, false);
    assert.equal(tracker.checkExternalChange('{"a":1,"b":3}').changed, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FSM 4: Target.targetInfoChanged ignores high-frequency hash/title jitter (anti-25Hz busy loop) and coalesces reentrant ticks', () => {
  const daemon = makeMinimalDaemon();
  let immediateTickCalls = 0;
  daemon.scheduleImmediateTick = () => {
    immediateTickCalls += 1;
  };

  const { entry } = makeMockEntry({
    pageId: 'win-42',
    url: 'vscode-file://vscode-app/index.html#conv-1',
    title: 'Conv 1 - Antigravity',
  });
  entry.healthyStreak = 5;
  entry.verifyDirty = false;
  daemon.sessionRegistry.sessions.set(entry.wsUrl, entry);

  // 30 consecutive pure #hash and title churn events: 0 dirty marks, 0 backoff resets, 0 immediate ticks
  for (let i = 0; i < 30; i += 1) {
    const res = daemon._handleBrowserTargetEvent({
      targetInfo: {
        targetId: 'win-42',
        type: 'page',
        attached: true,
        title: `Conv ${i} (streaming...) - Antigravity`,
        url: `vscode-file://vscode-app/index.html#step-${i}`,
      },
    });
    assert.equal(res.dirty, false);
  }
  assert.equal(immediateTickCalls, 0, 'Hash/title jitter must trigger 0 immediate ticks');
  assert.equal(entry.verifyDirty, false);
  assert.equal(entry.healthyStreak, 5, 'Hash/title jitter must preserve healthyStreak backoff');

  // Substantive pathname change -> marks dirty and schedules 1 tick immediately
  const navRes = daemon._handleBrowserTargetEvent({
    targetInfo: {
      targetId: 'win-42',
      type: 'page',
      attached: true,
      title: 'Workbench',
      url: 'vscode-file://vscode-app/workbench.html#new',
    },
  });
  assert.equal(navRes.dirty, true);
  assert.equal(entry.verifyDirty, true);
  assert.equal(entry.healthyStreak, 0);
  assert.equal(immediateTickCalls, 1);

  // attached state transition -> also marks dirty
  entry.verifyDirty = false;
  entry.healthyStreak = 3;
  const attRes = daemon._handleBrowserTargetEvent({
    targetInfo: {
      targetId: 'win-42',
      type: 'page',
      attached: false,
      title: 'Workbench',
      url: 'vscode-file://vscode-app/workbench.html#new',
    },
  });
  assert.equal(attRes.dirty, true);
  assert.equal(immediateTickCalls, 2);

  // Verify pure extractSignificantTargetUrl and evaluateTargetInfoChange helpers
  assert.equal(
    extractSignificantTargetUrl('https://Host.Local/app/index.html?v=1#frag-a'),
    extractSignificantTargetUrl('https://host.local/app/index.html?v=1#frag-b')
  );
  assert.equal(
    evaluateTargetInfoChange(
      { url: 'https://host.local/a#1', title: 'T1', targetAttached: true, targetType: 'page' },
      { url: 'https://host.local/a#2', title: 'T2', attached: true, type: 'page' }
    ).dirty,
    false
  );

  // Verify re-entrant tick exponential backoff coalescing prevents 40ms spin loops
  daemon.scheduleImmediateTick = PrismDaemon.prototype.scheduleImmediateTick;
  daemon.sessionRegistry._lastTickFinishedAt = Date.now();
  const d1 = daemon._computeCoalescedTickDelay(45);
  const d2 = daemon._computeCoalescedTickDelay(45);
  const d3 = daemon._computeCoalescedTickDelay(45);
  assert.equal(d1, 45);
  assert.equal(d2, 90);
  assert.equal(d3, 180);
});

test('FSM 5: broadcastConfigRefresh converges all windows cleanly without half-torn state when superseded mid-flight', async () => {
  let liveCfg = {
    ...cdp.DEFAULT_CONFIG,
    language: 'zh-CN',
    omniModule: 'off',
    sidebarStudio: 'off',
    inlineDiff: 'off',
    wallpaper: 'off',
    promptSuggester: 'off',
    periodicModelPicker: 'off',
    mascot: 'off',
    homeLayout: 'default',
  };
  const daemon = makeMinimalDaemon({ cfg: liveCfg });
  daemon._cdp.readConfig = () => ({ ...liveCfg });
  daemon.channelOrchestrator._configSeq = 1;

  const seenLangsA = [];
  const seenLangsB = [];
  let releaseEntryA = null;
  let entryAStarted = false;

  const { entry: entryA } = makeMockEntry({
    wsUrl: 'ws://127.0.0.1:9999/page/A',
    pageId: 'A',
    evalHandler: async (expr) => {
      const m = /"language":"([^"]+)"/.exec(expr);
      if (m) seenLangsA.push(m[1]);
      if (!entryAStarted) {
        entryAStarted = true;
        await new Promise((r) => {
          releaseEntryA = r;
        });
      }
      return { refreshed: true, ok: true };
    },
  });
  const { entry: entryB } = makeMockEntry({
    wsUrl: 'ws://127.0.0.1:9999/page/B',
    pageId: 'B',
    evalHandler: async (expr) => {
      const m = /"language":"([^"]+)"/.exec(expr);
      if (m) seenLangsB.push(m[1]);
      return { refreshed: true, ok: true };
    },
  });
  entryA.sidebarHostVerified = true;
  entryB.sidebarHostVerified = true;
  daemon.sessionRegistry.sessions.set(entryA.wsUrl, entryA);
  daemon.sessionRegistry.sessions.set(entryB.wsUrl, entryB);

  // Start broadcast round 1 (language='vi', seq=1), paused mid-flight on entryA
  const p1 = daemon.broadcastConfigRefresh();
  while (!entryAStarted) {
    await new Promise((r) => setTimeout(r, 5));
  }

  // While round 1 is still in flight, switch language='en' (seq=2) and concurrently request round 2
  liveCfg = { ...liveCfg, language: 'en' };
  daemon.channelOrchestrator._configSeq = 2;
  const p2 = daemon.broadcastConfigRefresh();

  // Release entryA and wait for both rounds to converge
  releaseEntryA();
  await Promise.all([p1, p2]);

  // Both windows must converge to latest seq=2 and receive 'en' with no torn state
  assert.equal(entryA.appliedConfigSeq, 2);
  assert.equal(entryB.appliedConfigSeq, 2);
  assert.equal(seenLangsA[seenLangsA.length - 1], 'en');
  assert.equal(seenLangsB[seenLangsB.length - 1], 'en');
  assert.equal(entryA._configConvergenceDirty, false);
  assert.equal(entryB._configConvergenceDirty, false);
});

test('Security & Facade: isTrustedHostContext enforces fail-closed host boundaries & main.mjs facade preserves all 34 active exports + CHANNEL_REGISTRY', () => {
  const ctxMeta = { frameId: 'MAIN_F', isDefault: true, type: 'default' };
  const isoMeta = { frameId: 'MAIN_F', isDefault: false, type: 'isolated' };
  const subMeta = { frameId: 'SUB_F', isDefault: true, type: 'default' };
  const { entry } = makeMockEntry();
  entry.sidebarHostVerified = true;
  entry.sidebarHostContextId = 10;
  entry.sidebarDocument = 3;
  entry.contextFrames = new Map([
    [10, ctxMeta],
    [11, isoMeta],
    [12, subMeta],
  ]);

  assert.equal(isTrustedHostContext(entry, 10, 3, { expectedContext: ctxMeta }), true);
  assert.equal(isTrustedHostContext(entry, 10, 3, { stopped: true }), false, 'stopped daemon must fail-closed');
  assert.equal(isTrustedHostContext(entry, 10, 2), false, 'stale docGen must fail-closed');
  assert.equal(isTrustedHostContext(entry, 11, 3), false, 'isolated context must fail-closed');
  assert.equal(isTrustedHostContext(entry, 12, 3), false, 'subframe context must fail-closed');
  assert.equal(isTrustedHostContext(entry, 99, 3), false, 'unregistered context id must fail-closed');
  assert.equal(isTrustedHostContext(entry, 10, 3, { expectedContext: { ...ctxMeta } }), false, 'different context reference must fail-closed');

  entry.sidebarHostVerified = false;
  assert.equal(isTrustedHostContext(entry, 10, 3), false, 'unverified host must fail-closed');

  // Verify thin sidecars/daemon/main.mjs facade re-exports all 34 active named exports (OmniServer is lazily imported on demand)
  const expectedLegacyExports = [
    'DAEMON_SHUTDOWN_SIGNALS',
    'INLINE_DIFF_BINDING',
    'METRICS_BINDING',
    'OMNI_BINDING',
    'PrismDaemon',
    'REPO_BINDING',
    'SIDEBAR_BINDING',
    'SUGGESTER_BINDING',
    'USAGE_BINDING',
    'WALLPAPER_BINDING',
    'copyUpdatedRuntimeFromRepo',
    'discoverActivePort',
    'extractScopeKeyFromTitle',
    'extractScopeKeyFromUri',
    'hasRealUsageRecord',
    'isEligibleTarget',
    'isMainEntry',
    'isPrismDaemonCommandLine',
    'isPluginEnabledInHostConfig',
    'isSensitiveInlineDiffPath',
    'normalizeUsageScopeKey',
    'parseTasklistCsvImageName',
    'queryWindowsProcessImageNameSync',
    'readSafeInlineDiff',
    'registerDaemonShutdownSignals',
    'resolvePortFileCandidates',
    'resolveStorageGuardStatePath',
    'resolveUsageCachePath',
    'resolveUsageScopeKey',
    'sanitizeGitRemoteUrl',
    'sanitizeLogLine',
    'sanitizeSecretText',
    'verifyDaemonPidLockToken',
    'writeFileAtomicSync',
  ];
  for (const name of expectedLegacyExports) {
    assert.ok(Object.prototype.hasOwnProperty.call(daemonFacade, name), `main.mjs facade missing legacy export: ${name}`);
    assert.notEqual(daemonFacade[name], undefined, `main.mjs facade export ${name} must not be undefined`);
  }

  // Verify channel-coordinator consumes cdp.CHANNEL_REGISTRY channel list
  const daemon = makeMinimalDaemon();
  for (const ch of cdp.CHANNEL_REGISTRY) {
    const found = daemon.getRegisteredChannel(ch.id);
    assert.ok(found, `Channel coordinator must resolve CHANNEL_REGISTRY entry: ${ch.id}`);
    assert.equal(found.channel, ch.channel);
  }
});

test('Hot-reload P0: _readCdpTreeSig detects src/**/*.cjs edits, clears src require.cache on reload, and exports cdp.CONFIG_PATH', () => {
  // 1) cdp.CONFIG_PATH must be exported and match cdp.CONFIG_FILE
  assert.equal(typeof cdp.CONFIG_PATH, 'string');
  assert.ok(cdp.CONFIG_PATH.length > 0, 'cdp.CONFIG_PATH must be non-empty');
  assert.equal(cdp.CONFIG_PATH, cdp.CONFIG_FILE, 'cdp.CONFIG_PATH must match cdp.CONFIG_FILE');

  // 2) Isolated directory test: mutating src/utils/fs-safe.cjs changes _readCdpTreeSig and forces fresh CJS require
  const tmpDir = makeTempDir('prism-hotreload-tree-');
  try {
    fs.copyFileSync(path.join(ROOT_DIR, 'cdp.js'), path.join(tmpDir, 'cdp.js'));
    fs.copyFileSync(path.join(ROOT_DIR, 'package.json'), path.join(tmpDir, 'package.json'));
    fs.copyFileSync(path.join(ROOT_DIR, 'config.example.json'), path.join(tmpDir, 'config.example.json'));
    fs.copyFileSync(path.join(ROOT_DIR, 'style.css'), path.join(tmpDir, 'style.css'));
    fs.cpSync(path.join(ROOT_DIR, 'src'), path.join(tmpDir, 'src'), { recursive: true });
    for (const part of cdp.RUNTIME_PARTS) {
      const dst = path.join(tmpDir, part);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(ROOT_DIR, part), dst);
    }

    const daemon = new PrismDaemon({
      rootDir: tmpDir,
      silent: true,
      enableAutoUpdateTimer: false,
      enableStorageGuardTimer: false,
      bundleCachePath: false,
    });
    daemon.rebuildBundle();
    const sigBefore = daemon.channelOrchestrator._cdpFileSig;
    const cdpRefBefore = daemon._cdp;
    const targetModPath = path.join(tmpDir, 'src', 'config', 'schema.cjs');
    const resolvedBefore = require.resolve(targetModPath);
    const modExportsBefore = require.cache[resolvedBefore]?.exports;
    assert.ok(sigBefore && sigBefore.length > 0, '_readCdpTreeSig must produce non-empty signature');
    assert.ok(modExportsBefore, 'src/config/schema.cjs must be present in require.cache after initial load');
    assert.equal(daemon._resolveWatchedConfigPath(), path.resolve(cdpRefBefore.CONFIG_PATH));

    // Modify a nested src/**/*.cjs module (bump size + mtime) without touching top-level cdp.js
    const origSchema = fs.readFileSync(targetModPath, 'utf8');
    fs.writeFileSync(targetModPath, `${origSchema}\n// hot-reload-sentinel-v2\n`, 'utf8');
    const futureTime = new Date(Date.now() + 5000);
    fs.utimesSync(targetModPath, futureTime, futureTime);

    const sigAfter = daemon._readCdpTreeSig();
    assert.notEqual(sigAfter, sigBefore, '_readCdpTreeSig must change when src/**/*.cjs is edited');

    daemon.rebuildBundle();
    assert.notEqual(daemon._cdp, cdpRefBefore, 'rebuildBundle must reload cdp.js when src/**/*.cjs changes');
    const modExportsAfter = require.cache[resolvedBefore]?.exports;
    assert.ok(modExportsAfter, 'src/config/schema.cjs must be reloaded into require.cache');
    assert.notEqual(
      modExportsAfter,
      modExportsBefore,
      'Clearing src/**/*.cjs require.cache must produce a brand-new module reference'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 4B True Microkernel: PrismDaemon composes 4 isolated subsystems (0 prototype mixins) and drives all 16 channels from CHANNEL_REGISTRY', () => {
  const daemon = new PrismDaemon({
    rootDir: ROOT_DIR,
    silent: true,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
    bundleCachePath: false,
  });

  // 1) All 4 core subsystems + collaborators are composed as distinct class instances
  assert.ok(daemon.sessionRegistry instanceof SessionRegistry, 'daemon.sessionRegistry must be SessionRegistry');
  assert.ok(daemon.channelOrchestrator instanceof ChannelOrchestrator, 'daemon.channelOrchestrator must be ChannelOrchestrator');
  assert.ok(daemon.telemetrySubsystem instanceof TelemetrySubsystem, 'daemon.telemetrySubsystem must be TelemetrySubsystem');
  assert.ok(daemon.updateStorageSubsystem instanceof UpdateStorageSubsystem, 'daemon.updateStorageSubsystem must be UpdateStorageSubsystem');
  assert.ok(daemon.rpcDispatcher instanceof RpcDispatcher, 'daemon.rpcDispatcher must be RpcDispatcher');
  assert.ok(daemon.daemonLoop instanceof DaemonLoop, 'daemon.daemonLoop must be DaemonLoop');

  // 2) Encapsulated state ownership: each subsystem holds its own domain state without sharing a God Object prototype mixin or compat base
  assert.ok(daemon.sessionRegistry.sessions instanceof Map);
  assert.equal(daemon.updateStorageSubsystem.updateService, undefined);
  assert.ok(daemon.updateStorageSubsystem._storageGuardStateFile);
  assert.ok(daemon.telemetrySubsystem._quotaForceRefreshGuard);
  assert.equal(daemon.channelOrchestrator._channelStore.size, cdp.CHANNEL_REGISTRY.length);
  for (const ch of cdp.CHANNEL_REGISTRY) {
    assert.ok(
      daemon.channelOrchestrator._channelStore.has(ch.id),
      `ChannelOrchestrator._channelStore must track registry channel "${ch.id}"`
    );
    assert.equal(daemon.channelOrchestrator.getRegisteredChannel(ch.id)?.id, ch.id);
  }

  // 3) Table-driven channel expression slot isolation via ChannelOrchestrator
  const probeSample = '(() => { const targetHash = "p4bHash77"; return { ok: true }; })()';
  daemon.channelOrchestrator.setChannelExpr('periodicPicker', probeSample);
  assert.equal(daemon.channelOrchestrator.getChannelExpr('periodicPicker'), probeSample);
  assert.equal(daemon.channelOrchestrator.getChannelExprHash('periodicPicker'), 'p4bHash77');
  assert.equal(daemon.channelOrchestrator.getChannelHash('periodicPicker'), 'p4bHash77');

  // 4) Independent instances do not share mutable subsystem instances
  const daemon2 = new PrismDaemon({
    rootDir: ROOT_DIR,
    silent: true,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
    bundleCachePath: false,
  });
  assert.notEqual(daemon.sessionRegistry, daemon2.sessionRegistry);
  assert.notEqual(daemon.channelOrchestrator, daemon2.channelOrchestrator);
  assert.notEqual(daemon.telemetrySubsystem, daemon2.telemetrySubsystem);
  assert.notEqual(daemon.updateStorageSubsystem, daemon2.updateStorageSubsystem);
  assert.equal(daemon2.channelOrchestrator.getChannelExpr('periodicPicker'), '');
});

test('Phase 4D: all 19 channel builders wrap execution in structured try/catch error boundaries without throwing into host', () => {
  const allEnabledCfg = {
    ...cdp.DEFAULT_CONFIG,
    omniModule: 'on',
    sidebarStudio: 'on',
    wallpaperModule: 'on',
    suggesterModule: 'on',
    language: 'vi',
    periodicModelPicker: 'on',
    mascot: 'crab',
    homeLayout: 'studio',
    telemetryModule: 'on',
    effortSliderModule: 'on',
    workbenchEnhancer: 'on',
    contextMenu: true,
    projectPartitions: 'on',
    contextGuard: 'on',
    compactThreshold: '80',
    composerDrafts: 'on',
    hostPerf: 'on',
  };

  for (const ch of cdp.CHANNEL_REGISTRY) {
    const expr = ch._buildForReport(allEnabledCfg, { noDiskCache: true });
    assert.ok(typeof expr === 'string' && expr.length > 0, `Channel ${ch.id} must build non-empty expression`);
    assert.doesNotThrow(() => new vm.Script(expr), `Channel ${ch.id} expression with error boundary must parse cleanly`);
    assert.match(
      expr,
      new RegExp(`status:\\s*'error',\\s*channel:\\s*'${ch.id}'`),
      `Channel ${ch.id} expression must declare structured error boundary with channel: '${ch.id}'`
    );

    // Inject a hostile getter on window/document that throws synchronously inside the channel shell
    const bomb = new TypeError(`simulated-${ch.id}-crash`);
    const hostileDoc = new Proxy(
      {
        readyState: 'complete',
        title: 'Antigravity',
        documentElement: {
          setAttribute() { throw bomb; },
          getAttribute() { throw bomb; },
          removeAttribute() { throw bomb; },
        },
        body: { classList: { contains: () => true } },
        querySelector() { throw bomb; },
        querySelectorAll() { throw bomb; },
        getElementById() { throw bomb; },
        addEventListener() { throw bomb; },
      },
      {}
    );
    const trapExisting = {
      get codeHash() { throw bomb; },
      get __prismCodeHash() { throw bomb; },
      get destroyed() { throw bomb; },
      get getDebugState() { throw bomb; },
      get getState() { throw bomb; },
    };
    const hostileWin = {
      location: { href: 'vscode-file://vscode-app/workbench.html' },
      document: hostileDoc,
      __agPrism: { getState: () => ({ cfg: { sidebarStudio: 'on', omniModule: 'on', wallpaperModule: 'on', suggesterModule: 'on', homeLayout: 'studio', mascot: 'crab', telemetryModule: 'on', effortSliderModule: 'on', workbenchEnhancer: 'on', contextMenu: true, periodicModelPicker: 'on', projectPartitions: 'on', prismDock: 'on', contextGuard: 'on', compactThreshold: '80', composerDrafts: 'on', hostPerf: 'on', language: 'vi' } }) },
      __agPrismOmni: trapExisting,
      __agPrismSidebar: trapExisting,
      __agPrismInlineDiff: trapExisting,
      __agPrismWallpaper: trapExisting,
      __agPrismPeriodicPicker: trapExisting,
      __agPrismHomeStudioPanel: trapExisting,
      __agPrismRippleEngine: trapExisting,
      __agPrismSettingsPanel: trapExisting,
      __agDualMascotRig: trapExisting,
      __agPrismSuggester: trapExisting,
      __agPrismTelemetry: trapExisting,
      __agPrismEffortSlider: trapExisting,
      __agPrismHostEnhancer: trapExisting,
      __agPrismContextMenu: trapExisting,
      __agPrismProjectPartitions: trapExisting,
      __agPrismDock: trapExisting,
      __agPrismContextGuard: trapExisting,
      __agPrismComposerDrafts: trapExisting,
      __agPrismHostPerf: trapExisting,
    };
    hostileWin.self = hostileWin;
    hostileWin.top = hostileWin;
    hostileWin.window = hostileWin;
    hostileWin.globalThis = hostileWin;

    const res = vm.runInNewContext(expr, hostileWin);
    assert.equal(res?.ok, false, `Channel ${ch.id} crash must return ok:false`);
    assert.equal(res?.status, 'error', `Channel ${ch.id} crash must return status:'error'`);
    assert.equal(res?.channel, ch.id, `Channel ${ch.id} crash must tag channel:'${ch.id}'`);
    assert.ok(String(res?.error || '').includes(`simulated-${ch.id}-crash`), `Channel ${ch.id} must preserve error message`);
    assert.equal(typeof res?.stack, 'string');
    assert.ok(res.error.length <= 300 && res.stack.length <= 600);
  }
});

test('Phase 4D: session-fsm records sanitized lastError/lastFailAt/lastStage and channel-sync-engine logs crash stack without silent swallow', async () => {
  const { entry } = makeMockEntry();
  const fakeSecret = 'sk-' + 'SUPERSECRETTOKEN9876543210';
  const longHomeErr = `Crash at ${os.homedir()}\\secret\\file.js with ${fakeSecret} ` + 'x'.repeat(400);
  const t0 = 1_750_000_000_000;

  const st1 = recordChannelFailure(entry, 'wallpaper', { now: t0, error: longHomeErr, stage: 'heal' });
  assert.equal(st1.failCount, 1);
  assert.equal(st1.lastFailAt, t0);
  assert.equal(st1.lastStage, 'heal');
  assert.ok(st1.lastError.length <= CHANNEL_ERROR_MAX_CHARS, 'lastError must truncate to <= 240 chars');
  assert.equal(st1.lastError.includes(fakeSecret), false, 'lastError must redact secrets');
  assert.equal(st1.lastError.includes(os.homedir()), false, 'lastError must redact user home directory');
  assert.ok(st1.lastError.includes('<USER_HOME>'), 'lastError must mask user home directory as <USER_HOME>');

  // Recovery clears failCount/cooldown while retaining diagnostic snapshot
  recordChannelSuccess(entry, 'wallpaper', { codeHash: 'abc123' });
  const stRec = getChannelState(entry, 'wallpaper');
  assert.equal(stRec.failCount, 0);
  assert.equal(stRec.status, CHANNEL_FSM_STATES.MOUNTED);
  assert.equal(stRec.lastStage, 'heal');
  assert.equal(stRec.lastFailAt, t0);

  // End-to-end channel-sync-engine healSingleChannelOnEntry captures structured error & logs redacted diagnostics
  const logs = [];
  const { entry: healEntry } = makeMockEntry({
    evalHandler: async () => ({
      ok: false,
      status: 'error',
      channel: 'mascot',
      error: `Boom with ${fakeSecret} in ${os.homedir()}/foo`,
      stack: `Error: Boom\n  at mount (${os.homedir()}/foo:1:1)`,
    }),
  });
  const fakeOrch = {
    getCdp: () => cdp,
    ensureChannelExpr: () => '(() => {})()',
    getChannelExprHash: () => 'h1',
    getChannelCfgSig: () => 's1',
    redact: (s) => String(s || '').replace(fakeSecret, '***REDACTED***'),
    log: (m) => logs.push(m),
  };
  const mascotSpec = cdp.findChannel('mascot');
  await healSingleChannelOnEntry(fakeOrch, healEntry, mascotSpec, { ...cdp.DEFAULT_CONFIG, mascot: 'crab' }, null, {
    forceEval: true,
    now: t0 + 1000,
  });
  const msState = getChannelState(healEntry, 'mascot');
  assert.equal(msState.failCount, 1);
  assert.equal(msState.lastStage, 'heal');
  assert.equal(msState.lastFailAt, t0 + 1000);
  assert.equal(msState.lastError.includes(fakeSecret), false);
  assert.ok(msState.lastError.includes('Boom'));
  assert.equal(logs.length, 1, 'Structured channel crash must emit diagnostic log line');
  assert.ok(logs[0].includes('mascot') && logs[0].includes('[heal]'));
  assert.equal(logs[0].includes(fakeSecret), false);
});

test('Phase 4D: DaemonLogger rolls daemon.log -> daemon.log.1 at 512 KB without erasing pre-crash logs', () => {
  const tmpDir = makeTempDir('prism-rolling-log-');
  try {
    const logFile = path.join(tmpDir, 'daemon.log');
    const backupFile = `${logFile}.1`;
    assert.equal(DAEMON_LOG_MAX_BYTES, 512 * 1024);

    // 1) Pre-seed daemon.log right at 512 KB with a critical pre-crash marker at the tail
    const preCrashMarker = 'CRITICAL-PRE-CRASH-SNAPSHOT-LINE-001';
    const filler = 'A'.repeat(DAEMON_LOG_MAX_BYTES - preCrashMarker.length - 16) + '\n' + preCrashMarker + '\n';
    fs.writeFileSync(logFile, filler, { encoding: 'utf8', mode: 0o600 });

    const logger = new DaemonLogger({ logFile, silent: false });
    const postRollMarker = 'POST-ROLLOVER-FRESH-LINE-002';
    logger.log(postRollMarker);

    assert.equal(fs.existsSync(backupFile), true, 'Exceeding 512 KB must rotate daemon.log to daemon.log.1');
    assert.equal(fs.existsSync(logFile), true, 'Fresh daemon.log must exist after rotation');
    const backupContent = fs.readFileSync(backupFile, 'utf8');
    const freshContent = fs.readFileSync(logFile, 'utf8');
    assert.ok(backupContent.includes(preCrashMarker), 'daemon.log.1 must preserve pre-crash log lines');
    assert.ok(freshContent.includes(postRollMarker), 'New daemon.log must contain the post-rotation line');
    assert.equal(freshContent.includes(preCrashMarker), false, 'New daemon.log must start fresh after rotation');
    assert.ok(fs.statSync(logFile).size < 4096, 'Fresh daemon.log size must reset near 0');

    // 2) Second rotation overwrites stale daemon.log.1 cleanly with latest batch
    const loggerSmall = new DaemonLogger({ logFile, silent: false, maxBytes: 256 });
    loggerSmall.log('SECOND-GEN-LINE-A-' + 'B'.repeat(200));
    loggerSmall.log('THIRD-GEN-LINE-C');
    const backupContent2 = fs.readFileSync(backupFile, 'utf8');
    const freshContent2 = fs.readFileSync(logFile, 'utf8');
    assert.ok(backupContent2.includes('SECOND-GEN-LINE-A'), 'Second rollover must replace old daemon.log.1 atomically');
    assert.ok(freshContent2.includes('THIRD-GEN-LINE-C'), 'Latest log line must land in fresh daemon.log');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(logFile).mode & 0o777, 0o600);
      assert.equal(fs.statSync(backupFile).mode & 0o777, 0o600);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('RpcDispatcher handleMetricsBinding sanitizes secrets in catch error payloads', async () => {
  const sentExprs = [];
  const fakeEntry = {
    mainFrameId: 'frame-1',
    hasFrameTree: true,
    sidebarHostVerified: true,
    contextFrames: new Map([[1, { isDefault: true, type: 'default', frameId: 'frame-1' }]]),
    session: {
      closed: false,
      async send(method, params) {
        if (method === 'Runtime.evaluate') sentExprs.push(params.expression);
        return { result: { value: undefined } };
      },
    },
  };
  const fakeSecret = 'sk-metricsSecretLeak9876543210';
  const fakeTokenUrl = 'https://user:pass123@127.0.0.1:4321/api?token=topsecret999';
  const dispatcher = new RpcDispatcher({
    getCdp: () => null,
    telemetrySubsystem: {
      _customMetricsProvider: null,
      _telemetryInFlight: 0,
      isDisabled: () => false,
      beginActivity() { this._telemetryInFlight += 1; },
      endActivity() { this._telemetryInFlight -= 1; },
      releaseIdle() {},
      async ensureMetricsCollector() {
        return async () => {
          throw new Error(`Upstream failed at ${fakeTokenUrl} with Authorization: Bearer ${fakeSecret}`);
        };
      },
    },
  });

  await dispatcher.handleBindingCall(fakeEntry, {
    name: '__agPrismMetricsCall',
    payload: JSON.stringify({ id: 77, input: {} }),
    executionContextId: 1,
  });

  assert.equal(sentExprs.length, 1);
  assert.equal(sentExprs[0].includes(fakeSecret), false, 'metrics catch payload must redact sk-/Bearer secrets');
  assert.equal(sentExprs[0].includes('pass123'), false, 'metrics catch payload must redact URL basic auth');
  assert.equal(sentExprs[0].includes('topsecret999'), false, 'metrics catch payload must redact URL query token');
  let resolvedId = null;
  let resolvedPayload = null;
  vm.runInNewContext(sentExprs[0], {
    window: {
      __agPrismMetricsResolve(id, data) {
        resolvedId = id;
        resolvedPayload = data;
      },
    },
  });
  assert.equal(resolvedId, 77);
  assert.equal(resolvedPayload?.connection, 'offline');
  assert.equal(typeof resolvedPayload?.error, 'string');
  assert.equal(resolvedPayload.error.includes(fakeSecret), false);
  assert.equal(resolvedPayload.error.includes('pass123'), false);
  assert.equal(resolvedPayload.error.includes('topsecret999'), false);
  assert.ok(resolvedPayload.error.includes('https://***@'));
  assert.ok(resolvedPayload.error.includes('<REDACTED>'));
  assert.ok(resolvedPayload.error.includes('***REDACTED***'));
});

test('Session heal: probe timeout backs off without closing live session until 3 consecutive timeouts, then resets on recovery', async () => {
  const logs = [];
  const daemon = makeMinimalDaemon();
  daemon.log = (m) => logs.push(m);
  let shouldTimeout = true;
  let injectCount = 0;
  const { entry } = makeMockEntry({
    evalHandler: async (expr) => {
      if (expr === daemon.channelOrchestrator.injectExpr) {
        injectCount += 1;
        return { status: 'ok' };
      }
      if (shouldTimeout) throw new Error('CDP Runtime.evaluate timeout');
      return {
        ready: true,
        isHostDom: true,
        href: 'vscode-file://vscode-app/workbench.html',
        title: 'Antigravity',
        prismAttr: cdp.PLUGIN_VERSION,
        hasPrism: true,
        hasRepoBridge: true,
        hasUsageBridge: true,
        codeHash: daemon.channelOrchestrator.codeHash,
      };
    },
  });
  daemon.sessionRegistry.sessions.set(entry.wsUrl, entry);

  // 1st & 2nd forced timeouts keep session alive and set backoff
  const t1 = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(t1.alive, true);
  assert.equal(t1.timedOut, true);
  assert.equal(entry.session.closed, false);
  assert.equal(daemon.sessionRegistry.sessions.has(entry.wsUrl), true);
  assert.equal(entry.probeTimeoutStreak, 1);

  // Non-forced tick during backoff skips probing completely
  const skipRes = await daemon.verifyAndHealEntry(entry, false);
  assert.equal(skipRes.skipped, true);
  assert.equal(skipRes.timedOut, true);

  // 2nd timeout -> still alive
  const t2 = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(t2.alive, true);
  assert.equal(entry.probeTimeoutStreak, 2);
  assert.equal(entry.session.closed, false);
  assert.equal(injectCount, 0, 'Timeout must not trigger Ch1 reinjection storm');

  // Probe recovers -> streak & backoff reset to 0
  shouldTimeout = false;
  const okRes = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(okRes.alive, true);
  assert.equal(okRes.ready, true);
  assert.equal(entry.probeTimeoutStreak, 0);
  assert.equal(entry.probeTimeoutBackoffUntil, 0);

  // 3 consecutive timeouts -> closes & removes session with explicit log
  shouldTimeout = true;
  await daemon.verifyAndHealEntry(entry, true);
  await daemon.verifyAndHealEntry(entry, true);
  const t3 = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(t3.alive, false);
  assert.equal(entry.session.closed, true);
  assert.equal(daemon.sessionRegistry.sessions.has(entry.wsUrl), false);
  assert.ok(logs.some((l) => l.includes('Health probe timeout (1/3)')));
  assert.ok(logs.some((l) => l.includes('repeated probe timeouts')));
});

test('RelaunchGuard: resetShortcutBackoff(no-port) preserves 5-minute shortcut throttle across 20 ticks', async () => {
  const { RelaunchGuard } = await import('../src/daemon/relaunch-guard.mjs');
  let syncCalls = 0;
  const logs = [];
  const rg = new RelaunchGuard({
    rootDir: ROOT_DIR,
    noPortRelaunchThresholdMs: 8000,
    shortcutCheckIntervalMs: 300000,
    relaunchHooks: {
      syncShortcuts: async () => {
        syncCalls += 1;
        return { matched: 1, patched: [], skipped: [], alreadySet: ['a.lnk'] };
      },
      detectHost: async () => null,
    },
    isRunning: () => true,
    hasLoopTimer: () => true,
    log: (m) => logs.push(m),
  });

  for (let i = 0; i < 20; i += 1) {
    rg.resetShortcutBackoff('no-port');
    await rg.handleMissingCdpPort();
  }
  assert.equal(syncCalls, 1, '20 consecutive no-port ticks within 5 minutes must sync shortcuts at most once');
  assert.ok(logs.filter((l) => l.includes('Reset shortcut backoff')).length <= 1, 'Must not spam no-port backoff reset logs every tick');
});

test('readCliPollIntervalMs parses valid integer pollIntervalMs within [500, 60000] and rejects invalid values', async () => {
  const { readCliPollIntervalMs } = await import('../src/daemon/index.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-poll-ms-'));
  try {
    assert.equal(readCliPollIntervalMs(tmp), undefined);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ pollIntervalMs: 3500 }), 'utf8');
    assert.equal(readCliPollIntervalMs(tmp), 3500);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ pollIntervalMs: 100 }), 'utf8');
    assert.equal(readCliPollIntervalMs(tmp), undefined);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ pollIntervalMs: 70000 }), 'utf8');
    assert.equal(readCliPollIntervalMs(tmp), undefined);
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ pollIntervalMs: 1200.5 }), 'utf8');
    assert.equal(readCliPollIntervalMs(tmp), undefined);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Phase 4 Waves 1.3 & 1.4: request-mascot-stage RPC delivers WebGL2 mascot stage on demand and Ch1 eliminates runtime :is() expander', async () => {
  const daemon = new PrismDaemon({
    rootDir: ROOT_DIR,
    bundleCachePath: false,
    silent: true,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
  });
  const evalCalls = [];
  const fakeEntry = {
    pageId: 'P-MASCOT-STAGE',
    sidebarHostVerified: true,
    sidebarDocument: 1,
    sidebarVerifiedDocument: 1,
    sidebarHostContextId: 7,
    mainFrameId: 'F-MAIN',
    hasFrameTree: true,
    contextFrames: new Map([[7, { isDefault: true, type: 'default', frameId: 'F-MAIN', docGen: 1 }]]),
    session: {
      closed: false,
      send: async (method, params) => {
        evalCalls.push({ method, params });
        if (params.expression.includes('__agOctopathStageWebGL')) {
          return { result: { value: { ok: true, codeHash: 'stageHash42' } } };
        }
        return { result: { value: undefined } };
      },
    },
  };

  await daemon.handleBindingCall(fakeEntry, {
    name: '__agPrismRepoCall',
    payload: JSON.stringify({ id: 91, action: 'request-mascot-stage' }),
    executionContextId: 7,
  });

  const stageEval = evalCalls.find((c) => c.method === 'Runtime.evaluate' && c.params.expression.includes('__agOctopathStageWebGL'));
  assert.ok(stageEval, 'request-mascot-stage must evaluate mascot stage bundle into page');
  assert.equal(stageEval.params.contextId, 7);
  const resolveEval = evalCalls.find((c) => c.method === 'Runtime.evaluate' && c.params.expression.includes('__agPrismRepoBridge.resolve(91'));
  assert.ok(resolveEval, 'request-mascot-stage must resolve __agPrismRepoBridge Promise');
  assert.ok(resolveEval.params.expression.includes('"stageHash42"'));

  // Compile-time :is() expansion: Ch1 wrapper has zero runtime :is() expansion loop
  const ch1Tpl = fs.readFileSync(path.join(ROOT_DIR, 'src', 'compiler', 'ch1-templates.cjs'), 'utf8');
  assert.equal(ch1Tpl.includes("includes(':is(')"), false, 'ch1-templates.cjs must not ship runtime :is() parser');
});

test('Disk upgrade daemon auto-restart: channel-set drift, external disk ESM drift, spawn failure, --once & unsafe entrypoint bounds', async () => {
  const workDir = makeTempDir('prism-disk-drift-');
  const pluginDir = path.join(workDir, 'plugin');
  fs.mkdirSync(path.join(pluginDir, 'sidecars', 'daemon'), { recursive: true });
  fs.mkdirSync(path.join(pluginDir, 'src', 'daemon'), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs'), '// stub entry\n', 'utf8');
  fs.writeFileSync(path.join(pluginDir, 'src', 'daemon', 'loop.mjs'), 'export const rev = 1;\n', 'utf8');
  fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ name: 'agy-prism-studio', version: '1.0.9-beta.2' }) + '\n', 'utf8');

  const writeCdpStub = (ver, channelIds) => {
    const reg = channelIds.map((id) => ({ id, channel: id, label: id, isEnabled: () => false, build: () => '' }));
    fs.writeFileSync(
      path.join(pluginDir, 'cdp.js'),
      `module.exports = {
        PLUGIN_VERSION: ${JSON.stringify(ver)},
        CONFIG_FILE: ${JSON.stringify(path.join(pluginDir, 'config.json'))},
        CONFIG_PATH: ${JSON.stringify(path.join(pluginDir, 'config.json'))},
        DEFAULT_CONFIG: {},
        CHANNEL_REGISTRY: ${JSON.stringify(reg)}.map((c) => ({ ...c, isEnabled: () => false, build: () => '' })),
        readConfig: () => ({}),
        validateConfigEntry: () => true,
        buildInjectExpression: () => '(()=>{})()',
        buildConfigRefreshExpression: () => '(()=>({refreshed:true}))()',
      };\n`,
      'utf8'
    );
  };
  writeCdpStub('1.0.9-beta.2', ['main', 'homeStudio', 'telemetry']);

  try {
    // 1) CHANNEL_REGISTRY channel-set drift via rebuildBundle -> handleCdpReloaded auto-triggers restart
    const chEvents = [];
    const chDone = new Promise((resolve) => {
      const daemonCh = new PrismDaemon({
        rootDir: pluginDir,
        silent: true,
        enableStorageGuardTimer: false,
        _testRestartHooks: {
          allowInTest: true,
          delayMs: 5,
          argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs')],
          execArgv: [],
          stop: async () => { chEvents.push('stop'); },
          spawn: () => { chEvents.push('spawn'); return { on() {}, unref() {} }; },
          exit: (c) => { chEvents.push(`exit:${c}`); resolve(); },
        },
      });
      writeCdpStub('1.0.9-beta.2', ['main', 'homeStudio', 'telemetry', 'extraChannel']);
      daemonCh.rebuildBundle({ forceReloadCdp: true });
    });
    await chDone;
    assert.deepEqual(chEvents, ['stop', 'spawn', 'exit:0']);

    // 2) External disk ESM overwrite -> restart after computeCoreEsmSignature changes & stabilizes
    const sigBefore = computeCoreEsmSignature(pluginDir);
    assert.equal(sigBefore.length, 24);
    const driftEvents = [];
    const driftDone = new Promise((resolve) => {
      const daemonDrift = new PrismDaemon({
        rootDir: pluginDir,
        silent: true,
        enableStorageGuardTimer: false,
        _testRestartHooks: {
          allowInTest: true,
          delayMs: 5,
          driftConfirmMs: 20,
          argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs')],
          execArgv: [],
          stop: async () => { driftEvents.push('stop'); },
          spawn: () => { driftEvents.push('spawn'); return { on() {}, unref() {} }; },
          exit: (c) => { driftEvents.push(`exit:${c}`); resolve(); },
        },
      });
      fs.writeFileSync(path.join(pluginDir, 'src', 'daemon', 'loop.mjs'), 'export const rev = 999;\n', 'utf8');
      assert.notEqual(computeCoreEsmSignature(pluginDir), sigBefore);
      const chk = daemonDrift.checkCoreRuntimeDrift({ force: true });
      assert.equal(chk.drifted, true);
      assert.equal(chk.reason, 'core-esm-drift');
      assert.equal(chk.confirming, true);
    });
    await driftDone;
    assert.deepEqual(driftEvents, ['stop', 'spawn', 'exit:0']);

    // 3) Spawn failure calls exit(1); --once and outside-root entrypoints are skipped safely
    let errExitCode = null;
    const errDone = new Promise((resolve) => {
      const daemonErr = new PrismDaemon({
        rootDir: pluginDir,
        silent: true,
        enableStorageGuardTimer: false,
        _testRestartHooks: {
          allowInTest: true,
          delayMs: 5,
          argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs')],
          execArgv: [],
          stop: async () => {},
          spawn: () => { throw new Error('EACCES'); },
          exit: (c) => { errExitCode = c; resolve(); },
        },
      });
      daemonErr.scheduleDaemonRestart({ reason: 'spawn-fail-test' });
    });
    await errDone;
    assert.equal(errExitCode, 1);

    const daemonOnce = new PrismDaemon({
      rootDir: pluginDir,
      silent: true,
      enableStorageGuardTimer: false,
      _testRestartHooks: {
        allowInTest: true,
        argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs'), '--once'],
      },
    });
    assert.equal(daemonOnce.scheduleDaemonRestart({ reason: 'once-test' }).skipped, 'once_mode');

    const outsideEntry = path.join(workDir, 'evil-entry.mjs');
    fs.writeFileSync(outsideEntry, '// outside\n', 'utf8');
    const daemonUnsafe = new PrismDaemon({
      rootDir: pluginDir,
      silent: true,
      enableStorageGuardTimer: false,
      _testRestartHooks: {
        allowInTest: true,
        argv: [process.execPath, outsideEntry],
      },
    });
    assert.equal(daemonUnsafe.scheduleDaemonRestart({ reason: 'outside-test' }).skipped, 'unsafe_entrypoint');

    const subSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'daemon', 'update-storage-subsystem.mjs'), 'utf8');
    assert.equal(/taskkill|Stop-Process|SIGKILL/i.test(subSrc), false);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('RelaunchGuard: macOS cold-start silent auto-relaunch handles login/update race with circuit breaker & opt-out', async () => {
  const { RelaunchGuard } = await import('../src/daemon/relaunch-guard.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-rg-mac-auto-'));
  const mirrorDir = path.join(tmpDir, 'mirror');
  fs.mkdirSync(mirrorDir, { recursive: true });
  const missingPortFile = path.join(tmpDir, 'DevToolsActivePort');
  try {
    const makeGuard = ({ host, cfg = {}, platform = 'darwin', env = {}, maxAgeMs = 45000 } = {}) => {
      fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify(cfg, null, 2));
      const logs = [];
      const prompts = [];
      const spawns = [];
      const rg = new RelaunchGuard({
        rootDir: tmpDir,
        portFile: missingPortFile,
        noPortRelaunchThresholdMs: 50,
        macColdStartAutoRelaunchMaxAgeMs: maxAgeMs,
        getCdp: () => cdp,
        isRunning: () => true,
        hasLoopTimer: () => true,
        log: (m) => logs.push(m),
        relaunchHooks: {
          platform,
          env,
          stateExtraDirs: [mirrorDir],
          detectHost: async () => host,
          syncShortcuts: async () => ({ matched: 0, patched: [], skipped: [], alreadySet: [] }),
          promptUser: async (o) => {
            prompts.push(o);
            return false;
          },
          spawnRelaunch: async (t) => {
            spawns.push(t);
            return { spawned: true, method: 'mock-nohup' };
          },
        },
      });
      rg._noPortSinceMs = Date.now() - 10000;
      return { rg, logs, prompts, spawns };
    };

    // 1) Fresh bare macOS launch (age=18s <= 45s) silently auto-relaunches with 0 modal prompts
    const freshHost = {
      pid: 475,
      startMs: Date.now() - 18000,
      exePath: '/Applications/Antigravity.app',
      commandLine: '/Applications/Antigravity.app/Contents/MacOS/Antigravity',
      hasDebugPortSwitch: false,
      hasDebugPipeSwitch: false,
    };
    const r1 = makeGuard({ host: freshHost });
    await r1.rg.handleMissingCdpPort();
    assert.equal(r1.prompts.length, 0, 'fresh macOS bare launch must skip modal prompt');
    assert.equal(r1.spawns.length, 1, 'fresh macOS bare launch must trigger detached relaunch helper');
    assert.equal(r1.spawns[0].hostPid, 475);
    assert.ok(r1.logs.some((l) => l.includes('triggered silent auto-relaunch')));
    const state1 = JSON.parse(fs.readFileSync(path.join(tmpDir, '.relaunch-prompt-state.json'), 'utf8'));
    assert.equal(state1.decision, 'auto-relaunch');
    assert.equal(state1.autoRelaunchAttempts.length, 1);

    // 2) Second bare PID within 60s cooldown trips circuit breaker & falls back to prompt (no loop)
    const retryHost = { ...freshHost, pid: 476, startMs: Date.now() - 15000 };
    const r2 = makeGuard({ host: retryHost });
    await r2.rg.handleMissingCdpPort();
    assert.equal(r2.spawns.length, 0, 'cooldown must block immediate repeated silent auto-relaunch');
    assert.equal(r2.prompts.length, 1, 'cooldown fallback must prompt user once instead of looping');
    assert.ok(r2.logs.some((l) => l.includes('(cooldown); falling back to prompt')));

    // 3) Burst-limit deduplicates mirrored state files & trips at >=3 attempts within 10 min
    const now = Date.now();
    const seeded = {
      hostPid: 400,
      startTimeMs: now - 500000,
      promptedKeys: [],
      autoRelaunchAttempts: [now - 300000, now - 200000, now - 100000],
      decision: 'auto-relaunch',
      updatedAt: now - 100000,
    };
    fs.writeFileSync(path.join(tmpDir, '.relaunch-prompt-state.json'), JSON.stringify(seeded));
    fs.writeFileSync(path.join(mirrorDir, '.relaunch-prompt-state.json'), JSON.stringify(seeded));
    const cbBurst = cdp.evaluateAutoRelaunchCircuitBreaker(tmpDir, now, [mirrorDir]);
    assert.equal(cbBurst.allowed, false);
    assert.equal(cbBurst.reason, 'burst-limit');
    assert.equal(cbBurst.count, 3, 'mirrored state files must deduplicate identical timestamps');

    // Clear state files helper so local 24h decline cooldown does not leak across independent opt-out/boundary cases
    const clearState = () => {
      fs.rmSync(path.join(tmpDir, '.relaunch-prompt-state.json'), { force: true });
      fs.rmSync(path.join(mirrorDir, '.relaunch-prompt-state.json'), { force: true });
    };

    // 4) Config opt-out (autoRelaunchOnBareLaunch: false) falls back to prompt
    clearState();
    const rOptOut = makeGuard({ host: { ...freshHost, pid: 477 }, cfg: { autoRelaunchOnBareLaunch: false } });
    await rOptOut.rg.handleMissingCdpPort();
    assert.equal(rOptOut.spawns.length, 0);
    assert.equal(rOptOut.prompts.length, 1);

    // 5) Env opt-out (AG_PRISM_NO_AUTO_RELAUNCH=1) falls back to prompt
    clearState();
    const rEnvOut = makeGuard({ host: { ...freshHost, pid: 478 }, env: { AG_PRISM_NO_AUTO_RELAUNCH: '1' } });
    await rEnvOut.rg.handleMissingCdpPort();
    assert.equal(rEnvOut.spawns.length, 0);
    assert.equal(rEnvOut.prompts.length, 1);

    // 6) Active session older than cold-start window (>45s) never auto-relaunches silently
    clearState();
    const oldHost = { ...freshHost, pid: 479, startMs: Date.now() - 60000 };
    const rOld = makeGuard({ host: oldHost });
    await rOld.rg.handleMissingCdpPort();
    assert.equal(rOld.spawns.length, 0);
    assert.equal(rOld.prompts.length, 1);

    // 7) Non-macOS platform never runs macOS silent auto-relaunch path
    clearState();
    const rLinux = makeGuard({ host: { ...freshHost, pid: 480 }, platform: 'linux' });
    await rLinux.rg.handleMissingCdpPort();
    assert.equal(rLinux.spawns.length, 0);
    assert.equal(rLinux.prompts.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
