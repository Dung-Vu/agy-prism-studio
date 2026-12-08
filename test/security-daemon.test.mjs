import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

import * as arch from '../sidecars/daemon/conversation-archive.mjs';
import {
  PrismDaemon,
  OMNI_BINDING,
  REPO_BINDING,
  SIDEBAR_BINDING,
  USAGE_BINDING,
  WALLPAPER_BINDING,
  copyUpdatedRuntimeFromRepo,
  writeFileAtomicSync,
} from '../sidecars/daemon/main.mjs';
import { sanitizeLogLine } from '../sidecars/daemon/redact.mjs';
import { QuotaForceRefreshGuard, MIN_QUOTA_FORCE_REFRESH_COOLDOWN_MS } from '../src/daemon/quota-guard.mjs';
import { AntigravityClient } from '../vendor/pulse-dashboard/sidecars/panel/client.mjs';
import { collectNativePluginEntries } from '../scripts/build-common.mjs';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const cdpMod = require(path.join(ROOT_DIR, 'cdp.js'));
const installPluginTool = require(path.join(ROOT_DIR, 'tools', 'install-plugin.cjs'));

function makeTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

test('security-daemon 1: isLanguageServerRunning detects platform-suffixed Windows/POSIX host processes, excludes self, and fails closed on query errors', () => {
  // Windows full CSV: matches language_server_windows_x64.exe / arm64 / Antigravity.exe / agy.exe
  const cleanWinCsv = [
    '"System Idle Process","0","Services","0","8 K"',
    '"node.exe","4321","Console","1","45,120 K"',
    '"explorer.exe","1200","Console","1","62,000 K"',
  ].join('\r\n');
  assert.equal(
    arch.isLanguageServerRunning({ platform: 'win32', exec: () => cleanWinCsv }),
    false,
    'Unrelated process list must return false'
  );

  for (const img of [
    'language_server.exe',
    'language_server_windows_x64.exe',
    'LANGUAGE_SERVER_WINDOWS_ARM64.EXE',
    'Antigravity.exe',
    'agy.exe',
  ]) {
    const csvWithTarget = `${cleanWinCsv}\r\n"${img}","9876","Console","1","512,000 K"\r\n`;
    assert.equal(
      arch.isLanguageServerRunning({ platform: 'win32', exec: () => csvWithTarget }),
      true,
      `Windows must detect target process ${img}`
    );
  }

  // Windows malformed output, empty output, or command failure -> strict fail-closed (true)
  assert.equal(arch.isLanguageServerRunning({ platform: 'win32', exec: () => '' }), true);
  assert.equal(arch.isLanguageServerRunning({ platform: 'win32', exec: () => 'ERROR: Access denied.' }), true);
  assert.equal(
    arch.isLanguageServerRunning({
      platform: 'win32',
      exec: () => {
        const e = new Error('tasklist failed');
        e.status = 1;
        throw e;
      },
    }),
    true,
    'Non-zero Windows process query exit must fail-closed'
  );

  // POSIX ps output: detects language_server and Antigravity main process while excluding archive script itself
  const cleanPosixPs = [
    '    1 /sbin/launchd',
    '  500 /usr/local/bin/node /tmp/demo/sidecars/daemon/conversation-archive.mjs --archive',
    '  499 /usr/bin/env bash /tmp/antigravity/conversations_archive/archive-subagents.sh',
    '  610 /usr/bin/vim /tmp/notes/readme.md',
  ].join('\n');
  assert.equal(
    arch.isLanguageServerRunning({ platform: 'darwin', selfPid: 500, selfPpid: 499, exec: () => cleanPosixPs }),
    false,
    'POSIX must exclude current archive script and parent wrapper to avoid self-matching'
  );

  for (const procLine of [
    '  901 /Applications/Antigravity.app/Contents/MacOS/Antigravity --remote-debugging-port=9222',
    '  902 /Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper (Renderer).app/Contents/MacOS/Antigravity Helper (Renderer)',
    '  904 /Users/demo/bin/language_server_macos_arm64 --port=42000',
    '  906 /usr/local/bin/agy --hub',
  ]) {
    const psWithTarget = `${cleanPosixPs}\n${procLine}\n`;
    assert.equal(
      arch.isLanguageServerRunning({ platform: 'darwin', selfPid: 500, selfPpid: 499, exec: () => psWithTarget }),
      true,
      `POSIX must detect target process: ${procLine}`
    );
  }

  // POSIX empty / malformed output or query failure -> fail-closed (true)
  assert.equal(arch.isLanguageServerRunning({ platform: 'darwin', exec: () => '' }), true);
  assert.equal(arch.isLanguageServerRunning({ platform: 'darwin', exec: () => 'ps: permission denied' }), true);
  assert.equal(
    arch.isLanguageServerRunning({
      platform: 'darwin',
      exec: () => {
        const e = new Error('ps failed');
        e.status = 1;
        throw e;
      },
    }),
    true
  );
});

