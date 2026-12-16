// AGY Prism Studio storage health inspection & offline archive scheduler (Tier 1)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeRendererSummaries } from '../../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs';
import { collectStorageHealthExtrasAsync, buildStorageHealthBase, awaitWatcherHandoffClaim } from '../../sidecars/daemon/brain-archive.mjs';
import { getGoMemLimitStatus } from '../../sidecars/daemon/gomemlimit-service.mjs';
import { sanitizeSecretText } from '../../sidecars/daemon/redact.mjs';

let _conversationArchiveMod = null, _conversationArchivePromise = null;
export function getLoadedConversationArchive() { return _conversationArchiveMod; }
export async function ensureConversationArchive() {
  if (_conversationArchiveMod) return _conversationArchiveMod;
  return (_conversationArchivePromise ??= import('../../sidecars/daemon/conversation-archive.mjs').then((m) => (_conversationArchiveMod = m)));
}
import { GUID_RE, resolvePortFileCandidates, discoverActivePort } from './constants.mjs';
import { assertNotSymlinkSync, writeFileAtomicSync } from './fs-atomic.mjs';
import { resolveUsageScopeKey, hasRealUsageRecord, evalRendererRpcOnEntry } from './telemetry-scope.mjs';
import serviceLocale from '../utils/service-locale.cjs';
import storageMessages from '../utils/service-messages-storage.cjs';

const { resolveServiceLocale } = serviceLocale;
const { getStorageMessage } = storageMessages;
const isFn = (v) => typeof v === 'function';
const normGuid = (v) => String(v || '').trim().toLowerCase();
const pickCid = (v) => normGuid(typeof v === 'string' ? v : v?.id || v?.cascadeId);
const resolveGuardActionLang = (upd, rawInput = null) => resolveServiceLocale({
  lang: rawInput && typeof rawInput === 'object' ? (rawInput.lang || rawInput.locale) : '',
  getConfig: () => upd?.getCdp?.()?.readConfig?.(),
}, 'en');

export function getAutoArchiveOnExitSetting(upd) {
  try { return upd.getCdp()?.readConfig?.()?.autoArchiveOnExit === true; } catch { return false; }
}

const EMPTY_GUARD_STATE = () => ({ snoozeUntilMs: 0, firstPromptShownAt: 0 });
export function readStorageGuardState(upd) {
  try {
    const file = upd._storageGuardStateFile;
    if (!file || !fs.existsSync(file)) return EMPTY_GUARD_STATE();
    const st = assertNotSymlinkSync(file, 'storage guard state');
    if (!st || !st.isFile() || st.size > 65536) return EMPTY_GUARD_STATE();
    const p = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { snoozeUntilMs: Math.max(0, Number(p?.snoozeUntilMs || 0) || 0), firstPromptShownAt: Math.max(0, Number(p?.firstPromptShownAt || 0) || 0) };
  } catch { return EMPTY_GUARD_STATE(); }
}

export function writeStorageGuardState(upd, patch = {}) {
  try {
    const file = upd._storageGuardStateFile;
    if (!file) return null;
    const cur = readStorageGuardState(upd);
    const next = {
      schema: 1,
      snoozeUntilMs: patch.snoozeUntilMs !== undefined ? Math.max(0, Number(patch.snoozeUntilMs) || 0) : cur.snoozeUntilMs,
      firstPromptShownAt: patch.firstPromptShownAt !== undefined ? Math.max(0, Number(patch.firstPromptShownAt) || 0) : cur.firstPromptShownAt,
      updatedAt: new Date().toISOString(),
    };
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(file, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    return next;
  } catch { return null; }
}

export function rememberVisibleMainIds(upd, ids = []) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  if (!upd._lastVisibleMainIds) upd._lastVisibleMainIds = new Set();
  for (const raw of ids) {
    const id = String(raw || '').trim().toLowerCase();
    if (!GUID_RE.test(id)) continue;
    upd._lastVisibleMainIds.delete(id);
    upd._lastVisibleMainIds.add(id);
    while (upd._lastVisibleMainIds.size > 512) {
      upd._lastVisibleMainIds.delete(upd._lastVisibleMainIds.values().next().value);
    }
  }
}

function collectBaseArchiveExtraSignals(upd, visibleMainIds = [], extraSubagents = null) {
  const discoveredSubagents = new Map();
  const localSubs = upd.telemetry?.getDiscoveredSubagents?.('local');
  if (localSubs instanceof Map) {
    for (const [cid, info] of localSubs.entries()) {
      if (GUID_RE.test(cid)) discoveredSubagents.set(cid.toLowerCase(), info || {});
    }
  }
  if (Array.isArray(extraSubagents)) {
    for (const raw of extraSubagents) {
      const cid = pickCid(raw);
      if (!GUID_RE.test(cid)) continue;
      const pid = normGuid(typeof raw === 'object' && raw ? raw.parentId || raw.parentConversationId : '');
      const validPid = GUID_RE.test(pid) && pid !== cid;
      if (!discoveredSubagents.has(cid)) discoveredSubagents.set(cid, validPid ? { parentId: pid } : {});
      else if (validPid && !discoveredSubagents.get(cid)?.parentId) discoveredSubagents.set(cid, { ...discoveredSubagents.get(cid), parentId: pid });
    }
  }
  try {
    const storeSessions = upd.telemetry?.getStoreSessions?.();
    if (storeSessions instanceof Map) {
      for (const [parentId, ent] of storeSessions.entries()) {
        const delegated = Array.isArray(ent?.data?.delegatedConversations) ? ent.data.delegatedConversations : Array.isArray(ent?.delegatedConversations) ? ent.delegatedConversations : null;
        if (!delegated) continue;
        const pNorm = normGuid(parentId);
        for (const rawChild of delegated) {
          const cid = pickCid(rawChild);
          if (GUID_RE.test(cid) && cid !== pNorm && !discoveredSubagents.has(cid)) discoveredSubagents.set(cid, { parentId: pNorm });
        }
      }
    }
  } catch {}
  const protectedMainIds = new Set();
  if (upd._lastVisibleMainIds instanceof Set) for (const id of upd._lastVisibleMainIds) if (GUID_RE.test(id)) protectedMainIds.add(id);
  for (const raw of Array.isArray(visibleMainIds) ? visibleMainIds : []) {
    const id = normGuid(raw);
    if (GUID_RE.test(id)) protectedMainIds.add(id);
  }
  return { discoveredSubagents, protectedMainIds };
}

