// AGY Prism Studio table-driven Binding RPC dispatcher and unified main-frame context auth guard (Tier 2, composed class)
import { sanitizeSecretText } from '../../sidecars/daemon/redact.mjs';
import {
  METRICS_BINDING,
  REPO_BINDING,
  USAGE_BINDING,
  INLINE_DIFF_BINDING,
  OMNI_BINDING,
  SIDEBAR_BINDING,
  WALLPAPER_BINDING,
  SUGGESTER_BINDING,
  PARTITIONS_BINDING,
  DRAFTS_BINDING,
  PRISM_DOCK_BINDING,
  WALLPAPER_MAX_PAYLOAD_BYTES,
  WALLPAPER_ALLOWED_ACTIONS,
  SUGGESTER_MAX_PAYLOAD_BYTES,
  SUGGESTER_ALLOWED_ACTIONS,
} from './constants.mjs';
import { serializeJsonForEval, formatJsonArgForEval } from './fs-atomic.mjs';
import { isAutomatedTestRuntime } from './pid-lock.mjs';
import { INLINE_DIFF_MAX_PAYLOAD_BYTES, INLINE_DIFF_MAX_URI_LENGTH } from './inline-diff-filter.mjs';
import { readSafeInlineDiff, checkInlineDiffPath } from './inline-diff-service.mjs';
import { deliverPeriodicPickerFullToEntry } from './channel-sync-engine.mjs';
import { buildMetricsBindingReply } from './metrics-delta.mjs';
import { handleProjectPartitionsBinding } from './project-partitions-rpc.mjs';
import { handleComposerDraftsBinding } from './composer-drafts-rpc.mjs';
import { handlePrismDockBinding } from './prism-dock-rpc.mjs';

// Unified fire-and-forget callback dispatch: enforces returnByValue:false / awaitPromise:false and trailing ;void 0 to prevent V8 Inspector objectId leaks
function sendFireAndForgetEval(session, expr, executionContextId = null, timeoutMs = 0, { rethrow = false } = {}) {
  if (!session || session.closed || !expr) return Promise.resolve();
  let trimmed = String(expr).trim();
  while (trimmed.endsWith(';')) trimmed = trimmed.slice(0, -1).trimEnd();
  const params = {
    expression: `${trimmed};void 0`,
    returnByValue: false,
    awaitPromise: false,
  };
  if (typeof executionContextId === 'number' && executionContextId > 0) {
    params.contextId = executionContextId;
  }
  const p = timeoutMs > 0 ? session.send('Runtime.evaluate', params, timeoutMs) : session.send('Runtime.evaluate', params);
  return rethrow ? p : p.catch(() => {});
}

/**
 * Baseline validation for shared main-frame execution context (fail-closed).
 */
export function isTrustedMainFrameBindingCall(entry, executionContextId) {
  if (!entry) return false;
  const hasCtxId = typeof executionContextId === 'number';
  const contexts = entry.contextFrames instanceof Map ? entry.contextFrames : null;
  const meta = hasCtxId && contexts ? contexts.get(executionContextId) : null;

  if (meta) {
    if (meta.isDefault !== true) return false;
    if (meta.type && meta.type !== 'default') return false;
    if (!entry.mainFrameId || !meta.frameId || meta.frameId !== entry.mainFrameId) return false;
    return true;
  }

  if (entry.hasFrameTree || entry.mainFrameId) return false;
  if (contexts && contexts.size > 0) return false;
  if (hasCtxId) return false;
  if (!isAutomatedTestRuntime()) return false;
  return true;
}

/**
 * Unified trusted host context guard: validates liveness, sidebarHostVerified, default main-frame context, docGen generation, and sidebarHostContextId.
 */
export function isTrustedHostContext(entry, ctxId, expectedDocGen = null, opts = {}) {
  const { stopped = false, expectedContext = undefined, requireTrackedFrames = false, strictContextType = false } = opts;
  if (stopped || !entry || entry.session?.closed) return false;
  if (entry.sidebarHostVerified !== true) return false;

  const contexts = entry.contextFrames instanceof Map ? entry.contextFrames : null;
  const hasTrackedFrames = Boolean(entry.hasFrameTree || entry.mainFrameId || (contexts && contexts.size > 0));

  if (!requireTrackedFrames && !hasTrackedFrames) {
    if (!isTrustedMainFrameBindingCall(entry, ctxId)) return false;
    return isAutomatedTestRuntime();
  }

  if (typeof ctxId !== 'number' || !contexts) return false;
  const currentMeta = contexts.get(ctxId);
  if (!currentMeta) return false;
  if (expectedContext !== undefined && currentMeta !== expectedContext) return false;
  if (currentMeta.isDefault !== true) return false;
  if (strictContextType ? currentMeta.type !== 'default' : currentMeta.type && currentMeta.type !== 'default') {
    return false;
  }
  if (!entry.mainFrameId || currentMeta.frameId !== entry.mainFrameId) return false;

  if (typeof entry.sidebarDocument === 'number') {
    if (typeof entry.sidebarVerifiedDocument === 'number' && entry.sidebarVerifiedDocument !== entry.sidebarDocument) {
      return false;
    }
    if (expectedDocGen !== null && entry.sidebarDocument !== expectedDocGen) {
      return false;
    }
    if (typeof currentMeta.docGen === 'number' && currentMeta.docGen !== entry.sidebarDocument) {
      return false;
    }
  }

  if (typeof entry.sidebarHostContextId === 'number' && entry.sidebarHostContextId !== ctxId) {
    return false;
  }

  return true;
}

