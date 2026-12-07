// Archive lock (.archive-task-active.json / .archive.lock) TTL expiration and Windows PID-reuse deadlock guard
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { isPidAlive, queryWindowsProcessImageNameSync } from '../../src/daemon/pid-lock.mjs';

export const ARCHIVE_LOCK_TTL_MS = 20 * 60 * 1000;
export const ARCHIVE_HANDOFF_TTL_MS = 30 * 1000;
export const WIN_ARCHIVE_OWNER_PROCESS_RE = /^(?:node|nodejs|antigravity|agy)(?:\.exe)?$/i;
const POSIX_ARCHIVE_OWNER_PROCESS_RE = /(?:^|\/)(?:node|nodejs|antigravity|agy|electron)(?:\s|$)/i;

/**
 * Verify that the lock-holder PID is alive and is an expected archive host/Node process, preventing permanent deadlocks from Windows PID reuse.
 */
export function isArchiveOwnerProcessAlive(pid, opts = {}) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  const aliveFn = typeof opts.isPidAliveFn === 'function' ? opts.isPidAliveFn : isPidAlive;
  if (!aliveFn(n)) return false;
  const targetPlatform = opts.platform || process.platform;
  if (targetPlatform === 'win32') {
    const imgName =
      typeof opts.queryImageNameFn === 'function'
        ? opts.queryImageNameFn(n)
        : queryWindowsProcessImageNameSync(n, opts.execFn || execFileSync);
    return Boolean(imgName && WIN_ARCHIVE_OWNER_PROCESS_RE.test(String(imgName).trim()));
  }
  if (typeof opts.queryPosixCommandFn === 'function') {
    const cmd = String(opts.queryPosixCommandFn(n) || '').trim();
    return Boolean(cmd && POSIX_ARCHIVE_OWNER_PROCESS_RE.test(cmd));
  }
  if (process.platform !== 'win32' || typeof opts.execFn === 'function') {
    try {
      const out = (opts.execFn || execFileSync)('ps', ['-p', String(n), '-o', 'command='], {
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const cmd = String(out || '').trim();
      return Boolean(cmd && POSIX_ARCHIVE_OWNER_PROCESS_RE.test(cmd));
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Check whether a lock file is still valid; auto-clean stale locks if corrupted, past TTL, exited, or reused by an unrelated process.
 */
export function tryCleanupStaleLockFile(filePath, opts = {}, isHandoffCapable = false, assertSafeChainFn = null) {
  let st = null;
  try {
    st = typeof assertSafeChainFn === 'function' ? assertSafeChainFn(filePath, 'archive lock file') : fs.lstatSync(filePath);
    if (st && st.isSymbolicLink && st.isSymbolicLink()) {
      return { active: true, reason: 'unsafe_symlink', cleaned: false, payload: null };
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { active: false, reason: 'missing', cleaned: false, payload: null };
    }
    return { active: true, reason: 'unsafe_symlink', cleaned: false, payload: null };
  }
  if (!st || !st.isFile()) return { active: false, reason: 'missing', cleaned: false, payload: null };

  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const ttlMs = Number.isFinite(opts.ttlMs) && opts.ttlMs > 0 ? opts.ttlMs : ARCHIVE_LOCK_TTL_MS;
  const handoffTtlMs =
    Number.isFinite(opts.handoffTtlMs) && opts.handoffTtlMs > 0 ? opts.handoffTtlMs : ARCHIVE_HANDOFF_TTL_MS;

  let parsed = null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    try { fs.unlinkSync(filePath); } catch {}
    return { active: false, reason: 'invalid_json', cleaned: true, payload: null };
  }

  const parsedStartedMs = parsed.startedAt ? Date.parse(parsed.startedAt) : NaN;
  const startedMs = Number.isFinite(parsedStartedMs) ? parsedStartedMs : st.mtimeMs;
  const ageMs = nowMs - startedMs;
  if (ageMs < -60_000 || ageMs >= ttlMs) {
    try { fs.unlinkSync(filePath); } catch {}
    return { active: false, reason: 'ttl_expired', cleaned: true, payload: parsed };
  }

  const pid = Number(parsed.pid);
  const act = typeof parsed.action === 'string' ? parsed.action : '';
  const isConservativeHandoff =
    isHandoffCapable &&
    ageMs < handoffTtlMs &&
    (parsed.handoff === true || act === 'restore-and-restart' || act === 'restore');
  if (isConservativeHandoff && (!(Number.isInteger(pid) && pid > 0) || !isArchiveOwnerProcessAlive(pid, opts))) {
    return { active: true, reason: 'handoff_fresh', cleaned: false, payload: parsed };
  }
  if (Number.isInteger(pid) && pid > 0) {
    if (!isArchiveOwnerProcessAlive(pid, opts)) {
      try { fs.unlinkSync(filePath); } catch {}
      return { active: false, reason: 'pid_dead_or_reused', cleaned: true, payload: parsed };
    }
    return { active: true, reason: 'pid_alive', cleaned: false, payload: parsed };
  }

  try { fs.unlinkSync(filePath); } catch {}
  return { active: false, reason: 'handoff_expired', cleaned: true, payload: parsed };
}

/**
 * Check whether `.archive-task-active.json` represents an active archive run (auto-cleans expired or PID-reused markers).
 */
export function inspectActiveArchiveTaskFile(archiveDir, opts = {}, assertSafeChainFn = null) {
  const filePath = path.join(path.resolve(archiveDir), '.archive-task-active.json');
  return tryCleanupStaleLockFile(filePath, opts, true, assertSafeChainFn);
}

/**
 * Exclusively acquire `.archive.lock` and execute callback; auto-cleans expired, exited, or PID-reused locks before retrying.
 */
export function withArchiveLockGuard(archiveDir, fn, opts = {}, deps = {}) {
  const { ensureSafeDirFn, assertSafeChainFn, formatLockedError } = deps;
  const safeRoot = ensureSafeDirFn(archiveDir);
  const lockPath = path.join(safeRoot, '.archive.lock');
  assertSafeChainFn(lockPath, 'archive lock');
  const ownerToken = crypto.randomBytes(12).toString('hex');
  const tryAcquire = () => {
    let fd = null;
    try {
      fd = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, token: ownerToken, startedAt: new Date().toISOString() }) + '\n',
        'utf8'
      );
      try { fs.fsyncSync(fd); } catch {}
      fs.closeSync(fd);
      fd = null;
      return true;
    } catch (err) {
      if (fd !== null) { try { fs.closeSync(fd); } catch {} }
      if (err && err.code === 'EEXIST') return false;
      throw err;
    }
  };
  if (!tryAcquire()) {
    const lockState = tryCleanupStaleLockFile(lockPath, opts, false, assertSafeChainFn);
    if (lockState.active || !tryAcquire()) {
      return {
        ok: false,
        code: 'ARCHIVE_LOCKED',
        error: typeof formatLockedError === 'function' ? formatLockedError(lockPath) : `Archive locked: ${lockPath}`,
      };
    }
  }
  try {
    return fn();
  } finally {
    try {
      const st = fs.lstatSync(lockPath);
      if (!st.isSymbolicLink() && st.isFile()) {
        const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        if (cur && Number(cur.pid) === process.pid && cur.token === ownerToken) {
          fs.unlinkSync(lockPath);
        }
      }
    } catch {}
  }
}
