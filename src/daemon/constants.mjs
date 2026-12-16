// AGY Prism Studio daemon core constants, path resolution, and port/config probes (Tier 0)
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..', '..');
export const defaultCdp = require(path.join(DEFAULT_ROOT_DIR, 'cdp.js'));

export const PKG_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch {}
  return '1.0.9-beta.2';
})();

export const METRICS_BINDING = '__agPrismMetricsCall';
export const REPO_BINDING = '__agPrismRepoCall';
export const USAGE_BINDING = '__agPrismUsageCall';
export const INLINE_DIFF_BINDING = '__agPrismInlineDiffCall';
export const OMNI_BINDING = defaultCdp.OMNI_BINDING || '__agPrismOmniCall';
export const SIDEBAR_BINDING = '__agPrismSidebarCall';
export const WALLPAPER_BINDING = '__agPrismWallpaperCall';
export const SUGGESTER_BINDING = '__agPrismSuggestCall';
export const PARTITIONS_BINDING = '__agPrismPartitionsCall';
export const DRAFTS_BINDING = defaultCdp.DRAFTS_BINDING || '__agPrismComposerDraftsRpc';
export const COMPOSER_DRAFTS_BINDING = DRAFTS_BINDING;
export const PRISM_DOCK_BINDING = defaultCdp.PRISM_DOCK_BINDING || '__agPrismDockCall';
export const PRISM_DOCK_MAX_PAYLOAD_BYTES = 131072;
export const PARTITIONS_MAX_PAYLOAD_BYTES = 65536;

export const WALLPAPER_MAX_PAYLOAD_BYTES = 131072;
export const WALLPAPER_ALLOWED_ACTIONS = new Set([
  'get-config',
  'save-config',
  'pick-media',
  'clear-media',
  'get-media-blob',
  'status',
]);

export const SUGGESTER_MAX_PAYLOAD_BYTES = 131072;
export const SUGGESTER_ALLOWED_ACTIONS = new Set([
  'get-config',
  'save-config',
  'fetch-models',
  'test-connection',
  'suggest',
  'cancel',
  'clear-cache',
]);

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RPC_ROUTE_STORAGE = new AsyncLocalStorage();
export const USAGE_CACHE_MAX_BYTES = 4 * 1024 * 1024;
export const USAGE_CACHE_MAX_PER_SCOPE = 1200;
export const USAGE_CACHE_MAX_SCOPES = 32;
export const USAGE_CACHE_MAX_TOTAL_RECORDS = 2400;
export const LOCAL_COLD_WAKEUP_CAP = 12;
export const FORBIDDEN_SCOPE_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

// Block remote Windows UNC / SMB paths (allow only local drives or WSL/loopback)
export function isBlockedUncPath(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return false;
  let s = rawInput.trim();
  if (!s) return false;
  if (s.startsWith('@') && s.length > 1 && !s.startsWith('@/')) s = s.slice(1).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1).trim();
  if (/^file:\/\//i.test(s)) {
    const afterScheme = s.slice(7);
    if (!afterScheme.startsWith('/')) {
      const host = afterScheme.split(/[/?#\\]/)[0].toLowerCase();
      if (host && host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]' && host !== 'wsl.localhost' && host !== 'wsl$' && !/^[a-z]:$/i.test(host)) return true;
    }
    try { s = decodeURIComponent(afterScheme); } catch { s = afterScheme; }
  }
  if (/^[\\/]{2}/.test(s)) {
    const rest = s.replace(/^[\\/]+/, '');
    if (/^[?.][\\/]/.test(rest)) {
      const inner = rest.slice(2).replace(/^[\\/]+/, '');
      if (/^[A-Za-z]:(?:[\\/]|$)/.test(inner)) return false;
      const uncMatch = inner.match(/^(?:global[\\/]+)*unc[\\/]+(.+)$/i);
      if (uncMatch) {
        const uncHost = uncMatch[1].split(/[\\/]/)[0].toLowerCase();
        return uncHost !== 'localhost' && uncHost !== '127.0.0.1' && uncHost !== 'wsl.localhost' && uncHost !== 'wsl$';
      }
      return true;
    }
    const host = rest.split(/[\\/]/)[0].toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== 'wsl.localhost' && host !== 'wsl$';
  }
  return false;
}

const LEGACY_MIGRATE_REDLINES = new Set(['conversations_archive', 'prism-knowledge-space', 'antigravity-spark']);

function hasSymlinkInChainUpTo(targetPath, stopRoot) {
  let cur = path.resolve(targetPath);
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const stop = stopRoot ? norm(stopRoot) : '';
  for (let depth = 0; depth < 64; depth += 1) {
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) return true;
    } catch (err) {
      if (err && err.code !== 'ENOENT') return true;
    }
    if (stop && norm(cur) === stop) return false;
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return Boolean(stop);
}

