// AGY Prism Studio atomic disk writes, symlink guards, and restricted Git/JSON helpers (Tier 0)
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const WIN_RETRYABLE_RENAME_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EEXIST']);
const SYNC_SLEEP_BUF = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null;

function sleepSyncBrief(ms) {
  const duration = Math.max(1, Number(ms) || 1);
  if (SYNC_SLEEP_BUF && typeof Atomics?.wait === 'function') {
    try {
      Atomics.wait(SYNC_SLEEP_BUF, 0, 0, duration);
      return;
    } catch {}
  }
  const until = Date.now() + duration;
  while (Date.now() < until) { /* bounded fallback */ }
}

function execGit(args, cwd, timeoutMs = 12000, extraConfigs = []) {
  const cfgFlags = [
    '-c',
    'protocol.ext.allow=never',
    '-c',
    'submodule.recurse=false',
    '-c',
    'core.fsmonitor=false',
  ];
  for (const flag of extraConfigs) cfgFlags.push(flag);
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...cfgFlags, ...args],
      { cwd, encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = String(stderr || err.message || 'git command failed').trim();
          reject(new Error(msg));
          return;
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

function serializeJsonForEval(val) {
  const raw = JSON.stringify(val === undefined ? null : val);
  return String(raw).replace(/[<>/\u2028\u2029]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

// Route large payloads (>4 KiB) through V8 C++ JSON.parse fast path instead of compiling huge JS object literals on the renderer main thread
function formatJsonArgForEval(val) {
  const safeJson = serializeJsonForEval(val);
  return safeJson.length > 4096 ? `JSON.parse(${serializeJsonForEval(safeJson)})` : safeJson;
}

function sanitizeGitRemoteUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    if (/^https?:\/\//i.test(s)) {
      const u = new URL(s);
      u.username = '';
      u.password = '';
      u.search = '';
      u.hash = '';
      return u.toString();
    }
  } catch {}
  return s.replace(/\/\/[^/\s:@]+:[^/\s@]+@/, '//');
}

function matchesDarwinSystemRootTarget(curPath, linkTarget) {
  return (
    (curPath === '/var' && (linkTarget === 'private/var' || linkTarget === '/private/var')) ||
    (curPath === '/tmp' && (linkTarget === 'private/tmp' || linkTarget === '/private/tmp'))
  );
}

function isDarwinSystemRootSymlink(curPath, { platform = process.platform, fsImpl = fs } = {}) {
  if (platform !== 'darwin' || (curPath !== '/var' && curPath !== '/tmp')) return false;
  try {
    return matchesDarwinSystemRootTarget(curPath, fsImpl.readlinkSync(curPath));
  } catch {
    return false;
  }
}

async function isDarwinSystemRootSymlinkAsync(curPath, { platform = process.platform, fsImpl = fs } = {}) {
  if (platform !== 'darwin' || (curPath !== '/var' && curPath !== '/tmp')) return false;
  try {
    return matchesDarwinSystemRootTarget(curPath, await fsImpl.promises.readlink(curPath));
  } catch {
    return false;
  }
}

function splitPathChain(targetPath) {
  const resolved = path.resolve(targetPath);
  const parsed = path.parse(resolved);
  return { root: parsed.root, parts: resolved.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean) };
}

function checkDirStat(resolved, st) {
  if (!st || !st.isDirectory()) throw new Error(`Expected directory but found non-directory: ${resolved}`);
}

function assertPathChainNoSymlinks(targetPath, label = 'path') {
  const { root, parts } = splitPathChain(targetPath);
  let cur = root;
  let lastStat = null;
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) {
        if (isDarwinSystemRootSymlink(cur)) {
          lastStat = fs.statSync(cur);
          continue;
        }
        throw new Error(`Refusing symbolic link in ${label} chain: ${cur}`);
      }
      lastStat = st;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        lastStat = null;
        break;
      }
      throw err;
    }
  }
  return lastStat;
}

async function assertPathChainNoSymlinksAsync(targetPath, label = 'path') {
  const { root, parts } = splitPathChain(targetPath);
  let cur = root;
  let lastStat = null;
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      const st = await fs.promises.lstat(cur);
      if (st.isSymbolicLink()) {
        if (await isDarwinSystemRootSymlinkAsync(cur)) {
          lastStat = await fs.promises.stat(cur);
          continue;
        }
        throw new Error(`Refusing symbolic link in ${label} chain: ${cur}`);
      }
      lastStat = st;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        lastStat = null;
        break;
      }
      throw err;
    }
  }
  return lastStat;
}

