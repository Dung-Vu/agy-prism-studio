// AGY Prism Studio -- Ch6 (Inline Diff Preview) on-demand modular channel builder
// Strict 0 B when disabled (returns ''), supports both createCh6Builders factory binding and standalone invocation.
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
const MAX_STANDALONE_CACHE_ENTRIES = 16;

const CH6_BUDGET_BYTES = 112 * 1024;
const CH6_FILES = Object.freeze([
  'vendor/inline-diff/inline-diff-ls-bridge.js',
  'vendor/inline-diff/inline-diff-annotations.js',
  'vendor/inline-diff/inline-diff-i18n.js',
  'vendor/inline-diff/inline-diff-styles.js',
  'vendor/inline-diff/inline-diff-syntax.js',
  'vendor/inline-diff/inline-diff-renderer.js',
  'vendor/inline-diff/inline-diff-client.js',
]);

const INLINE_DIFF_CLEANUP_SNIPPET = `
      try { (window.__agPrismInlineDiff || globalThis.__agPrismInlineDiff)?.destroy?.(); } catch {}
      try { document.getElementById?.('ag-prism-inline-diff-css')?.remove?.(); } catch {}
      try { document.querySelectorAll?.('.ag-cs-inline-diff-box, .ag-cs-diff-ctx-menu')?.forEach?.((el) => el.remove()); } catch {}
      try {
        const b = window.__agPrismAnnotationBasket || globalThis.__agPrismAnnotationBasket;
        if (b && typeof b.getOwnerCount === 'function' && b.getOwnerCount() === 0) {
          try { document.getElementById?.('ag-prism-annotation-basket-css')?.remove?.(); } catch {}
          try { document.querySelectorAll?.('.ag-ab-dock, .ag-ab-toast')?.forEach?.((el) => el.remove()); } catch {}
          try { delete window.__agPrismAnnotationBasket; delete globalThis.__agPrismAnnotationBasket; } catch {}
          try { delete window.__agPrismAnnotationBasketFactory; delete globalThis.__agPrismAnnotationBasketFactory; } catch {}
        }
      } catch {}
      for (const k of [
        '__agPrismInlineDiff',
        '__agPrismInlineDiffFactory',
        '__agPrismInlineDiffI18n',
        '__agPrismInlineDiffCss',
        '__agPrismInlineDiffSyntax',
        '__agPrismInlineDiffRenderer',
        '__agPrismInlineDiffResolve',
        '__agPrismResolveInlineDiff',
      ]) {
        try { delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }`;

const INLINE_DIFF_REMOVE_EXPRESSION = `(() => {${INLINE_DIFF_CLEANUP_SNIPPET}
  return { ok: true, status: 'off' };
})()`;

function resolveInlineDiffToggleValue(rawConfig, mergedCfg = null) {
  if (rawConfig && typeof rawConfig === 'object') {
    if (rawConfig.inlineDiffModule !== undefined) return rawConfig.inlineDiffModule;
    if (rawConfig.inlineDiff !== undefined) return rawConfig.inlineDiff;
  }
  if (mergedCfg && typeof mergedCfg === 'object') {
    if (mergedCfg.inlineDiffModule !== undefined) return mergedCfg.inlineDiffModule;
    if (mergedCfg.inlineDiff !== undefined) return mergedCfg.inlineDiff;
  }
  return 'on';
}

function shouldEnableInlineDiff(cfg) {
  const val = resolveInlineDiffToggleValue(cfg);
  return val !== 'off' && val !== false;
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

function readCompiledInlineDiffAssets({ baseRootDir, bundleCache, opts }) {
  const effectiveRootDir = resolveEffectiveRootDir(baseRootDir, opts);
  const clientPath = path.join(effectiveRootDir, 'vendor', 'inline-diff', 'inline-diff-client.js');
  if (!fs.existsSync(clientPath)) {
    return { sig: '', minCode: '', codeHash: '' };
  }
  const fileEntries = CH6_FILES
    .map((rel) => ({ rel, fullPath: path.join(effectiveRootDir, ...rel.split('/')) }))
    .filter((e) => fs.existsSync(e.fullPath));
  const sig = fileEntries.map((f) => `${f.rel}:${getFileSig(f.fullPath)}`).join('|');

  const compileFn = () => {
    const rawCombined = fileEntries.map((f) => fs.readFileSync(f.fullPath, 'utf8')).join(';\n');
    const minCode = rawCombined ? minifySingleSource(rawCombined, { allowMemberProps: false }) : '';
    const codeHash = minCode ? computeHash(minCode) : '';
    return { minCode, codeHash };
  };

  const normalizedBaseRoot = path.resolve(baseRootDir || DEFAULT_ROOT_DIR);
  const useBundleCache =
    bundleCache &&
    typeof bundleCache.getChannelMemCache === 'function' &&
    typeof bundleCache.resolveChannelAssetsWithDiskCache === 'function' &&
    effectiveRootDir === normalizedBaseRoot;

  if (useBundleCache) {
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('inlineDiff');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'inlineDiff',
      sig,
      fileEntries,
      opts,
      compileFn,
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minCode: assets.minCode,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minCode}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minCode: entry.minCode,
        codeHash: entry.codeHash,
      }),
    });
  }

  const cacheKey = `inlineDiff:${effectiveRootDir}`;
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