function collectChapterIdsFromDirents(dirents) {
  const ids = new Set();
  for (const d of dirents) {
    if (d.isSymbolicLink() || !d.isFile()) continue;
    const stem = d.name.replace(/\.[^.]+$/, '').toLowerCase();
    if (GUID_RE.test(stem)) ids.add(stem);
  }
  return ids;
}
const getChapterDir = (convDir) => path.join(path.dirname(path.resolve(convDir)), 'chapter_titles');

function readChapterTitleIdsSync(convDir) {
  try {
    const chapDir = getChapterDir(convDir);
    if (!fs.existsSync(chapDir)) return new Set();
    const st = fs.lstatSync(chapDir);
    return !st.isSymbolicLink() && st.isDirectory() ? collectChapterIdsFromDirents(fs.readdirSync(chapDir, { withFileTypes: true })) : new Set();
  } catch { return new Set(); }
}

async function readChapterTitleIdsAsync(upd, convDir) {
  const chapDir = getChapterDir(convDir);
  try {
    const st = await fs.promises.lstat(chapDir);
    if (st.isSymbolicLink() || !st.isDirectory()) return new Set();
    if (upd?._chapCache?.dir === chapDir && upd._chapCache.mtimeMs === st.mtimeMs) return upd._chapCache.ids;
    const run = async () => {
      const ids = collectChapterIdsFromDirents(await fs.promises.readdir(chapDir, { withFileTypes: true }));
      if (upd && typeof upd === 'object') upd._chapCache = { dir: chapDir, mtimeMs: st.mtimeMs, ids };
      return ids;
    };
    if (!upd || typeof upd !== 'object') return await run();
    if (!upd._chapInFlight) upd._chapInFlight = run().finally(() => { upd._chapInFlight = null; });
    return await upd._chapInFlight;
  } catch { return new Set(); }
}

export function collectArchiveExtraSignals(upd, convDir, visibleMainIds = [], extraSubagents = null) {
  return { ...collectBaseArchiveExtraSignals(upd, visibleMainIds, extraSubagents), chapterTitleIds: readChapterTitleIdsSync(convDir) };
}

async function collectArchiveExtraSignalsAsync(upd, convDir, visibleMainIds = [], extraSubagents = null) {
  return { ...collectBaseArchiveExtraSignals(upd, visibleMainIds, extraSubagents), chapterTitleIds: await readChapterTitleIdsAsync(upd, convDir) };
}

export function flushCatalogIndexFromMemory(upd, arch, convDir, archiveDir) {
  try {
    const mod = arch || _conversationArchiveMod;
    if (!mod) return false;
    const warmSums = upd.telemetry?.getWarmReaderSummaries?.() || {};
    const extraSignals = collectArchiveExtraSignals(upd, convDir, []);
    if (Object.keys(warmSums).length > 0 || extraSignals.discoveredSubagents.size > 0 || extraSignals.protectedMainIds.size > 0) {
      mod.saveCatalogIndex(archiveDir, warmSums, { mergeExisting: true, extraSignals });
      return true;
    }
  } catch {}
  return false;
}

export async function checkActiveHostIdleState(upd, _testOverrides = null) {
  if (typeof _testOverrides?.checkIdle === 'function') return _testOverrides.checkIdle();
  const localEntries = [];
  for (const entry of upd.getSessions().values()) {
    if (entry && !entry.session?.closed && resolveUsageScopeKey({ entry }) === 'local') localEntries.push(entry);
  }
  if (localEntries.length === 0) return { idle: true, runningCount: 0, domBusy: false, reason: 'no-active-local-window' };
  for (const entry of localEntries) {
    try {
      const val = await evalRendererRpcOnEntry(entry, 'CheckHostIdleState', {}, 4000, { useSend: true });
      if (val?.ok && val.data?.idle === false) return val.data;
    } catch {
      return { idle: false, runningCount: 0, domBusy: false, reason: 'probe-failed' };
    }
  }
  return { idle: true, runningCount: 0, domBusy: false, reason: 'idle' };
}

