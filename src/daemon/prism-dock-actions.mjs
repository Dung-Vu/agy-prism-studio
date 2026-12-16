// AGY Prism Studio -- Prism Dock RPC action handlers (Windows + macOS only, 0 DLC/Updater/Proxy/Thought/Enhancer)
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { getDefaultArchiveDir } from '../../sidecars/daemon/conversation-archive.mjs';
import { sanitizeLogLine } from '../../sidecars/daemon/redact.mjs';
import { assertNotSymlinkSync, writeFileAtomicSync } from './fs-atomic.mjs';
import {
  filterValidPreferencePatch,
  handleSnapshotAndResetAction,
  isObject,
  safeConfig,
} from './prism-dock-reset.mjs';
import {
  disableModule,
  enableModule,
  getModulesCatalog,
  readDockWidthPx,
  undoModuleDisable,
} from './module-lifecycle-service.mjs';
import { formatDockHumanError } from './dock-human-errors.mjs';
import { isAutomatedTestRuntime } from './pid-lock.mjs';
import { purgeComposerDraftsFileSync } from './composer-drafts-store.mjs';

const require = createRequire(import.meta.url);
const { reconcileConfigAliases } = require('../config/schema.cjs');

const FAILURE_CODES = /^[a-z][a-z0-9_-]{0,63}$/i;
const ARCHIVE_BUSY_CODES = new Set(['archive_busy', 'archive_in_progress', 'archive_scheduled']);
const ARCHIVE_SPAWN_FAILED_CODES = new Set(['archive_spawn_failed', 'spawn_failed', 'watcher_handoff_failed']);
const LLM_DELETE_UNDOS = new Map();
const LLM_UNDO_MS = 20_000;

function extractSafeBackendReason(error, code) {
  if (typeof error !== 'string') return '';
  const cleaned = sanitizeLogLine(error).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === code || cleaned === 'Unknown Prism Dock action') return '';
  if (FAILURE_CODES.test(cleaned)) return '';
  if (/(?:^|\s)(?:at\s+\S+\s+\(|(?:TypeError|ReferenceError|SyntaxError|RangeError|EvalError|URIError):)/i.test(cleaned)) return '';
  return cleaned.length > 240 ? `${cleaned.slice(0, 237)}...` : cleaned;
}

export function withDockHumanError(result, locale, action) {
  if (result?.ok !== false) return result;
  const { stack: _stack, humanError: previous, error, reason, fallback, cleanup, ...details } = result;
  const code = [details.code, error, reason].find((value) => typeof value === 'string' && FAILURE_CODES.test(value));
  const prevCode = typeof previous?.code === 'string' && FAILURE_CODES.test(previous.code) ? previous.code : code;
  const rawFriendly = prevCode?.replaceAll('-', '_');
  const lowerFriendly = String(rawFriendly || '').toLowerCase();
  let friendlyCode = rawFriendly;
  if (['EACCES', 'EPERM', 'ENOSPC', 'EROFS', 'EIO'].includes(code)) friendlyCode = 'config_write_failed';
  else if (lowerFriendly === 'host_busy') friendlyCode = 'host_busy';
  else if (ARCHIVE_BUSY_CODES.has(lowerFriendly)) friendlyCode = 'archive_busy';
  else if (lowerFriendly === 'watcher_required_win32_sidecar' || details.watcherRequired === true) friendlyCode = 'watcher_required_win32_sidecar';
  else if (ARCHIVE_SPAWN_FAILED_CODES.has(lowerFriendly)) friendlyCode = 'archive_spawn_failed';
  else if (['TimeoutError', 'ETIMEDOUT', 'timeout'].includes(rawFriendly)) friendlyCode = 'timeout';
  if (action.startsWith('host-bridge-')) friendlyCode = 'host_bridge_unavailable';
  const hasRichPrev = Boolean(
    (!action || action.startsWith('llm-')) &&
    isObject(previous) &&
    typeof previous.what === 'string' && previous.what &&
    typeof previous.why === 'string' && previous.why &&
    typeof previous.action === 'string' && previous.action &&
    typeof previous.message === 'string' && previous.message
  );
  let humanError = hasRichPrev ? previous : formatDockHumanError(friendlyCode, details, locale);
  if (!hasRichPrev && humanError.code === 'unknown_error' && lowerFriendly !== 'unknown_error') {
    const safeReason = extractSafeBackendReason(error, code);
    if (safeReason) {
      humanError = { ...humanError, why: safeReason, message: `${humanError.what} ${safeReason} ${humanError.action}` };
    }
  }
  const safeDetail = (value) => {
    if (!isObject(value)) return value;
    const { error: detailError, stack: _detailStack, ...fields } = value;
    return detailError ? { ...fields, error: humanError.message } : fields;
  };
  return {
    ...details,
    code: code || humanError.code,
    ...(typeof reason === 'string' && FAILURE_CODES.test(reason) ? { reason } : {}),
    error: (code && code === error) || error === 'Unknown Prism Dock action' || (hasRichPrev && typeof error === 'string' && error)
      ? error
      : humanError.message,
    ...(fallback ? { fallback: safeDetail(fallback) } : {}),
    ...(cleanup ? { cleanup: safeDetail(cleanup) } : {}),
    humanError,
  };
}

