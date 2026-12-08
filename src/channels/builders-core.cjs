// Core standalone channel builders: Ch2 (Omni Viewer), Ch3 (Sidebar Studio), Ch6 (Inline Diff)
'use strict';

const fs = require('fs');
const path = require('path');
const {
  getFileSig,
  sha256Text,
  computeHash,
  serializeJsonForEval,
} = require('../utils/fs-safe.cjs');
const {
  OMNI_BINDING,
  SIDEBAR_BINDING,
  reconcileConfigAliases,
} = require('../config/schema.cjs');
const { resolveBundleCachePathOption } = require('../compiler/cache-validate.cjs');
const { minifySingleSource } = require('../compiler/js-string-pool.cjs');
const { packTextJsExpr } = require('../compiler/js-serializer.cjs');
const {
  CHANNEL_OMNI_SIDEBAR_HOST_GUARD,
  CHANNEL_MAIN_FRAME_HOST_GUARD,
} = require('./host-guard.cjs');

const SIDEBAR_LOCALES_2 = new Set(['vi', 'en']);
function normalizeSidebarLocale(raw, detectSystemUiLocale) {
  let s = String(raw || '').trim();
  if (!s || s.toLowerCase() === 'auto') {
    s = typeof detectSystemUiLocale === 'function' ? String(detectSystemUiLocale() || 'en') : 'en';
  }
  const lo = s.toLowerCase().replace(/_/g, '-');
  if (
    lo === 'vi' ||
    lo.startsWith('vi-') ||
    lo === 'vietnamese' ||
    lo === 'tieng viet' ||
    lo === 'tieng-viet' ||
    lo === 'tiếng việt' ||
    lo === 'tiếng-việt'
  ) {
    return 'vi';
  }
  if (lo.startsWith('en') || lo === 'english') return 'en';
  return SIDEBAR_LOCALES_2.has(s) ? s : 'en';
}

function isSafeV2SidebarClientSource(src) {
  if (typeof src !== 'string' || !src.trim()) return false;
  if (!src.includes('SIDEBAR_STUDIO_CLIENT_V2')) return false;
  // Reject any client source referencing setPrefValue / setPrefValues (identifier, string literal, or bracket access)
  if (/setPrefValues?/i.test(src)) return false;
  return true;
}

