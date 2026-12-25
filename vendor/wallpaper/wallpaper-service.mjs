// AGY Prism Studio — Channel 7 Local Static/Dynamic Wallpaper Service (Zero-Dependency Node ESM)
// - Persists config atomically (0o600, symlink-safe) to ~/.gemini/config/agy-prism-studio-wallpaper.json
// - Enforces strict path security (realpathSync, no UNC/device paths, no sensitive dirs, extension + magic bytes)
// - Lazily runs an isolated 127.0.0.1:0 read-only HTTP media server with 256-bit random token & HTTP 206 Range streaming
// - Supports <= 8 MB static image Blob fallback (get-media-blob) and parameterized native OS file picker (pick-media)

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { resolveWindowsWatcherExePath } from '../../src/security/win-picker.mjs';
import { atomicWriteFileExclusiveSync } from '../../src/security/net-guard.mjs';

export const WALLPAPER_CONFIG_FILENAME = 'agy-prism-studio-wallpaper.json';
const LEGACY_WALLPAPER_CONFIG_FILENAME = 'obsidian-prism-wallpaper.json';
export const MAX_BLOB_FALLBACK_BYTES = 8 * 1024 * 1024; // 8 MiB
export const MAX_IMAGE_FILE_BYTES = 64 * 1024 * 1024; // 64 MiB
export const MAX_VIDEO_FILE_BYTES = 512 * 1024 * 1024; // 512 MiB
const MAX_CONFIG_FILE_BYTES = 64 * 1024;

export const DEFAULT_WALLPAPER_CONFIG = Object.freeze({
  version: 1,
  enabled: false,
  mediaPath: '',
  mediaType: '',
  opacity: 0.28,
  blurPx: 4,
  dimOverlay: 0.45,
  convOverlay: null,
  fit: 'cover',
  pauseOnBlur: true,
});

export const ALLOWED_MEDIA_EXTENSIONS = Object.freeze({
  '.jpg': Object.freeze({ mediaType: 'image', mimeType: 'image/jpeg' }),
  '.jpeg': Object.freeze({ mediaType: 'image', mimeType: 'image/jpeg' }),
  '.png': Object.freeze({ mediaType: 'image', mimeType: 'image/png' }),
  '.webp': Object.freeze({ mediaType: 'image', mimeType: 'image/webp' }),
  '.gif': Object.freeze({ mediaType: 'image', mimeType: 'image/gif' }),
  '.avif': Object.freeze({ mediaType: 'image', mimeType: 'image/avif' }),
  '.mp4': Object.freeze({ mediaType: 'video', mimeType: 'video/mp4' }),
  '.webm': Object.freeze({ mediaType: 'video', mimeType: 'video/webm' }),
});

const BLOCKED_DIR_SEGMENTS = new Set([
  '.ssh',
  '.aws',
  '.azure',
  '.kube',
  '.gnupg',
  '.gpg',
  '.docker',
  '.gemini',
  '.antigravity',
  '.claude',
  '.codex',
  '.cursor',
  '.vscode-server',
  'keychains',
  '1password',
  'bitwarden',
]);

const BLOCKED_SUBPATHS = [
  '/.config/gcloud',
  '/.config/gh',
  '/.config/op',
  '/.config/aws',
  '/.config/antigravity',
  '/.config/code',
  '/appdata/roaming/gnupg',
  '/appdata/roaming/microsoft/protect',
  '/appdata/roaming/microsoft/credentials',
  '/appdata/local/microsoft/credentials',
  '/appdata/roaming/antigravity',
  '/appdata/local/antigravity',
  '/library/keychains',
  '/library/application support/antigravity',
];

// Hard redline: never modify core user data dirs
const REDLINE_DIR_SEGMENTS = new Set([
  'conversations_archive',
  'prism-knowledge-space',
  'antigravity-spark',
]);

const WIN_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]+:/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const ALLOWED_ORIGIN_RE =
  /^(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?|(?:vscode-file|app|chrome-extension):\/\/[a-z0-9._-]+)$/i;

const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'avc1',
  'mp41',
  'mp42',
  'M4V ',
  'M4A ',
  'f4v ',
  'qt  ',
  'dash',
  'msdh',
  'msix',
  'av01',
  'hev1',
  'hvc1',
  '3gp4',
  '3gp5',
  '3gp6',
]);

const AVIF_BRANDS = new Set(['avif', 'avis']);

const WIN_WALLPAPER_FILE_FILTER =
  'Wallpapers (*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm)|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm|Images (*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif)|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif|Videos (*.mp4;*.webm)|*.mp4;*.webm';

// Unfiltered choose file so .webm (no native macOS LaunchServices UTI) stays selectable; strict extension + magic-byte checks enforce ALLOWED_MEDIA_EXTENSIONS after selection.
const MAC_PICK_MEDIA_SCRIPT =
  'POSIX path of (choose file with prompt "Select Wallpaper (JPG, PNG, WebP, GIF, AVIF, MP4, WebM)")';

function clampNumber(val, min, max, fallback, decimals = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, n));
  if (decimals <= 0) return Math.round(clamped);
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

function normalizeConvOverlay(val, fallback = null) {
  if (val === null || val === '') return null;
  if (val === undefined) return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? clampNumber(n, 0, 1, fallback, 2) : fallback;
}

function stripTrailingSlashes(str) {
  let s = String(str || '');
  while (s.endsWith('/')) s = s.slice(0, -1);
  return s;
}
function stripExtendedWinPrefix(p) { const s = String(p || ''); return /^\\\\\?\\[a-zA-Z]:\\/.test(s) ? s.slice(4) : s; }
function realpathNativeCleanSync(targetPath) {
  const fn = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native : fs.realpathSync;
  return stripExtendedWinPrefix(fn(targetPath));
}
function isWindowsShortNameSegment(seg) {
  const idx = seg.lastIndexOf('~');
  if (idx < 0 || idx === seg.length - 1) return false;
  for (let i = idx + 1; i < seg.length; i++) { const c = seg.charCodeAt(i); if (c < 48 || c > 57) return false; }
  return true;
}
function hasWindowsShortNameSegment(candidatePath) {
  const s = String(candidatePath || '');
  if (process.platform !== 'win32' && !/^[a-zA-Z]:[\\/]/.test(s)) return false;
  return normalizePosixLower(s).split('/').some((seg) => seg && isWindowsShortNameSegment(seg));
}
function hasRedlineSegment(targetPath) {
  return path.resolve(targetPath).split(/[\\/]+/).some((seg) => seg && REDLINE_DIR_SEGMENTS.has(seg.toLowerCase()));
}
function normalizeCmpPath(p) { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; }
function isWithinOrEqualDir(targetPath, rootDir) {
  if (!targetPath || !rootDir) return false;
  const t = normalizeCmpPath(targetPath), r = normalizeCmpPath(rootDir);
  return t === r || t.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}
