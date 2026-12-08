// Safe fail-closed JSON config export with 4-hex collision suffix and ancestor symlink verification
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { writeFileAtomicSync } from './fs-atomic.mjs';

const require = createRequire(import.meta.url);
const { DEFAULT_CONFIG, reconcileConfigAliases, validateConfigEntry } = require('../config/schema.cjs');

function assertNotSymlinkSync(targetPath, label) {
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link for ${label}: ${targetPath}`);
    }
    return st;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function hasSymlinkSegment(rootDir, targetPath) {
  const root = path.resolve(rootDir);
  const rel = path.relative(root, path.resolve(targetPath));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  let cur = root;
  for (const seg of rel.split(path.sep)) {
    if (!seg) continue;
    cur = path.join(cur, seg);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return true;
    } catch (err) {
      if (err && err.code === 'ENOENT') break;
      return true;
    }
  }
  return false;
}

function assertNoAncestorSymlink(targetDir) {
  const resolved = path.resolve(targetDir);
  const { root } = path.parse(resolved);
  const rest = resolved.slice(root.length).split(path.sep).filter(Boolean);
  let cur = root;
  for (const seg of rest) {
    cur = path.join(cur, seg);
    if (process.platform === 'darwin' && (cur === '/var' || cur === '/tmp' || cur === '/etc')) continue;
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) {
        throw new Error(`Refusing symbolic link ancestor for export directory: ${cur}`);
      }
    } catch (err) {
      if (err && err.code === 'ENOENT') break;
      throw err;
    }
  }
}

function sanitizeExportSettings(rawSettings, fallbackCfg) {
  const merged = reconcileConfigAliases({
    ...DEFAULT_CONFIG,
    ...(fallbackCfg && typeof fallbackCfg === 'object' ? fallbackCfg : {}),
    ...(rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings) ? rawSettings : {}),
  });
  const out = {};
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (key === 'lang' || key === 'homeMode' || key === 'ripple' || key === 'composer' || key === 'promptStyle' || key === 'sidebar' || key === 'pollIntervalMs') continue;
    const val = merged[key];
    if (val !== undefined && validateConfigEntry(key, val)) out[key] = val;
  }
  return out;
}

function formatExportFileName(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const suffix = crypto.randomBytes(2).toString('hex');
  return `agy-prism-studio-config-${stamp}-${suffix}.json`;
}

export function exportSanitizedConfigFile({
  baseDir = '',
  version = '1.0.9-beta.2',
  rawSettings = null,
  fallbackCfg = null,
  downloadsDir = '',
  isTestRuntime = false,
} = {}) {
  const settings = sanitizeExportSettings(rawSettings, fallbackCfg);
  const exportedAt = new Date().toISOString();
  const payload = {
    schema: 'agy-prism-studio-config-v1',
    version: String(version || '1.0.9-beta.2'),
    exportedAt,
    settings,
  };
  const body = JSON.stringify(payload, null, 2) + '\n';
  const fileName = formatExportFileName();

  const tryAtomicExport = (dirPath, rootCheckDir, ensureDir) => {
    const resolvedDir = path.resolve(dirPath);
    assertNoAncestorSymlink(resolvedDir);
    if (rootCheckDir) {
      assertNotSymlinkSync(path.resolve(rootCheckDir), 'export root directory');
    }
    assertNotSymlinkSync(resolvedDir, 'export directory');
    if (!fs.existsSync(resolvedDir)) {
      if (!ensureDir) throw new Error(`Export directory does not exist: ${resolvedDir}`);
      fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 });
    }
    const dirStat = assertNotSymlinkSync(resolvedDir, 'export directory');
    if (!dirStat || !dirStat.isDirectory()) {
      throw new Error(`Export target is not a directory: ${resolvedDir}`);
    }
    if (rootCheckDir && hasSymlinkSegment(path.resolve(rootCheckDir), resolvedDir)) {
      throw new Error(`Refusing symbolic link segment in export directory: ${resolvedDir}`);
    }
    const outPath = path.join(resolvedDir, fileName);
    assertNotSymlinkSync(outPath, 'export file');
    writeFileAtomicSync(outPath, body, { mode: 0o600 });
    return { exportedPath: outPath, exportedDir: resolvedDir };
  };

  const candidates = [];
  if (typeof downloadsDir === 'string' && downloadsDir.trim()) {
    candidates.push({ dir: downloadsDir.trim(), root: null, ensureDir: false });
  } else if (!isTestRuntime) {
    const home = os.homedir();
    if (home) candidates.push({ dir: path.join(home, 'Downloads'), root: home, ensureDir: false });
  }
  if (typeof baseDir === 'string' && baseDir.trim()) {
    const resolvedBase = path.resolve(baseDir.trim());
    candidates.push({ dir: path.join(resolvedBase, 'backups', 'exports'), root: resolvedBase, ensureDir: true });
  }

  let lastErr = null;
  for (const c of candidates) {
    try {
      if (baseDir && c.root === path.resolve(baseDir)) {
        assertNotSymlinkSync(path.join(c.root, 'backups'), 'backups directory');
      }
      const written = tryAtomicExport(c.dir, c.root, c.ensureDir);
      return {
        ok: true,
        action: 'export-config',
        exportedPath: written.exportedPath,
        exportedDir: written.exportedDir,
        fileName,
        exportedAt,
        version: payload.version,
        settings,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  return {
    ok: false,
    action: 'export-config',
    code: 'config_write_failed',
    error: lastErr?.message || 'config_export_write_failed',
  };
}
