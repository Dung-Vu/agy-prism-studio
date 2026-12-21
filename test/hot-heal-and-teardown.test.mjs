import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import { DaemonLoop } from '../src/daemon/daemon-loop.mjs';
import { DaemonLogger } from '../src/daemon/logger.mjs';
import { PrismDaemon } from '../src/daemon/index.mjs';
import {
  normalizePinnedAddresses,
  createPinnedLookup,
  isLanModelEndpoint,
  isRemoteInsecureHttpWithCredentials,
  verifyOutboundUrlSafety,
  pinnedOutboundRequest,
} from '../src/security/net-guard.mjs';
import { AiProfileStore, validateUpstreamUrl } from '../vendor/prompt-suggester/ai-profile-store.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const { TELEMETRY_REMOVE_EXPRESSION } = require(path.join(ROOT, 'src', 'channels', 'channel-teardowns.cjs'));
const { createBundleCache } = require(path.join(ROOT, 'src', 'compiler', 'bundle-cache.cjs'));
const { createCh1Compiler } = require(path.join(ROOT, 'src', 'compiler', 'ch1-bundle.cjs'));
const { createCh1Templates } = require(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'));

function mkTmp(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

test('#448 hot-heal repeated version mismatch stops reinjection, recovers after repair, and resets on navigation', async (t) => {
  const daemon = new PrismDaemon({ rootDir: ROOT, silent: true, enableStorageGuardTimer: false, bundleCachePath: false });
  t.after(() => daemon.stop(false, { skipAutoArchive: true }));
  const mockInject = '/* mock-ch1-inject */';
  daemon.channelOrchestrator.injectExpr = mockInject;
  daemon.channelOrchestrator.codeHash = 'hash-v1';
  const offCfg = {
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
    projectPartitions: 'off',
    rippleEngine: 'off',
    prismDock: 'off',
    contextGuard: 'off',
    composerDrafts: 'off',
    hostPerf: 'off',
  };
  daemon._cdp = { ...cdp, readConfig: () => offCfg };
  let count = 0;
  let version = 'old-version';
  const entry = {
    wsUrl: 'ws://127.0.0.1:9222/devtools/page/test-448',
    pageId: 'test-448',
    title: 'Antigravity',
    url: 'vscode-file://vscode-app/workbench.html',
    mainFrameId: 'MAIN_F',
    contextFrames: new Map([[1, { frameId: 'MAIN_F', isDefault: true, type: 'default' }]]),
    sidebarDocument: 1,
    session: {
      closed: false,
      send: async () => ({}),
      evaluate: async (expr) => {
        if (expr === mockInject) {
          count += 1;
          return { status: 'ok' };
        }
        return {
          ready: true,
          isHostDom: true,
          hasPrism: true,
          prismAttr: version,
          hasRepoBridge: true,
          hasUsageBridge: true,
        };
      },
      close: () => {},
    },
  };
  const tick = () => daemon.verifyAndHealEntry(entry, true);
  for (let i = 0; i < 9; i += 1) await tick();
  assert.equal(count, 3, 'Circuit breaker must stop reinjecting after 3 identical version mismatches');
  assert.equal((await tick()).versionMismatch, true);
  entry.sidebarDocument += 1;
  await tick();
  assert.equal(count, 4, 'Navigation to new sidebarDocument must reset version mismatch circuit');
  version = cdp.PLUGIN_VERSION;
  assert.equal((await tick()).ready, true);
  assert.equal(entry.versionMismatch, null);
  version = 'old-version';
  await tick();
  assert.equal(count, 5, 'Circuit must resume healing if mismatch recurs after recovery');
  await daemon.stop(false, { skipAutoArchive: true });
});

test('5359d826: DaemonLoop poll timer counts _tick() rejections and rate-limits redacted warning logs', async (t) => {
  const tmpDir = mkTmp('prism-loop-tick-err-');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const logFile = path.join(tmpDir, 'daemon.log');
  const logger = new DaemonLogger({ logFile, silent: false });
  const secretPath = path.join(os.homedir(), 'secret-dir', 'token.json');
  const loop = new DaemonLoop({
    pollIntervalMs: 200,
    logger,
    invokeTick: async () => {
      throw new Error(`boom sk-ticksecret123456 http://user:pass@127.0.0.1:7890 ${secretPath}`);
    },
  });
  const pendingCbs = [];
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  try {
    globalThis.setTimeout = (fn) => {
      pendingCbs.push(fn);
      return pendingCbs.length;
    };
    globalThis.clearTimeout = () => {};
    loop.running = true;
    loop._scheduleNextPollTimer();
    for (let i = 0; i < 20; i += 1) {
      const cb = pendingCbs.shift();
      assert.equal(typeof cb, 'function');
      await cb();
    }
    loop.running = false;
    assert.equal(loop._tickErrors, 20);
    const lines = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
    assert.equal(lines.length, 2, `Expected rate-limited logs at #1 and #20, got:\n${lines.join('\n')}`);
    assert.match(lines[0], /\[!\] tick failed \(#1\):/);
    assert.match(lines[1], /\[!\] tick failed \(#20\):/);
    const joined = lines.join('\n');
    assert.equal(joined.includes('sk-ticksecret123456'), false);
    assert.equal(joined.includes('user:pass'), false);
    assert.equal(joined.toLowerCase().includes(os.homedir().toLowerCase()), false);
    assert.ok(joined.includes('<USER_HOME>'));
  } finally {
    loop.running = false;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

test('716cf900: TELEMETRY_REMOVE_EXPRESSION cleans renderer RPC, lazy quota, and shared metrics globals', () => {
  const keys = ['__agPrismRendererRpc', '__agPrismLazyQuota', '__agPrismMetricsLast', '__agPrismMetricsInflight'];
  const win = {};
  const sandbox = { window: win, document: { querySelectorAll: () => [] } };
  sandbox.globalThis = sandbox;
  for (const k of keys) {
    win[k] = { marker: k };
    sandbox[k] = { marker: k };
  }
  const res = vm.runInNewContext(TELEMETRY_REMOVE_EXPRESSION, sandbox);
  assert.equal(res.ok, true);
  for (const k of keys) {
    assert.equal(k in win, false, `window.${k} must be deleted on telemetry teardown`);
    assert.equal(k in sandbox, false, `globalThis.${k} must be deleted on telemetry teardown`);
  }
});

test('#461: sharded bundle-cache confirms per-shard writes without falsely marking failed shards cached', (t) => {
  const tmpDir = mkTmp('prism-shard-confirm-');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const shardDir = path.join(tmpDir, '.bundle-cache');
  fs.mkdirSync(shardDir, { recursive: true });
  // Place a directory where ch-hostPerf.json would be written so only that shard fails atomically
  fs.mkdirSync(path.join(shardDir, 'ch-hostPerf.json'), { recursive: true });
  const srcA = path.join(tmpDir, 'a.js');
  const srcB = path.join(tmpDir, 'b.js');
  fs.writeFileSync(srcA, 'console.log("a");', 'utf8');
  fs.writeFileSync(srcB, 'console.log("b");', 'utf8');

  const compiler = createCh1Compiler({ rootDir: ROOT });
  const templates = createCh1Templates({ rootDir: ROOT, pluginVersion: cdp.PLUGIN_VERSION, compiler });
  const cache = createBundleCache({
    rootDir: ROOT,
    pluginVersion: cdp.PLUGIN_VERSION,
    compiler,
    templates,
    readConfig: () => cdp.readConfig(),
  });
  const toEntry = (assets, sourceHash) => ({
    sourceHash,
    codeHash: assets.codeHash,
    minRuntime: assets.minRuntime,
    payloadSha256: require(path.join(ROOT, 'src', 'utils', 'fs-safe.cjs')).sha256Text(`${assets.codeHash}\0${assets.minRuntime}`),
    updatedAt: Date.now(),
  });
  const fromEntry = (ent) => ({ codeHash: ent.codeHash, minRuntime: ent.minRuntime });
  const opts = { cachePath: shardDir, deferCacheWrite: true, sharded: true };
  let compilesPerf = 0;
  let compilesCtx = 0;
  cache.resolveChannelAssetsWithDiskCache({
    channelName: 'hostPerf',
    sig: 's1',
    fileEntries: [{ rel: 'a.js', fullPath: srcA }],
    opts,
    compileFn: () => {
      compilesPerf += 1;
      const code = '/* hostPerf */';
      return { minRuntime: code, codeHash: require(path.join(ROOT, 'src', 'utils', 'fs-safe.cjs')).computeHash(code) };
    },
    toCacheEntry: toEntry,
    fromCacheEntry: fromEntry,
  });
  cache.resolveChannelAssetsWithDiskCache({
    channelName: 'contextGuard',
    sig: 's2',
    fileEntries: [{ rel: 'b.js', fullPath: srcB }],
    opts,
    compileFn: () => {
      compilesCtx += 1;
      const code = '/* contextGuard */';
      return { minRuntime: code, codeHash: require(path.join(ROOT, 'src', 'utils', 'fs-safe.cjs')).computeHash(code) };
    },
    toCacheEntry: toEntry,
    fromCacheEntry: fromEntry,
  });
  assert.equal(cache.flushPendingBundleCache(), true, 'Flush returns true when at least one shard persists');
  assert.equal(fs.existsSync(path.join(shardDir, 'ch-contextGuard.json')), true);
  assert.equal(compilesPerf, 1);
  assert.equal(compilesCtx, 1);
  // Remove blocking dir and resolve again: hostPerf was NOT falsely marked cached, so it persists now
  fs.rmSync(path.join(shardDir, 'ch-hostPerf.json'), { recursive: true, force: true });
  cache.resolveChannelAssetsWithDiskCache({
    channelName: 'hostPerf',
    sig: 's1',
    fileEntries: [{ rel: 'a.js', fullPath: srcA }],
    opts: { cachePath: shardDir, deferCacheWrite: false, sharded: true },
    compileFn: () => {
      const code = '/* hostPerf */';
      return { minRuntime: code, codeHash: require(path.join(ROOT, 'src', 'utils', 'fs-safe.cjs')).computeHash(code) };
    },
    toCacheEntry: toEntry,
    fromCacheEntry: fromEntry,
  });
  assert.equal(fs.lstatSync(path.join(shardDir, 'ch-hostPerf.json')).isFile(), true, 'Failed shard must retry write on next resolve');
});

test('#499: createPinnedLookup enforces async family-aware ENOTFOUND and pinnedOutboundRequest enables Happy Eyeballs with per-address SSRF checks', async (t) => {
  assert.deepEqual(
    normalizePinnedAddresses(['2606:4700::6812:b42', '[2606:4700::6812:b42]', 'bad-ip', '104.18.10.66', { address: '104.18.10.66' }]),
    [
      { address: '2606:4700::6812:b42', family: 6 },
      { address: '104.18.10.66', family: 4 },
    ]
  );

  const invoke = (lookup, opts) => new Promise((resolve) => {
    let syncReturned = true;
    lookup('dual.example.test', opts, (err, addrOrList, fam) => resolve({ err, addrOrList, fam, asyncOk: !syncReturned }));
    syncReturned = false;
  });
  const emptyLookup = createPinnedLookup([]);
  for (const opts of [{}, { all: true }, 4, { family: 'IPv6' }]) {
    const r = await invoke(emptyLookup, opts);
    assert.equal(r.err?.code, 'ENOTFOUND');
    assert.equal(r.asyncOk, true);
  }
  const v4Only = createPinnedLookup(['104.18.10.66']);
  for (const opts of [6, { family: 6 }, { family: 'IPv6' }, { family: 6, all: true }]) {
    const r = await invoke(v4Only, opts);
    assert.equal(r.err?.code, 'ENOTFOUND');
    assert.equal(r.asyncOk, true);
  }
  assert.deepEqual(await invoke(v4Only, 4), { err: null, addrOrList: '104.18.10.66', fam: 4, asyncOk: true });
  assert.deepEqual(await invoke(v4Only, { family: 'IPv4' }), { err: null, addrOrList: '104.18.10.66', fam: 4, asyncOk: true });
  assert.deepEqual(await invoke(v4Only, { family: 4, all: true }), { err: null, addrOrList: [{ address: '104.18.10.66', family: 4 }], fam: undefined, asyncOk: true });

  // Secondary SSRF IP in pinnedAddresses must be rejected fail-closed
  for (const badSecondary of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '198.18.0.1']) {
    await assert.rejects(
      () => pinnedOutboundRequest('https://api.example.com/v1', {}, {
        safety: { ok: true, host: 'api.example.com', resolvedAddresses: ['93.184.216.34'] },
        pinnedAddresses: ['93.184.216.34', badSecondary],
        allowPrivateIp: false,
      }),
      /Blocked target host \(SSRF/
    );
  }

  // Dual-stack domain request passes autoSelectFamily + 250ms timeout and single DNS lookup
  let capturedOpts = null;
  const mockRes = await pinnedOutboundRequest('https://dual.example/v1/models', {}, {
    dnsLookup: async () => [
      { address: '2606:4700::6812:b42', family: 6 },
      { address: '104.18.10.66', family: 4 },
    ],
    requestImpl: (reqOpts, onRes) => {
      capturedOpts = reqOpts;
      const req = new EventEmitter();
      req.destroy = () => {};
      req.end = () => {
        const incoming = Readable.from(['{"ok":true}']);
        incoming.statusCode = 200;
        incoming.statusMessage = 'OK';
        incoming.headers = { 'content-type': 'application/json' };
        process.nextTick(() => onRes(incoming));
      };
      return req;
    },
  });
  assert.equal(mockRes.status, 200);
  assert.equal(capturedOpts.autoSelectFamily, true);
  assert.equal(capturedOpts.autoSelectFamilyAttemptTimeout, 250);
  assert.equal(capturedOpts.headers.Host, 'dual.example');
  assert.equal(capturedOpts.servername, 'dual.example');

  // Real TCP Happy Eyeballs fallback from closed ::1 to listening 127.0.0.1 while keeping Host header
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ host: req.headers.host, ok: true }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
  const port = srv.address().port;
  const liveRes = await pinnedOutboundRequest(`http://dual.example.test:${port}/ok`, {}, {
    safety: { ok: true, host: 'dual.example.test', resolvedAddresses: ['::1', '127.0.0.1'] },
    allowPrivateIp: true,
    allowInsecureHttp: true,
  });
  assert.equal(liveRes.status, 200);
  const liveJson = JSON.parse(await liveRes.text());
  assert.equal(liveJson.ok, true);
  assert.equal(liveJson.host, `dual.example.test:${port}`);
});

test('#437 + 2a459e46: allowInsecureHttp honors explicit opt-in for keyed non-loopback & LAN plain HTTP while hard-blocking SSRF metadata', async (t) => {
  // isLanModelEndpoint checks
  assert.equal(isLanModelEndpoint('http://192.168.1.50/v1', true), true);
  assert.equal(isLanModelEndpoint('http://192.168.1.50:11434/v1', true), true);
  assert.equal(isLanModelEndpoint('http://100.64.10.2:8080/v1', true), true);
  assert.equal(isLanModelEndpoint('http://192.168.1.50/v1', false), false);
  assert.equal(isLanModelEndpoint('https://192.168.1.50/v1', true), false);
  assert.equal(isLanModelEndpoint('http://192.168.1.50:22/v1', true), false);
  assert.equal(isLanModelEndpoint('http://192.168.1.50:443/v1', true), false);
  assert.equal(isLanModelEndpoint('http://169.254.169.254/v1', true), false);
  assert.equal(isLanModelEndpoint('http://user:pass@192.168.1.50/v1', true), false);

  // isRemoteInsecureHttpWithCredentials honors allowInsecureHttp=true (2a459e46)
  assert.equal(isRemoteInsecureHttpWithCredentials('http://relay.example.com/v1', 'sk-test-1', null, false), true);
  assert.equal(isRemoteInsecureHttpWithCredentials('http://relay.example.com/v1', 'sk-test-1', null, true), false);
  assert.equal(isRemoteInsecureHttpWithCredentials('http://127.0.0.1:11434/v1', 'sk-test-1', null, false), false);
  assert.equal(isRemoteInsecureHttpWithCredentials('https://relay.example.com/v1', 'sk-test-1', null, false), false);
  assert.equal(isRemoteInsecureHttpWithCredentials('http://relay.example.com/v1', '', { Authorization: 'Bearer tok' }, false), true);

  // verifyOutboundUrlSafety allows explicit LAN HTTP (port 80 / >=1024) when allowInsecureHttp=true, still blocks 169.254 & 198.18
  const lanSafety = await verifyOutboundUrlSafety('http://192.168.1.50/v1', { allowInsecureHttp: true });
  assert.equal(lanSafety.ok, true);
  await assert.rejects(() => verifyOutboundUrlSafety('http://169.254.169.254/v1', { allowInsecureHttp: true, allowPrivateIp: true }), /SSRF/);
  await assert.rejects(() => verifyOutboundUrlSafety('http://198.18.0.1/v1', { allowInsecureHttp: true, allowPrivateIp: true }), /SSRF/);

  // AiProfileStore honors explicit allowInsecureHttp=true on keyed non-loopback & LAN plain HTTP, refuses without opt-in, hard-blocks metadata
  assert.equal(validateUpstreamUrl('http://192.168.1.50/v1', { allowInsecureHttp: true }).ok, true);
  assert.equal(validateUpstreamUrl('http://169.254.169.254/v1', { allowInsecureHttp: true }).ok, false);

  const tmpDir = mkTmp('prism-allow-http-437-');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const seen = [];
  const store = new AiProfileStore({
    configDir: tmpDir,
    fetchImpl: async (url, init) => {
      seen.push({ url: String(url), auth: init?.headers?.Authorization || '' });
      return new Response(JSON.stringify({ data: [{ id: 'lan-model' }] }), { status: 200 });
    },
  });
  const saved = store.saveConfig({
    activeProfileId: 'lan-keyed',
    profiles: [
      { id: 'lan-keyed', name: 'LAN Keyed', baseUrl: 'http://192.168.1.50/v1', apiKey: 'sk-lan-secret-123', model: 'lan-model', allowInsecureHttp: true },
      { id: 'pub-keyed', name: 'Public HTTP Keyed', baseUrl: 'http://relay.example.com/v1', apiKey: 'sk-pub-secret-456', model: 'lan-model', allowInsecureHttp: true },
    ],
  });
  assert.equal(saved.ok, true, saved.error);
  const lanModels = await store.fetchModels({ profileId: 'lan-keyed' });
  assert.equal(lanModels.ok, true, lanModels.error);
  const pubModels = await store.fetchModels({ profileId: 'pub-keyed' });
  assert.equal(pubModels.ok, true, pubModels.error);
  assert.equal(seen.length, 2);
  const denied = await store.fetchModels({ baseUrl: 'http://relay.example.com/v1', apiKey: 'sk-pub-secret-456', allowInsecureHttp: false });
  assert.equal(denied.ok, false);
  const metaBlocked = store.saveConfig({
    activeProfileId: 'meta',
    profiles: [{ id: 'meta', name: 'Meta', baseUrl: 'http://169.254.169.254/v1', apiKey: 'sk-x', model: 'm', allowInsecureHttp: true }],
  });
  assert.equal(metaBlocked.ok, false);
});
