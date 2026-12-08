// AGY Prism Studio -- Ch25 (Composer Draft Persistence) on-demand channel builder
// Off-state is strictly 0 compile / 0 inject / 0 resident memory (returns ''), supporting both factory and standalone modes
'use strict';

const fs = require('fs');
const path = require('path');
const {
  getFileSig,
  sha256Text,
  computeHash,
  serializeJsonForEval,
} = require('../utils/fs-safe.cjs');
const { DEFAULT_CONFIG, reconcileConfigAliases } = require('../config/schema.cjs');
const { resolveBundleCachePathOption } = require('../compiler/cache-validate.cjs');
const { minifyJs, minifySingleSource } = require('../compiler/js-string-pool.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');

const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..', '..');
const STANDALONE_MEM_CACHE = new Map();
const MAX_STANDALONE_CACHE_ENTRIES = 32;

const DRAFTS_BINDING = '__agPrismComposerDraftsRpc';
const COMPOSER_DRAFTS_BINDING = DRAFTS_BINDING;

const CH25_FILES = Object.freeze([
  'vendor/composer-drafts/composer-drafts-dom.js',
  'vendor/composer-drafts/composer-drafts-client.js',
]);

const CH25_CONFIG_KEYS = Object.freeze([
  'composerDrafts',
  'language',
  'lang',
]);

const COMPOSER_DRAFTS_CLEANUP_SNIPPET = `
      try { ((typeof window !== 'undefined' && window.__agPrismComposerDraftsPending) || globalThis.__agPrismComposerDraftsPending)?.(); } catch {}
      try { ((typeof window !== 'undefined' && window.__agPrismComposerDrafts) || globalThis.__agPrismComposerDrafts)?.destroy?.(); } catch {}
      try { ((typeof window !== 'undefined' && window.__agPrismComposerDraftsBridge) || globalThis.__agPrismComposerDraftsBridge)?.dispose?.(); } catch {}
      for (const k of [
        '__agPrismComposerDrafts',
        '__agPrismComposerDraftsFactory',
        '__agPrismComposerDraftsDom',
        '__agPrismComposerDraftsBridge',
        '__agPrismComposerDraftsResolve',
        '__agPrismComposerDraftsPending',
      ]) {
        try { if (typeof window !== 'undefined') delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }`;

const COMPOSER_DRAFTS_REMOVE_EXPRESSION = `(() => {${COMPOSER_DRAFTS_CLEANUP_SNIPPET}
  return { ok: true, status: 'off' };
})()`;

function shouldEnableComposerDrafts(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  return cfg.composerDrafts === 'on' || cfg.composerDrafts === true;
}

function unwrapConfigAndOpts(config, opts, cfgKeys) {
  let resolvedCfg = config;
  let resolvedOpts = opts;
  if (
    !resolvedOpts &&
    config &&
    typeof config === 'object' &&
    ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config || 'rootDir' in config) &&
    !cfgKeys.some((k) => k in config)
  ) {
    resolvedOpts = config;
    resolvedCfg = null;
  }
  return { resolvedCfg, resolvedOpts };
}

function resolveEffectiveRootDir(baseRootDir, opts) {
  if (opts && typeof opts.rootDir === 'string' && opts.rootDir.trim()) {
    return path.resolve(opts.rootDir.trim());
  }
  return typeof baseRootDir === 'string' && baseRootDir.trim()
    ? path.resolve(baseRootDir.trim())
    : DEFAULT_ROOT_DIR;
}

function setStandaloneMemCache(key, value) {
  if (STANDALONE_MEM_CACHE.has(key)) STANDALONE_MEM_CACHE.delete(key);
  STANDALONE_MEM_CACHE.set(key, value);
  if (STANDALONE_MEM_CACHE.size > MAX_STANDALONE_CACHE_ENTRIES) {
    const oldestKey = STANDALONE_MEM_CACHE.keys().next().value;
    if (oldestKey !== undefined) STANDALONE_MEM_CACHE.delete(oldestKey);
  }
}

