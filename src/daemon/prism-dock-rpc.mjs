// AGY Prism Studio -- Main-frame Prism Dock RPC binding handler (__agPrismDockCall)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PRISM_DOCK_MAX_PAYLOAD_BYTES } from './constants.mjs';
import { formatJsonArgForEval } from './fs-atomic.mjs';
import { ALLOWED_DOCK_MODULES, PROTECTED_CORE_MODULES } from './module-lifecycle-service.mjs';
import { handleDockActions, withDockHumanError } from './prism-dock-actions.mjs';

const require = createRequire(import.meta.url);
const { DEFAULT_CONFIG } = require('../config/schema.cjs');
const { CHANNEL_STATIC_SPECS } = require('../channels/registry.cjs');
const { buildMascotStageBundleExpression } = require('../channels/builders-ch20.cjs');
const { extractDockI18nDict } = require('../channels/builders-ch20-i18n.cjs');

const REPO_ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

const HOST_BRIDGE_SPEC = Object.freeze({
  ignoredAncestors: Object.freeze(['#ag-cs-settings-sec', '#ag-prism-periodic-picker-root', '.ag-cs-home-panel', '[data-ag-prism-ui]']),
  settingsSelectors: Object.freeze([
    '[data-testid="settings-button"]',
    '[data-testid="open-settings-button"]',
    '[data-testid="open-settings"]',
    'button[aria-label*="settings" i]',
    '[role="button"][aria-label*="settings" i]',
    'button[title*="settings" i]',
  ]),
  iconSelectors: Object.freeze(['svg.lucide-settings', '.lucide-settings', '[data-host-icon="settings"]']),
  triggerSelector: 'button, [role="button"], [role="menuitem"], a[role="button"]',
  settingsTerms: Object.freeze(['open settings', 'open settings menu', 'settings', 'mở cài đặt', 'mở menu cài đặt', 'cài đặt']),
  dialogSelector: '[role="dialog"]',
  appearanceSelectors: Object.freeze([
    '[data-testid="settings-nav-item-Appearance"]',
    '[role="dialog"] [data-testid*="appearance" i]',
    '[role="dialog"] button[aria-label*="appearance" i]',
  ]),
});

const CHANNEL_MODULE_OVERRIDES = Object.freeze({
  homeStudio: 'appearance',
  periodicPicker: 'appearance',
  rippleEngine: 'appearance',
  settings: 'system',
  prismDock: 'system',
  wallpaper: 'wallpaper',
  mascot: 'mascot',
  suggester: 'ai',
});

const CHANNEL_IDS_BY_MODULE = Object.freeze(
  Object.fromEntries(
    ['appearance', 'workspace', 'system', 'wallpaper', 'mascot', 'ai'].map((modId) => [
      modId,
      Object.freeze(CHANNEL_STATIC_SPECS.filter((s) => (CHANNEL_MODULE_OVERRIDES[s.id] || 'workspace') === modId).map((s) => s.id)),
    ])
  )
);

const MODULE_OVERHEAD_DEFINITIONS = Object.freeze([
  Object.freeze({ id: 'appearance', tier: 'core', removable: false, channelIds: CHANNEL_IDS_BY_MODULE.appearance }),
  Object.freeze({ id: 'workspace', tier: 'core', removable: false, channelIds: CHANNEL_IDS_BY_MODULE.workspace }),
  Object.freeze({ id: 'system', tier: 'core', removable: false, channelIds: CHANNEL_IDS_BY_MODULE.system }),
  Object.freeze({ id: 'wallpaper', tier: 'optional', removable: true, channelIds: CHANNEL_IDS_BY_MODULE.wallpaper }),
  Object.freeze({ id: 'mascot', tier: 'optional', removable: true, channelIds: CHANNEL_IDS_BY_MODULE.mascot }),
  Object.freeze({ id: 'ai', tier: 'optional', removable: true, channelIds: CHANNEL_IDS_BY_MODULE.ai }),
]);

const AI_BROADCAST_MUTATIONS = new Set([
  'llm-save-profile',
  'llm-save-bindings',
  'llm-validate-and-save',
  'llm-delete-profile',
  'llm-undo-delete',
  'ai-clear-keys',
  'suggester-prefs-save',
  'config-reset',
  'config-reset-preferences',
  'config-import',
  'snapshot-restore',
]);

