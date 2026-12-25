// Deferred runtime channel builders: Ch13 (Telemetry HUD & vial), Ch14 (Effort Slider),
// Ch15 (Workbench Enhancer), Ch16 (Context Menu /btw), Ch18 (Matrix Ripple Engine)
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
const { minifyEmbeddedCssTemplate } = require('../compiler/js-serializer.cjs');
const { minifyJs, minifySingleSource } = require('../compiler/js-string-pool.cjs');
const { minifyEmbeddedGlslTemplates, stripUnusedUpstreamMenuObserver } = require('../compiler/part-preprocess.cjs');
const { WORKBENCH_ENHANCER_UI_KEYS, EFFORT_UI_KEYS, buildDeferredChannelUiSliceExpr } = require('../compiler/ch1-templates.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');
const { createTelemetryChannelBuilders } = require('./builders-telemetry.cjs');

const EFFORT_SLIDER_WRAPPER_TPL = minifyJs(`(targetHash) => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}
    __UI__

    const cleanupEffortSlider = () => {
      try { (window.__agPrismEffortSlider || globalThis.__agPrismEffortSlider)?.destroy?.(); } catch {}
      try {
        if (window.__agCodexEffortSliderInstance && window.__agCodexEffortSliderInstance.__prismOwned) {
          try { window.__agCodexEffortSliderInstance.stop?.(); } catch {}
          delete window.__agCodexEffortSliderInstance;
        }
      } catch {}
      try { document.querySelector?.('#ag-codex-effort-slider-styles[data-ag-prism-slider="1"]')?.remove?.(); } catch {}
      try { document.getElementById?.('ag-prism-effort-slider-hide')?.remove?.(); } catch {}
      try { document.documentElement?.removeAttribute?.('data-ces-slider-ready'); } catch {}
      for (const k of ['__agCrystalPrismCore','__agOrchCrystalPanel','__agEffortSliderI18n','__agPrismModelSync','__agPrismEffortSlider','AntigravityCodexEffortSlider','__agCodexEffortSliderDisableAutoBoot']) {
        try { delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }
    };
    const getLiveCfg = () => {
      try {
        const st = (window.__agPrism || window.__agClaudeStyle)?.getState?.();
        return st && st.cfg && typeof st.cfg === 'object' ? st.cfg : null;
      } catch { return null; }
    };

    const bootCfg = __BC__;
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const liveCfg = getLiveCfg();
      const liveMode = liveCfg ? (liveCfg.effortSliderModule !== undefined ? liveCfg.effortSliderModule : liveCfg.effortSlider) : undefined;
      if (liveMode === 'off' || liveMode === false) {
        cleanupEffortSlider();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const effectiveCfg = liveCfg || bootCfg;
      const existing = window.__agPrismEffortSlider || globalThis.__agPrismEffortSlider;
      const hasCrystal = Boolean((window.__agCrystalPrismCore || globalThis.__agCrystalPrismCore) && (window.__agOrchCrystalPanel || globalThis.__agOrchCrystalPanel));
      if (existing && existing.__prismCodeHash === targetHash && hasCrystal && typeof existing.sync === 'function') {
        try { existing.sync(effectiveCfg); } catch {}
        try { (window.__agPrism || window.__agClaudeStyle)?.syncAbsorbed?.(); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupEffortSlider();
      {;__RT__;}

      const cp = globalThis.__agCrystalPrismCore || window.__agCrystalPrismCore;
      if (cp) { try { window.__agCrystalPrismCore = cp; globalThis.__agCrystalPrismCore = cp; } catch {} }
      const ocp = globalThis.__agOrchCrystalPanel || window.__agOrchCrystalPanel;
      if (ocp) { try { window.__agOrchCrystalPanel = ocp; globalThis.__agOrchCrystalPanel = ocp; } catch {} }
      const ms = globalThis.__agPrismModelSync || window.__agPrismModelSync;
      if (ms) { try { window.__agPrismModelSync = ms; globalThis.__agPrismModelSync = ms; } catch {} }
      const mounted = window.__agPrismEffortSlider || globalThis.__agPrismEffortSlider;
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismEffortSlider = mounted; } catch {}
        try { globalThis.__agPrismEffortSlider = mounted; } catch {}
      }
      try { mounted?.sync?.(effectiveCfg); } catch {}
      try { (window.__agPrism || window.__agClaudeStyle)?.syncAbsorbed?.(); } catch {}
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: '__CH__', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  }`).replace("status:'error',channel:'__CH__'", "status: 'error', channel: 'effortSlider'");