export async function snapshotUsageBeforeArchive(upd, candidateItems = [], { maxFetch = 24, timeoutMs = 8000 } = {}) {
  if (!Array.isArray(candidateItems) || candidateItems.length === 0) return { fetched: 0, flushed: false };
  const tel = upd.telemetry;
  const diskCache = tel.getUsageDiskCacheScope('local', false);
  const missing = [];
  for (const it of candidateItems) {
    const id = String(typeof it === 'string' ? it : it?.id || '').trim().toLowerCase();
    if (!GUID_RE.test(id)) continue;
    const hit = diskCache.get(id);
    if (hit?.record && hasRealUsageRecord(hit.record)) continue;
    const dbEntry = Array.isArray(it?.files) ? it.files.find((f) => f && f.suffix === 'db') : null;
    const lmSec = Number(it?.mtimeMs || 0) > 0 ? Math.floor(Number(it.mtimeMs) / 1000) : 0;
    const dbMtimeSec = Number(it?.dbMtimeMs || 0) > 0 ? Math.floor(Number(it.dbMtimeMs) / 1000) : lmSec;
    const dbSize = Math.max(0, Number(dbEntry?.bytes || 0) || 0);
    missing.push({ id, stepCount: Number(it?.stepCount || 0) || 0, lastModifiedSec: lmSec, ...(dbMtimeSec > 0 ? { dbMtimeSec } : {}), ...(dbSize > 0 ? { dbSize } : {}), subagent: true, ...(it?.parentId ? { parentId: it.parentId } : {}) });
    if (missing.length >= maxFetch) break;
  }
  if (missing.length === 0) { tel.flushUsageDiskCache(); return { fetched: 0, flushed: true }; }
  let fetched = 0;
  const deadline = Date.now() + Math.max(1000, timeoutMs);
  for (let i = 0; i < missing.length && Date.now() < deadline; i += 6) {
    try {
      const res = await tel.fetchUsageRollupBatch(missing.slice(i, i + 6), { action: 'fetch-batch', scopeKey: 'local' });
      if (res?.ok && Array.isArray(res.records)) fetched += res.records.filter((r) => r && r.mode !== 'error').length;
    } catch { break; }
  }
  await tel.waitPendingUsageFlush?.();
  tel.flushUsageDiskCache();
  return { fetched, flushed: true };
}

function readWatcherStateField(pluginDir, field) {
  if (!pluginDir || typeof pluginDir !== 'string') return '';
  try {
    const stateFile = path.join(pluginDir, '.watcher-state.json');
    if (!fs.existsSync(stateFile)) return '';
    const st = assertNotSymlinkSync(stateFile, 'watcher state');
    if (!st || !st.isFile() || st.size > 4096) return '';
    const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const raw = typeof parsed?.[field] === 'string' ? parsed[field].trim() : '';
    if (!raw || raw.includes('\0') || /^[/\\]{2}/.test(raw) || !path.isAbsolute(raw)) return '';
    return path.resolve(raw);
  } catch { return ''; }
}

function resolveLocalPrismFile(name, { platform = process.platform, env = process.env, homeDir = os.homedir() } = {}) {
  if (platform === 'win32') {
    const base = typeof env?.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim() ? env.LOCALAPPDATA.trim() : path.join(homeDir, 'AppData', 'Local');
    return path.join(base, 'agy-prism-studio', name);
  }
  return platform === 'darwin' && name === '.watch.pid' ? path.join(homeDir, 'Library', 'Application Support', 'agy-prism-studio', name) : '';
}

export function resolveWatcherPidFilePath({ platform = process.platform, env = process.env, homeDir = os.homedir(), pluginDir = '' } = {}) {
  const fromState = readWatcherStateField(pluginDir, 'pidFile');
  return fromState || resolveLocalPrismFile('.watch.pid', { platform, env, homeDir });
}

export function resolveWatcherExePath({ platform = process.platform, env = process.env, homeDir = os.homedir(), pluginDir = '', watcherExePath } = {}) {
  if (typeof watcherExePath === 'string') return watcherExePath.trim();
  if (platform !== 'win32') return '';
  const fromState = readWatcherStateField(pluginDir, 'installDir');
  if (fromState) {
    const cand = path.join(fromState, 'agy-prism-studio-watcher.exe');
    if (fs.existsSync(cand)) return cand;
  }
  return resolveLocalPrismFile('agy-prism-studio-watcher.exe', { platform, env, homeDir });
}

function buildWatcherOpts(ov, pluginDir = '') {
  return { platform: ov?.platform || process.platform, env: ov?.env || process.env, homeDir: ov?.homeDir || os.homedir(), pluginDir: ov?.pluginDir || pluginDir || '' };
}

function resolveUsableOneShotWatcherExe(_testOverrides = null, pluginDir = '') {
  const opts = buildWatcherOpts(_testOverrides, pluginDir);
  if (opts.platform !== 'win32') return '';
  const exePath = resolveWatcherExePath({ ...opts, watcherExePath: _testOverrides?.watcherExePath });
  if (!exePath) return '';
  if (_testOverrides?.watcherExeExists === true) return exePath;
  try {
    if (!fs.existsSync(exePath)) return '';
    const st = assertNotSymlinkSync(exePath, 'watcher exe');
    return st && st.isFile() && st.size > 0 ? exePath : '';
  } catch { return ''; }
}

export function isLocalWatcherAlive(_testOverrides = null, pluginDir = '') {
  if (typeof _testOverrides?.watcherAlive === 'boolean') return _testOverrides.watcherAlive;
  if (isFn(_testOverrides?.watcherAlive)) return Boolean(_testOverrides.watcherAlive());
  if (isFn(_testOverrides?.spawnHook)) return false;
  const pidFile = typeof _testOverrides?.watcherPidFile === 'string'
    ? _testOverrides.watcherPidFile.trim()
    : resolveWatcherPidFilePath(buildWatcherOpts(_testOverrides, pluginDir));
  if (!pidFile || !fs.existsSync(pidFile)) return false;
  try {
    const st = assertNotSymlinkSync(pidFile, 'watcher pid');
    if (!st || !st.isFile() || st.size > 64) return false;
    const raw = fs.readFileSync(pidFile, 'utf8').trim();
    if (!/^\d+$/.test(raw)) return false;
    const pid = parseInt(raw, 10);
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
    const killFn = isFn(_testOverrides?.killFn) ? _testOverrides.killFn : process.kill;
    try { killFn(pid, 0); return true; } catch (err) { return err?.code === 'EPERM'; }
  } catch { return false; }
}