function createCoreChannelBuilders({ rootDir, pluginVersion, readConfig, bundleCache, detectSystemUiLocale }) {
  function readCompiledOmniClient(opts = null) {
    const omniPath = path.join(rootDir, 'vendor', 'omni-viewer', 'omni-client.js');
    if (!fs.existsSync(omniPath)) {
      return { minCode: '', codeHash: '' };
    }
    const sig = getFileSig(omniPath);
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('omni');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'omni',
      sig,
      fileEntries: [{ rel: 'vendor/omni-viewer/omni-client.js', fullPath: omniPath }],
      opts,
      compileFn: () => {
        const minCode = minifySingleSource(fs.readFileSync(omniPath, 'utf8'), { allowMemberProps: false });
        const codeHash = computeHash(minCode);
        return { minCode, codeHash };
      },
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

  // Ch2 standalone injection: kept outside main bundle budget; supports serverMeta hot-sync & codeHash fast skip
  function buildOmniClientExpression(serverMeta = null, customClientSource = null, opts = null) {
    const resolvedOpts = opts || (customClientSource && typeof customClientSource === 'object' ? customClientSource : null);
    let minCode = '';
    let codeHash = '';
    if (typeof customClientSource === 'string') {
      minCode = customClientSource ? minifySingleSource(customClientSource, { allowMemberProps: false }) : '';
      codeHash = minCode ? computeHash(minCode) : '';
    } else {
      const compiled = readCompiledOmniClient(resolvedOpts);
      minCode = compiled.minCode;
      codeHash = compiled.codeHash;
    }

    const metaJson = serializeJsonForEval(serverMeta && typeof serverMeta === 'object' ? serverMeta : null);
    const hashJson = serializeJsonForEval(codeHash);
    const verJson = serializeJsonForEval(pluginVersion);

    return `(() => {
  try {
${CHANNEL_OMNI_SIDEBAR_HOST_GUARD}

    const serverMeta = ${metaJson};
    window.__agPrismOmniServerMeta = serverMeta;

    if (!window.__agPrismOmniBridge || !window.__agPrismOmniBridge.__prismBridgeReady) {
      try { window.__agPrismOmniBridge?.dispose?.(); } catch {}
      const pending = new Map();
      let seq = 0;
      const sendOmniRpc = (reqObj, timeoutMs = 15000) => {
        const payload = reqObj && typeof reqObj === 'object' ? { ...reqObj } : { action: String(reqObj || 'getServerInfo') };
        const act = payload.action || 'getServerInfo';
        if (act === 'getServerInfo' && window.__agPrismOmniServerMeta && window.__agPrismOmniServerMeta.baseUrl) {
          return Promise.resolve({ ok: true, ...window.__agPrismOmniServerMeta });
        }
        if (typeof window.${OMNI_BINDING} !== 'function') {
          return Promise.resolve({ ok: false, offline: true, action: act, error: 'Omni daemon offline' });
        }
        return new Promise((resolve) => {
          if (pending.size >= 32) {
            resolve({ ok: false, busy: true, action: act });
            return;
          }
          const id = ++seq;
          const timer = setTimeout(() => {
            pending.delete(id);
            resolve({ ok: false, timeout: true, action: act });
          }, timeoutMs);
          pending.set(id, { resolve, timer });
          try {
            window.${OMNI_BINDING}(JSON.stringify({ id, ...payload, action: act, input: payload }));
          } catch (err) {
            clearTimeout(timer);
            pending.delete(id);
            resolve({ ok: false, action: act, error: String(err && err.message ? err.message : err) });
          }
        });
      };
      const bridge = {
        __prismBridgeReady: true,
        isOnline: () => typeof window.${OMNI_BINDING} === 'function',
        getServerMeta: () => window.__agPrismOmniServerMeta || null,
        call: sendOmniRpc,
        getServerInfo: () => sendOmniRpc({ action: 'getServerInfo' }, 6000),
        resolvePath: (opts) => sendOmniRpc({ ...(typeof opts === 'string' ? { rawPath: opts } : opts), action: 'resolvePath' }, 8000),
        revealInFolder: (opts) => sendOmniRpc({ ...(typeof opts === 'string' ? { path: opts } : opts), action: 'revealInFolder' }, 10000),
        openExternal: (opts) => sendOmniRpc({ ...(typeof opts === 'string' ? { target: opts } : opts), action: 'openExternal' }, 10000),
        readTextSlice: (opts) => sendOmniRpc({ ...(typeof opts === 'string' ? { path: opts } : opts), action: 'readTextSlice' }, 15000),
        resolve: (id, res) => {
          const item = pending.get(id);
          if (!item) return;
          clearTimeout(item.timer);
          pending.delete(id);
          item.resolve(res);
        },
        dispose: () => {
          for (const item of pending.values()) {
            clearTimeout(item.timer);
            item.resolve({ ok: false, disposed: true });
          }
          pending.clear();
        },
      };
      window.__agPrismOmniBridge = bridge;
      if (typeof window.__agPrismOmniResolve !== 'function') {
        window.__agPrismOmniResolve = bridge.resolve;
      }
    }

    const omniHash = ${hashJson};
    if (!omniHash) {
      return { ok: true, status: 'bridge-only', version: ${verJson} };
    }
    let omniStatus = 'deferred';
    const mountOmni = () => {
      const prismApi = window.__agPrism || window.__agClaudeStyle;
      const st = prismApi && typeof prismApi.getState === 'function' ? prismApi.getState() : null;
      const cfg = (st && st.cfg) || {};
      const existing = window.__agPrismOmni;
      const reused = Boolean(existing && existing.codeHash === omniHash && typeof existing.sync === 'function');
      if (!reused) {
        try { existing?.destroy?.(); } catch {}
        ${minCode};
        if (window.__agPrismOmni && typeof window.__agPrismOmni === 'object') {
          window.__agPrismOmni.codeHash = omniHash;
        }
      }
      if (cfg.omniModule === 'off') {
        try { window.__agPrismOmni?.sync?.(cfg, serverMeta); } catch {}
        omniStatus = 'disabled';
        return;
      }
      omniStatus = reused ? 'synced' : window.__agPrismOmni ? 'mounted' : 'ready';
      try { window.__agPrismOmni?.sync?.(cfg, serverMeta); } catch {}
    };
    if (document.documentElement) {
      mountOmni();
    } else {
      document.addEventListener('DOMContentLoaded', mountOmni, { once: true });
    }
    return { ok: true, status: omniStatus, version: ${verJson}, codeHash: omniHash };
  } catch (err) {
    return { ok: false, status: 'error', channel: 'omni', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  function buildSidebarI18nPrefix(i18nPath, targetLang) {
    if (!fs.existsSync(i18nPath)) return '';
    try {
      const dict = JSON.parse(fs.readFileSync(i18nPath, 'utf8'));
      const enObj = dict && dict.en;
      if (!enObj) return '';
      const keys = Object.keys(enObj).sort();
      const kStr = keys.join(',');
      const lang = targetLang && dict[targetLang] ? targetLang : 'en';
      const langVals = keys.map((k) => dict[lang][k]);
      const packed = packTextJsExpr(JSON.stringify([kStr, langVals]));
      return `window.__agPrismSidebarI18n=(()=>{const[k,v]=JSON.parse(${packed});return{l:${serializeJsonForEval(lang)},k,v};})();`;
    } catch {
      return '';
    }
  }

  function readCompiledSidebarClient(opts = null, targetLang = 'en') {
    const sidebarPath = path.join(rootDir, 'vendor', 'sidebar-studio', 'sidebar-client.js');
    if (!fs.existsSync(sidebarPath)) {
      return { minCode: '', codeHash: '' };
    }
    const modalsPath = path.join(rootDir, 'vendor', 'sidebar-studio', 'sidebar-client-modals.js');
    const hasModals = fs.existsSync(modalsPath);
    const i18nPath = path.join(rootDir, 'vendor', 'sidebar-studio', 'sidebar-i18n.json');
    const hasI18n = fs.existsSync(i18nPath);
    const sig = `${hasModals ? getFileSig(modalsPath) : ''}|${getFileSig(sidebarPath)}|${hasI18n ? getFileSig(i18nPath) : ''}|${targetLang}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('sidebar');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [];
    if (hasModals) {
      fileEntries.push({ rel: 'vendor/sidebar-studio/sidebar-client-modals.js', fullPath: modalsPath });
    }
    fileEntries.push({ rel: 'vendor/sidebar-studio/sidebar-client.js', fullPath: sidebarPath });
    if (hasI18n) {
      fileEntries.push({ rel: 'vendor/sidebar-studio/sidebar-i18n.json', fullPath: i18nPath });
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'sidebar',
      sig,
      fileEntries,
      extraTag: `v2safe-${targetLang}`,
      opts,
      compileFn: () => {
        const rawText = fs.readFileSync(sidebarPath, 'utf8');
        if (!isSafeV2SidebarClientSource(rawText)) {
          return { minCode: '', codeHash: '' };
        }
        let modalsText = '';
        if (hasModals) {
          modalsText = fs.readFileSync(modalsPath, 'utf8');
          if (/setPrefValues?/i.test(modalsText)) {
            return { minCode: '', codeHash: '' };
          }
        }
        const i18nPrefix = buildSidebarI18nPrefix(i18nPath, targetLang);
        const minModals = modalsText ? minifySingleSource(modalsText, { allowMemberProps: false }) : '';
        const minMain = minifySingleSource(rawText, { allowMemberProps: false });
        const minClient = minModals ? `${minModals};\n${minMain}` : minMain;
        const minCode = i18nPrefix ? `${i18nPrefix}${minClient}` : minClient;
        const codeHash = computeHash(minCode);
        return { minCode, codeHash };
      },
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

  // Ch3 standalone injection (Sidebar Studio): kept outside main bundle; supports meta hot-sync, codeHash skip & hot teardown
  function buildSidebarStudioExpression(serverMeta = null, customClientSource = null, opts = null) {
    const resolvedOpts = opts || (customClientSource && typeof customClientSource === 'object' ? customClientSource : null);
    const cfg = resolvedOpts && resolvedOpts.config && typeof resolvedOpts.config === 'object'
      ? reconcileConfigAliases(resolvedOpts.config)
      : readConfig();
    const targetLang = normalizeSidebarLocale(cfg?.language || cfg?.lang || 'auto', detectSystemUiLocale);
    let minCode = '';
    let codeHash = '';
    if (typeof customClientSource === 'string') {
      minCode = customClientSource && isSafeV2SidebarClientSource(customClientSource)
        ? minifySingleSource(customClientSource, { allowMemberProps: false })
        : '';
      codeHash = minCode ? computeHash(minCode) : '';
    } else {
      const compiled = readCompiledSidebarClient(resolvedOpts, targetLang);
      minCode = compiled.minCode;
      codeHash = compiled.codeHash;
    }

    const metaJson = serializeJsonForEval(serverMeta && typeof serverMeta === 'object' ? serverMeta : null);
    const hashJson = serializeJsonForEval(codeHash);
    const verJson = serializeJsonForEval(pluginVersion);

    return `(() => {
  try {
${CHANNEL_OMNI_SIDEBAR_HOST_GUARD}

    const serverMeta = ${metaJson};
    window.__agPrismSidebarMeta = serverMeta;

    if (!window.__agPrismSidebarBridge || !window.__agPrismSidebarBridge.__prismBridgeReady) {
      try { window.__agPrismSidebarBridge?.dispose?.(); } catch {}
      const pending = new Map();
      let seq = 0;
      const sendSidebarRpc = (reqObj, timeoutMs = 15000) => {
        const payload = reqObj && typeof reqObj === 'object' ? { ...reqObj } : { action: String(reqObj || 'get-state') };
        const act = payload.action || 'get-state';
        if (typeof window.${SIDEBAR_BINDING} !== 'function') {
          return Promise.resolve({ ok: false, offline: true, action: act, error: { code: 'CAPABILITY_UNAVAILABLE', message: 'Sidebar Studio daemon offline', retryable: true } });
        }
        return new Promise((resolve) => {
          if (pending.size >= 32) {
            resolve({ ok: false, busy: true, action: act, error: { code: 'BUSY', message: 'Sidebar RPC queue full', retryable: true } });
            return;
          }
          const id = ++seq;
          const timer = setTimeout(() => {
            pending.delete(id);
            resolve({ ok: false, timeout: true, action: act, error: { code: 'CAPABILITY_UNAVAILABLE', message: 'Sidebar RPC timeout', retryable: true } });
          }, timeoutMs);
          pending.set(id, { resolve, timer });
          try {
            window.${SIDEBAR_BINDING}(JSON.stringify({ id, version: 2, ...payload, action: act }));
          } catch (err) {
            clearTimeout(timer);
            pending.delete(id);
            resolve({ ok: false, action: act, error: { code: 'INVALID_ARGUMENT', message: String(err && err.message ? err.message : err) } });
          }
        });
      };
      const bridge = {
        __prismBridgeReady: true,
        schemaVersion: 2,
        isOnline: () => typeof window.${SIDEBAR_BINDING} === 'function',
        getMeta: () => window.__agPrismSidebarMeta || null,
        call: sendSidebarRpc,
        rpc: sendSidebarRpc,
        getState: () => sendSidebarRpc({ action: 'get-state' }, 8000),
        syncCatalog: (payload) => sendSidebarRpc({ action: 'sync-catalog', payload: payload && typeof payload === 'object' ? payload : {} }, 8000),
        createSparkBox: (opts) => sendSidebarRpc({ action: 'create-spark-box', payload: typeof opts === 'string' ? { name: opts } : (opts || {}) }, 15000),
        pickFolder: (opts) => sendSidebarRpc({ action: 'pick-folder', payload: opts && typeof opts === 'object' ? opts : {} }, 120000),
        revealFolder: (opts) => sendSidebarRpc({ action: 'reveal-folder', payload: typeof opts === 'string' ? { path: opts } : (opts || {}) }, 10000),
        resolve: (id, res) => {
          const item = pending.get(id);
          if (!item) return;
          clearTimeout(item.timer);
          pending.delete(id);
          item.resolve(res);
        },
        dispose: () => {
          for (const item of pending.values()) {
            clearTimeout(item.timer);
            item.resolve({ ok: false, disposed: true });
          }
          pending.clear();
        },
      };
      window.__agPrismSidebarBridge = bridge;
      if (typeof window.__agPrismSidebarResolve !== 'function') {
        window.__agPrismSidebarResolve = bridge.resolve;
      }
    }

    const cleanupSidebarDom = (preserveRuntimeState = false) => {
      try { window.__agPrismSidebar?.destroy?.({ preserveRuntimeState: Boolean(preserveRuntimeState) }); } catch {}
      try { delete window.__agPrismSidebar; } catch {}
      if (!preserveRuntimeState) { try { delete window.__agPrismSidebarI18n; delete window.__agPrismSidebarModals; delete globalThis.__agPrismSidebarModals; } catch {} }
      try {
        document.getElementById('ag-prism-sidebar-studio-css')?.remove();
        document.querySelectorAll('[data-ag-prism-sidebar-owned="1"], .ag-prism-sidebar-studio, .ag-prism-sidebar-rail, .ag-prism-sidebar-popover, .ag-prism-sidebar-modal').forEach((n) => n.remove());
        if (!preserveRuntimeState && document.documentElement) {
          ['data-ag-prism-mode', 'data-ag-prism-chat-kind', 'data-ag-prism-chat-telemetry', 'data-ag-cs-space', 'data-ag-cs-space-palette', 'data-ag-cs-space-accent'].forEach((a) => document.documentElement.removeAttribute(a));
        }
      } catch {}
    };

    const sidebarHash = ${hashJson};
    if (!sidebarHash) {
      const prismApi0 = window.__agPrism || window.__agClaudeStyle;
      const cfg0 = prismApi0 && typeof prismApi0.getState === 'function' ? prismApi0.getState()?.cfg || {} : {};
      if (cfg0.sidebarStudio !== 'on') {
        cleanupSidebarDom(false);
        return { ok: true, status: 'disabled', version: ${verJson} };
      }
      return { ok: true, status: 'bridge-only', version: ${verJson} };
    }

    let sidebarStatus = 'deferred';
    const mountSidebar = () => {
      const prismApi = window.__agPrism || window.__agClaudeStyle;
      const st = prismApi && typeof prismApi.getState === 'function' ? prismApi.getState() : null;
      const cfg = (st && st.cfg) || {};
      if (document.documentElement) {
        document.documentElement.setAttribute('data-ag-prism-sidebar-studio', cfg.sidebarStudio === 'on' ? 'on' : 'off');
      }
      if (cfg.sidebarStudio !== 'on') {
        cleanupSidebarDom(false);
        sidebarStatus = 'disabled';
        return;
      }
      const existing = window.__agPrismSidebar;
      const reused = Boolean(existing && !existing.destroyed && existing.codeHash === sidebarHash && typeof existing.sync === 'function');
      if (!reused) {
        cleanupSidebarDom(true);
        ${minCode};
        if (window.__agPrismSidebar && typeof window.__agPrismSidebar === 'object') {
          window.__agPrismSidebar.codeHash = sidebarHash;
        }
      }
      sidebarStatus = reused ? 'synced' : window.__agPrismSidebar ? 'mounted' : 'ready';
      try { window.__agPrismSidebar?.sync?.(cfg, serverMeta); } catch {}
    };
    if (document.documentElement) {
      mountSidebar();
    } else {
      document.addEventListener('DOMContentLoaded', mountSidebar, { once: true });
    }
    return { ok: true, status: sidebarStatus, version: ${verJson}, codeHash: sidebarHash };
  } catch (err) {
    return { ok: false, status: 'error', channel: 'sidebar', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  function readCompiledInlineDiffClient(opts = null) {
    const clientPath = path.join(rootDir, 'vendor', 'inline-diff', 'inline-diff-client.js');
    if (!fs.existsSync(clientPath)) {
      return { sig: '', minCode: '', codeHash: '' };
    }
    const sig = getFileSig(clientPath);
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('inlineDiff');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'inlineDiff',
      sig,
      fileEntries: [{ rel: 'vendor/inline-diff/inline-diff-client.js', fullPath: clientPath }],
      opts,
      compileFn: () => {
        const minCode = minifySingleSource(fs.readFileSync(clientPath, 'utf8'), { allowMemberProps: false });
        const codeHash = computeHash(minCode);
        return { minCode, codeHash };
      },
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

  // Ch6 standalone injection (Inline Diff preview + styles & context menu): decoupled from Ch1, returns '' if missing, codeHash idempotent
  function buildInlineDiffInjectExpression(config = null, opts = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    if (cfg.inlineDiffModule === 'off' || cfg.inlineDiffModule === false) return '';
    let minCode = '';
    let codeHash = '';
    if (opts && typeof opts.customClientSource === 'string') {
      minCode = opts.customClientSource ? minifySingleSource(opts.customClientSource, { allowMemberProps: false }) : '';
      codeHash = minCode ? computeHash(minCode) : '';
    } else {
      const compiled = readCompiledInlineDiffClient(opts);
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

    const cleanupInlineDiff = () => {
      try { (window.__agPrismInlineDiff || globalThis.__agPrismInlineDiff)?.destroy?.(); } catch {}
      try { document.getElementById?.('ag-prism-inline-diff-css')?.remove?.(); } catch {}
      try { document.querySelectorAll?.('.ag-cs-inline-diff-box, .ag-cs-diff-ctx-menu')?.forEach?.((el) => el.remove()); } catch {}
      try { delete window.__agPrismInlineDiff; } catch {}
      try { delete globalThis.__agPrismInlineDiff; } catch {}
      try { delete window.__agPrismInlineDiffFactory; } catch {}
      try { delete globalThis.__agPrismInlineDiffFactory; } catch {}
      try { delete window.__agPrismInlineDiffResolve; } catch {}
    };
    const getLiveCfg = () => {
      try {
        const st = window.__agPrism?.getState?.();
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
      const effectiveCfg = getLiveCfg() || bootCfg;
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
    isSafeV2SidebarClientSource,
    buildOmniClientExpression,
    buildSidebarStudioExpression,
    buildInlineDiffInjectExpression,
  };
}

module.exports = {
  isSafeV2SidebarClientSource,
  createCoreChannelBuilders,
};
