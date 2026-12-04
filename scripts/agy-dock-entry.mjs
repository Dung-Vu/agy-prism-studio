#!/usr/bin/env node
// AGY Prism Studio — AGY Dock Managed Entrypoint (agy-dock-entry.mjs)
// Designed for AGY Dock managed lifecycle:
// - Disables standalone shortcut patching, host relaunch prompts, built-in updater/installer downloads, and in-panel uninstall
// - Skips ~/.gemini/config/config.json enable/disable gate; lifecycle is controlled exclusively by AGY Dock
// - Supports idempotent singleton --daemon [--port <port>] startup and hot attach
// - Supports --stop to gracefully stop this plugin daemon and restore native page DOM (never touches Antigravity.exe)

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

// Always declare AGY Dock managed markers to disable shortcut patching and host relaunch prompts
process.env.PRISM_MANAGED_BY = 'agy-dock';
process.env.PRISM_NO_RELAUNCH_PROMPT = '1';
process.env.PRISM_DISABLE_SHORTCUT_SYNC = '1';

const STATE_FILE = path.join(__dirname, '.agy-dock-state.json');
const STOP_SIGNAL_FILE = path.join(__dirname, '.agy-dock-stop');
const DAEMON_PID_FILE = path.join(__dirname, '.daemon.pid');

const MANAGED_BLOCKED_REPO_ACTIONS = new Set([
  'uninstall',
  'check-update',
  'apply-update',
  'update-status',
  'pull',
  'sync',
]);

function readLocalPackageVersion(fallback = '1.0.0') {
  for (const rel of ['agy-plugin.json', 'package.json', path.join('..', 'package.json')]) {
    try {
      const pkgPath = path.join(__dirname, rel);
      if (fs.existsSync(pkgPath)) {
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
          return parsed.version.trim();
        }
      }
    } catch {}
  }
  return fallback;
}

export function createManagedUpdateServiceStub(currentVersion = readLocalPackageVersion()) {
  const ver = String(currentVersion || readLocalPackageVersion());
  let channel = 'stable';
  const baseStatus = () => ({
    ok: true,
    managedBy: 'agy-dock',
    currentVersion: ver,
    latestVersion: ver,
    hasUpdate: false,
    channel,
    updateChannel: channel,
    autoUpdate: 'off',
    checking: false,
    applying: false,
    manualRequired: false,
  });
  return {
    currentVersion: ver,
    get channel() {
      return channel;
    },
    set channel(v) {
      channel = v === 'beta' ? 'beta' : 'stable';
    },
    applying: false,
    setChannel(next) {
      const norm = next === 'beta' ? 'beta' : 'stable';
      const changed = norm !== channel;
      channel = norm;
      return changed;
    },
    getStatus: baseStatus,
    async checkForUpdates() {
      return baseStatus();
    },
    async applyReleaseUpdate() {
      return {
        ...baseStatus(),
        ok: false,
        applied: false,
        error: 'managed_by_agy_dock',
      };
    },
    dispose() {},
  };
}

