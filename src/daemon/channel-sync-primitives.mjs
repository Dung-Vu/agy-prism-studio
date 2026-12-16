// AGY Prism Studio -- Low-level CDP channel eval, binding, and NewDocument script primitives
import {
  OMNI_BINDING,
  SIDEBAR_BINDING,
  INLINE_DIFF_BINDING,
  WALLPAPER_BINDING,
  SUGGESTER_BINDING,
  PARTITIONS_BINDING,
  DRAFTS_BINDING,
  PRISM_DOCK_BINDING,
} from './constants.mjs';
import { recordChannelFailure } from './session-fsm.mjs';

export const BINDING_BY_CHANNEL = Object.freeze({
  omni: { name: () => OMNI_BINDING, addedField: 'omniBindingAdded' },
  sidebar: { name: () => SIDEBAR_BINDING, addedField: 'sidebarBindingAdded' },
  inlineDiff: { name: () => INLINE_DIFF_BINDING, addedField: 'inlineDiffBindingAdded' },
  wallpaper: { name: (cdp) => cdp?.WALLPAPER_BINDING || WALLPAPER_BINDING, addedField: 'wallpaperBindingAdded' },
  suggester: { name: (cdp) => cdp?.SUGGESTER_BINDING || SUGGESTER_BINDING, addedField: 'suggesterBindingAdded' },
  projectPartitions: { name: (cdp) => cdp?.PARTITIONS_BINDING || PARTITIONS_BINDING, addedField: 'projectPartitionsBindingAdded' },
  composerDrafts: { name: (cdp) => cdp?.DRAFTS_BINDING || DRAFTS_BINDING, addedField: 'composerDraftsBindingAdded' },
  prismDock: { name: (cdp) => cdp?.PRISM_DOCK_BINDING || PRISM_DOCK_BINDING, addedField: 'prismDockBindingAdded' },
});

const NEW_DOC_COALESCE_MS = 400;

export const clearPendingMainNewDocTimer = (entry) => {
  if (entry?._mainNewDocTimer) {
    clearTimeout(entry._mainNewDocTimer);
    entry._mainNewDocTimer = null;
  }
};

export async function scheduleCoalescedMainNewDocScript(entry, source, coalesceMs = NEW_DOC_COALESCE_MS) {
  if (!entry || entry.session?.closed || !source) return null;
  if (entry.scriptId && entry._lastMainNewDocSource === source && !entry._mainNewDocTimer) return entry.scriptId;
  entry._pendingMainNewDocSource = source;
  const now = Date.now();
  const elapsed = now - (entry._lastMainNewDocAt || 0);
  if (entry._mainNewDocTimer || (entry.scriptId && elapsed < coalesceMs)) {
    clearPendingMainNewDocTimer(entry);
    const waitMs = Math.max(40, entry._lastMainNewDocAt ? Math.min(coalesceMs, coalesceMs - elapsed) : coalesceMs);
    const timer = setTimeout(() => {
      entry._mainNewDocTimer = null;
      const latest = entry._pendingMainNewDocSource;
      if (!latest || entry.session?.closed || (entry.scriptId && entry._lastMainNewDocSource === latest)) return;
      entry._lastMainNewDocAt = Date.now();
      void replaceEntryNewDocScript(entry, 'scriptId', latest)
        .then((id) => { if (id) entry._lastMainNewDocSource = latest; })
        .catch(() => {});
    }, waitMs);
    timer.unref?.();
    entry._mainNewDocTimer = timer;
    return entry.scriptId || null;
  }
  entry._lastMainNewDocAt = now;
  const id = await replaceEntryNewDocScript(entry, 'scriptId', source);
  if (id) entry._lastMainNewDocSource = source;
  return id;
}

export function evalFireAndForgetSafe(session, expr, timeoutMs = 0, executionContextId = null) {
  if (!session || session.closed || !expr) return Promise.resolve();
  let trimmed = String(expr).trim();
  while (trimmed.endsWith(';')) trimmed = trimmed.slice(0, -1).trimEnd();
  const expression = `${trimmed};void 0`;
  const hasCtx = typeof executionContextId === 'number' && executionContextId > 0;
  const hasOwnEval = Object.prototype.hasOwnProperty.call(session, 'evaluate') && typeof session.evaluate === 'function';
  if (typeof session.send === 'function' && (hasCtx || !hasOwnEval || Boolean(session.parent))) {
    const params = { expression, returnByValue: false, awaitPromise: false };
    if (hasCtx) params.contextId = executionContextId;
    const p = timeoutMs > 0 ? session.send('Runtime.evaluate', params, timeoutMs) : session.send('Runtime.evaluate', params);
    return p.catch(() => {});
  }
  if (typeof session.evaluate === 'function') {
    const p = timeoutMs > 0 ? session.evaluate(expr, false, timeoutMs) : session.evaluate(expr);
    return p.catch(() => {});
  }
  return Promise.resolve();
}

export async function evalChannelExpressionSafe(session, expr, timeoutMs) {
  try {
    return timeoutMs > 0 ? await session.evaluate(expr, false, timeoutMs) : await session.evaluate(expr);
  } catch (err) {
    return {
      ok: false,
      status: 'eval-error',
      error: String(err && err.message ? err.message : err || 'evaluate-threw').slice(0, 300),
      stack: String(err && err.stack ? err.stack : '').slice(0, 600),
    };
  }
}