export function resolveTrustedBroadcastContextId(other) {
  if (!other || other.session?.closed || other.sidebarHostVerified !== true) {
    return { ok: false, contextId: undefined };
  }
  const contexts = other.contextFrames instanceof Map ? other.contextFrames : null;
  const hasTrackedFrames = Boolean(other.hasFrameTree || other.mainFrameId || (contexts && contexts.size > 0));
  if (!hasTrackedFrames) {
    return isAutomatedTestRuntime()
      ? { ok: true, contextId: typeof other.sidebarHostContextId === 'number' ? other.sidebarHostContextId : undefined }
      : { ok: false, contextId: undefined };
  }
  if (!isTrustedHostContext(other, other.sidebarHostContextId, null, { requireTrackedFrames: true })) {
    return { ok: false, contextId: undefined };
  }
  return { ok: true, contextId: other.sidebarHostContextId };
}

function makeHostGuard(entry, ctxId) {
  const expectedContext = typeof ctxId === 'number' ? entry?.contextFrames?.get(ctxId) : undefined;
  const expectedDocGen = typeof entry?.sidebarDocument === 'number' ? entry.sidebarDocument : null;
  return () => isTrustedHostContext(entry, ctxId, expectedDocGen, { expectedContext });
}

async function handleSettingBinding(rpc, entry, payload, executionContextId) {
  if (typeof payload !== 'string' || payload.length > 8192) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  if (!parsed || typeof parsed !== 'object') return;
  const checkCtx = makeHostGuard(entry, executionContextId);
  const reqId = Number.isSafeInteger(parsed.id) && parsed.id >= 0 ? parsed.id : null;
  const reply = async (res) => {
    if (reqId !== null && checkCtx() && !entry?.session?.closed) {
      await sendFireAndForgetEval(
        entry.session,
        `window.__agPrismSettingResolve?.(${reqId | 0},${formatJsonArgForEval(res)})`,
        executionContextId
      );
    }
    return res;
  };
  try {
    if (parsed.action === 'request-settings-panel') {
      await rpc.channelOrchestrator.deliverSettingsChannelToEntry(entry, executionContextId);
      return;
    }
    if (parsed.action === 'request-home-studio-panel') {
      await rpc.channelOrchestrator.deliverHomeStudioChannelToEntry(entry, executionContextId);
      return;
    }
    if (parsed.action === 'request-periodic-picker') {
      await deliverPeriodicPickerFullToEntry(rpc.channelOrchestrator, entry, executionContextId);
      return;
    }
    if (parsed.action === 'request-mascot-stage') {
      await rpc.channelOrchestrator.deliverMascotStageToEntry(entry, executionContextId);
      return;
    }
    const orch = rpc.channelOrchestrator;
    const isBatch = parsed.action === 'patch-batch' && parsed.entries && typeof parsed.entries === 'object';
    const patch = isBatch ? parsed.entries : { [parsed.key]: parsed.value };
    let res;
    if (typeof orch.updateConfigBatchWithResult === 'function') {
      res = orch.updateConfigBatchWithResult(patch);
    } else {
      const ok = Boolean(
        isBatch && typeof orch.updateConfigBatch === 'function'
          ? orch.updateConfigBatch(parsed.entries)
          : orch.updateConfigSetting(parsed.key, parsed.value)
      );
      res = { ok, config: rpc.getCdp?.()?.readConfig?.() || null, ...(ok ? {} : { error: 'config_write_failed' }) };
    }
    if (res?.ok) {
      if (entry && Number.isSafeInteger(parsed.clientEpoch) && parsed.clientEpoch > 0) {
        entry.pendingAckEpoch = Math.max(Number(entry.pendingAckEpoch || 0), parsed.clientEpoch);
      }
      try { await rpc.invokeBroadcastConfigRefresh(); } catch {}
    }
    return await reply(res || { ok: false, config: rpc.getCdp?.()?.readConfig?.() || null, error: 'config_write_failed' });
  } catch {
    return await reply({ ok: false, config: rpc.getCdp?.()?.readConfig?.() || null, error: 'config_write_failed' });
  }
}