test('security-daemon 2: parseCliArgs rejects invalid numeric flags (fail-closed) and scanConversationStorage falls back to safe defaults instead of zeroing thresholds', () => {
  // 1) parseCliArgs rejects all invalid arguments with an error
  const invalidArgLists = [
    ['--subagent-hours='],
    ['--subagent-hours=   '],
    ['--subagent-hours=abc'],
    ['--subagent-hours=-1'],
    ['--subagent-hours=Infinity'],
    ['--subagent-hours=NaN'],
    ['--subagent-hours'],
    ['--main-days='],
    ['--main-days=abc'],
    ['--main-days=-0.5'],
    ['--main-days=1=2'],
    ['--main-days'],
    ['--keep-main='],
    ['--keep-main=abc'],
    ['--keep-main=-5'],
    ['--keep-main=1.5'],
    ['--keep-main=Infinity'],
    ['--keep-main'],
  ];
  for (const argv of invalidArgLists) {
    assert.throws(
      () => arch.parseCliArgs(argv),
      /Invalid CLI option/,
      `Invalid CLI arguments must throw: ${JSON.stringify(argv)}`
    );
  }

  // Valid arguments (including explicit 0 and fractional hours/days) parse cleanly
  const okOpts = arch.parseCliArgs(['--archive', '--subagent-hours=0.5', '--main-days=0', '--keep-main=0']);
  assert.equal(okOpts.subagentHours, 0.5);
  assert.equal(okOpts.mainDays, 0);
  assert.equal(okOpts.keepRecentMain, 0);

  // Real CLI entry exits non-zero on invalid arguments
  const scriptPath = path.join(ROOT_DIR, 'sidecars', 'daemon', 'conversation-archive.mjs');
  assert.throws(
    () => {
      execFileSync(process.execPath, [scriptPath, '--scan', '--keep-main=abc'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    },
    (err) => err && err.status !== 0,
    'CLI must exit with non-zero status code on invalid threshold arguments'
  );

  // 2) scanConversationStorage falls back to safe defaults (6 / 14 / 20) for non-finite/negative/empty values, never silently zeroing
  const tmpRoot = makeTempDir('ag-prism-sec-thresh-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    fs.mkdirSync(convDir, { recursive: true });

    const now = Date.now();
    const recentSubId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const recentMainId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const oldMainId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const twoHoursAgo = new Date(now - 2 * 3600000);
    const fiveDaysAgo = new Date(now - 5 * 86400000);
    const thirtyDaysAgo = new Date(now - 30 * 86400000);

    for (const [id, dt] of [
      [recentSubId, twoHoursAgo],
      [recentMainId, fiveDaysAgo],
      [oldMainId, thirtyDaysAgo],
    ]) {
      const fp = path.join(convDir, `${id}.db`);
      fs.writeFileSync(fp, 'db-bytes', 'utf8');
      fs.utimesSync(fp, dt, dt);
    }

    const summaries = {
      [recentSubId]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: twoHoursAgo.toISOString(),
        trajectoryMetadata: { parentConversationId: recentMainId },
      },
      [recentMainId]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: fiveDaysAgo.toISOString(),
        trajectoryMetadata: {},
      },
      [oldMainId]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        lastModifiedTime: thirtyDaysAgo.toISOString(),
        trajectoryMetadata: {},
      },
    };

    for (const badVal of [NaN, Infinity, -10, '', '   ', null, false, 'not-a-num']) {
      const scan = arch.scanConversationStorage({
        convDir,
        archiveDir,
        summaries,
        subagentMaxAgeHours: badVal,
        mainMaxAgeDays: badVal,
        keepRecentMain: badVal,
        now,
      });
      assert.equal(
        scan.archivableSubagentCount,
        0,
        `Invalid subagentMaxAgeHours=${String(badVal)} must fall back to default 6h (2h subagent must not be archivable)`
      );
      assert.equal(
        scan.archivableOldMainCount,
        0,
        `Invalid mainMaxAgeDays/keepRecentMain=${String(badVal)} must fall back to default 14d/20 (must not clear main-chat protection)`
      );
    }

    // Explicit valid 0 still takes effect as expected
    const explicitZero = arch.scanConversationStorage({
      convDir,
      archiveDir,
      summaries,
      subagentMaxAgeHours: 0,
      mainMaxAgeDays: 0,
      keepRecentMain: 0,
      now,
    });
    assert.equal(explicitZero.archivableSubagentCount, 1);
    assert.equal(explicitZero.archivableOldMainCount, 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('security-daemon 3: conversation-archive POSIX helper scripts tighten permissions to 0o700', () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'sidecars', 'daemon', 'conversation-archive.mjs'), 'utf8');
  assert.equal(src.includes('0o755'), false, 'POSIX helper scripts must not retain 0o755 permissions');
  assert.ok(src.includes('atomicWriteTextExclusiveSync(archiveShPath, archiveSh, 0o700)'));
  assert.ok(src.includes('atomicWriteTextExclusiveSync(restoreShPath, restoreSh, 0o700)'));

  if (process.platform !== 'win32') {
    const tmpRoot = makeTempDir('ag-prism-sec-mode-');
    try {
      const helpers = arch.writeHelperScripts({
        scriptPath: path.join(ROOT_DIR, 'sidecars', 'daemon', 'conversation-archive.mjs'),
        archiveDir: path.join(tmpRoot, 'archive'),
      });
      assert.equal(fs.statSync(helpers.archiveScriptPath).mode & 0o777, 0o700);
      assert.equal(fs.statSync(helpers.restoreScriptPath).mode & 0o777, 0o700);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
});

test('security-daemon 4: verifyAndHealEntry serializes via _runEntryExclusive to prevent concurrent CDP race', async () => {
  const daemon = new PrismDaemon({ silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, bundleCachePath: false });
  daemon.channelOrchestrator.codeHash = 'hash-v1';
  daemon.channelOrchestrator.injectExpr = '/* inject */';
  daemon.channelOrchestrator.setChannelExpr('omni', '');
  daemon.channelOrchestrator.setChannelExpr('sidebar', '');
  daemon.sessionRegistry.browserSession = null;
  daemon.sessionRegistry.sessions = new Map();
  daemon._cdp = {
    PLUGIN_VERSION: '1.0.6',
    SETTING_BINDING: '__agPrismSet',
    readConfig: () => ({ sidebarStudio: 'off' }),
  };
  daemon.log = () => {};
  daemon.ensureOmniServer = async () => null;
  daemon.ensureSidebarService = async () => null;
  daemon._hasOmniClientFile = () => false;
  daemon._hasSafeV2SidebarClientFile = () => false;

  let activeCdpOps = 0;
  let maxConcurrentCdpOps = 0;
  const trace = [];
  const entry = {
    wsUrl: 'ws://127.0.0.1:19999/devtools/page/serial-1',
    pageId: 'serial-1',
    title: 'Synthetic Window',
    url: 'vscode-file://vscode-app/workbench.html',
    scriptId: 'sc-1',
    omniScriptId: null,
    sidebarScriptId: null,
    sidebarBindingAdded: false,
    sidebarMounted: false,
    sidebarHostVerified: true,
    sidebarDocument: 0,
    lastVerifyAt: 0,
    healthyStreak: 0,
    verifyDirty: true,
    lastVerifiedCodeHash: '',
    _opChain: Promise.resolve(),
    session: {
      closed: false,
      close() {
        this.closed = true;
      },
      async send() {
        return {};
      },
      async evaluate() {
        activeCdpOps += 1;
        maxConcurrentCdpOps = Math.max(maxConcurrentCdpOps, activeCdpOps);
        trace.push('eval:enter');
        await new Promise((r) => setTimeout(r, 25));
        trace.push('eval:exit');
        activeCdpOps -= 1;
        return {
          ready: true,
          isHostDom: true,
          href: 'vscode-file://vscode-app/workbench.html',
          prismAttr: '1.0.6',
          hasPrism: true,
          hasRepoBridge: true,
          hasUsageBridge: true,
          hasOmniBridge: true,
          hasOmniServerMeta: true,
          hasOmni: false,
          omniMode: 'off',
          hasSidebarBridge: false,
          hasSidebar: false,
          sidebarMode: 'off',
          codeHash: 'hash-v1',
          hasLegacyCss: false,
          needsDashboardSync: false,
        };
      },
    },
  };

  // Launch exclusive queue op and verifyAndHealEntry concurrently; verify strictly serialized execution
  const exclusiveOp = daemon._runEntryExclusive(entry, async () => {
    activeCdpOps += 1;
    maxConcurrentCdpOps = Math.max(maxConcurrentCdpOps, activeCdpOps);
    trace.push('exclusive:enter');
    await new Promise((r) => setTimeout(r, 30));
    trace.push('exclusive:exit');
    activeCdpOps -= 1;
  });
  const healOp1 = daemon.verifyAndHealEntry(entry, true);
  const healOp2 = daemon.verifyAndHealEntry(entry, true);

  await Promise.all([exclusiveOp, healOp1, healOp2]);
  assert.equal(maxConcurrentCdpOps, 1, 'verifyAndHealEntry must serialize strictly with _runEntryExclusive (max concurrency = 1)');
  assert.deepEqual(trace, [
    'exclusive:enter',
    'exclusive:exit',
    'eval:enter',
    'eval:exit',
    'eval:enter',
    'eval:exit',
  ]);
});

test('security-daemon 5: _handleStorageAction refreshes on NaN updatedAt and protects ensureLsClient via _telemetryInFlight', async () => {
  const tmpRoot = makeTempDir('ag-prism-sec-storage-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });

    const subId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    fs.writeFileSync(path.join(convDir, `${subId}.db`), 'synthetic-sub-db', 'utf8');

    // Write catalog index with invalid updatedAt (Date.parse yields NaN)
    const indexPath = path.join(archiveDir, '.last-catalog-index.json');
    fs.writeFileSync(
      indexPath,
      JSON.stringify({
        schema: 1,
        updatedAt: 'not-a-valid-timestamp',
        count: 0,
        entries: {},
      }),
      'utf8'
    );

    const daemon = new PrismDaemon({ silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, bundleCachePath: false });
    daemon.updateStorageSubsystem.setRootDir(tmpRoot);
    daemon.telemetrySubsystem.setRootDir(tmpRoot);
    daemon.updateStorageSubsystem._storageHealthCache = null;
    daemon.updateStorageSubsystem._storageHealthAt = 0;
    daemon.telemetrySubsystem._telemetryInFlight = 0;
    daemon.telemetrySubsystem._lastTelemetryActivityAt = 0;
    daemon.telemetrySubsystem._lazyStore = null;
    daemon.telemetrySubsystem._lazyUsage = null;
    daemon.telemetrySubsystem._backendSummariesCache = null;

    let lsCalls = 0;
    let disposedCount = 0;
    let inFlightObserved = 0;
    let releaseDuringFlightSoft = null;
    let releaseDuringFlightForce = null;

    const fakeClient = {
      dispose() {
        disposedCount += 1;
      },
      async call(method) {
        assert.equal(method, 'GetAllCascadeTrajectories');
        lsCalls += 1;
        inFlightObserved = daemon.telemetrySubsystem._telemetryInFlight;
        // Simulate concurrent tick() trying to release idle client while RPC is in flight
        releaseDuringFlightSoft = daemon._releaseIdleTelemetry(false);
        releaseDuringFlightForce = daemon._releaseIdleTelemetry(true);
        return {
          trajectorySummaries: {
            [subId]: {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 12,
              lastModifiedTime: new Date(Date.now() - 10 * 3600000).toISOString(),
              trajectoryMetadata: { parentConversationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
            },
          },
        };
      },
    };
    daemon.telemetrySubsystem._lazyLsClient = fakeClient;
    daemon.ensureLsClient = async () => fakeClient;

    const res = await daemon._handleStorageAction('storage-health', { convDir, archiveDir });
    assert.equal(res.ok, true);
    assert.equal(lsCalls, 1, 'Invalid updatedAt (NaN) must be treated as expired and trigger index refresh');
    assert.equal(inFlightObserved, 1, '_telemetryInFlight must increment to 1 during ensureLsClient RPC');
    assert.equal(releaseDuringFlightSoft, false, '_releaseIdleTelemetry(false) must be blocked while RPC is in flight');
    assert.equal(releaseDuringFlightForce, false, '_releaseIdleTelemetry(true) must also be blocked while RPC is in flight');
    assert.equal(disposedCount, 0, 'Active client must never be disposed while RPC is in flight');
    assert.equal(daemon.telemetrySubsystem._telemetryInFlight, 0, '_telemetryInFlight must return to 0 after RPC finishes');
    assert.ok(daemon.telemetrySubsystem._lastTelemetryActivityAt > 0, '_lastTelemetryActivityAt must update after RPC finishes');

    // Verify persisted index updatedAt was refreshed to a valid timestamp
    const refreshed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    assert.ok(Number.isFinite(Date.parse(refreshed.updatedAt)), 'Refreshed index updatedAt must be a valid timestamp');
    assert.equal(refreshed.count, 1);

    // Verify finally still resets _telemetryInFlight when RPC throws
    daemon.updateStorageSubsystem._storageHealthCache = null;
    daemon.ensureLsClient = async () => {
      throw new Error('simulated ls disconnect');
    };
    fs.writeFileSync(
      indexPath,
      JSON.stringify({ schema: 1, updatedAt: 'invalid-again', count: 0, entries: {} }),
      'utf8'
    );
    const errFallbackRes = await daemon._handleStorageAction('storage-health', { convDir, archiveDir });
    assert.equal(errFallbackRes.ok, true);
    assert.equal(daemon.telemetrySubsystem._telemetryInFlight, 0, 'finally must reset _telemetryInFlight to 0 on RPC error');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('security-daemon 6: writeFileAtomicSync rejects symlink parent directory and symlink target file and fails closed without copyFile fallback', () => {
  const tmpRoot = makeTempDir('ag-prism-sec-atomic-');
  try {
    const realDir = path.join(tmpRoot, 'real-dir');
    const outsideDir = path.join(tmpRoot, 'outside-dir');
    fs.mkdirSync(realDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    // Normal write to non-existent target file (ENOENT ignored)
    const normalFile = path.join(realDir, 'config.json');
    writeFileAtomicSync(normalFile, '{"ok":true}\n', { mode: 0o600 });
    assert.equal(fs.readFileSync(normalFile, 'utf8'), '{"ok":true}\n');
    assert.equal(
      fs.readdirSync(realDir).some((f) => f.endsWith('.tmp')),
      false,
      'No leftover .tmp files allowed after atomic write completes'
    );

    // Refuse write when parent directory is a symlink/junction
    const linkedParent = path.join(tmpRoot, 'linked-parent');
    let dirLinkCreated = false;
    try {
      fs.symlinkSync(outsideDir, linkedParent, process.platform === 'win32' ? 'junction' : 'dir');
      dirLinkCreated = true;
    } catch {}
    if (dirLinkCreated) {
      const victimInOutside = path.join(outsideDir, 'config.json');
      fs.writeFileSync(victimInOutside, 'ORIGINAL_SECRET', 'utf8');
      assert.throws(
        () => writeFileAtomicSync(path.join(linkedParent, 'config.json'), 'OVERWRITTEN'),
        /symbolic link/i,
        'Symlink/junction parent directory must be refused by writeFileAtomicSync'
      );
      assert.equal(fs.readFileSync(victimInOutside, 'utf8'), 'ORIGINAL_SECRET');
    }

    // Refuse overwrite when target file is a symlink
    const victimFile = path.join(outsideDir, 'victim.json');
    fs.writeFileSync(victimFile, 'KEEP_INTACT', 'utf8');
    const linkedTarget = path.join(realDir, 'linked-config.json');
    let fileLinkCreated = false;
    try {
      fs.symlinkSync(victimFile, linkedTarget, 'file');
      fileLinkCreated = true;
    } catch {}
    if (fileLinkCreated) {
      assert.throws(
        () => writeFileAtomicSync(linkedTarget, 'OVERWRITTEN'),
        /symbolic link/i,
        'Symlink target file must be refused by writeFileAtomicSync'
      );
      assert.equal(fs.readFileSync(victimFile, 'utf8'), 'KEEP_INTACT');
    }

    // Statically verify non-atomic Windows copyFileSync / copyFile fallback is removed (fail-closed)
    const daemonAtomicSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'daemon', 'fs-atomic.mjs'), 'utf8');
    const utilAtomicSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'utils', 'fs-atomic.cjs'), 'utf8');
    assert.equal(daemonAtomicSrc.includes('copyFileSync'), false, 'src/daemon/fs-atomic.mjs must not use non-atomic copyFileSync fallback');
    assert.equal(daemonAtomicSrc.includes('promises.copyFile'), false, 'src/daemon/fs-atomic.mjs must not use non-atomic copyFile fallback');
    assert.equal(utilAtomicSrc.includes('copyFileSync'), false, 'src/utils/fs-atomic.cjs must not use non-atomic copyFileSync fallback');
    assert.equal(utilAtomicSrc.includes('promises.copyFile'), false, 'src/utils/fs-atomic.cjs must not use non-atomic copyFile fallback');
    assert.ok(utilAtomicSrc.includes('assertNotSymlinkSync'), 'src/utils/fs-atomic.cjs must enforce symlink rejection');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('security-daemon 7: SIDEBAR_BINDING has zero exposure in disabled state and hot-binds before client injection on off->on toggle', async () => {
  const workDir = makeTempDir('ag-prism-sec-sbbind-');
  const targetPluginDir = path.join(workDir, 'agy-prism-studio');
  await installPluginTool.installPlugin({
    targetDir: targetPluginDir,
    noCdp: true,
    skipHostConfig: true,
    startDaemon: false,
  });

  let daemon = null;
  try {
    daemon = new PrismDaemon({
      rootDir: targetPluginDir,
      overridePort: 19998,
      pollIntervalMs: 5000,
      silent: true,
    });
    assert.equal(daemon._cdp.DEFAULT_CONFIG.sidebarStudio, 'off', 'DEFAULT_CONFIG.sidebarStudio must stay off');

    const evListeners = new Map();
    const timeline = [];
    const bindingCalls = [];
    const fakeSession = {
      closed: false,
      on(ev, fn) {
        if (!evListeners.has(ev)) evListeners.set(ev, []);
        evListeners.get(ev).push(fn);
      },
      emit(ev, params) {
        for (const fn of evListeners.get(ev) || []) fn(params);
      },
      async send(method, params) {
        if (method === 'Runtime.addBinding' || method === 'Runtime.removeBinding') {
          bindingCalls.push({ method, name: params?.name });
          timeline.push(`${method}:${params?.name}`);
        }
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'MAIN_FRAME' } } };
        if (method === 'Runtime.enable') {
          this.emit('Runtime.executionContextCreated', {
            context: { id: 1, auxData: { frameId: 'MAIN_FRAME', isDefault: true, type: 'default' } },
          });
          return {};
        }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: `sc-${timeline.length}` };
        return {};
      },
      async evaluate(expr) {
        const s = String(expr || '');
        if (s.includes('SIDEBAR_STUDIO_CLIENT_V2')) {
          timeline.push('evaluate:sidebar-client');
        } else if (s.includes(`delete window.${SIDEBAR_BINDING}`)) {
          timeline.push('evaluate:sidebar-cleanup');
        } else if (s.includes('hasSidebarBridge')) {
          // verifyAndHealEntry probe reports healthy page without sidebar
          return {
            ready: true,
            isHostDom: true,
            href: 'vscode-file://vscode-app/workbench.html',
            prismAttr: daemon._cdp.PLUGIN_VERSION,
            hasPrism: true,
            hasRepoBridge: true,
            hasUsageBridge: true,
            hasOmniBridge: true,
            hasOmniServerMeta: true,
            hasOmni: false,
            omniMode: 'off',
            hasSidebarBridge: false,
            hasSidebar: false,
            sidebarMode: 'off',
            codeHash: daemon.channelOrchestrator.codeHash,
            hasLegacyCss: false,
            needsDashboardSync: false,
          };
        }
        return { status: 'ok', refreshed: true };
      },
      close() {
        this.closed = true;
      },
    };

    const origConnect = daemon._cdp.CdpSession.connect;
    daemon._cdp.CdpSession.connect = async () => fakeSession;
    daemon.ensureOmniServer = async () => null;
    daemon.ensureSidebarService = async () => ({
      handleRpc: async () => ({ ok: true }),
      getBootDiagnostic: () => null,
      dispose: async () => {},
    });

    // 1) When off, attachTarget and verifyAndHealEntry must never register SIDEBAR_BINDING
    const entry = await daemon.attachTarget({
      id: 'T_SB_ZERO',
      title: 'Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:19998/devtools/page/T_SB_ZERO',
    });
    daemon._cdp.CdpSession.connect = origConnect;

    assert.equal(entry.sidebarBindingAdded, false, 'When off, attachTarget must not set sidebarBindingAdded');
    assert.equal(
      bindingCalls.some((c) => c.method === 'Runtime.addBinding' && c.name === SIDEBAR_BINDING),
      false,
      'When off, attachTarget must never pre-register SIDEBAR_BINDING'
    );

    await daemon.verifyAndHealEntry(entry, true);
    assert.equal(
      bindingCalls.some((c) => c.method === 'Runtime.addBinding' && c.name === SIDEBAR_BINDING),
      false,
      'When off, verifyAndHealEntry must never register SIDEBAR_BINDING'
    );

    // Direct handleBindingCall while off still retains pre-JSON.parse defense-in-depth rejection
    const disabledDirectRes = await daemon.handleBindingCall(entry, {
      name: SIDEBAR_BINDING,
      executionContextId: 1,
      payload: '{invalid-json-must-not-parse',
    });
    assert.deepEqual(disabledDirectRes, { ok: false, error: 'Chat Beta is disabled' });

    // 2) Hot toggle off -> on: broadcastConfigRefresh must register SIDEBAR_BINDING before injecting sidebar-client
    timeline.length = 0;
    daemon.updateConfigSetting('sidebarStudio', 'on');
    await daemon.broadcastConfigRefresh();

    const addIdx = timeline.indexOf(`Runtime.addBinding:${SIDEBAR_BINDING}`);
    const evalIdx = timeline.indexOf('evaluate:sidebar-client');
    assert.ok(addIdx >= 0, 'off->on hot enable must call Runtime.addBinding for SIDEBAR_BINDING');
    assert.ok(evalIdx > addIdx, 'SIDEBAR_BINDING must be registered before injecting sidebar-client');
    assert.equal(entry.sidebarBindingAdded, true);
    assert.equal(entry.sidebarMounted, true);

    // 3) Toggle on -> off: remove SIDEBAR_BINDING and run teardown script
    timeline.length = 0;
    daemon.updateConfigSetting('sidebarStudio', 'off');
    await daemon.broadcastConfigRefresh();
    assert.ok(
      timeline.includes(`Runtime.removeBinding:${SIDEBAR_BINDING}`),
      'on->off toggle must call Runtime.removeBinding for SIDEBAR_BINDING'
    );
    assert.ok(
      timeline.includes('evaluate:sidebar-cleanup'),
      'on->off toggle must clean up page sidebar and global handle'
    );
    assert.equal(entry.sidebarBindingAdded, false);
    assert.equal(entry.sidebarMounted, false);
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('security-daemon 8: install-plugin atomicWriteFileSync uses crypto.randomBytes + O_EXCL ("wx") and copyDirRecursiveSync skips pid/log/tmp files', () => {
  const installerSrc = fs.readFileSync(path.join(ROOT_DIR, 'tools', 'install-plugin.cjs'), 'utf8');
  assert.ok(installerSrc.includes('crypto.randomBytes(8).toString("hex")'), 'atomicWriteFileSync must use crypto.randomBytes for temp filename');
  assert.ok(installerSrc.includes('fs.openSync(tmpPath, "wx", mode)'), 'atomicWriteFileSync must use wx exclusive temp file creation');
  assert.equal(installerSrc.includes('Math.random()'), false, 'atomicWriteFileSync must not use weak Math.random()');

  const tmpRoot = makeTempDir('ag-prism-sec-install-');
  try {
    // 1) atomicWriteFileSync normal write and symlink rejection
    const outFile = path.join(tmpRoot, 'out', 'meta.json');
    installPluginTool.atomicWriteFileSync(outFile, '{"v":1}\n', { encoding: 'utf8', mode: 0o600 });
    assert.equal(fs.readFileSync(outFile, 'utf8'), '{"v":1}\n');
    assert.equal(
      fs.readdirSync(path.dirname(outFile)).some((f) => f.includes('.tmp.')),
      false,
      'No temp files may remain after atomicWriteFileSync completes'
    );

    const outsideDir = path.join(tmpRoot, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    const linkDir = path.join(tmpRoot, 'linked-out');
    let linked = false;
    try {
      fs.symlinkSync(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch {}
    if (linked) {
      assert.throws(
        () => installPluginTool.atomicWriteFileSync(path.join(linkDir, 'x.json'), '{}'),
        /symbolic link/i
      );
    }

    // 2) copyDirRecursiveSync skips .daemon.pid / *.log / *.tmp / *.tmp.* / __pycache__ / .DS_Store
    const srcDir = path.join(tmpRoot, 'src-sidecars');
    const dstDir = path.join(tmpRoot, 'dst-sidecars');
    fs.mkdirSync(path.join(srcDir, 'daemon'), { recursive: true });
    fs.mkdirSync(path.join(srcDir, '__pycache__'), { recursive: true });

    fs.writeFileSync(path.join(srcDir, 'daemon', 'main.mjs'), '// valid runtime\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'daemon', 'sidecar.json'), '{"ok":true}\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'daemon', '.daemon.pid'), '{"pid":123}\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'daemon', 'daemon.log'), 'log line\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'daemon', 'TRACE.LOG'), 'upper log\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'daemon', 'scratch.tmp'), 'temp\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'daemon', 'config.json.tmp.99.aabbcc'), 'atomic temp\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, '.DS_Store'), 'mac meta\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, '__pycache__', 'x.pyc'), 'pyc\n', 'utf8');

    const copiedCount = installPluginTool.copyDirRecursiveSync(srcDir, dstDir);
    assert.equal(copiedCount, 2, 'Must copy only the 2 valid runtime files');
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', 'main.mjs')), true);
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', 'sidecar.json')), true);
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', '.daemon.pid')), false, 'Must skip .daemon.pid');
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', 'daemon.log')), false, 'Must skip *.log');
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', 'TRACE.LOG')), false, 'Must skip *.LOG case-insensitively');
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', 'scratch.tmp')), false, 'Must skip *.tmp');
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', 'config.json.tmp.99.aabbcc')), false, 'Must skip *.tmp.*');
    assert.equal(fs.existsSync(path.join(dstDir, '.DS_Store')), false);
    assert.equal(fs.existsSync(path.join(dstDir, '__pycache__')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('security-daemon 9: omniModule="off" lazy-start skips ensureOmniServer & omniExpr, start() avoids recursive root fs.watch by default, and verifyAndHealEntry backs off up to 45s with __agPrism host short-circuit', async () => {
  const workDir = makeTempDir('ag-prism-sec-omni-lazy-');
  const targetPluginDir = path.join(workDir, 'agy-prism-studio');
  let daemon = null;
  const origWatch = fs.watch;
  const prevDevWatch = process.env.AG_PRISM_DEV_WATCH;
  try {
    delete process.env.AG_PRISM_DEV_WATCH;
    await installPluginTool.installPlugin({
      targetDir: targetPluginDir,
      noCdp: true,
      skipHostConfig: true,
      startDaemon: false,
    });
    fs.writeFileSync(
      path.join(targetPluginDir, 'config.json'),
      JSON.stringify({ omniModule: 'off', sidebarStudio: 'off' }, null, 2),
      'utf8'
    );

    const watchCalls = [];
    fs.watch = (dir, opts, listener) => {
      const actualOpts = typeof opts === 'function' ? {} : (opts || {});
      watchCalls.push({ dir: path.resolve(String(dir)), recursive: Boolean(actualOpts.recursive) });
      return { close() {}, unref() {}, on() {} };
    };

    daemon = new PrismDaemon({
      rootDir: targetPluginDir,
      overridePort: 19997,
      pollIntervalMs: 5000,
      enabledCheck: () => true,
      enableAutoUpdateTimer: false,
      silent: true,
    });

    let omniStartCount = 0;
    const origEnsureOmni = daemon.ensureOmniServer.bind(daemon);
    daemon.ensureOmniServer = async () => {
      omniStartCount += 1;
      return origEnsureOmni();
    };

    // 1) Default start({ watchFiles: true }) must NOT open { recursive: true } on rootDir
    daemon.start({ claimPid: false, watchFiles: true });
    assert.equal(watchCalls.length, 1);
    assert.equal(watchCalls[0].recursive, false, 'Default production watchFiles must NOT watch rootDir recursively');
    assert.equal(daemon.channelOrchestrator.getChannelExpr('omni'), '', 'rebuildBundle must skip omniExpr when omniModule==="off"');

    // Verify AG_PRISM_DEV_WATCH=1 enables recursive source watching for dev mode
    await daemon.stop(false);
    process.env.AG_PRISM_DEV_WATCH = '1';
    daemon.start({ claimPid: false, watchFiles: true });
    assert.equal(watchCalls.at(-1).recursive, true, 'AG_PRISM_DEV_WATCH=1 must opt into recursive dev watching');
    delete process.env.AG_PRISM_DEV_WATCH;
    await daemon.stop(false);
    daemon.channelOrchestrator.services.markStarted();
    fs.watch = origWatch;

    // 2) With omniModule==="off", attachTarget + verifyAndHealEntry + broadcastConfigRefresh never start OmniServer
    const evaluatedOmni = [];
    const addedOmniBindings = [];
    let probeScriptSeen = '';
    const listeners = new Map();
    const fakeSession = {
      closed: false,
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      async send(method, params = {}) {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'MAIN_F' } } };
        if (method === 'Runtime.enable') {
          for (const fn of listeners.get('Runtime.executionContextCreated') || []) {
            fn({ context: { id: 1, auxData: { frameId: 'MAIN_F', isDefault: true, type: 'default' } } });
          }
          return {};
        }
        if (method === 'Runtime.addBinding' && params.name === OMNI_BINDING) {
          addedOmniBindings.push(params.name);
        }
        if (method === 'Runtime.evaluate') return {};
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'doc-sc-1' };
        return {};
      },
      async evaluate(expr) {
        const s = String(expr || '');
        if (s.includes('ag-omni-url')) {
          evaluatedOmni.push('omni-client');
        }
        if (s.includes('needsDashboardSync')) {
          probeScriptSeen = s;
          return {
            ready: true,
            isHostDom: true,
            href: 'vscode-file://vscode-app/workbench.html',
            prismAttr: daemon._cdp.PLUGIN_VERSION,
            hasPrism: true,
            hasRepoBridge: true,
            hasUsageBridge: true,
            hasOmniBridge: false,
            hasOmniServerMeta: false,
            hasOmni: false,
            omniMode: 'off',
            hasSidebarBridge: false,
            hasSidebar: false,
            sidebarMode: 'off',
            hasInlineDiff: true,
            codeHash: daemon.channelOrchestrator.codeHash,
            hasLegacyCss: false,
            needsDashboardSync: false,
          };
        }
        return { ok: true, status: 'ok', refreshed: true };
      },
      close() { this.closed = true; },
    };

    const origConnect = daemon._cdp.CdpSession.connect;
    daemon._cdp.CdpSession.connect = async () => fakeSession;
    const entry = await daemon.attachTarget({
      id: 'T_OMNI_OFF',
      title: 'Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:19997/devtools/page/T_OMNI_OFF',
    });
    daemon._cdp.CdpSession.connect = origConnect;

    assert.equal(omniStartCount, 0, 'attachTarget must NOT start OmniServer when omniModule==="off"');
    assert.equal(daemon.channelOrchestrator.services.omniServer, null);
    assert.equal(addedOmniBindings.length, 0, 'attachTarget must skip OMNI_BINDING when omniModule==="off"');
    assert.equal(evaluatedOmni.length, 0, 'attachTarget must NOT inject omniExpr when omniModule==="off"');

    await daemon.verifyAndHealEntry(entry, true);
    assert.equal(omniStartCount, 0, 'verifyAndHealEntry must NOT start OmniServer when omniModule==="off"');
    assert.equal(evaluatedOmni.length, 0, 'verifyAndHealEntry must NOT inject omniExpr when omniModule==="off"');
    assert.ok(
      probeScriptSeen.indexOf('const api = window.__agPrism') < probeScriptSeen.indexOf('document.querySelector('),
      'Health probe isHostDom must short-circuit on window.__agPrism before running document.querySelector'
    );

    // 3) Verify 45s exponential backoff ceiling when browserSession is live & healthyStreak >= 5
    daemon.sessionRegistry.browserSession = { closed: false };
    entry.healthyStreak = 5;
    entry.verifyDirty = false;
    entry.lastVerifiedCodeHash = daemon.channelOrchestrator.codeHash;
    entry.lastVerifyAt = Date.now() - 30000;
    const skippedProbe = await daemon.verifyAndHealEntry(entry, false);
    assert.equal(skippedProbe.skipped, true, 'Healthy entry at 30s must skip probe under 45s backoff ceiling');

    await daemon.broadcastConfigRefresh();
    assert.equal(omniStartCount, 0, 'broadcastConfigRefresh with omniModule==="off" must keep OmniServer lazy/unstarted');

    // 4) Toggling omniModule off -> on lazily starts OmniServer & injects omniExpr; on -> off stops server cleanly
    daemon.updateConfigSetting('omniModule', 'on');
    await daemon.broadcastConfigRefresh();
    assert.equal(omniStartCount, 1, 'Toggling omniModule->"on" must lazily start OmniServer');
    assert.equal(Boolean(daemon.channelOrchestrator.services.omniServer?.running), true);
    assert.ok(addedOmniBindings.length >= 1, 'Toggling omniModule->"on" must bind OMNI_BINDING');
    assert.ok(evaluatedOmni.length >= 1, 'Toggling omniModule->"on" must evaluate omniExpr');

    daemon.updateConfigSetting('omniModule', 'off');
    await daemon.broadcastConfigRefresh();
    assert.equal(daemon.channelOrchestrator.services.omniServer, null, 'Toggling omniModule->"off" must stop & release OmniServer');

    // 5) fetchUsageRollupBatch with gmOffset===0 in renderer-proxy mode passes force: false to reuse trajectory cache
    let capturedForce = null;
    daemon.telemetrySubsystem._lazyLsClient = {
      server: { mode: 'renderer-proxy' },
      call: async () => ({ results: [] }),
      trajectory: async (_id, opts) => {
        capturedForce = opts?.force;
        return { numTotalSteps: 1, numTotalGeneratorMetadata: 0, trajectory: { cascadeId: _id, steps: [], generatorMetadata: [] } };
      },
    };
    await daemon.fetchUsageRollupBatch([{ id: '66666666-7777-8888-9999-aaaaaaaaaaaa', gmOffset: 0 }]);
    assert.equal(capturedForce, false, 'fetchUsageRollupBatch must not force-bypass proxy trajectory cache when gmOffset === 0');
  } finally {
    fs.watch = origWatch;
    if (prevDevWatch === undefined) delete process.env.AG_PRISM_DEV_WATCH;
    else process.env.AG_PRISM_DEV_WATCH = prevDevWatch;
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('security-daemon 10: self-heals missing mainFrameId after initial Page.getFrameTree timeout while keeping sub-iframes 100% fail-closed', async () => {
  const workDir = makeTempDir('ag-prism-sec-ft-heal-');
  const targetPluginDir = path.join(workDir, 'agy-prism-studio');
  await installPluginTool.installPlugin({
    targetDir: targetPluginDir,
    noCdp: true,
    skipHostConfig: true,
    startDaemon: false,
  });

  let daemon = null;
  try {
    const cfgPath = path.join(targetPluginDir, 'config.json');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify(
        {
          omniModule: 'off',
          sidebarStudio: 'off',
          updateChannel: 'stable',
          telemetryModule: 'auto',
        },
        null,
        2
      ) + '\n',
      'utf8'
    );

    daemon = new PrismDaemon({
      rootDir: targetPluginDir,
      overridePort: 19996,
      pollIntervalMs: 5000,
      enableAutoUpdateTimer: false,
      silent: true,
    });

    let getFrameTreeCalls = 0;
    let shouldFailFrameTree = true;
    const runtimeMethods = [];
    const evalResponses = [];
    const listeners = new Map();

    const fakeSession = {
      closed: false,
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      emit(ev, params) {
        for (const fn of listeners.get(ev) || []) fn(params);
      },
      async send(method, params = {}) {
        if (method === 'Page.getFrameTree') {
          getFrameTreeCalls += 1;
          if (shouldFailFrameTree) {
            throw new Error('CDP timeout: Page.getFrameTree');
          }
          await new Promise((r) => setTimeout(r, 15));
          return { frameTree: { frame: { id: 'MAIN_F' } } };
        }
        if (method === 'Runtime.disable' || method === 'Runtime.enable') {
          runtimeMethods.push(method);
        }
        if (method === 'Runtime.enable') {
          this.emit('Runtime.executionContextCreated', {
            context: { id: 1, auxData: { frameId: 'MAIN_F', isDefault: true, type: 'default' } },
          });
          this.emit('Runtime.executionContextCreated', {
            context: { id: 2, auxData: { frameId: 'SUB_IFRAME_F', isDefault: true, type: 'default' } },
          });
          this.emit('Runtime.executionContextCreated', {
            context: { id: 3, auxData: { frameId: 'MAIN_F', isDefault: false, type: 'isolated' } },
          });
          return {};
        }
        if (method === 'Runtime.evaluate') {
          evalResponses.push({ contextId: params.contextId, expression: String(params.expression || '') });
          return {};
        }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          return { identifier: 'doc-sc-ft' };
        }
        return {};
      },
      async evaluate(expr) {
        const s = String(expr || '');
        if (s.includes('needsDashboardSync')) {
          return {
            ready: true,
            isHostDom: true,
            href: 'vscode-file://vscode-app/workbench.html',
            prismAttr: daemon._cdp.PLUGIN_VERSION,
            hasPrism: true,
            hasRepoBridge: true,
            hasUsageBridge: true,
            hasOmniBridge: false,
            hasOmniServerMeta: false,
            hasOmni: false,
            omniMode: 'off',
            hasSidebarBridge: false,
            hasSidebar: false,
            sidebarMode: 'off',
            hasInlineDiff: true,
            codeHash: daemon.channelOrchestrator.codeHash,
            hasLegacyCss: false,
            needsDashboardSync: false,
          };
        }
        return { ok: true, status: 'ok', refreshed: true };
      },
      close() {
        this.closed = true;
      },
    };

    const origConnect = daemon._cdp.CdpSession.connect;
    daemon._cdp.CdpSession.connect = async () => fakeSession;
    const entry = await daemon.attachTarget({
      id: 'T_FT_TIMEOUT',
      title: 'Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:19996/devtools/page/T_FT_TIMEOUT',
    });
    daemon._cdp.CdpSession.connect = origConnect;

    // 1) attachTarget retries once on initial Page.getFrameTree timeout (2 attempts total), leaving mainFrameId null
    assert.equal(getFrameTreeCalls, 2, 'attachTarget must retry Page.getFrameTree once on initial timeout');
    assert.equal(entry.mainFrameId, null, 'entry.mainFrameId remains null when initial Page.getFrameTree times out');

    // 2) Non-default isolated world context is rejected immediately without even triggering Page.getFrameTree RPC
    await daemon.handleBindingCall(entry, {
      name: daemon._cdp.SETTING_BINDING,
      payload: JSON.stringify({ key: 'darkAuraStyle', value: 'neon' }),
      executionContextId: 3,
    });
    assert.equal(getFrameTreeCalls, 2, 'Isolated world binding call must not trigger Page.getFrameTree RPC');
    assert.equal(daemon._cdp.readConfig().darkAuraStyle, 'prism');

    // 3) FrameTree recovers: concurrent sub-iframe + main-frame binding calls coalesce into 1 Page.getFrameTree RPC;
    //    sub-iframe stays 100% fail-closed while main-frame REPO_BINDING & SETTING_BINDING succeed immediately!
    daemon.executeRepoAction = async () => ({ ok: true, status: 'clean' });
    shouldFailFrameTree = false;
    await Promise.all([
      daemon.handleBindingCall(entry, {
        name: daemon._cdp.SETTING_BINDING,
        payload: JSON.stringify({ key: 'darkAuraStyle', value: 'neon' }),
        executionContextId: 2,
      }),
      daemon.handleBindingCall(entry, {
        name: REPO_BINDING,
        payload: JSON.stringify({ id: 999, action: 'status' }),
        executionContextId: 2,
      }),
      daemon.handleBindingCall(entry, {
        name: REPO_BINDING,
        payload: JSON.stringify({ id: 101, action: 'status' }),
        executionContextId: 1,
      }),
      daemon.handleBindingCall(entry, {
        name: daemon._cdp.SETTING_BINDING,
        payload: JSON.stringify({ key: 'telemetryModule', value: 'off' }),
        executionContextId: 1,
      }),
    ]);

    assert.equal(getFrameTreeCalls, 3, 'Concurrent binding self-heal must coalesce into a single Page.getFrameTree call');
    assert.equal(entry.mainFrameId, 'MAIN_F');
    assert.equal(entry.hasFrameTree, true);
    assert.equal(entry.sidebarHostContextId, 1, '_ensureMainFrameId must backfill sidebarHostContextId when host was already verified');

    // Sub-iframe calls must be 100% dropped (fail-closed)
    assert.equal(daemon._cdp.readConfig().darkAuraStyle, 'prism', 'Sub-iframe SETTING_BINDING must remain 100% blocked');
    assert.equal(
      evalResponses.some((r) => r.contextId === 2 || r.expression.includes('999')),
      false,
      'Sub-iframe REPO_BINDING must never receive a response'
    );

    // Main-frame calls must succeed after self-healing mainFrameId
    assert.equal(daemon._cdp.readConfig().telemetryModule, 'off', 'Main-frame SETTING_BINDING must succeed after mainFrameId self-heal');
    assert.equal(
      evalResponses.some((r) => r.contextId === 1 && r.expression.includes('__agPrismRepoBridge.resolve(101,')),
      true,
      'Main-frame REPO_BINDING must resolve cleanly after mainFrameId self-heal'
    );

    // 4) _verifyAndHealEntryUnlocked resyncs Runtime contexts via Runtime.disable -> Runtime.enable if main default context is missing
    entry.contextFrames.delete(1);
    daemon.sessionRegistry.browserSession = { closed: false };
    entry.healthyStreak = 5;
    entry.verifyDirty = false;
    entry.lastVerifiedCodeHash = daemon.channelOrchestrator.codeHash;
    entry.lastVerifyAt = Date.now() - 1000;
    runtimeMethods.length = 0;

    const healRes = await daemon.verifyAndHealEntry(entry, false);
    assert.equal(Boolean(healRes.skipped), false, 'verifyAndHealEntry must bypass backoff skip when main default context is missing');
    assert.deepEqual(
      runtimeMethods.slice(0, 2),
      ['Runtime.disable', 'Runtime.enable'],
      'verifyAndHealEntry must run Runtime.disable -> Runtime.enable to resync missing main default context'
    );
    assert.equal(daemon._hasMainDefaultContext(entry), true, 'Main default context must be restored after Runtime resync');

    await daemon.handleBindingCall(entry, {
      name: REPO_BINDING,
      payload: JSON.stringify({ id: 102, action: 'status' }),
      executionContextId: 1,
    });
    await daemon.handleBindingCall(entry, {
      name: daemon._cdp.SETTING_BINDING,
      payload: JSON.stringify({ key: 'darkAuraStyle', value: 'neon' }),
      executionContextId: 2,
    });
    assert.equal(
      evalResponses.some((r) => r.contextId === 1 && r.expression.includes('__agPrismRepoBridge.resolve(102,')),
      true,
      'Main-frame REPO_BINDING must work after Runtime context resync'
    );
    assert.equal(daemon._cdp.readConfig().darkAuraStyle, 'prism', 'Sub-iframe must remain 100% blocked after Runtime context resync');
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('security-daemon 11 (#229 P1-2, P1-4, P2-4): WALLPAPER_BINDING forbids inline token, enforces contextId broadcast, removes binding on detachAll/tick, and fails closed without frame tree outside tests', async () => {
  const workDir = makeTempDir('ag-sec-wp-p1-');
  const portFile = path.join(workDir, 'DevToolsActivePort');
  fs.writeFileSync(portFile, '49991\n/devtools/browser/test\n', 'utf8');

  const secretToken = 'SECRET_BEARER_TOKEN_DO_NOT_INLINE_987654';
  const secretPath = 'C:\\Users\\Private\\wallpaper-secret.mp4';
  let currentWpCfg = {
    enabled: true,
    mediaPath: secretPath,
    mediaType: 'video',
    mediaUrl: `http://127.0.0.1:45555/media?token=${secretToken}`,
    opacity: 0.35,
    blurPx: 0,
    dimOverlay: 0.3,
    fit: 'cover',
    pauseOnBlur: true,
  };
  let actionCalls = 0;

  const mockWallpaperSvc = {
    getConfigSync() {
      return { ...currentWpCfg };
    },
    isEnabledSync() {
      return Boolean(currentWpCfg.enabled);
    },
    async handleAction(action, payload) {
      actionCalls += 1;
      if (action === 'save-config') {
        currentWpCfg = {
          ...currentWpCfg,
          ...payload,
          mediaUrl: 'http://127.0.0.1:45555/media?token=ROTATED_TOKEN_NEW_111',
        };
      }
      return { ok: true, action, config: this.getConfigSync() };
    },
    dispose() {},
  };

  function makeHostSession({ mainFrameId, mainCtxId, isHostDom = true }) {
    const listeners = new Map();
    const calls = [];
    const evals = [];
    let domAliveIsHost = isHostDom;
    return {
      closed: false,
      onClose: null,
      setHostDom(v) {
        domAliveIsHost = Boolean(v);
      },
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      emit(ev, params) {
        for (const fn of listeners.get(ev) || []) fn(params);
      },
      async send(method, params = {}) {
        calls.push({ method, params });
        if (method === 'Page.getFrameTree') {
          return { frameTree: { frame: { id: mainFrameId, url: 'vscode-file://vscode-app/workbench.html' } } };
        }
        if (method === 'Runtime.enable') {
          this.emit('Runtime.executionContextCreated', {
            context: {
              id: mainCtxId,
              auxData: { frameId: mainFrameId, isDefault: true, type: 'default' },
            },
          });
          return {};
        }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          return { identifier: `sc-${calls.length}` };
        }
        if (method === 'Runtime.evaluate') {
          evals.push({ expression: String(params.expression || ''), contextId: params.contextId, viaSend: true });
          return { result: { type: 'undefined' } };
        }
        return {};
      },
      async evaluate(expr) {
        const s = String(expr || '');
        evals.push({ expression: s, contextId: undefined, viaSend: false });
        if (s.includes('needsDashboardSync') || (s.includes('isHostDom') && s.includes('hasWallpaper'))) {
          return {
            ready: true,
            isHostDom: domAliveIsHost,
            href: 'vscode-file://vscode-app/workbench.html',
            prismAttr: cdpMod.PLUGIN_VERSION,
            hasPrism: domAliveIsHost,
            hasRepoBridge: domAliveIsHost,
            hasUsageBridge: domAliveIsHost,
            hasOmniBridge: false,
            hasOmniServerMeta: false,
            hasOmni: false,
            omniMode: 'off',
            hasSidebarBridge: false,
            hasSidebar: false,
            sidebarMode: 'off',
            hasInlineDiff: domAliveIsHost,
            hasWallpaper: domAliveIsHost,
            hasWallpaperUi: domAliveIsHost,
            codeHash: '',
            hasLegacyCss: false,
            needsDashboardSync: false,
          };
        }
        return domAliveIsHost ? { ok: true, status: 'ok' } : { ok: false, status: 'skipped-non-host' };
      },
      close() {
        if (this.closed) return;
        this.closed = true;
        if (typeof this.onClose === 'function') this.onClose();
      },
      getCalls: () => calls,
      getEvals: () => evals,
    };
  }

  let daemon = null;
  try {
    daemon = new PrismDaemon({
      rootDir: ROOT_DIR,
      bundleCachePath: false,
      portFile,
      enabledCheck: () => true,
      enableAutoUpdateTimer: false,
      silent: true,
      wallpaperService: mockWallpaperSvc,
    });
    daemon.daemonLoop.running = true;

    // 1) P1-2: _buildWallpaperExprForConfig must never inline initialWallpaperConfig / Bearer Token / mediaPath into NewDocument expression
    const capturedOpts = [];
    const origBuildWp = daemon._cdp.buildWallpaperExpression;
    daemon._cdp = {
      ...daemon._cdp,
      buildWallpaperExpression(cfg, opts) {
        capturedOpts.push(opts);
        return origBuildWp(cfg, opts);
      },
    };
    const wpEnabledCfg = { ...daemon._cdp.DEFAULT_CONFIG, wallpaperModule: 'on' };
    const expr1 = daemon._buildWallpaperExprForConfig(wpEnabledCfg);
    assert.ok(expr1 && expr1.length > 0, 'buildWallpaperExpression must still return valid script');
    assert.equal(expr1.includes(secretToken), false, 'NewDocument wallpaperExpr must NOT inline mediaUrl Bearer Token');
    assert.equal(expr1.includes(secretPath), false, 'NewDocument wallpaperExpr must NOT inline mediaPath');
    assert.equal(
      capturedOpts.some((o) => o && typeof o === 'object' && 'initialWallpaperConfig' in o),
      false,
      '_buildWallpaperExprForConfig must NOT pass initialWallpaperConfig to buildWallpaperExpression'
    );
    // Even if external cacheOpts carries initialWallpaperConfig, it must be stripped
    const expr2 = daemon._buildWallpaperExprForConfig(wpEnabledCfg, {
      initialWallpaperConfig: { mediaUrl: 'http://127.0.0.1:45555/media?token=LEAKED_FROM_OPTS' },
    });
    assert.equal(expr2.includes('LEAKED_FROM_OPTS'), false, 'Explicit initialWallpaperConfig in cacheOpts must be stripped');

    // 2) P1-4: Multi-window broadcast must verify sidebarHostVerified === true and bind explicit contextId: other.sidebarHostContextId
    const sHost1 = makeHostSession({ mainFrameId: 'F_HOST_1', mainCtxId: 11 });
    const sHost2 = makeHostSession({ mainFrameId: 'F_HOST_2', mainCtxId: 22 });
    const sUndef = makeHostSession({ mainFrameId: 'F_UNDEF', mainCtxId: 33 });
    const sFalse = makeHostSession({ mainFrameId: 'F_FALSE', mainCtxId: 44 });
    const sNoCtx = makeHostSession({ mainFrameId: 'F_NOCTX', mainCtxId: 55 });
    const sStaleDoc = makeHostSession({ mainFrameId: 'F_STALE', mainCtxId: 66 });

    const connectMap = {
      'ws://127.0.0.1:49991/h1': sHost1,
      'ws://127.0.0.1:49991/h2': sHost2,
    };
    daemon._cdp = {
      ...daemon._cdp,
      listPages: async () => [
        { id: 'H1', type: 'page', title: 'Antigravity 1', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:49991/h1' },
      ],
      CdpSession: {
        connect: async (wsUrl) => connectMap[wsUrl],
      },
    };

    const entry1 = await daemon.attachTarget({ id: 'H1', type: 'page', title: 'Antigravity 1', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:49991/h1' });
    const entry2 = await daemon.attachTarget({ id: 'H2', type: 'page', title: 'Antigravity 2', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:49991/h2' });
    assert.equal(entry1.sidebarHostVerified, true);
    assert.equal(entry2.sidebarHostVerified, true);
    assert.equal(entry2.sidebarHostContextId, 22);

    // Inject 4 unverified/navigating/stale-generation sessions and confirm broadcast skips all of them
    daemon.sessionRegistry.sessions.set('ws://127.0.0.1:49991/undef', {
      wsUrl: 'ws://127.0.0.1:49991/undef',
      session: sUndef,
      sidebarHostVerified: undefined,
      sidebarHostContextId: 33,
      mainFrameId: 'F_UNDEF',
      contextFrames: new Map([[33, { frameId: 'F_UNDEF', isDefault: true, type: 'default', docGen: 0 }]]),
      sidebarDocument: 0,
      sidebarVerifiedDocument: 0,
      wallpaperSkipped: false,
    });
    daemon.sessionRegistry.sessions.set('ws://127.0.0.1:49991/false', {
      wsUrl: 'ws://127.0.0.1:49991/false',
      session: sFalse,
      sidebarHostVerified: false,
      sidebarHostContextId: 44,
      mainFrameId: 'F_FALSE',
      contextFrames: new Map([[44, { frameId: 'F_FALSE', isDefault: true, type: 'default', docGen: 0 }]]),
      sidebarDocument: 0,
      sidebarVerifiedDocument: 0,
      wallpaperSkipped: false,
    });
    daemon.sessionRegistry.sessions.set('ws://127.0.0.1:49991/noctx', {
      wsUrl: 'ws://127.0.0.1:49991/noctx',
      session: sNoCtx,
      sidebarHostVerified: true,
      sidebarHostContextId: null,
      mainFrameId: 'F_NOCTX',
      contextFrames: new Map(),
      sidebarDocument: 0,
      sidebarVerifiedDocument: 0,
      wallpaperSkipped: false,
    });
    daemon.sessionRegistry.sessions.set('ws://127.0.0.1:49991/staledoc', {
      wsUrl: 'ws://127.0.0.1:49991/staledoc',
      session: sStaleDoc,
      sidebarHostVerified: true,
      sidebarHostContextId: 66,
      mainFrameId: 'F_STALE',
      contextFrames: new Map([[66, { frameId: 'F_STALE', isDefault: true, type: 'default', docGen: 1 }]]),
      sidebarDocument: 2,
      sidebarVerifiedDocument: 1,
      wallpaperSkipped: false,
    });

    await daemon.handleBindingCall(entry1, {
      name: WALLPAPER_BINDING,
      payload: JSON.stringify({ id: 201, action: 'save-config', payload: { opacity: 0.55 } }),
      executionContextId: 11,
    });
    assert.equal(actionCalls, 1);

    const h2Broadcast = sHost2.getEvals().find((e) => e.expression.includes('window.__agPrismWallpaper?.applyConfig?.('));
    assert.ok(h2Broadcast, 'Verified host2 must receive wallpaper config broadcast');
    assert.equal(h2Broadcast.viaSend, true, 'Broadcast must use Runtime.evaluate with explicit contextId');
    assert.equal(h2Broadcast.contextId, 22, 'Broadcast must strictly bind contextId = other.sidebarHostContextId');

    for (const [label, sess] of [
      ['sidebarHostVerified=undefined', sUndef],
      ['sidebarHostVerified=false', sFalse],
      ['sidebarHostContextId=null', sNoCtx],
      ['stale sidebarVerifiedDocument', sStaleDoc],
    ]) {
      assert.equal(
        sess.getEvals().some((e) => e.expression.includes('applyConfig') || e.expression.includes('ROTATED_TOKEN')),
        false,
        `Unverified/navigating session (${label}) must NEVER receive wallpaper Token broadcast`
      );
    }

    // Remove placeholder sessions while keeping entry1 / entry2 for lifecycle teardown checks
    daemon.sessionRegistry.sessions.delete('ws://127.0.0.1:49991/undef');
    daemon.sessionRegistry.sessions.delete('ws://127.0.0.1:49991/false');
    daemon.sessionRegistry.sessions.delete('ws://127.0.0.1:49991/noctx');
    daemon.sessionRegistry.sessions.delete('ws://127.0.0.1:49991/staledoc');

    // 3) P1-4: tick() detach path must invoke _removeWallpaperBinding(entry2)
    sHost2.setHostDom(false);
    await daemon.tick();
    assert.equal(
      sHost2.getCalls().some((c) => c.method === 'Runtime.removeBinding' && c.params?.name === WALLPAPER_BINDING),
      true,
      'tick() detach path must invoke Runtime.removeBinding for WALLPAPER_BINDING'
    );
    assert.equal(entry2.wallpaperBindingAdded, false);

    // 4) P1-4: detachAll() must invoke _removeWallpaperBinding(entry1)
    await daemon.detachAll(false);
    assert.equal(
      sHost1.getCalls().some((c) => c.method === 'Runtime.removeBinding' && c.params?.name === WALLPAPER_BINDING),
      true,
      'detachAll() must invoke Runtime.removeBinding for WALLPAPER_BINDING'
    );
    assert.equal(entry1.wallpaperBindingAdded, false);

    // 5) P2-4: hasTrackedFrames === false branch must reject when sidebarHostVerified !== true and fail-closed 100% outside test runtime
    const noFrameUnverifiedEntry = {
      session: makeHostSession({ mainFrameId: 'NONE', mainCtxId: 1 }),
      hasFrameTree: false,
      mainFrameId: null,
      contextFrames: new Map(),
      sidebarHostVerified: false,
    };
    const prevActionCalls = actionCalls;
    await daemon.handleBindingCall(noFrameUnverifiedEntry, {
      name: WALLPAPER_BINDING,
      payload: JSON.stringify({ id: 301, action: 'get-config' }),
    });
    assert.equal(actionCalls, prevActionCalls, 'WALLPAPER_BINDING must reject unverified entry even when hasTrackedFrames === false');

    // Verify in a clean non-test subprocess that hasTrackedFrames === false fails closed via !isAutomatedTestRuntime() even when sidebarHostVerified=true
    const cleanEnv = { ...process.env };
    delete cleanEnv.NODE_ENV;
    delete cleanEnv.NODE_TEST_CONTEXT;
    const daemonModuleUrl = new URL('../sidecars/daemon/main.mjs', import.meta.url).href;
    const probeOut = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        [
          `import { PrismDaemon, WALLPAPER_BINDING } from ${JSON.stringify(daemonModuleUrl)};`,
          'let called = 0;',
          `const d = new PrismDaemon({ rootDir: ${JSON.stringify(ROOT_DIR)}, bundleCachePath: false, enableAutoUpdateTimer: false, silent: true, wallpaperService: { async handleAction() { called += 1; return { ok: true }; }, dispose() {} } });`,
          'const entry = { session: { closed: false, async send() { return {}; } }, hasFrameTree: false, mainFrameId: null, contextFrames: new Map(), sidebarHostVerified: true };',
          'await d.handleBindingCall(entry, { name: WALLPAPER_BINDING, payload: JSON.stringify({ id: 1, action: "get-config" }) });',
          'console.log(JSON.stringify({ called }));',
          'await d.stop(false);',
        ].join('\n'),
      ],
      { encoding: 'utf8', env: cleanEnv }
    ).trim();
    assert.deepEqual(
      JSON.parse(probeOut),
      { called: 0 },
      'WALLPAPER_BINDING hasTrackedFrames===false branch must fail-closed when !isAutomatedTestRuntime()'
    );
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('Privacy hardline: daemon stays 100% offline with zero update timers and rejects retired Git/auto-update RPCs', async () => {
  const workDir = makeTempDir('prism-offline-privacy-');
  const pluginDir = path.join(workDir, 'plugin');
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.writeFileSync(
    path.join(pluginDir, 'cdp.js'),
    "module.exports={PLUGIN_VERSION:'1.0.9-beta.2',DEFAULT_CONFIG:{omniModule:'off'},readConfig:()=>({omniModule:'off'}),validateConfigEntry:()=>true,buildInjectExpression:()=>'(()=>{})()',buildConfigRefreshExpression:()=>'(()=>({refreshed:true}))()'};\n",
    'utf8'
  );

  let daemon = null;
  try {
    daemon = new PrismDaemon({
      rootDir: pluginDir,
      bundleCachePath: false,
      silent: true,
      enableStorageGuardTimer: false,
      pollIntervalMs: 60000,
    });
    daemon.tick = async () => {};
    daemon.start();

    assert.equal(daemon.updateStorageSubsystem.updateService, undefined, 'Daemon must not instantiate online UpdateService');
    assert.equal(daemon.updateStorageSubsystem._updateInitialTimer, undefined, 'Daemon must not schedule startup update check timers');
    assert.equal(daemon.updateStorageSubsystem._updateIntervalTimer, undefined, 'Daemon must not schedule periodic update check timers');

    for (const action of ['status', 'pull', 'update-status', 'check-update', 'apply-update']) {
      const res = await daemon.executeRepoAction({ action });
      assert.equal(res.ok, false, `Retired action "${action}" must be rejected`);
      assert.equal(res.error, 'unsupported_action');
    }
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('security-daemon 24: RetrieveUserQuotaSummary({ forceRefresh: true }) enforces non-bypassable >=60s cooldown in PrismDaemon and AntigravityClient', async () => {
  // 1) Guard itself cannot bypass the 60s minimum floor
  assert.equal(MIN_QUOTA_FORCE_REFRESH_COOLDOWN_MS, 60_000);
  let now = 10_000;
  const guard = new QuotaForceRefreshGuard({ cooldownMs: 500, now: () => now });
  assert.equal(guard.cooldownMs, 60_000, 'Cooldown must clamp up to >= 60s');
  assert.equal(guard.prepare({ forceRefresh: 'true' }).body.forceRefresh, undefined);
  const first = guard.prepare({ forceRefresh: true });
  assert.equal(first.action, 'forward');
  assert.equal(first.body.forceRefresh, true);
  assert.equal(first.downgraded, false);

  // Before a valid success response arrives (incl. null / empty groups / empty buckets), forceRefresh must never lock out for 60s
  now += 15_000;
  guard.recordSuccess(null);
  guard.recordSuccess({ response: { groups: [] } });
  guard.recordSuccess({ groups: [{ displayName: 'Gemini', buckets: [] }] });
  const stillAllowed = guard.prepare({ forceRefresh: true, tag: 'x' });
  assert.equal(stillAllowed.action, 'forward');
  assert.equal(stillAllowed.body.forceRefresh, true);
  assert.equal(stillAllowed.downgraded, false);
  assert.equal(guard.getState('').remainingMs, 0);

  // After caching valid quota, another forceRefresh inside cooldown short-circuits to cached value
  guard.recordSuccess({ credits: 42 });
  now += 15_000;
  const cachedHit = guard.prepare({ forceRefresh: true });
  assert.equal(cachedHit.action, 'cached');
  assert.deepEqual(cachedHit.result, { credits: 42 });

  // After 60s elapses from recordSuccess, allow forceRefresh: true again
  now += 46_000;
  const afterCooldown = guard.prepare({ forceRefresh: true });
  assert.equal(afterCooldown.action, 'forward');
  assert.equal(afterCooldown.body.forceRefresh, true);

  // 2) PrismDaemon._invokeRendererLsRpc E2E mandatory throttling
  let daemonClock = 100_000;
  const workDir = makeTempDir('prism-quota-guard-');
  const daemon = new PrismDaemon({
    rootDir: ROOT_DIR,
    logFile: path.join(workDir, 'daemon.log'),
    quotaCooldownNow: () => daemonClock,
  });
  const sentBodies = [];
  daemon._getRendererRpcCandidates = () => [
    {
      session: {
        evaluate: async (expr) => {
          const m = /const body = (.*?);/.exec(String(expr || '')) || /body:\s*JSON\.stringify\((.*?)\)/.exec(String(expr || ''));
          let parsed = {};
          if (m) {
            try { parsed = JSON.parse(m[1]); } catch {}
          } else {
            parsed = { forceRefresh: /"forceRefresh"\s*:\s*true/.test(String(expr || '')) };
          }
          sentBodies.push(parsed);
          return {
            ok: true,
            data: {
              response: {
                groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.9 }] }],
              },
              seq: sentBodies.length,
            },
          };
        },
      },
    },
  ];
  try {
    const r1 = await daemon._invokeRendererLsRpc('RetrieveUserQuotaSummary', { forceRefresh: true });
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].forceRefresh, true);
    assert.ok(r1);

    // Rapid refresh after 30s -> reuses cache, 0 new RPCs
    daemonClock += 30_000;
    const r2 = await daemon._invokeRendererLsRpc('RetrieveUserQuotaSummary', { forceRefresh: true });
    assert.equal(sentBodies.length, 1, 'Repeated forceRefresh within 60s must reuse cached result without hitting host RPC');
    assert.deepEqual(r2, r1);

    // Allowed again after 61s
    daemonClock += 31_000;
    const r3 = await daemon._invokeRendererLsRpc('RetrieveUserQuotaSummary', { forceRefresh: true });
    assert.equal(sentBodies.length, 2);
    assert.equal(sentBodies[1].forceRefresh, true);
    assert.ok(r3);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  // 3) AntigravityClient.call proxy layer also enforces >= 60s throttle
  let clientClock = 200_000;
  const clientCalls = [];
  const client = new AntigravityClient({
    now: () => clientClock,
    rendererRpc: async (method, body) => {
      clientCalls.push({ method, body });
      return { plan: 'pro', seq: clientCalls.length };
    },
  });
  client.server = { port: 0, csrf: '', pid: 0, mode: 'renderer-proxy' };
  client.discoveredAt = clientClock;

  const c1 = await client.call('RetrieveUserQuotaSummary', { forceRefresh: true });
  assert.equal(clientCalls.length, 1);
  assert.equal(clientCalls[0].body.forceRefresh, true);
  assert.equal(c1.seq, 1);

  clientClock += 20_000;
  const c2 = await client.call('RetrieveUserQuotaSummary', { forceRefresh: true });
  assert.equal(clientCalls.length, 1, 'AntigravityClient must throttle repeated forceRefresh within 60s');
  assert.equal(c2.seq, 1);

  clientClock += 45_000;
  const c3 = await client.call('RetrieveUserQuotaSummary', { forceRefresh: true });
  assert.equal(clientCalls.length, 2);
  assert.equal(clientCalls[1].body.forceRefresh, true);
  assert.equal(c3.seq, 2);
});

test('security-daemon 25: app_storage.json pending runInBackground marker recovers on PrismDaemon.start() and rejects symlink markers', async () => {
  const workDir = makeTempDir('prism-runinbg-rec-');
  let daemon = null;
  try {
    const appDir = path.join(workDir, 'Antigravity');
    fs.mkdirSync(appDir, { recursive: true });
    const appStoragePath = path.join(appDir, 'app_storage.json');
    fs.writeFileSync(appStoragePath, JSON.stringify({ runInBackground: true, theme: 'obsidian' }, null, 2), 'utf8');

    // 1) suspend writes crash-recovery marker and sets runInBackground to false
    const snap = cdpMod.suspendAntigravityRunInBackground(appStoragePath);
    assert.equal(snap.modified, true);
    const markerPath = path.join(appDir, '.pending-restore-run-in-bg.json');
    assert.equal(fs.existsSync(markerPath), true, 'suspend must write .pending-restore-run-in-bg.json');
    assert.equal(JSON.parse(fs.readFileSync(appStoragePath, 'utf8')).runInBackground, false);

    // Simulate host writing a new field prior to crash
    const mutated = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
    mutated.newHostSetting = 'preserved';
    fs.writeFileSync(appStoragePath, JSON.stringify(mutated, null, 2), 'utf8');

    // 2) Daemon boot detects leftover recovery marker -> auto-restores runInBackground, preserves new field, and deletes marker
    daemon = new PrismDaemon({
      rootDir: ROOT_DIR,
      logFile: path.join(workDir, 'daemon.log'),
      pendingRunInBgMarkerPath: markerPath,
      port: 0,
      pollIntervalMs: 60_000,
    });
    daemon._runUpdateCheckOnBoot = () => {};
    daemon.tick = async () => {};
    daemon.start();

    const recovered = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
    assert.equal(recovered.runInBackground, true, 'Daemon boot must restore runInBackground=true from pending marker');
    assert.equal(recovered.newHostSetting, 'preserved', 'Daemon recovery must preserve newly written host settings');
    assert.equal(fs.existsSync(markerPath), false, 'Pending restore marker must be removed after recovery');

    // 3) Normal suspend -> restore cleans up marker automatically
    const snap2 = cdpMod.suspendAntigravityRunInBackground(appStoragePath);
    assert.equal(snap2.modified, true);
    assert.equal(fs.existsSync(markerPath), true);
    const restored = await cdpMod.restoreAntigravityRunInBackground(appStoragePath, snap2);
    assert.equal(restored.restored, true);
    assert.equal(fs.existsSync(markerPath), false, 'Normal restore must clear pending marker');
    assert.equal(JSON.parse(fs.readFileSync(appStoragePath, 'utf8')).runInBackground, true);

    // 4) Refuse reading recovery marker through symlink/junction path
    const recMod = require(path.join(ROOT_DIR, 'src', 'platform', 'run-in-bg-recovery.cjs'));
    const realMarkerDir = path.join(workDir, 'real-marker-dir');
    fs.mkdirSync(realMarkerDir, { recursive: true });
    fs.writeFileSync(
      path.join(realMarkerDir, '.pending-restore-run-in-bg.json'),
      JSON.stringify({ version: 1, appStoragePath, originalValue: true }),
      'utf8'
    );
    const linkMarkerDir = path.join(workDir, 'link-marker-dir');
    fs.symlinkSync(realMarkerDir, linkMarkerDir, process.platform === 'win32' ? 'junction' : 'dir');
    const symRes = recMod.recoverPendingRunInBgRestoreFromMarker(
      path.join(linkMarkerDir, '.pending-restore-run-in-bg.json')
    );
    assert.equal(symRes.recovered, false);
    assert.equal(symRes.reason, 'symlink-marker');
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('security-daemon 26: daemon.log and watch.log enforce 0o600 permissions and redact user home directory to <USER_HOME>', () => {
  const workDir = makeTempDir('prism-log-redact-');
  try {
    const fakeHome = process.platform === 'win32' ? 'C:\\Users\\AliceDemo' : '/Users/alicedemo';
    const sample = `failed reading ${fakeHome}${path.sep}.antigravity${path.sep}config.json with Bearer secret_token_12345`;
    const redacted = sanitizeLogLine(sample, fakeHome);
    assert.equal(redacted.includes('AliceDemo') || redacted.includes('alicedemo'), false);
    assert.equal(redacted.includes('secret_token_12345'), false);
    assert.match(redacted, /<USER_HOME>/);
    assert.match(redacted, /\*\*\*REDACTED\*\*\*/);

    const logFile = path.join(workDir, 'daemon.log');
    const daemon = new PrismDaemon({ rootDir: ROOT_DIR, logFile, silent: false });
    daemon.logger.silent = false;
    daemon.logger.logFile = logFile;
    const realHome = os.homedir();
    daemon.log(`Opened ${path.join(realHome, 'secret-project', 'file.txt')} token=sk-abc123456789`);
    const written = fs.readFileSync(logFile, 'utf8');
    assert.equal(written.includes(realHome), false, 'daemon.log must never leak os.homedir()');
    assert.match(written, /<USER_HOME>/);
    assert.equal(written.includes('sk-abc123456789'), false);

    // Statically verify daemon.log (src/daemon/logger.mjs) and watch.log (inject.js) both explicitly set mode: 0o600
    const loggerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'daemon', 'logger.mjs'), 'utf8');
    const injectSrc = fs.readFileSync(path.join(ROOT_DIR, 'inject.js'), 'utf8');
    assert.match(loggerSrc, /appendFileSync\(this\.logFile,[\s\S]{0,120}mode:\s*0o600/);
    assert.match(injectSrc, /appendFileSync\(LOG_FILE,[\s\S]{0,120}mode:\s*0o600/);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('security-daemon 27: build-common, install-plugin.cjs and copyUpdatedRuntimeFromRepo all package/sync src/ runtime modules', () => {
  // 1) build-common.mjs collectNativePluginEntries includes all core src/daemon/* modules
  const entries = collectNativePluginEntries();
  const relSet = new Set(
    entries.map((e) => String(e?.name || '').replace(/\\/g, '/').replace(/^native-plugin\//, ''))
  );
  const allSrcDaemonModules = fs
    .readdirSync(path.join(ROOT_DIR, 'src', 'daemon'))
    .filter((f) => f.endsWith('.mjs') || f.endsWith('.cjs'))
    .map((f) => `src/daemon/${f}`);
  for (const requiredRel of [
    ...allSrcDaemonModules,
    'src/security/net-guard.mjs',
    'src/security/win-picker.mjs',
  ]) {
    assert.equal(relSet.has(requiredRel), true, `collectNativePluginEntries must include ${requiredRel}`);
  }

  // 2) tools/install-plugin.cjs DIRS_TO_SYNC includes "src"
  const installSrc = fs.readFileSync(path.join(ROOT_DIR, 'tools', 'install-plugin.cjs'), 'utf8');
  assert.match(installSrc, /DIRS_TO_SYNC\s*=\s*\[[^\]]*["']src["']/);

  // 3) copyUpdatedRuntimeFromRepo syncs src/ directory into target plugin dir
  const dstDir = makeTempDir('prism-sync-src-');
  try {
    copyUpdatedRuntimeFromRepo(ROOT_DIR, dstDir, []);
    assert.equal(fs.existsSync(path.join(dstDir, 'src', 'daemon', 'uninstall-runner.mjs')), true);
    assert.equal(fs.existsSync(path.join(dstDir, 'src', 'daemon', 'quota-guard.mjs')), true);
    assert.equal(fs.existsSync(path.join(dstDir, 'src', 'security', 'net-guard.mjs')), true);
  } finally {
    fs.rmSync(dstDir, { recursive: true, force: true });
  }
});

test('Renderer quota cooldown follows the account and canonical scope across windows and retries', async () => {
  let now = 100_000;
  const daemon = new PrismDaemon({ quotaCooldownNow: () => now });
  const tel = daemon.telemetrySubsystem;
  const sends = [];
  function windowEntry(pageId, detectedScopeKey, email) {
    return { pageId, detectedScopeKey, session: { evaluate: async expr => {
      if (expr.includes('"method":"GetUserStatus"')) return { ok: true, data: { userStatus: { email } } };
      sends.push(/"forceRefresh":true/.test(expr));
      return { ok: true, data: { groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.9 }] }] } };
    } } };
  }
  const quota = 'RetrieveUserQuotaSummary';
  for (const [id, scope, email, calls] of [
    ['1', 'ssh:HOST', 'a@example.test', 1], ['2', 'ssh:host', 'a@example.test', 1],
    ['2', 'ssh:host', 'b@example.test', 2], ['3', 'ssh:other', 'b@example.test', 3],
  ]) {
    const entry = windowEntry(id, scope, email);
    const route = { preferredEntry: entry, strictEntry: true };
    await tel.invokeRendererLsRpc('GetUserStatus', {}, route);
    const res = await tel.invokeRendererLsRpc(quota, { forceRefresh: true }, route);
    assert.equal(sends.length, calls);
    if (id === '2' && calls === 1) assert.equal(res.fetchedAt, 100_000);
    now += 1000;
  }
  assert.deepEqual(sends, [true, true, true]);
  const sameAccount = windowEntry('4', 'ssh:other', 'b@example.test');
  const route = { preferredEntry: sameAccount, strictEntry: true };
  const proxy = new AntigravityClient({
    quotaGuard: tel._quotaForceRefreshGuard,
    rendererRpc: (method, body) => tel.invokeRendererLsRpc(method, body, route),
  });
  proxy.discover = async () => ({ mode: 'renderer-proxy' });
  const prepared = tel._quotaForceRefreshGuard.prepare.bind(tel._quotaForceRefreshGuard);
  let reservations = 0;
  tel._quotaForceRefreshGuard.prepare = (...args) => { reservations++; return prepared(...args); };
  try {
    await proxy.call('GetUserStatus');
    now += 60_000;
    await proxy.call(quota, { forceRefresh: true });
    assert.equal(reservations, 1);
    assert.equal(sends.pop(), true);
  } finally { proxy.dispose(); }
  const client = new AntigravityClient({ rendererRpc: async (_method, body) => {
    sends.push(body.forceRefresh);
    if (sends.length === 4) throw new Error('lost renderer');
    return { groups: [] };
  } });
  client.discover = async () => ({ mode: 'renderer-proxy' });
  try { await client.call(quota, { forceRefresh: true }); } finally { client.dispose(); }
  assert.deepEqual(sends.slice(3), [true, undefined]);
});

test('Audit #3, #4 & #21 regressions: inject.js Ch6 off + sidebarHostVerified/mascot-stage guards, handleUsageBinding telemetry-off gate & channelOrchestrator projectPartitions', async () => {
  // #3 & #4 static contract checks on inject.js
  const injectSrc = fs.readFileSync(path.join(ROOT_DIR, 'inject.js'), 'utf8');
  assert.ok(
    injectSrc.includes("const isInlineDiffEnabledForConfig = (cfg) => cfg?.inlineDiffModule !== 'off' && cfg?.inlineDiffModule !== false;"),
    'inject.js must define Ch6 inlineDiffModule off guard'
  );
  assert.ok(
    injectSrc.includes('isInlineDiffEnabledForConfig(freshCfg)') && injectSrc.includes('syncInlineDiffOnEntry'),
    'inject.js must gate Ch6 expression build and teardown on inlineDiffModule config'
  );
  assert.ok(
    injectSrc.includes('if (!isTrustedMainFrameContext(entry, executionContextId) || entry.sidebarHostVerified !== true) return;'),
    'inject.js Runtime.bindingCalled must enforce sidebarHostVerified === true before OMNI_BINDING and SETTING_BINDING'
  );
  assert.ok(
    injectSrc.includes("parsed.action === 'request-mascot-stage'") && injectSrc.includes('buildMascotStageChannelExpression'),
    'inject.js SETTING_BINDING must support request-mascot-stage on-demand delivery'
  );

  // Runtime checks on PrismDaemon: sidebarHostVerified guard, request-mascot-stage, handleUsageBinding telemetry-off gate & projectPartitionsExpr
  const daemon = new PrismDaemon({
    rootDir: ROOT_DIR,
    bundleCachePath: false,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
    silent: true,
  });
  try {
    // #21: daemon.channelOrchestrator.getChannelExpr('projectPartitions') compat getter/setter delegates to channelOrchestrator
    daemon.channelOrchestrator.setChannelExpr('projectPartitions', '(() => ({ ok: true, ch: "partitions" }))()');
    assert.equal(daemon.channelOrchestrator.getChannelExpr('projectPartitions'), '(() => ({ ok: true, ch: "partitions" }))()');
    assert.equal(daemon.channelOrchestrator.getChannelExpr('projectPartitions'), '(() => ({ ok: true, ch: "partitions" }))()');

    let stageDelivered = 0;
    let omniInvoked = 0;
    let usageBatchCalls = 0;
    let releaseIdleCalls = 0;
    const evalSent = [];

    daemon.channelOrchestrator.deliverMascotStageToEntry = async () => {
      stageDelivered += 1;
      return { ok: true, status: 'mounted' };
    };
    daemon.channelOrchestrator.isChannelEnabled = () => true;
    daemon.channelOrchestrator.ensureOmniServer = async () => ({
      handleRpcAction: async () => {
        omniInvoked += 1;
        return { ok: true };
      },
    });
    daemon.telemetrySubsystem._customMetricsProvider = null;
    daemon.telemetrySubsystem.isDisabled = () => true;
    daemon.telemetrySubsystem.releaseIdle = (force) => {
      if (force) releaseIdleCalls += 1;
      return true;
    };
    daemon.telemetrySubsystem.fetchUsageRollupBatch = async () => {
      usageBatchCalls += 1;
      return { ok: true, records: [] };
    };

    const makeEntry = (verified) => ({
      session: {
        closed: false,
        send: async (method, params) => {
          if (method === 'Runtime.evaluate') evalSent.push(params?.expression || '');
          return {};
        },
      },
      hasFrameTree: true,
      mainFrameId: 'MAIN-FRAME',
      sidebarDocument: 1,
      sidebarVerifiedDocument: 1,
      sidebarHostVerified: verified,
      sidebarHostContextId: 10,
      contextFrames: new Map([[10, { frameId: 'MAIN-FRAME', isDefault: true, type: 'default', docGen: 1 }]]),
    });

    // Unverified host must be blocked for both OMNI_BINDING and SETTING_BINDING (request-mascot-stage)
    const unverified = makeEntry(false);
    await daemon.handleBindingCall(unverified, {
      name: OMNI_BINDING,
      payload: JSON.stringify({ id: 1, action: 'health' }),
      executionContextId: 10,
    });
    await daemon.handleBindingCall(unverified, {
      name: cdpMod.SETTING_BINDING,
      payload: JSON.stringify({ action: 'request-mascot-stage' }),
      executionContextId: 10,
    });
    assert.equal(omniInvoked, 0, 'Unverified host must block OMNI_BINDING');
    assert.equal(stageDelivered, 0, 'Unverified host must block SETTING_BINDING request-mascot-stage');

    // Verified host allows request-mascot-stage
    const verified = makeEntry(true);
    await daemon.handleBindingCall(verified, {
      name: cdpMod.SETTING_BINDING,
      payload: JSON.stringify({ action: 'request-mascot-stage' }),
      executionContextId: 10,
    });
    assert.equal(stageDelivered, 1, 'Verified host must dispatch request-mascot-stage');

    // #21: handleUsageBinding telemetry-off gate returns disabled payload without invoking fetchUsageRollupBatch
    await daemon.handleBindingCall(verified, {
      name: USAGE_BINDING,
      payload: JSON.stringify({ id: 42, action: 'fetch-batch', items: [] }),
      executionContextId: 10,
    });
    assert.equal(usageBatchCalls, 0, 'Telemetry-off gate must skip fetchUsageRollupBatch');
    assert.equal(releaseIdleCalls, 1, 'Telemetry-off gate must call releaseIdle(true)');
    const usageReply = evalSent.find((e) => e.includes('__agPrismUsageResolve') && e.includes('42'));
    assert.ok(usageReply && usageReply.includes('"disabled":true') && usageReply.includes('"ok":false'), `Expected disabled usage reply, got: ${usageReply}`);
  } finally {
    await daemon.stop(false);
  }
});

test('security-daemon: probeWindowsProcessImageNameSync fail-closed status, acquireProcessFileLock lifecycle, and inline-diff-filter hardening', async () => {
  const { probeWindowsProcessImageNameSync } = await import('../src/daemon/pid-lock.mjs');
  const { isArchiveOwnerProcessAlive } = await import('../sidecars/daemon/archive-lock-guard.mjs');
  const { acquireProcessFileLock } = require(path.join(ROOT_DIR, 'src', 'utils', 'process-file-lock.cjs'));
  const { isSensitiveInlineDiffPath } = await import('../src/daemon/inline-diff-filter.mjs');

  // 1) probeWindowsProcessImageNameSync distinguishes alive / exited / unknown
  const aliveRes = probeWindowsProcessImageNameSync(4321, () => '"node.exe","4321","Console","1","45,000 K"\r\n');
  assert.deepEqual(aliveRes, { status: 'alive', imageName: 'node.exe' });
  const exitedRes = probeWindowsProcessImageNameSync(4321, () => 'INFO: No tasks are running which match the specified criteria.\r\n');
  assert.deepEqual(exitedRes, { status: 'exited', imageName: '' });
  const unknownRes = probeWindowsProcessImageNameSync(4321, () => { throw new Error('tasklist timeout'); });
  assert.deepEqual(unknownRes, { status: 'unknown', imageName: '' });

  // Archive lock owner check fails closed when Windows probe returns 'unknown'
  assert.equal(
    isArchiveOwnerProcessAlive(4321, {
      platform: 'win32',
      isPidAliveFn: () => true,
      execFn: () => { throw new Error('tasklist timeout'); },
    }),
    true,
    'Archive owner liveness check must fail closed on unknown Windows probe'
  );
  assert.equal(
    isArchiveOwnerProcessAlive(4321, {
      platform: 'win32',
      isPidAliveFn: () => true,
      execFn: () => 'INFO: No tasks are running.\r\n',
    }),
    false
  );
  assert.equal(
    isArchiveOwnerProcessAlive(4321, {
      platform: 'win32',
      isPidAliveFn: () => true,
      execFn: () => '"notepad.exe","4321","Console","1","12,000 K"\r\n',
    }),
    false,
    'PID recycled to unrelated Windows binary must not count as archive owner'
  );

  // 2) acquireProcessFileLock: live blocks, exited reclaims, corrupt respects grace window
  const tmpRoot = makeTempDir('ag-prism-pfl-');
  try {
    const lockFile = path.join(tmpRoot, 'op.lock');
    const rel1 = acquireProcessFileLock(lockFile);
    assert.equal(typeof rel1, 'function');
    assert.equal(acquireProcessFileLock(lockFile), null, 'Active lock must block second caller');
    rel1();
    assert.equal(fs.existsSync(lockFile), false, 'Release must unlink lock file');

    // Stale owner PID reclaimed when isOwnerAlive returns false
    fs.writeFileSync(lockFile, JSON.stringify({ pid: 999999, token: 'stale', startedAt: new Date(0).toISOString() }), 'utf8');
    const rel2 = acquireProcessFileLock(lockFile, 0, { isOwnerAlive: () => false });
    assert.equal(typeof rel2, 'function', 'Dead owner lock must be reclaimed');
    rel2();

    // Corrupt lock blocked within grace window, recovered after grace window
    fs.writeFileSync(lockFile, '{corrupt', 'utf8');
    const st = fs.lstatSync(lockFile);
    assert.equal(acquireProcessFileLock(lockFile, 0, { nowMs: st.mtimeMs + 1000, corruptGraceMs: 10000 }), null);
    const rel3 = acquireProcessFileLock(lockFile, 0, { nowMs: st.mtimeMs + 15000, corruptGraceMs: 10000 });
    assert.equal(typeof rel3, 'function', 'Expired corrupt lock must be recovered');
    rel3();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 3) inline-diff-filter blocks plugin sensitive subdirs and Windows trailing dot/space bypasses
  assert.equal(isSensitiveInlineDiffPath('/Users/demo/.gemini/config/plugins/agy-prism-studio/ui-runtime.js'), false);
  assert.equal(isSensitiveInlineDiffPath('/Users/demo/.gemini/config/plugins/agy-prism-studio/backups/snapshots/snap.json'), true);
  assert.equal(isSensitiveInlineDiffPath('/Users/demo/.gemini/config/plugins/agy-prism-studio/wallpapers/bg.png'), true);
  assert.equal(isSensitiveInlineDiffPath('/Users/demo/.gemini/config/plugins/agy-prism-studio/module-memory.json'), true);
  assert.equal(isSensitiveInlineDiffPath('/Users/demo/.gemini/config/plugins/agy-prism-studio/project-partitions.json'), true);
  assert.equal(isSensitiveInlineDiffPath('/Users/demo/.gemini/antigravity/sidecar_data/state.json'), true);
  assert.equal(isSensitiveInlineDiffPath('/Users/demo/.gemini./config/plugins/agy-prism-studio/ui-runtime.js'), true);
  assert.equal(isSensitiveInlineDiffPath('C:\\Users\\demo\\project\\config.json.'), true);
  assert.equal(isSensitiveInlineDiffPath('C:\\Users\\demo\\project\\.env '), true);
});