export function isWindowsHostSidecarJobObject(_testOverrides = null) {
  if ((_testOverrides?.platform || process.platform) !== 'win32') return false;
  if (typeof _testOverrides?.inHostJobObject === 'boolean') return _testOverrides.inHostJobObject;
  const env = _testOverrides?.env || process.env;
  const argv = Array.isArray(_testOverrides?.execArgv) ? _testOverrides.execArgv : process.execArgv || [];
  if (argv.some((a) => /sidecar_sdk/i.test(String(a || '')))) return true;
  if (String(env?.AG_PRISM_STANDALONE_DAEMON || '').trim() === '1') return false;
  return /^(?:antigravity|agy)\.exe$/i.test(path.win32.basename(String(_testOverrides?.execPath || process.execPath || '')));
}

export function scheduleOfflineArchiveTask(upd, arch, taskPayload, _testOverrides = null) {
  const payload = {
    ...taskPayload,
    ownDaemonPid: Number.isInteger(Number(taskPayload?.ownDaemonPid)) && Number(taskPayload.ownDaemonPid) > 0 ? Number(taskPayload.ownDaemonPid) : process.pid,
    ...(upd?.rootDir ? { pluginDir: upd.rootDir } : {}),
  };
  if (isLocalWatcherAlive(_testOverrides, upd?.rootDir || '')) {
    try {
      const handed = arch.writePendingArchiveTask(payload.archiveDir, payload);
      arch.writeActiveArchiveTask(payload.archiveDir, { action: payload.action, pid: 0, handoff: true, id: handed.payload.id });
      return { spawned: true, method: 'watcher-handoff', taskId: handed.payload.id, pendingFile: handed.filePath };
    } catch (err) {
      return { spawned: false, code: 'WATCHER_HANDOFF_FAILED', error: sanitizeSecretText(err?.message || err), method: 'watcher-handoff' };
    }
  }
  if (payload.gracefulQuit && typeof _testOverrides?.spawnHook !== 'function' && isWindowsHostSidecarJobObject(_testOverrides)) {
    const watcherExe = resolveUsableOneShotWatcherExe(_testOverrides, upd?.rootDir || '');
    if (watcherExe) {
      let handed = null;
      try {
        handed = arch.writePendingArchiveTask(payload.archiveDir, payload);
        arch.writeActiveArchiveTask(payload.archiveDir, { action: payload.action, pid: 0, handoff: true, id: handed.payload.id });
        const args = ['--once-archive', '--archive-dir', path.resolve(payload.archiveDir)];
        if (payload.pluginDir) args.push('--plugin-dir', path.resolve(payload.pluginDir));
        const spawnFn = typeof _testOverrides?.spawnFn === 'function' ? _testOverrides.spawnFn : spawn;
        const child = spawnFn(watcherExe, args, { cwd: path.dirname(watcherExe), detached: true, stdio: 'ignore', windowsHide: true });
        if (!child) throw new Error('spawn returned null');
        child.on?.('error', () => {});
        child.unref?.();
        return { spawned: true, method: 'watcher-oneshot-handoff', taskId: handed.payload.id, pendingFile: handed.filePath, watcherExe, pid: child.pid || null };
      } catch {
        try { if (handed?.filePath && fs.existsSync(handed.filePath)) fs.unlinkSync(handed.filePath); } catch {}
        if (handed) try { arch.clearActiveArchiveTask?.(payload.archiveDir); } catch {}
      }
    }
    const reqLang = resolveGuardActionLang(upd, { lang: payload.lang });
    return { spawned: false, code: 'WATCHER_REQUIRED_WIN32_SIDECAR', method: 'watcher-required', watcherRequired: true, error: getStorageMessage('watcherRequiredWin32Sidecar', reqLang) };
  }
  const scriptPath = path.join(upd.rootDir, 'sidecars', 'daemon', 'conversation-archive.mjs');
  return arch.spawnDetachedArchiveTask(payload, { scriptPath, spawnHook: _testOverrides?.spawnHook, disableWmiBreakaway: Boolean(_testOverrides?.disableWmiBreakaway) });
}

export async function scheduleOfflineArchiveTaskAndAwaitClaim(upd, arch, taskPayload, _testOverrides = null) {
  const res = scheduleOfflineArchiveTask(upd, arch, taskPayload, _testOverrides);
  if (!res?.spawned || (res.method !== 'watcher-handoff' && res.method !== 'watcher-oneshot-handoff')) return res;
  const shouldVerifyClaim = !_testOverrides || _testOverrides.verifyWatcherClaim === true || Number.isFinite(_testOverrides.watcherClaimTimeoutMs) || typeof _testOverrides.onPendingWritten === 'function';
  if (!shouldVerifyClaim || _testOverrides?.verifyWatcherClaim === false) return res;
  const claim = await awaitWatcherHandoffClaim({
    archiveDir: taskPayload.archiveDir, taskId: res.taskId, pendingFile: res.pendingFile,
    timeoutMs: _testOverrides?.watcherClaimTimeoutMs ?? 6500, pollMs: _testOverrides?.watcherClaimPollMs ?? 100,
    lang: resolveGuardActionLang(upd, { lang: taskPayload.lang }), onPendingWritten: _testOverrides?.onPendingWritten || null,
  });
  return claim.claimed ? { ...res, claimed: true } : { ...res, spawned: false, ok: false, claimed: false, code: claim.code, error: claim.error };
}

