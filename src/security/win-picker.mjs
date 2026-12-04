// Windows native compiled file/folder picker discovery & safe invocation helper (0 PowerShell / 0 EncodedCommand / 0 Add-Type)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const WATCHER_EXE_NAME = 'agy-prism-studio-watcher.exe';

function isSafeRegularExeFile(candidatePath, lstatFn = fs.lstatSync) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim()) return false;
  const resolved = path.resolve(candidatePath.trim());
  try {
    const st = lstatFn(resolved);
    if (!st || st.isSymbolicLink() || !st.isFile()) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve installed C# agy-prism-studio-watcher.exe path.
 * Priority: explicit arg > AG_PRISM_WATCHER_EXE > %LOCALAPPDATA%\agy-prism-studio\agy-prism-studio-watcher.exe > rootDir.
 * Rejects symlinks; returns null when absent so callers fall back gracefully to manual input prompts.
 */
export function resolveWindowsWatcherExePath(opts = {}) {
  const env = opts.env || process.env;
  const lstatFn = typeof opts.lstatSync === 'function' ? opts.lstatSync : fs.lstatSync;

  if (Object.prototype.hasOwnProperty.call(opts, 'watcherExePath')) {
    if (!opts.watcherExePath) return null;
    const explicit = path.resolve(String(opts.watcherExePath));
    return isSafeRegularExeFile(explicit, lstatFn) ? explicit : null;
  }

  const candidates = [];
  if (typeof env.AG_PRISM_WATCHER_EXE === 'string' && env.AG_PRISM_WATCHER_EXE.trim()) {
    candidates.push(env.AG_PRISM_WATCHER_EXE.trim());
  }
  const localAppData =
    typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim()
      ? env.LOCALAPPDATA.trim()
      : path.join(os.homedir(), 'AppData', 'Local');
  candidates.push(path.join(localAppData, 'agy-prism-studio', WATCHER_EXE_NAME));
  if (typeof opts.rootDir === 'string' && opts.rootDir.trim()) {
    candidates.push(path.join(opts.rootDir.trim(), WATCHER_EXE_NAME));
  }

  for (const cand of candidates) {
    if (isSafeRegularExeFile(cand, lstatFn)) {
      return path.resolve(cand);
    }
  }
  return null;
}

export function decodeBase64Utf8Path(rawStdout) {
  const b64 = String(rawStdout || '').trim();
  if (!b64) return '';
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(b64)) {
    return b64;
  }
  try {
    const decoded = Buffer.from(b64, 'base64').toString('utf8').trim();
    return decoded || '';
  } catch {
    return '';
  }
}