export const REFRESH_DOCK_AI = "if (window.__agPrismDock?.getState?.()?.activeTab === 'ai') window.__agPrismDock.sync();";
const REFRESH_SUGGESTER = '(() => { try { window.__agPrismSuggester?.sync?.(); } catch {} })()';

const isPlainObject = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));

function resolveBaseDir(ctx) {
  if (typeof ctx.baseDir === 'string' && ctx.baseDir.trim()) return path.resolve(ctx.baseDir.trim());
  const orchRoot = ctx.rpc?.channelOrchestrator?._rootDir;
  if (typeof orchRoot === 'string' && orchRoot.trim()) return path.resolve(orchRoot.trim());
  const cdp = ctx.cdp || ctx.rpc?.getCdp?.();
  if (typeof cdp?.CONFIG_PATH === 'string' && cdp.CONFIG_PATH.trim()) return path.dirname(path.resolve(cdp.CONFIG_PATH));
  return process.cwd();
}

function resolveConfigDir(ctx, baseDir) {
  return typeof ctx.configDir === 'string' && ctx.configDir.trim() ? path.resolve(ctx.configDir.trim()) : baseDir;
}

function readCurrentConfig(ctx, baseDir) {
  if (typeof ctx.readConfig === 'function') {
    const c = ctx.readConfig();
    if (isPlainObject(c)) return { ...DEFAULT_CONFIG, ...c };
  }
  const cdp = ctx.cdp || ctx.rpc?.getCdp?.();
  if (typeof cdp?.readConfig === 'function') {
    try {
      const c = cdp.readConfig();
      if (isPlainObject(c)) return { ...DEFAULT_CONFIG, ...c };
    } catch {}
  }
  const cfgPath = path.join(baseDir, 'config.json');
  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
      if (isPlainObject(parsed)) return { ...DEFAULT_CONFIG, ...parsed };
    }
  } catch {}
  return { ...DEFAULT_CONFIG };
}

function markSelfWriteAndInvalidate(ctx, nextCfg) {
  try { ctx.rpc?.channelOrchestrator?._configFingerprintTracker?.recordSelfWrite?.(nextCfg); } catch {}
  try { (ctx.cdp || ctx.rpc?.getCdp?.())?.invalidateConfigCache?.(); } catch {}
}

async function triggerBroadcastRefresh(ctx) {
  if (typeof ctx.broadcastConfigRefresh === 'function') { await ctx.broadcastConfigRefresh(); return true; }
  if (typeof ctx.rpc?.invokeBroadcastConfigRefresh === 'function') { await ctx.rpc.invokeBroadcastConfigRefresh(); return true; }
  if (typeof ctx.rpc?.channelOrchestrator?.broadcastConfigRefresh === 'function') { await ctx.rpc.channelOrchestrator.broadcastConfigRefresh(); return true; }
  return false;
}

async function evalInHostContext(ctx, expression, timeoutMs = 3500, awaitPromise = false) {
  if (typeof ctx.evaluateInHost === 'function') return ctx.evaluateInHost(expression, timeoutMs, awaitPromise);
  const entry = ctx.entry;
  if (!entry || !entry.session || entry.session.closed) {
    return { ok: false, fallbackToNative: true, reason: 'no_active_host_session' };
  }
  const params = { expression, returnByValue: true, awaitPromise: Boolean(awaitPromise) };
  if (typeof ctx.executionContextId === 'number' && ctx.executionContextId > 0) params.contextId = ctx.executionContextId;
  const res = await entry.session.send('Runtime.evaluate', params, timeoutMs);
  if (res?.exceptionDetails) return { ok: false, fallbackToNative: true, reason: 'host_eval_exception' };
  return res?.result?.value;
}