async function handleRepoBinding(rpc, entry, payload, executionContextId) {
  const checkCtx = makeHostGuard(entry, executionContextId);
  if (!checkCtx() || typeof payload !== 'string' || payload.length > 4096) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  const reqId = parsed && Number.isSafeInteger(parsed.id) ? parsed.id : null;
  const action = parsed?.action || parsed?.type || parsed?.input?.action || parsed?.payload?.action || '';
  const inputPayload = parsed?.input && typeof parsed.input === 'object' && !Array.isArray(parsed.input)
    ? { ...parsed.input }
    : parsed?.payload && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload) ? { ...parsed.payload } : {};
  delete inputPayload._testOverrides;
  delete inputPayload.forceBusy;
  delete inputPayload.convDir;
  delete inputPayload.archiveDir;

  const passthroughKeys = [
    'confirm', 'purgeData', 'force', 'version',
    'value', 'batchName', 'batch', 'lang', 'mode', 'oldMain', 'hours', 'listOnly',
    'autoArchiveOnExit', 'settings',
  ];
  for (const k of passthroughKeys) {
    if (inputPayload[k] === undefined && parsed?.[k] !== undefined) inputPayload[k] = parsed[k];
  }
  if (inputPayload.version === undefined && typeof parsed?.input === 'string') inputPayload.version = parsed.input;

  const result = action === 'request-mascot-stage'
    ? await rpc.channelOrchestrator.deliverMascotStageToEntry(entry, executionContextId)
    : await rpc.invokeExecuteRepoAction({ ...inputPayload, action });
  if (reqId !== null && checkCtx()) {
    const safeId = Number(reqId) | 0;
    const payloadExpr = formatJsonArgForEval(result);
    const expr = `(() => {
      const r = ${payloadExpr};
      if (window.__agPrismRepoBridge && typeof window.__agPrismRepoBridge.resolve === 'function') {
        window.__agPrismRepoBridge.resolve(${safeId}, r);
      } else if (typeof window.__agPrismRepoResolve === 'function') {
        window.__agPrismRepoResolve(${safeId}, r);
      }
    })()`;
    await sendFireAndForgetEval(entry.session, expr, executionContextId);
  }
}

async function handleMetricsBinding(rpc, entry, payload, executionContextId) {
  const checkCtx = makeHostGuard(entry, executionContextId);
  if (!checkCtx() || typeof payload !== 'string' || payload.length > 4096) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  const reqId = parsed && Number.isSafeInteger(parsed.id) ? parsed.id : null;
  if (!reqId) return;

  const tel = rpc.telemetrySubsystem;
  let result;
  if (!tel._customMetricsProvider && tel.isDisabled()) {
    tel.releaseIdle(true);
    result = { connection: 'disabled', speed: null, groups: [] };
  } else {
    tel.beginActivity();
    try {
      const collector = await tel.ensureMetricsCollector(entry);
      result = await collector(parsed.input || {});
    } catch (err) {
      result = { connection: 'offline', error: sanitizeSecretText(err?.message || 'Metrics unavailable'), speed: null, groups: [] };
    } finally {
      tel.endActivity();
      if (!tel._customMetricsProvider && tel.isDisabled() && tel._telemetryInFlight === 0) {
        tel.releaseIdle(true);
      }
    }
  }
  if (!checkCtx()) return;
  result = buildMetricsBindingReply(result, parsed?.input);
  const safeId = Number(reqId) | 0;
  const expr = `window.__agPrismMetricsResolve && window.__agPrismMetricsResolve(${safeId}, ${formatJsonArgForEval(result)})`;
  await sendFireAndForgetEval(entry.session, expr, executionContextId);
}

async function handleUsageBinding(rpc, entry, payload, executionContextId) {
  const checkCtx = makeHostGuard(entry, executionContextId);
  if (!checkCtx() || typeof payload !== 'string' || payload.length > 65536) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  const reqId = parsed && Number.isSafeInteger(parsed.id) ? parsed.id : null;
  if (reqId === null) return;
  const tel = rpc.telemetrySubsystem;
  let result;
  if (!tel._customMetricsProvider && tel.isDisabled?.()) {
    tel.releaseIdle?.(true);
    result = { ok: false, disabled: true, records: [] };
  } else {
    tel.beginActivity();
    try {
      const reqScopeKey = typeof parsed.scopeKey === 'string' && parsed.scopeKey.trim() ? parsed.scopeKey.trim() : '';
      result = await tel.fetchUsageRollupBatch(parsed.items, { action: parsed.action || 'fetch-batch', includeSummaries: Boolean(parsed.includeSummaries), entry, ...(reqScopeKey ? { scopeKey: reqScopeKey } : {}) });
    } catch (err) {
      result = { ok: false, error: sanitizeSecretText(err?.message || err), records: [] };
    } finally {
      tel.endActivity();
      if (!tel._customMetricsProvider && tel.isDisabled?.() && tel._telemetryInFlight === 0) tel.releaseIdle?.(true);
    }
  }
  if (checkCtx()) {
    const resolveExpr = `window.__agPrismUsageResolve && window.__agPrismUsageResolve(${Number(reqId) | 0}, ${formatJsonArgForEval(result)})`;
    await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
  }
}