function resolveSafeArchiveDir(ctx) {
  const raw = typeof ctx?.archiveDir === 'string' && ctx.archiveDir.trim() ? ctx.archiveDir.trim() : getDefaultArchiveDir();
  if (!raw || typeof raw !== 'string' || raw.includes('\0')) throw new Error('Invalid archive directory path');
  const resolved = path.resolve(raw);
  assertNotSymlinkSync(resolved, 'archive directory');
  if (!fs.existsSync(resolved)) fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('Archive path is not a regular directory');
  return resolved;
}

// Windows + macOS ONLY (0 Linux openers)
async function openArchiveDirectory(ctx) {
  let resolvedDir = '';
  try {
    resolvedDir = resolveSafeArchiveDir(ctx);
  } catch (err) {
    return { ok: false, opened: false, code: 'open_archive_dir_failed', archiveDir: resolvedDir, error: String(err?.message || 'open_archive_dir_failed') };
  }
  if (typeof ctx?.openArchiveDirImpl === 'function') {
    try {
      const custom = await ctx.openArchiveDirImpl(resolvedDir);
      if (custom?.ok === false) return { ok: false, opened: false, code: 'open_archive_dir_failed', archiveDir: resolvedDir, error: custom.error || 'open_archive_dir_failed' };
      return { ok: true, opened: true, archiveDir: resolvedDir };
    } catch (err) {
      return { ok: false, opened: false, code: 'open_archive_dir_failed', archiveDir: resolvedDir, error: String(err?.message || 'open_archive_dir_failed') };
    }
  }
  const plat = ctx?.platform || process.platform;
  const cmdSpec = plat === 'win32'
    ? { cmd: 'explorer.exe', args: [resolvedDir], opts: { windowsHide: false } }
    : plat === 'darwin'
      ? { cmd: 'open', args: [resolvedDir], opts: {} }
      : null;
  if (!cmdSpec) return { ok: false, opened: false, code: 'open_archive_dir_failed', archiveDir: resolvedDir, error: 'Unsupported platform' };
  const execFn = typeof ctx?.execFileImpl === 'function' ? ctx.execFileImpl : execFile;
  return await new Promise((resolve) => {
    try {
      execFn(cmdSpec.cmd, cmdSpec.args, cmdSpec.opts, (err) => {
        if (!err) { resolve({ ok: true, opened: true, archiveDir: resolvedDir }); return; }
        if (plat === 'win32' && err.code === 1 && err.errno === undefined) {
          resolve({ ok: true, opened: true, archiveDir: resolvedDir });
          return;
        }
        resolve({ ok: false, opened: false, code: 'open_archive_dir_failed', archiveDir: resolvedDir, error: String(err?.message || 'open_archive_dir_failed') });
      });
    } catch (err) {
      resolve({ ok: false, opened: false, code: 'open_archive_dir_failed', archiveDir: resolvedDir, error: String(err?.message || 'open_archive_dir_failed') });
    }
  });
}

function writeConfig(env, cfg) {
  if (typeof env.ctx.writeConfig === 'function') env.ctx.writeConfig(cfg);
  else {
    const file = path.join(env.baseDir, 'config.json');
    assertNotSymlinkSync(file, 'config.json');
    writeFileAtomicSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  }
  env.markConfig(cfg);
}

function resolveServices(ctx) {
  return ctx?.channelServices || ctx?.rpc?.channelOrchestrator?.services || null;
}