function buildModuleOverheadReport(cfg) {
  const specMap = new Map(CHANNEL_STATIC_SPECS.map((s) => [s.id, s]));
  const hiddenSet = new Set(String(cfg.hiddenDockTabs || '').split(',').map((s) => s.trim()).filter(Boolean));
  const modules = MODULE_OVERHEAD_DEFINITIONS.map((def) => {
    const channels = def.channelIds
      .map((cid) => specMap.get(cid))
      .filter(Boolean)
      .map((ch) => ({ id: ch.id, channelNumber: ch.channelNumber, label: ch.label, budgetBytes: ch.budgetBytes, configKeys: [...ch.configKeys] }));
    const totalBudgetBytes = channels.reduce((sum, ch) => sum + (Number(ch.budgetBytes) || 0), 0);
    return {
      id: def.id,
      tier: def.tier,
      removable: def.removable,
      enabled: def.removable ? !hiddenSet.has(def.id) : true,
      channels,
      totalBudgetBytes,
    };
  });
  return { ok: true, coreModules: [...PROTECTED_CORE_MODULES], optionalModules: [...ALLOWED_DOCK_MODULES], modules };
}

function buildOpenNativeSettingsExpression() {
  const cfgJson = formatJsonArgForEval({
    ignored: HOST_BRIDGE_SPEC.ignoredAncestors,
    selectors: HOST_BRIDGE_SPEC.settingsSelectors,
    iconSelectors: HOST_BRIDGE_SPEC.iconSelectors,
    triggerSelector: HOST_BRIDGE_SPEC.triggerSelector,
    terms: HOST_BRIDGE_SPEC.settingsTerms,
  });
  return `(() => { const c = ${cfgJson}; const qsa = (s) => { try { return Array.from(document.querySelectorAll(s)); } catch { return []; } }; const ign = (e) => c.ignored.some((s) => { try { return Boolean(e.closest(s)); } catch { return false; } }); const vis = (e) => !(!e || e.hidden || e.disabled || e.getAttribute('aria-hidden') === 'true' || e.getAttribute('aria-disabled') === 'true'); for (const s of c.selectors) { const h = qsa(s).find((n) => !ign(n) && vis(n)); if (h && typeof h.click === 'function') { h.click(); return { ok: true, method: 'selector', selector: s, fallbackToNative: false }; } } const ts = new Set(c.terms); for (const e of qsa(c.triggerSelector)) { if (ign(e) || !vis(e) || typeof e.click !== 'function') continue; const ic = c.iconSelectors.find((s) => { try { return Boolean(e.querySelector(s)); } catch { return false; } }); if (ic) { e.click(); return { ok: true, method: 'icon', selector: ic, fallbackToNative: false }; } if ([e.getAttribute('aria-label'), e.getAttribute('title'), e.textContent].some((x) => ts.has(String(x || '').replace(/\\s+/g, ' ').trim().toLowerCase()))) { e.click(); return { ok: true, method: 'semantic-label', selector: 'semantic:openNativeSettings', fallbackToNative: false }; } } return { ok: false, fallbackToNative: true, reason: 'trigger_missing' }; })()`;
}