async function handleInlineDiffBinding(_rpc, entry, payload, executionContextId) {
  const initialCtx = typeof executionContextId === 'number' ? entry.contextFrames?.get(executionContextId) : undefined;
  const expectedDocGen = typeof entry.sidebarDocument === 'number' ? entry.sidebarDocument : null;
  const checkCtx = () =>
    isTrustedHostContext(entry, executionContextId, expectedDocGen, {
      expectedContext: initialCtx,
      requireTrackedFrames: true,
    });
  if (!checkCtx()) return;
  if (typeof payload !== 'string' || payload.length > INLINE_DIFF_MAX_PAYLOAD_BYTES) return;
  if (Buffer.byteLength(payload, 'utf8') > INLINE_DIFF_MAX_PAYLOAD_BYTES) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  const rawId = parsed.id !== undefined ? parsed.id : parsed.reqId;
  if (!Number.isSafeInteger(rawId) || rawId < 0) return;
  if (parsed.action !== 'readInlineDiff' && parsed.action !== 'checkPath') return;

  const reqId = serializeJsonForEval(Math.trunc(Number(rawId)));
  let resp;
  if (parsed.action === 'checkPath') {
    const rawTarget = typeof parsed.path === 'string' ? parsed.path : typeof parsed.uri === 'string' ? parsed.uri : '';
    if (!rawTarget || rawTarget.length > INLINE_DIFF_MAX_URI_LENGTH) return;
    try {
      resp = await checkInlineDiffPath({
        path: parsed.path,
        uri: parsed.uri,
        workspaceRoot: parsed.workspaceRoot,
        fallbackWorkspaceRoot: typeof entry?.workspaceRoot === 'string' ? entry.workspaceRoot : '',
      });
    } catch {
      resp = { ok: false, error: 'internal_error' };
    }
  } else {
    if (typeof parsed.uri !== 'string' || parsed.uri.length > INLINE_DIFF_MAX_URI_LENGTH) return;
    const hints =
      parsed.hints && typeof parsed.hints === 'object' && !Array.isArray(parsed.hints)
        ? {
            additions: Number.isSafeInteger(parsed.hints.additions) && parsed.hints.additions >= 0 ? parsed.hints.additions : 0,
            deletions: Number.isSafeInteger(parsed.hints.deletions) && parsed.hints.deletions >= 0 ? parsed.hints.deletions : 0,
            ...(parsed.hints.isCreated === true ? { isCreated: true } : {}),
          }
        : undefined;
    const rpcOpts = {};
    if (hints) rpcOpts.hints = hints;
    if (parsed.expand === true) rpcOpts.expand = true;
    try {
      resp = await readSafeInlineDiff(parsed.uri, rpcOpts);
    } catch {
      resp = { ok: false, error: 'internal_error' };
    }
  }
  if (checkCtx()) {
    const resolveExpr = `window.__agPrismInlineDiffResolve?.(${reqId}, ${formatJsonArgForEval(resp)})`;
    await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
  }
  return resp;
}

async function handleOmniBinding(rpc, entry, payload, executionContextId) {
  const checkCtx = makeHostGuard(entry, executionContextId);
  if (!checkCtx() || typeof payload !== 'string' || payload.length > 65536) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  const reqId = parsed && Number.isSafeInteger(parsed.id) ? parsed.id : null;
  if (reqId === null) return;
  const action = typeof parsed.action === 'string' ? parsed.action : '';
  const mergedParams = {
    ...parsed,
    ...(parsed.params && typeof parsed.params === 'object' ? parsed.params : {}),
    ...(parsed.input && typeof parsed.input === 'object' ? parsed.input : {}),
    ...(parsed.payload && typeof parsed.payload === 'object' ? parsed.payload : {}),
  };
  let result;
  if (!rpc.channelOrchestrator.isChannelEnabled('omni')) {
    result = { ok: false, error: 'omni_disabled' };
  } else {
    try {
      const srv = await rpc.channelOrchestrator.ensureOmniServer();
      result = await srv.handleRpcAction(action, mergedParams);
    } catch (err) {
      result = { ok: false, error: sanitizeSecretText(err?.message || err) };
    }
  }
  if (checkCtx()) {
    const safeId = Number(reqId) | 0;
    const jsonRes = formatJsonArgForEval(result);
    const resolveExpr = `(() => { const r = ${jsonRes}; const b = window.__agPrismOmniBridge; if (b && typeof b.resolve === 'function') b.resolve(${safeId}, r); if (typeof window.__agPrismOmniResolve === 'function' && (!b || window.__agPrismOmniResolve !== b.resolve)) window.__agPrismOmniResolve(${safeId}, r); })()`;
    await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
  }
}

