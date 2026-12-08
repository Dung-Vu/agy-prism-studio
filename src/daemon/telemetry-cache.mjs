// AGY Prism Studio telemetry lazy-load & 4MB LRU disk cache engine
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GUID_RE, RPC_ROUTE_STORAGE, USAGE_CACHE_MAX_BYTES, USAGE_CACHE_MAX_PER_SCOPE,
  USAGE_CACHE_MAX_SCOPES, USAGE_CACHE_MAX_TOTAL_RECORDS,
  resolveUsageCachePath, discoverActivePort, migrateLegacyDirIfMissing,
} from './constants.mjs';
import { assertNotSymlinkSync, assertNotSymlinkAsync, writeFileAtomicSync, writeFileAtomicAsync } from './fs-atomic.mjs';
import { normalizeUsageScopeKey, sanitizeUsageRecord, hasRealUsageRecord } from './telemetry-scope.mjs';

const sha256Utf8 = (text) => crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');

export function isTelemetryDisabled(tel, cfgOverride = null) {
  try {
    const cfg = cfgOverride || tel._getCdp?.()?.readConfig?.();
    return cfg?.telemetryModule === 'off';
  } catch {
    return false;
  }
}

const ACTIVE_WINDOW_TELEMETRY_GRACE_MS = 300_000;

function hasRecentlyVisitedOpenWindow(tel, now) {
  const sessions = tel._getSessions?.();
  if (!sessions || typeof sessions.values !== 'function') return false;
  for (const entry of sessions.values()) {
    if (!entry || entry.session?.closed) continue;
    const touchedAt = entry._lastTelemetryTouchAt || 0;
    if (touchedAt > 0 && now - touchedAt < ACTIVE_WINDOW_TELEMETRY_GRACE_MS) return true;
  }
  return false;
}

export function releaseIdleTelemetry(tel, force = false) {
  const hasAny =
    tel._entryStores.size || tel._lazyStore || tel._lazyUsage ||
    tel._lazyLsClient || tel._backendSummariesCache ||
    tel._scopedTrajCache?.size || tel._usageDiskCache;
  if (!hasAny) return false;
  if (
    (tel._telemetryInFlight || 0) > 0 ||
    tel._lazyUsage?.syncing ||
    tel._lazyUsage?.ledger?.diskWrites > 0 ||
    tel._lazyUsage?.ledger?.diskSummaryPending ||
    tel._lazyStore?.background?.active
  ) return false;
  if (!force) {
    const now = Date.now();
    const idleMs = now - (tel._lastTelemetryActivityAt || 0);
    if (idleMs < 60000 || tel._usageCacheFlushPromise) return false;
    // Prune closed or genuinely expired (>5m) window stores first while keeping recently visited open windows warm.
    for (const [entry, slot] of [...tel._entryStores.entries()]) {
      const lastUsedAt = slot?.lastUsedAt || entry?._lastTelemetryTouchAt || 0;
      if (entry?.session?.closed || !lastUsedAt || now - lastUsedAt >= ACTIVE_WINDOW_TELEMETRY_GRACE_MS) {
        disposeEntryMetrics(tel, entry);
      }
    }
    if (tel._entryStores.size > 0 || hasRecentlyVisitedOpenWindow(tel, now)) return false;
  }
  for (const entry of [...tel._entryStores.keys()]) disposeEntryMetrics(tel, entry);
  const storeClient = tel._lazyStore?.client || null;
  const lsClient = tel._lazyLsClient && tel._lazyLsClient !== storeClient ? tel._lazyLsClient : null;
  const targets = [tel._lazyUsage, tel._lazyStore, lsClient];
  tel._lazyUsage = null;
  tel._lazyUsagePromise = null;
  tel._lazyStore = null;
  tel._lazyLsClient = null;
  tel._lazyLsClientPromise = null;
  tel._backendSummariesCache = null;
  tel._backendSummariesAt = 0;
  tel._scopedTrajCache?.clear?.();
  tel._scopedTrajInFlight?.clear?.();
  flushUsageDiskCache(tel);
  tel._lastFlushedUsageSha256 = '';
  tel._syncFlushRecoveryJson = null;
  // Always invalidate in-flight async flush generation even if memory cache is already empty, preventing late overwrites after release
  if (tel._usageCacheFlushPromise || tel._usageCacheTimer) {
    if (tel._usageCacheTimer) {
      clearTimeout(tel._usageCacheTimer);
      tel._usageCacheTimer = null;
    }
    invalidateInFlightUsageFlush(tel);
  }
  tel._usageDiskCache = null;
  for (const svc of targets) {
    if (!svc) continue;
    try {
      if (typeof svc.dispose === 'function') svc.dispose();
      else if (typeof svc.close === 'function') svc.close();
    } catch {}
  }
  return true;
}