function isAllowedDarwinSystemSymlink(cur, resolved, st) {
  if (process.platform === 'win32' || cur === resolved || !st || st.uid !== 0) return false;
  const norm = stripTrailingSlashes(cur.replace(/\\/g, '/'));
  return norm === '/var' || norm === '/tmp' || norm === '/etc';
}
export function hasSymlinkInChain(targetPath, stopRoot = '') {
  const resolved = path.resolve(targetPath), stop = stopRoot ? normalizeCmpPath(stopRoot) : '';
  for (let depth = 0, cur = resolved; depth < 64; depth++) {
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink() && !isAllowedDarwinSystemSymlink(cur, resolved, st) && !isTrustedWinGeminiJunctionPath(cur)) return true;
    } catch (err) { if (err && err.code !== 'ENOENT') return true; }
    if (stop && normalizeCmpPath(cur) === stop) break;
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return false;
}
function isSystemOrBlockedSubpath(candidatePath, opts = {}) {
  const norm = normalizePosixLower(candidatePath).replace(/\/+/g, '/');
  if (!norm) return true;
  if (/^[a-z]:\/(?:windows|programdata|system volume information|\$recycle\.bin)(?:\/|$)/.test(norm)) return true;
  if (/^\/(?:etc|proc|sys|dev|boot|root|sbin|usr\/sbin|var\/run|run|private\/etc|private\/var\/db|system\/library)(?:\/|$)/.test(norm)) return true;
  if (/^[a-z]:\/(?:etc|proc|sys|dev|boot|root)(?:\/|$)/.test(norm)) return true;
  for (const envVar of [process.env.SystemRoot, process.env.WINDIR]) {
    if (!envVar) continue;
    const envNorm = stripTrailingSlashes(normalizePosixLower(envVar));
    if (envNorm && (norm === envNorm || norm.startsWith(`${envNorm}/`))) return true;
  }
  if (Array.isArray(opts.extraBlockedDirs)) {
    for (const dir of opts.extraBlockedDirs) {
      if (typeof dir !== 'string' || !dir.trim()) continue;
      const dNorm = stripTrailingSlashes(normalizePosixLower(path.resolve(dir)));
      if (dNorm && (norm === dNorm || norm.startsWith(`${dNorm}/`))) return true;
    }
  }
  const lastSlash = norm.lastIndexOf('/'), paddedDir = `${lastSlash >= 0 ? norm.slice(0, lastSlash) : ''}/`;
  return BLOCKED_SUBPATHS.some((sub) => paddedDir.includes(`${sub}/`));
}

const TRUSTED_WIN_GEMINI_SUBDIRS = new Set(['config', 'antigravity', 'antigravity-cli']);
const isSafeWinRealDir = (real) => Boolean(real && !isUncOrDevicePath(real) && !hasWindowsShortNameSegment(real) && !hasRedlineSegment(real) && !isSystemOrBlockedSubpath(`${real}/placeholder.txt`));
function resolveTrustedWinJunctionTarget(dirPath) {
  if (process.platform !== 'win32') return null;
  try {
    if (!fs.lstatSync(dirPath).isSymbolicLink() || !fs.statSync(dirPath).isDirectory()) return null;
    const real = realpathNativeCleanSync(dirPath);
    return isSafeWinRealDir(real) ? real : null;
  } catch { return null; }
}
const resolveTrustedGeminiRoot = (homeDir = os.homedir()) => { const r = path.join(path.resolve(homeDir), '.gemini'); return resolveTrustedWinJunctionTarget(r) || r; };
function isTrustedWinGeminiJunctionPath(targetPath, homeDir = os.homedir()) {
  if (process.platform !== 'win32') return false;
  const norm = normalizeCmpPath(targetPath), root = path.join(path.resolve(homeDir), '.gemini');
  return [root, ...[...TRUSTED_WIN_GEMINI_SUBDIRS].map((s) => path.join(root, s))].some((c) => norm === normalizeCmpPath(c) && Boolean(resolveTrustedWinJunctionTarget(c)));
}
function canonicalizeTrustedGeminiPath(targetPath, homeDir = os.homedir()) {
  const resolved = path.resolve(targetPath);
  if (process.platform !== 'win32') return { effectivePath: resolved, effectiveRoot: '' };
  const root = path.join(path.resolve(homeDir), '.gemini');
  const pairs = [...[...TRUSTED_WIN_GEMINI_SUBDIRS].map((s) => [path.join(root, s), () => resolveTrustedGeminiSubdir(s, homeDir)]), [root, () => resolveTrustedGeminiRoot(homeDir)]];
  for (const [rawBase, getReal] of pairs) {
    if (!isWithinOrEqualDir(resolved, rawBase)) continue;
    const realBase = getReal();
    if (normalizeCmpPath(realBase) === normalizeCmpPath(rawBase)) continue;
    const rel = path.relative(rawBase, resolved);
    return { effectivePath: rel ? path.join(realBase, rel) : realBase, effectiveRoot: realBase };
  }
  return { effectivePath: resolved, effectiveRoot: '' };
}
export function resolveTrustedGeminiSubdir(subdir, homeDir = os.homedir()) {
  const rawRoot = path.join(path.resolve(homeDir), '.gemini'), base = path.join(rawRoot, subdir);
  if (process.platform !== 'win32' || !TRUSTED_WIN_GEMINI_SUBDIRS.has(subdir)) return base;
  const direct = resolveTrustedWinJunctionTarget(base);
  if (direct) return direct;
  const trustedRoot = resolveTrustedGeminiRoot(homeDir), candidate = path.join(trustedRoot, subdir);
  if (normalizeCmpPath(trustedRoot) === normalizeCmpPath(rawRoot)) return base;
  try {
    const lst = fs.lstatSync(candidate);
    if (lst.isSymbolicLink()) return resolveTrustedWinJunctionTarget(candidate) || base;
    if (!lst.isDirectory()) return base;
    const real = realpathNativeCleanSync(candidate);
    return isSafeWinRealDir(real) ? real : base;
  } catch (err) { return err?.code === 'ENOENT' ? candidate : base; }
}
export function collectAllowedConfigRoots(homeDir = os.homedir()) {
  const h = path.resolve(homeDir);
  const baseRoots = [resolveTrustedGeminiRoot(h), path.join(h, '.gemini'), resolveTrustedGeminiSubdir('config', h), resolveTrustedGeminiSubdir('antigravity', h), resolveTrustedGeminiSubdir('antigravity-cli', h), os.tmpdir()].filter(Boolean);
  const allRoots = [], realRoots = [], seenAll = new Set(), seenReal = new Set();
  for (const root of baseRoots) {
    const resolved = path.resolve(root), key = normalizeCmpPath(resolved);
    if (!seenAll.has(key)) { seenAll.add(key); allRoots.push(resolved); }
    try {
      const real = realpathNativeCleanSync(resolved), rKey = normalizeCmpPath(real);
      if (!seenAll.has(rKey)) { seenAll.add(rKey); allRoots.push(real); }
      if (!seenReal.has(rKey)) { seenReal.add(rKey); realRoots.push(real); }
    } catch { if (!seenReal.has(key)) { seenReal.add(key); realRoots.push(resolved); } }
  }
  return { allRoots, realRoots };
}