async function handleSidebarBinding(rpc, entry, payload, executionContextId) {
  const initialCtx = typeof executionContextId === 'number' ? entry.contextFrames?.get(executionContextId) : undefined;
  const services = rpc.channelOrchestrator.services;
  const checkHost = () =>
    isTrustedHostContext(entry, executionContextId, null, {
      stopped: Boolean(services._sidebarStopped),
      expectedContext: initialCtx,
      requireTrackedFrames: true,
      strictContextType: true,
    });
  if (!checkHost()) return;
  const disabledErr = { ok: false, error: 'Chat Beta is disabled' };
  if (rpc.getCdp()?.readConfig?.()?.sidebarStudio !== 'on') {
    const idMatch = typeof payload === 'string' && payload.length <= 128 * 1024 ? /^\s*\{\s*"id"\s*:\s*([1-9]\d{0,9})\b/.exec(payload) : null;
    if (idMatch && checkHost()) {
      const safeId = serializeJsonForEval(Number(idMatch[1]));
      const disabledReply = { ok: false, disabled: true, error: { code: 'CAPABILITY_UNAVAILABLE', message: 'Sidebar Studio disabled', retryable: false } };
      const resolveExpr = `(() => { const r = ${formatJsonArgForEval(disabledReply)}; const b = window.__agPrismSidebarBridge; if (b && typeof b.resolve === 'function') b.resolve(${safeId}, r); if (typeof window.__agPrismSidebarResolve === 'function' && (!b || window.__agPrismSidebarResolve !== b.resolve)) window.__agPrismSidebarResolve(${safeId}, r); })()`;
      await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
    }
    return disabledErr;
  }
  if (typeof payload !== 'string') return;
  const SIDEBAR_MAX_PAYLOAD_BYTES = 12 * 1024 * 1024;
  if (payload.length > SIDEBAR_MAX_PAYLOAD_BYTES) return;
  const payloadBytes = Buffer.byteLength(payload, 'utf8');
  if (payloadBytes > SIDEBAR_MAX_PAYLOAD_BYTES) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  if (!parsed || typeof parsed !== 'object' || !Number.isSafeInteger(parsed.id) || parsed.id < 1) return;
  if (parsed.action !== 'import-spark-file' && payloadBytes > 128 * 1024) return;
  const { id, input: _transportCopy, ...request } = parsed;
  const action = typeof parsed.action === 'string' ? parsed.action : '';
  const safeId = serializeJsonForEval(Math.trunc(Number(id)));
  const disabledResult = {
    ok: false,
    disabled: true,
    action,
    error: { code: 'CAPABILITY_UNAVAILABLE', message: 'Sidebar Studio disabled', retryable: false },
  };
  const unavailable = {
    ok: false,
    error: { code: 'CAPABILITY_UNAVAILABLE', message: 'Sidebar Studio service unavailable', retryable: true },
  };
  let result = unavailable;
  try {
    if (rpc.getCdp()?.readConfig?.()?.sidebarStudio === 'on') {
      const svc = await rpc.channelOrchestrator.ensureSidebarService();
      if (!checkHost()) return;
      if (typeof svc?.handleRpc === 'function') result = await svc.handleRpc(request);
    } else {
      result = disabledResult;
    }
  } catch {}
  if (checkHost()) {
    const jsonRes = formatJsonArgForEval(result);
    const resolveExpr = `(() => { const r = ${jsonRes}; const b = window.__agPrismSidebarBridge; if (b && typeof b.resolve === 'function') b.resolve(${safeId}, r); if (typeof window.__agPrismSidebarResolve === 'function' && (!b || window.__agPrismSidebarResolve !== b.resolve)) window.__agPrismSidebarResolve(${safeId}, r); })()`;
    await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
  }
  return result;
}

async function handleWallpaperBinding(rpc, entry, payload, executionContextId) {
  const initialCtx = typeof executionContextId === 'number' ? entry.contextFrames?.get(executionContextId) : undefined;
  const expectedDocGen = typeof entry.sidebarDocument === 'number' ? entry.sidebarDocument : null;
  const services = rpc.channelOrchestrator.services;
  const checkCtx = () =>
    isTrustedHostContext(entry, executionContextId, expectedDocGen, {
      stopped: Boolean(services._wallpaperStopped),
      expectedContext: initialCtx,
    });
  if (!checkCtx()) return;
  if (typeof payload !== 'string' || payload.length > WALLPAPER_MAX_PAYLOAD_BYTES) return;
  if (Buffer.byteLength(payload, 'utf8') > WALLPAPER_MAX_PAYLOAD_BYTES) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  const reqId = Number.isSafeInteger(parsed.id) && parsed.id >= 0 ? parsed.id : null;
  if (reqId === null) return;
  const action = typeof parsed.action === 'string' ? parsed.action.trim() : '';
  if (!WALLPAPER_ALLOWED_ACTIONS.has(action)) {
    const errRes = { ok: false, error: `Unknown wallpaper action: ${action || 'empty'}` };
    if (checkCtx()) {
      const safeId = Number(reqId) | 0;
      const resolveExpr = `(() => { const r = ${serializeJsonForEval(errRes)}; if (typeof window.__agPrismWallpaperResolve === 'function') window.__agPrismWallpaperResolve(${safeId}, r); else if (window.__agPrismWallpaperBridge && typeof window.__agPrismWallpaperBridge.resolve === 'function') window.__agPrismWallpaperBridge.resolve(${safeId}, r); })()`;
      await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
    }
    return errRes;
  }
  const actionPayload =
    parsed.payload && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload)
      ? parsed.payload
      : parsed.input && typeof parsed.input === 'object' && !Array.isArray(parsed.input)
      ? parsed.input
      : {};

  let result;
  let svc = null;
  try {
    svc = await rpc.channelOrchestrator.ensureWallpaperService();
    result = !svc || typeof svc.handleAction !== 'function'
      ? { ok: false, error: 'wallpaper_service_unavailable' }
      : await svc.handleAction(action, actionPayload);
  } catch (err) {
    result = { ok: false, error: sanitizeSecretText(err?.message || err) };
  }

  if (checkCtx()) {
    const safeId = Number(reqId) | 0;
    const payloadExpr = formatJsonArgForEval(result);
    const resolveExpr = `(() => { const r = ${payloadExpr}; if (typeof window.__agPrismWallpaperResolve === 'function') window.__agPrismWallpaperResolve(${safeId}, r); else if (window.__agPrismWallpaperBridge && typeof window.__agPrismWallpaperBridge.resolve === 'function') window.__agPrismWallpaperBridge.resolve(${safeId}, r); })()`;
    await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
  }

  if (result && result.ok && !result.canceled && (action === 'save-config' || action === 'pick-media' || action === 'clear-media')) {
    let latestCfg = result.config || null;
    if (!latestCfg && svc && typeof svc.getConfigSync === 'function') {
      try { latestCfg = svc.getConfigSync(); } catch {}
    }
    if (latestCfg && typeof latestCfg === 'object') {
      const syncExpr = `window.__agPrismWallpaper?.applyConfig?.(${serializeJsonForEval(latestCfg)})`;
      if (checkCtx() && !entry.wallpaperSkipped) {
        void sendFireAndForgetEval(entry.session, syncExpr, executionContextId, 2000);
      }
      for (const other of rpc.sessionRegistry.sessions.values()) {
        if (!other || other === entry || other.wallpaperSkipped) continue;
        if (!isTrustedHostContext(other, other.sidebarHostContextId, null, { requireTrackedFrames: true })) continue;
        void sendFireAndForgetEval(other.session, syncExpr, other.sidebarHostContextId, 2000);
      }
    }
  }
  return result;
}

