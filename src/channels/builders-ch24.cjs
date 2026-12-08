// AGY Prism Studio -- Ch24 (Context Guard) on-demand channel builder
// Strict 0 B when disabled (returns ''), supports both factory binding and standalone invocation.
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
const { minifySingleSource } = require('../compiler/js-string-pool.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');

const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..', '..');
const STANDALONE_MEM_CACHE = new Map();
const MAX_STANDALONE_CACHE_ENTRIES = 32;

const CH24_FILES = Object.freeze([
  'vendor/context-guard/context-guard-i18n.js',
  'vendor/context-guard/context-guard-shield.js',
  'vendor/context-guard/context-guard-client.js',
]);

const CH24_CONFIG_KEYS = Object.freeze([
  'contextGuard',
  'compactThreshold',
  'language',
  'lang',
  'motionLevel',
  'performanceMode',
]);

const CONTEXT_GUARD_CLEANUP_SNIPPET = `
      try { ((typeof window !== 'undefined' && window.__agPrismContextGuardPending) || globalThis.__agPrismContextGuardPending)?.(); } catch {}
      try { ((typeof window !== 'undefined' && window.__agPrismContextGuard) || globalThis.__agPrismContextGuard)?.destroy?.(); } catch {}
      try { document.getElementById?.('ag-prism-context-guard-cd-css')?.remove?.(); } catch {}
      try { document.querySelectorAll?.('[data-ag-prism-cg-owned="1"],[data-testid="ag-prism-context-guard-countdown"]')?.forEach?.((n) => n.remove?.()); } catch {}
      try {
        const hosts = new Set();
        const pulseBar = document.getElementById?.('ag-prism-pulse-bar');
        if (pulseBar) hosts.add(pulseBar);
        for (const sel of ['#ag-prism-pulse-bar', '[data-ag-prism-pulse-bar]', '#ag-pulse-status-bar', '[data-ag-pulse-bar="true"]']) {
          try {
            document.querySelectorAll?.(sel)?.forEach?.((h) => { if (h) hosts.add(h); });
          } catch {}
        }
        hosts.forEach((host) => {
          try {
            host?.shadowRoot?.querySelectorAll?.('[data-ag-prism-cg-owned="1"]')?.forEach?.((n) => n.remove?.());
          } catch {}
        });
      } catch {}
      try {
        if (typeof window !== 'undefined' && window.__agSessionGuardOwner === 'agy-prism-studio') {
          delete window.__agSessionGuardOwner;
        }
      } catch {}
      try {
        if (globalThis.__agSessionGuardOwner === 'agy-prism-studio') {
          delete globalThis.__agSessionGuardOwner;
        }
      } catch {}
      for (const k of [
        '__agPrismContextGuard',
        '__agPrismContextGuardFactory',
        '__agPrismContextGuardShield',
        '__agPrismContextGuardI18n',
        '__agPrismContextGuardPending',
      ]) {
        try { if (typeof window !== 'undefined') delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }`;

const CONTEXT_GUARD_REMOVE_EXPRESSION = `(() => {${CONTEXT_GUARD_CLEANUP_SNIPPET}
  return { ok: true, status: 'off' };
})()`;

function shouldEnableContextGuard(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  return cfg.contextGuard === 'on' || cfg.contextGuard === true;
}