function resolveSafeConfigPathOverride(rawCandidate) {
  if (typeof rawCandidate !== 'string') return null;
  const trimmed = rawCandidate.trim();
  if (!trimmed || trimmed.length > 4096 || CONTROL_CHAR_RE.test(trimmed) || URL_SCHEME_RE.test(trimmed) || isUncOrDevicePath(trimmed)) return null;
  const expanded = expandLeadingTilde(trimmed);
  if (isUncOrDevicePath(expanded)) return null;
  const rawResolved = path.resolve(expanded);
  if (isUncOrDevicePath(rawResolved) || path.basename(rawResolved).toLowerCase() !== WALLPAPER_CONFIG_FILENAME || hasRedlineSegment(rawResolved) || isSystemOrBlockedSubpath(rawResolved)) return null;
  const canon = canonicalizeTrustedGeminiPath(rawResolved), resolved = canon.effectivePath;
  if (isUncOrDevicePath(resolved) || hasRedlineSegment(resolved) || isSystemOrBlockedSubpath(resolved)) return null;
  const parentDir = path.dirname(resolved), { allRoots, realRoots } = collectAllowedConfigRoots();
  const matchedRoot = (canon.effectiveRoot && isWithinOrEqualDir(parentDir, canon.effectiveRoot) ? canon.effectiveRoot : null) || allRoots.find((root) => isWithinOrEqualDir(parentDir, root));
  if (!matchedRoot) return null;
  const relDir = path.relative(matchedRoot, parentDir);
  if (relDir) {
    for (const seg of relDir.split(/[\\/]+/).filter(Boolean)) {
      const low = seg.toLowerCase();
      if (low === '..' || BLOCKED_DIR_SEGMENTS.has(low) || REDLINE_DIR_SEGMENTS.has(low)) return null;
      if ((process.platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(resolved)) && isWindowsShortNameSegment(low)) return null;
    }
  }
  if (hasSymlinkInChain(resolved, matchedRoot)) return null;
  let existingCur = parentDir, realExisting = '';
  for (let depth = 0; depth < 64; depth++) {
    try { fs.lstatSync(existingCur); realExisting = realpathNativeCleanSync(existingCur); break; }
    catch (err) {
      if (!err || err.code !== 'ENOENT') return null;
      if (normalizeCmpPath(existingCur) === normalizeCmpPath(matchedRoot)) break;
      const up = path.dirname(existingCur);
      if (!up || up === existingCur) break;
      existingCur = up;
    }
  }
  if (realExisting) {
    if (isUncOrDevicePath(realExisting) || hasWindowsShortNameSegment(realExisting) || hasRedlineSegment(realExisting) || isSystemOrBlockedSubpath(path.join(realExisting, WALLPAPER_CONFIG_FILENAME))) return null;
    if (!realRoots.some((root) => isWithinOrEqualDir(realExisting, root))) return null;
  }
  return resolved;
}
export function resolveWallpaperConfigPath(opts = {}) {
  const defaultPath = path.join(resolveTrustedGeminiSubdir('config'), WALLPAPER_CONFIG_FILENAME);
  if (opts && typeof opts.configPath === 'string' && opts.configPath.trim()) {
    const trimmed = opts.configPath.trim();
    if (!CONTROL_CHAR_RE.test(trimmed) && !URL_SCHEME_RE.test(trimmed) && !isUncOrDevicePath(trimmed)) {
      const rawResolved = path.resolve(expandLeadingTilde(trimmed));
      if (!isUncOrDevicePath(rawResolved) && !hasRedlineSegment(rawResolved)) {
        const resolved = canonicalizeTrustedGeminiPath(rawResolved).effectivePath;
        if (!isUncOrDevicePath(resolved) && !hasRedlineSegment(resolved)) return resolved;
      }
    }
    return defaultPath;
  }
  const envPath = String(process.env.PRISM_WALLPAPER_CONFIG_PATH || '').trim();
  return (envPath && resolveSafeConfigPathOverride(envPath)) || defaultPath;
}
function isSymlinkPathSync(targetPath) { try { return fs.lstatSync(targetPath).isSymbolicLink(); } catch { return false; } }
function isUncOrDevicePath(rawStr) {
  const s = String(rawStr || '');
  if (!s) return false;
  if (s.startsWith('\\\\') || s.startsWith('//') || /^[\\/]{2}[?.][\\/]/.test(s)) return true;
  return s.split(/[\\/]+/).some((part) => part && WIN_RESERVED_DEVICE_RE.test(part.split('.')[0]));
}
function normalizePosixLower(p) { return String(p || '').replace(/\\/g, '/').toLowerCase(); }
function isSensitiveSystemOrCredentialPath(candidatePath, opts = {}) {
  const norm = normalizePosixLower(candidatePath).replace(/\/+/g, '/');
  if (!norm || isSystemOrBlockedSubpath(candidatePath, opts)) return true;
  const lastSlash = norm.lastIndexOf('/');
  return (lastSlash >= 0 ? norm.slice(0, lastSlash) : '').split('/').some((seg) => seg && BLOCKED_DIR_SEGMENTS.has(seg));
}
export function verifyMediaMagicBytes(ext, headerBuf, bytesRead = headerBuf?.length || 0) {
  if (!Buffer.isBuffer(headerBuf) || bytesRead < 4) return false;
  const e = String(ext || '').toLowerCase();
  if (e === '.jpg' || e === '.jpeg') return bytesRead >= 3 && headerBuf[0] === 0xff && headerBuf[1] === 0xd8 && headerBuf[2] === 0xff;
  if (e === '.png') return bytesRead >= 8 && headerBuf[0] === 0x89 && headerBuf[1] === 0x50 && headerBuf[2] === 0x4e && headerBuf[3] === 0x47 && headerBuf[4] === 0x0d && headerBuf[5] === 0x0a && headerBuf[6] === 0x1a && headerBuf[7] === 0x0a;
  if (e === '.gif') { if (bytesRead < 6) return false; const sig = headerBuf.subarray(0, 6).toString('ascii'); return sig === 'GIF87a' || sig === 'GIF89a'; }
  if (e === '.webp') return bytesRead >= 12 && headerBuf.subarray(0, 4).toString('ascii') === 'RIFF' && headerBuf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (e === '.webm') return bytesRead >= 4 && headerBuf[0] === 0x1a && headerBuf[1] === 0x45 && headerBuf[2] === 0xdf && headerBuf[3] === 0xa3;
  if (e === '.avif' || e === '.mp4') {
    if (bytesRead < 12 || headerBuf.subarray(4, 8).toString('ascii') !== 'ftyp') return false;
    const boxSize = headerBuf.readUInt32BE(0);
    if (boxSize === 1 || (boxSize >= 2 && boxSize < 16)) return false;
    const limit = boxSize === 0 ? bytesRead : Math.min(bytesRead, boxSize), major = headerBuf.subarray(8, 12).toString('ascii'), compat = [];
    for (let off = 16; off + 4 <= limit; off += 4) compat.push(headerBuf.subarray(off, off + 4).toString('ascii'));
    if (e === '.avif') return AVIF_BRANDS.has(major) || compat.some((b) => AVIF_BRANDS.has(b));
    if (AVIF_BRANDS.has(major) && !compat.some((b) => MP4_BRANDS.has(b))) return false;
    return MP4_BRANDS.has(major) || compat.some((b) => MP4_BRANDS.has(b));
  }
  return false;
}

function expandLeadingTilde(rawPath) {
  if (rawPath === '~') return os.homedir();
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(os.homedir(), rawPath.slice(2));
  }
  return rawPath;
}