async function handleSuggesterBinding(rpc, entry, payload, executionContextId) {
  const initialCtx = typeof executionContextId === 'number' ? entry.contextFrames?.get(executionContextId) : undefined;
  const expectedDocGen = typeof entry.sidebarDocument === 'number' ? entry.sidebarDocument : null;
  const services = rpc.channelOrchestrator.services;
  const checkCtx = () =>
    isTrustedHostContext(entry, executionContextId, expectedDocGen, {
      stopped: Boolean(services._suggesterStopped),
      expectedContext: initialCtx,
    });
  if (!checkCtx()) return;
  if (typeof payload !== 'string' || payload.length > SUGGESTER_MAX_PAYLOAD_BYTES) return;
  if (Buffer.byteLength(payload, 'utf8') > SUGGESTER_MAX_PAYLOAD_BYTES) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  const reqId = Number.isSafeInteger(parsed.id) && parsed.id >= 0 ? parsed.id : null;
  if (reqId === null) return;
  const action = typeof parsed.action === 'string' ? parsed.action.trim() : '';
  if (!SUGGESTER_ALLOWED_ACTIONS.has(action)) {
    const errRes = { ok: false, error: `Unknown suggester action: ${action || 'empty'}` };
    if (checkCtx()) {
      const safeId = Number(reqId) | 0;
      const resolveExpr = `(() => { const r = ${serializeJsonForEval(errRes)}; if (typeof window.__agPrismSuggesterResolve === 'function') window.__agPrismSuggesterResolve(${safeId}, r); else if (window.__agPrismSuggesterBridge && typeof window.__agPrismSuggesterBridge.resolve === 'function') window.__agPrismSuggesterBridge.resolve(${safeId}, r); })()`;
      await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
    }
    return errRes;
  }
  const actionPayload =
    parsed.payload && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload)
      ? parsed.payload
      : parsed.input && typeof parsed.input === 'object' && !Array.isArray(parsed.input)
      ? parsed.input
      : {};

  let result;
  let svc = null;
  try {
    svc = await rpc.channelOrchestrator.ensureSuggesterService();
    result = !svc || typeof svc.handleAction !== 'function'
      ? { ok: false, error: 'suggester_service_unavailable' }
      : await svc.handleAction(action, actionPayload);
  } catch (err) {
    result = { ok: false, error: sanitizeSecretText(err?.message || err) };
  }

  if (checkCtx()) {
    const safeId = Number(reqId) | 0;
    const payloadExpr = formatJsonArgForEval(result);
    const resolveExpr = `(() => { const r = ${payloadExpr}; if (typeof window.__agPrismSuggesterResolve === 'function') window.__agPrismSuggesterResolve(${safeId}, r); else if (window.__agPrismSuggesterBridge && typeof window.__agPrismSuggesterBridge.resolve === 'function') window.__agPrismSuggesterBridge.resolve(${safeId}, r); })()`;
    await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
  }

  const shouldBroadcastSync =
    (action === 'save-config' && Boolean(result && result.ok)) ||
    (action === 'test-connection' && Boolean(Array.isArray(actionPayload?.profiles) || (result && result.ok)));
  if (shouldBroadcastSync) {
    let syncConfig = result?.config && typeof result.config === 'object' ? result.config : null;
    let syncBackend = result?.backend !== undefined ? result.backend : null;
    if (!syncConfig && svc) {
      try {
        if (typeof svc.getPublicState === 'function') {
          const pub = await svc.getPublicState();
          if (pub && typeof pub === 'object') {
            syncConfig = pub.config && typeof pub.config === 'object' ? pub.config : null;
            syncBackend = pub.backend !== undefined ? pub.backend : null;
          }
        } else if (typeof svc.getConfigSync === 'function') {
          syncConfig = svc.getConfigSync();
        }
      } catch {}
    }
    const applyStmt = syncConfig
      ? `try { window.__agPrismSuggester?.applyConfig?.(${serializeJsonForEval(syncConfig)}, ${serializeJsonForEval(syncBackend)}); } catch {}`
      : '';
    const selfSyncExpr = applyStmt ? `(() => { ${applyStmt} })()` : '';
    const peerSyncExpr = `(() => { ${applyStmt} try { window.__agPrismSuggesterSettingsUi?.reloadProfiles?.(); } catch {} })()`;
    const broadcastTasks = [];
    if (checkCtx() && selfSyncExpr) {
      broadcastTasks.push(sendFireAndForgetEval(entry.session, selfSyncExpr, executionContextId, 2000));
    }
    for (const other of rpc.sessionRegistry.sessions.values()) {
      if (!other || other === entry || other.suggesterSkipped) continue;
      const target = resolveTrustedBroadcastContextId(other);
      if (!target.ok) continue;
      broadcastTasks.push(sendFireAndForgetEval(other.session, peerSyncExpr, target.contextId, 2000));
    }
    if (broadcastTasks.length > 0) await Promise.allSettled(broadcastTasks);
  }
  return result;
}