function unwrapConfigAndOpts(config, opts) {
  let resolvedCfg = config;
  let resolvedOpts = opts;
  if (
    !resolvedOpts &&
    config &&
    typeof config === 'object' &&
    ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config || 'noCache' in config || 'rootDir' in config) &&
    !CH24_CONFIG_KEYS.some((k) => k in config)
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

function readCompiledContextGuardAssets({ baseRootDir, bundleCache, opts }) {
  const effectiveRootDir = resolveEffectiveRootDir(baseRootDir, opts);
  const resolved = CH24_FILES.map((rel) => ({ rel, fullPath: path.join(effectiveRootDir, ...rel.split('/')) }));
  const mainEntry = resolved[resolved.length - 1];
  if (!fs.existsSync(mainEntry.fullPath)) {
    return { sig: '', minRuntime: '', codeHash: '' };
  }
  const existing = resolved.filter((e) => fs.existsSync(e.fullPath));
  const sig = resolved.map((e) => (fs.existsSync(e.fullPath) ? getFileSig(e.fullPath) : '0')).join('|');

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
    const curMem = bundleCache.getChannelMemCache('contextGuard');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'contextGuard',
      sig,
      fileEntries: existing,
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

  const cacheKey = `contextGuard:${effectiveRootDir}`;
  const bypassMem = Boolean(opts && (opts.noCache === true || opts.noDiskCache === true));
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

function buildBootConfigSlice(cfg, extraFields) {
  const out = { ...extraFields };
  for (const [k, v] of Object.entries(cfg)) {
    if (k.startsWith('contextGuard') && v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function wrapContextGuardRuntimeIife({ bootCfgJson, hashJson, minRuntime }) {
  return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const isChannelOn = (c) => Boolean(c && (c.contextGuard === 'on' || c.contextGuard === true));
    const cleanupChannel = () => {${CONTEXT_GUARD_CLEANUP_SNIPPET}
    };
    const getLiveCfg = () => {
      try {
        const api = (typeof window !== 'undefined' && (window.__agPrism || window.__agClaudeStyle)) || globalThis.__agPrism || globalThis.__agClaudeStyle;
        const st = api?.getState?.();
        return st && st.cfg && typeof st.cfg === 'object' ? st.cfg : null;
      } catch {
        return null;
      }
    };

    const bootCfg = ${bootCfgJson};
    const targetHash = ${hashJson};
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
      const syncOpts = Object.assign({}, effectiveCfg, {
        enabled: true,
        lang: resolvedLang,
        language: resolvedLang,
        motionLevel: effectiveCfg.motionLevel || 'ultra',
        performanceMode: effectiveCfg.performanceMode || 'balanced',
      });
      const existing = (typeof window !== 'undefined' && window.__agPrismContextGuard) || globalThis.__agPrismContextGuard;
      if (
        existing &&
        !existing.getDebugState?.()?.destroyed &&
        existing.getStatus?.()?.status !== 'destroyed' &&
        existing.__prismCodeHash === targetHash
      ) {
        try { existing.sync?.(syncOpts); } catch { return { ok: false, status: 'reuse-sync-failed', codeHash: targetHash }; }
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupChannel();
      ;${minRuntime};

      let mounted = (typeof window !== 'undefined' && window.__agPrismContextGuard) || globalThis.__agPrismContextGuard;
      const factory = (typeof window !== 'undefined' && window.__agPrismContextGuardFactory) || globalThis.__agPrismContextGuardFactory;
      if (!mounted && factory) {
        try {
          const rootWin = typeof window !== 'undefined' ? window : globalThis;
          const mountArg = Object.assign({}, syncOpts, { window: rootWin, document, root: rootWin, doc: document, win: rootWin, config: syncOpts, syncOpts });
          if (typeof factory === 'function') mounted = factory(mountArg);
          else if (typeof factory.createContextGuardController === 'function') mounted = factory.createContextGuardController(mountArg);
          else if (typeof factory.mount === 'function') mounted = factory.mount(mountArg);
          else if (typeof factory.create === 'function') mounted = factory.create(mountArg);
        } catch {
          mounted = null;
        }
      }
      if (!mounted || typeof mounted !== 'object') {
        cleanupChannel();
        return { ok: false, status: 'mount-failed', codeHash: targetHash };
      }
      mounted.__prismCodeHash = targetHash;
      try { if (typeof window !== 'undefined') window.__agPrismContextGuard = mounted; } catch {}
      try { globalThis.__agPrismContextGuard = mounted; } catch {}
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
        try { if (typeof window !== 'undefined' && window.__agPrismContextGuardPending === cancelPending) delete window.__agPrismContextGuardPending; } catch {}
        try { if (globalThis.__agPrismContextGuardPending === cancelPending) delete globalThis.__agPrismContextGuardPending; } catch {}
      };
      const onReady = () => {
        if (cancelled) return;
        cancelPending();
        try { mountOrReuse(); } catch {}
      };
      try { ((typeof window !== 'undefined' && window.__agPrismContextGuardPending) || globalThis.__agPrismContextGuardPending)?.(); } catch {}
      try { if (typeof window !== 'undefined') window.__agPrismContextGuardPending = cancelPending; } catch {}
      try { globalThis.__agPrismContextGuardPending = cancelPending; } catch {}
      document.addEventListener('DOMContentLoaded', onReady, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'contextGuard', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
})()`;
}

function createContextGuardChannelBuilder({ rootDir = DEFAULT_ROOT_DIR, readConfig = null, bundleCache = null } = {}) {
  const resolveCfg = (rawConfig) => {
    if (rawConfig && typeof rawConfig === 'object') {
      return reconcileConfigAliases(rawConfig);
    }
    if (typeof readConfig === 'function') {
      return reconcileConfigAliases(readConfig());
    }
    return reconcileConfigAliases(DEFAULT_CONFIG);
  };

  function shouldEnableContextGuardBound(config = null) {
    return shouldEnableContextGuard(resolveCfg(config));
  }

  function buildContextGuardChannelExpressionBound(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts);
    const cfg = resolveCfg(resolvedCfg);
    if (!shouldEnableContextGuard(cfg)) return '';

    const { minRuntime, codeHash } = readCompiledContextGuardAssets({
      baseRootDir: rootDir,
      bundleCache,
      opts: resolvedOpts,
    });
    if (!minRuntime || !codeHash) return '';

    const lang = cfg.language || cfg.lang || 'auto';
    const bootCfg = buildBootConfigSlice(cfg, {
      contextGuard: cfg.contextGuard,
      compactThreshold: cfg.compactThreshold || '80',
      language: lang,
      lang,
      motionLevel: cfg.motionLevel || 'ultra',
      performanceMode: cfg.performanceMode || 'balanced',
    });

    return wrapContextGuardRuntimeIife({
      bootCfgJson: serializeJsonForEval(bootCfg),
      hashJson: serializeJsonForEval(codeHash),
      minRuntime,
    });
  }

  return {
    shouldEnableContextGuard: shouldEnableContextGuardBound,
    buildContextGuardChannelExpression: buildContextGuardChannelExpressionBound,
    buildContextGuardChannel: buildContextGuardChannelExpressionBound,
    CONTEXT_GUARD_REMOVE_EXPRESSION,
  };
}

const defaultBuilder = createContextGuardChannelBuilder();

function buildContextGuardChannelExpression(config = null, opts = null) {
  return defaultBuilder.buildContextGuardChannelExpression(config, opts);
}

module.exports = {
  CH24_FILES,
  CH24_CONFIG_KEYS,
  CONTEXT_GUARD_REMOVE_EXPRESSION,
  shouldEnableContextGuard,
  buildContextGuardChannelExpression,
  buildContextGuardChannel: buildContextGuardChannelExpression,
  createContextGuardChannelBuilder,
  createCh24Builders: createContextGuardChannelBuilder,
};