async function resolveAiStore(env) {
  if (env.ctx?.aiProfileStore) return env.ctx.aiProfileStore;
  const services = resolveServices(env.ctx);
  if (typeof services?.ensureAiProfileStore === 'function') {
    return await services.ensureAiProfileStore().catch(() => null);
  }
  return null;
}

async function resolveSuggesterSvc(env) {
  if (env.ctx?.suggesterService) return env.ctx.suggesterService;
  const services = resolveServices(env.ctx);
  if (typeof services?.ensureSuggesterService === 'function') {
    return await services.ensureSuggesterService().catch(() => null);
  }
  return null;
}

function buildDockLlmState(store, cfg) {
  const san = typeof store?.getSanitizedConfig === 'function' ? store.getSanitizedConfig() : { profiles: [], activeProfileId: '' };
  const profiles = Array.isArray(san.profiles) ? san.profiles.map((p) => ({
    id: p.id,
    name: p.name || p.id,
    baseUrl: p.baseUrl || '',
    defaultModel: p.model || '',
    model: p.model || '',
    hasApiKey: Boolean(p.hasApiKey),
    maskedKey: p.maskedKey || '',
    enabled: p.enabled !== false,
  })) : [];
  const activeId = san.activeProfileId || profiles[0]?.id || '';
  const suggEnabled = cfg?.suggesterModule === 'on' || cfg?.suggesterModule === true;
  return {
    profiles,
    activeProfileId: activeId,
    bindings: {
      suggester: {
        enabled: suggEnabled,
        profileId: activeId,
        modelOverride: '',
        status: suggEnabled && !activeId ? 'PAUSED_NEEDS_PROFILE' : (suggEnabled ? 'ACTIVE' : 'OFF'),
      },
    },
  };
}

function publishLlmUndo(record) {
  if (LLM_DELETE_UNDOS.size >= 16) {
    const oldest = LLM_DELETE_UNDOS.keys().next().value;
    clearTimeout(LLM_DELETE_UNDOS.get(oldest)?.timer);
    LLM_DELETE_UNDOS.delete(oldest);
  }
  record.timer = setTimeout(() => LLM_DELETE_UNDOS.delete(record.token), LLM_UNDO_MS).unref();
  LLM_DELETE_UNDOS.set(record.token, record);
}

