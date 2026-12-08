// AGY Prism Studio -- Ch25 Composer Drafts RPC Handler
// Zero circular deps: context guard and fire-and-forget eval helper are injected by rpc-dispatcher.mjs
import { sanitizeSecretText } from '../../sidecars/daemon/redact.mjs';
import { formatJsonArgForEval, serializeJsonForEval } from './fs-atomic.mjs';
import { normalizeScopeKey } from './composer-drafts-store.mjs';

export const DRAFTS_BINDING = '__agPrismComposerDraftsRpc';
export const COMPOSER_DRAFTS_BINDING = DRAFTS_BINDING;
export const COMPOSER_DRAFTS_MAX_PAYLOAD = 131072;
export const COMPOSER_DRAFTS_ALLOWED_ACTIONS = new Set([
  'drafts-load',
  'drafts-upsert',
  'drafts-delete',
  'drafts-clear',
]);

const isPlainObject = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function handleComposerDraftsBinding(
  rpc,
  entry,
  payload,
  executionContextId,
  { isTrustedHostContext, resolveTrustedBroadcastContextId, sendFireAndForgetEval } = {}
) {
  if (typeof isTrustedHostContext !== 'function' || typeof sendFireAndForgetEval !== 'function') {
    return;
  }

  const initialCtx =
    typeof executionContextId === 'number' ? entry?.contextFrames?.get?.(executionContextId) : undefined;
  const expectedDocGen = typeof entry?.sidebarDocument === 'number' ? entry.sidebarDocument : null;
  const checkCtx = () =>
    isTrustedHostContext(entry, executionContextId, expectedDocGen, {
      stopped: Boolean(
        rpc?.channelOrchestrator?.services?._composerDraftsStopped ||
        (typeof rpc?.channelOrchestrator?.isRunning === 'function' && !rpc.channelOrchestrator.isRunning())
      ),
      expectedContext: initialCtx,
    });
  if (!checkCtx()) return;

  if (
    typeof payload !== 'string' ||
    payload.length > COMPOSER_DRAFTS_MAX_PAYLOAD ||
    Buffer.byteLength(payload, 'utf8') > COMPOSER_DRAFTS_MAX_PAYLOAD
  ) {
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return;
  }
  if (!isPlainObject(parsed)) return;

  const reqId = Number.isSafeInteger(parsed.id) && parsed.id >= 0 ? parsed.id : null;
  if (reqId === null) return;

  const action = typeof parsed.action === 'string' ? parsed.action.trim() : '';
  const sendResolve = async (res, raw = false) => {
    const safeId = Number(reqId) | 0;
    const rExpr = raw ? serializeJsonForEval(res) : formatJsonArgForEval(res);
    const expr = `(() => { const r = ${rExpr}; if (typeof window.__agPrismComposerDraftsResolve === 'function') window.__agPrismComposerDraftsResolve(${safeId}, r); else if (window.__agPrismComposerDraftsBridge && typeof window.__agPrismComposerDraftsBridge.resolve === 'function') window.__agPrismComposerDraftsBridge.resolve(${safeId}, r); })()`;
    await sendFireAndForgetEval(entry.session, expr, executionContextId);
  };

  const cdp = typeof rpc?.getCdp === 'function' ? rpc.getCdp() : null;
  const readableCfg = typeof cdp?.readConfig === 'function' ? cdp.readConfig() : null;
  const enabled =
    typeof cdp?.shouldEnableComposerDrafts === 'function'
      ? cdp.shouldEnableComposerDrafts(readableCfg)
      : Boolean(readableCfg && (readableCfg.composerDrafts === 'on' || readableCfg.composerDrafts === true));
  if (!enabled) {
    const disabledRes = { ok: false, error: 'composer_drafts_disabled' };
    if (checkCtx()) await sendResolve(disabledRes, true);
    return disabledRes;
  }

  if (!COMPOSER_DRAFTS_ALLOWED_ACTIONS.has(action)) {
    const errRes = { ok: false, error: `Unknown composer drafts action: ${action || 'empty'}` };
    if (checkCtx()) await sendResolve(errRes, true);
    return errRes;
  }

  const actionPayload = isPlainObject(parsed.payload) ? parsed.payload : {};
  const rev = Number.isSafeInteger(actionPayload.rev) && actionPayload.rev > 0 ? actionPayload.rev : undefined;
  const clientId =
    typeof actionPayload.clientId === 'string' && CLIENT_ID_RE.test(actionPayload.clientId)
      ? actionPayload.clientId
      : undefined;

  let result;
  try {
    if (!checkCtx()) return;
    const store =
      typeof rpc?.channelOrchestrator?.getComposerDraftsStore === 'function'
        ? rpc.channelOrchestrator.getComposerDraftsStore()
        : rpc?.channelOrchestrator?.ensureComposerDraftsStore?.();
    if (!store) {
      result = { ok: false, error: 'composer_drafts_store_unavailable' };
    } else if (action === 'drafts-load') {
      const sk = normalizeScopeKey(actionPayload.scopeKey);
      result =
        typeof store.loadAsync === 'function'
          ? await store.loadAsync(sk)
          : store.load(sk);
    } else if (action === 'drafts-upsert') {
      const updatedAt = Number.isFinite(actionPayload.updatedAt) ? Number(actionPayload.updatedAt) : undefined;
      result =
        typeof store.upsertAsync === 'function'
          ? await store.upsertAsync(actionPayload.scopeKey, actionPayload.text, updatedAt, rev, clientId)
          : store.upsert(actionPayload.scopeKey, actionPayload.text, updatedAt, rev, clientId);
      if (result && result.ok && !result.stale && typeof store.waitForPersist === 'function') {
        await store.waitForPersist();
      }
    } else if (action === 'drafts-delete') {
      result =
        typeof store.deleteAsync === 'function'
          ? await store.deleteAsync(actionPayload.scopeKey, rev, clientId)
          : store.delete(actionPayload.scopeKey, rev, clientId);
      if (result && result.ok && !result.stale && typeof store.waitForPersist === 'function') {
        await store.waitForPersist();
      }
    } else {
      result =
        typeof store.clearAsync === 'function'
          ? await store.clearAsync()
          : store.clear();
    }
  } catch (err) {
    result = { ok: false, error: sanitizeSecretText(err?.message || err) };
  }

  if (checkCtx()) {
    await sendResolve(result);
  }
  return result;
}