const TELEMETRY_REDLINE_SEGS = new Set(['conversations_archive', 'prism-knowledge-space', 'antigravity-spark']);

function resolveSafeTelemetryEnvOverride(rawEnv, homeDir) {
  if (typeof rawEnv !== 'string' || !rawEnv.trim() || rawEnv.includes('\0')) return null;
  const candidate = path.resolve(rawEnv.trim());
  const segs = candidate.split(/[\\/]+/).filter(Boolean).map((s) => s.toLowerCase());
  if (segs.some((s) => TELEMETRY_REDLINE_SEGS.has(s))) return null;
  if (!segs.includes('telemetry') && !segs.includes('agy-prism-studio')) return null;
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const allowedRoots = [path.join(homeDir, '.gemini'), os.tmpdir()];
  if (process.platform === 'darwin') allowedRoots.push('/tmp', '/private/tmp');
  const candNorm = norm(candidate);
  const matchedRoot = allowedRoots.find((root) => {
    const r = norm(root);
    if (candNorm === r) return false;
    const pfx = r.endsWith(path.sep) ? r : r + path.sep;
    return candNorm.startsWith(pfx);
  });
  if (!matchedRoot) return null;
  let cur = candidate;
  const stopNorm = norm(matchedRoot);
  for (let depth = 0; depth < 64; depth += 1) {
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return null;
    } catch (err) {
      if (err && err.code !== 'ENOENT') return null;
    }
    if (norm(cur) === stopNorm) return candidate;
    const up = path.dirname(cur);
    if (!up || up === cur) break;
    cur = up;
  }
  return null;
}

export function resolveTelemetryDataDir(tel) {
  if (tel._telemetryDataDir) return tel._telemetryDataDir;
  const home = os.homedir();
  const rawEnv = process.env.AG_PRISM_TELEMETRY_DIR || process.env.AGY_PRISM_STUDIO_TELEMETRY_DIR || '';
  const envDir = rawEnv ? resolveSafeTelemetryEnvOverride(rawEnv, home) : null;
  const dir = envDir || path.join(home, '.gemini', 'antigravity', 'sidecar_data', 'agy-prism-studio', 'telemetry');
  if (!envDir) {
    const legacyDir = path.join(home, '.gemini', 'antigravity', 'sidecar_data', 'obsidian-prism', 'telemetry');
    migrateLegacyDirIfMissing(legacyDir, dir, path.join(home, '.gemini'));
  }
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {}
  tel._telemetryDataDir = dir;
  return dir;
}

export function syncClientCdpPort(tel, clientOrStore) {
  if (!clientOrStore) return null;
  const activePort = discoverActivePort(tel._overridePort, tel._portFile);
  if (activePort) {
    if (typeof clientOrStore.setCdpPort === 'function') {
      clientOrStore.setCdpPort(activePort);
    } else {
      clientOrStore.cdpPort = activePort;
      if (clientOrStore.client) clientOrStore.client.cdpPort = activePort;
    }
  }
  return activePort;
}

export async function ensureLazyDesktopUsage(tel) {
  if (tel._lazyUsage || !tel._lazyStore) return tel._lazyUsage;
  if (tel._lazyUsagePromise) return tel._lazyUsagePromise;
  const p = (async () => {
    const telemetryDataDir = resolveTelemetryDataDir(tel);
    const usageModUrl = new URL('../../vendor/pulse-dashboard/sidecars/panel/usage.mjs', import.meta.url);
    const { DesktopUsage } = await import(usageModUrl.href);
    if (tel._lazyUsage) return tel._lazyUsage;
    if (!tel._lazyStore) return null;
    tel._lazyUsage = new DesktopUsage(tel._lazyStore, { dataDir: telemetryDataDir });
    tel._lazyStore.onTrajectory = (scope, id, raw, options) =>
      typeof tel._lazyUsage.ingestLive === 'function'
        ? tel._lazyUsage.ingestLive(scope, id, raw, options)
        : tel._lazyUsage.ingest(scope, id, raw);
    tel._lazyStore.onBackgroundResult = (scope, id, jobDb, options) =>
      typeof tel._lazyUsage.ingestDisk === 'function'
        ? tel._lazyUsage.ingestDisk(scope, id, jobDb, options)
        : undefined;
    return tel._lazyUsage;
  })();
  tel._lazyUsagePromise = p;
  try {
    return await p;
  } finally {
    if (tel._lazyUsagePromise === p) tel._lazyUsagePromise = null;
  }
}