function unwrapConfigAndOpts(config, opts, cfgKeys) {
  let resolvedCfg = config;
  let resolvedOpts = opts;
  if (
    !resolvedOpts &&
    config &&
    typeof config === 'object' &&
    ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config) &&
    !cfgKeys.some((k) => k in config)
  ) {
    resolvedOpts = config;
    resolvedCfg = null;
  }
  return { resolvedCfg, resolvedOpts };
}

function createRuntimeChannelBuilders({ rootDir, readConfig, bundleCache }) {
  // ── Channel 13: Telemetry (vial-core + capsule-skin + popover-layout + speed-card + pulse-vial-bridge + inline-fallback) ──
  const { shouldEnableTelemetry, buildTelemetryChannelExpression } = createTelemetryChannelBuilders({
    rootDir,
    readConfig,
    bundleCache,
  });

  // ── Channel 14: Effort Slider (crystal-prism-core + orch-crystal-panel + model-sync-helper + upstream-client + slider-coexist) ──
  function shouldEnableEffortSlider(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    const raw = cfg.effortSliderModule !== undefined ? cfg.effortSliderModule : cfg.effortSlider;
    return raw !== 'off' && raw !== false;
  }

  function readCompiledEffortSliderAssets(opts = null) {
    const cpRel = 'crystal-prism-core.js';
    const ocpRel = 'src/runtime/orch-crystal-panel.js';
    const msRel = 'vendor/effort-slider/model-sync-helper.js';
    const upRel = 'vendor/effort-slider/upstream-client.js';
    const coRel = 'vendor/effort-slider/slider-coexist.js';
    const cpPath = path.join(rootDir, cpRel);
    const ocpPath = path.join(rootDir, 'src', 'runtime', 'orch-crystal-panel.js');
    const msPath = path.join(rootDir, 'vendor', 'effort-slider', 'model-sync-helper.js');
    const upPath = path.join(rootDir, 'vendor', 'effort-slider', 'upstream-client.js');
    const coPath = path.join(rootDir, 'vendor', 'effort-slider', 'slider-coexist.js');
    if (!fs.existsSync(cpPath) || !fs.existsSync(ocpPath) || !fs.existsSync(upPath) || !fs.existsSync(coPath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const hasMs = fs.existsSync(msPath);
    const sig = `${getFileSig(cpPath)}|${getFileSig(ocpPath)}|${hasMs ? getFileSig(msPath) : 'noms'}|${getFileSig(upPath)}|${getFileSig(coPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('effortSlider');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [{ rel: cpRel, fullPath: cpPath }, { rel: ocpRel, fullPath: ocpPath }];
    if (hasMs) fileEntries.push({ rel: msRel, fullPath: msPath });
    fileEntries.push({ rel: upRel, fullPath: upPath }, { rel: coRel, fullPath: coPath });
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'effortSlider',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const cpPre = minifyEmbeddedGlslTemplates(fs.readFileSync(cpPath, 'utf8'));
        const cpMin = minifySingleSource(cpPre, { allowMemberProps: false });
        const ocpMin = minifySingleSource(fs.readFileSync(ocpPath, 'utf8'), { allowMemberProps: false });
        const msMin = hasMs ? minifySingleSource(fs.readFileSync(msPath, 'utf8'), { allowMemberProps: false }) : '';
        const upPre = stripUnusedUpstreamMenuObserver(fs.readFileSync(upPath, 'utf8'));
        const upMin = minifySingleSource(upPre, { allowMemberProps: false });
        const coMin = minifySingleSource(fs.readFileSync(coPath, 'utf8'), { allowMemberProps: false });
        const minRuntime =
          `${cpMin};\n${ocpMin};\n` +
          (msMin ? `${msMin};\n` : '') +
          'globalThis.__agCodexEffortSliderDisableAutoBoot=!0;if(typeof window!=="undefined")window.__agCodexEffortSliderDisableAutoBoot=!0;\n' +
          `${upMin};\n${coMin}`;
        const codeHash = computeHash(minRuntime);
        return { minRuntime, codeHash };
      },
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

  function buildEffortSliderChannelExpression(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, ['effortSliderModule', 'effortSlider', 'effortMemory', 'effortMemoryMap', 'language', 'lang']);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableEffortSlider(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledEffortSliderAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const ch14Cfg = {
      effortSliderModule: cfg.effortSliderModule !== undefined ? cfg.effortSliderModule : cfg.effortSlider,
      effortMemory: cfg.effortMemory,
      ...(cfg.effortMemoryMap && typeof cfg.effortMemoryMap === 'object' && !Array.isArray(cfg.effortMemoryMap) ? { effortMemoryMap: cfg.effortMemoryMap } : {}),
      language: cfg.language,
    };
    const bootCfgJson = serializeJsonForEval(ch14Cfg);
    const hashJson = serializeJsonForEval(codeHash);
    const uiSliceExpr = buildDeferredChannelUiSliceExpr(rootDir, cfg, EFFORT_UI_KEYS);
    const tplMap = { __UI__: uiSliceExpr, __BC__: bootCfgJson, __RT__: minRuntime };

    return `(() => { const targetHash = ${hashJson}; return (${EFFORT_SLIDER_WRAPPER_TPL.replace(/__UI__|__BC__|__RT__/g, (m) => tplMap[m])})(targetHash); })()`;
  }

  // ── Channel 15: Workbench Enhancer (host-workbench-enhancer.js) ────────────
  function shouldEnableWorkbenchEnhancer(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    if (cfg.workbenchEnhancer === 'off' || cfg.workbenchEnhancer === false) return false;
    if (
      cfg.sidebarRestyle === false &&
      (cfg.sidebarNavFold === 'off' || cfg.sidebarNavFold === false) &&
      (cfg.scrollBottomMotion === 'instant' || cfg.scrollBottomMotion === 'off') &&
      cfg.motionLevel === 'off'
    ) {
      return false;
    }
    return true;
  }

  function readCompiledWorkbenchEnhancerAssets(opts = null) {
    const rels = ['vendor/workbench/overlay-scrollbar-clip.js', 'src/runtime/host-style-index.js', 'src/runtime/sidebar-motion.js', 'host-workbench-enhancer.js'];
    const mainPath = path.join(rootDir, 'host-workbench-enhancer.js');
    if (!fs.existsSync(mainPath)) return { sig: '', minRuntime: '', codeHash: '' };
    const resolved = rels.map((rel) => ({ rel, fullPath: path.join(rootDir, ...rel.split('/')) }));
    const existing = resolved.filter((e) => fs.existsSync(e.fullPath));
    const sig = resolved.map((e) => (fs.existsSync(e.fullPath) ? getFileSig(e.fullPath) : '0')).join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('workbenchEnhancer');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'workbenchEnhancer',
      sig,
      fileEntries: existing,
      opts,
      compileFn: () => {
        const minRuntime = existing.map((e) => minifySingleSource(fs.readFileSync(e.fullPath, 'utf8'), { allowMemberProps: false })).join(';\n');
        const codeHash = computeHash(minRuntime);
        return { minRuntime, codeHash };
      },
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

  function buildWorkbenchEnhancerChannelExpression(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, [
      'workbenchEnhancer', 'sidebarRestyle', 'sidebar', 'sidebarNavFold', 'scrollBottomMotion', 'motionLevel', 'language', 'lang',
    ]);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableWorkbenchEnhancer(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledWorkbenchEnhancerAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const hashJson = serializeJsonForEval(codeHash);
    const uiSliceExpr = buildDeferredChannelUiSliceExpr(rootDir, cfg, WORKBENCH_ENHANCER_UI_KEYS);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}
    ${uiSliceExpr}

    const cleanupEnhancer = () => {
      try { (window.__agPrism || window.__agClaudeStyle)?.detachHostEnhancer?.(); } catch {}
      try { const sc = window.__agPrismScrollbarClip || globalThis.__agPrismScrollbarClip; sc?.__activeGuard?.destroy?.(); sc?.c?.(document); } catch {}
      try { document.getElementById?.('ag-prism-sidebar-motion-css')?.remove?.(); } catch {}
      try { document.querySelectorAll?.('[data-ag-sidebar-motion]')?.forEach?.((n) => n.removeAttribute?.('data-ag-sidebar-motion')); } catch {}
      try {
        document.querySelectorAll?.('.ag-cs-code-fold-btn,.ag-cs-nav-outline-popover,.ag-cs-nav-outline-trigger,.ag-cs-sb-more-wrap')?.forEach?.((n) => n.remove());
      } catch {}
      for (const k of ['__agPrismHostEnhancer', '__agPrismScrollbarClip', '__agPrismHostStyleIndex', '__agPrismSidebarMotion']) {
        try { delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }
    };
    const isLiveDisabled = () => {
      try {
        const c = (window.__agPrism || window.__agClaudeStyle)?.getState?.()?.cfg;
        if (!c || typeof c !== 'object') return false;
        if (c.workbenchEnhancer === 'off' || c.workbenchEnhancer === false) return true;
        return (
          c.sidebarRestyle === false &&
          (c.sidebarNavFold === 'off' || c.sidebarNavFold === false) &&
          (c.scrollBottomMotion === 'instant' || c.scrollBottomMotion === 'off') &&
          c.motionLevel === 'off'
        );
      } catch { return false; }
    };

    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      if (isLiveDisabled()) {
        cleanupEnhancer();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const existing = window.__agPrismHostEnhancer || globalThis.__agPrismHostEnhancer;
      if (existing && existing.__prismCodeHash === targetHash) {
        try {
          const api = window.__agPrism || window.__agClaudeStyle;
          if (typeof api?.syncHostEnhancer === 'function') api.syncHostEnhancer();
          else api?.sync?.();
        } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupEnhancer();
      ;${minRuntime};

      const mod = globalThis.__agPrismHostEnhancer || window.__agPrismHostEnhancer;
      for (const k of ['__agPrismScrollbarClip', '__agPrismHostStyleIndex', '__agPrismSidebarMotion']) {
        const v = globalThis[k] || window[k];
        if (v) { try { window[k] = v; globalThis[k] = v; } catch {} }
      }
      if (mod && typeof mod === 'object') {
        try { (window.__agPrismScrollbarClip || globalThis.__agPrismScrollbarClip)?.w?.(mod); } catch {}
        mod.__prismCodeHash = targetHash;
        try { window.__agPrismHostEnhancer = mod; } catch {}
        try { globalThis.__agPrismHostEnhancer = mod; } catch {}
      }
      try {
        const api = window.__agPrism || window.__agClaudeStyle;
        if (typeof api?.syncHostEnhancer === 'function') api.syncHostEnhancer();
        else api?.sync?.();
      } catch {}
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'workbenchEnhancer', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  // ── Channel 16: Context Menu, Four-Zone Pack & /btw ────────────────────────
  const CONTEXT_MENU_FILES = Object.freeze([
    'vendor/context-menu/context-menu-host-bridge.js',
    'vendor/context-menu/context-menu-i18n.js',
    'vendor/context-menu/context-menu-styles.js',
    'vendor/context-menu/context-menu-share-card.js',
    'vendor/context-menu/context-menu-actions.js',
    'vendor/context-menu/context-menu-zones.js',
    'vendor/context-menu/context-menu-turn-bar.js',
    'context-menu-btw.js',
  ]);

  function shouldEnableContextMenu(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return cfg.contextMenu !== false && cfg.contextMenu !== 'off';
  }

  function readCompiledContextMenuAssets(opts = null) {
    const rootCtrlPath = path.join(rootDir, 'context-menu-btw.js');
    if (!fs.existsSync(rootCtrlPath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const fileEntries = CONTEXT_MENU_FILES
      .map((rel) => ({ rel, fullPath: path.join(rootDir, ...rel.split('/')) }))
      .filter((e) => fs.existsSync(e.fullPath));
    const sig = fileEntries.map((f) => `${f.rel}:${getFileSig(f.fullPath)}`).join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('contextMenu');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'contextMenu',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const rawCombined = fileEntries.map((f) => fs.readFileSync(f.fullPath, 'utf8')).join(';\n');
        const minRuntime = minifySingleSource(rawCombined, { allowMemberProps: false });
        const codeHash = computeHash(minRuntime);
        return { minRuntime, codeHash };
      },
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

  function buildContextMenuChannelExpression(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, ['contextMenu', 'language', 'lang', 'motionLevel']);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableContextMenu(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledContextMenuAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const bootCfgJson = serializeJsonForEval(cfg);
    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const cleanupCtx = () => {
      try { (window.__agPrismContextMenu || globalThis.__agPrismContextMenu)?.destroy?.(); } catch {}
      try { (window.__agPrismContextMenuTurnBar || globalThis.__agPrismContextMenuTurnBar)?.destroy?.(); } catch {}
      try { document.getElementById?.('ag-prism-ctx-menu-css')?.remove?.(); } catch {}
      try { document.getElementById?.('ag-prism-share-card-css')?.remove?.(); } catch {}
      try { document.querySelectorAll?.('.ag-cs-ctx-menu,.ag-cs-ctx-submenu,.ag-cs-ctx-toast,.ag-prism-share-backdrop,[data-ag-prism-ctx-menu="1"],[data-ag-prism-turn-btn],[data-ag-prism-turn-bar="1"],.ag-prism-turn-bar-menu')?.forEach?.((n) => n.remove()); } catch {}
      for (const k of ['__agPrismContextMenu', '__agPrismContextMenuBtw', '__agPrismContextMenuTurnBar', '__agPrismContextMenuZones', '__agPrismContextMenuActions', '__agPrismContextMenuShareCard', '__agPrismContextMenuShare', '__agPrismContextMenuStyles', '__agPrismContextMenuCss', '__agPrismContextMenuStyleId', '__agPrismContextMenuIcons', '__agPrismContextMenuInferIcon', '__agPrismContextMenuI18n']) {
        try { delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }
    };
    const getLiveCfg = () => {
      try {
        const st = (window.__agPrism || window.__agClaudeStyle)?.getState?.();
        return st && st.cfg && typeof st.cfg === 'object' ? st.cfg : null;
      } catch { return null; }
    };

    const bootCfg = ${bootCfgJson};
    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const liveCfg = getLiveCfg();
      if (liveCfg && (liveCfg.contextMenu === false || liveCfg.contextMenu === 'off')) {
        cleanupCtx();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const effectiveCfg = liveCfg || bootCfg;
      const enabledNow = effectiveCfg.contextMenu !== false && effectiveCfg.contextMenu !== 'off';
      const syncOpts = {
        enabled: enabledNow,
        turnBarEnabled: enabledNow,
        lang: effectiveCfg.language || effectiveCfg.lang || 'auto',
        motionLevel: effectiveCfg.motionLevel || 'ultra',
      };
      const existing = window.__agPrismContextMenu || globalThis.__agPrismContextMenu;
      if (existing && !existing.getState?.()?.destroyed && existing.__prismCodeHash === targetHash) {
        try { existing.sync?.(syncOpts); } catch {}
        try { (window.__agPrism || window.__agClaudeStyle)?.syncAbsorbed?.(); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupCtx();
      ;${minRuntime};

      const mounted = window.__agPrismContextMenu || globalThis.__agPrismContextMenu;
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismContextMenu = mounted; } catch {}
        try { globalThis.__agPrismContextMenu = mounted; } catch {}
      }
      try { mounted?.sync?.(syncOpts); } catch {}
      try { (window.__agPrism || window.__agClaudeStyle)?.syncAbsorbed?.(); } catch {}
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'contextMenu', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  // ── Channel 18: Matrix Ripple & Horizon Glow Engine (ripple-worker + ripple-core + home-ripple-host) ──
  function isRippleEngineEnabledCfg(cfg) {
    const homeOn = (cfg.homeLayout || cfg.homeMode || 'studio') !== 'off' && (cfg.homeRipple !== false || cfg.homeGlow !== false);
    const convOn =
      (cfg.convRipple && cfg.convRipple !== 'off') ||
      (cfg.ambientIntensity !== 'off' && cfg.ambientIntensity !== false && cfg.ambientIntensity !== '0' && cfg.ambientIntensity !== 0);
    return Boolean(homeOn || convOn);
  }

  function shouldEnableRippleEngine(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return isRippleEngineEnabledCfg(cfg);
  }

  function readCompiledRippleEngineAssets(opts = null) {
    const rels = ['src/runtime/ripple-worker.js', 'ripple-core.js', 'home-ripple-host.js'];
    const absPaths = rels.map((rel) => path.join(rootDir, ...rel.split('/')));
    if (absPaths.some((p) => !fs.existsSync(p))) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const sig = absPaths.map((p) => getFileSig(p)).join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('rippleEngine');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = rels.map((rel, i) => ({ rel, fullPath: absPaths[i] }));
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'rippleEngine',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const joined = absPaths
          .map((assetPath) => minifyEmbeddedGlslTemplates(fs.readFileSync(assetPath, 'utf8')))
          .join(';\n');
        const minRuntime = minifySingleSource(joined, { allowMemberProps: false });
        const codeHash = computeHash(minRuntime);
        return { minRuntime, codeHash };
      },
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

  function buildRippleEngineChannelExpression(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, [
      'homeLayout', 'homeMode', 'homeRipple', 'ripple', 'homeGlow', 'convRipple', 'ambientIntensity',
    ]);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableRippleEngine(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledRippleEngineAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}
    const cleanupRipple = () => {
      try { (window.__agPrism || window.__agClaudeStyle)?.detachRippleEngine?.(); } catch {}
      try { (window.__agPrismRippleWorker || globalThis.__agPrismRippleWorker)?.disposeAll?.(); } catch {}
      try { document.querySelectorAll?.('.ag-cs-ripple-host, .ag-cs-ripple-layer')?.forEach?.((n) => n.remove()); } catch {}
      for (const k of ['__agPrismRippleEngine', '__agPrismRippleWorker', '__agCsRippleCore', '__agPrismHomeRippleHost']) {
        try { delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }
    };
    const isLiveOff = () => {
      try {
        const c = (window.__agPrism || window.__agClaudeStyle)?.getState?.()?.cfg;
        if (!c || typeof c !== 'object') return false;
        const hOn = (c.homeLayout || c.homeMode || 'studio') !== 'off' && (c.homeRipple !== false || c.homeGlow !== false);
        const cOn = (c.convRipple && c.convRipple !== 'off') || (c.ambientIntensity !== 'off' && c.ambientIntensity !== false && c.ambientIntensity !== '0' && c.ambientIntensity !== 0);
        return !(hOn || cOn);
      } catch { return false; }
    };
    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      if (isLiveOff()) {
        cleanupRipple();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const existing = window.__agPrismRippleEngine || globalThis.__agPrismRippleEngine;
      const hasCore = Boolean(window.__agCsRippleCore || globalThis.__agCsRippleCore);
      const hasHost = Boolean(window.__agPrismHomeRippleHost || globalThis.__agPrismHomeRippleHost);
      if (existing && existing.__prismCodeHash === targetHash && hasCore && hasHost) {
        try { (window.__agPrism || window.__agClaudeStyle)?.attachRippleEngine?.(); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }
      if (existing || hasCore || hasHost) cleanupRipple();
      ;${minRuntime};
      for (const k of ['__agPrismRippleWorker', '__agCsRippleCore', '__agPrismHomeRippleHost']) {
        const v = globalThis[k] || window[k];
        if (v) { try { window[k] = v; globalThis[k] = v; } catch {} }
      }
      const marker = { __prismCodeHash: targetHash };
      try { window.__agPrismRippleEngine = globalThis.__agPrismRippleEngine = marker; } catch {}
      try { (window.__agPrism || window.__agClaudeStyle)?.attachRippleEngine?.(); } catch {}
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };
    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'rippleEngine', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  return {
    shouldEnableRippleEngine,
    buildRippleEngineChannelExpression,
    shouldEnableTelemetry,
    buildTelemetryChannelExpression,
    shouldEnableEffortSlider,
    buildEffortSliderChannelExpression,
    shouldEnableWorkbenchEnhancer,
    buildWorkbenchEnhancerChannelExpression,
    shouldEnableContextMenu,
    buildContextMenuChannelExpression,
  };
}

module.exports = {
  createRuntimeChannelBuilders,
};