export function resolveCdpQuitTarget(upd, _testOverrides = null) {
  if (_testOverrides?.cdpPort !== undefined) return { cdpPort: Number(_testOverrides.cdpPort) || 0, cdpBrowserWsPath: String(_testOverrides.cdpBrowserWsPath || '').trim() };
  if (_testOverrides) return { cdpPort: 0, cdpBrowserWsPath: '' };
  const overridePort = upd.getOverridePort(), portFile = upd.getPortFile();
  const rawPort = overridePort || (Number(upd.getBrowserPort()) || 0) || discoverActivePort(overridePort, portFile) || 0;
  const cdpPort = Number.isInteger(Number(rawPort)) && Number(rawPort) > 0 && Number(rawPort) <= 65535 ? Number(rawPort) : 0;
  let cdpBrowserWsPath = '';
  if (cdpPort > 0 && !overridePort) {
    for (const file of (portFile ? [portFile] : resolvePortFileCandidates())) {
      try {
        const st = fs.lstatSync(file);
        if (st.isSymbolicLink() || !st.isFile() || st.size > 2048) continue;
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        const wsPath = String(lines[1] || '').trim();
        if (parseInt(String(lines[0] || '').trim(), 10) === cdpPort && wsPath.startsWith('/devtools/browser/') && !/[\r\n\s]/.test(wsPath)) {
          cdpBrowserWsPath = wsPath;
          break;
        }
      } catch {}
    }
  }
  return { cdpPort, cdpBrowserWsPath };
}

export function tryClaimArchiveInFlight(upd, arch, archiveDir, reqLang = 'en', _testOverrides = null) {
  const diskActiveLock = typeof arch?.inspectActiveArchiveTask === 'function'
    ? arch.inspectActiveArchiveTask(archiveDir, _testOverrides?.activeLockCheckOpts || _testOverrides || {})
    : { active: false };
  if (upd._archiveActionInFlight || diskActiveLock.active || (!_testOverrides && upd._archiveScheduledAt > 0 && Date.now() - upd._archiveScheduledAt < 15000)) {
    return { claimed: false, errorResult: { ok: false, code: 'ARCHIVE_IN_PROGRESS', error: getStorageMessage('archiveInProgress', reqLang) } };
  }
  upd._archiveActionInFlight = true;
  return { claimed: true, errorResult: null };
}

export function resolveValidatedArchiveBatch(arch, batches, rawInput, { reqLang = 'en', requireNonEmpty = false } = {}) {
  const list = Array.isArray(batches) ? batches : [];
  if (requireNonEmpty && list.length === 0) {
    return { ok: false, batch: null, errorResult: { ok: false, code: 'NO_BATCH', error: getStorageMessage('noArchiveBatch', reqLang), batches: [] } };
  }
  const rawBatch = typeof rawInput?.batchName === 'string' && rawInput.batchName.trim()
    ? rawInput.batchName.trim()
    : typeof rawInput?.batch === 'string' && rawInput.batch.trim() ? rawInput.batch.trim() : 'latest';
  let validatedBatch = 'latest';
  try { validatedBatch = arch.validateBatchSelector(rawBatch || 'latest'); }
  catch (err) { return { ok: false, batch: null, errorResult: { ok: false, code: 'INVALID_BATCH', error: sanitizeSecretText(err?.message || 'invalid_batch'), batches: list } }; }
  const matched = validatedBatch === 'latest' ? list[0] || null : list.find((b) => b.batchName === validatedBatch) || null;
  if (!matched) return { ok: false, batch: null, errorResult: { ok: false, code: 'BATCH_NOT_FOUND', error: 'batch_not_found', batches: list } };
  return { ok: true, batch: matched, errorResult: null };
}

