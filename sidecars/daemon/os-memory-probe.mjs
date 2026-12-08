// Cross-platform OS available memory probe (macOS vm_stat and Windows/safe fallback)

import { execFile } from 'node:child_process';
import os from 'node:os';

const MIN_PAGE_SIZE = 512;
const MAX_PAGE_SIZE = 1048576;

function clampAvailableMb(mb, totalMb = null) {
  if (!Number.isFinite(mb) || mb < 0) return null;
  let clamped = mb;
  if (totalMb !== null && totalMb !== undefined) {
    const cap = Number(totalMb);
    if (Number.isFinite(cap) && cap >= 0 && clamped > cap) clamped = cap;
  }
  return Number(clamped.toFixed(1));
}

function defaultExecFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (err, stdout) => {
      if (err) { reject(err); return; }
      resolve(typeof stdout === 'string' ? stdout : Buffer.isBuffer(stdout) ? stdout.toString('utf8') : '');
    });
  });
}

export function parseDarwinVmStatAvailableMb(stdout, totalMb = null) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  const pageMatch = /page size of (\d+) bytes/i.exec(stdout);
  if (!pageMatch) return null;
  const pageSize = Number(pageMatch[1]);
  if (!Number.isFinite(pageSize) || pageSize < MIN_PAGE_SIZE || pageSize > MAX_PAGE_SIZE) return null;
  const parseMetric = (re) => {
    const match = re.exec(stdout);
    const val = match ? Number(match[1]) : NaN;
    return Number.isFinite(val) && val >= 0 ? val : null;
  };
  const free = parseMetric(/\bPages free:\s*(\d+)/i);
  const inactive = parseMetric(/\bPages inactive:\s*(\d+)/i);
  const speculative = parseMetric(/\bPages speculative:\s*(\d+)/i);
  if (free === null && inactive === null) return null;
  return clampAvailableMb((((free || 0) + (inactive || 0) + (speculative || 0)) * pageSize) / 1048576, totalMb);
}

export async function getAvailableOsMemoryMbAsync({
  platform = process.platform,
  execFileAsync = null,
  freememFn = os.freemem,
  totalmemFn = os.totalmem,
  timeoutMs = 1500,
} = {}) {
  let totalMb = null;
  try {
    const rawTotal = typeof totalmemFn === 'function' ? totalmemFn() : os.totalmem();
    if (typeof rawTotal === 'number' && Number.isFinite(rawTotal) && rawTotal > 0) totalMb = rawTotal / 1048576;
  } catch {}
  const fallback = () => {
    try {
      const rawFree = typeof freememFn === 'function' ? freememFn() : os.freemem();
      if (typeof rawFree === 'number' && Number.isFinite(rawFree) && rawFree >= 0) {
        return clampAvailableMb(rawFree / 1048576, totalMb);
      }
    } catch {}
    return null;
  };
  if (platform === 'darwin') {
    try {
      const runner = typeof execFileAsync === 'function' ? execFileAsync : defaultExecFileAsync;
      const out = await runner('vm_stat', [], { timeout: timeoutMs, maxBuffer: 65536, encoding: 'utf8', windowsHide: true });
      const text = typeof out === 'string' ? out : Buffer.isBuffer(out) ? out.toString('utf8')
        : typeof out?.stdout === 'string' ? out.stdout : Buffer.isBuffer(out?.stdout) ? out.stdout.toString('utf8') : '';
      const parsed = parseDarwinVmStatAvailableMb(text, totalMb);
      if (parsed !== null) return parsed;
    } catch {}
    return fallback();
  }
  return fallback();
}