async function handleLlmAction(action, payload, env) {
  const store = await resolveAiStore(env);
  if (!store) return { ok: false, code: 'bridge_offline', error: 'AI profile store is unavailable' };
  const cfg = env.readConfig();
  const draft = isObject(payload.profile) ? payload.profile : isObject(payload.draft) ? payload.draft : payload;

  if (action === 'llm-state') {
    return { ok: true, ...buildDockLlmState(store, cfg) };
  }
  if (action === 'llm-fetch-models') {
    return await store.fetchModels({
      profileId: draft.id || draft.profileId || payload.profileId,
      baseUrl: draft.baseUrl,
      apiKey: draft.apiKey,
      allowInsecureHttp: Boolean(draft.allowInsecureHttp),
      lang: payload.locale,
    });
  }
  if (action === 'llm-test-profile') {
    return await store.testConnection({
      profileId: draft.id || draft.profileId || payload.profileId,
      baseUrl: draft.baseUrl,
      apiKey: draft.apiKey,
      model: draft.defaultModel || draft.model,
      allowInsecureHttp: Boolean(draft.allowInsecureHttp),
      lang: payload.locale,
    });
  }
  if (action === 'llm-save-profile' || action === 'llm-validate-and-save') {
    const rawStore = store.loadStore();
    const list = Array.isArray(rawStore.profiles) ? rawStore.profiles.map((p) => ({ ...p })) : [];
    const targetId = typeof draft.id === 'string' && draft.id.trim() ? draft.id.trim() : `p_${Date.now().toString(36)}`;
    const idx = list.findIndex((p) => p.id === targetId);
    const entry = {
      id: targetId,
      name: String(draft.name || '').trim() || targetId,
      baseUrl: String(draft.baseUrl || '').trim(),
      model: String(draft.defaultModel || draft.model || '').trim(),
      ...(typeof draft.apiKey === 'string' && draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : { keepExistingKey: draft.clearApiKey !== true }),
      ...(draft.allowInsecureHttp !== undefined ? { allowInsecureHttp: Boolean(draft.allowInsecureHttp) } : {}),
    };
    if (action === 'llm-validate-and-save' && payload.skipProbe !== true && draft.skipProbe !== true) {
      const probe = await store.testConnection({
        profileId: idx >= 0 ? targetId : undefined,
        baseUrl: entry.baseUrl,
        apiKey: entry.apiKey,
        model: entry.model,
        allowInsecureHttp: Boolean(entry.allowInsecureHttp),
        lang: payload.locale,
      });
      if (!probe?.ok) {
        return { ok: false, code: probe?.code || 'auth_invalid', error: probe?.error || 'Connection validation failed' };
      }
    }
    if (idx >= 0) list[idx] = { ...list[idx], ...entry };
    else list.push(entry);
    const saved = store.saveConfig({ profiles: list, activeProfileId: rawStore.activeProfileId || targetId });
    if (saved?.ok === false) return { ok: false, code: 'invalid_url', error: saved.error || 'Failed to save profile' };
    return { ok: true, id: targetId, ...buildDockLlmState(store, env.readConfig()) };
  }
  if (action === 'llm-delete-profile') {
    const id = String(payload.id ?? payload.profileId ?? '').trim();
    const rawStore = store.loadStore();
    const list = Array.isArray(rawStore.profiles) ? rawStore.profiles.map((p) => ({ ...p })) : [];
    const idx = list.findIndex((p) => p.id === id);
    if (idx < 0) return { ok: false, code: 'profile_not_found', error: 'Profile not found' };
    const [removed] = list.splice(idx, 1);
    const nextActive = rawStore.activeProfileId === id ? (list[0]?.id || '') : rawStore.activeProfileId;
    const saved = store.saveConfig({ profiles: list, activeProfileId: nextActive });
    if (saved?.ok === false) return { ok: false, code: 'config_write_failed', error: saved.error };
    const token = randomUUID();
    publishLlmUndo({ token, profile: removed, prevActiveId: rawStore.activeProfileId });
    return { ok: true, deletedId: id, undoToken: token, ...buildDockLlmState(store, env.readConfig()) };
  }
  if (action === 'llm-undo-delete') {
    const rec = LLM_DELETE_UNDOS.get(payload.undoToken);
    if (!rec) return { ok: false, code: 'INVALID_UNDO_TOKEN', error: 'Undo token invalid or expired' };
    clearTimeout(rec.timer);
    LLM_DELETE_UNDOS.delete(rec.token);
    const rawStore = store.loadStore();
    const list = Array.isArray(rawStore.profiles) ? rawStore.profiles.filter((p) => p.id !== rec.profile.id) : [];
    list.push(rec.profile);
    store.saveConfig({ profiles: list, activeProfileId: rec.prevActiveId || rec.profile.id });
    return { ok: true, restoredId: rec.profile.id, ...buildDockLlmState(store, env.readConfig()) };
  }
  if (action === 'llm-save-bindings') {
    const bindings = payload.bindings ?? payload.patch ?? payload;
    const sug = isObject(bindings?.suggester) ? bindings.suggester : null;
    if (sug && typeof sug.profileId === 'string') {
      store.saveConfig({ activeProfileId: sug.profileId.trim() });
    }
    let refreshed = false;
    if (sug && typeof sug.enabled === 'boolean') {
      const nextCfg = { ...cfg, suggesterModule: sug.enabled ? 'on' : 'off' };
      writeConfig(env, nextCfg);
      refreshed = await env.refresh();
    }
    return { ok: true, ...buildDockLlmState(store, env.readConfig()), refreshed };
  }
  return undefined;
}