export function extractChannelFailureDetail(evalRes) {
  if (!evalRes || typeof evalRes !== 'object') {
    return { error: 'empty-eval-result', stack: '', hasCrashDetail: false };
  }
  const errStr = typeof evalRes.error === 'string' && evalRes.error.trim() ? evalRes.error.trim() : '';
  const statusStr = typeof evalRes.status === 'string' && evalRes.status.trim() ? evalRes.status.trim() : '';
  const stackStr = typeof evalRes.stack === 'string' && evalRes.stack.trim() ? evalRes.stack.trim() : '';
  return {
    error: errStr || statusStr || 'channel-eval-failed',
    stack: stackStr,
    hasCrashDetail: Boolean(errStr || statusStr === 'error' || statusStr === 'eval-error'),
  };
}

export function recordChannelEvalFailure(orch, entry, channelId, evalRes, { now = Date.now(), stage = '' } = {}) {
  const detail = extractChannelFailureDetail(evalRes);
  const redactedErr = typeof orch?.redact === 'function' ? orch.redact(detail.error) : detail.error;
  const st = recordChannelFailure(entry, channelId, { now, error: redactedErr, stage });
  if (detail.hasCrashDetail && typeof orch?.log === 'function') {
    const stackPreview = detail.stack
      ? ` | ${String(typeof orch.redact === 'function' ? orch.redact(detail.stack) : detail.stack).replace(/[\r\n]+/g, ' ').slice(0, 220)}`
      : '';
    orch.log(`[!] Channel "${channelId}" failed [${stage || 'unknown'}] (fails=${st?.failCount || 1}): ${st?.lastError || redactedErr}${stackPreview}`);
  }
  return st;
}

export async function ensureChannelBinding(orch, entry, channelId, timeoutMs = 2600, force = false) {
  const meta = BINDING_BY_CHANNEL[channelId];
  if (!meta || !entry || entry.session.closed) return false;
  if (meta.addedField && !force && entry[meta.addedField]) return true;
  const bindingName = meta.name(orch.getCdp());
  if (!bindingName) return false;
  const ok = await entry.session.send('Runtime.addBinding', { name: bindingName }, timeoutMs).then(() => true).catch(() => false);
  if (ok && meta.addedField) entry[meta.addedField] = true;
  return ok;
}

export async function removeChannelBinding(orch, entry, channelId, timeoutMs = 2000, sessionOverride = null) {
  const meta = BINDING_BY_CHANNEL[channelId];
  const sess = sessionOverride || entry?.session;
  if (!meta || !entry || !sess || sess.closed) return;
  if (
    (channelId === 'sidebar' && !entry.sidebarBindingAdded) ||
    (channelId === 'projectPartitions' && !entry.projectPartitionsBindingAdded) ||
    (channelId === 'composerDrafts' && !entry.composerDraftsBindingAdded) ||
    (channelId === 'inlineDiff' && !entry.inlineDiffBindingAdded) ||
    (channelId === 'prismDock' && !entry.prismDockBindingAdded)
  ) {
    return;
  }
  const bindingName = meta.name(orch.getCdp());
  if (bindingName) {
    await sess.send('Runtime.removeBinding', { name: bindingName }, timeoutMs).catch(() => {});
  }
  if (meta.addedField) entry[meta.addedField] = false;
}

export async function replaceEntryNewDocScript(entry, scriptProp, source, sessionOverride = null) {
  const session = sessionOverride || entry?.session;
  if (!entry || !scriptProp) return null;
  if (!entry._newDocLocks) entry._newDocLocks = new Map();
  const prev = entry._newDocLocks.get(scriptProp) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  entry._newDocLocks.set(scriptProp, gate);
  await prev;
  try {
    const prevId = entry[scriptProp];
    if (!source || !session || session.closed) {
      if (prevId && session && !session.closed) {
        await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: prevId }).catch(() => {});
      }
      entry[scriptProp] = null;
      return null;
    }
    const addRes = await session.send('Page.addScriptToEvaluateOnNewDocument', { source }).catch(() => null);
    const nextId = addRes && addRes.identifier ? addRes.identifier : null;
    if (nextId) entry[scriptProp] = nextId;
    if (prevId && prevId !== nextId && !session.closed) {
      await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: prevId }).catch(() => {});
    }
    if (!nextId && entry[scriptProp] === prevId) entry[scriptProp] = null;
    return nextId;
  } finally {
    if (entry._newDocLocks.get(scriptProp) === gate) entry._newDocLocks.delete(scriptProp);
    release();
  }
}

export async function syncPersistentNewDocScript(entry, enabled, source, scriptProp, sigProp, targetSig) {
  if (!scriptProp) return;
  if (!enabled || !source) {
    if (entry[scriptProp]) await replaceEntryNewDocScript(entry, scriptProp, '');
    if (sigProp) entry[sigProp] = '';
    return;
  }
  if (!entry.session.closed && (!entry[scriptProp] || (sigProp && entry[sigProp] !== targetSig))) {
    const id = await replaceEntryNewDocScript(entry, scriptProp, source);
    if (id && sigProp) entry[sigProp] = targetSig;
  }
}