function createRendererHistory() {
  const records = new Map();
  return {
    load(scope, id) { return records.get(scope + '/' + id); },
    save(scope, id, metrics, { isCurrent }) {
      if (!isCurrent()) return null;
      const key = scope + '/' + id;
      const record = { metrics, savedAt: new Date().toISOString() };
      records.delete(key);
      records.set(key, record);
      if (records.size > 32) records.delete(records.keys().next().value);
      return record;
    },
    clear() { records.clear(); },
  };
}

export function disposeEntryMetrics(tel, entry) {
  const slot = tel._entryStores.get(entry);
  if (!slot) return;
  tel._entryStores.delete(entry);
  return slot.storePromise.then(store => {
    store.history.clear();
    store.dispose();
  }, () => {});
}

export async function ensureMetricsCollector(tel, entry = null) {
  const now = Date.now();
  tel._lastTelemetryActivityAt = now;
  if (entry) entry._lastTelemetryTouchAt = now;
  if (tel._customMetricsProvider) return tel._customMetricsProvider;
  const scopeKey = entry && tel.resolveEntryScopeKey(entry);
  const isolated = entry && (scopeKey !== 'local' || entry._usageScopeVerified !== true);
  let store;
  let isolatedSlot = null;
  if (isolated) {
    const documentGeneration = entry.sidebarDocument;
    let slot = tel._entryStores.get(entry);
    if (slot?.documentGeneration !== documentGeneration || slot?.scopeKey !== scopeKey) {
      disposeEntryMetrics(tel, entry);
      const owns = () => tel._entryStores.get(entry) === slot && entry.sidebarDocument === documentGeneration && !entry.session.closed;
      const storePromise = import('../../vendor/pulse-dashboard/sidecars/panel/store.mjs').then(({ MetricsStore }) => {
        if (!owns()) throw new Error('renderer_document_replaced');
        const client = tel.createScopedRendererClient(entry, scopeKey, { strictEntry: true, metricsStore: true });
        return new MetricsStore(client, {
          owns, quotaScopeKey: scopeKey === 'local' ? 'unverified' : scopeKey,
          background: null, transcripts: null,
          history: createRendererHistory(),
        });
      });
      slot = { documentGeneration, scopeKey, storePromise, lastUsedAt: now };
      tel._entryStores.set(entry, slot);
    } else {
      slot.lastUsedAt = now;
    }
    isolatedSlot = slot;
    store = await slot.storePromise;
  } else {
    if (entry) disposeEntryMetrics(tel, entry);
    if (!tel._lazyStore) {
      const { MetricsStore } = await import('../../vendor/pulse-dashboard/sidecars/panel/store.mjs');
      const activePort = discoverActivePort(tel._overridePort, tel._portFile);
      tel._lazyStore ??= new MetricsStore({
        dataDir: resolveTelemetryDataDir(tel),
        rendererRpc: (m, b) => {
          const ctx = RPC_ROUTE_STORAGE.getStore();
          return tel.invokeRendererLsRpc(m, b, ctx && ctx.owner === tel ? { ...ctx, scopeKey: ctx.scopeKey || 'local' } : { scopeKey: 'local' });
        },
        quotaGuard: tel._quotaForceRefreshGuard,
        ...(activePort ? { cdpPort: activePort } : {}),
      });
    }
    store = tel._lazyStore;
  }
  return async (input) => {
    const callNow = Date.now();
    tel._lastTelemetryActivityAt = callNow;
    if (entry) entry._lastTelemetryTouchAt = callNow;
    if (isolatedSlot) isolatedSlot.lastUsedAt = callNow;
    if (!isolated) syncClientCdpPort(tel, store);
    const safeId = input?.conversationId && GUID_RE.test(input.conversationId) ? input.conversationId : null;
    const snapParams = {
      conversationId: safeId,
      force: Boolean(input?.force),
      freshContext: Boolean(input?.freshContext),
      quotaRefresh: Boolean(input?.quotaRefresh),
      selectLatest: input?.selectLatest === false ? false : true,
      includeConversations: input?.includeConversations !== false,
    };
    const base = !isolated && entry
      ? await RPC_ROUTE_STORAGE.run({ owner: tel, preferredEntry: entry, scopeKey: 'local' }, () => store.snapshot(snapParams))
      : await store.snapshot(snapParams);
    if (isolated && !store.owned()) throw new Error('renderer_document_replaced');
    let usageSnap = null;
    if (!isolated && input?.includeUsage === true) {
      if (!tel._lazyUsage) {
        await ensureLazyDesktopUsage(tel).catch(() => null);
      }
      if (tel._lazyUsage) {
        if (input?.force) void tel._lazyUsage.sync(true);
        usageSnap = await tel._lazyUsage
          .snapshot({ groups: Array.isArray(base?.groups) ? base.groups : null })
          .catch(() => null);
      }
    }
    const transportMode = store.client?.server?.mode === 'renderer-proxy' ? 'renderer-proxy' : '';
    const scopeTag = isolated && scopeKey && scopeKey !== 'local' ? { scopeKey } : {};
    return { ...base, ...(transportMode ? { transport: transportMode } : {}), ...scopeTag, usage: usageSnap };
  };
}