function readCompiledChannelAssets({
  channelName,
  relFiles,
  baseRootDir,
  bundleCache,
  opts,
}) {
  const effectiveRootDir = resolveEffectiveRootDir(baseRootDir, opts);
  const list = Array.isArray(relFiles) ? relFiles : [];
  if (!list.length) return { sig: '', minRuntime: '', codeHash: '' };
  const resolved = list.map((rel) => ({ rel, fullPath: path.join(effectiveRootDir, ...rel.split('/')) }));
  const mainEntry = resolved[resolved.length - 1];
  if (!fs.existsSync(mainEntry.fullPath)) {
    return { sig: '', minRuntime: '', codeHash: '' };
  }
  const existing = resolved.filter((e) => fs.existsSync(e.fullPath));
  const sig = resolved.map((e) => (fs.existsSync(e.fullPath) ? getFileSig(e.fullPath) : '0')).join('|');
  const fileEntries = existing;

  const compileFn = () => {
    const parts = existing.map((e) =>
      minifySingleSource(fs.readFileSync(e.fullPath, 'utf8'), { allowMemberProps: false })
    );
    const minRuntime = parts.filter(Boolean).join(';\n');
    const codeHash = minRuntime ? computeHash(minRuntime) : '';
    return { minRuntime, codeHash };
  };

  const normalizedBaseRoot = path.resolve(baseRootDir || DEFAULT_ROOT_DIR);
  const useBundleCache =
    bundleCache &&
    typeof bundleCache.getChannelMemCache === 'function' &&
    typeof bundleCache.resolveChannelAssetsWithDiskCache === 'function' &&
    effectiveRootDir === normalizedBaseRoot;

  if (useBundleCache) {
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache(channelName);
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName,
      sig,
      fileEntries,
      opts,
      compileFn,
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minRuntime: entry.minRuntime,
        codeHash: entry.codeHash,
      }),
    });
  }

  const cacheKey = `${channelName}:${effectiveRootDir}`;
  const bypassMem = Boolean(opts && opts.noCache === true);
  const cached = !bypassMem ? STANDALONE_MEM_CACHE.get(cacheKey) : null;
  if (cached && cached.sig === sig && cached.codeHash) {
    return cached;
  }
  const compiled = compileFn();
  const record = { ...compiled, sig };
  if (!bypassMem && record.codeHash) {
    setStandaloneMemCache(cacheKey, record);
  }
  return record;
}