function ensureSafeDir(dirPath) {
  const resolved = path.resolve(dirPath);
  const st = assertPathChainNoSymlinks(resolved, 'directory');
  if (!st) {
    fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
    const after = assertPathChainNoSymlinks(resolved, 'directory');
    if (!after || !after.isDirectory()) throw new Error(`Failed to create safe directory: ${resolved}`);
  } else {
    checkDirStat(resolved, st);
  }
  return resolved;
}

async function ensureSafeDirAsync(dirPath) {
  const resolved = path.resolve(dirPath);
  const st = await assertPathChainNoSymlinksAsync(resolved, 'directory');
  if (!st) {
    await fs.promises.mkdir(resolved, { recursive: true, mode: 0o700 });
    const after = await assertPathChainNoSymlinksAsync(resolved, 'directory');
    if (!after || !after.isDirectory()) throw new Error(`Failed to create safe directory: ${resolved}`);
  } else {
    checkDirStat(resolved, st);
  }
  return resolved;
}

function atomicWriteTextExclusiveSync(filePath, text, mode = 0o600) {
  const resolved = path.resolve(filePath);
  assertPathChainNoSymlinks(resolved, 'target file');
  ensureSafeDir(path.dirname(resolved));
  const tmp = `${resolved}.tmp.${crypto.randomBytes(8).toString('hex')}`;
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', mode);
    fs.writeFileSync(fd, text, { encoding: 'utf8' });
    try { fs.fsyncSync(fd); } catch {}
    fs.closeSync(fd);
    fd = null;
    try { fs.chmodSync(tmp, mode); } catch {}
    fs.renameSync(tmp, resolved);
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

function atomicWriteJsonSync(filePath, data) {
  atomicWriteTextExclusiveSync(filePath, JSON.stringify(data, null, 2) + '\n', 0o600);
}

function assertSafeHelperPath(p, label) {
  const s = String(p || '');
  if (!s || /[\r\n\0"&|<>^`$;!]/.test(s)) {
    throw new Error(`Unsafe characters in ${label}: refusing to generate shell script`);
  }
  return s;
}

function assertNotSymlinkSync(targetPath, label = 'path') {
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link ${label}: ${targetPath}`);
    }
    return st;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function writeFileAtomicSync(targetPath, content, { mode = 0o600 } = {}) {
  const resolvedTarget = path.resolve(targetPath);
  const dir = path.dirname(resolvedTarget);
  const dirStat = assertNotSymlinkSync(dir, 'target directory');
  if (dirStat && !dirStat.isDirectory()) {
    throw new Error(`Target parent is not a directory: ${dir}`);
  }
  assertNotSymlinkSync(resolvedTarget, 'target file');

  const base = path.basename(resolvedTarget);
  const tmpName = `.${base}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', mode);
    if (Buffer.isBuffer(content)) {
      fs.writeFileSync(fd, content);
    } else {
      fs.writeFileSync(fd, String(content), 'utf8');
    }
    try { fs.fsyncSync(fd); } catch {}
    fs.closeSync(fd);
    fd = null;
    try { fs.chmodSync(tmpPath, mode); } catch {}
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }

  try {
    assertNotSymlinkSync(dir, 'target directory');
    assertNotSymlinkSync(resolvedTarget, 'target file');
    let renamed = false;
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.renameSync(tmpPath, resolvedTarget);
        renamed = true;
        break;
      } catch (err) {
        lastErr = err;
        if (process.platform !== 'win32' || !WIN_RETRYABLE_RENAME_CODES.has(err?.code)) {
          throw err;
        }
        if (attempt < 2) sleepSyncBrief(attempt === 0 ? 15 : 40);
      }
    }
    if (!renamed) {
      throw lastErr;
    }
    assertNotSymlinkSync(resolvedTarget, 'target file');
    try { fs.chmodSync(resolvedTarget, mode); } catch {}
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

async function assertNotSymlinkAsync(targetPath, label = 'path') {
  try {
    const st = await fs.promises.lstat(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link ${label}: ${targetPath}`);
    }
    return st;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function writeFileAtomicAsync(targetPath, content, { mode = 0o600, shouldAbort = null } = {}) {
  const aborted = () => typeof shouldAbort === 'function' && Boolean(shouldAbort());
  if (aborted()) return false;
  const resolvedTarget = path.resolve(targetPath);
  const dir = path.dirname(resolvedTarget);
  const dirStat = await assertNotSymlinkAsync(dir, 'target directory');
  if (dirStat && !dirStat.isDirectory()) {
    throw new Error(`Target parent is not a directory: ${dir}`);
  }
  await assertNotSymlinkAsync(resolvedTarget, 'target file');
  if (aborted()) return false;

  const base = path.basename(resolvedTarget);
  const tmpName = `.${base}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  let fh = null;
  try {
    fh = await fs.promises.open(tmpPath, 'wx', mode);
    if (aborted()) {
      await fh.close();
      fh = null;
      try { await fs.promises.unlink(tmpPath); } catch {}
      return false;
    }
    await fh.writeFile(content, 'utf8');
    if (aborted()) {
      await fh.close();
      fh = null;
      try { await fs.promises.unlink(tmpPath); } catch {}
      return false;
    }
    try { await fh.sync(); } catch {}
    await fh.close();
    fh = null;
    try { await fs.promises.chmod(tmpPath, mode); } catch {}
  } catch (err) {
    if (fh !== null) {
      try { await fh.close(); } catch {}
    }
    try { await fs.promises.unlink(tmpPath); } catch {}
    throw err;
  }

  try {
    await assertNotSymlinkAsync(dir, 'target directory');
    await assertNotSymlinkAsync(resolvedTarget, 'target file');
    if (aborted()) {
      try { await fs.promises.unlink(tmpPath); } catch {}
      return false;
    }
    let renamed = false;
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (aborted()) {
        try { await fs.promises.unlink(tmpPath); } catch {}
        return false;
      }
      try {
        await fs.promises.rename(tmpPath, resolvedTarget);
        renamed = true;
        break;
      } catch (err) {
        lastErr = err;
        if (process.platform !== 'win32' || !WIN_RETRYABLE_RENAME_CODES.has(err?.code)) {
          throw err;
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, attempt === 0 ? 15 : 40));
        }
      }
    }
    if (!renamed) {
      throw lastErr;
    }
    await assertNotSymlinkAsync(resolvedTarget, 'target file');
    try { await fs.promises.chmod(resolvedTarget, mode); } catch {}
    return true;
  } catch (err) {
    try { await fs.promises.unlink(tmpPath); } catch {}
    throw err;
  }
}

