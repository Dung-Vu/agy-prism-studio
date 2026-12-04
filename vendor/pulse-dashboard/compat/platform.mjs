// Upstream: ATtacK030130/antigrative-dashboard v0.9.1 (MIT License — Copyright (c) 2026 AG Pulse contributors)
// Integrated & adapted for AGY Prism Studio under GPL-3.0-only.
// Isolated default data directory: ~/.gemini/antigravity/sidecar_data/agy-prism-studio/telemetry.
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';

function isNonSymlinkDirSync(dirPath) {
  try {
    const st = lstatSync(dirPath);
    return !st.isSymbolicLink() && st.isDirectory();
  } catch {
    return false;
  }
}

function copyDirNoSymlinksSync(srcDir, dstDir, depth = 0) {
  if (depth > 16) return;
  mkdirSync(dstDir, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(srcDir)) {
    const srcEntry = join(srcDir, name);
    const dstEntry = join(dstDir, name);
    let st;
    try {
      st = lstatSync(srcEntry);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      copyDirNoSymlinksSync(srcEntry, dstEntry, depth + 1);
    } else if (st.isFile()) {
      copyFileSync(srcEntry, dstEntry);
    }
  }
}

function migrateLegacyTelemetryDirSync(legacyDir, targetDir, sidecarRoot) {
  try {
    if (!legacyDir || !targetDir || legacyDir === targetDir) return false;
    try {
      lstatSync(targetDir);
      return false;
    } catch (err) {
      if (!err || err.code !== 'ENOENT') return false;
    }
    if (!isNonSymlinkDirSync(sidecarRoot)) return false;
    if (!isNonSymlinkDirSync(dirname(legacyDir))) return false;
    if (!isNonSymlinkDirSync(legacyDir)) return false;
    const dstParent = dirname(targetDir);
    try {
      const parentStat = lstatSync(dstParent);
      if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) return false;
    } catch (err) {
      if (!err || err.code !== 'ENOENT') return false;
      mkdirSync(dstParent, { recursive: true, mode: 0o700 });
      if (!isNonSymlinkDirSync(dstParent)) return false;
    }
    const stageDir = join(dstParent, `.telemetry-mig-${process.pid}-${Date.now()}`);
    try {
      copyDirNoSymlinksSync(legacyDir, stageDir, 0);
      renameSync(stageDir, targetDir);
      return true;
    } catch {
      try {
        rmSync(stageDir, { recursive: true, force: true });
      } catch {}
      return false;
    }
  } catch {
    return false;
  }
}

export function platformPaths({ platform = process.platform, home = homedir(), env = process.env, dataDir = null } = {}) {
  let config, local;
  if (platform === 'win32') {
    config = env.APPDATA || join(home, 'AppData', 'Roaming');
    local = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  } else if (platform === 'darwin') {
    config = local = join(home, 'Library', 'Application Support');
  } else throw new Error('Supported platforms: Windows, macOS');
  const settings = join(local, 'AntigravityPulse', 'settings.json');
  let saved = {};
  try { saved = JSON.parse(readFileSync(settings, 'utf8').replace(/^\uFEFF/, '')); } catch {}
  const profile = env.AG_PULSE_PROFILE || (typeof saved.profile === 'string' ? saved.profile : null) || join(config, 'Antigravity');
  const profileLog = join(profile, 'logs', 'language_server.log');
  const log = env.AG_PULSE_LOG || (platform === 'darwin' ? join(home, 'Library', 'Logs', 'Antigravity', 'language_server.log') : profileLog);
  const envTelemetryDir = env.AG_PRISM_TELEMETRY_DIR || env.AGY_PRISM_STUDIO_TELEMETRY_DIR;
  const sidecarRoot = join(home, '.gemini', 'antigravity', 'sidecar_data');
  const isolatedData =
    dataDir ||
    envTelemetryDir ||
    join(sidecarRoot, 'agy-prism-studio', 'telemetry');
  if (!dataDir && !envTelemetryDir) {
    migrateLegacyTelemetryDirSync(join(sidecarRoot, 'obsidian-prism', 'telemetry'), isolatedData, sidecarRoot);
  }
  return {
    profile,
    log,
    logCandidates: env.AG_PULSE_LOG
      ? [log]
      : [...new Set([log, profileLog, ...(platform === 'win32' ? [join(home, '.gemini', 'antigravity', 'logs', 'language_server.log')] : [])])],
    settings,
    pluginConfig: join(home, '.gemini', 'config', 'config.json'),
    data: isolatedData,
  };
}

export function agentExecutables({ platform = process.platform, home = homedir(), env = process.env, arch = process.arch } = {}) {
  if (env.ANTIGRAVITY_AGENTAPI_EXE) return [env.ANTIGRAVITY_AGENTAPI_EXE];
  const roots =
    platform === 'win32'
      ? [join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'antigravity', 'resources')]
      : platform === 'darwin'
      ? ['/Applications/Antigravity.app/Contents/Resources', join(home, 'Applications', 'Antigravity.app', 'Contents', 'Resources')]
      : ['/opt/Antigravity/resources', '/opt/antigravity/resources', '/usr/share/antigravity/resources'];
  if (env.AG_PULSE_APP_RESOURCES) roots.unshift(env.AG_PULSE_APP_RESOURCES);
  try {
    const saved = JSON.parse(readFileSync(platformPaths({ platform, home, env }).settings, 'utf8').replace(/^\uFEFF/, ''));
    if (typeof saved.appResources === 'string') roots.unshift(saved.appResources);
  } catch {}
  const names =
    platform === 'win32'
      ? ['language_server.exe']
      : ['language_server', `language_server_macos_${arch === 'arm64' ? 'arm' : 'x'}64`, 'language_server_macos'];
  return roots.flatMap((root) => names.map((name) => join(root, 'bin', name)));
}

export function installedAgentExecutable(options) {
  const candidates = agentExecutables(options);
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) throw new Error('Bundled language server not found; set ANTIGRAVITY_AGENTAPI_EXE to the installed host binary.');
  return file;
}