async function handleSuggesterMaintenance(action, payload, env) {
  if (!action.startsWith('suggester-')) return undefined;
  const svc = await resolveSuggesterSvc(env);
  if (!svc) return { ok: false, code: 'bridge_offline', error: 'Prompt suggester service is unavailable' };
  const readStats = async () => {
    if (typeof svc.getPublicState === 'function') {
      const st = await svc.getPublicState();
      return { ttlMinutes: Number(st?.config?.ttlMinutes) || 15, cacheCount: Number(st?.cacheCount) || 0 };
    }
    const cfg = typeof svc.loadConfig === 'function' ? svc.loadConfig() : {};
    return { ttlMinutes: Number(cfg?.ttlMinutes) || 15, cacheCount: Number(svc._memCache?.size) || 0 };
  };
  if (action === 'suggester-prefs-get') return { ok: true, ...(await readStats()) };
  if (action === 'suggester-prefs-save') {
    const rawTtl = Number(payload.ttlMinutes);
    if (!Number.isFinite(rawTtl)) return { ok: false, code: 'invalid_config', error: 'Invalid ttlMinutes' };
    const ttlMinutes = Math.max(1, Math.min(120, Math.round(rawTtl)));
    if (typeof svc.saveConfig === 'function') svc.saveConfig({ ttlMinutes });
    else if (typeof svc.handleAction === 'function') await svc.handleAction('save-config', { ttlMinutes });
    return { ok: true, ...(await readStats()) };
  }
  if (action === 'suggester-cache-stats') {
    const st = await readStats();
    return { ok: true, count: st.cacheCount, cacheCount: st.cacheCount, ttlMinutes: st.ttlMinutes };
  }
  if (action === 'suggester-clear-cache') {
    const res = typeof svc.clearCache === 'function'
      ? svc.clearCache()
      : typeof svc.handleAction === 'function'
        ? await svc.handleAction('clear-cache', {})
        : { ok: true, cleared: 0 };
    return { ok: res?.ok !== false, cleared: Number(res?.cleared) || 0, count: 0, cacheCount: 0 };
  }
  return undefined;
}

function purgeComposerDraftsIfDisabled(ctx, prevCfg, nextCfg) {
  const wasOn = prevCfg?.composerDrafts === 'on' || prevCfg?.composerDrafts === true;
  const isOn = nextCfg?.composerDrafts === 'on' || nextCfg?.composerDrafts === true;
  if (!wasOn || isOn) return;
  try {
    if (typeof ctx?.rpc?.channelOrchestrator?.releaseComposerDraftsOnOff === 'function') {
      ctx.rpc.channelOrchestrator.releaseComposerDraftsOnOff({ purge: true });
    } else if (ctx?.composerDraftsStore?.purgeDraftsSync) {
      ctx.composerDraftsStore.purgeDraftsSync();
    } else if (!isAutomatedTestRuntime() || ctx?.composerDraftsFile) {
      purgeComposerDraftsFileSync(ctx?.composerDraftsFile ? { filePath: ctx.composerDraftsFile } : {});
    }
  } catch {}
}

async function invokeRepoActionWithFallback(ctx, reqPayload, offlineError) {
  const runner = typeof ctx.executeRepoAction === 'function'
    ? ctx.executeRepoAction
    : typeof ctx.rpc?.invokeExecuteRepoAction === 'function'
      ? (req) => ctx.rpc.invokeExecuteRepoAction(req)
      : null;
  if (!runner) return { ok: false, code: 'bridge_offline', error: offlineError };
  return await runner(reqPayload);
}