function buildOpenAppearanceSettingsExpression() {
  const specJson = formatJsonArgForEval({
    ignored: HOST_BRIDGE_SPEC.ignoredAncestors,
    settingsSelectors: HOST_BRIDGE_SPEC.settingsSelectors,
    iconSelectors: HOST_BRIDGE_SPEC.iconSelectors,
    triggerSelector: HOST_BRIDGE_SPEC.triggerSelector,
    settingsTerms: HOST_BRIDGE_SPEC.settingsTerms,
    dialogSelector: HOST_BRIDGE_SPEC.dialogSelector,
    appearanceSelectors: HOST_BRIDGE_SPEC.appearanceSelectors,
  });
  return `(async () => { const c = ${specJson}, qsa = (s, r = document) => { try { return Array.from(r.querySelectorAll(s)); } catch { return []; } }, ign = (e) => c.ignored.some((s) => { try { return Boolean(e.closest?.(s)); } catch { return false; } }), vis = (e) => !(!e || e.hidden || e.disabled || e.getAttribute?.('aria-hidden') === 'true' || e.getAttribute?.('aria-disabled') === 'true'); const findApp = () => { if (!qsa(c.dialogSelector).some((d) => !ign(d) && vis(d))) return null; for (const s of c.appearanceSelectors) { const h = qsa(s).find((n) => !ign(n) && vis(n) && typeof n.click === 'function'); if (h) return { el: h, selector: s }; } return null; }; const openNative = () => { for (const s of c.settingsSelectors) { const h = qsa(s).find((n) => !ign(n) && vis(n) && typeof n.click === 'function'); if (h) { h.click(); return { ok: true, method: 'selector', selector: s }; } } const ts = new Set(c.settingsTerms); for (const e of qsa(c.triggerSelector)) { if (ign(e) || !vis(e) || typeof e.click !== 'function') continue; const ic = c.iconSelectors.find((s) => { try { return Boolean(e.querySelector?.(s)); } catch { return false; } }); if (ic) { e.click(); return { ok: true, method: 'icon', selector: ic }; } if ([e.getAttribute?.('aria-label'), e.getAttribute?.('title'), e.textContent].some((x) => ts.has(String(x || '').replace(/\\s+/g, ' ').trim().toLowerCase()))) { e.click(); return { ok: true, method: 'semantic-label', selector: 'semantic:openNativeSettings' }; } } return { ok: false, reason: 'trigger_missing' }; }; const existing = findApp(); if (existing) { existing.el.click(); return { ok: true, navigated: true, tab: 'Appearance', selector: existing.selector }; } const opened = openNative(); if (!opened || !opened.ok) { const r = opened?.reason || 'trigger_missing'; return { ok: false, navigated: false, openedSettings: false, status: r, reason: r, fallbackToNative: true }; } const deadline = Date.now() + 1200; while (Date.now() <= deadline) { const hit = findApp(); if (hit) { hit.el.click(); return { ok: true, navigated: true, tab: 'Appearance', selector: hit.selector }; } await new Promise((r) => setTimeout(r, 40)); } return { ok: false, navigated: false, openedSettings: true, status: 'appearance_nav_missing', reason: 'appearance_nav_missing', fallbackToNative: true }; })()`;
}

async function dispatchPrismDockAction(act, payload, ctx, baseDir, configDir) {
  const result = await handleDockActions(act, payload, {
    ctx,
    baseDir,
    configDir,
    readConfig: () => readCurrentConfig(ctx, baseDir),
    markConfig: (cfg) => markSelfWriteAndInvalidate(ctx, cfg),
    refresh: () => triggerBroadcastRefresh(ctx),
  });
  if (result !== undefined) return result;
  switch (act) {
    case 'host-bridge-open-settings': {
      const res = await evalInHostContext(ctx, buildOpenNativeSettingsExpression(), 3500);
      return isPlainObject(res) ? { ok: Boolean(res.ok), ...res } : { ok: false, fallbackToNative: true, reason: 'trigger_missing' };
    }
    case 'host-bridge-open-appearance': {
      const res = await evalInHostContext(ctx, buildOpenAppearanceSettingsExpression(), 3500, true);
      if (isPlainObject(res) && res.ok === true && res.navigated === true) return { ok: true, ...res };
      const reason = String((isPlainObject(res) && (res.reason || res.status)) || 'appearance_nav_missing');
      const status = String((isPlainObject(res) && (res.status || res.reason)) || 'appearance_nav_missing');
      return { ok: false, navigated: false, openedSettings: Boolean(res?.openedSettings), fallbackToNative: true, status, reason };
    }
    case 'mascot-stage-open': {
      const expr = buildMascotStageBundleExpression({ rootDir: baseDir });
      if (!expr) return { ok: false, fallbackToNative: true, reason: 'stage_bundle_missing' };
      const res = await evalInHostContext(ctx, expr, 6000);
      if (isPlainObject(res)) {
        if (res.ok && res.hasStageEngine !== false) {
          return { ok: true, injected: res.injected !== false, reused: Boolean(res.reused), hasStageEngine: true, ...(res.codeHash ? { codeHash: res.codeHash } : {}) };
        }
        return { ok: false, fallbackToNative: true, reason: String(res.reason || res.error || 'stage_inject_failed') };
      }
      return { ok: false, fallbackToNative: true, reason: 'stage_eval_empty' };
    }
    case 'module-overhead':
      return buildModuleOverheadReport(readCurrentConfig(ctx, baseDir));
    case 'dock-i18n-pack': {
      const dictRoot = fs.existsSync(path.join(baseDir, 'vendor', 'prism-dock', 'dock-i18n-vi.js')) ? baseDir : REPO_ROOT_DIR;
      return extractDockI18nDict(dictRoot, payload.lang ?? payload.locale ?? '');
    }
    default:
      return { ok: false, error: 'Unknown Prism Dock action' };
  }
}