export function configureManagedDaemon(daemon, currentVersion = undefined) {
  if (!daemon || typeof daemon !== 'object') return daemon;
  const ver = String(currentVersion || daemon.cdp?.PLUGIN_VERSION || readLocalPackageVersion());

  const managedEnabledCheck = () => true;
  const managedUpdateCheck = async () => ({
    ok: true,
    action: 'update-status',
    managedBy: 'agy-dock',
    currentVersion: ver,
    latestVersion: ver,
    hasUpdate: false,
    autoUpdate: 'off',
    checking: false,
    applying: false,
  });
  const managedBlockedUninstall = async () => ({
    ok: false,
    action: 'uninstall',
    managedBy: 'agy-dock',
    error: 'managed_by_agy_dock',
  });
  const managedBlockedPull = async (_gitState, actionName = 'pull') => ({
    ok: false,
    action: actionName,
    managedBy: 'agy-dock',
    updated: false,
    error: 'managed_by_agy_dock',
  });
  const managedNoRestart = () => ({ scheduled: false, skipped: 'managed_by_agy_dock' });
  const managedNoDrift = () => ({ drifted: false, skipped: 'managed_by_agy_dock' });

  // 1. Bypass legacy/native ~/.gemini/config/config.json enable gate; managed solely by AGY Dock
  daemon.enabledCheck = managedEnabledCheck;
  if (daemon.daemonLoop && typeof daemon.daemonLoop === 'object') {
    daemon.daemonLoop.enabledCheck = managedEnabledCheck;
  }

  // 2. Disable scheduled/auto updates, Git hot-reload, and self-restart (covers composed subsystems and legacy facade props)
  daemon._enableAutoUpdateTimer = false;
  daemon._getAutoUpdateSetting = () => 'off';
  daemon.runUpdateCheck = managedUpdateCheck;
  daemon._handleUninstallAction = managedBlockedUninstall;
  daemon.scheduleDaemonRestart = managedNoRestart;
  daemon.checkCoreRuntimeDrift = managedNoDrift;

  const wrapRepoAction = (origFn) => async (rawInput = {}, secondArg = undefined) => {
    const action = typeof rawInput === 'string' ? rawInput : String(rawInput?.action || '');
    if (MANAGED_BLOCKED_REPO_ACTIONS.has(action)) {
      if (action === 'uninstall') {
        return managedBlockedUninstall();
      }
      return {
        ok: action === 'update-status',
        action,
        managedBy: 'agy-dock',
        currentVersion: ver,
        latestVersion: ver,
        hasUpdate: false,
        autoUpdate: 'off',
        applying: false,
        ...(action === 'update-status' ? {} : { error: 'managed_by_agy_dock' }),
      };
    }
    return origFn(rawInput, secondArg);
  };

  if (daemon.updateStorageSubsystem && typeof daemon.updateStorageSubsystem === 'object') {
    const upd = daemon.updateStorageSubsystem;
    upd._enableAutoUpdateTimer = false;
    upd.getAutoUpdateSetting = () => 'off';
    upd.runUpdateCheck = managedUpdateCheck;
    upd.executeGitPullHotReload = managedBlockedPull;
    upd.handleUninstallAction = managedBlockedUninstall;
    upd.scheduleDaemonRestart = managedNoRestart;
    upd.checkDiskCoreDriftAndRestart = managedNoDrift;
    upd.handleCdpReloaded = () => ({ drifted: false, suppressed: true, skipped: 'managed_by_agy_dock' });
    if (typeof upd.executeRepoAction === 'function') {
      upd.executeRepoAction = wrapRepoAction(upd.executeRepoAction.bind(upd));
    }
  }

  if (typeof daemon.executeRepoAction === 'function') {
    daemon.executeRepoAction = wrapRepoAction(daemon.executeRepoAction.bind(daemon));
  }

  // 3. Disable host shortcut sync and missing-CDP relaunch prompt guard
  if (daemon.relaunchGuard && typeof daemon.relaunchGuard === 'object') {
    daemon.relaunchGuard.isRelaunchGuardAllowed = () => false;
    daemon.relaunchGuard.maybeSyncShortcuts = () => null;
    daemon.relaunchGuard.handleMissingCdpPort = async () => {};
  }

  return daemon;
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  let mode = 'daemon';
  let port = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--stop') mode = 'stop';
    else if (a === '--daemon') mode = 'daemon';
    else if (a === '--port' && args[i + 1]) {
      const parsed = Number.parseInt(args[++i], 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
    }
  }
  return { mode, port };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function readJsonSafe(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeJsonAtomicSafe(filePath, data) {
  try {
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {}
}

function removeFileSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function probeCdpPort(port, timeoutMs = 600) {
  return new Promise((resolve) => {
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      resolve(false);
      return;
    }
    const req = http.get(
      { host: '127.0.0.1', port, path: '/json/version', timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function stopPidGracefully(pid, maxWaitMs = 2500) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  if (!isPidAlive(pid)) return true;

  // Write cross-platform graceful-stop signal file first so Windows/POSIX child runs daemon.stop(false) + exit(0)
  writeJsonAtomicSafe(STOP_SIGNAL_FILE, { pid, requestedAt: Date.now() });
  const softDeadline = Date.now() + Math.min(1600, maxWaitMs);
  while (Date.now() < softDeadline) {
    if (!isPidAlive(pid)) return true;
    await sleep(80);
  }

  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return !isPidAlive(pid);
  }
  const deadline = Date.now() + Math.max(400, maxWaitMs - 1600);
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await sleep(100);
  }
  return !isPidAlive(pid);
}

function readTrackedPids() {
  const pids = new Set();
  const state = readJsonSafe(STATE_FILE);
  if (state && Number.isInteger(state.pid) && state.pid > 0) pids.add(state.pid);
  const daemonLock = readJsonSafe(DAEMON_PID_FILE);
  if (daemonLock && Number.isInteger(daemonLock.pid) && daemonLock.pid > 0) pids.add(daemonLock.pid);
  try {
    const st = fs.lstatSync(DAEMON_PID_FILE);
    if (!st.isSymbolicLink() && st.isFile()) {
      const raw = fs.readFileSync(DAEMON_PID_FILE, 'utf8').trim();
      const plain = Number.parseInt(raw, 10);
      if (Number.isInteger(plain) && plain > 0) pids.add(plain);
    }
  } catch {}
  return { pids: [...pids], state };
}

async function cleanupPageDom(cdp, fallbackPort) {
  if (process.env.PRISM_TEST_NO_REAL_CDP === '1') return;
  const ports = [];
  try {
    const discovered = cdp.readPort();
    if (Number.isInteger(discovered) && discovered > 0) ports.push(discovered);
  } catch {}
  if (Number.isInteger(fallbackPort) && fallbackPort > 0 && !ports.includes(fallbackPort)) {
    ports.push(fallbackPort);
  }
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdp.listPages(port);
    } catch {
      continue;
    }
    if (!Array.isArray(pages) || pages.length === 0) continue;
    for (const page of pages) {
      if (!page || !page.webSocketDebuggerUrl) continue;
      let session = null;
      try {
        session = await cdp.CdpSession.connect(page.webSocketDebuggerUrl, 2000);
        await session.evaluate(cdp.REMOVE_EXPRESSION);
      } catch {
      } finally {
        if (session) {
          try {
            session.close();
          } catch {}
        }
      }
    }
    break;
  }
}

async function runStop(cdp) {
  const { pids, state } = readTrackedPids();
  for (const pid of pids) {
    await stopPidGracefully(pid, 2500);
  }
  await cleanupPageDom(cdp, state?.port || null);
  removeFileSafe(STOP_SIGNAL_FILE);
  removeFileSafe(STATE_FILE);
  removeFileSafe(DAEMON_PID_FILE);
  console.log('[agy-prism-studio] stopped cleanly');
}

async function runDaemon(cdp, cliPort) {
  const { pids, state } = readTrackedPids();
  const activePids = pids.filter((pid) => pid !== process.pid && isPidAlive(pid));

  let discoveredPort = null;
  if (process.env.PRISM_TEST_NO_REAL_CDP !== '1') {
    try {
      discoveredPort = cdp.readPort();
    } catch {}
  }
  const discoveredLive = discoveredPort ? await probeCdpPort(discoveredPort, 500) : false;
  const cliLive = cliPort ? await probeCdpPort(cliPort, 500) : false;

  let overridePort = null;
  if (process.env.PRISM_TEST_NO_REAL_CDP === '1' && cliPort) {
    overridePort = cliPort;
  } else if (!discoveredLive && cliLive) {
    overridePort = cliPort;
  } else if (!discoveredPort && cliPort && !discoveredLive) {
    overridePort = null;
  }

  const targetPortMeta = overridePort || discoveredPort || cliPort || null;

  // Idempotent singleton guard: if daemon for this dir is already running on the same port, exit 0
  if (activePids.length > 0) {
    const prevOverride = state?.overridePort ?? null;
    if (prevOverride === overridePort) {
      console.log(`[agy-prism-studio] already running (PID ${activePids[0]})`);
      return;
    }
    for (const pid of activePids) {
      await stopPidGracefully(pid, 1800);
    }
  }

  removeFileSafe(STOP_SIGNAL_FILE);

  const daemonModUrl = pathToFileURL(path.join(__dirname, 'sidecars', 'daemon', 'main.mjs')).href;
  const { PrismDaemon } = await import(daemonModUrl);

  const currentVersion = cdp?.PLUGIN_VERSION || readLocalPackageVersion();
  const managedUpdateStub = createManagedUpdateServiceStub(currentVersion);

  const daemon = new PrismDaemon({
    rootDir: __dirname,
    overridePort,
    enabledCheck: () => true,
    enableAutoUpdateTimer: false,
    _testUpdateService: managedUpdateStub,
  });
  configureManagedDaemon(daemon, currentVersion);

  writeJsonAtomicSafe(STATE_FILE, {
    pid: process.pid,
    port: targetPortMeta,
    overridePort,
    managedBy: 'agy-dock',
    startedAt: new Date().toISOString(),
  });

  daemon.start({ claimPid: true, watchFiles: false });
  console.log(
    `[agy-prism-studio] daemon started (PID ${process.pid}, mode=${overridePort ? `port:${overridePort}` : 'auto-discover'}, managed=agy-dock)`
  );

  let stopping = false;
  let stopPollTimer = null;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    if (stopPollTimer) {
      clearInterval(stopPollTimer);
      stopPollTimer = null;
    }
    try {
      await daemon.stop(false, { skipAutoArchive: true });
    } catch {}
    removeFileSafe(STOP_SIGNAL_FILE);
    removeFileSafe(STATE_FILE);
    process.exit(0);
  };

  stopPollTimer = setInterval(() => {
    if (stopping) return;
    const req = readJsonSafe(STOP_SIGNAL_FILE);
    if (req && req.pid === process.pid) {
      void shutdown();
    }
  }, 120);
  if (typeof stopPollTimer.unref === 'function') {
    stopPollTimer.unref();
  }

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
    process.on(sig, () => {
      void shutdown();
    });
  }
  process.on('uncaughtException', (err) => {
    console.error('[agy-prism-studio] uncaughtException:', err?.stack || err);
  });
  process.on('unhandledRejection', (err) => {
    console.error('[agy-prism-studio] unhandledRejection:', err?.stack || err);
  });
}

async function main() {
  const cli = parseCliArgs(process.argv);
  const cdp = require(path.join(__dirname, 'cdp.js'));
  if (cli.mode === 'stop') {
    await runStop(cdp);
    return;
  }
  await runDaemon(cdp, cli.port);
}

const resolveRealOrAbs = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

const isEntryCli =
  process.argv[1] &&
  resolveRealOrAbs(process.argv[1]).toLowerCase() === resolveRealOrAbs(__filename).toLowerCase();

if (isEntryCli) {
  main().catch((err) => {
    console.error('[agy-prism-studio] fatal:', err?.stack || err);
    process.exit(1);
  });
}