function hasRedlineDirSeg(targetPath) {
  return path.resolve(targetPath).split(/[\\/]+/).some((seg) => LEGACY_MIGRATE_REDLINES.has(seg.toLowerCase()));
}

export function migrateLegacyFileIfMissing(legacyPath, targetPath, stopRoot = '') {
  try {
    if (!legacyPath || !targetPath || path.resolve(legacyPath) === path.resolve(targetPath)) return false;
    if (hasRedlineDirSeg(legacyPath) || hasRedlineDirSeg(targetPath)) return false;
    if (fs.existsSync(targetPath)) return false;
    const legStat = fs.lstatSync(legacyPath);
    if (legStat.isSymbolicLink() || !legStat.isFile()) return false;
    if (stopRoot && (hasSymlinkInChainUpTo(legacyPath, stopRoot) || hasSymlinkInChainUpTo(targetPath, stopRoot))) {
      return false;
    }
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const dirStat = fs.lstatSync(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return false;
    const tmp = `${targetPath}.mig.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
    let fd = null;
    try {
      fd = fs.openSync(tmp, 'wx', 0o600);
      fs.writeFileSync(fd, fs.readFileSync(legacyPath));
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tmp, targetPath);
      return true;
    } catch {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
      }
      try { fs.unlinkSync(tmp); } catch {}
      return false;
    }
  } catch {
    return false;
  }
}

export function migrateLegacyDirIfMissing(legacyDir, targetDir, stopRoot = '') {
  try {
    if (!legacyDir || !targetDir || path.resolve(legacyDir) === path.resolve(targetDir)) return false;
    if (hasRedlineDirSeg(legacyDir) || hasRedlineDirSeg(targetDir)) return false;
    const legStat = fs.lstatSync(legacyDir);
    if (legStat.isSymbolicLink() || !legStat.isDirectory()) return false;
    if (stopRoot && (hasSymlinkInChainUpTo(legacyDir, stopRoot) || hasSymlinkInChainUpTo(targetDir, stopRoot))) {
      return false;
    }
    if (fs.existsSync(targetDir)) {
      const dstStat = fs.lstatSync(targetDir);
      if (dstStat.isSymbolicLink() || !dstStat.isDirectory()) return false;
      if (fs.readdirSync(targetDir).length > 0) return false;
    }
    const copyTree = (src, dst) => {
      let copied = false;
      fs.mkdirSync(dst, { recursive: true, mode: 0o700 });
      for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
        if (ent.isSymbolicLink()) continue;
        const s = path.join(src, ent.name);
        const d = path.join(dst, ent.name);
        if (hasRedlineDirSeg(s) || hasRedlineDirSeg(d)) continue;
        const st = fs.lstatSync(s);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          if (copyTree(s, d)) copied = true;
        } else if (st.isFile() && !fs.existsSync(d)) {
          const tmp = `${d}.mig.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
          let fd = null;
          try {
            fd = fs.openSync(tmp, 'wx', 0o600);
            fs.writeFileSync(fd, fs.readFileSync(s));
            fs.closeSync(fd);
            fd = null;
            fs.renameSync(tmp, d);
            copied = true;
          } catch {
            if (fd !== null) {
              try { fs.closeSync(fd); } catch {}
            }
            try { fs.unlinkSync(tmp); } catch {}
          }
        }
      }
      return copied;
    };
    return copyTree(legacyDir, targetDir);
  } catch {
    return false;
  }
}

export function resolveStorageGuardStatePath(customPath = null) {
  if (typeof customPath === 'string' && customPath.trim()) {
    return path.resolve(customPath.trim());
  }
  const envPath =
    typeof process.env.PRISM_STORAGE_GUARD_STATE_PATH === 'string'
      ? process.env.PRISM_STORAGE_GUARD_STATE_PATH.trim()
      : '';
  if (envPath) {
    return path.resolve(envPath);
  }
  const home = os.homedir();
  const cfgDir = path.join(home, '.gemini', 'config');
  const target = path.join(cfgDir, 'agy-prism-studio-storage-guard-state.json');
  migrateLegacyFileIfMissing(
    path.join(cfgDir, 'obsidian-prism-storage-guard-state.json'),
    target,
    path.join(home, '.gemini')
  );
  return target;
}