export async function handleStorageAction(upd, action, _testOverrides = null, rawInput = {}) {
  let acquiredArchiveLock = false;
  const reqLang = resolveGuardActionLang(upd, rawInput);
  const arch = await ensureConversationArchive();
  if (action === 'archive-and-restart') {
    if (rawInput?.confirm !== true) return { ok: false, action, error: 'confirmation_required' };
    const lockCheckArchiveDir = _testOverrides?.archiveDir || arch.getDefaultArchiveDir();
    const lockClaim = tryClaimArchiveInFlight(upd, arch, lockCheckArchiveDir, reqLang, _testOverrides);
    if (!lockClaim.claimed) return { ...lockClaim.errorResult, action };
    acquiredArchiveLock = true;
  }
  try {
    const now = Number.isFinite(_testOverrides?.now) ? _testOverrides.now : Date.now();
    const forceFresh = Boolean(rawInput?.force);
    const labels = isFn(arch.getStorageWorkbenchLabels) ? arch.getStorageWorkbenchLabels(reqLang) : null;
    const wbLabels = labels ? { labels, wbL: [labels.summary, labels.archiveOldMain, labels.restoreBtn, labels.refreshBtn] } : {};
    const fmtMbChip = (v) => (Number(v) >= 1024 ? `${(Number(v) / 1024).toFixed(2)} GB` : `${Math.round(Number(v) || 0)} MB`);
    const fmtBatches = (list) => list.map((b) => [b.batchName, `${b.batchName} (${b.movedCount || 0}/${fmtMbChip(b.movedMb)})`]);
    const convDir = _testOverrides?.convDir || arch.getDefaultConversationsDir();
    const archiveDir = _testOverrides?.archiveDir || arch.getDefaultArchiveDir();
    const saveCatalog = async (sums, extraSignals) => {
      if (isFn(arch.saveCatalogIndexAsync)) await arch.saveCatalogIndexAsync(archiveDir, sums, { mergeExisting: true, extraSignals });
      else arch.saveCatalogIndex(archiveDir, sums, { mergeExisting: true, extraSignals });
      upd._lastStorageIndexRefreshAt = now;
    };
    const archiveScriptPath = upd?.rootDir ? path.join(upd.rootDir, 'sidecars', 'daemon', 'conversation-archive.mjs') : '';
    const writeScripts = (extra) => arch.writeHelperScripts({ scriptPath: archiveScriptPath, archiveDir, lang: reqLang, ...extra });
    const listBatches = async () => (isFn(arch.listArchiveBatchesAsync) ? await arch.listArchiveBatchesAsync(archiveDir) : arch.listArchiveBatches(archiveDir));
    let convDirMtimeMs = 0;
    try { convDirMtimeMs = (await fs.promises.stat(convDir)).mtimeMs || 0; } catch {}
    if (action === 'storage-health' && !forceFresh && upd._storageHealthCache) {
      const sameConvDir = convDirMtimeMs > 0 && upd._storageHealthConvMtimeMs === convDirMtimeMs && !upd._storageHealthCache.warn;
      const idleStreak = sameConvDir ? Math.max(0, Number(upd._storageHealthIdleStreak) || 0) : 0;
      const effectiveTtlMs = sameConvDir ? Math.min(30 * 60 * 1000, 300000 * Math.pow(2, Math.min(3, idleStreak))) : 300000;
      if (now - upd._storageHealthAt < effectiveTtlMs) return upd._storageHealthCache;
    }

    if (action === 'prepare-restore') {
      const batches = (await listBatches()).slice(0, 12);
      const batchRes = resolveValidatedArchiveBatch(arch, batches, rawInput, { reqLang, requireNonEmpty: false });
      if (!batchRes.ok) return { ...batchRes.errorResult, action, ...(batchRes.errorResult.code === 'BATCH_NOT_FOUND' && labels ? { labels } : {}) };
      const matched = batchRes.batch;
      const helpers = writeScripts({ restoreBatch: matched.batchName, writeArchiveScript: false, writeRestoreScript: true });
      const chipText = labels?.restoreReadyTpl ? labels.restoreReadyTpl.replace('{0}', matched.batchName).replace('{1}', helpers.restoreScriptPath) : `${matched.batchName}: ${helpers.restoreScriptPath}`;
      return { ok: true, action, batchName: matched.batchName, batches, wbB: fmtBatches(batches), ...helpers, chipText, clipPath: helpers.restoreScriptPath, ...wbLabels };
    }

    let liveSummaries = null, visibleMainIds = [], pageSubagents = [];
    if (isFn(arch.awaitCatalogIndexQueueAsync)) await arch.awaitCatalogIndexQueueAsync(archiveDir);
    const existingIdx = isFn(arch.loadCatalogIndexAsync) ? await arch.loadCatalogIndexAsync(archiveDir) : arch.loadCatalogIndex(archiveDir);
    const parsedUpdatedAt = existingIdx?.updatedAt ? Date.parse(existingIdx.updatedAt) : NaN;
    const idxAgeMs = Number.isFinite(parsedUpdatedAt) ? Math.max(0, now - parsedUpdatedAt) : Infinity;
    const bootSessions = upd?.getSessions?.();
    const hasActiveBootOrHealSession = bootSessions
      ? Array.from(bootSessions.values()).some((s) => s && !s.session?.closed && (s.sidebarHostVerified === false || s._healing === true || s._applyingChannels === true || Number(s._coldBootUntilMs || 0) > now))
      : false;
    const inColdBootDefer = action === 'storage-health' && !forceFresh && !rawInput?.bypassColdDefer && (rawInput?.deferColdStart === true || hasActiveBootOrHealSession);
    const mustRefreshIndex = !inColdBootDefer && (action === 'prepare-archive' || (action === 'archive-and-restart' && (!existingIdx || idxAgeMs > 300000)) || forceFresh || !existingIdx || idxAgeMs > 1800000 || (action === 'storage-health' && !upd._lastStorageIndexRefreshAt));

    if (mustRefreshIndex) {
      const warmReaderSums = upd.telemetry?.getWarmReaderSummaries?.();
      upd.telemetry?.beginActivity?.();
      try {
        const client = await upd.telemetry.ensureLsClient();
        const raw = await client.call('GetAllCascadeTrajectories', { excludeSubtrajectories: false, maxEntries: 4096, includeVisibleMainIds: true });
        if (raw?.trajectorySummaries && Object.keys(raw.trajectorySummaries).length > 0) liveSummaries = raw.trajectorySummaries;
        if (Array.isArray(raw?.visibleMainIds) && raw.visibleMainIds.length > 0) { visibleMainIds = raw.visibleMainIds; rememberVisibleMainIds(upd, visibleMainIds); }
        if (Array.isArray(raw?.discoveredSubagentIds) && raw.discoveredSubagentIds.length > 0) { pageSubagents = raw.discoveredSubagentIds; upd.telemetry.rememberDiscoveredSubagentList(pageSubagents, 'local'); }
      } catch {} finally { upd.telemetry?.endActivity?.(); }
      if (!liveSummaries && warmReaderSums && Object.keys(warmReaderSums).length > 0) liveSummaries = warmReaderSums;
      const extraSignals = await collectArchiveExtraSignalsAsync(upd, convDir, visibleMainIds, pageSubagents);
      if (Boolean(liveSummaries && Object.keys(liveSummaries).length > 0) || extraSignals.protectedMainIds.size > 0 || extraSignals.discoveredSubagents.size > 0) {
        try { await saveCatalog(liveSummaries || {}, extraSignals); } catch {}
      }
    } else {
      if (!inColdBootDefer) {
        try {
          const sessions = upd.getSessions();
          if (isFn(sessions?.values)) {
            let localEntry = null;
            for (const entry of sessions.values()) {
              if (entry && !entry.session?.closed && isFn(entry.session?.send) && resolveUsageScopeKey({ entry }) === 'local') { localEntry = entry; break; }
            }
            if (localEntry) {
              const val = await evalRendererRpcOnEntry(localEntry, 'GetAllCascadeTrajectories', { includeVisibleMainIds: true, signalsOnly: true }, 2500, { useSend: true }).catch(() => null);
              if (val?.ok && val.data) {
                const normSig = normalizeRendererSummaries(val.data);
                if (Array.isArray(normSig?.visibleMainIds) && normSig.visibleMainIds.length > 0) { visibleMainIds = normSig.visibleMainIds; rememberVisibleMainIds(upd, visibleMainIds); }
                if (Array.isArray(normSig?.discoveredSubagentIds) && normSig.discoveredSubagentIds.length > 0) { pageSubagents = normSig.discoveredSubagentIds; upd.telemetry.rememberDiscoveredSubagentList(pageSubagents, 'local'); }
              }
            }
          }
        } catch {}
      }
      const extraSignals = await collectArchiveExtraSignalsAsync(upd, convDir, visibleMainIds, pageSubagents);
      const prevEntries = existingIdx?.entries || {};
      let hasUnsavedDelta = false;
      for (const cid of extraSignals.discoveredSubagents.keys()) {
        if (!extraSignals.protectedMainIds.has(cid) && !extraSignals.chapterTitleIds.has(cid) && prevEntries[cid]?.subagent !== true) { hasUnsavedDelta = true; break; }
      }
      if (!hasUnsavedDelta) for (const mid of extraSignals.protectedMainIds) if (prevEntries[mid]?.protectedMain !== true) { hasUnsavedDelta = true; break; }
      if (hasUnsavedDelta) { try { await saveCatalog({}, extraSignals); } catch {} }
    }

    let lsMemoryMb = null, prefetchedAgyFamilyStats = null;
    if (Number.isFinite(_testOverrides?.lsMemoryMb)) lsMemoryMb = Number(_testOverrides.lsMemoryMb);
    else if (isFn(_testOverrides?.getMemoryStats)) {
      const mem = await _testOverrides.getMemoryStats();
      if (mem?.ok && Number.isFinite(mem.totalMb)) lsMemoryMb = mem.totalMb;
    } else if (!_testOverrides?.convDir) {
      if (!Number.isFinite(Number(_testOverrides?.agyFamilyMb)) && !isFn(_testOverrides?.getAgyFamilyMemoryStats) && isFn(arch.getCombinedMemoryStatsAsync)) {
        const combined = await arch.getCombinedMemoryStatsAsync();
        if (combined?.ls?.ok && Number.isFinite(combined.ls.totalMb) && combined.ls.totalMb > 0) lsMemoryMb = combined.ls.totalMb;
        if (combined?.agyFamily) prefetchedAgyFamilyStats = combined.agyFamily;
      } else {
        const mem = await arch.getLanguageServerMemoryStatsAsync();
        if (mem?.ok && Number.isFinite(mem.totalMb) && mem.totalMb > 0) lsMemoryMb = mem.totalMb;
      }
    }

    const subagentHours = Number.isFinite(Number(rawInput?.subagentMaxAgeHours)) ? Number(rawInput.subagentMaxAgeHours) : arch.AUTO_ARCHIVE_SUBAGENT_MAX_AGE_HOURS;
    const scanArgs = { convDir, archiveDir, summaries: null, subagentMaxAgeHours: subagentHours, lsMemoryMb, now };
    const scan = isFn(arch.scanConversationStorageAsync)
      ? await arch.scanConversationStorageAsync(scanArgs)
      : (await arch.awaitCatalogIndexQueueAsync?.(archiveDir), arch.scanConversationStorage(scanArgs));
    const batches = await listBatches();
    const recentBatches = batches.slice(0, 12);
    const cachedBrain = action === 'archive-and-restart' && !forceFresh && upd._storageHealthCache && now - (upd._storageHealthAt || 0) < 120000
      ? { brainMb: upd._storageHealthCache.brainMb, brainCount: upd._storageHealthCache.brainCount } : null;
    const extras = await collectStorageHealthExtrasAsync({
      convDir, scanTotalMb: scan.totalMb, lsMemoryMb: scan.lsMemoryMb, _testOverrides, cachedBrain,
      getAgyFamilyMemoryStats: prefetchedAgyFamilyStats ? async () => prefetchedAgyFamilyStats : arch.getAgyFamilyMemoryStatsAsync,
      getGoMemLimitStatusFn: getGoMemLimitStatus,
    });
    const base = buildStorageHealthBase({
      action, scan, extras, batches, recentBatches,
      lastArchiveResult: arch.readLastArchiveResult(archiveDir),
      guardState: readStorageGuardState(upd),
      autoArchiveOnExit: getAutoArchiveOnExitSetting(upd),
    });

    if (action === 'storage-detail') {
      const detailObj = { ...base, subagentMaxAgeHours: subagentHours, topConsumers: Array.isArray(scan.topConsumers) ? scan.topConsumers : [], batches: recentBatches };
      return { ...detailObj, detailText: isFn(arch.formatStorageDetailReport) ? arch.formatStorageDetailReport(detailObj, reqLang) : '', wbB: fmtBatches(recentBatches), ...wbLabels };
    }

    if (action === 'prepare-archive') {
      const mode = rawInput?.mode === 'subagents+old-main' || rawInput?.oldMain === true ? 'subagents+old-main' : 'subagents';
      if (mode === 'subagents+old-main' && rawInput?.confirm !== true) return { ok: false, action, error: 'confirmation_required', mode };
      const snapshotTargets = mode === 'subagents+old-main' ? [...(scan.archivableSubagents || []), ...(scan.archivableOldMain || [])] : [...(scan.archivableSubagents || [])];
      if (snapshotTargets.length > 0 && !_testOverrides?.skipUsageSnapshot) await snapshotUsageBeforeArchive(upd, snapshotTargets).catch(() => {});
      const helpers = writeScripts({ mode, subagentMaxAgeHours: subagentHours, writeArchiveScript: true, writeRestoreScript: mode !== 'subagents+old-main' });
      upd.invalidateStorageHealthCache();
      const totalArchCount = (base.archivableSubagentCount || 0) + (base.archivableOldMainCount || 0);
      const totalArchMb = (Number(base.archivableSubagentMb) || 0) + (Number(base.archivableOldMainMb) || 0);
      const extraChip = mode === 'subagents+old-main'
        ? (labels?.oldMainReadyTpl ? labels.oldMainReadyTpl.replace('{0}', String(totalArchCount)).replace('{1}', fmtMbChip(totalArchMb)).replace('{2}', helpers.archiveScriptPath) : `${totalArchCount} (${fmtMbChip(totalArchMb)}) · ${helpers.archiveScriptPath}`)
        : undefined;
      return { ...base, ...helpers, wbB: fmtBatches(recentBatches), ...(extraChip ? { chipText: extraChip, clipPath: helpers.archiveScriptPath } : {}), ...wbLabels };
    }

    if (action === 'archive-and-restart') {
      const siblingProbe = isFn(_testOverrides?.inspectExternalSiblingHosts)
        ? _testOverrides.inspectExternalSiblingHosts()
        : (!_testOverrides && isFn(arch.inspectExternalSiblingHosts) ? arch.inspectExternalSiblingHosts() : null);
      if (siblingProbe?.blocked) {
        const blockerList = (Array.isArray(siblingProbe.names) && siblingProbe.names.length > 0 ? siblingProbe.names : ['Antigravity IDE', 'agy.exe']).join(', ');
        let prep = null;
        if (archiveScriptPath) { try { prep = writeScripts({ mode: 'subagents', subagentMaxAgeHours: subagentHours, writeArchiveScript: true, writeRestoreScript: true }); } catch {} }
        return { ...base, ...(prep ? { ...prep, fallbackPrepared: true, clipPath: prep.archiveScriptPath } : {}), ok: false, action, code: 'EXTERNAL_HOST_RUNNING', blockers: siblingProbe.names || [], error: getStorageMessage('externalSiblingHostBlocked', reqLang, { blockers: blockerList }) };
      }
      if (_testOverrides?.forceBusy !== true) {
        const idleState = await checkActiveHostIdleState(upd, _testOverrides);
        if (!idleState?.idle) return { ok: false, action, code: 'HOST_BUSY', error: getStorageMessage('hostBusyArchive', reqLang), idleState };
      }
      const snapRes = scan.archivableSubagents?.length > 0 && !_testOverrides?.skipUsageSnapshot
        ? await snapshotUsageBeforeArchive(upd, scan.archivableSubagents, { maxFetch: 24, timeoutMs: 6000 }).catch(() => ({ fetched: 0, flushed: false }))
        : { fetched: 0, flushed: true };
      upd.telemetry.flushUsageDiskCache();
      const cdp = upd.getCdp();
      let host = null;
      if (isFn(_testOverrides?.detectHost)) host = await _testOverrides.detectHost();
      else if (isFn(cdp?.detectRunningAntigravityHost)) { try { host = await cdp.detectRunningAntigravityHost(); } catch {} }
      const cdpTarget = resolveCdpQuitTarget(upd, _testOverrides);
      const spawnRes = await scheduleOfflineArchiveTaskAndAwaitClaim(upd, arch, {
        action: 'archive-and-restart', convDir, archiveDir, hostPid: host?.pid || 0, ownDaemonPid: process.pid,
        cdpPort: cdpTarget.cdpPort, cdpBrowserWsPath: cdpTarget.cdpBrowserWsPath, exePath: host?.exePath || '',
        gracefulQuit: true, relaunch: true, includeBrain: rawInput?.includeBrain !== false, mode: 'subagents',
        subagentMaxAgeHours: subagentHours, settleMs: 4000, lang: reqLang,
      }, _testOverrides);
      let fallbackHelpers = null;
      if (!spawnRes?.spawned && spawnRes?.code === 'WATCHER_REQUIRED_WIN32_SIDECAR' && archiveScriptPath) {
        try { fallbackHelpers = writeScripts({ mode: 'subagents', subagentMaxAgeHours: subagentHours, writeArchiveScript: true, writeRestoreScript: true }); } catch {}
      }
      if (spawnRes?.spawned) { upd._autoArchiveExitRan = true; if (!_testOverrides) upd._archiveScheduledAt = Date.now(); }
      upd.invalidateStorageHealthCache();
      return {
        ...base,
        ...(fallbackHelpers ? { ...fallbackHelpers, fallbackPrepared: true, clipPath: fallbackHelpers.archiveScriptPath } : {}),
        ok: Boolean(spawnRes?.spawned),
        ...(spawnRes?.spawned ? {} : { code: spawnRes?.code || 'SPAWN_FAILED', error: spawnRes?.error || 'Failed to launch detached archive task', ...(spawnRes?.watcherRequired ? { watcherRequired: true } : {}) }),
        scheduled: Boolean(spawnRes?.spawned), method: spawnRes?.method || 'custom', snapshottedUsageCount: snapRes.fetched || 0,
      };
    }

    const unchangedHealthy = convDirMtimeMs > 0 && upd._storageHealthConvMtimeMs === convDirMtimeMs && !base.warn;
    upd._storageHealthConvMtimeMs = convDirMtimeMs;
    upd._storageHealthIdleStreak = unchangedHealthy ? Math.min(3, (Number(upd._storageHealthIdleStreak) || 0) + 1) : 0;
    upd._storageHealthCache = base;
    upd._storageHealthAt = now;
    return base;
  } catch (err) {
    return { ok: false, action, error: sanitizeSecretText(err?.message || err) };
  } finally {
    if (acquiredArchiveLock) upd._archiveActionInFlight = false;
  }
}
