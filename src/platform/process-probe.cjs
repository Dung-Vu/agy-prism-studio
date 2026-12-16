// Cross-platform port reader, lockfile PID parser, and native process probe (zero PowerShell / zero WMI)
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { PORT_FILE } = require('../utils/fs-safe.cjs');

const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..', '..');

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

/**
 * Spawn an independent detached windowless background Node child process (zero console flash, zero PowerShell, zero WMI).
 */
function spawnBreakawayNodeProcess(nodeArgs, opts = {}) {
  const exe = process.execPath;
  const cwd = opts.cwd || DEFAULT_ROOT_DIR;

  try {
    const spawnOpts = {
      cwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    };
    if (opts.env && typeof opts.env === 'object') {
      spawnOpts.env = opts.env;
    }
    const child = spawn(exe, nodeArgs, spawnOpts);
    if (child && typeof child.on === 'function') {
      child.on('error', () => {});
    }
    if (child && Number.isInteger(child.pid) && child.pid > 0) {
      child.unref();
      return { spawned: true, pid: child.pid, method: 'node-detached-windowshide' };
    }
  } catch {
    // Ignore
  }

  return { spawned: false, pid: null, method: null };
}

function readPort(portFile = PORT_FILE) {
  if (process.env.AG_CDP_PORT) return parseInt(process.env.AG_CDP_PORT, 10);
  try {
    const text = fs.readFileSync(portFile, 'utf8');
    const port = parseInt(text.split(/\r?\n/)[0].trim(), 10);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

// Parse plain integer or JSON {"pid":12345} lock files uniformly to avoid parseInt("{...") -> NaN
function readPidFromLockFile(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) {
      const n = parseInt(raw, 10);
      return Number.isInteger(n) && n > 0 ? n : null;
    }
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      const n = Number(parsed && parsed.pid);
      return Number.isInteger(n) && n > 0 ? n : null;
    }
  } catch {}
  return null;
}

