// Visual & studio channel builders: Ch7 (Wallpaper), Ch8 (Periodic Table 3D Picker), Ch12 (Home Studio Panel)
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
const { minifyEmbeddedGlslTemplates } = require('../compiler/part-preprocess.cjs');
const { minifySingleSource } = require('../compiler/js-string-pool.cjs');
const { HOME_STUDIO_UI_KEYS, buildDeferredChannelUiSliceExpr } = require('../compiler/ch1-templates.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');
const {
  PERIODIC_PICKER_MODULE_FILES,
  PERIODIC_PICKER_2D_MODULE_FILES,
  resolvePeriodicPickerMode,
} = require('./registry.cjs');

const PERIODIC_PICKER_ALL_GLOBALS_STR =
  '__agPrismPeriodicPicker,__agPrismPeriodicPickerFactory,__prismPickerMode,' +
  '__agPeriodic2dStyle,__agPeriodic2dView,__agPeriodic2dPicker,' +
  '__agPrismKeyboard3D,__agPrismPeriodicKeyboard3D,__agPrismOledScreen,__agPrismGrainAssets,' +
  '__agPeriodicAudioFx,__agPeriodicModelCatalog,__agPeriodicHostBridge,__agPeriodicOrchLiveBadge,__agPeriodicBentoUi,' +
  '__agPeriodicPbrGrainAssets,__agPeriodicOledScreen,__agPeriodicKeyboard3D,__agPeriodicKeyboard3DMath,__agPeriodicKeyboard3DChassis,__agPeriodicKeyboard3DTextures,__agPeriodicPickerDeck';