const PARTITIONS_RPC_HELPERS = Object.freeze({ isTrustedHostContext, resolveTrustedBroadcastContextId, sendFireAndForgetEval });
const dispatchProjectPartitionsBinding = (rpc, entry, payload, ctxId) => handleProjectPartitionsBinding(rpc, entry, payload, ctxId, PARTITIONS_RPC_HELPERS);
const dispatchComposerDraftsBinding = (rpc, entry, payload, ctxId) => handleComposerDraftsBinding(rpc, entry, payload, ctxId, PARTITIONS_RPC_HELPERS);
const dispatchPrismDockBinding = (rpc, entry, payload, ctxId) => handlePrismDockBinding(rpc, entry, payload, ctxId, PARTITIONS_RPC_HELPERS);

const STATIC_BINDING_TABLE = Object.freeze({
  [REPO_BINDING]: handleRepoBinding,
  [METRICS_BINDING]: handleMetricsBinding,
  [USAGE_BINDING]: handleUsageBinding,
  [INLINE_DIFF_BINDING]: handleInlineDiffBinding,
  [OMNI_BINDING]: handleOmniBinding,
  [SIDEBAR_BINDING]: handleSidebarBinding,
  [WALLPAPER_BINDING]: handleWallpaperBinding,
  [SUGGESTER_BINDING]: handleSuggesterBinding,
  [PARTITIONS_BINDING]: dispatchProjectPartitionsBinding,
  [DRAFTS_BINDING]: dispatchComposerDraftsBinding,
  [PRISM_DOCK_BINDING]: dispatchPrismDockBinding,
});