// Verify process image name, kernel start time, and command-line signature to identify Prism sidecars without misidentifying the host main process or other plugins
function matchesExpectedDaemonSignature(imageName, commandLine = '', opts = null) {
  const img = String(imageName || '').trim().toLowerCase();
  const cmd = String(commandLine || '').replace(/\\/g, '/').toLowerCase();
  if (!img) return false;
  if (cmd && /--type=/.test(cmd)) {
    return false;
  }
  const matchedLockPid = Boolean(opts && opts.matchedLockPid);
  const lockStartedAt = Number((opts && opts.lockStartedAt) || 0);
  const processStartMs = Number((opts && opts.processStartMs) || 0);
  if (lockStartedAt > 0 && processStartMs > 0) {
    // Reject processes created >5s after the lockfile (PID reuse) or >120s earlier (pre-existing host process)
    if (processStartMs > lockStartedAt + 5000 || lockStartedAt - processStartMs > 120000) {
      return false;
    }
  }
  if (/\b(?:node|nodejs|agy-prism-studio|obsidian-prism|watcher|agy-claude-style)(?:\.exe)?\b/.test(img)) {
    return true;
  }
  if (/(?:antigravity|electron|agy)(?:\.exe|\b)/.test(img)) {
    if (!cmd) return false;
    const hasPrismOwner = /(?:agy-prism-studio|obsidian-prism|antigravity-prism|agy-claude-style)/.test(cmd);
    const hasDaemonEntry = /(?:sidecars\/daemon\/(?:boot|main)\.mjs|\/daemon\/(?:boot|main)\.mjs|\/watch\.js)\b/.test(cmd);
    if (hasPrismOwner && hasDaemonEntry) return true;
    // When the host launches the sidecar with plugin subdir as cwd, cmdline is `Antigravity --import=.../sidecar_sdk/register_loader.js boot.mjs` (or main.mjs)
    if (matchedLockPid && /sidecar_sdk\/register_loader\.js\b/.test(cmd) && /(?:^|\s|\/)(?:boot|main)\.mjs(?:\s|"|'|$)/.test(cmd)) {
      return true;
    }
    return false;
  }
  return false;
}

// Parse standard RFC-4180 CSV output from Windows `tasklist /FO CSV /NH` (with optional `/V`)
function parseWindowsTasklistCsv(csvText) {
  const rows = [];
  const lines = String(csvText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('"')) continue;
    const cols = [];
    let i = 0;
    while (i < line.length) {
      if (line[i] === '"') {
        i += 1;
        let val = '';
        while (i < line.length) {
          if (line[i] === '"') {
            if (i + 1 < line.length && line[i + 1] === '"') {
              val += '"';
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          val += line[i];
          i += 1;
        }
        cols.push(val);
        while (i < line.length && line[i] !== ',') i += 1;
        if (i < line.length && line[i] === ',') i += 1;
      } else {
        const comma = line.indexOf(',', i);
        if (comma < 0) {
          cols.push(line.slice(i).trim());
          break;
        }
        cols.push(line.slice(i, comma).trim());
        i = comma + 1;
      }
    }
    if (cols.length < 2) continue;
    const pid = parseInt(String(cols[1] || '').trim(), 10);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    rows.push({
      imageName: String(cols[0] || '').trim(),
      pid,
      sessionName: cols[2] || '',
      memUsage: cols[4] || '',
      status: cols[5] || '',
      windowTitle: cols.length >= 9 ? String(cols[8] || '').trim() : '',
    });
  }
  return rows;
}

// Single native OS probe for process image name, start time, and command line (Windows uses native tasklist CSV, zero PowerShell / zero WMI)
function inspectProcessSync(pid, opts = null) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return null;
  try {
    process.kill(n, 0);
  } catch (err) {
    if (!err || err.code !== 'EPERM') return null;
  }
  const hasCustomExec = Boolean(opts && typeof opts.execFileSyncFn === 'function');
  const execFn = hasCustomExec ? opts.execFileSyncFn : execFileSync;
  const platform = (opts && opts.platform) || process.platform;
  try {
    if (platform === 'win32') {
      if (n === process.pid && !hasCustomExec) {
        const startMs = Math.max(1, Math.round(Date.now() - process.uptime() * 1000));
        return {
          pid: n,
          imageName: path.basename(process.execPath) || 'node.exe',
          startTime: startMs,
          processStartMs: startMs,
          commandLine: Array.isArray(process.argv) ? process.argv.join(' ') : '',
        };
      }
      const out = execFn(
        'tasklist',
        ['/FI', `PID eq ${n}`, '/FO', 'CSV', '/NH'],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 5000,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
      const rows = parseWindowsTasklistCsv(out);
      const matched = rows.find((r) => r.pid === n);
      if (!matched || !matched.imageName) return null;
      return {
        pid: n,
        imageName: matched.imageName,
        startTime: 0,
        processStartMs: 0,
        commandLine: '',
      };
    }
    // macOS: read comm, args, and lstart (UTC) via ps
    const posixEnv = { ...process.env, LC_ALL: 'C', TZ: 'UTC' };
    const commOut = execFn('ps', ['-p', String(n), '-o', 'comm='], {
      encoding: 'utf8',
      timeout: 2500,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: posixEnv,
    });
    const imageName = String(commOut || '').trim();
    if (!imageName) return null;
    let commandLine = '';
    try {
      const argsOut = execFn('ps', ['-p', String(n), '-o', 'args='], {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: posixEnv,
      });
      commandLine = String(argsOut || '').trim();
    } catch {}
    let processStartMs = 0;
    try {
      const lstartOut = execFn('ps', ['-p', String(n), '-o', 'lstart='], {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: posixEnv,
      });
      const rawStart = String(lstartOut || '').trim().replace(/\s+/g, ' ');
      if (rawStart) {
        const hasTz = /(?:[+-]\d{2}:?\d{2}|UTC|GMT|Z)$/i.test(rawStart);
        const parsedMs = Date.parse(hasTz ? rawStart : `${rawStart} UTC`);
        if (Number.isFinite(parsedMs) && parsedMs > 0) {
          processStartMs = Math.round(parsedMs);
        }
      }
    } catch {}
    if (processStartMs <= 0 && n === process.pid && !hasCustomExec) {
      processStartMs = Math.max(1, Math.round(Date.now() - process.uptime() * 1000));
    }
    return {
      pid: n,
      imageName,
      startTime: processStartMs,
      processStartMs,
      commandLine,
    };
  } catch {
    return null;
  }
}

function createProcessProbe({ rootDir = path.resolve(__dirname, '..', '..'), portFile = PORT_FILE } = {}) {
  function findDaemonLockMetaForPid(pid, customLockFile = null) {
    const candidates = [];
    if (customLockFile) candidates.push(customLockFile);
    candidates.push(path.join(rootDir, '.daemon.pid'));
    const envPluginDir = process.env.AG_PRISM_PLUGIN_DIR;
    if (envPluginDir) candidates.push(path.join(envPluginDir, '.daemon.pid'));
    candidates.push(path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-prism-studio', '.daemon.pid'));
    candidates.push(path.join(os.homedir(), '.gemini', 'config', 'plugins', 'obsidian-prism', '.daemon.pid'));
    const seen = new Set();
    for (const filePath of candidates) {
      if (!filePath || seen.has(filePath)) continue;
      seen.add(filePath);
      try {
        if (!fs.existsSync(filePath)) continue;
        const raw = fs.readFileSync(filePath, 'utf8').trim();
        if (!raw) continue;
        if (/^\d+$/.test(raw) && parseInt(raw, 10) === pid) {
          return { matchedPid: true, startedAt: 0 };
        }
        if (raw.startsWith('{')) {
          const parsed = JSON.parse(raw);
          if (Number(parsed?.pid) === pid) {
            return { matchedPid: true, startedAt: Number(parsed?.startedAt || 0) };
          }
        }
      } catch {}
    }
    return { matchedPid: false, startedAt: 0 };
  }

  // Verify image name and start time/cmdline before terminating an old daemon to prevent PID-reuse kills of unrelated processes or the host window
  function isExpectedDaemonProcess(pid, probeOverride = null) {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0 || n === process.pid) return false;
    const isObjOverride = Boolean(probeOverride && typeof probeOverride === 'object');
    const customLock =
      typeof probeOverride === 'string'
        ? probeOverride
        : isObjOverride && typeof probeOverride.lockFile === 'string'
        ? probeOverride.lockFile
        : null;
    const lockMeta = findDaemonLockMetaForPid(n, customLock);
    if (typeof probeOverride === 'function') {
      const info = probeOverride(n);
      if (!info) return false;
      return matchesExpectedDaemonSignature(info.imageName, info.commandLine, {
        matchedLockPid: Boolean(info.matchedLockPid ?? lockMeta.matchedPid),
        lockStartedAt: Number(info.lockStartedAt ?? lockMeta.startedAt ?? 0),
        processStartMs: Number(info.processStartMs ?? info.startTime ?? 0),
      });
    }
    if (isObjOverride && Object.prototype.hasOwnProperty.call(probeOverride, 'procInfo')) {
      const info = probeOverride.procInfo;
      if (!info) return false;
      return matchesExpectedDaemonSignature(info.imageName, info.commandLine, {
        matchedLockPid: Boolean(info.matchedLockPid ?? lockMeta.matchedPid),
        lockStartedAt: Number(info.lockStartedAt ?? lockMeta.startedAt ?? 0),
        processStartMs: Number(info.processStartMs ?? info.startTime ?? 0),
      });
    }
    try {
      process.kill(n, 0);
    } catch (err) {
      if (!err || err.code !== 'EPERM') return false;
    }
    const info = inspectProcessSync(n);
    if (!info) return false;
    return matchesExpectedDaemonSignature(info.imageName, info.commandLine, {
      matchedLockPid: lockMeta.matchedPid,
      lockStartedAt: lockMeta.startedAt,
      processStartMs: Number(info.processStartMs ?? info.startTime ?? 0),
    });
  }

  return {
    readPort: () => readPort(portFile),
    readPidFromLockFile,
    findDaemonLockMetaForPid,
    matchesExpectedDaemonSignature,
    parseWindowsTasklistCsv,
    inspectProcessSync,
    isExpectedDaemonProcess,
  };
}

module.exports = {
  isPidAlive,
  spawnBreakawayNodeProcess,
  readPort,
  readPidFromLockFile,
  matchesExpectedDaemonSignature,
  parseWindowsTasklistCsv,
  inspectProcessSync,
  createProcessProbe,
};