function createStudioChannelBuilders({ rootDir, readConfig, detectSystemUiLocale, bundleCache }) {
  function readCompiledMascotStageAssets(opts = null) {
    const baseDir = path.join(rootDir, 'vendor', 'clawd-mascot');
    const fallbackArtPath = path.join(baseDir, 'mascot-fallback-art.js');
    const castingStagePath = path.join(baseDir, 'mascot-casting-stage.js');
    const atlasPath = path.join(baseDir, 'tavern-atlas-data.js');
    const stageGlPath = path.join(baseDir, 'octopath-stage-webgl.js');
    if (!fs.existsSync(atlasPath) || !fs.existsSync(stageGlPath)) {
      return { sig: '', minRuntime: '', codeHash: '', hasCastingStage: false };
    }
    const hasFallbackArt = fs.existsSync(fallbackArtPath);
    const hasCastingStage = fs.existsSync(castingStagePath);
    const sigParts = [
      hasFallbackArt ? getFileSig(fallbackArtPath) : '0',
      hasCastingStage ? getFileSig(castingStagePath) : '0',
      getFileSig(atlasPath),
      getFileSig(stageGlPath),
    ];
    const sig = sigParts.join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('mascotStage');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return { ...curMem, hasCastingStage };
    }
    const fileEntries = [];
    if (hasFallbackArt) fileEntries.push({ rel: 'vendor/clawd-mascot/mascot-fallback-art.js', fullPath: fallbackArtPath });
    if (hasCastingStage) fileEntries.push({ rel: 'vendor/clawd-mascot/mascot-casting-stage.js', fullPath: castingStagePath });
    fileEntries.push(
      { rel: 'vendor/clawd-mascot/tavern-atlas-data.js', fullPath: atlasPath },
      { rel: 'vendor/clawd-mascot/octopath-stage-webgl.js', fullPath: stageGlPath }
    );
    const extraTag = `stage:${hasFallbackArt ? 1 : 0}:${hasCastingStage ? 1 : 0}`;
    const res = bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'mascotStage',
      sig,
      fileEntries,
      extraTag,
      opts,
      compileFn: () => {
        const parts = [];
        if (hasFallbackArt) parts.push(minifySingleSource(fs.readFileSync(fallbackArtPath, 'utf8'), { allowMemberProps: false }));
        if (hasCastingStage) parts.push(minifySingleSource(fs.readFileSync(castingStagePath, 'utf8'), { allowMemberProps: false }));
        parts.push(
          fs.readFileSync(atlasPath, 'utf8').trim(),
          minifySingleSource(minifyEmbeddedGlslTemplates(fs.readFileSync(stageGlPath, 'utf8')), { allowMemberProps: false })
        );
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
    return { ...res, hasCastingStage };
  }

  // On-demand 3D WebGL2 obsidian tavern + casting stage loader (decoupled from Ch9 settings panel; disk-cached; loaded only on Mascot Showcase open)
  function buildMascotStageChannelExpression(config = null, opts = null) {
    const resolvedOpts = opts || (config && typeof config === 'object' ? config : null);
    const { minRuntime, codeHash, hasCastingStage } = readCompiledMascotStageAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';
    const hashJson = serializeJsonForEval(codeHash);
    const requireStageUi = hasCastingStage ? 'true' : 'false';
    return `(() => {
  try {
    try { if (window.self !== window.top) return { ok: false, status: 'skipped-subframe' }; } catch { return { ok: false, status: 'skipped-subframe' }; }
    const targetHash = ${hashJson};
    const existing = globalThis.__agOctopathStageWebGL || window.__agOctopathStageWebGL;
    const existingAtlas = globalThis.__agOctopathTavernAtlas || window.__agOctopathTavernAtlas;
    const existingStageUi = !${requireStageUi} || Boolean(globalThis.__agPrismMascotCastingStage || window.__agPrismMascotCastingStage);
    if (existing && existingAtlas && existingStageUi && existing.__prismCodeHash === targetHash) {
      return { ok: true, reused: true, codeHash: targetHash };
    }
    ${minRuntime};
    try {
      const stage = globalThis.__agOctopathStageWebGL || window.__agOctopathStageWebGL;
      if (stage && typeof stage === 'object') { stage.__prismCodeHash = targetHash; window.__agOctopathStageWebGL = stage; }
      const atlas = globalThis.__agOctopathTavernAtlas || window.__agOctopathTavernAtlas;
      if (atlas && typeof atlas === 'object') window.__agOctopathTavernAtlas = atlas;
      const fbArt = globalThis.__agPrismMascotFallbackArt || window.__agPrismMascotFallbackArt;
      if (fbArt && typeof fbArt === 'object') window.__agPrismMascotFallbackArt = fbArt;
      const castUi = globalThis.__agPrismMascotCastingStage || window.__agPrismMascotCastingStage;
      if (castUi && typeof castUi === 'object') window.__agPrismMascotCastingStage = castUi;
    } catch {}
    return { ok: true, codeHash: targetHash };
  } catch (err) {
    return { ok: false, status: 'error', channel: 'mascotStage', error: String(err && err.message || err).slice(0, 300) };
  }
  })()`;
  }

  function readCompiledWallpaperAssets(opts = null) {
    const clientPath = path.join(rootDir, 'vendor', 'wallpaper', 'wallpaper-client.js');
    const settingsUiPath = path.join(rootDir, 'vendor', 'wallpaper', 'wallpaper-settings-ui.js');
    if (!fs.existsSync(clientPath) || !fs.existsSync(settingsUiPath)) {
      return { sig: '', minClient: '', minSettingsUi: '', codeHash: '' };
    }
    const sig = `${getFileSig(clientPath)}|${getFileSig(settingsUiPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('wallpaper');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'wallpaper',
      sig,
      fileEntries: [
        { rel: 'vendor/wallpaper/wallpaper-client.js', fullPath: clientPath },
        { rel: 'vendor/wallpaper/wallpaper-settings-ui.js', fullPath: settingsUiPath },
      ],
      opts,
      compileFn: () => {
        const minClient = minifySingleSource(fs.readFileSync(clientPath, 'utf8'), { allowMemberProps: false });
        const minSettingsUi = minifySingleSource(fs.readFileSync(settingsUiPath, 'utf8'), { allowMemberProps: false });
        const codeHash = computeHash(`${minClient}\n${minSettingsUi}`);
        return { minClient, minSettingsUi, codeHash };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minClient: assets.minClient,
        minSettingsUi: assets.minSettingsUi,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minClient}\0${assets.minSettingsUi}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minClient: entry.minClient,
        minSettingsUi: entry.minSettingsUi,
        codeHash: entry.codeHash,
      }),
    });
  }

  // Ch7 standalone injection (local static/animated wallpaper engine + settings card): decoupled from Ch1, codeHash idempotent, leak-free teardown
  function buildWallpaperExpression(config = null, opts = null) {
    let minClient = '';
    let minSettingsUi = '';
    let codeHash = '';
    if (opts && typeof opts.customClientSource === 'string' && typeof opts.customSettingsUiSource === 'string') {
      minClient = opts.customClientSource ? minifySingleSource(opts.customClientSource, { allowMemberProps: false }) : '';
      minSettingsUi = opts.customSettingsUiSource ? minifySingleSource(opts.customSettingsUiSource, { allowMemberProps: false }) : '';
      codeHash = minClient && minSettingsUi ? computeHash(`${minClient}\n${minSettingsUi}`) : '';
    } else {
      const compiled = readCompiledWallpaperAssets(opts);
      minClient = compiled.minClient;
      minSettingsUi = compiled.minSettingsUi;
      codeHash = compiled.codeHash;
    }
    if (!minClient || !minSettingsUi || !codeHash) {
      return '';
    }

    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const mountSettingsSlot = () => {
      try {
        const sec = document.getElementById?.('ag-cs-settings-sec') || document.getElementById?.('ag-prism-settings-sec');
        if (sec && typeof sec.__prismMountWp === 'function') {
          sec.__prismMountWp();
          return;
        }
        const slot = document.querySelector?.('[data-testid="prism-wallpaper-slot"]');
        const fn = window.__prismMountWallpaperUi || globalThis.__prismMountWallpaperUi;
        if (slot && typeof fn === 'function') fn(slot, {});
      } catch {}
    };

    const cleanupWallpaper = () => {
      try {
        document.querySelectorAll?.('#ag-prism-wallpaper-root video')?.forEach?.((v) => {
          try { v.pause?.(); } catch {}
          try { v.removeAttribute?.('src'); } catch {}
          try { v.src = ''; } catch {}
          try { v.load?.(); } catch {}
        });
      } catch {}
      try { (window.__agPrismWallpaper || globalThis.__agPrismWallpaper)?.destroy?.(); } catch {}
      try { (window.__agPrismWallpaperBridge || globalThis.__agPrismWallpaperBridge)?.dispose?.(); } catch {}
      try { document.getElementById?.('ag-prism-wallpaper-root')?.remove?.(); } catch {}
      try { document.getElementById?.('ag-prism-wallpaper-css')?.remove?.(); } catch {}
      try {
        const slot = document.querySelector?.('[data-testid="prism-wallpaper-slot"]');
        if (slot) {
          try { slot.__agPrismWpUiHandle?.destroy?.(); } catch {}
          slot.__agPrismWpUiHandle = null;
          while (slot.firstChild) slot.removeChild(slot.firstChild);
        }
      } catch {}
      try { delete window.__agPrismWallpaper; } catch {}
      try { delete globalThis.__agPrismWallpaper; } catch {}
      try { delete window.__agPrismWallpaperFactory; } catch {}
      try { delete globalThis.__agPrismWallpaperFactory; } catch {}
      try { delete window.__agPrismWallpaperSettingsUi; } catch {}
      try { delete globalThis.__agPrismWallpaperSettingsUi; } catch {}
      try { delete window.__prismMountWallpaperUi; } catch {}
      try { delete globalThis.__prismMountWallpaperUi; } catch {}
      try { delete window.__agPrismWallpaperBridge; } catch {}
      try { delete globalThis.__agPrismWallpaperBridge; } catch {}
      try { delete window.__agPrismWallpaperResolve; } catch {}
      try { delete globalThis.__agPrismWallpaperResolve; } catch {}
    };

    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const existing = window.__agPrismWallpaper || globalThis.__agPrismWallpaper;
      const existingUi = window.__agPrismWallpaperSettingsUi || globalThis.__agPrismWallpaperSettingsUi;
      if (
        existing &&
        !existing.getDebugState?.()?.destroyed &&
        existing.__prismCodeHash === targetHash &&
        existingUi &&
        existingUi.__prismCodeHash === targetHash
      ) {
        try { existing.sync?.(); } catch {}
        mountSettingsSlot();
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupWallpaper();
      ;${minClient};
      ;${minSettingsUi};

      let mounted = window.__agPrismWallpaper || globalThis.__agPrismWallpaper;
      const factory = window.__agPrismWallpaperFactory || globalThis.__agPrismWallpaperFactory;
      if (!mounted && typeof factory === 'function') {
        try {
          mounted = factory({ window, document });
        } catch {}
      }
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismWallpaper = mounted; } catch {}
        try { globalThis.__agPrismWallpaper = mounted; } catch {}
      }
      const mountedUi = window.__agPrismWallpaperSettingsUi || globalThis.__agPrismWallpaperSettingsUi;
      if (mountedUi && typeof mountedUi === 'object') {
        mountedUi.__prismCodeHash = targetHash;
        try { window.__agPrismWallpaperSettingsUi = mountedUi; } catch {}
        try { globalThis.__agPrismWallpaperSettingsUi = mountedUi; } catch {}
      }
      try { mounted?.sync?.(); } catch {}
      mountSettingsSlot();
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'wallpaper', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  function shouldEnablePeriodicPicker(config) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return resolvePeriodicPickerMode(cfg) !== 'off';
  }

  // Keep property-key pooling on pure data-table modules (non-hot loops) for Ch8 820 KB headroom; restore native V8 .prop IC on hot modules
  const PERIODIC_PICKER_DATA_ONLY_MODULES = new Set(['pbr-grain-assets.js', 'model-catalog.js']);

  function readCompiledPeriodicPickerStubAssets(opts = null) {
    const stubPath = path.join(rootDir, 'vendor', 'periodic-picker', 'periodic-picker-stub.js');
    if (!fs.existsSync(stubPath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const sig = getFileSig(stubPath);
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('periodicPickerStub');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [{ rel: 'vendor/periodic-picker/periodic-picker-stub.js', fullPath: stubPath }];
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'periodicPickerStub',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const raw = fs.readFileSync(stubPath, 'utf8');
        const minRuntime = minifySingleSource(raw, { allowMemberProps: false });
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

  // Ch8 lightweight first-frame trigger stub (<2 KB): tri-state (standard/keyboard3d mounts stub, off=0 B); tears down old mode before switching
  function buildPeriodicPickerStubExpression(config = null, opts = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    const targetMode = resolvePeriodicPickerMode(cfg);
    if (targetMode === 'off') {
      return '';
    }
    const { minRuntime, codeHash } = readCompiledPeriodicPickerStubAssets(opts);
    if (!minRuntime || !codeHash) {
      return '';
    }
    const hashJson = serializeJsonForEval(codeHash);
    const modeJson = serializeJsonForEval(targetMode);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}
    const targetMode=${modeJson};
    const targetHash = ${hashJson};
    const delK=(s)=>{for(const k of s.split(',')){try{delete window[k];delete globalThis[k]}catch{}}};
    const clrFull=()=>{try{window.__agPrismPeriodicPicker?.destroy?.()}catch{}try{const d=document.documentElement;d?.removeAttribute?.('data-ag-prism-periodic-picker');d?.removeAttribute?.('data-ag-pp-open');d?.removeAttribute?.('data-ag-pp-holding')}catch{}try{document.querySelectorAll?.('#ag-prism-periodic-picker-css,#ag-prism-periodic-picker-root,.ag-pp-hold-ring,.ag-pp-mini-keycap').forEach(n=>n.remove())}catch{}delK('${PERIODIC_PICKER_ALL_GLOBALS_STR},__agPeriodicFullLoaded')};
    try{const lc=window.__agPrism?.getState?.()?.cfg;if(lc&&typeof lc==='object'&&(lc.periodicModelPicker==='off'||lc.periodicModelPicker===false)){try{window.__agPrismPeriodicStub?.destroy?.()}catch{}clrFull();try{document.getElementById?.('ag-prism-periodic-stub-css')?.remove?.()}catch{}delK('__agPrismPeriodicStub,__agPrismPeriodicStubFactory,__agPeriodicPendingOpen,__agPeriodicStubHash');return{ok:true,status:'off',skippedByLiveCfg:true}}}catch{}
    const mountOrReuse=()=>{
      if(needDomMarkerOnReady&&!hasDomMarker()&&(isPlainHttpLocalhost||!/\\bantigravity\\b/i.test(String(document.title||''))))return{ok:false,status:'skipped-non-host'};
      const fi=window.__agPrismPeriodicPicker;
      if(window.__agPeriodicFullLoaded===true&&fi){const cm=fi.__prismPickerMode||window.__prismPickerMode||'',st=typeof fi.getStatus==='function'?fi.getStatus():null;if((!cm||cm===targetMode)&&(!st||(st.status!=='off'&&st.status!=='destroyed'))){try{window.__agPeriodicStubHash=targetHash}catch{}return{ok:true,reused:true,fullLoaded:true,mode:targetMode,codeHash:targetHash}}clrFull()}
      const es=window.__agPrismPeriodicStub;
      if(es&&es.__prismCodeHash===targetHash){const st=typeof es.getStatus==='function'?es.getStatus():null;if(!st||(st.status!=='off'&&st.status!=='destroyed')){try{window.__agPeriodicStubHash=targetHash}catch{}return{ok:true,reused:true,stub:true,mode:targetMode,codeHash:targetHash}}}
      try{es?.destroy?.()}catch{}
      ${minRuntime};
      const f=window.__agPrismPeriodicStubFactory||globalThis.__agPrismPeriodicStubFactory;
      if(!f||typeof f.mountPeriodicPickerStub!=='function')return{ok:false,status:'stub-factory-missing'};
      const sb=f.mountPeriodicPickerStub({root:window,doc:document});
      if(sb&&typeof sb==='object'){sb.__prismCodeHash=targetHash;sb.__prismPickerMode=targetMode;if(!window.__agPrismPeriodicStub)window.__agPrismPeriodicStub=sb}
      try{if(!document.getElementById?.('ag-prism-periodic-stub-css')&&!document.getElementById?.('ag-prism-periodic-picker-css')&&document.createElement){const p=document.head||document.documentElement;if(p&&typeof p.appendChild==='function'){const st=document.createElement('style');st.id='ag-prism-periodic-stub-css';st.textContent='.ag-pp-mini-keycap{display:inline-flex;align-items:center;justify-content:center;gap:.5px;height:16px;padding:0 5px;margin:0;border-radius:4px;box-sizing:border-box;flex:0 0 auto;background:var(--mk-bg,rgba(255,255,255,.045));color:var(--mk-fg,var(--secondary-foreground,#C8D0DF));border:1px solid var(--mk-border,rgba(218,228,255,.19));font:600 9.5px/1 var(--ag-cs-mono-stack,ui-monospace,monospace);pointer-events:none;user-select:none}.ag-pp-mk-z{font-size:7.5px;opacity:.78}';p.appendChild(st)}}}catch{}
      try{window.__agPeriodicStubHash=targetHash}catch{}
      return{ok:true,status:'stub',mode:targetMode,codeHash:targetHash};
    };
    if(needDomMarkerOnReady&&typeof document.addEventListener==='function'){document.addEventListener('DOMContentLoaded',()=>{try{mountOrReuse()}catch{}},{once:true});return{ok:true,status:'deferred',mode:targetMode,codeHash:targetHash}}
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'periodicPicker', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  function readCompiledPeriodicPickerAssets(opts = null, mode = 'standard') {
    const resolvedMode = mode === 'keyboard3d' || mode === '3d' ? 'keyboard3d' : 'standard';
    const is3d = resolvedMode === 'keyboard3d';
    const moduleList = is3d ? PERIODIC_PICKER_MODULE_FILES : PERIODIC_PICKER_2D_MODULE_FILES;
    const entryFile = is3d ? 'periodic-picker.js' : 'periodic-2d-picker.js';
    const cacheChannelName = is3d ? 'periodicPicker' : 'periodicPicker2d';

    const baseDir = path.join(rootDir, 'vendor', 'periodic-picker');
    const rtPath = path.join(baseDir, entryFile);
    if (!fs.existsSync(rtPath)) {
      return { sig: '', minRuntime: '', codeHash: '', mode: resolvedMode };
    }
    const presentModules = [];
    const sigParts = [`mode:${resolvedMode}`];
    for (const name of moduleList) {
      const filePath = path.join(baseDir, name);
      if (fs.existsSync(filePath)) {
        presentModules.push({ name, filePath, rel: `vendor/periodic-picker/${name}` });
        sigParts.push(`${name}:${getFileSig(filePath)}`);
      } else {
        sigParts.push(`${name}:none`);
      }
    }
    const sig = sigParts.join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache(cacheChannelName);
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = presentModules.map((mod) => ({
      rel: mod.rel,
      fullPath: mod.filePath,
      name: mod.name,
    }));
    const extraTag = `${resolvedMode}:${presentModules.map((mod) => mod.name).join(',')}`;
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: cacheChannelName,
      sig,
      fileEntries,
      extraTag,
      opts,
      compileFn: () => {
        const parts = [];
        for (const item of fileEntries) {
          const buf = Buffer.isBuffer(item.content) ? item.content : fs.readFileSync(item.fullPath);
          const allowMemberProps = PERIODIC_PICKER_DATA_ONLY_MODULES.has(item.name);
          const minPart = minifySingleSource(buf.toString('utf8'), { allowMemberProps });
          if (minPart) parts.push(minPart);
        }
        const minRuntime = parts.join(';\n');
        const codeHash = minRuntime ? computeHash(minRuntime) : '';
        return { minRuntime, codeHash, mode: resolvedMode };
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
        mode: resolvedMode,
      }),
    });
  }

  // Ch8 mode-conditioned on-demand bundle: standard packs 7 light 2D modules, keyboard3d packs 13 3D modules, off=''; supports seamless hot-swap
  function buildPeriodicPickerExpression(config = null, opts = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    const targetMode = resolvePeriodicPickerMode(cfg);
    if (targetMode === 'off') {
      return '';
    }
    const { minRuntime, codeHash } = readCompiledPeriodicPickerAssets(opts, targetMode);
    if (!minRuntime || !codeHash) {
      return '';
    }
    const hashJson = serializeJsonForEval(codeHash);
    const modeJson = serializeJsonForEval(targetMode);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const targetMode = ${modeJson};
    const cleanupPeriodicPicker = (includeStub) => {
      try {
        if (includeStub) window.__agPrismPeriodicStub?.destroy?.();
        window.__agPrismPeriodicPicker?.destroy?.();
        document.documentElement?.removeAttribute?.('data-ag-prism-periodic-picker');
        document.documentElement?.removeAttribute?.('data-ag-pp-open');
        document.documentElement?.removeAttribute?.('data-ag-pp-holding');
        document.querySelectorAll?.(includeStub ? '#ag-prism-periodic-stub-css, #ag-prism-periodic-picker-css, #ag-prism-periodic-picker-root, .ag-pp-hold-ring, .ag-pp-mini-keycap' : '#ag-prism-periodic-picker-css, #ag-prism-periodic-picker-root, .ag-pp-hold-ring, .ag-pp-mini-keycap').forEach((n) => n.remove());
        for (const k of '${PERIODIC_PICKER_ALL_GLOBALS_STR}'.split(',')) {
          try { delete window[k]; } catch {}
          try { delete globalThis[k]; } catch {}
        }
        if (includeStub) {
          for (const k of ['__agPrismPeriodicStub', '__agPrismPeriodicStubFactory', '__agPeriodicPendingOpen', '__agPeriodicFullLoaded', '__agPeriodicStubHash']) {
            try { delete window[k]; } catch {}
            try { delete globalThis[k]; } catch {}
          }
        }
      } catch {}
    };

    try {
      const liveCfg = window.__agPrism?.getState?.()?.cfg;
      if (liveCfg && typeof liveCfg === 'object' && (liveCfg.periodicModelPicker === 'off' || liveCfg.periodicModelPicker === false)) {
        cleanupPeriodicPicker(true);
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
    } catch {}

    const targetHash = ${hashJson};
    const consumePendingOpen = (inst) => {
      try {
        const pending = window.__agPeriodicPendingOpen;
        if (!pending || typeof pending !== 'object') return;
        try { delete window.__agPeriodicPendingOpen; } catch {}
        if (!pending.autoOpen || pending.releasedEarly || typeof inst?.open !== 'function') return;
        const downAt = Number(pending.pointerDownAt) || 0;
        const now = Date.now();
        const ageMs = now - downAt;
        if (ageMs < 0 || ageMs >= 2500) return;
        if (pending.releasedAt) {
          if (Number(pending.releasedAt) - downAt >= 260) inst.open(pending.trigger || undefined);
          return;
        }
        if (ageMs >= 260) {
          inst.open(pending.trigger || undefined);
          return;
        }
        // Bundle loaded faster than 260ms while still held: finish remaining press delay; silent cancel on early release
        if (typeof setTimeout === 'function' && typeof document.addEventListener === 'function') {
          let done = false;
          const cleanup = () => {
            if (done) return;
            done = true;
            try { clearTimeout(tm); } catch {}
            try { document.removeEventListener('pointerup', onUp, true); } catch {}
            try { document.removeEventListener('pointercancel', onUp, true); } catch {}
          };
          const onUp = () => { cleanup(); };
          document.addEventListener('pointerup', onUp, true);
          document.addEventListener('pointercancel', onUp, true);
          const tm = setTimeout(() => {
            if (done) return;
            cleanup();
            try {
              const st = typeof inst.getStatus === 'function' ? inst.getStatus() : null;
              if (!st || (st.status !== 'off' && st.status !== 'destroyed')) inst.open(pending.trigger || undefined);
            } catch {}
          }, Math.max(16, 260 - ageMs));
        }
      } catch {}
    };
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const existing = window.__agPrismPeriodicPicker;
      if (existing && existing.__prismCodeHash === targetHash && (!existing.__prismPickerMode || existing.__prismPickerMode === targetMode)) {
        const st = typeof existing.getStatus === 'function' ? existing.getStatus() : null;
        const domActive = !document.documentElement || document.documentElement.getAttribute('data-ag-prism-periodic-picker') === '1';
        if ((!st || (st.status !== 'off' && st.status !== 'destroyed' && st.mode !== 'off')) && domActive) {
          try { document.getElementById?.('ag-prism-periodic-stub-css')?.remove?.(); } catch {}
          try { window.__agPrismPeriodicStub?.destroy?.(true); } catch {}
          try { window.__agPeriodicFullLoaded = true; globalThis.__agPeriodicFullLoaded = true; } catch {}
          consumePendingOpen(existing);
          return { ok: true, reused: true, pickerMode: targetMode, codeHash: targetHash, ...(st && typeof st === 'object' ? st : {}) };
        }
      }
      try { document.getElementById?.('ag-prism-periodic-stub-css')?.remove?.(); } catch {}
      try { window.__agPrismPeriodicStub?.destroy?.(true); } catch {}
      try { delete window.__agPrismPeriodicStub; delete window.__agPrismPeriodicStubFactory; } catch {}
      cleanupPeriodicPicker(false);

      ${minRuntime};
      const factory = window.__agPrismPeriodicPickerFactory || globalThis.__agPrismPeriodicPickerFactory;
      if (!factory || typeof factory.mountPeriodicPicker !== 'function') {
        return { ok: false, status: 'factory-missing' };
      }
      const inst = factory.mountPeriodicPicker({
        root: window,
        doc: document,
        mode: targetMode,
      });
      if (inst && typeof inst === 'object') {
        inst.__prismCodeHash = targetHash;
        inst.__prismPickerMode = targetMode;
        if (!window.__agPrismPeriodicPicker) window.__agPrismPeriodicPicker = inst;
      }
      try { window.__prismPickerMode = targetMode; globalThis.__prismPickerMode = targetMode; } catch {}
      try { window.__agPeriodicFullLoaded = true; globalThis.__agPeriodicFullLoaded = true; } catch {}
      consumePendingOpen(inst);
      const cur = inst && typeof inst.getStatus === 'function' ? inst.getStatus() : { status: 'active' };
      return { ok: true, pickerMode: targetMode, codeHash: targetHash, ...(cur && typeof cur === 'object' ? cur : {}) };
    };

    if (needDomMarkerOnReady && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', pickerMode: targetMode, codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'periodicPicker', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  function shouldEnableHomeStudio(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return (cfg.homeLayout || cfg.homeMode || 'studio') === 'studio';
  }

  function readCompiledHomeStudioAssets(opts = null) {
    const studioPath = path.join(rootDir, 'home-studio-panel.js');
    const storagePath = path.join(rootDir, 'src', 'runtime', 'home-studio-storage.js');
    const expandPath = path.join(rootDir, 'src', 'runtime', 'home-studio-expand.js');
    const usagePath = path.join(rootDir, 'usage-core.js');
    if (!fs.existsSync(studioPath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const hasUsage = fs.existsSync(usagePath);
    const hasStorage = fs.existsSync(storagePath);
    const hasExpand = fs.existsSync(expandPath);
    const sigParts = [];
    const fileEntries = [];
    if (hasUsage) {
      sigParts.push(getFileSig(usagePath));
      fileEntries.push({ rel: 'usage-core.js', fullPath: usagePath });
    }
    if (hasStorage) {
      sigParts.push(getFileSig(storagePath));
      fileEntries.push({ rel: 'src/runtime/home-studio-storage.js', fullPath: storagePath });
    }
    if (hasExpand) {
      sigParts.push(getFileSig(expandPath));
      fileEntries.push({ rel: 'src/runtime/home-studio-expand.js', fullPath: expandPath });
    }
    sigParts.push(getFileSig(studioPath));
    fileEntries.push({ rel: 'home-studio-panel.js', fullPath: studioPath });
    const sig = sigParts.join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('homeStudio');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'homeStudio',
      sig,
      fileEntries,
      extraTag: 'hs-v3',
      opts,
      compileFn: () => {
        const stripNodeCjs = (src) =>
          src
            .replace(/\r?\n[ \t]*if \(typeof module === 'object' && module\.exports\) module\.exports = [^\n]+;\r?\n/g, '\n')
            .replace(/\(function \((G)\) \{\r?\n  'use strict';\r?\n  if \(!G\) return;/, '(function ($1) {')
            .replace(/\}\)\(typeof globalThis < 'u' \? globalThis : window\);\s*$/, '})(G);');
        const parts = [];
        if (hasUsage) {
          parts.push(
            fs
              .readFileSync(usagePath, 'utf8')
              .replace(
                /\(function \(root, factory\) \{\r?\n  if \(typeof module === 'object' && module\.exports\) module\.exports = factory\(\);\r?\n  else root\.__agCsUsageCore = factory\(\);\r?\n\}\)\(typeof globalThis < 'u' \? globalThis : window,/,
                'G.__agCsUsageCore = ('
              )
              .replace(/\);\s*$/, ')();')
          );
        }
        if (hasStorage) parts.push(stripNodeCjs(fs.readFileSync(storagePath, 'utf8')));
        if (hasExpand) parts.push(stripNodeCjs(minifyEmbeddedCssTemplate(fs.readFileSync(expandPath, 'utf8'))));
        parts.push(
          stripNodeCjs(minifyEmbeddedCssTemplate(fs.readFileSync(studioPath, 'utf8'))).replace(
            "const loadRuntimeMod = (key, relPath) => G[key] || (typeof require === 'function' ? (() => { try { return require(relPath); } catch { return null; } })() : null);",
            'const loadRuntimeMod = (key) => G[key] || null;'
          )
        );
        const rawWrapped = `'use strict';return (() => {
          const R = (ok, status, x) => ({ ok, status, ...x });
          const W = window, G = globalThis, D = document, T = (f) => { try { f(); } catch {} }, K = '__agPrismHomeStudioPanel', L = '__agHomeStudioPanel';
          let sf = 1;
          try { sf = W.self !== W.top; } catch {}
          if (sf) return R(false, 'skipped-subframe');
          if (/^(?:devtools:\\/\\/|(?:data|chrome(?:-extension)?|edge|blob|plugin):)/i.test(String(W.location?.href || ''))) return R(false, 'skipped-non-host');
          const a = W.__agPrism || W.__agClaudeStyle, getM = () => G[K] || W[K] || G[L] || W[L], syncA = () => T(() => (a?.syncHomeStudio || a?.sync)?.call(a)), lc = a?.getState?.()?.cfg;
          if (lc && typeof lc === 'object' && (lc.homeLayout || lc.homeMode || 'studio') !== 'studio') {
            T(() => { const p = '.ag-cs-home-'; a?.detachHomeStudio?.(); D.getElementById?.('ag-prism-studio-v101-css')?.remove?.(); D.querySelectorAll?.(p + 'panel-seat,' + p + 'panel')?.forEach?.((n) => n.remove()); D.documentElement?.removeAttribute?.('data-ag-prism-scope'); for (const o of [W, G]) { delete o[K]; delete o[L]; delete o.__agPrismHomeStorage; delete o.__agPrismHomeExpand; } });
            return R(true, 'off', { skippedByLiveCfg: true });
          }
          if (getM()?.__prismCodeHash === targetHash) { syncA(); return { ok: true, reused: true, codeHash: targetHash }; }
          T(() => a?.detachHomeStudio?.());
          ${parts.join('\n;\n')};
          T(() => { const m = getM(); if (m && typeof m === 'object') { m.__prismCodeHash = targetHash; W[K] = G[K] = W[L] = G[L] = m; } });
          syncA();
          return R(true, 'mounted', { codeHash: targetHash });
        })()`;
        const minRuntime = minifySingleSource(rawWrapped);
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

  // Ch12 standalone injection (Home Studio usage dashboard & tiered storage controller): decoupled from Ch1, disk-cached, leak-free teardown
  function buildHomeStudioChannelExpression(config = null, opts = null) {
    let resolvedCfg = config;
    let resolvedOpts = opts;
    if (
      !resolvedOpts &&
      config &&
      typeof config === 'object' &&
      ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config) &&
      !('homeLayout' in config) &&
      !('homeMode' in config) &&
      !('language' in config) &&
      !('lang' in config)
    ) {
      resolvedOpts = config;
      resolvedCfg = null;
    }
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableHomeStudio(cfg)) {
      return '';
    }
    const { minRuntime, codeHash } = readCompiledHomeStudioAssets(resolvedOpts);
    if (!minRuntime || !codeHash) {
      return '';
    }
    const hashJson = serializeJsonForEval(codeHash);
    const uiSliceExpr = buildDeferredChannelUiSliceExpr(rootDir, cfg, HOME_STUDIO_UI_KEYS, detectSystemUiLocale);
    return `(()=>{try{const targetHash = ${hashJson};${uiSliceExpr}${minRuntime}}catch(e){return { ok: false, status: 'error', channel: 'homeStudio', error: String(e&&e.message||e).slice(0,300), stack: String(e&&e.stack||'').slice(0,600) };}})()`;
  }

  return {
    PERIODIC_PICKER_MODULE_FILES,
    PERIODIC_PICKER_2D_MODULE_FILES,
    buildMascotStageChannelExpression,
    buildWallpaperExpression,
    shouldEnablePeriodicPicker,
    buildPeriodicPickerStubExpression,
    buildPeriodicPickerExpression,
    shouldEnableHomeStudio,
    buildHomeStudioChannelExpression,
  };
}

module.exports = {
  PERIODIC_PICKER_MODULE_FILES,
  PERIODIC_PICKER_2D_MODULE_FILES,
  createStudioChannelBuilders,
};