export function validateWallpaperMediaPath(rawPath, opts = {}) {
  if (typeof rawPath !== 'string') {
    return { ok: false, code: 'invalid-path', error: 'Media path must be a non-empty string' };
  }
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 4096) {
    return { ok: false, code: 'invalid-path', error: 'Media path is empty or too long' };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, code: 'invalid-path', error: 'Media path contains illegal control characters' };
  }
  if (URL_SCHEME_RE.test(trimmed)) {
    return { ok: false, code: 'invalid-scheme', error: 'Only local file paths are allowed' };
  }
  if (isUncOrDevicePath(trimmed)) {
    return { ok: false, code: 'blocked-unc-or-device', error: 'UNC and NT device paths are not allowed' };
  }

  const expanded = expandLeadingTilde(trimmed);
  if (isUncOrDevicePath(expanded)) {
    return { ok: false, code: 'blocked-unc-or-device', error: 'UNC and NT device paths are not allowed' };
  }

  const rawExt = path.extname(expanded).toLowerCase();
  const rawSpec = Object.prototype.hasOwnProperty.call(ALLOWED_MEDIA_EXTENSIONS, rawExt)
    ? ALLOWED_MEDIA_EXTENSIONS[rawExt]
    : null;
  if (!rawSpec) {
    return {
      ok: false,
      code: 'unsupported-extension',
      error: `Unsupported wallpaper extension: ${rawExt || '(none)'}`,
    };
  }

  // Block sensitive dirs before fs access
  if (isSensitiveSystemOrCredentialPath(trimmed, opts) || isSensitiveSystemOrCredentialPath(expanded, opts)) {
    return {
      ok: false,
      code: 'blocked-sensitive-path',
      error: 'Access to sensitive system or credential directories is forbidden',
    };
  }

  const resolved = path.resolve(expanded);
  if (isUncOrDevicePath(resolved)) {
    return { ok: false, code: 'blocked-unc-or-device', error: 'UNC and NT device paths are not allowed' };
  }
  if (isSensitiveSystemOrCredentialPath(resolved, opts)) {
    return {
      ok: false,
      code: 'blocked-sensitive-path',
      error: 'Access to sensitive system or credential directories is forbidden',
    };
  }

  let lstat;
  try {
    lstat = fs.lstatSync(resolved);
  } catch (err) {
    const code = err && err.code === 'ENOENT' ? 'file-not-found' : 'file-unreadable';
    return { ok: false, code, error: `Wallpaper file not accessible: ${code}` };
  }

  if (lstat.isSymbolicLink()) {
    return { ok: false, code: 'symlink-not-allowed', error: 'Symbolic link wallpaper files are not allowed' };
  }
  if (!lstat.isFile()) {
    return { ok: false, code: 'not-a-regular-file', error: 'Wallpaper path must point to a regular file' };
  }

  let realPath;
  try {
    realPath = realpathNativeCleanSync(resolved);
  } catch {
    return { ok: false, code: 'file-unreadable', error: 'Failed to resolve canonical wallpaper path' };
  }

  if (isUncOrDevicePath(realPath)) {
    return { ok: false, code: 'blocked-unc-or-device', error: 'Resolved path points to UNC or device path' };
  }
  if (hasWindowsShortNameSegment(realPath)) {
    return {
      ok: false,
      code: 'blocked-sensitive-path',
      error: 'Unexpanded Windows 8.3 short path segment is not allowed',
    };
  }
  if (isSensitiveSystemOrCredentialPath(realPath, opts)) {
    return {
      ok: false,
      code: 'blocked-sensitive-path',
      error: 'Resolved path escapes into a sensitive system or credential directory',
    };
  }

  const realExt = path.extname(realPath).toLowerCase();
  const realSpec = Object.prototype.hasOwnProperty.call(ALLOWED_MEDIA_EXTENSIONS, realExt)
    ? ALLOWED_MEDIA_EXTENSIONS[realExt]
    : null;
  if (!realSpec || realExt !== rawExt) {
    return { ok: false, code: 'unsupported-extension', error: 'Canonical file extension does not match allowlist' };
  }

  const maxImageBytes =
    Number.isFinite(Number(opts.maxImageBytes)) && Number(opts.maxImageBytes) > 0
      ? Number(opts.maxImageBytes)
      : MAX_IMAGE_FILE_BYTES;
  const maxVideoBytes =
    Number.isFinite(Number(opts.maxVideoBytes)) && Number(opts.maxVideoBytes) > 0
      ? Number(opts.maxVideoBytes)
      : MAX_VIDEO_FILE_BYTES;
  const maxBytes = realSpec.mediaType === 'video' ? maxVideoBytes : maxImageBytes;

  // Single-fd fstat + 64-byte magic check (no TOCTOU window)
  const header = Buffer.alloc(64);
  let bytesRead = 0;
  let stat = null;
  let fd = null;
  try {
    fd = fs.openSync(realPath, 'r');
    stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      return { ok: false, code: 'not-a-regular-file', error: 'Canonical wallpaper target is not a regular file' };
    }
    if (stat.size <= 0) {
      return { ok: false, code: 'empty-file', error: 'Wallpaper file is empty' };
    }
    if (stat.size > maxBytes) {
      return { ok: false, code: 'file-too-large', error: `Wallpaper file exceeds max allowed size (${maxBytes} bytes)` };
    }
    bytesRead = fs.readSync(fd, header, 0, header.length, 0);
  } catch {
    return { ok: false, code: 'file-unreadable', error: 'Failed to read wallpaper file header' };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }

  if (!verifyMediaMagicBytes(realExt, header, bytesRead)) {
    return {
      ok: false,
      code: 'invalid-magic-bytes',
      error: `File signature does not match declared ${realExt} media format`,
    };
  }

  return {
    ok: true,
    realPath,
    ext: realExt,
    mediaType: realSpec.mediaType,
    mimeType: realSpec.mimeType,
    size: stat.size,
  };
}

function sanitizeStoredConfig(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const fit = src.fit === 'contain' ? 'contain' : 'cover';
  const mediaPath = typeof src.mediaPath === 'string' ? src.mediaPath.trim() : '';
  const mediaType =
    mediaPath && (src.mediaType === 'image' || src.mediaType === 'video') ? src.mediaType : '';
  return {
    version: 1,
    enabled: Boolean(src.enabled),
    mediaPath,
    mediaType,
    opacity: clampNumber(src.opacity, 0.05, 0.85, DEFAULT_WALLPAPER_CONFIG.opacity, 2),
    blurPx: clampNumber(src.blurPx, 0, 24, DEFAULT_WALLPAPER_CONFIG.blurPx, 0),
    dimOverlay: clampNumber(src.dimOverlay, 0, 0.85, DEFAULT_WALLPAPER_CONFIG.dimOverlay, 2),
    convOverlay: normalizeConvOverlay(src.convOverlay, null),
    fit,
    pauseOnBlur: src.pauseOnBlur === undefined ? true : Boolean(src.pauseOnBlur),
  };
}

function migrateLegacyWallpaperConfigSync(resolved) {
  try {
    if (path.basename(resolved).toLowerCase() !== WALLPAPER_CONFIG_FILENAME) return;
    try { fs.lstatSync(resolved); return; } catch (e) { if (e?.code !== 'ENOENT') return; }
    const dir = path.dirname(resolved);
    const legacy = path.join(dir, LEGACY_WALLPAPER_CONFIG_FILENAME);
    if (legacy === resolved || isSymlinkPathSync(dir) || isSymlinkPathSync(legacy)) return;
    const lst = fs.lstatSync(legacy);
    if (!lst.isFile() || lst.isSymbolicLink() || lst.size > MAX_CONFIG_FILE_BYTES) return;
    writeConfigFileAtomicSync(resolved, sanitizeStoredConfig(JSON.parse(fs.readFileSync(legacy, 'utf8'))));
  } catch {}
}