export function resolveUsageCachePath(customPath = null) {
  if (typeof customPath === 'string' && customPath.trim()) {
    return path.resolve(customPath.trim());
  }
  const envPath =
    typeof process.env.PRISM_USAGE_CACHE_PATH === 'string'
      ? process.env.PRISM_USAGE_CACHE_PATH.trim()
      : '';
  if (envPath) {
    return path.resolve(envPath);
  }
  const home = os.homedir();
  const cfgDir = path.join(home, '.gemini', 'config');
  const target = path.join(cfgDir, 'agy-prism-studio-usage-rollup-cache.json');
  migrateLegacyFileIfMissing(
    path.join(cfgDir, 'obsidian-prism-usage-rollup-cache.json'),
    target,
    path.join(home, '.gemini')
  );
  return target;
}

export function resolvePortFileCandidates() {
  const candidates = [];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    candidates.push(path.join(appData, 'Antigravity', 'DevToolsActivePort'));
  } else {
    candidates.push(path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'));
  }
  return candidates;
}

const _portFileCache = new Map();
const _hostCfgEnabledCache = new Map();

function _setBoundedFileCache(map, key, val, limit = 16) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, val);
}

export function discoverActivePort(overridePort = null, customPortFile = null) {
  if (overridePort && Number.isInteger(Number(overridePort)) && Number(overridePort) > 0) {
    return Number(overridePort);
  }
  if (process.env.AG_CDP_PORT) {
    const p = parseInt(process.env.AG_CDP_PORT, 10);
    if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
  }
  const files = customPortFile ? [customPortFile] : resolvePortFileCandidates();
  for (const file of files) {
    const key = path.resolve(file);
    try {
      let st;
      try {
        st = fs.statSync(file);
      } catch {
        _portFileCache.delete(key);
        continue;
      }
      if (!st.isFile()) {
        _portFileCache.delete(key);
        continue;
      }
      const sig = `${st.mtimeMs}:${st.size}:${st.ctimeMs}`;
      const cached = _portFileCache.get(key);
      if (cached && cached.sig === sig) {
        if (cached.port) return cached.port;
        continue;
      }
      if (st.size > 2048) {
        _setBoundedFileCache(_portFileCache, key, { sig, port: null });
        continue;
      }
      const text = fs.readFileSync(file, 'utf8');
      if (text.length > 2048) {
        _setBoundedFileCache(_portFileCache, key, { sig, port: null });
        continue;
      }
      const port = parseInt(text.split(/\r?\n/)[0].trim(), 10);
      const validPort = Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
      _setBoundedFileCache(_portFileCache, key, { sig, port: validPort });
      if (validPort) return validPort;
    } catch {
      _portFileCache.delete(key);
    }
  }
  return null;
}

export function isEligibleTarget(target) {
  return defaultCdp.isEligibleTarget(target);
}

export function isPluginEnabledInHostConfig(customConfigPath = null) {
  const cfgPath = customConfigPath || path.join(os.homedir(), '.gemini', 'config', 'config.json');
  const key = path.resolve(cfgPath);
  try {
    let st;
    try {
      st = fs.statSync(cfgPath);
    } catch {
      _hostCfgEnabledCache.delete(key);
      return true;
    }
    if (!st.isFile()) {
      _hostCfgEnabledCache.delete(key);
      return true;
    }
    const sig = `${st.mtimeMs}:${st.size}:${st.ctimeMs}`;
    const cached = _hostCfgEnabledCache.get(key);
    if (cached && cached.sig === sig) {
      return cached.enabled;
    }
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    let enabled = true;
    if (raw?.plugins?.['agy-prism-studio']?.enabled === false) enabled = false;
    else if (raw?.plugins?.['obsidian-prism']?.enabled === false && !raw?.plugins?.['agy-prism-studio']) enabled = false;
    else if (raw?.plugins?.['antigravity-prism']?.enabled === false && !raw?.plugins?.['agy-prism-studio']) enabled = false;
    _setBoundedFileCache(_hostCfgEnabledCache, key, { sig, enabled });
    return enabled;
  } catch {
    _hostCfgEnabledCache.delete(key);
    return true;
  }
}