function createCh6Builders({ rootDir = DEFAULT_ROOT_DIR, readConfig = null, bundleCache = null } = {}) {
  const resolveCfg = (rawConfig) => {
    if (rawConfig && typeof rawConfig === 'object') {
      const merged = reconcileConfigAliases(rawConfig);
      if (rawConfig.inlineDiffModule === undefined && rawConfig.inlineDiff !== undefined) {
        merged.inlineDiffModule = rawConfig.inlineDiff === false || rawConfig.inlineDiff === 'off' ? 'off' : 'on';
      }
      return merged;
    }
    if (typeof readConfig === 'function') {
      return reconcileConfigAliases(readConfig());
    }
    return reconcileConfigAliases(DEFAULT_CONFIG);
  };

  function shouldEnableInlineDiffBound(config = null) {
    const cfg = resolveCfg(config);
    return shouldEnableInlineDiff(cfg);
  }

  function buildInlineDiffInjectExpression(config = null, opts = null) {
    const cfg = resolveCfg(config);
    if (!shouldEnableInlineDiff(cfg)) {
      return '';
    }
    let minCode = '';
    let codeHash = '';
    if (opts && typeof opts.customClientSource === 'string') {
      minCode = opts.customClientSource ? minifySingleSource(opts.customClientSource, { allowMemberProps: false }) : '';
      codeHash = minCode ? computeHash(minCode) : '';
    } else {
      const compiled = readCompiledInlineDiffAssets({
        baseRootDir: rootDir,
        bundleCache,
        opts,
      });
      minCode = compiled.minCode;
      codeHash = compiled.codeHash;
    }
    if (!minCode || !codeHash) {
      return '';
    }

    const bootCfgJson = serializeJsonForEval(cfg);
    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const cleanupInlineDiff = () => {${INLINE_DIFF_CLEANUP_SNIPPET}
    };
    const isDiffOff = (c) => Boolean(c && (c.inlineDiffModule === 'off' || c.inlineDiffModule === false || (c.inlineDiffModule === undefined && (c.inlineDiff === 'off' || c.inlineDiff === false))));
    const getLiveCfg = () => {
      try {
        const st = (window.__agPrism || window.__agClaudeStyle)?.getState?.();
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
      if (isDiffOff(liveCfg)) {
        cleanupInlineDiff();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const effectiveCfg = liveCfg || bootCfg;
      const existing = window.__agPrismInlineDiff || globalThis.__agPrismInlineDiff;
      if (existing && !existing.getDebugState?.()?.destroyed && existing.__prismCodeHash === targetHash && typeof existing.sync === 'function') {
        try { existing.sync(effectiveCfg); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupInlineDiff();
      ;${minCode};

      let mounted = window.__agPrismInlineDiff || globalThis.__agPrismInlineDiff;
      const factory = window.__agPrismInlineDiffFactory || globalThis.__agPrismInlineDiffFactory;
      if (!mounted && typeof factory === 'function') {
        try {
          mounted = factory({ window, document });
        } catch {}
      }
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismInlineDiff = mounted; } catch {}
        try { globalThis.__agPrismInlineDiff = mounted; } catch {}
      }
      if (typeof factory === 'function') {
        try { window.__agPrismInlineDiffFactory = factory; } catch {}
        try { globalThis.__agPrismInlineDiffFactory = factory; } catch {}
      }
      try { mounted?.sync?.(effectiveCfg); } catch {}
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'inlineDiff', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
})()`;
  }

  return {
    CH6_FILES,
    CH6_BUDGET_BYTES,
    INLINE_DIFF_REMOVE_EXPRESSION,
    shouldEnableInlineDiff: shouldEnableInlineDiffBound,
    buildInlineDiffInjectExpression,
  };
}

const defaultBuilder = createCh6Builders();

function buildInlineDiffInjectExpression(config = null, opts = null) {
  return defaultBuilder.buildInlineDiffInjectExpression(config, opts);
}

module.exports = {
  CH6_FILES,
  CH6_BUDGET_BYTES,
  INLINE_DIFF_REMOVE_EXPRESSION,
  shouldEnableInlineDiff,
  buildInlineDiffInjectExpression,
  createCh6Builders,
  createInlineDiffChannelBuilder: createCh6Builders,
};