export async function handleDockActions(action, payload, env) {
  const { baseDir, configDir, ctx } = env;
  if (action.startsWith('llm-')) return handleLlmAction(action, payload, env);
  const sugResult = await handleSuggesterMaintenance(action, payload, env);
  if (sugResult !== undefined) return sugResult;
  const resetHooks = {
    writeConfig,
    afterConfigWrite: (_env, prevCfg, nextCfg) => purgeComposerDraftsIfDisabled(ctx, prevCfg, nextCfg),
  };
  const resetResult = await handleSnapshotAndResetAction(action, payload, env, resetHooks);
  if (resetResult !== undefined) return resetResult;
  const moduleId = typeof (payload.moduleId ?? payload.id) === 'string' ? (payload.moduleId ?? payload.id).trim() : '';

  switch (action) {
    case 'get-state':
    case 'dock-state':
    case 'config': {
      const current = env.readConfig();
      return { ok: true, config: safeConfig(current), dockWidthPx: readDockWidthPx(current) };
    }
    case 'dock-set-width': {
      if (typeof payload.widthPx !== 'number' || !Number.isFinite(payload.widthPx)) {
        return { ok: false, code: 'invalid_dock_width' };
      }
      const dockWidthPx = Math.max(380, Math.min(560, Math.round(payload.widthPx)));
      const current = env.readConfig();
      const nextCfg = { ...current, dockWidthPx };
      writeConfig(env, nextCfg);
      return { ok: true, dockWidthPx, config: safeConfig(nextCfg), refreshed: await env.refresh() };
    }
    case 'modules-catalog':
    case 'module-catalog': {
      const modules = getModulesCatalog(baseDir, env.readConfig(), { configDir });
      return { ok: true, modules };
    }
    case 'module-disable': {
      const prevCfg = env.readConfig();
      const result = disableModule(baseDir, moduleId, prevCfg, { configDir, clearCache: payload.clearCache === true });
      env.markConfig(result.config);
      purgeComposerDraftsIfDisabled(ctx, prevCfg, result.config);
      return { ...result, refreshed: await env.refresh() };
    }
    case 'module-enable': {
      const result = enableModule(baseDir, moduleId, env.readConfig(), { configDir });
      env.markConfig(result.config);
      return { ...result, refreshed: await env.refresh() };
    }
    case 'module-undo': {
      const result = undoModuleDisable(baseDir, payload.undoToken, env.readConfig(), { configDir });
      env.markConfig(result.config);
      return { ...result, refreshed: await env.refresh() };
    }
    case 'ai-clear-keys': {
      const store = await resolveAiStore(env);
      let clearedCount = 0;
      if (store) {
        const raw = store.loadStore();
        const nextProfiles = (raw.profiles || []).map((p) => {
          if (p.apiKey) clearedCount += 1;
          return { ...p, apiKey: '', keepExistingKey: false };
        });
        store.saveConfig({ profiles: nextProfiles, activeProfileId: raw.activeProfileId });
      }
      const prevCfg = env.readConfig();
      const nextCfg = { ...prevCfg, suggesterModule: 'off' };
      writeConfig(env, nextCfg);
      return {
        ok: true,
        clearedCount,
        apiKeysCleared: true,
        config: safeConfig(nextCfg),
        state: store ? buildDockLlmState(store, nextCfg) : null,
        refreshed: await env.refresh(),
      };
    }
    case 'archive-and-restart': {
      const reqPayload = { ...payload, action: 'archive-and-restart', confirm: payload.confirm === true };
      delete reqPayload._testOverrides;
      delete reqPayload.forceBusy;
      delete reqPayload.convDir;
      delete reqPayload.archiveDir;
      return await invokeRepoActionWithFallback(ctx, reqPayload, 'Archive service is unavailable');
    }
    case 'gomemlimit-apply':
    case 'memory-flush-cache': {
      const reqPayload = { ...payload, action };
      delete reqPayload._testOverrides;
      return await invokeRepoActionWithFallback(ctx, reqPayload, 'Daemon service is unavailable');
    }
    case 'open-archive-dir':
      return await openArchiveDirectory(ctx);
    case 'config-patch': {
      const rawEntries = isObject(payload.entries) ? payload.entries : (isObject(payload.patch) ? payload.patch : (isObject(payload.config) ? payload.config : null));
      const patchInput = rawEntries || (typeof payload.key === 'string' ? { [payload.key]: payload.value } : null);
      if (!isObject(patchInput)) return { ok: false, code: 'invalid_config' };
      const prevCfg = env.readConfig();
      const orch = ctx.rpc?.channelOrchestrator;
      if (typeof orch?.updateConfigBatchWithResult === 'function') {
        const res = orch.updateConfigBatchWithResult(patchInput);
        if (!res.ok) return { ok: false, code: res.error || 'config_write_failed', config: safeConfig(res.config || env.readConfig()) };
        purgeComposerDraftsIfDisabled(ctx, prevCfg, res.config);
        return { ok: true, config: safeConfig(res.config), refreshed: await env.refresh() };
      }
      const { patch: validPatch, appliedKeys, rejectedKeys } = filterValidPreferencePatch(patchInput);
      if (!appliedKeys.length) return { ok: false, code: 'empty_config_patch', appliedKeys, rejectedKeys };
      const nextCfg = { ...prevCfg, ...reconcileConfigAliases(validPatch) };
      try { writeConfig(env, nextCfg); } catch { return { ok: false, code: 'config_write_failed', config: safeConfig(env.readConfig()) }; }
      purgeComposerDraftsIfDisabled(ctx, prevCfg, nextCfg);
      return { ok: true, appliedKeys, rejectedKeys, config: safeConfig(nextCfg), refreshed: await env.refresh() };
    }
    default:
      return undefined;
  }
}