export async function ensureLsClient(tel) {
  if (tel._lazyLsClient) {
    syncClientCdpPort(tel, tel._lazyLsClient);
    return tel._lazyLsClient;
  }
  if (tel._lazyStore && tel._lazyStore.client) {
    tel._lazyLsClient = tel._lazyStore.client;
    tel._lazyLsClient.setScopeResolver?.(() => tel.resolveActiveRpcScope());
    syncClientCdpPort(tel, tel._lazyLsClient);
    return tel._lazyLsClient;
  }
  if (tel._lazyLsClientPromise) return tel._lazyLsClientPromise;
  const p = (async () => {
    const activePort = discoverActivePort(tel._overridePort, tel._portFile);
    const clientModUrl = new URL('../../vendor/pulse-dashboard/sidecars/panel/client.mjs', import.meta.url);
    const { AntigravityClient } = await import(clientModUrl.href);
    if (tel._lazyLsClient) {
      syncClientCdpPort(tel, tel._lazyLsClient);
      return tel._lazyLsClient;
    }
    if (tel._lazyStore && tel._lazyStore.client) {
      tel._lazyLsClient = tel._lazyStore.client;
      tel._lazyLsClient.setScopeResolver?.(() => tel.resolveActiveRpcScope());
      syncClientCdpPort(tel, tel._lazyLsClient);
      return tel._lazyLsClient;
    }
    tel._lazyLsClient = new AntigravityClient({
      rendererRpc: (m, b) => tel.invokeRendererLsRpc(m, b),
      scopeResolver: () => tel.resolveActiveRpcScope(),
      quotaGuard: tel._quotaForceRefreshGuard,
      ...(activePort ? { cdpPort: activePort } : {}),
    });
    return tel._lazyLsClient;
  })();
  tel._lazyLsClientPromise = p;
  try {
    return await p;
  } finally {
    if (tel._lazyLsClientPromise === p) tel._lazyLsClientPromise = null;
  }
}

export function resolveActiveUsageCachePath(tel) {
  if (typeof tel._usageCacheFile === 'string' && tel._usageCacheFile.trim()) {
    return path.resolve(tel._usageCacheFile.trim());
  }
  return resolveUsageCachePath(tel._usageCachePathOpt);
}