function buildBootConfigSlice(cfg, prefix, extraFields) {
  const out = { ...extraFields };
  for (const [k, v] of Object.entries(cfg)) {
    if (k.startsWith(prefix) && v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

const WRAPPED_TEMPLATE_CACHE = new Map();

function getMinifiedCh25Wrapper({ channelName, globalKey, factoryKey, pendingKey, liveCheckExpr, cleanupBody }) {
  const cacheKey = `${channelName}\0${globalKey}\0${factoryKey}\0${pendingKey}\0${liveCheckExpr}\0${cleanupBody}`;
  const cached = WRAPPED_TEMPLATE_CACHE.get(cacheKey);
  if (cached) return cached;
  const wrapperTemplate = `(targetHash) => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}
    const isChannelOn = ${liveCheckExpr};
    const cleanupChannel = () => {${cleanupBody}};
    const getLiveCfg = () => {
      try {
        const api = (typeof window !== 'undefined' && (window.__agPrism || window.__agClaudeStyle)) || globalThis.__agPrism || globalThis.__agClaudeStyle;
        const st = api?.getState?.();
        return st && st.cfg && typeof st.cfg === 'object' ? st.cfg : null;
      } catch {
        return null;
      }
    };
    const bootCfg = __BC__;
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const liveCfg = getLiveCfg();
      const effectiveCfg = liveCfg ? Object.assign({}, bootCfg, liveCfg) : bootCfg;
      if (liveCfg && !isChannelOn(effectiveCfg)) {
        cleanupChannel();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const resolvedLang = effectiveCfg.language || effectiveCfg.lang || 'auto';
      const syncOpts = Object.assign({}, effectiveCfg, { enabled: true, lang: resolvedLang, language: resolvedLang });
      const existing = (typeof window !== 'undefined' && window.${globalKey}) || globalThis.${globalKey};
      if (existing && !existing.getDebugState?.()?.destroyed && existing.getStatus?.()?.status !== 'destroyed' && existing.__prismCodeHash === targetHash) {
        try { existing.sync?.(syncOpts); } catch { return { ok: false, status: 'reuse-sync-failed', codeHash: targetHash }; }
        try { existing.retryPendingLoad?.(); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }
      cleanupChannel();
      {;__RAW_BODY__;}
      let mounted = (typeof window !== 'undefined' && window.${globalKey}) || globalThis.${globalKey};
      const factory = (typeof window !== 'undefined' && window.${factoryKey}) || globalThis.${factoryKey};
      if (!mounted && typeof factory === 'function') {
        try {
          const rootWin = typeof window !== 'undefined' ? window : globalThis;
          mounted = factory(Object.assign({}, syncOpts, { window: rootWin, document, root: rootWin, doc: document, win: rootWin, config: syncOpts, syncOpts }));
        } catch {
          mounted = null;
        }
      }
      if (!mounted || typeof mounted !== 'object') {
        cleanupChannel();
        return { ok: false, status: 'mount-failed', codeHash: targetHash };
      }
      mounted.__prismCodeHash = targetHash;
      try { if (typeof window !== 'undefined') window.${globalKey} = mounted; } catch {}
      try { globalThis.${globalKey} = mounted; } catch {}
      try { mounted.sync?.(syncOpts); } catch {
        cleanupChannel();
        return { ok: false, status: 'sync-failed', codeHash: targetHash };
      }
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };
    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      let cancelled = false;
      const cancelPending = () => {
        cancelled = true;
        try { document.removeEventListener?.('DOMContentLoaded', onReady); } catch {}
        try { if (typeof window !== 'undefined' && window.${pendingKey} === cancelPending) delete window.${pendingKey}; } catch {}
        try { if (globalThis.${pendingKey} === cancelPending) delete globalThis.${pendingKey}; } catch {}
      };
      const onReady = () => {
        if (cancelled) return;
        cancelPending();
        try { mountOrReuse(); } catch {}
      };
      try { ((typeof window !== 'undefined' && window.${pendingKey}) || globalThis.${pendingKey})?.(); } catch {}
      try { if (typeof window !== 'undefined') window.${pendingKey} = cancelPending; } catch {}
      try { globalThis.${pendingKey} = cancelPending; } catch {}
      document.addEventListener('DOMContentLoaded', onReady, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return __ERR_BND__(err);
  }
}`;
  const minWrap = minifyJs(wrapperTemplate)
    .replace(
      /__ERR_BND__\(([^)]+)\)/,
      (_, errVar) =>
        `{ ok: false, status: 'error', channel: '${channelName}', error: String(${errVar} && ${errVar}.message || ${errVar}).slice(0, 300), stack: String(${errVar} && ${errVar}.stack || '').slice(0, 600) }`
    );
  WRAPPED_TEMPLATE_CACHE.set(cacheKey, minWrap);
  return minWrap;
}

function wrapChannelRuntimeIife({
  channelName,
  globalKey,
  factoryKey,
  pendingKey,
  liveCheckExpr,
  cleanupBody,
  bootCfgJson,
  hashJson,
  minRuntime,
}) {
  const minWrap = getMinifiedCh25Wrapper({
    channelName,
    globalKey,
    factoryKey,
    pendingKey,
    liveCheckExpr,
    cleanupBody,
  });
  const slots = { __BC__: bootCfgJson, __RAW_BODY__: minRuntime };
  const body = minWrap.replace(/__BC__|__RAW_BODY__/g, (tok) => slots[tok]);
  return `(() => { const targetHash = ${hashJson}; return (${body})(targetHash); })()`;
}

function createComposerDraftsBuilders({ rootDir = DEFAULT_ROOT_DIR, readConfig = null, bundleCache = null } = {}) {
  const resolveCfg = (rawConfig) => {
    if (rawConfig && typeof rawConfig === 'object') {
      return reconcileConfigAliases(rawConfig);
    }
    if (typeof readConfig === 'function') {
      return reconcileConfigAliases(readConfig());
    }
    return reconcileConfigAliases(DEFAULT_CONFIG);
  };

  function shouldEnableComposerDraftsBound(config = null) {
    return shouldEnableComposerDrafts(resolveCfg(config));
  }

  function buildComposerDraftsChannelExpressionBound(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, CH25_CONFIG_KEYS);
    const cfg = resolveCfg(resolvedCfg);
    if (!shouldEnableComposerDrafts(cfg)) return '';

    const { minRuntime, codeHash } = readCompiledChannelAssets({
      channelName: 'composerDrafts',
      relFiles: CH25_FILES,
      baseRootDir: rootDir,
      bundleCache,
      opts: resolvedOpts,
    });
    if (!minRuntime || !codeHash) return '';

    const lang = cfg.language || cfg.lang || 'auto';
    const bootCfg = buildBootConfigSlice(cfg, 'composerDrafts', {
      composerDrafts: cfg.composerDrafts,
      language: lang,
      lang,
    });

    return wrapChannelRuntimeIife({
      channelName: 'composerDrafts',
      globalKey: '__agPrismComposerDrafts',
      factoryKey: '__agPrismComposerDraftsFactory',
      pendingKey: '__agPrismComposerDraftsPending',
      liveCheckExpr: `(c) => Boolean(c && (c.composerDrafts === 'on' || c.composerDrafts === true))`,
      cleanupBody: COMPOSER_DRAFTS_CLEANUP_SNIPPET,
      bootCfgJson: serializeJsonForEval(bootCfg),
      hashJson: serializeJsonForEval(codeHash),
      minRuntime,
    });
  }

  function clearComposerDraftsMemCacheBound() {
    STANDALONE_MEM_CACHE.clear();
    try { bundleCache?.setChannelMemCache?.('composerDrafts', null); } catch {}
  }

  return {
    DRAFTS_BINDING,
    COMPOSER_DRAFTS_BINDING,
    shouldEnableComposerDrafts: shouldEnableComposerDraftsBound,
    buildComposerDraftsChannelExpression: buildComposerDraftsChannelExpressionBound,
    buildComposerDraftsChannel: buildComposerDraftsChannelExpressionBound,
    clearComposerDraftsMemCache: clearComposerDraftsMemCacheBound,
    COMPOSER_DRAFTS_REMOVE_EXPRESSION,
  };
}

const defaultBuilders = createComposerDraftsBuilders();

function buildComposerDraftsChannelExpression(config = null, opts = null) {
  return defaultBuilders.buildComposerDraftsChannelExpression(config, opts);
}

function buildComposerDraftsChannel(config = null, opts = null) {
  return defaultBuilders.buildComposerDraftsChannelExpression(config, opts);
}

function clearComposerDraftsMemCache() {
  return defaultBuilders.clearComposerDraftsMemCache();
}

module.exports = {
  DRAFTS_BINDING,
  COMPOSER_DRAFTS_BINDING,
  CH25_FILES,
  CH25_CONFIG_KEYS,
  COMPOSER_DRAFTS_CLEANUP_SNIPPET,
  COMPOSER_DRAFTS_REMOVE_EXPRESSION,
  buildComposerDraftsChannelExpression,
  buildComposerDraftsChannel,
  clearComposerDraftsMemCache,
  shouldEnableComposerDrafts,
  createComposerDraftsBuilders,
};
