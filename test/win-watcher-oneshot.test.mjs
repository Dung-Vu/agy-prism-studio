import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { RelaunchGuard } from '../src/daemon/relaunch-guard.mjs';
import {
  resolveWatcherExePath,
  scheduleOfflineArchiveTask,
  scheduleOfflineArchiveTaskAndAwaitClaim,
} from '../src/daemon/storage-guard-actions.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const shortcutFlags = require(path.join(ROOT_DIR, 'src', 'platform', 'shortcut-flags.cjs'));
const {
  createHostRelaunch,
  hasRelaunchBeenPromptedForHost,
  recordRelaunchPromptState,
} = require(path.join(ROOT_DIR, 'src', 'platform', 'host-relaunch.cjs'));
const { createRelaunchHelper } = require(path.join(ROOT_DIR, 'src', 'platform', 'relaunch-helper.cjs'));

const CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;

test('Windows zero-residency watcher & setup static contracts, C# compile graph, size budgets, and 0-CJK/AV hygiene', () => {
  const setupPath = path.join(ROOT_DIR, 'installer', 'setup', 'Program.cs');
  const watcherPath = path.join(ROOT_DIR, 'installer', 'watcher', 'Program.cs');
  const oneShotPath = path.join(ROOT_DIR, 'installer', 'watcher', 'OneShotRelaunch.cs');
  const buildScriptPath = path.join(ROOT_DIR, 'scripts', 'build-installer.mjs');

  const setupCs = fs.readFileSync(setupPath, 'utf8');
  const watcherCs = fs.readFileSync(watcherPath, 'utf8');
  const oneShotCs = fs.readFileSync(oneShotPath, 'utf8');
  const buildScript = fs.readFileSync(buildScriptPath, 'utf8');

  // 1) Setup eliminates Windows Login Startup shortcut and resident --watch spawn
  assert.equal(setupCs.includes('CreateStartupShortcut('), false, 'setup/Program.cs must not define or call CreateStartupShortcut');
  assert.ok(setupCs.includes('RemoveLegacyStartupShortcut('), 'setup/Program.cs must clean legacy Startup\\AGY-Prism-Studio.lnk');
  assert.equal(setupCs.includes('--watch --dir '), false, 'setup/Program.cs must not launch resident --watch on install');
  assert.ok(setupCs.includes('st["watcherResident"]'), 'setup --status must report watcherResident');
  assert.ok(setupCs.includes('st["watcherMode"] = "on-demand"'), 'setup --status must report watcherMode = on-demand');
  assert.ok(setupCs.includes('CdpHelper.WriteWatcherStateFile('), 'setup must still persist .watcher-state.json for on-demand discovery');

  // 2) Watcher implements dual-stage Job Object breakaway + all three one-shot modes
  assert.ok(watcherCs.includes('partial class Program') && oneShotCs.includes('partial class Program'), 'watcher must split into partial class Program');
  assert.ok(watcherCs.includes('9BA05972-F6A8-11CF-A442-00A0C90A8F39'), 'watcher must include Explorer COM IShellWindows CLSID');
  assert.ok(watcherCs.includes('CreateProcessW(') && watcherCs.includes('ErrorAccessDenied'), 'watcher must implement Level 1 CreateProcessW breakaway with err=5 fallback');
  assert.ok(watcherCs.includes('WaitForSingleObject(') && watcherCs.includes('GetExitCodeProcess('), 'watcher must detect nested-job exit-code-2 and escalate to Explorer COM Level 2');
  assert.ok(watcherCs.includes('EnforceChildEscapedJobGuard(') && oneShotCs.includes('EnforceChildEscapedJobGuard('), 'watcher must enforce bidirectional fail-closed job escape');
  assert.ok(watcherCs.includes('--once-archive') && watcherCs.includes('--once-relaunch') && watcherCs.includes('--once-relaunch-prompt'), 'watcher must route all 3 one-shot flags');
  assert.ok(watcherCs.includes('OneShotWatchdogMs = 210000') && watcherCs.includes('180000, out ec'), 'watcher must allow 180s archive window and 210s watchdog');
  assert.ok(watcherCs.includes('string.IsNullOrEmpty(_logFile)'), 'watcher Log() must write --once-* diagnostics when _logFile is set');
  assert.ok(oneShotCs.includes('RelaunchDeclineCooldownMs = 86400000L') && oneShotCs.includes('"declinedAtMs"'), 'OneShotRelaunch.cs must enforce 24h decline cooldown');
  assert.ok(oneShotCs.includes('"autoPromptCdpRelaunch"') && oneShotCs.includes('autoObj is bool'), 'OneShotRelaunch.cs must handle boolean autoPromptCdpRelaunch');
  assert.match(oneShotCs, /#if DEBUG[\s\S]*?AG_PRISM_MOCK_RELAUNCH_DECISION[\s\S]*?#endif/, 'OneShotRelaunch.cs must guard mock env var under #if DEBUG');
  assert.match(watcherCs, /#if DEBUG[\s\S]*?AG_PRISM_MOCK_RELAUNCH_DECISION[\s\S]*?#endif/, 'watcher Program.cs must guard mock env var under #if DEBUG');

  // 3) Tier 1 #4 single-sovereignty lock preserved
  assert.ok(watcherCs.includes('ShouldSuppressNativeDaemonRespawn()'), 'watcher must preserve ShouldSuppressNativeDaemonRespawn()');
  assert.ok(watcherCs.includes('"sidecars", "daemon", "sidecar.json"') && watcherCs.includes('hasSc ||'), 'watcher must suppress respawn when sidecar.json exists');

  // 4) Build graph compiles OneShotRelaunch.cs alongside Program.cs, FilePicker.cs, WindowsLnkCodec.cs
  assert.ok(buildScript.includes("'OneShotRelaunch.cs'"), 'build-installer.mjs must reference installer/watcher/OneShotRelaunch.cs');
  assert.match(buildScript, /watcherMain,\s*\n\s*watcherOneShot,\s*\n\s*watcherPicker/, 'build-installer.mjs must pass watcherOneShot into csc watcher compile graph');

  // 5) File size, encoding, 0-CJK, branding, and AV redline hygiene across all owned files
  const oneShotStat = fs.statSync(oneShotPath);
  assert.ok(oneShotStat.size <= 40 * 1024, `OneShotRelaunch.cs must be <= 40 KB (got ${oneShotStat.size} B)`);
  assert.ok(oneShotCs.split('\n').length <= 800, `OneShotRelaunch.cs must be <= 800 lines`);

  const auditedFiles = [
    setupPath,
    watcherPath,
    oneShotPath,
    buildScriptPath,
    path.join(ROOT_DIR, 'src', 'platform', 'shortcut-flags.cjs'),
    path.join(ROOT_DIR, 'src', 'platform', 'host-relaunch.cjs'),
    path.join(ROOT_DIR, 'src', 'platform', 'relaunch-helper.cjs'),
    path.join(ROOT_DIR, 'src', 'daemon', 'relaunch-guard.mjs'),
    path.join(ROOT_DIR, 'src', 'daemon', 'storage-guard-actions.mjs'),
  ];
  const strictBrandingFiles = new Set([
    watcherPath,
    oneShotPath,
    buildScriptPath,
    path.join(ROOT_DIR, 'src', 'platform', 'shortcut-flags.cjs'),
    path.join(ROOT_DIR, 'src', 'platform', 'relaunch-helper.cjs'),
    path.join(ROOT_DIR, 'src', 'daemon', 'relaunch-guard.mjs'),
    path.join(ROOT_DIR, 'src', 'daemon', 'storage-guard-actions.mjs'),
  ]);
  const avRedlines = [/-WindowStyle\s+Hidden/i, /-EncodedCommand/i, /\bWScript\.Shell\b/i, /\btaskkill\b/i, /\bAdd-Type\b/i];
  for (const fp of auditedFiles) {
    const buf = fs.readFileSync(fp);
    assert.equal(buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false, `${path.basename(fp)} must not have UTF-8 BOM`);
    const txt = buf.toString('utf8');
    assert.equal(txt.includes('\r\n'), false, `${path.basename(fp)} must use pure LF`);
    assert.equal(CJK_RE.test(txt), false, `${path.basename(fp)} must contain 0 CJK characters (Law 9c)`);
    assert.equal(/Obsidian Prism/.test(txt), false, `${path.basename(fp)} must not leak Obsidian Prism display branding`);
    if (strictBrandingFiles.has(fp)) {
      assert.equal(/obsidian-prism/i.test(txt), false, `${path.basename(fp)} must use agy-prism-studio identifiers`);
    }
    for (const re of avRedlines) {
      assert.equal(re.test(txt), false, `${path.basename(fp)} must not trigger AV redline ${re}`);
    }
  }
});

test('shortcut-flags & host-relaunch: lexical CDP flag parsing, unobservable Windows tasklist candidates, and 24h decline cooldown', () => {
  // Lexical flag helpers
  assert.equal(shortcutFlags.extractRemoteDebuggingPort('"C:\\Antigravity.exe" --remote-debugging-port=9222'), 9222);
  assert.equal(shortcutFlags.extractRemoteDebuggingPort('Antigravity.exe --remote-debugging-port 0'), 0);
  assert.equal(shortcutFlags.extractRemoteDebuggingPort('Antigravity.exe --reuse-window'), null);
  assert.equal(shortcutFlags.hasRemoteDebuggingPipeSwitch('Antigravity.exe --remote-debugging-pipe'), true);
  assert.equal(shortcutFlags.hasRemoteDebuggingPipeSwitch('Antigravity.exe --remote-debugging-port=0'), false);
  assert.equal(shortcutFlags.hasRemoteDebuggingPortSwitch('Antigravity.exe --remote-debugging-port 9222'), true);
  assert.equal(shortcutFlags.hasRemoteDebuggingPortSwitch('Antigravity.exe --reuse-window'), false);

  // Tasklist candidate marks commandLineObservable: false
  const hostRelaunch = createHostRelaunch({ rootDir: ROOT_DIR });
  const csvRow = '"Antigravity.exe","4100","Console","1","120,000 K","Running","PC\\user","0:00:05","Antigravity"\r\n';
  const candidates = hostRelaunch.buildWindowsHostCandidatesFromTasklist(csvRow, {
    hasActiveCdp: true,
    activePort: 9222,
    installedExePath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe',
  });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].commandLineObservable, false);
  assert.ok(candidates[0].commandLine.includes('--remote-debugging-port=9222'));
  const selectedActive = hostRelaunch.detectRunningAntigravityHostSync({ probeProcesses: () => candidates });
  assert.equal(selectedActive.commandLineObservable, false);
  assert.equal(selectedActive.hasDebugPortSwitch, true);
  assert.equal(selectedActive.debugPort, 9222);

  const bareCandidates = hostRelaunch.buildWindowsHostCandidatesFromTasklist(csvRow, {
    hasActiveCdp: false,
    installedExePath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe',
  });
  assert.equal(bareCandidates.length, 1);
  assert.equal(bareCandidates[0].commandLineObservable, false);
  const selectedBare = hostRelaunch.detectRunningAntigravityHostSync({ probeProcesses: () => bareCandidates });
  assert.equal(selectedBare.commandLineObservable, false);
  assert.equal(selectedBare.hasDebugPortSwitch, false);
  assert.equal(selectedBare.debugPort, null);

  // 24h decline cooldown in hasRelaunchBeenPromptedForHost / recordRelaunchPromptState (sandboxed via extraDirs=[tmpDir])
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-cooldown-'));
  try {
    const sandboxDirs = [tmpDir];
    const startMs = Date.now() - 10_000;
    const rec = recordRelaunchPromptState(tmpDir, 5001, startMs, 'no', sandboxDirs);
    assert.ok(rec.declinedAtMs > 0, 'recordRelaunchPromptState("no") must persist declinedAtMs');
    // Same PID -> prompted
    assert.equal(hasRelaunchBeenPromptedForHost(tmpDir, 5001, startMs, sandboxDirs), true);
    // Different PID within 24h decline cooldown -> suppressed
    assert.equal(hasRelaunchBeenPromptedForHost(tmpDir, 5002, startMs + 5000, sandboxDirs), true);
    // Simulate >24h elapsed by rewinding declinedAtMs in state file
    const stateFile = path.join(tmpDir, '.relaunch-prompt-state.json');
    const expired = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    expired.declinedAtMs = Date.now() - 86_400_001;
    expired.updatedAt = expired.declinedAtMs;
    fs.writeFileSync(stateFile, JSON.stringify(expired, null, 2) + '\n', 'utf8');
    // Same PID still suppressed, new PID allowed after 24h cooldown
    assert.equal(hasRelaunchBeenPromptedForHost(tmpDir, 5001, startMs, sandboxDirs), true);
    assert.equal(hasRelaunchBeenPromptedForHost(tmpDir, 5003, Date.now(), sandboxDirs), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('relaunch-helper: win32 sidecar dispatches --once-relaunch via watcher.exe, fails closed with WATCHER_REQUIRED_WIN32_SIDECAR when unavailable, preserves darwin', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-relaunch-oneshot-'));
  try {
    const pluginDir = path.join(tmpDir, 'plugin');
    const watcherDir = path.join(tmpDir, 'install');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(watcherDir, { recursive: true });
    const fakeWatcherExe = path.join(watcherDir, 'agy-prism-studio-watcher.exe');
    fs.writeFileSync(fakeWatcherExe, 'MZ-stub', 'utf8');
    fs.writeFileSync(
      path.join(pluginDir, '.watcher-state.json'),
      JSON.stringify({ installDir: watcherDir, pidFile: path.join(watcherDir, '.watch.pid') }),
      'utf8'
    );

    const helper = createRelaunchHelper({ rootDir: pluginDir });

    // 1) Inside win32 host Job Object with discoverable watcher -> spawns --once-relaunch --task-file
    const spawns = [];
    const res1 = helper.spawnDetachedHostRelaunchHelper(
      { hostPid: 7777, exePath: 'C:\\Antigravity\\Antigravity.exe', pluginDir },
      {
        platformOverride: 'win32',
        inHostJobObject: true,
        spawnFn: (cmd, args, opts) => {
          spawns.push({ cmd, args, opts });
          return { pid: 8888, on() {}, unref() {} };
        },
      }
    );
    assert.equal(res1.spawned, true);
    assert.equal(res1.method, 'watcher-oneshot-relaunch');
    assert.equal(res1.watcherExe, fakeWatcherExe);
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].cmd, fakeWatcherExe);
    assert.equal(spawns[0].args[0], '--once-relaunch');
    assert.equal(spawns[0].args[1], '--task-file');
    assert.equal(spawns[0].args[2], res1.taskFile);
    assert.equal(fs.existsSync(res1.taskFile), true);
    fs.unlinkSync(res1.taskFile);

    // 2) Inside win32 sidecar (execArgv includes sidecar_sdk) with NO watcher -> fail closed + cleanup task file
    const orphanSpawns = [];
    const res2 = helper.spawnDetachedHostRelaunchHelper(
      { hostPid: 7778, exePath: 'C:\\Antigravity\\Antigravity.exe', pluginDir },
      {
        platformOverride: 'win32',
        execArgv: ['--import=sidecar_sdk/register_loader.js'],
        watcherExePath: '',
        spawnFn: (...a) => {
          orphanSpawns.push(a);
          return { pid: 9999, on() {}, unref() {} };
        },
      }
    );
    assert.equal(res2.spawned, false);
    assert.equal(res2.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.equal(res2.watcherRequired, true);
    assert.equal(orphanSpawns.length, 0, 'must NOT fall back to node-detached-helper inside win32 host Job Object');
    const leftoverTasks = fs.readdirSync(pluginDir).filter((n) => n.startsWith('.relaunch-task-'));
    assert.deepEqual(leftoverTasks, [], 'task file must be cleaned up on refusal');

    // 3) Watcher spawn throws inside Job Object -> cleans up task file and fails closed
    const res3 = helper.spawnDetachedHostRelaunchHelper(
      { hostPid: 7779, exePath: 'C:\\Antigravity\\Antigravity.exe', pluginDir },
      {
        platformOverride: 'win32',
        inHostJobObject: true,
        watcherExePath: fakeWatcherExe,
        spawnFn: () => {
          throw new Error('EACCES');
        },
      }
    );
    assert.equal(res3.spawned, false);
    assert.equal(res3.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.deepEqual(fs.readdirSync(pluginDir).filter((n) => n.startsWith('.relaunch-task-')), []);

    // 4) Outside Job Object on win32 -> standalone node-detached-helper still works
    const standaloneSpawns = [];
    const res4 = helper.spawnDetachedHostRelaunchHelper(
      { hostPid: 7780, exePath: 'C:\\Antigravity\\Antigravity.exe', pluginDir },
      {
        platformOverride: 'win32',
        inHostJobObject: false,
        execPath: process.execPath,
        spawnFn: (cmd, args) => {
          standaloneSpawns.push({ cmd, args });
          return { pid: 9001, on() {}, unref() {} };
        },
      }
    );
    assert.equal(res4.spawned, true);
    assert.equal(res4.method, 'node-detached-helper');
    assert.equal(standaloneSpawns.length, 1);
    if (res4.taskFile && fs.existsSync(res4.taskFile)) fs.unlinkSync(res4.taskFile);

    // 5) macOS darwin path remains 100% intact
    const macSpawns = [];
    const resMac = helper.spawnDetachedHostRelaunchHelper(
      { hostPid: 7781, exePath: '/Applications/Antigravity.app/Contents/MacOS/Electron', pluginDir },
      {
        platformOverride: 'darwin',
        spawnFn: (cmd, args) => {
          macSpawns.push({ cmd, args });
          return { pid: 9002, unref() {} };
        },
      }
    );
    assert.equal(resMac.spawned, true);
    assert.equal(resMac.method, 'nohup-sh');
    assert.equal(macSpawns[0].cmd, '/usr/bin/nohup');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('storage-guard-actions: win32 sidecar dispatches --once-archive via watcher.exe, verifies claim, cleans up on spawn failure, preserves darwin', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-archive-oneshot-'));
  try {
    const pluginDir = path.join(tmpDir, 'plugin');
    const watcherDir = path.join(tmpDir, 'install');
    const archiveDir = path.join(tmpDir, 'archive');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(watcherDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    const fakeWatcherExe = path.join(watcherDir, 'agy-prism-studio-watcher.exe');
    fs.writeFileSync(fakeWatcherExe, 'MZ-stub', 'utf8');
    fs.writeFileSync(
      path.join(pluginDir, '.watcher-state.json'),
      JSON.stringify({ installDir: watcherDir, pidFile: path.join(watcherDir, '.watch.pid') }),
      'utf8'
    );

    assert.equal(resolveWatcherExePath({ platform: 'win32', pluginDir }), fakeWatcherExe);
    assert.equal(resolveWatcherExePath({ platform: 'darwin', pluginDir }), '');

    const archStub = {
      writePendingArchiveTask(dir, payload) {
        const filePath = path.join(dir, '.archive-task-pending.json');
        const full = { id: 'task-oneshot-1', ...payload };
        fs.writeFileSync(filePath, JSON.stringify(full), 'utf8');
        return { filePath, payload: full };
      },
      writeActiveArchiveTask(dir, data) {
        fs.writeFileSync(path.join(dir, '.archive-task-active.json'), JSON.stringify(data), 'utf8');
      },
      clearActiveArchiveTask(dir) {
        try { fs.unlinkSync(path.join(dir, '.archive-task-active.json')); } catch {}
      },
      spawnDetachedArchiveTask(payload, opts) {
        return opts.spawnHook ? opts.spawnHook(payload, opts) : { spawned: true, method: 'detached-node' };
      },
    };
    const updStub = { rootDir: pluginDir, getCdp: () => ({ readConfig: () => ({ language: 'en' }) }) };

    // 1) Dispatches --once-archive and awaits claim cleanly
    const spawnedCalls = [];
    const res1 = await scheduleOfflineArchiveTaskAndAwaitClaim(
      updStub,
      archStub,
      { action: 'archive-and-restart', archiveDir, gracefulQuit: true, lang: 'en' },
      {
        platform: 'win32',
        watcherAlive: false,
        inHostJobObject: true,
        spawnFn: (cmd, args, opts) => {
          spawnedCalls.push({ cmd, args, opts });
          return { pid: 4321, on() {}, unref() {} };
        },
        watcherClaimTimeoutMs: 1200,
        watcherClaimPollMs: 25,
        onPendingWritten: ({ pendingFile, taskId }) => {
          // Simulate watcher --once-archive claiming pending file atomically
          if (fs.existsSync(pendingFile)) {
            fs.renameSync(pendingFile, path.join(archiveDir, `.archive-task-claimed-4321-${taskId}.json`));
          }
        },
      }
    );
    assert.equal(res1.spawned, true);
    assert.equal(res1.claimed, true);
    assert.equal(res1.method, 'watcher-oneshot-handoff');
    assert.equal(spawnedCalls.length, 1);
    assert.equal(spawnedCalls[0].cmd, fakeWatcherExe);
    assert.deepEqual(spawnedCalls[0].args, [
      '--once-archive',
      '--archive-dir',
      path.resolve(archiveDir),
      '--plugin-dir',
      path.resolve(pluginDir),
    ]);

    // 2) Spawn throws -> cleans up pending + active files and fails closed
    const res2 = scheduleOfflineArchiveTask(
      updStub,
      archStub,
      { action: 'archive-and-restart', archiveDir, gracefulQuit: true, lang: 'en' },
      {
        platform: 'win32',
        watcherAlive: false,
        inHostJobObject: true,
        watcherExePath: fakeWatcherExe,
        spawnFn: () => {
          throw new Error('spawn failed');
        },
      }
    );
    assert.equal(res2.spawned, false);
    assert.equal(res2.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.equal(res2.watcherRequired, true);
    assert.equal(fs.existsSync(path.join(archiveDir, '.archive-task-pending.json')), false);
    assert.equal(fs.existsSync(path.join(archiveDir, '.archive-task-active.json')), false);

    // 3) Missing watcher -> fails closed immediately without writing pending task
    const res3 = scheduleOfflineArchiveTask(
      updStub,
      archStub,
      { action: 'archive-and-restart', archiveDir, gracefulQuit: true, lang: 'vi' },
      { platform: 'win32', watcherAlive: false, inHostJobObject: true, watcherExePath: '' }
    );
    assert.equal(res3.spawned, false);
    assert.equal(res3.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.equal(fs.existsSync(path.join(archiveDir, '.archive-task-pending.json')), false);

    // 4) macOS darwin path bypasses win32 watcher gate
    const resMac = scheduleOfflineArchiveTask(
      updStub,
      archStub,
      { action: 'archive-and-restart', archiveDir, gracefulQuit: true, lang: 'en' },
      { platform: 'darwin', watcherAlive: false, spawnHook: () => ({ spawned: true, method: 'darwin-detached' }) }
    );
    assert.equal(resMac.spawned, true);
    assert.equal(resMac.method, 'darwin-detached');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('RelaunchGuard: win32 unobservable host dispatches --once-relaunch-prompt once per PID and respects autoPromptCdpRelaunch=false and --remote-debugging-pipe', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-guard-oneshot-'));
  try {
    const watcherDir = path.join(tmpDir, 'install');
    fs.mkdirSync(watcherDir, { recursive: true });
    const fakeWatcherExe = path.join(watcherDir, 'agy-prism-studio-watcher.exe');
    fs.writeFileSync(fakeWatcherExe, 'MZ-stub', 'utf8');

    let jsPromptCalled = 0;
    const dispatched = [];
    const guard = new RelaunchGuard({
      rootDir: tmpDir,
      noPortRelaunchThresholdMs: 50,
      isRunning: () => true,
      hasLoopTimer: () => true,
      getCdp: () => ({
        hasRelaunchBeenPromptedForHost: () => false,
      }),
      relaunchHooks: {
        platform: 'win32',
        watcherExePath: fakeWatcherExe,
        syncShortcuts: async () => ({ patched: [], skipped: [] }),
        detectHost: async () => ({
          pid: 6100,
          startMs: Date.now() - 20_000,
          exePath: 'C:\\Antigravity\\Antigravity.exe',
          hasDebugPortSwitch: false,
          hasDebugPipeSwitch: false,
          commandLineObservable: false,
        }),
        promptUser: async () => {
          jsPromptCalled++;
          return true;
        },
        spawnWatcherPrompt: (cmd, args, opts) => {
          dispatched.push({ cmd, args, opts });
          return { pid: 6200, on() {}, unref() {} };
        },
      },
    });
    guard._noPortSinceMs = Date.now() - 5000;

    // First call dispatches --once-relaunch-prompt and skips JS promptUser
    await guard.handleMissingCdpPort();
    assert.equal(jsPromptCalled, 0, 'must NOT call JS promptUser when commandLineObservable === false');
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].cmd, fakeWatcherExe);
    assert.deepEqual(dispatched[0].args, [
      '--once-relaunch-prompt',
      '--dir',
      watcherDir,
      '--plugin-dir',
      path.resolve(tmpDir),
    ]);

    // Second call for same PID is deduplicated
    await guard.handleMissingCdpPort();
    assert.equal(dispatched.length, 1, 'must deduplicate --once-relaunch-prompt per PID');

    // autoPromptCdpRelaunch: false suppresses dispatch even for a fresh guard & PID
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ autoPromptCdpRelaunch: false }), 'utf8');
    const dispatchedDisabled = [];
    const disabledGuard = new RelaunchGuard({
      rootDir: tmpDir,
      noPortRelaunchThresholdMs: 50,
      isRunning: () => true,
      hasLoopTimer: () => true,
      getCdp: () => ({ hasRelaunchBeenPromptedForHost: () => false }),
      relaunchHooks: {
        platform: 'win32',
        watcherExePath: fakeWatcherExe,
        syncShortcuts: async () => ({ patched: [], skipped: [] }),
        detectHost: async () => ({
          pid: 6101,
          startMs: Date.now() - 20_000,
          hasDebugPortSwitch: false,
          hasDebugPipeSwitch: false,
          commandLineObservable: false,
        }),
        spawnWatcherPrompt: (cmd, args) => {
          dispatchedDisabled.push({ cmd, args });
          return { pid: 6201, on() {}, unref() {} };
        },
      },
    });
    disabledGuard._noPortSinceMs = Date.now() - 5000;
    await disabledGuard.handleMissingCdpPort();
    assert.equal(dispatchedDisabled.length, 0, 'autoPromptCdpRelaunch=false must suppress --once-relaunch-prompt');

    // hasDebugPipeSwitch: true suppresses prompt completely
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ autoPromptCdpRelaunch: true }), 'utf8');
    const pipeGuard = new RelaunchGuard({
      rootDir: tmpDir,
      noPortRelaunchThresholdMs: 50,
      isRunning: () => true,
      hasLoopTimer: () => true,
      getCdp: () => ({ hasRelaunchBeenPromptedForHost: () => false }),
      relaunchHooks: {
        platform: 'win32',
        watcherExePath: fakeWatcherExe,
        syncShortcuts: async () => ({ patched: [], skipped: [] }),
        detectHost: async () => ({
          pid: 6102,
          startMs: Date.now() - 20_000,
          hasDebugPortSwitch: false,
          hasDebugPipeSwitch: true,
          commandLineObservable: false,
        }),
        spawnWatcherPrompt: (cmd, args) => {
          dispatchedDisabled.push({ cmd, args });
          return { pid: 6202, on() {}, unref() {} };
        },
      },
    });
    pipeGuard._noPortSinceMs = Date.now() - 5000;
    await pipeGuard.handleMissingCdpPort();
    assert.equal(dispatchedDisabled.length, 0, 'hasDebugPipeSwitch=true must suppress relaunch prompt');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