function readConfigFileSync(configPath) {
  try {
    const resolved = path.resolve(configPath), dir = path.dirname(resolved);
    if (isSymlinkPathSync(dir) || isSymlinkPathSync(resolved)) return { ...DEFAULT_WALLPAPER_CONFIG };
    migrateLegacyWallpaperConfigSync(resolved);
    const lst = fs.lstatSync(resolved);
    if (!lst.isFile() || lst.isSymbolicLink() || lst.size > MAX_CONFIG_FILE_BYTES) return { ...DEFAULT_WALLPAPER_CONFIG };
    return sanitizeStoredConfig(JSON.parse(fs.readFileSync(resolved, 'utf8')));
  } catch { return { ...DEFAULT_WALLPAPER_CONFIG }; }
}
export function writeConfigFileAtomicSync(configPath, cfg, fsImpl = fs) {
  const canon = canonicalizeTrustedGeminiPath(path.resolve(configPath)), resolved = canon.effectivePath;
  if (isUncOrDevicePath(resolved)) throw new Error(`Refusing UNC or device wallpaper config path: ${resolved}`);
  if (hasRedlineSegment(resolved)) throw new Error(`Refusing protected user data directory for wallpaper config: ${resolved}`);
  const dir = path.dirname(resolved), { allRoots } = collectAllowedConfigRoots();
  const matchedRoot = (canon.effectiveRoot && isWithinOrEqualDir(dir, canon.effectiveRoot) ? canon.effectiveRoot : '') || allRoots.find((root) => isWithinOrEqualDir(dir, root)) || '';
  if (isSymlinkPathSync(dir) || isSymlinkPathSync(resolved) || hasSymlinkInChain(resolved, matchedRoot)) throw new Error(`Refusing symbolic link wallpaper config path: ${resolved}`);
  fsImpl.mkdirSync(dir, { recursive: true });
  if (isSymlinkPathSync(dir) || isSymlinkPathSync(resolved) || hasSymlinkInChain(resolved, matchedRoot)) throw new Error(`Refusing symbolic link wallpaper config path: ${resolved}`);
  atomicWriteFileExclusiveSync(resolved, JSON.stringify(sanitizeStoredConfig(cfg), null, 2) + '\n', 0o600);
  try { fsImpl.chmodSync(resolved, 0o600); } catch {}
}

function timingSafeStrEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function parseSingleByteRange(rangeHeader, fileSize) {
  if (typeof rangeHeader !== 'string') return null;
  const trimmed = rangeHeader.trim();
  const m = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!m) return { invalid: true };
  const [, rawStart, rawEnd] = m;
  if (rawStart === '' && rawEnd === '') return { invalid: true };

  let start;
  let end;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? fileSize - 1 : Number(rawEnd);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return { invalid: true };
    if (start < 0 || start >= fileSize) return { invalid: true };
    if (end < start) return { invalid: true };
    if (end >= fileSize) end = fileSize - 1;
  }
  return { invalid: false, start, end };
}

function execFilePromise(file, args, options, execImpl = execFile, onSpawn = null) {
  return new Promise((resolve, reject) => {
    let child = null;
    let settled = false;
    const done = (err, stdout, stderr) => {
      if (settled) return;
      settled = true;
      if (typeof onSpawn === 'function') {
        try {
          onSpawn(null, child);
        } catch {}
      }
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    };
    try {
      child = execImpl(file, args, options, done);
    } catch (err) {
      done(err, '', '');
      return;
    }
    if (!settled && child && typeof onSpawn === 'function') {
      try {
        onSpawn(child, null);
      } catch {}
    }
  });
}