export class RpcDispatcher {
  constructor(opts = {}) {
    const { getCdp = () => null, sessionRegistry = null, channelOrchestrator = null, telemetrySubsystem = null, updateStorageSubsystem = null, invokeExecuteRepoAction = null, invokeBroadcastConfigRefresh = null, invokeEnsureMainFrameId = null } = opts;
    this._getCdp = getCdp;
    this.sessionRegistry = sessionRegistry;
    this.channelOrchestrator = channelOrchestrator;
    this.telemetrySubsystem = telemetrySubsystem;
    this.updateStorageSubsystem = updateStorageSubsystem;
    this._invokeExecuteRepoAction = invokeExecuteRepoAction;
    this._invokeBroadcastConfigRefresh = invokeBroadcastConfigRefresh;
    this._invokeEnsureMainFrameId = invokeEnsureMainFrameId;
  }

  getCdp() { return this._getCdp(); }

  invokeExecuteRepoAction(payload) {
    if (typeof this._invokeExecuteRepoAction === 'function') return this._invokeExecuteRepoAction(payload);
    return this.updateStorageSubsystem.executeRepoAction(payload);
  }

  invokeBroadcastConfigRefresh() {
    if (typeof this._invokeBroadcastConfigRefresh === 'function') return this._invokeBroadcastConfigRefresh();
    return this.channelOrchestrator.broadcastConfigRefresh();
  }

  invokeEnsureMainFrameId(entry, timeoutMs, retries) {
    if (typeof this._invokeEnsureMainFrameId === 'function') return this._invokeEnsureMainFrameId(entry, timeoutMs, retries);
    return this.sessionRegistry.ensureMainFrameId(entry, timeoutMs, retries);
  }

  async handleBindingCall(entry, { name, payload, executionContextId }) {
    if (!isTrustedMainFrameBindingCall(entry, executionContextId)) {
      if (!entry || entry.mainFrameId || entry.session?.closed) return;
      const hasCtxId = typeof executionContextId === 'number';
      const meta = hasCtxId && entry.contextFrames instanceof Map ? entry.contextFrames.get(executionContextId) : null;
      if (meta && (meta.isDefault !== true || (meta.type && meta.type !== 'default'))) return;
      await this.invokeEnsureMainFrameId(entry, 3000, 0);
      if (!isTrustedMainFrameBindingCall(entry, executionContextId)) return;
    }
    if (!isTrustedHostContext(entry, executionContextId)) {
      const c = this.getCdp();
      if (entry?.fsmState === 'INJECTING_CH1' && (name === c?.SETTING_BINDING || name === c?.LEGACY_SETTING_BINDING) && typeof payload === 'string' && payload.length <= 512) {
        try {
          const b = JSON.parse(payload);
          if (b?.action === 'request-settings-panel' || b?.action === 'request-home-studio-panel') {
            entry._pendingBootSettingReq = { action: b.action, ctxId: executionContextId, docGen: entry.sidebarDocument };
          }
        } catch {}
      }
      return;
    }

    const cdp = this.getCdp();
    if (name === cdp?.SETTING_BINDING || name === cdp?.LEGACY_SETTING_BINDING) {
      return handleSettingBinding(this, entry, payload, executionContextId);
    }
    const activeWallpaperBinding = cdp?.WALLPAPER_BINDING || WALLPAPER_BINDING;
    if (name === activeWallpaperBinding) {
      return handleWallpaperBinding(this, entry, payload, executionContextId);
    }
    const activeSuggesterBinding = cdp?.SUGGESTER_BINDING || SUGGESTER_BINDING;
    if (name === activeSuggesterBinding) {
      return handleSuggesterBinding(this, entry, payload, executionContextId);
    }
    if (name === (cdp?.PARTITIONS_BINDING || PARTITIONS_BINDING)) {
      return dispatchProjectPartitionsBinding(this, entry, payload, executionContextId);
    }
    if (name === (cdp?.DRAFTS_BINDING || DRAFTS_BINDING)) {
      return dispatchComposerDraftsBinding(this, entry, payload, executionContextId);
    }
    if (name === (cdp?.PRISM_DOCK_BINDING || PRISM_DOCK_BINDING)) {
      return dispatchPrismDockBinding(this, entry, payload, executionContextId);
    }
    const handler = STATIC_BINDING_TABLE[name];
    if (typeof handler === 'function') {
      return handler(this, entry, payload, executionContextId);
    }
  }
}