export function loadUsageDiskCache(tel) {
  if (tel._usageDiskCache instanceof Map) return tel._usageDiskCache;
  const scopesMap = new Map();
  const cacheFile = resolveActiveUsageCachePath(tel);
  let healedAny = false;
  const parseScopeEntries = (obj) => {
    const m = new Map();
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return m;
    for (const [k, v] of Object.entries(obj)) {
      if (m.size >= USAGE_CACHE_MAX_PER_SCOPE) break;
      const sc = Number(v?.stepCount || 0);
      const lm = Number(v?.lastModifiedSec || 0);
      const dbMtimeSec = Number(v?.dbMtimeSec || 0);
      const dbSize = Number(v?.dbSize || 0);
      if (
        GUID_RE.test(k) &&
        v &&
        v.record?.days &&
        lm > 0 &&
        (sc > 0 || (dbMtimeSec > 0 && dbSize > 0) || hasRealUsageRecord(v.record))
      ) {
        const clean = sanitizeUsageRecord(k, v.record);
        if (clean !== v.record) healedAny = true;
        m.set(k.toLowerCase(), {
          stepCount: Math.max(0, sc),
          lastModifiedSec: lm,
          ...(dbMtimeSec > 0 ? { dbMtimeSec } : {}),
          ...(dbSize > 0 ? { dbSize } : {}),
          record: clean,
        });
      }
    }
    return m;
  };
  try {
    const dir = path.dirname(cacheFile);
    if (fs.existsSync(cacheFile)) {
      const dirStat = fs.lstatSync(dir);
      const lst = fs.lstatSync(cacheFile);
      if (!dirStat.isSymbolicLink() && dirStat.isDirectory() && !lst.isSymbolicLink() && lst.isFile() && lst.size > 0 && lst.size <= USAGE_CACHE_MAX_BYTES) {
        const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          if (raw.version === 2 && raw.scopes && typeof raw.scopes === 'object' && !Array.isArray(raw.scopes)) {
            for (const [rawScope, bucketObj] of Object.entries(raw.scopes)) {
              if (scopesMap.size >= USAGE_CACHE_MAX_SCOPES) break;
              const sc = normalizeUsageScopeKey(rawScope);
              if (!sc) continue;
              const parsedBucket = parseScopeEntries(bucketObj);
              if (parsedBucket.size > 0) scopesMap.set(sc, parsedBucket);
            }
          } else {
            const localBucket = parseScopeEntries(raw);
            if (localBucket.size > 0) scopesMap.set('local', localBucket);
          }
        }
      }
    }
  } catch {}
  tel._usageDiskCache = scopesMap;
  if (healedAny) scheduleUsageCacheFlush(tel);
  return scopesMap;
}

function scheduleUsageCacheFlush(tel) {
  tel._usageCacheDirty = true;
  if (!tel._usageCacheTimer) {
    tel._usageCacheTimer = setTimeout(() => { tel._usageCacheTimer = null; void flushUsageDiskCacheAsync(tel); }, 1500);
    tel._usageCacheTimer.unref?.();
  }
}

export function getUsageDiskCacheScope(tel, scopeKey = 'local', create = false) {
  const safeScope = normalizeUsageScopeKey(scopeKey) || 'local';
  const scopesMap = loadUsageDiskCache(tel);
  let bucket = scopesMap.get(safeScope);
  if (!bucket && create) {
    bucket = new Map();
    scopesMap.set(safeScope, bucket);
    while (scopesMap.size > USAGE_CACHE_MAX_SCOPES) {
      const oldestKey = scopesMap.keys().next().value;
      if (oldestKey === safeScope) break;
      scopesMap.delete(oldestKey);
    }
  }
  return bucket || new Map();
}

function computeUsageRecordDigest(rec) {
  if (!rec || typeof rec !== 'object') return '';
  let dayCount = 0;
  let totalTok = 0;
  let totalCalls = 0;
  const days = rec.days;
  if (days && typeof days === 'object' && !Array.isArray(days)) {
    for (const k in days) {
      if (!Object.prototype.hasOwnProperty.call(days, k)) continue;
      const d = days[k];
      dayCount += 1;
      if (d && typeof d === 'object') {
        totalTok += Number(d.total || d.tokens || 0) || 0;
        totalCalls += Number(d.calls || 0) || 0;
      }
    }
  }
  return `${rec.cascadeId || ''}|${rec.stepCount || 0}|${rec.lastModifiedSec || 0}|${rec.dbMtimeSec || 0}|${rec.dbSize || 0}|${rec.calls || 0}|${rec.subagent ? 1 : 0}|${rec.parentId || ''}|${rec.title || ''}|${rec.workspace || ''}|${dayCount}:${totalTok}:${totalCalls}`;
}

function isPlainValueEqual(a, b, depth = 0) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (depth > 12) return false;
  const isArrA = Array.isArray(a);
  if (isArrA !== Array.isArray(b)) return false;
  if (isArrA) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!isPlainValueEqual(a[i], b[i], depth + 1)) return false;
    }
    return true;
  }
  let countA = 0;
  for (const k in a) {
    if (!Object.prototype.hasOwnProperty.call(a, k) || a[k] === undefined) continue;
    countA += 1;
    if (!Object.prototype.hasOwnProperty.call(b, k) || b[k] === undefined) return false;
    if (!isPlainValueEqual(a[k], b[k], depth + 1)) return false;
  }
  let countB = 0;
  for (const k in b) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || b[k] === undefined) continue;
    countB += 1;
  }
  return countA === countB;
}

function isUsageCacheEntryEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    (a.stepCount || 0) !== (b.stepCount || 0) ||
    (a.lastModifiedSec || 0) !== (b.lastModifiedSec || 0) ||
    (a.dbMtimeSec || 0) !== (b.dbMtimeSec || 0) ||
    (a.dbSize || 0) !== (b.dbSize || 0)
  ) {
    return false;
  }
  if (a.record === b.record) return true;
  if (!a.record || !b.record || typeof a.record !== 'object' || typeof b.record !== 'object') return false;
  if (computeUsageRecordDigest(a.record) !== computeUsageRecordDigest(b.record)) return false;
  return isPlainValueEqual(a.record, b.record, 0);
}

export function putUsageDiskCache(tel, id, stepCount, lastModifiedSec, record, scopeKey = 'local', diskMeta = null) {
  if (!id || !GUID_RE.test(id) || !record?.days) return;
  const cleanRec = sanitizeUsageRecord(id, record);
  const sc = Math.max(0, Number(stepCount || cleanRec.stepCount || 0));
  const lm = Math.max(0, Number(lastModifiedSec || cleanRec.lastModifiedSec || 0));
  const dbMtimeSec = Math.max(0, Number(diskMeta?.dbMtimeSec || cleanRec.dbMtimeSec || 0));
  const dbSize = Math.max(0, Number(diskMeta?.dbSize || cleanRec.dbSize || 0));
  if (lm <= 0 || (sc <= 0 && !(dbMtimeSec > 0 && dbSize > 0) && !hasRealUsageRecord(cleanRec))) return;
  const safeScope = normalizeUsageScopeKey(scopeKey) || 'local';
  const bucket = getUsageDiskCacheScope(tel, safeScope, true);
  const key = id.toLowerCase();
  const existing = bucket.get(key);
  if (existing && hasRealUsageRecord(existing.record) && !hasRealUsageRecord(cleanRec)) {
    const cleanExisting = sanitizeUsageRecord(id, existing.record);
    const nextReal = {
      ...existing,
      ...(dbMtimeSec > 0 ? { dbMtimeSec } : {}),
      ...(dbSize > 0 ? { dbSize } : {}),
      record: cleanExisting,
    };
    if (!isUsageCacheEntryEqual(existing, nextReal)) {
      bucket.set(key, nextReal);
      tel._usageCacheDirty = true;
    }
    return;
  }
  const nextRecord =
    dbMtimeSec > 0 || dbSize > 0
      ? { ...cleanRec, ...(dbMtimeSec > 0 ? { dbMtimeSec } : {}), ...(dbSize > 0 ? { dbSize } : {}) }
      : cleanRec;
  const nextEntry = {
    stepCount: sc,
    lastModifiedSec: lm,
    ...(dbMtimeSec > 0 ? { dbMtimeSec } : existing?.dbMtimeSec > 0 ? { dbMtimeSec: existing.dbMtimeSec } : {}),
    ...(dbSize > 0 ? { dbSize } : existing?.dbSize > 0 ? { dbSize: existing.dbSize } : {}),
    record: nextRecord,
  };
  // Field-equality dirty-diff guard: never mark _usageCacheDirty or trigger fsync when unchanged
  if (existing && isUsageCacheEntryEqual(existing, nextEntry)) return;
  bucket.set(key, nextEntry);
  scheduleUsageCacheFlush(tel);
}

function isUsageCacheSubagentEntry(key, val) {
  const rec = val?.record;
  if (!rec || typeof rec !== 'object') return 0;
  const self = String(key || rec.cascadeId || '').trim().toLowerCase();
  const pid = String(rec.parentId || '').trim().toLowerCase();
  const rid = String(rec.rootId || rec.rootConversationId || '').trim().toLowerCase();
  if ((pid && pid === self) || (!pid && rid && rid === self)) return 0;
  return (pid && pid !== self) || (rid && rid !== self) || rec.subagent ? 1 : 0;
}

const compareUsageCacheEntryPriority = (aK, aV, bK, bV) =>
  isUsageCacheSubagentEntry(aK, aV) - isUsageCacheSubagentEntry(bK, bV) ||
  (bV?.lastModifiedSec || 0) - (aV?.lastModifiedSec || 0);

const maxLastModifiedSec = (entries) => entries.reduce((m, [, v]) => Math.max(m, v?.lastModifiedSec || 0), 0);