export async function executePrismDockAction(action, actionPayload = {}, ctx = {}) {
  const act = typeof action === 'string' ? action.trim() : '';
  const payload = isPlainObject(actionPayload) ? actionPayload : {};
  let locale = payload.locale;
  try {
    const baseDir = resolveBaseDir(ctx);
    const configDir = resolveConfigDir(ctx, baseDir);
    locale ||= readCurrentConfig(ctx, baseDir).language;
    return withDockHumanError(await dispatchPrismDockAction(act, { ...payload, locale }, ctx, baseDir, configDir), locale, act);
  } catch (err) {
    return withDockHumanError({ ok: false, code: err?.code }, locale, act);
  }
}

export async function handlePrismDockBinding(rpc, entry, payload, executionContextId, { isTrustedHostContext, resolveTrustedBroadcastContextId, sendFireAndForgetEval } = {}) {
  if (typeof isTrustedHostContext !== 'function' || typeof resolveTrustedBroadcastContextId !== 'function' || typeof sendFireAndForgetEval !== 'function') return;
  const expectedDocGen = typeof entry?.sidebarDocument === 'number' ? entry.sidebarDocument : null;
  const expectedContext = typeof executionContextId === 'number' ? entry?.contextFrames?.get?.(executionContextId) : undefined;
  const checkCtx = () => isTrustedHostContext(entry, executionContextId, expectedDocGen, {
    expectedContext,
    stopped: Boolean(rpc?.channelOrchestrator && !rpc.channelOrchestrator.isRunning?.()),
  });
  if (!checkCtx()) return;
  if (typeof payload !== 'string' || payload.length > PRISM_DOCK_MAX_PAYLOAD_BYTES || Buffer.byteLength(payload, 'utf8') > PRISM_DOCK_MAX_PAYLOAD_BYTES) return;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return; }
  if (!isPlainObject(parsed)) return;
  const reqId = Number.isSafeInteger(parsed.id) && parsed.id >= 0 ? parsed.id : null;
  const action = typeof parsed.action === 'string' ? parsed.action.trim() : '';
  let actionPayload = {};
  if (isPlainObject(parsed.payload)) actionPayload = parsed.payload;
  else if (isPlainObject(parsed.input)) actionPayload = parsed.input;
  else { actionPayload = { ...parsed }; delete actionPayload.id; delete actionPayload.action; }
  const result = await executePrismDockAction(action, actionPayload, { rpc, entry, executionContextId });
  if (reqId !== null && checkCtx()) {
    const safeId = Number(reqId) | 0;
    const resolveExpr = `(() => { const r = ${formatJsonArgForEval(result)}; if (typeof window.__agPrismDockResolve === 'function') window.__agPrismDockResolve(${safeId}, r); else if (window.__agPrismDockBridge && typeof window.__agPrismDockBridge.resolve === 'function') window.__agPrismDockBridge.resolve(${safeId}, r); })()`;
    await sendFireAndForgetEval(entry.session, resolveExpr, executionContextId);
  }
  if (result?.ok && AI_BROADCAST_MUTATIONS.has(action)) {
    const tasks = [];
    if (checkCtx()) tasks.push(sendFireAndForgetEval(entry.session, REFRESH_SUGGESTER, executionContextId, 1000));
    for (const other of rpc?.sessionRegistry?.sessions?.values() || []) {
      const target = other !== entry && resolveTrustedBroadcastContextId(other);
      if (target?.ok) {
        tasks.push(sendFireAndForgetEval(other.session, `(() => { ${REFRESH_SUGGESTER}; ${REFRESH_DOCK_AI} })()`, target.contextId, 1000));
      }
    }
    await Promise.allSettled(tasks);
  }
  return result;
}