export function createWallpaperService(opts = {}) {
  const configPath = resolveWallpaperConfigPath(opts);
  const platform = opts.platform || process.platform;
  const execFileImpl = typeof opts.execFileImpl === 'function' ? opts.execFileImpl : execFile;
  const fsPromisesImpl = opts.fsPromises || fs.promises;
  const validateOpts = {
    ...(opts.extraBlockedDirs ? { extraBlockedDirs: opts.extraBlockedDirs } : {}),
    ...(Number.isFinite(Number(opts.maxImageBytes)) && Number(opts.maxImageBytes) > 0
      ? { maxImageBytes: Number(opts.maxImageBytes) }
      : {}),
    ...(Number.isFinite(Number(opts.maxVideoBytes)) && Number(opts.maxVideoBytes) > 0
      ? { maxVideoBytes: Number(opts.maxVideoBytes) }
      : {}),
  };

  let config = readConfigFileSync(configPath);
  const isVi = (p) => /^vi(?:\b|-)/i.test(String(p?.lang || opts.lang || process.env.AG_PRISM_LANG || ''));
  let activeMedia = null; // { realPath, ext, mediaType, mimeType, size }
  let mediaError = '';
  let token = '';
  let rev = 0;
  let server = null;
  let serverPort = 0;
  let serverStartingPromise = null;
  let pickInFlightPromise = null;
  let activePickerChild = null;
  let blobInFlight = null; // { key, rev, promise }
  let disposed = false;
  const activeSockets = new Set();

  // Validate existing mediaPath on init (keep HTTP server lazy)
  if (config.mediaPath) {
    const check = validateWallpaperMediaPath(config.mediaPath, validateOpts);
    if (check.ok) {
      activeMedia = check;
      config = { ...config, mediaPath: check.realPath, mediaType: check.mediaType };
    } else {
      activeMedia = null;
      mediaError = check.code || 'invalid-media';
    }
  }

  function killActivePickerChild() {
    const ch = activePickerChild;
    activePickerChild = null;
    if (!ch) return;
    try {
      if (typeof ch.kill === 'function' && !ch.killed) {
        ch.kill('SIGTERM');
      }
    } catch {
      try {
        if (typeof ch.kill === 'function') ch.kill();
      } catch {}
    }
  }

  function buildMediaUrl() {
    if (!config.enabled || !activeMedia || !server || !serverPort || !token || rev <= 0) {
      return '';
    }
    return `http://127.0.0.1:${serverPort}/wallpaper/${token}/${rev}`;
  }

  function getConfigSync() {
    return {
      version: 1,
      enabled: Boolean(config.enabled),
      mediaPath: config.mediaPath || '',
      mediaType: activeMedia ? activeMedia.mediaType : config.mediaType || '',
      mediaUrl: buildMediaUrl(),
      opacity: config.opacity,
      blurPx: config.blurPx,
      dimOverlay: config.dimOverlay,
      convOverlay: config.convOverlay ?? null,
      fit: config.fit,
      pauseOnBlur: config.pauseOnBlur,
      rev,
      serverRunning: Boolean(server && serverPort > 0),
      mediaError,
    };
  }

  function isEnabledSync() {
    return Boolean(!disposed && config.enabled && activeMedia && config.mediaPath);
  }

  function stopServerSync() {
    const srv = server;
    server = null;
    serverPort = 0;
    token = '';
    serverStartingPromise = null;
    for (const sock of activeSockets) {
      try {
        sock.destroy();
      } catch {}
    }
    activeSockets.clear();
    if (!srv) return Promise.resolve();
    return new Promise((resolve) => {
      try {
        srv.closeAllConnections?.();
      } catch {}
      try {
        srv.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  function handleHttpRequest(req, res) {
    const method = String(req.method || '').toUpperCase();
    const baseHeaders = {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Accept-Ranges': 'bytes',
    };

    const deny = (code, msg, extra) => {
      res.writeHead(code, { ...baseHeaders, ...(extra || {}), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(msg);
    };
    const rawHost = typeof req.headers?.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
    const expectedHost = serverPort > 0 ? `127.0.0.1:${serverPort}` : '';
    if (!rawHost || !expectedHost || rawHost !== expectedHost) return deny(403, 'Forbidden host');

    // Strict Origin & Sec-Fetch-Site checks (no ACAO:*; allow verified origins & Origin-less media loads)
    const reqOrigin = typeof req.headers?.origin === 'string' ? req.headers.origin.trim() : '';
    if (reqOrigin) {
      if (!ALLOWED_ORIGIN_RE.test(reqOrigin)) return deny(403, 'Forbidden origin');
      baseHeaders['Access-Control-Allow-Origin'] = reqOrigin;
      baseHeaders['Vary'] = 'Origin';
    }
    const fetchSite = typeof req.headers?.['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].trim().toLowerCase() : '';
    if (fetchSite) {
      const fetchDest = typeof req.headers?.['sec-fetch-dest'] === 'string' ? req.headers['sec-fetch-dest'].trim().toLowerCase() : '';
      const allowedSite = fetchSite === 'none' || fetchSite === 'same-origin' || fetchSite === 'same-site' || (fetchSite === 'cross-site' && (Boolean(reqOrigin) || fetchDest === 'video' || fetchDest === 'image'));
      if (!allowedSite) return deny(403, 'Forbidden fetch site');
    }
    if (method !== 'GET' && method !== 'HEAD') return deny(405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    const rawUrl = String(req.url || '');
    if (rawUrl.includes('?') || rawUrl.includes('#') || rawUrl.includes('..') || rawUrl.includes('\\')) return deny(404, 'Not Found');
    const routeMatch = /^\/wallpaper\/([a-f0-9]{1,128})\/(\d{1,12})$/.exec(rawUrl);
    if (!routeMatch) return deny(404, 'Not Found');

    const [, reqToken, reqRev] = routeMatch;
    if (!token || !timingSafeStrEqual(reqToken, token) || reqRev !== String(rev)) return deny(403, 'Forbidden');
    if (!config.enabled || !activeMedia || !activeMedia.realPath) return deny(404, 'No active wallpaper');

    // TOCTOU guard: re-verify realpath, sensitivity, fstat, and magic on opened fd before streaming
    const targetRealPath = activeMedia.realPath;
    const targetExt = activeMedia.ext || path.extname(targetRealPath).toLowerCase();
    const targetMime = activeMedia.mimeType;
    const maxBytes =
      activeMedia.mediaType === 'video'
        ? validateOpts.maxVideoBytes || MAX_VIDEO_FILE_BYTES
        : validateOpts.maxImageBytes || MAX_IMAGE_FILE_BYTES;

    let fd = null;
    let streamOwnsFd = false;
    const closeFdQuietly = () => {
      if (fd !== null && !streamOwnsFd) { const toClose = fd; fd = null; try { fs.closeSync(toClose); } catch {} }
    };

    try {
      const lst = fs.lstatSync(targetRealPath);
      if (lst.isSymbolicLink() || !lst.isFile()) return deny(403, 'Invalid target');
      const isBadReal = (p) => p !== targetRealPath || isUncOrDevicePath(p) || hasWindowsShortNameSegment(p) || isSensitiveSystemOrCredentialPath(p, validateOpts);
      if (isBadReal(realpathNativeCleanSync(targetRealPath))) return deny(403, 'Invalid target');
      fd = fs.openSync(targetRealPath, 'r');
      if (isBadReal(realpathNativeCleanSync(targetRealPath))) return deny(403, 'Invalid target');
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || (lst.ino && stat.ino && (lst.ino !== stat.ino || lst.dev !== stat.dev))) return deny(403, 'Invalid target');
      const fileSize = stat.size;
      if (fileSize <= 0) return deny(404, 'Empty file');
      if (fileSize > maxBytes) return deny(413, 'Payload Too Large');
      const hdr = Buffer.alloc(64);
      if (!verifyMediaMagicBytes(targetExt, hdr, fs.readSync(fd, hdr, 0, hdr.length, 0))) return deny(403, 'Invalid media signature');

      const rangeHeader = req.headers?.range;
      if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
        const parsed = parseSingleByteRange(rangeHeader, fileSize);
        if (!parsed || parsed.invalid) {
          res.writeHead(416, {
            ...baseHeaders,
            'Content-Range': `bytes */${fileSize}`,
            'Content-Type': 'text/plain; charset=utf-8',
          });
          res.end('Range Not Satisfiable');
          return;
        }
        const { start, end } = parsed;
        const chunkLen = end - start + 1;
        res.writeHead(206, {
          ...baseHeaders,
          'Content-Type': targetMime,
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Content-Length': String(chunkLen),
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream('', { fd, autoClose: true, start, end });
        streamOwnsFd = true;
        stream.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(500, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
          }
          res.end();
        });
        res.on('close', () => {
          try {
            stream.destroy();
          } catch {}
        });
        stream.pipe(res);
        return;
      }

      res.writeHead(200, {
        ...baseHeaders,
        'Content-Type': targetMime,
        'Content-Length': String(fileSize),
      });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream('', { fd, autoClose: true, start: 0, end: fileSize - 1 });
      streamOwnsFd = true;
      stream.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(500, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
        }
        res.end();
      });
      res.on('close', () => {
        try {
          stream.destroy();
        } catch {}
      });
      stream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        const statusCode = err && err.code === 'ENOENT' ? 404 : 403;
        res.writeHead(statusCode, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end(err && err.code === 'ENOENT' ? 'Not Found' : 'Invalid target');
    } finally {
      closeFdQuietly();
    }
  }

  async function ensureMediaServer(rotateToken = false) {
    if (disposed) {
      await stopServerSync();
      return false;
    }
    if (!config.enabled || !activeMedia || !activeMedia.realPath) {
      await stopServerSync();
      return false;
    }
    if (rotateToken || !token) {
      token = crypto.randomBytes(32).toString('hex'); // 64-char hex (256-bit)
      rev += 1;
    }
    if (server && serverPort > 0) {
      return true;
    }
    if (serverStartingPromise) {
      return serverStartingPromise;
    }

    serverStartingPromise = new Promise((resolve, reject) => {
      const srv = http.createServer(handleHttpRequest);
      srv.on('connection', (sock) => {
        activeSockets.add(sock);
        sock.on('close', () => activeSockets.delete(sock));
      });
      srv.once('error', (err) => {
        serverStartingPromise = null;
        try {
          srv.close();
        } catch {}
        reject(err);
      });
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (disposed || !config.enabled || !activeMedia) {
          serverStartingPromise = null;
          try {
            srv.close();
          } catch {}
          resolve(false);
          return;
        }
        server = srv;
        serverPort = addr && typeof addr === 'object' ? addr.port : 0;
        serverStartingPromise = null;
        resolve(serverPort > 0);
      });
    });

    try {
      return await serverStartingPromise;
    } catch (err) {
      mediaError = 'server-start-failed';
      return false;
    }
  }

  async function savePatch(patch, { rotateOnPathChange = true } = {}) {
    const src = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const nextCfg = { ...config };
    let nextActive = activeMedia;
    let pathChanged = false;

    if (Object.prototype.hasOwnProperty.call(src, 'opacity')) {
      nextCfg.opacity = clampNumber(src.opacity, 0.05, 0.85, nextCfg.opacity, 2);
    }
    if (Object.prototype.hasOwnProperty.call(src, 'blurPx')) {
      nextCfg.blurPx = clampNumber(src.blurPx, 0, 24, nextCfg.blurPx, 0);
    }
    if (Object.prototype.hasOwnProperty.call(src, 'dimOverlay')) {
      nextCfg.dimOverlay = clampNumber(src.dimOverlay, 0, 0.85, nextCfg.dimOverlay, 2);
    }
    if (Object.prototype.hasOwnProperty.call(src, 'convOverlay')) {
      nextCfg.convOverlay = normalizeConvOverlay(src.convOverlay, nextCfg.convOverlay);
    }
    if (Object.prototype.hasOwnProperty.call(src, 'fit')) {
      nextCfg.fit = src.fit === 'contain' ? 'contain' : 'cover';
    }
    if (Object.prototype.hasOwnProperty.call(src, 'pauseOnBlur')) {
      nextCfg.pauseOnBlur = Boolean(src.pauseOnBlur);
    }
    if (Object.prototype.hasOwnProperty.call(src, 'enabled')) {
      nextCfg.enabled = Boolean(src.enabled);
    }

    if (Object.prototype.hasOwnProperty.call(src, 'mediaPath')) {
      const rawMediaPath = typeof src.mediaPath === 'string' ? src.mediaPath.trim() : '';
      if (!rawMediaPath) {
        nextCfg.mediaPath = '';
        nextCfg.mediaType = '';
        nextActive = null;
        pathChanged = Boolean(config.mediaPath);
      } else {
        const checked = validateWallpaperMediaPath(rawMediaPath, validateOpts);
        if (!checked.ok) {
          return {
            ok: false,
            code: checked.code,
            error: checked.error,
            config: getConfigSync(),
          };
        }
        pathChanged = checked.realPath !== config.mediaPath;
        nextCfg.mediaPath = checked.realPath;
        nextCfg.mediaType = checked.mediaType;
        nextActive = checked;
      }
    } else if (nextCfg.enabled && nextCfg.mediaPath) {
      // Re-verify safety & existence before enabling
      const checked = validateWallpaperMediaPath(nextCfg.mediaPath, validateOpts);
      if (!checked.ok) {
        activeMedia = null;
        mediaError = checked.code;
        await stopServerSync();
        return {
          ok: false,
          code: checked.code,
          error: checked.error,
          config: getConfigSync(),
        };
      }
      nextCfg.mediaPath = checked.realPath;
      nextCfg.mediaType = checked.mediaType;
      nextActive = checked;
    }

    try {
      writeConfigFileAtomicSync(configPath, nextCfg);
    } catch (err) {
      return {
        ok: false,
        code: 'config-write-failed',
        error: String(err?.message || 'Failed to write wallpaper config'),
        config: getConfigSync(),
      };
    }
    config = nextCfg;
    activeMedia = nextActive;
    mediaError = '';

    if (config.enabled && activeMedia) {
      await ensureMediaServer(rotateOnPathChange && pathChanged);
    } else {
      await stopServerSync();
    }

    return {
      ok: true,
      config: getConfigSync(),
      serverRunning: Boolean(server && serverPort > 0),
    };
  }

  async function runPickMediaNative(payload = {}) {
    if (disposed) {
      return { ok: false, code: 'service-disposed', error: isVi(payload) ? "Dịch vụ hình nền đã bị hủy" : 'Wallpaper service is disposed' };
    }
    if (typeof opts.pickMediaImpl === 'function') {
      const custom = await opts.pickMediaImpl(payload);
      if (disposed) {
        return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };
      }
      if (!custom || custom.canceled) {
        return { ok: true, canceled: true, config: getConfigSync() };
      }
      if (custom.manualRequired) {
        return {
          ok: false,
          manualRequired: true,
          code: 'manual-input-required',
          error: 'manual-input-required',
          config: getConfigSync(),
        };
      }
      return finalizePickedPath(custom.path, payload);
    }

    const trackChild = (spawned, finished) => {
      if (spawned) {
        if (disposed) {
          try {
            if (typeof spawned.kill === 'function' && !spawned.killed) spawned.kill('SIGTERM');
          } catch {}
          return;
        }
        activePickerChild = spawned;
      } else if (finished && activePickerChild === finished) {
        activePickerChild = null;
      }
    };

    let pickedRaw = '';
    if (platform === 'win32') {
      const watcherExe = resolveWindowsWatcherExePath(
        Object.prototype.hasOwnProperty.call(opts, 'watcherExePath')
          ? { watcherExePath: opts.watcherExePath }
          : { env: opts.env || process.env, rootDir: opts.rootDir }
      );
      if (!watcherExe) {
        return {
          ok: false,
          manualRequired: true,
          code: 'manual-input-required',
          error: 'manual-input-required',
          config: getConfigSync(),
        };
      }
      try {
        const { stdout } = await execFilePromise(
          watcherExe,
          ['--pick-file', '--title', isVi(payload) ? "Chọn hình nền (Ảnh / Video)" : 'Select Wallpaper (Image / Video)', '--filter', isVi(payload) ? "Hình nền (*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm)|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm|Ảnh (*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif)|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif|Video (*.mp4;*.webm)|*.mp4;*.webm" : WIN_WALLPAPER_FILE_FILTER],
          { encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024 },
          execFileImpl,
          trackChild
        );
        pickedRaw = stdout.trim();
      } catch (err) {
        if (disposed) {
          return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };
        }
        return {
          ok: false,
          code: 'picker-failed',
          error: String(err?.message || (isVi(payload) ? "Hộp thoại chọn tệp thất bại" : 'File dialog failed')),
          config: getConfigSync(),
        };
      }
    } else if (platform === 'darwin') {
      try {
        const { stdout } = await execFilePromise(
          'osascript',
          ['-e', isVi(payload) ? MAC_PICK_MEDIA_SCRIPT.replace('Select Wallpaper', "Chọn hình nền") : MAC_PICK_MEDIA_SCRIPT],
          { encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024 },
          execFileImpl,
          trackChild
        );
        pickedRaw = stdout.trim();
      } catch (err) {
        if (disposed) {
          return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };
        }
        const msg = `${err?.stderr || ''} ${err?.message || ''}`;
        if (/-128\b|user canceled/i.test(msg)) {
          return { ok: true, canceled: true, config: getConfigSync() };
        }
        return {
          ok: false,
          code: 'picker-failed',
          error: String(err?.message || 'File dialog failed'),
          config: getConfigSync(),
        };
      }
    } else {
      return {
        ok: false,
        manualRequired: true,
        code: 'manual-input-required',
        error: 'manual-input-required',
        config: getConfigSync(),
      };
    }

    if (disposed) {
      return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };
    }
    if (!pickedRaw) {
      return { ok: true, canceled: true, config: getConfigSync() };
    }
    return finalizePickedPath(pickedRaw, payload);
  }

  function pickMediaNative(payload = {}) {
    if (disposed) {
      return Promise.resolve({ ok: false, code: 'service-disposed', error: isVi(payload) ? "Dịch vụ hình nền đã bị hủy" : 'Wallpaper service is disposed' });
    }
    // Single-flight picker mutex: share active Promise across concurrent calls
    if (pickInFlightPromise) {
      return pickInFlightPromise;
    }
    const p = runPickMediaNative(payload).finally(() => {
      if (pickInFlightPromise === p) {
        pickInFlightPromise = null;
      }
    });
    pickInFlightPromise = p;
    return p;
  }

  async function finalizePickedPath(pickedRaw, payload = {}) {
    if (disposed) {
      return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };
    }
    const checked = validateWallpaperMediaPath(pickedRaw, validateOpts);
    if (!checked.ok) {
      return {
        ok: false,
        code: checked.code,
        error: checked.error,
        config: getConfigSync(),
      };
    }
    if (payload && payload.apply === false) {
      return {
        ok: true,
        canceled: false,
        path: checked.realPath,
        mediaType: checked.mediaType,
        mimeType: checked.mimeType,
        config: getConfigSync(),
      };
    }
    const enableOnPick = payload?.autoEnable !== false ? true : config.enabled;
    const saved = await savePatch({ mediaPath: checked.realPath, enabled: enableOnPick }, { rotateOnPathChange: true });
    return {
      ...saved,
      canceled: false,
      path: checked.realPath,
      mediaType: checked.mediaType,
      mimeType: checked.mimeType,
    };
  }

  async function readBlobFileAsync(checked, reqRev) {
    let fh = null;
    try {
      const preReal = realpathNativeCleanSync(checked.realPath);
      if (
        preReal !== checked.realPath ||
        isUncOrDevicePath(preReal) ||
        hasWindowsShortNameSegment(preReal) ||
        isSensitiveSystemOrCredentialPath(preReal, validateOpts)
      ) {
        return { ok: false, code: 'blocked-sensitive-path', error: 'Wallpaper file path changed or became unsafe' };
      }

      fh = await fsPromisesImpl.open(checked.realPath, 'r');
      const postReal = realpathNativeCleanSync(checked.realPath);
      if (
        postReal !== checked.realPath ||
        isUncOrDevicePath(postReal) ||
        hasWindowsShortNameSegment(postReal) ||
        isSensitiveSystemOrCredentialPath(postReal, validateOpts)
      ) {
        return { ok: false, code: 'blocked-sensitive-path', error: 'Wallpaper file path changed or became unsafe' };
      }

      const st = await fh.stat();
      if (!st.isFile() || st.size <= 0) {
        return { ok: false, code: 'file-unreadable', error: 'Wallpaper file is empty or not a regular file' };
      }
      if (st.size > MAX_BLOB_FALLBACK_BYTES) {
        return {
          ok: false,
          code: 'blob-size-limit-exceeded',
          maxBytes: MAX_BLOB_FALLBACK_BYTES,
          size: st.size,
          error: `Image exceeds ${MAX_BLOB_FALLBACK_BYTES} bytes Blob fallback limit`,
        };
      }

      const buf = Buffer.allocUnsafe(st.size);
      let totalRead = 0;
      while (totalRead < st.size) {
        const { bytesRead } = await fh.read(buf, totalRead, st.size - totalRead, totalRead);
        if (!bytesRead) break;
        totalRead += bytesRead;
      }
      const outBuf = totalRead === buf.length ? buf : buf.subarray(0, totalRead);
      if (outBuf.length > MAX_BLOB_FALLBACK_BYTES) {
        return {
          ok: false,
          code: 'blob-size-limit-exceeded',
          maxBytes: MAX_BLOB_FALLBACK_BYTES,
          size: outBuf.length,
          error: `Image exceeds ${MAX_BLOB_FALLBACK_BYTES} bytes Blob fallback limit`,
        };
      }
      if (!verifyMediaMagicBytes(checked.ext, outBuf, Math.min(outBuf.length, 64))) {
        return {
          ok: false,
          code: 'invalid-magic-bytes',
          error: `File signature does not match declared ${checked.ext} media format`,
        };
      }
      return {
        ok: true,
        mimeType: checked.mimeType,
        size: outBuf.length,
        base64: outBuf.toString('base64'),
        rev: reqRev,
      };
    } catch {
      return { ok: false, code: 'file-unreadable', error: 'Failed to read wallpaper image' };
    } finally {
      if (fh) {
        try {
          await fh.close();
        } catch {}
      }
    }
  }

  async function getMediaBlob(payload = {}) {
    if (disposed) {
      return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };
    }
    if (!config.enabled) {
      return { ok: false, code: 'wallpaper-disabled', error: 'Wallpaper is disabled' };
    }
    // Restrict reads to the saved wallpaper file only
    if (payload && typeof payload.mediaPath === 'string' && payload.mediaPath.trim() && config.mediaPath) {
      const reqResolved = path.resolve(payload.mediaPath.trim());
      const curResolved = path.resolve(config.mediaPath);
      if (reqResolved !== curResolved) {
        let sameCanonical = false;
        try {
          sameCanonical = realpathNativeCleanSync(reqResolved) === realpathNativeCleanSync(curResolved);
        } catch {}
        if (!sameCanonical) {
          return {
            ok: false,
            code: 'media-path-mismatch',
            error: 'Requested blob path does not match active wallpaper',
          };
        }
      }
    }
    const targetPath = config.mediaPath;
    if (!targetPath) {
      return { ok: false, code: 'no-media-configured', error: 'No wallpaper media configured' };
    }
    const checked = validateWallpaperMediaPath(targetPath, validateOpts);
    if (!checked.ok) {
      return { ok: false, code: checked.code, error: checked.error };
    }
    if (checked.mediaType !== 'image') {
      return {
        ok: false,
        code: 'blob-image-only',
        error: 'Blob fallback only supports static images <= 8 MB; use local HTTP stream for video',
      };
    }
    if (checked.size > MAX_BLOB_FALLBACK_BYTES) {
      return {
        ok: false,
        code: 'blob-size-limit-exceeded',
        maxBytes: MAX_BLOB_FALLBACK_BYTES,
        size: checked.size,
        error: `Image exceeds ${MAX_BLOB_FALLBACK_BYTES} bytes Blob fallback limit`,
      };
    }

    const reqRev = rev;
    const reqKey = `${reqRev}:${checked.realPath}`;

    // Coalesce same-rev reads; serialize across revs (concurrency = 1)
    if (blobInFlight && blobInFlight.key === reqKey) {
      return blobInFlight.promise;
    }

    const prevInFlight = blobInFlight ? blobInFlight.promise : null;
    const entry = { key: reqKey, rev: reqRev, promise: null };
    entry.promise = (async () => {
      if (prevInFlight) {
        try {
          await prevInFlight;
        } catch {}
      }
      if (disposed) {
        return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };
      }
      if (!config.enabled) {
        return { ok: false, code: 'wallpaper-disabled', error: 'Wallpaper is disabled' };
      }
      return readBlobFileAsync(checked, reqRev);
    })().finally(() => {
      if (blobInFlight === entry) {
        blobInFlight = null;
      }
    });
    blobInFlight = entry;
    return entry.promise;
  }

  async function handleAction(action, payload = {}) {
    if (disposed) {
      return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };
    }
    const act = String(action || '').trim();
    const input = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};

    if (act === 'get-config') {
      if (config.enabled && config.mediaPath) {
        const checked = validateWallpaperMediaPath(config.mediaPath, validateOpts);
        if (checked.ok) {
          activeMedia = checked;
          mediaError = '';
          await ensureMediaServer(false);
        } else {
          activeMedia = null;
          mediaError = checked.code;
          await stopServerSync();
        }
      } else {
        await stopServerSync();
      }
      return {
        ok: true,
        config: getConfigSync(),
        serverRunning: Boolean(server && serverPort > 0),
      };
    }

    if (act === 'save-config') {
      return savePatch(input);
    }

    if (act === 'pick-media') {
      return pickMediaNative(input);
    }

    if (act === 'clear-media') {
      const nextCfg = { ...config, enabled: false, mediaPath: '', mediaType: '' };
      try {
        writeConfigFileAtomicSync(configPath, nextCfg);
      } catch (err) {
        return {
          ok: false,
          code: 'config-write-failed',
          error: String(err?.message || 'Failed to write wallpaper config'),
          config: getConfigSync(),
        };
      }
      config = nextCfg;
      activeMedia = null;
      mediaError = '';
      await stopServerSync();
      return {
        ok: true,
        config: getConfigSync(),
        serverRunning: false,
      };
    }

    if (act === 'get-media-blob') {
      return getMediaBlob(input);
    }

    if (act === 'status') {
      const snap = getConfigSync();
      return {
        ok: true,
        enabled: snap.enabled,
        serverRunning: snap.serverRunning,
        mediaType: snap.mediaType,
        hasMedia: Boolean(activeMedia && snap.mediaPath),
        mediaUrl: snap.mediaUrl,
        rev: snap.rev,
        mediaError: snap.mediaError,
        config: snap,
      };
    }

    return { ok: false, code: 'unknown-action', error: `Unknown wallpaper action: ${act}` };
  }

  function dispose() {
    disposed = true;
    activeMedia = null;
    pickInFlightPromise = null;
    blobInFlight = null;
    killActivePickerChild();
    return stopServerSync();
  }

  return {
    handleAction,
    getConfigSync,
    isEnabledSync,
    dispose,
  };
}
