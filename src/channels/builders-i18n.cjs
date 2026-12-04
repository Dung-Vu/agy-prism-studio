// Host localization channel builders: Ch4 (Host UI dynamic localization / reverse EN restore) & Layer B (Swarm sidebar)
'use strict';

const fs = require('fs');
const path = require('path');
const {
  getFileSig,
  sha256Text,
  computeHash,
  serializeJsonForEval,
} = require('../utils/fs-safe.cjs');
const { reconcileConfigAliases } = require('../config/schema.cjs');
const { resolveBundleCachePathOption } = require('../compiler/cache-validate.cjs');
const { packTextJsExpr } = require('../compiler/js-serializer.cjs');
const { minifySingleSource } = require('../compiler/js-string-pool.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');

const DICT_COMPRESS_THRESHOLD_BYTES = 470000;

function createI18nChannelBuilders({ rootDir, readConfig, detectSystemUiLocale, bundleCache }) {
  const isViLocaleTag = (raw) => {
    const norm = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    return (
      norm === 'vi' ||
      norm.startsWith('vi-') ||
      norm === 'vietnamese' ||
      norm === 'tieng-viet' ||
      norm === 'tieng viet' ||
      norm === 'tiếng việt' ||
      norm === 'tiếng-việt'
    );
  };

  function resolveHostI18nLocale() {
    return 'vi';
  }

  function getHostI18nDictionaryPath() {
    return path.join(rootDir, 'vendor', 'host-i18n', 'vi.json');
  }

  function getSwarmI18nDictionaryPath() {
    return path.join(rootDir, 'vendor', 'host-i18n', 'swarm-vi.json');
  }

  function shouldEnableHostI18n(config, hostLocaleHint = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    const mode = cfg.hostLocalization || 'auto';
    const lang = cfg.language || cfg.lang || 'auto';
    // Off mode mounts Ch4 in reverse-EN restore mode (gently suppresses external DOM localization without touching app.asar)
    if (mode === 'off') return true;
    const viExists = fs.existsSync(getHostI18nDictionaryPath());
    if (mode === 'on') return viExists;
    if (isViLocaleTag(lang)) return viExists;
    if (String(lang).trim().toLowerCase() === 'auto') {
      const sysLocale = hostLocaleHint || detectSystemUiLocale();
      const stripped = String(sysLocale || '').trim().split(/[.@]/)[0];
      return viExists && isViLocaleTag(stripped);
    }
    return false;
  }

  function readCompiledHostI18nAssets(opts = null) {
    const rtPath = path.join(rootDir, 'vendor', 'host-i18n', 'host-i18n-runtime.js');
    const revPath = path.join(rootDir, 'vendor', 'host-i18n', 'reverse-patterns.js');
    const cfg = opts?.config && typeof opts.config === 'object' ? reconcileConfigAliases(opts.config) : readConfig();
    const effectiveLang = resolveHostI18nLocale(cfg.language || cfg.lang || 'auto', opts?.hostLocaleHint || null);
    const dictPath = getHostI18nDictionaryPath(cfg, opts?.hostLocaleHint || null);
    const dictRel = path.basename(dictPath);
    if (!fs.existsSync(rtPath) || !fs.existsSync(dictPath)) {
      return { minRuntime: '', dictRaw: '', codeHash: '' };
    }
    const hasRev = fs.existsSync(revPath);
    const sig = `${effectiveLang}|${getFileSig(rtPath)}|${hasRev ? getFileSig(revPath) : 'norev'}|${getFileSig(dictPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('hostI18n');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [];
    if (hasRev) fileEntries.push({ rel: 'vendor/host-i18n/reverse-patterns.js', fullPath: revPath });
    fileEntries.push({ rel: 'vendor/host-i18n/host-i18n-runtime.js', fullPath: rtPath });
    fileEntries.push({ rel: `vendor/host-i18n/${dictRel}`, fullPath: dictPath });
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'hostI18n',
      sig,
      fileEntries,
      extraTag: effectiveLang,
      opts,
      compileFn: () => {
        const minRev = hasRev ? minifySingleSource(fs.readFileSync(revPath, 'utf8'), { allowMemberProps: false }) : '';
        const minRt = minifySingleSource(fs.readFileSync(rtPath, 'utf8'), { allowMemberProps: false });
        const minRuntime = minRev ? `${minRev};\n${minRt}` : minRt;
        const parsedDict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));
        const plainJson = JSON.stringify(parsedDict).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
        const dictRaw = `JSON.parse(${packTextJsExpr(plainJson, 5600)})`;
        const codeHash = computeHash(`${minRuntime}:${dictRaw}`);
        return { minRuntime, dictRaw, codeHash };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        dictRaw: assets.dictRaw,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}\0${assets.dictRaw}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minRuntime: entry.minRuntime,
        dictRaw: entry.dictRaw,
        codeHash: entry.codeHash,
      }),
    });
  }

  // Ch4 standalone injection (Host UI dynamic localization + reverse-EN restore): kept outside Ch1, loads only active locale dict
  function buildHostI18nExpression(config = null, hostLocaleHint = null, opts = null) {
    let resolvedLocaleHint = hostLocaleHint;
    let resolvedOpts = opts;
    if (hostLocaleHint && typeof hostLocaleHint === 'object' && !resolvedOpts) {
      resolvedOpts = hostLocaleHint;
      resolvedLocaleHint = null;
    }
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    if (!shouldEnableHostI18n(cfg, resolvedLocaleHint)) {
      return '';
    }
    const effectiveHostLang = resolveHostI18nLocale(cfg.language || cfg.lang || 'auto', resolvedLocaleHint);
    const { minRuntime, dictRaw, codeHash } = readCompiledHostI18nAssets({
      ...(resolvedOpts || {}),
      config: { ...cfg, language: effectiveHostLang },
      hostLocaleHint: resolvedLocaleHint,
    });
    if (!minRuntime || !dictRaw) {
      return '';
    }
    const mode = cfg.hostLocalization === 'on' ? 'on' : cfg.hostLocalization === 'off' ? 'off' : 'auto';
    const modeJson = serializeJsonForEval(mode);
    const localeOption = `locale: ${JSON.stringify(effectiveHostLang)},`;
    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    let targetMode = ${modeJson};
    try {
      const liveCfg = window.__agPrism?.getState?.()?.cfg;
      if (liveCfg && typeof liveCfg === 'object') {
        if (liveCfg.hostLocalization === 'off') {
          targetMode = 'off';
        } else if (liveCfg.hostLocalization === 'on') {
          targetMode = 'on';
        } else {
          targetMode = 'auto';
          const liveLang = liveCfg.language || liveCfg.lang || '';
          const lowLive = String(liveLang).trim().toLowerCase().replace(/_/g, '-');
          const isLiveVi = lowLive === 'vi' || lowLive.startsWith('vi-') || lowLive === 'vietnamese' || lowLive === 'tieng-viet' || lowLive === 'tieng viet' || lowLive === 'ti\\u1ebfng vi\\u1ec7t' || lowLive === 'ti\\u1ebfng-vi\\u1ec7t';
          if (liveLang && !isLiveVi && lowLive !== 'auto') {
            try { window.__agPrismHostI18n?.destroy?.(); document.documentElement?.removeAttribute?.('data-ag-prism-host-i18n'); } catch {}
            return { ok: true, status: 'off', skippedByLiveCfg: true };
          }
          if (!liveLang || lowLive === 'auto') {
            const navLang = String(
              (typeof navigator !== 'undefined' && ((navigator.languages && navigator.languages[0]) || navigator.language)) || ''
            )
              .trim()
              .split(/[.@]/)[0]
              .toLowerCase()
              .replace(/_/g, '-');
            if (navLang && navLang !== 'vi' && !navLang.startsWith('vi-')) {
              try { window.__agPrismHostI18n?.destroy?.(); document.documentElement?.removeAttribute?.('data-ag-prism-host-i18n'); } catch {}
              return { ok: true, status: 'off', skippedByLiveCfg: true };
            }
          }
        }
      }
    } catch {}

    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const existing = window.__agPrismHostI18n;
      if (existing && existing.__prismCodeHash === targetHash && typeof existing.getStatus === 'function') {
        const st = existing.getStatus();
        const isHealthyForTarget =
          st &&
          st.mode === targetMode &&
          (targetMode === 'off'
            ? st.status === 'off-enforced' || st.status === 'off-blocked'
            : st.status === 'active' || st.status === 'yielded');
        if (isHealthyForTarget) {
          return { ok: true, reused: true, codeHash: targetHash, ...st };
        }
        if (typeof existing.setMode === 'function') {
          const switched = existing.setMode(targetMode);
          try { (window.__agPrism || window.__agClaudeStyle)?.sync?.(); } catch {}
          return { ok: true, modeSwitched: true, codeHash: targetHash, ...switched };
        }
      }
      try { existing?.destroy?.(); } catch {}

      ${minRuntime};
      const factory = window.__agPrismHostI18nFactory || globalThis.__agPrismHostI18nFactory;
      if (!factory || typeof factory.mountHostI18n !== 'function') {
        return { ok: false, status: 'factory-missing' };
      }
      const inst = factory.mountHostI18n({
        root: window,
        doc: document,
        mode: targetMode,
        ${localeOption}
        dict: ${dictRaw},
      });
      if (inst && typeof inst === 'object') {
        inst.__prismCodeHash = targetHash;
      }
      const cur = inst && typeof inst.getStatus === 'function' ? inst.getStatus() : { status: 'active' };
      try { (window.__agPrism || window.__agClaudeStyle)?.sync?.(); } catch {}
      return { ok: true, codeHash: targetHash, ...cur };
    };

    if (needDomMarkerOnReady && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'hostI18n', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  function shouldEnableSwarmI18n(config, hostLocaleHint = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    const mode = cfg.hostLocalization || 'auto';
    // Native Swarm panel is English: off mode or missing locale strictly 0-attach / immediate teardown to EN
    if (mode === 'off') return false;
    if (!shouldEnableHostI18n(cfg, hostLocaleHint)) return false;
    return fs.existsSync(getSwarmI18nDictionaryPath(cfg, hostLocaleHint));
  }

  function readCompiledSwarmI18nAssets(opts = null) {
    const rtPath = path.join(rootDir, 'vendor', 'host-i18n', 'swarm-i18n-runtime.js');
    const cfg = opts?.config && typeof opts.config === 'object' ? reconcileConfigAliases(opts.config) : readConfig();
    const effectiveLang = resolveHostI18nLocale(cfg.language || cfg.lang || 'auto', opts?.hostLocaleHint || null);
    const dictPath = getSwarmI18nDictionaryPath(cfg, opts?.hostLocaleHint || null);
    const dictRel = path.basename(dictPath);
    if (!fs.existsSync(rtPath) || !fs.existsSync(dictPath)) {
      return { minRuntime: '', dictRaw: '', codeHash: '' };
    }
    const sig = `${effectiveLang}|${getFileSig(rtPath)}|${getFileSig(dictPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('swarmI18n');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [
      { rel: 'vendor/host-i18n/swarm-i18n-runtime.js', fullPath: rtPath },
      { rel: `vendor/host-i18n/${dictRel}`, fullPath: dictPath },
    ];
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'swarmI18n',
      sig,
      fileEntries,
      extraTag: effectiveLang,
      opts,
      compileFn: () => {
        const minRuntime = minifySingleSource(fs.readFileSync(rtPath, 'utf8'), { allowMemberProps: false });
        const parsedDict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));
        const dictRaw = JSON.stringify(parsedDict).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
        const codeHash = computeHash(`${minRuntime}:${dictRaw}`);
        return { minRuntime, dictRaw, codeHash };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        dictRaw: assets.dictRaw,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}\0${assets.dictRaw}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minRuntime: entry.minRuntime,
        dictRaw: entry.dictRaw,
        codeHash: entry.codeHash,
      }),
    });
  }

  // Issue #18 Layer B: Swarm sidebar webview (plugin://swarm--swarm_board-*) on-demand CDP localization expression
  // Zero app.asar edits, 0 B Ch1 overhead, loads only active locale dict with 100% lossless EN restore
  function buildSwarmI18nExpression(config = null, hostLocaleHint = null, opts = null) {
    let resolvedLocaleHint = hostLocaleHint;
    let resolvedOpts = opts;
    if (hostLocaleHint && typeof hostLocaleHint === 'object' && !resolvedOpts) {
      resolvedOpts = hostLocaleHint;
      resolvedLocaleHint = null;
    }
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    if (!shouldEnableSwarmI18n(cfg, resolvedLocaleHint)) {
      return '';
    }
    const effectiveSwarmLang = resolveHostI18nLocale(cfg.language || cfg.lang || 'auto', resolvedLocaleHint);
    const { minRuntime, dictRaw, codeHash } = readCompiledSwarmI18nAssets({
      ...(resolvedOpts || {}),
      config: { ...cfg, language: effectiveSwarmLang },
      hostLocaleHint: resolvedLocaleHint,
    });
    if (!minRuntime || !dictRaw) {
      return '';
    }
    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
    try {
      const loc = typeof window !== 'undefined' && window.location;
      if (
        !loc ||
        loc.protocol !== 'plugin:' ||
        !/^swarm--swarm_board-\\d+$/.test(String(loc.hostname || '')) ||
        loc.port ||
        loc.username ||
        loc.password ||
        String(loc.pathname || '/') !== '/'
      ) {
        return { ok: false, status: 'skipped-non-swarm-url' };
      }
    } catch {
      return { ok: false, status: 'skipped-non-swarm-url' };
    }

    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      const existing = window.__agPrismSwarmI18n;
      if (existing && existing.__prismCodeHash === targetHash && typeof existing.getStatus === 'function') {
        const st = existing.getStatus();
        if (st && (st.status === 'active' || st.status === 'yielded')) {
          if (st.status === 'active' && typeof existing.scan === 'function') {
            try { existing.scan(); } catch {}
          }
          return { ok: true, reused: true, codeHash: targetHash, ...st };
        }
      }
      try { existing?.destroy?.(); } catch {}

      ${minRuntime};
      const factory = window.__agPrismSwarmI18nFactory || globalThis.__agPrismSwarmI18nFactory;
      if (!factory || typeof factory.mountSwarmI18n !== 'function') {
        return { ok: false, status: 'factory-missing' };
      }
      const inst = factory.mountSwarmI18n({
        root: window,
        doc: document,
        dict: ${dictRaw},
      });
      if (inst && typeof inst === 'object') {
        inst.__prismCodeHash = targetHash;
      }
      const cur = inst && typeof inst.getStatus === 'function' ? inst.getStatus() : { status: 'active' };
      return { ok: Boolean(inst && inst.ok !== false), codeHash: targetHash, ...cur };
    };

    if (typeof document !== 'undefined' && document.readyState === 'loading' && !document.body && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'swarmI18n', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  return {
    resolveHostI18nLocale,
    getHostI18nDictionaryPath,
    getSwarmI18nDictionaryPath,
    shouldEnableHostI18n,
    buildHostI18nExpression,
    shouldEnableSwarmI18n,
    buildSwarmI18nExpression,
  };
}

module.exports = {
  createI18nChannelBuilders,
};