export function buildUsageDiskCacheSerialized(tel) {
  const normalizedScopes = [];
  let totalCount = 0;
  for (const [rawScope, bucket] of tel._usageDiskCache.entries()) {
    const sc = normalizeUsageScopeKey(rawScope);
    if (!sc || !(bucket instanceof Map) || bucket.size === 0) continue;
    let entries = Array.from(bucket.entries());
    entries.sort((a, b) => compareUsageCacheEntryPriority(a[0], a[1], b[0], b[1]));
    if (entries.length > USAGE_CACHE_MAX_PER_SCOPE) {
      entries = entries.slice(0, USAGE_CACHE_MAX_PER_SCOPE);
      tel._usageDiskCache.set(sc, new Map(entries));
    }
    const newestSec = maxLastModifiedSec(entries);
    normalizedScopes.push({ scope: sc, entries, newestSec });
    totalCount += entries.length;
  }
  normalizedScopes.sort((a, b) => b.newestSec - a.newestSec);
  if (normalizedScopes.length > USAGE_CACHE_MAX_SCOPES) {
    normalizedScopes.length = USAGE_CACHE_MAX_SCOPES;
  }

  if (totalCount > USAGE_CACHE_MAX_TOTAL_RECORDS) {
    const allItems = [];
    for (const s of normalizedScopes) {
      for (const [k, v] of s.entries) allItems.push({ scope: s.scope, key: k, val: v });
    }
    allItems.sort((a, b) => compareUsageCacheEntryPriority(a.key, a.val, b.key, b.val));
    const kept = allItems.slice(0, USAGE_CACHE_MAX_TOTAL_RECORDS);
    const byScope = new Map();
    for (const it of kept) {
      let arr = byScope.get(it.scope);
      if (!arr) {
        arr = [];
        byScope.set(it.scope, arr);
      }
      arr.push([it.key, it.val]);
    }
    normalizedScopes.length = 0;
    for (const [sc, entries] of byScope.entries()) {
      normalizedScopes.push({ scope: sc, entries, newestSec: maxLastModifiedSec(entries) });
    }
  }

  normalizedScopes.sort((a, b) => (b.newestSec || 0) - (a.newestSec || 0));
  const buildPayload = () => {
    const scopesObj = Object.create(null);
    for (const s of normalizedScopes) {
      if (!s.entries.length) continue;
      const bucketObj = Object.create(null);
      for (const [k, v] of s.entries) bucketObj[k] = v;
      scopesObj[s.scope] = bucketObj;
    }
    return JSON.stringify({ version: 2, scopes: scopesObj });
  };
  let serialized = buildPayload();
  while (Buffer.byteLength(serialized, 'utf8') > USAGE_CACHE_MAX_BYTES) {
    let trimmed = false;
    for (const s of normalizedScopes) {
      if (s.entries.length > 1) {
        s.entries = s.entries.slice(0, Math.max(1, Math.floor(s.entries.length * 0.8)));
        trimmed = true;
      }
    }
    if (!trimmed) {
      for (let i = normalizedScopes.length - 1; i >= 0; i--) {
        if (normalizedScopes[i].entries.length > 0) {
          normalizedScopes[i].entries.pop();
          trimmed = true;
          break;
        }
      }
    }
    if (!trimmed) break;
    serialized = buildPayload();
  }
  return Buffer.byteLength(serialized, 'utf8') <= USAGE_CACHE_MAX_BYTES ? serialized : null;
}

function bumpUsageFlushGen(tel) {
  const next = Math.max(tel._usageCacheFlushGen || 0, tel._usageCacheFlushEpoch || 0) + 1;
  tel._usageCacheFlushGen = next;
  tel._usageCacheFlushEpoch = next;
  return next;
}

function invalidateInFlightUsageFlush(tel) {
  const gen = bumpUsageFlushGen(tel);
  if (tel._usageCacheFlushPromise) {
    if (!(tel._usageCacheRetiredPromises instanceof Set)) {
      tel._usageCacheRetiredPromises = new Set();
    }
    const stale = tel._usageCacheFlushPromise;
    tel._usageCacheRetiredPromises.add(stale);
    stale
      .finally(() => {
        tel._usageCacheRetiredPromises?.delete?.(stale);
        if (!tel._usageCacheRetiredPromises || tel._usageCacheRetiredPromises.size === 0) {
          tel._syncFlushRecoveryJson = null;
        }
      })
      .catch(() => {});
    tel._usageCacheFlushPromise = null;
  }
  return gen;
}

