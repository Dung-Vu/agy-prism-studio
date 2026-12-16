// Addon channel builders: Ch9 (Settings & Locales), Ch10 (Mascots), Ch11 (Prompt Suggester), Ch17 (Project Partitions)
'use strict';

const fs = require('fs');
const path = require('path');
const {
  getFileSig,
  sha256Text,
  computeHash,
  serializeJsonForEval,
} = require('../utils/fs-safe.cjs');
const { PARTITIONS_BINDING, reconcileConfigAliases } = require('../config/schema.cjs');
const { resolveBundleCachePathOption } = require('../compiler/cache-validate.cjs');
const { packTextJsExpr, compactStaticStringArrayMap } = require('../compiler/js-serializer.cjs');
const { minifySingleSource } = require('../compiler/js-string-pool.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');

function createAddonChannelBuilders({ rootDir, readConfig, readProjectPartitionsData = null, bundleCache }) {
  function readCompiledSettingsChannelAssets(opts = null) {
    const setPath = path.join(rootDir, 'settings-panel.js');
    if (!fs.existsSync(setPath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const sig = `bridge:${getFileSig(setPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('settings');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [{ rel: 'settings-panel.js', fullPath: setPath }];
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'settings',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const minRuntime = minifySingleSource(fs.readFileSync(setPath, 'utf8'), { allowMemberProps: false });
        const codeHash = minRuntime ? computeHash(minRuntime) : '';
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

  // Ch9: Lean (<8 KB) native Settings Dock bridge (0 eval)
  function buildSettingsChannelExpression(config = null, opts = null) {
    let resolvedOpts = opts;
    if (config && typeof config === 'object' && ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config) && !resolvedOpts) {
      resolvedOpts = config;
    }
    const { minRuntime, codeHash } = readCompiledSettingsChannelAssets(resolvedOpts);
    if (!minRuntime || !codeHash) {
      return '';
    }
    const hashJson = serializeJsonForEval(codeHash);
    return `(() => {
  try {
    try { if (window.self !== window.top) return { ok: false, status: 'skipped-subframe' }; } catch { return { ok: false, status: 'skipped-subframe' }; }
    const targetHash = ${hashJson};
    const existingPanel = globalThis.__agPrismSettingsPanel || window.__agPrismSettingsPanel;
    if (existingPanel && existingPanel.__prismCodeHash === targetHash && (window.__agSettingsReady === true || globalThis.__agSettingsReady === true)) {
      try { (window.__agPrism || window.__agClaudeStyle)?.sync?.(); } catch {}
      return { ok: true, reused: true, codeHash: targetHash };
    }
    try {
      const staleSec = document.getElementById?.('ag-cs-settings-sec');
      if (staleSec && staleSec.getAttribute?.('data-ag-prism-settings-bridge') !== '1') {
        try { staleSec.__agMascotStageApi?.dispose?.(); } catch {}
        staleSec.remove?.();
      }
    } catch {}
    ${minRuntime};
    try {
      const panel = globalThis.__agPrismSettingsPanel || window.__agPrismSettingsPanel;
      if (panel && typeof panel === 'object') {
        panel.__prismCodeHash = targetHash;
        window.__agPrismSettingsPanel = panel;
      }
    } catch {}
    try { (window.__agPrism || window.__agClaudeStyle)?.sync?.(); } catch {}
    return { ok: true, codeHash: targetHash };
  } catch (err) {
    return { ok: false, status: 'error', channel: 'settings', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
})()`;
  }

  function shouldEnableMascot(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return cfg.mascot !== 'off' && cfg.mascot !== false;
  }

  function readCompiledMascotAssets(opts = null) {
    const hopPath = path.join(rootDir, 'src', 'runtime', 'mascot-hop-transition.js');
    const corePath = path.join(rootDir, 'src', 'runtime', 'mascot-rig-core.js');
    const mascotPath = path.join(rootDir, 'dual-mascot-rig.js');
    if (!fs.existsSync(mascotPath) || !fs.existsSync(corePath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const hasHop = fs.existsSync(hopPath);
    const sig = `${hasHop ? getFileSig(hopPath) : '0'}|${getFileSig(corePath)}|${getFileSig(mascotPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('mascot');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [];
    if (hasHop) fileEntries.push({ rel: 'src/runtime/mascot-hop-transition.js', fullPath: hopPath });
    fileEntries.push(
      { rel: 'src/runtime/mascot-rig-core.js', fullPath: corePath },
      { rel: 'dual-mascot-rig.js', fullPath: mascotPath }
    );
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'mascot',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const parts = [];
        if (hasHop) parts.push(minifySingleSource(fs.readFileSync(hopPath, 'utf8'), { allowMemberProps: true }));
        const coreSrc = fs
          .readFileSync(corePath, 'utf8')
          .replace(/\r?\n[ \t]*if\s*\(\s*typeof\s+module\s*===\s*['"]object['"]\s*&&\s*module\.exports\s*\)\s*\{\s*module\.exports\s*=\s*api;?\s*\}/, '');
        parts.push(minifySingleSource(coreSrc, { allowMemberProps: true }));
        const rigSrc = fs
          .readFileSync(mascotPath, 'utf8')
          .replace(/\|\|\s*\(\s*typeof\s+require\s*===\s*['"]function['"]\s*\?\s*require\(\s*['"]\.\/src\/runtime\/mascot-rig-core\.js['"]\s*\)\s*:\s*null\s*\)/, '');
        parts.push(minifySingleSource(rigSrc, { allowMemberProps: true }));
        const minRuntime = parts.join(';\n');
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

  // Ch10: Mascots (mascot-hop-transition.js + mascot-rig-core.js + dual-mascot-rig.js) config-gated injection (0 B when mascot === 'off')
  function buildMascotChannelExpression(config = null, opts = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    if (!shouldEnableMascot(cfg)) {
      return '';
    }
    const { minRuntime, codeHash } = readCompiledMascotAssets(opts);
    if (!minRuntime || !codeHash) {
      return '';
    }
    const hashJson = serializeJsonForEval(codeHash);
    return `(()=>{let W=window,G=globalThis,D=document,T=f=>{try{return f()}catch{}},q=s=>D.querySelectorAll?.(s)||[],R='__agDualMascotRig',M='__agPrismMascot';try{if(T(()=>W.self!==W.top)??1)return{ok:!1,status:'skipped-subframe'};let p=W.__agPrism,a=p||W.__agClaudeStyle,l=p?.getState?.()?.cfg;if(l&&(l.mascot=='off'||l.mascot===!1)){let H=M+'Hop',A='data-ag-cs-',K=A+'crab-anchor';T(()=>(W[H]||G[H])?.dispose?.());T(()=>W[R]?.dispose?.());T(()=>a?.sync?.());T(()=>q('#ag-prism-mascot-hop-style,.ag-prism-mascot-hop-layer,.ag-cs-crab,.ag-cs-dual-stage,.ag-cs-crab-stage,.ag-cs-mascot-stage,.ag-v2-mascot-stage,.ag-v2-habitat-prop').forEach(n=>{T(()=>n.__agMascotApi?.dispose?.());n.remove?.()}));T(()=>q('['+K+']').forEach(n=>n.removeAttribute?.(K)));T(()=>['has-crab','mascot-drag'].forEach(k=>D.documentElement?.removeAttribute?.(A+k)));for(let k of[R,M+'Art',H,M+'RigCore'])T(()=>{delete W[k];delete G[k]});return{ok:!0,status:'off',skippedByLiveCfg:!0}}const targetHash=${hashJson};let x=G[R]||W[R];if(x&&x.__prismCodeHash===targetHash){T(()=>a?.sync?.());return{ok:!0,reused:!0,codeHash:targetHash}}${minRuntime};T(()=>{let m=G[R]||W[R];if(m&&typeof m=='object'){m.__prismCodeHash=targetHash;W[R]=m}});T(()=>a?.sync?.());return{ok:!0,codeHash:targetHash}}catch(e){return{ok:!1,status:'error',channel:'mascot',error:String(e?.message||e).slice(0,300),stack:String(e?.stack||'').slice(0,600)}}})()`;
  }

  function readCompiledSuggesterAssets(opts = null) {
    const clientPath = path.join(rootDir, 'vendor', 'prompt-suggester', 'suggester-client.js');
    if (!fs.existsSync(clientPath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const sig = getFileSig(clientPath);
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('suggester');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'suggester',
      sig,
      fileEntries: [
        { rel: 'vendor/prompt-suggester/suggester-client.js', fullPath: clientPath },
      ],
      opts,
      compileFn: () => {
        const minRuntime = minifySingleSource(fs.readFileSync(clientPath, 'utf8'), { allowMemberProps: false });
        const codeHash = minRuntime ? computeHash(minRuntime) : '';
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

  // Ch11 standalone injection (Prompt Suggester ghost completion + follow-up cards; settings managed in Prism Dock AI tab)
  function buildSuggesterExpression(config = null, opts = null) {
    let resolvedOpts = opts;
    if (
      !resolvedOpts &&
      config &&
      typeof config === 'object' &&
      ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config || 'customClientSource' in config)
    ) {
      resolvedOpts = config;
    }
    let minRuntime = '';
    let codeHash = '';
    if (resolvedOpts && typeof resolvedOpts.customClientSource === 'string') {
      minRuntime = resolvedOpts.customClientSource ? minifySingleSource(resolvedOpts.customClientSource, { allowMemberProps: false }) : '';
      codeHash = minRuntime ? computeHash(minRuntime) : '';
    } else {
      const compiled = readCompiledSuggesterAssets(resolvedOpts);
      minRuntime = compiled.minRuntime;
      codeHash = compiled.codeHash;
    }
    if (!minRuntime || !codeHash) {
      return '';
    }

    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const cleanupSuggester = () => {
      try { (window.__agPrismSuggester || globalThis.__agPrismSuggester)?.destroy?.(); } catch {}
      try { (window.__agPrismSuggesterBridge || globalThis.__agPrismSuggesterBridge)?.dispose?.(); } catch {}
      try { document.getElementById?.('ag-prism-suggester-css')?.remove?.(); } catch {}
      try { document.getElementById?.('ag-prism-model-dd-css')?.remove?.(); } catch {}
      try { document.querySelectorAll?.('[data-testid="prism-suggest-trigger"], [data-testid="prism-ghost-overlay"], [data-testid="prism-followup-cards"]')?.forEach?.((n) => n.remove()); } catch {}
      try {
        document.querySelectorAll?.('[data-ag-prism-ghost-active]')?.forEach?.((el) => {
          el.removeAttribute('data-ag-prism-ghost-active');
          el.style?.removeProperty?.('--ag-prism-ghost-min-h');
        });
      } catch {}
      try { document.documentElement?.removeAttribute?.('data-ag-prism-suggester'); } catch {}
      for (const k of ['__agPrismSuggester', '__agPrismSuggesterFactory', '__agPrismSuggesterSettingsUi', '__prismMountSuggesterUi', '__agPrismSuggesterBridge', '__agPrismSuggesterResolve']) {
        try { delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }
    };

    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const existing = window.__agPrismSuggester || globalThis.__agPrismSuggester;
      if (existing && !existing.getDebugState?.()?.destroyed && existing.__prismCodeHash === targetHash) {
        try { existing.sync?.(); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupSuggester();
      ;${minRuntime};

      let mounted = window.__agPrismSuggester || globalThis.__agPrismSuggester;
      const factory = window.__agPrismSuggesterFactory || globalThis.__agPrismSuggesterFactory;
      if (!mounted && typeof factory === 'function') {
        try {
          mounted = factory({ window, document });
        } catch {}
      }
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismSuggester = mounted; } catch {}
        try { globalThis.__agPrismSuggester = mounted; } catch {}
      }
      try { mounted?.sync?.(); } catch {}
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'suggester', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  function shouldEnableProjectPartitions(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return cfg.projectPartitions === 'on' || cfg.projectPartitions === true;
  }

  function readCompiledProjectPartitionsAssets(opts = null) {
    const rels = [
      'vendor/project-partitions/partitions-ui.js',
      'vendor/project-partitions/partitions-host.js',
      'vendor/project-partitions/partitions-client.js',
    ];
    const absPaths = rels.map((rel) => path.join(rootDir, ...rel.split('/')));
    if (absPaths.some((p) => !fs.existsSync(p))) return { sig: '', minRuntime: '', codeHash: '' };
    const sig = absPaths.map((p) => getFileSig(p)).join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('projectPartitions');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) return curMem;
    const fileEntries = rels.map((rel, i) => ({ rel, fullPath: absPaths[i] }));
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'projectPartitions',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const parts = absPaths.map((p) => minifySingleSource(fs.readFileSync(p, 'utf8'), { allowMemberProps: false }));
        const minRuntime = parts.join(';\n');
        return { minRuntime, codeHash: computeHash(minRuntime) };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({ minRuntime: entry.minRuntime, codeHash: entry.codeHash }),
    });
  }

  // Ch17 standalone injection (Sidebar 3-tier project partitions): 0 B when off, zero Ch1 footprint, hot-swap & teardown
  function buildProjectPartitionsExpression(config = null, opts = null) {
    let resolvedCfg = config;
    let resolvedOpts = opts;
    if (
      !resolvedOpts &&
      config &&
      typeof config === 'object' &&
      ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config) &&
      !('projectPartitions' in config)
    ) {
      resolvedOpts = config;
      resolvedCfg = null;
    }
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableProjectPartitions(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledProjectPartitionsAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const bootCfgJson = serializeJsonForEval(cfg);
    const hashJson = serializeJsonForEval(codeHash);
    const persisted = typeof readProjectPartitionsData === 'function' ? readProjectPartitionsData() : { exists: false, data: null };
    const bootPartitionsJson = serializeJsonForEval(persisted && persisted.exists ? persisted.data : null);
    const bootPartitionsExists = Boolean(persisted && persisted.exists);
    const persistBindingJson = serializeJsonForEval(PARTITIONS_BINDING);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const cleanupPartitions = () => {
      try { (window.__agPrismProjectPartitions || globalThis.__agPrismProjectPartitions)?.destroy?.(); } catch {}
      try { document.documentElement?.removeAttribute?.('data-ag-prism-project-partitions'); } catch {}
      try { document.getElementById?.('ag-prism-project-partitions-css')?.remove?.(); } catch {}
      try { document.getElementById?.('ag-prism-part-hide-css')?.remove?.(); } catch {}
      for (const k of ['__agPrismProjectPartitions', '__agPrismProjectPartitionsFactory', '__agPrismProjectPartitionsUi', '__agPrismProjectPartitionsHost']) {
        try { delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }
    };

    const bootCfg = ${bootCfgJson};
    const targetHash = ${hashJson};
    const bootPartitions = ${bootPartitionsJson};
    const bootPartitionsExists = ${bootPartitionsExists ? 'true' : 'false'};
    const persistBinding = ${persistBindingJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      let liveCfg = null;
      try {
        const st = (window.__agPrism || window.__agClaudeStyle)?.getState?.();
        if (st && st.cfg && typeof st.cfg === 'object') liveCfg = st.cfg;
      } catch {}
      if (liveCfg && liveCfg.projectPartitions !== undefined && liveCfg.projectPartitions !== 'on' && liveCfg.projectPartitions !== true) {
        cleanupPartitions();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const effectiveCfg = liveCfg || bootCfg;
      const existing = window.__agPrismProjectPartitions || globalThis.__agPrismProjectPartitions;
      if (existing && existing.__prismCodeHash === targetHash && existing.getStatus?.()?.status !== 'destroyed') {
        try { existing.sync?.(effectiveCfg); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupPartitions();
      ;${minRuntime};

      const factory = window.__agPrismProjectPartitionsFactory || globalThis.__agPrismProjectPartitionsFactory;
      let mounted = null;
      if (factory && typeof factory.mountProjectPartitions === 'function') {
        mounted = factory.mountProjectPartitions({
          root: window,
          doc: document,
          config: effectiveCfg,
          initialState: bootPartitions,
          hasPersistedState: bootPartitionsExists,
          persistBinding,
        });
      }
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismProjectPartitions = mounted; } catch {}
        try { globalThis.__agPrismProjectPartitions = mounted; } catch {}
      }
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'projectPartitions', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  return {
    buildSettingsChannelExpression,
    shouldEnableMascot,
    buildMascotChannelExpression,
    buildSuggesterExpression,
    shouldEnableProjectPartitions,
    buildProjectPartitionsExpression,
  };
}

module.exports = {
  createAddonChannelBuilders,
};