function isSafeRelativeSyncPath(rel) {
  if (typeof rel !== 'string') return false;
  const trimmed = rel.trim();
  if (!trimmed || trimmed.includes('\0') || path.isAbsolute(trimmed)) return false;
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return false;
  return !parts.some((p) => p === '.' || p === '..');
}

function isPathWithinRoot(rootPath, candidatePath, allowEqual = false) {
  const rel = path.relative(rootPath, candidatePath);
  if (rel === '') return allowEqual;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function hasSymlinkSegment(rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return true;
  const parts = rel.split(path.sep).filter(Boolean);
  let cur = rootDir;
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) return true;
    } catch (err) {
      if (err && err.code === 'ENOENT') break;
      return true;
    }
  }
  return false;
}

function canonicalRealpathSync(targetPath) {
  if (typeof fs.realpathSync.native === 'function') {
    try {
      return fs.realpathSync.native(targetPath);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR' || err.code === 'EACCES' || err.code === 'EPERM')) {
        throw err;
      }
    }
  }
  return fs.realpathSync(targetPath);
}

module.exports = {
  execGit,
  serializeJsonForEval,
  formatJsonArgForEval,
  sanitizeGitRemoteUrl,
  matchesDarwinSystemRootTarget,
  isDarwinSystemRootSymlink,
  isDarwinSystemRootSymlinkAsync,
  assertPathChainNoSymlinks,
  assertPathChainNoSymlinksAsync,
  ensureSafeDir,
  ensureSafeDirAsync,
  atomicWriteTextExclusiveSync,
  atomicWriteJsonSync,
  assertSafeHelperPath,
  assertNotSymlinkSync,
  writeFileAtomicSync,
  assertNotSymlinkAsync,
  writeFileAtomicAsync,
  isSafeRelativeSyncPath,
  isPathWithinRoot,
  hasSymlinkSegment,
  canonicalRealpathSync,
};