export function flushUsageDiskCache(tel) {
  if (tel._usageCacheTimer) {
    clearTimeout(tel._usageCacheTimer);
    tel._usageCacheTimer = null;
  }
  const hadInFlight = Boolean(tel._usageCacheFlushPromise);
  if (!tel._usageCacheDirty && !hadInFlight) return;
  // Bump flushGen/epoch and detach any in-flight async flush first so stale async writes abort before rename/copyFile
  invalidateInFlightUsageFlush(tel);
  if (!(tel._usageDiskCache instanceof Map)) {
    tel._usageCacheDirty = false;
    return;
  }
  tel._usageCacheDirty = false;
  try {
    const cacheFile = resolveActiveUsageCachePath(tel);
    const dir = path.dirname(cacheFile);
    assertNotSymlinkSync(cacheFile, 'usage cache file');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    assertNotSymlinkSync(dir, 'usage cache directory');
    const serialized = buildUsageDiskCacheSerialized(tel);
    if (serialized !== null) {
      const digest = sha256Utf8(serialized);
      if (tel._lastFlushedUsageSha256 === digest && fs.existsSync(cacheFile)) {
        return;
      }
      writeFileAtomicSync(cacheFile, serialized, { mode: 0o600 });
      tel._lastFlushedUsageSha256 = digest;
      // Only hold transient recovery JSON while an invalidated async write is still in flight
      tel._syncFlushRecoveryJson = tel._usageCacheRetiredPromises?.size > 0 ? serialized : null;
    }
  } catch {
    tel._usageCacheDirty = true;
  }
}

export function flushUsageDiskCacheAsync(tel) {
  if (tel._usageCacheTimer) {
    clearTimeout(tel._usageCacheTimer);
    tel._usageCacheTimer = null;
  }
  if (tel._usageCacheFlushPromise) {
    return tel._usageCacheFlushPromise;
  }
  if (!tel._usageCacheDirty || !(tel._usageDiskCache instanceof Map)) return Promise.resolve();
  tel._usageCacheDirty = false;
  const flushGen = bumpUsageFlushGen(tel);
  const isStale = () => flushGen !== tel._usageCacheFlushGen || flushGen !== tel._usageCacheFlushEpoch;
  const cacheFile = resolveActiveUsageCachePath(tel);
  const dir = path.dirname(cacheFile);
  let serialized = null;
  try {
    serialized = buildUsageDiskCacheSerialized(tel);
  } catch {
    return Promise.resolve();
  }
  if (serialized === null) return Promise.resolve();
  const digest = sha256Utf8(serialized);
  const task = (async () => {
    try {
      await assertNotSymlinkAsync(cacheFile, 'usage cache file');
      if (isStale()) return;
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
      await assertNotSymlinkAsync(dir, 'usage cache directory');
      if (isStale()) return;
      if (tel._lastFlushedUsageSha256 === digest) {
        try {
          await fs.promises.access(cacheFile);
          return;
        } catch {}
      }
      if (isStale()) return;
      const wrote = await writeFileAtomicAsync(cacheFile, serialized, {
        mode: 0o600,
        shouldAbort: isStale,
      });
      if (wrote) {
        if (!isStale()) {
          tel._lastFlushedUsageSha256 = digest;
        } else if (
          typeof tel._syncFlushRecoveryJson === 'string' &&
          tel._syncFlushRecoveryJson &&
          tel._lastFlushedUsageSha256 !== digest
        ) {
          // Extreme libuv threadpool race fallback: if a stale rename completed after a sync write, immediately write back the latest confirmed snapshot
          const latestGen = tel._usageCacheFlushGen;
          const latestJson = tel._syncFlushRecoveryJson;
          await writeFileAtomicAsync(cacheFile, latestJson, {
            mode: 0o600,
            shouldAbort: () => latestGen !== tel._usageCacheFlushGen || latestGen !== tel._usageCacheFlushEpoch,
          });
        }
      }
    } catch {
    } finally {
      if (tel._usageCacheFlushPromise === task) {
        tel._usageCacheFlushPromise = null;
      }
      if (!tel._usageCacheFlushPromise && tel._usageCacheDirty && tel._usageDiskCache instanceof Map) {
        void flushUsageDiskCacheAsync(tel);
      }
    }
  })();
  tel._usageCacheFlushPromise = task;
  return task;
}
