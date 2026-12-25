// AGY Prism Studio -- Declarative static channel specs (SSOT for all 19 deferred/on-demand channels)
'use strict';

// Pure L1 leaf spec table (0 builder imports to keep registry <-> cache-validate DAG 100% acyclic)
const CH6_FILES = Object.freeze([
  'vendor/inline-diff/inline-diff-ls-bridge.js',
  'vendor/inline-diff/inline-diff-annotations.js',
  'vendor/inline-diff/inline-diff-i18n.js',
  'vendor/inline-diff/inline-diff-styles.js',
  'vendor/inline-diff/inline-diff-syntax.js',
  'vendor/inline-diff/inline-diff-renderer.js',
  'vendor/inline-diff/inline-diff-client.js',
]);
const CH6_BUDGET_BYTES = 112 * 1024;

const PRISM_DOCK_ALL_FILES = Object.freeze([
  'vendor/prism-dock/dock-tokens.css',
  'vendor/prism-dock/dock-layout.css',
  'vendor/prism-dock/dock-components.css',
  'vendor/prism-dock/dock-swiss.css',
  'vendor/prism-dock/dock-i18n-en.js',
  'vendor/prism-dock/dock-i18n-vi.js',
  'vendor/prism-dock/dock-bridges.js',
  'vendor/prism-dock/dock-store.js',
  'vendor/prism-dock/dock-ui-kit.js',
  'vendor/prism-dock/dock-specimen.js',
  'vendor/prism-dock/dock-tab-appearance.js',
  'vendor/prism-dock/dock-tab-wallpaper.js',
  'vendor/prism-dock/dock-tab-workspace.js',
  'vendor/prism-dock/dock-tab-mascot.js',
  'vendor/prism-dock/dock-tab-ai-profiles.js',
  'vendor/prism-dock/dock-tab-ai.js',
  'vendor/prism-dock/dock-tab-system-modules.js',
  'vendor/prism-dock/dock-tab-system-about.js',
  'vendor/prism-dock/dock-tab-system.js',
  'vendor/prism-dock/dock-host-trigger.js',
  'vendor/prism-dock/dock-shell.js',
  'vendor/prism-dock/dock-mascot-stage.js',
]);

// Ch8 3D periodic table module file list (SSOT; breaks registry <-> builders-studio cycle)
const PERIODIC_PICKER_MODULE_FILES = Object.freeze([
  'pbr-grain-assets.js',
  'audio-fx.js',
  'model-catalog.js',
  'host-bridge.js',
  'orch-live-badge.js',
  'oled-cyber-screen.js',
  'keyboard-3d-math.js',
  'keyboard-3d-chassis.js',
  'keyboard-3d-textures.js',
  'keyboard-3d-gl.js',
  'bento-ui.js',
  'periodic-picker-deck.js',
  'periodic-picker.js',
]);

// Ch8 lightweight 2D standard periodic table module list (default mode, 0 WebGL2 / 0 AudioContext)
const PERIODIC_PICKER_2D_MODULE_FILES = Object.freeze([
  'model-catalog.js',
  'host-bridge.js',
  'orch-live-badge.js',
  'periodic-2d-style.js',
  'periodic-2d-view.js',
  'periodic-2d-sync.js',
  'periodic-2d-picker.js',
]);

const PERIODIC_PICKER_ALL_MODULE_FILES = Object.freeze([
  ...new Set([...PERIODIC_PICKER_MODULE_FILES, ...PERIODIC_PICKER_2D_MODULE_FILES]),
]);

function resolvePeriodicPickerMode(cfg) {
  const raw = cfg && typeof cfg === 'object' ? cfg.periodicModelPicker : undefined;
  if (raw === 'off' || raw === false) return 'off';
  if (typeof raw === 'string') {
    const low = raw.trim().toLowerCase();
    if (low === 'off' || low === 'false') return 'off';
    if (low === 'keyboard3d' || low === '3d') return 'keyboard3d';
  }
  return 'standard';
}

function resolveChannelLocaleSig(cfg) {
  const raw = cfg && typeof cfg === 'object' ? (cfg.language !== undefined ? cfg.language : cfg.lang) : undefined;
  if (raw === undefined || raw === null) return '';
  const s = String(raw).trim();
  if (!s) return '';
  const lo = s.toLowerCase().replace(/_/g, '-');
  if (lo === 'auto') return '';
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
  return 'en';
}

function isTabHidden(cfg, tabId) {
  return String(cfg?.hiddenDockTabs || '').split(',').map((s) => s.trim()).includes(tabId);
}

function shouldEnableSuggester(cfg) {
  return Boolean((cfg?.suggesterModule === 'on' || cfg?.suggesterModule === true) && !isTabHidden(cfg, 'ai'));
}

function cap(id) {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

function makeStandardFields(id, overrides = {}) {
  const C = cap(id);
  return Object.freeze({
    exprField: `${id}Expr`,
    hashField: `${id}CodeHash`,
    hashSrcField: `_${id}HashSource`,
    scriptField: `${id}ScriptId`,
    mountedField: `${id}Mounted`,
    sigField: `last${C}Sig`,
    scriptSigField: `last${C}ScriptSig`,
    skippedField: null,
    bindingAddedField: null,
    probeHasField: `has${C}`,
    probeHashField: `${id}CodeHash`,
    cdpShouldFn: `shouldEnable${C}`,
    cdpBuildFn: `build${C}ChannelExpression`,
    cdpRemoveConst: `${id.replace(/([A-Z])/g, '_$1').toUpperCase()}_REMOVE_EXPRESSION`,
    ...overrides,
  });
}

function defineSpec(cfg) {
  const probeExpr = Array.isArray(cfg.probeLines) ? cfg.probeLines.join(',\n    ') : String(cfg.probeExpr || '');
  return Object.freeze({
    id: cfg.id,
    cacheKey: cfg.cacheKey || cfg.id,
    cacheFormat: cfg.cacheFormat || 'minRuntime',
    channel: cfg.channelNumber,
    channelNumber: cfg.channelNumber,
    order: cfg.order,
    tier: cfg.tier,
    injectMode: cfg.injectMode || 'main-page-persistent',
    precompileOnBoot: cfg.precompileOnBoot !== false,
    topLevelPack: Boolean(cfg.topLevelPack),
    staticRuntimePack: Boolean(cfg.staticRuntimePack),
    label: cfg.label,
    configKeys: Object.freeze(cfg.configKeys || []),
    files: Object.freeze(cfg.files || []),
    mountGlobal: cfg.mountGlobal,
    bindingConst: cfg.bindingConst || null,
    probeKey: cfg.probeKey !== undefined ? cfg.probeKey : `has${cap(cfg.id)}`,
    probeHashKey: cfg.probeHashKey !== undefined ? cfg.probeHashKey : `${cfg.id}CodeHash`,
    probeExtraKeys: Object.freeze(cfg.probeExtraKeys || []),
    probeExpr,
    hashMode: cfg.hashMode || 'targetHash',
    respectSkippedByLiveCfg: Boolean(cfg.respectSkippedByLiveCfg),
    tracksSkippedNonHost: Boolean(cfg.tracksSkippedNonHost),
    budgetBytes: cfg.budgetBytes,
    fields: makeStandardFields(cfg.id, cfg.fieldOverrides || {}),
    defaultShouldEnable: cfg.defaultShouldEnable,
    cfgSig: cfg.cfgSig,
  });
}

// Static metadata manifest (SSOT for all 19 deferred/on-demand channels: Ch2-Ch3, Ch6-Ch18, Ch20, Ch24-Ch26)
const CHANNEL_STATIC_SPECS = Object.freeze([
  defineSpec({
    id: 'omni', cacheFormat: 'minCode', channelNumber: 2, order: 20, tier: 'core', topLevelPack: true,
    label: 'Omni File Viewer', configKeys: ['omniModule', 'linkTarget'],
    files: [
      'vendor/omni-viewer/omni-url-path.js',
      'vendor/omni-viewer/omni-aux-overlay.js',
      'vendor/omni-viewer/omni-artifact-polish.js',
      'vendor/omni-viewer/omni-client.js',
    ],
    mountGlobal: '__agPrismOmni', bindingConst: 'OMNI_BINDING',
    probeHashKey: '', probeExtraKeys: ['hasOmniBridge', 'hasOmniServerMeta'], hashMode: 'none', budgetBytes: 120 * 1024,
    probeLines: [
      "hasOmniBridge: Boolean(window.__agPrismOmniBridge && typeof window.__agPrismOmniBridge.call === 'function')",
      'hasOmniServerMeta: Boolean(window.__agPrismOmniServerMeta && window.__agPrismOmniServerMeta.baseUrl && window.__agPrismOmniServerMeta.token)',
      'hasOmni: Boolean(window.__agPrismOmni)',
      'omniMode',
    ],
    fieldOverrides: {
      hashField: '', hashSrcField: '', mountedField: '', sigField: 'lastOmniExpr', scriptSigField: 'lastOmniExpr',
      bindingAddedField: 'omniBindingAdded',
      probeHashField: '', cdpShouldFn: '', cdpBuildFn: 'buildOmniClientExpression', cdpRemoveConst: 'OMNI_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.omniModule !== 'off' && cfg?.omniModule !== false,
    cfgSig: (cfg) => (cfg?.omniModule === 'off' || cfg?.omniModule === false ? 'off' : String(cfg?.omniModule || 'on')),
  }),
  defineSpec({
    id: 'sidebar', cacheFormat: 'minCode', channelNumber: 3, order: 30, tier: 'core',
    label: 'Sidebar Studio', configKeys: ['sidebarStudio', 'language'],
    files: ['vendor/sidebar-studio/sidebar-client-modals.js', 'vendor/sidebar-studio/sidebar-client.js', 'vendor/sidebar-studio/sidebar-i18n.json'],
    mountGlobal: '__agPrismSidebar', bindingConst: 'SIDEBAR_BINDING',
    probeHashKey: '', probeExtraKeys: ['hasSidebarBridge'], hashMode: 'none', budgetBytes: 144 * 1024,
    probeLines: [
      "hasSidebarBridge: Boolean(window.__agPrismSidebarBridge && typeof window.__agPrismSidebarBridge.call === 'function')",
      'hasSidebar: Boolean(window.__agPrismSidebar)',
      'sidebarMode',
    ],
    fieldOverrides: {
      hashField: '', hashSrcField: '', sigField: '', scriptSigField: '', bindingAddedField: 'sidebarBindingAdded',
      probeHashField: '', cdpShouldFn: '', cdpBuildFn: 'buildSidebarStudioExpression', cdpRemoveConst: 'SIDEBAR_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.sidebarStudio === 'on',
    cfgSig: (cfg) => {
      const mode = cfg?.sidebarStudio === 'on' ? 'on' : 'off';
      if (mode !== 'on') return 'off';
      const lang = resolveChannelLocaleSig(cfg);
      return lang ? `${mode}:${lang}` : mode;
    },
  }),
  defineSpec({
    id: 'inlineDiff', cacheFormat: 'minCode', channelNumber: 6, order: 60, tier: 'core', topLevelPack: true,
    label: 'Inline Diff Preview', configKeys: ['inlineDiffModule'], files: [...CH6_FILES],
    mountGlobal: '__agPrismInlineDiff', bindingConst: 'INLINE_DIFF_BINDING',
    probeHashKey: '', respectSkippedByLiveCfg: true, tracksSkippedNonHost: true, budgetBytes: CH6_BUDGET_BYTES,
    probeExpr: 'hasInlineDiff: Boolean(window.__agPrismInlineDiff && !window.__agPrismInlineDiff.getDebugState?.()?.destroyed)',
    fieldOverrides: {
      sigField: 'lastInlineDiffHash', scriptSigField: 'lastInlineDiffScriptHash',
      skippedField: 'inlineDiffSkipped', bindingAddedField: 'inlineDiffBindingAdded',
      probeHashField: '', cdpShouldFn: 'shouldEnableInlineDiff', cdpBuildFn: 'buildInlineDiffInjectExpression', cdpRemoveConst: 'INLINE_DIFF_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.inlineDiffModule !== 'off' && cfg?.inlineDiffModule !== false,
    cfgSig: (cfg) => (cfg?.inlineDiffModule === 'off' || cfg?.inlineDiffModule === false ? 'off' : 'on'),
  }),
  defineSpec({
    id: 'wallpaper', cacheFormat: 'clientAndUi', channelNumber: 7, order: 70, tier: 'studio',
    label: 'Background Wallpaper Studio', configKeys: ['wallpaperModule', 'hiddenDockTabs'],
    files: ['vendor/wallpaper/wallpaper-client.js', 'vendor/wallpaper/wallpaper-settings-ui.js'],
    mountGlobal: '__agPrismWallpaper', bindingConst: 'WALLPAPER_BINDING',
    probeExtraKeys: ['hasWallpaperUi'], tracksSkippedNonHost: true, budgetBytes: 64 * 1024,
    probeLines: [
      'hasWallpaper: Boolean(window.__agPrismWallpaper && !window.__agPrismWallpaper.getDebugState?.()?.destroyed)',
      "hasWallpaperUi: Boolean(typeof window.__prismMountWallpaperUi === 'function')",
      "wallpaperCodeHash: String((window.__agPrismWallpaper || globalThis.__agPrismWallpaper)?.__prismCodeHash || '')",
    ],
    fieldOverrides: {
      sigField: 'lastWallpaperHash', scriptSigField: 'lastWallpaperScriptHash',
      skippedField: 'wallpaperSkipped', bindingAddedField: 'wallpaperBindingAdded',
      cdpBuildFn: 'buildWallpaperExpression', cdpRemoveConst: 'WALLPAPER_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => Boolean((cfg?.wallpaperModule === 'on' || cfg?.wallpaperModule === true) && !isTabHidden(cfg, 'wallpaper')),
    cfgSig: (cfg) => ((cfg?.wallpaperModule === 'on' || cfg?.wallpaperModule === true) && !isTabHidden(cfg, 'wallpaper') ? 'on' : 'off'),
  }),
  defineSpec({
    id: 'periodicPicker', channelNumber: 8, order: 80, tier: 'studio',
    label: 'Periodic Model Picker', configKeys: ['periodicModelPicker'],
    files: [
      'vendor/periodic-picker/periodic-picker-stub.js',
      ...PERIODIC_PICKER_ALL_MODULE_FILES.map((name) => `vendor/periodic-picker/${name}`),
    ],
    mountGlobal: '__agPrismPeriodicPicker', budgetBytes: 820 * 1024,
    probeLines: [
      "hasPeriodicPicker: Boolean((window.__agPrismPeriodicPicker && window.__agPrismPeriodicPicker.getStatus?.()?.status !== 'destroyed' && window.__agPrismPeriodicPicker.getStatus?.()?.status !== 'off') || (window.__agPrismPeriodicStub && window.__agPrismPeriodicStub.getStatus?.()?.status !== 'destroyed' && window.__agPrismPeriodicStub.getStatus?.()?.status !== 'off'))",
      "periodicPickerCodeHash: String((window.__agPeriodicFullLoaded && window.__agPeriodicStubHash) || window.__agPrismPeriodicPicker?.__prismCodeHash || window.__agPrismPeriodicStub?.__prismCodeHash || '')",
    ],
    fieldOverrides: {
      cdpShouldFn: 'shouldEnablePeriodicPicker',
      cdpBuildFn: 'buildPeriodicPickerStubExpression',
      cdpFullBuildFn: 'buildPeriodicPickerExpression',
      cdpRemoveConst: 'PERIODIC_PICKER_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => resolvePeriodicPickerMode(cfg) !== 'off',
    cfgSig: (cfg) => resolvePeriodicPickerMode(cfg),
  }),
  defineSpec({
    id: 'settings', channelNumber: 9, order: 90, tier: 'addon', injectMode: 'on-demand-rpc', precompileOnBoot: false,
    label: 'Native Settings Dock Bridge',
    configKeys: ['language'],
    files: ['settings-panel.js'],
    mountGlobal: '__agPrismSettingsPanel', probeKey: 'hasSettingsPanel',
    probeExtraKeys: ['needsSettingsChannel'], budgetBytes: 8 * 1024,
    probeLines: [
      "hasSettingsPanel: Boolean((window.__agSettingsReady === true || globalThis.__agSettingsReady === true) && typeof (window.__agPrismSettingsPanel || globalThis.__agPrismSettingsPanel)?.mountOrSyncSettingsSection === 'function')",
      "hasSettingsDialog: Boolean(document.querySelector('[data-testid=\"settings-main-scroller\"], [data-testid=\"settings-sidebar\"], [role=\"dialog\"]') || document.getElementById('ag-cs-settings-sec'))",
      "settingsCodeHash: String((window.__agPrismSettingsPanel || globalThis.__agPrismSettingsPanel)?.__prismCodeHash || '')",
      "needsSettingsChannel: Boolean(document.querySelector('[data-testid=\"settings-main-scroller\"], [data-testid=\"settings-sidebar\"], [role=\"dialog\"]') && !((window.__agSettingsReady === true || globalThis.__agSettingsReady === true) && typeof (window.__agPrismSettingsPanel || globalThis.__agPrismSettingsPanel)?.mountOrSyncSettingsSection === 'function'))",
    ],
    fieldOverrides: {
      scriptField: '', mountedField: 'settingsChannelDelivered', sigField: '', scriptSigField: '',
      probeHasField: 'hasSettingsPanel', cdpShouldFn: '',
      cdpBuildFn: 'buildSettingsChannelExpression', cdpRemoveConst: 'SETTINGS_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: () => true,
    cfgSig: () => 'on',
  }),
  defineSpec({
    id: 'mascot', channelNumber: 10, order: 100, tier: 'addon',
    label: 'Dual Mascot Rig', configKeys: ['mascot', 'hiddenDockTabs'], files: ['src/runtime/mascot-hop-transition.js', 'src/runtime/mascot-rig-core.js', 'dual-mascot-rig.js'],
    mountGlobal: '__agDualMascotRig', budgetBytes: 128 * 1024,
    probeLines: [
      'hasMascot: Boolean(window.__agDualMascotRig || globalThis.__agDualMascotRig)',
      "mascotCodeHash: String((window.__agDualMascotRig || globalThis.__agDualMascotRig)?.__prismCodeHash || '')",
    ],
    fieldOverrides: {
      cdpShouldFn: 'shouldEnableMascot', cdpBuildFn: 'buildMascotChannelExpression',
      cdpRemoveConst: 'MASCOT_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.mascot !== 'off' && cfg?.mascot !== false && !isTabHidden(cfg, 'mascot'),
    cfgSig: (cfg) => (cfg?.mascot === 'off' || cfg?.mascot === false || isTabHidden(cfg, 'mascot') ? 'off' : String(cfg?.mascot || 'crab')),
  }),
  defineSpec({
    id: 'suggester', cacheFormat: 'minRuntime', channelNumber: 11, order: 110, tier: 'addon',
    label: 'Prompt Suggester', configKeys: ['suggesterModule', 'hiddenDockTabs'],
    files: ['vendor/prompt-suggester/suggester-client.js'],
    mountGlobal: '__agPrismSuggester', bindingConst: 'SUGGESTER_BINDING',
    probeHashKey: '', tracksSkippedNonHost: true, budgetBytes: 72 * 1024,
    probeLines: [
      'hasSuggester: Boolean(window.__agPrismSuggester && !window.__agPrismSuggester.getDebugState?.()?.destroyed)',
    ],
    fieldOverrides: {
      sigField: 'lastSuggesterHash', scriptSigField: 'lastSuggesterScriptHash',
      skippedField: 'suggesterSkipped', bindingAddedField: 'suggesterBindingAdded',
      probeHashField: '', cdpBuildFn: 'buildSuggesterExpression', cdpRemoveConst: 'SUGGESTER_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: shouldEnableSuggester,
    cfgSig: (cfg) => (shouldEnableSuggester(cfg) ? 'on' : 'off'),
  }),
  defineSpec({
    id: 'homeStudio', channelNumber: 12, order: 120, tier: 'studio',
    label: 'Home Studio Dashboard', configKeys: ['homeLayout', 'language'], files: ['usage-core.js', 'src/runtime/home-studio-storage.js', 'src/runtime/home-studio-expand.js', 'home-studio-panel.js'],
    mountGlobal: '__agPrismHomeStudioPanel', probeExtraKeys: ['needsHomeStudioChannel'],
    respectSkippedByLiveCfg: true, budgetBytes: 76 * 1024,
    probeLines: [
      'hasHomeStudio: Boolean(window.__agPrismHomeStudioPanel || globalThis.__agPrismHomeStudioPanel || window.__agHomeStudioPanel || globalThis.__agHomeStudioPanel)',
      "homeStudioCodeHash: String((window.__agPrismHomeStudioPanel || globalThis.__agPrismHomeStudioPanel || window.__agHomeStudioPanel || globalThis.__agHomeStudioPanel)?.__prismCodeHash || '')",
      "needsHomeStudioChannel: Boolean(st?.cfg?.homeLayout === 'studio' && document.querySelector('.agy-home') && !(window.__agPrismHomeStudioPanel || globalThis.__agPrismHomeStudioPanel || window.__agHomeStudioPanel || globalThis.__agHomeStudioPanel))",
    ],
    fieldOverrides: {
      cdpShouldFn: 'shouldEnableHomeStudio', cdpBuildFn: 'buildHomeStudioChannelExpression',
      cdpRemoveConst: 'HOME_STUDIO_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => (cfg?.homeLayout || cfg?.homeMode || 'studio') === 'studio',
    cfgSig: (cfg) => {
      if ((cfg?.homeLayout || cfg?.homeMode || 'studio') !== 'studio') return 'off';
      const lang = resolveChannelLocaleSig(cfg);
      return lang ? `studio:${lang}` : 'studio';
    },
  }),
  defineSpec({
    id: 'rippleEngine', channelNumber: 18, order: 125, tier: 'runtime', topLevelPack: false, staticRuntimePack: true,
    label: 'Matrix Ripple & Horizon Glow Engine',
    configKeys: ['homeLayout', 'homeRipple', 'homeGlow', 'convRipple', 'ambientIntensity'],
    files: ['src/runtime/ripple-worker.js', 'ripple-core.js', 'home-ripple-host.js'],
    mountGlobal: '__agPrismRippleEngine', respectSkippedByLiveCfg: true, budgetBytes: 96 * 1024,
    probeLines: [
      'hasRippleEngine: Boolean((window.__agPrismRippleEngine || globalThis.__agPrismRippleEngine) && (window.__agCsRippleCore || globalThis.__agCsRippleCore))',
      "rippleEngineCodeHash: String((window.__agPrismRippleEngine || globalThis.__agPrismRippleEngine)?.__prismCodeHash || '')",
    ],
    defaultShouldEnable: (cfg) => {
      const homeOn = cfg?.homeLayout !== 'off' && (cfg?.homeRipple !== false || cfg?.homeGlow !== false);
      const convOn =
        (cfg?.convRipple && cfg?.convRipple !== 'off') ||
        (cfg?.ambientIntensity !== 'off' && cfg?.ambientIntensity !== false && cfg?.ambientIntensity !== '0' && cfg?.ambientIntensity !== 0);
      return Boolean(homeOn || convOn);
    },
    cfgSig: (cfg) => {
      const homeOn = cfg?.homeLayout !== 'off' && (cfg?.homeRipple !== false || cfg?.homeGlow !== false);
      const convOn =
        (cfg?.convRipple && cfg?.convRipple !== 'off') ||
        (cfg?.ambientIntensity !== 'off' && cfg?.ambientIntensity !== false && cfg?.ambientIntensity !== '0' && cfg?.ambientIntensity !== 0);
      return homeOn || convOn ? 'on' : 'off';
    },
  }),
  defineSpec({
    id: 'telemetry', channelNumber: 13, order: 130, tier: 'runtime', staticRuntimePack: true,
    label: 'Telemetry Bar & Physical Vial', configKeys: ['telemetryModule', 'telemetryQuotaMode', 'telemetryPassiveQuotaOnly', 'telemetryMetrics', 'telemetrySpeedCard', 'telemetryCardOrder', 'language'],
    files: [
      'vial-core.js',
      'vendor/pulse-dashboard/capsule-skin.js',
      'vendor/pulse-dashboard/telemetry-popover-layout.js',
      'vendor/pulse-dashboard/telemetry-speed-card.js',
      'pulse-vial-bridge.js',
      'vendor/pulse-dashboard/inline-fallback.js',
    ],
    mountGlobal: '__agPrismTelemetry', respectSkippedByLiveCfg: true, budgetBytes: 144 * 1024,
    probeLines: [
      'hasTelemetry: Boolean((window.__agPrismTelemetry || globalThis.__agPrismTelemetry) && (window.__agVialCore || globalThis.__agVialCore) && (window.__agPrismCapsuleSkin || globalThis.__agPrismCapsuleSkin) && (window.__agCsPulseVialBridge || globalThis.__agCsPulseVialBridge))',
      "telemetryCodeHash: String((window.__agPrismTelemetry || globalThis.__agPrismTelemetry)?.__prismCodeHash || '')",
    ],
    defaultShouldEnable: (cfg) => cfg?.telemetryModule !== 'off' && cfg?.telemetryModule !== false,
    cfgSig: (cfg) => {
      if (cfg?.telemetryModule === 'off' || cfg?.telemetryModule === false) return 'off';
      const mode = String(cfg?.telemetryModule || 'auto');
      const lang = resolveChannelLocaleSig(cfg);
      return lang ? `${mode}:${lang}` : mode;
    },
  }),
  defineSpec({
    id: 'effortSlider', channelNumber: 14, order: 140, tier: 'runtime', staticRuntimePack: true,
    label: 'Reasoning Effort Slider', configKeys: ['effortSliderModule', 'effortMemory', 'effortMemoryMap', 'language'],
    files: [
      'crystal-prism-core.js',
      'src/runtime/orch-crystal-panel.js',
      'vendor/effort-slider/model-sync-helper.js',
      'vendor/effort-slider/upstream-client.js',
      'vendor/effort-slider/slider-coexist.js',
    ],
    mountGlobal: '__agPrismEffortSlider', respectSkippedByLiveCfg: true, budgetBytes: 144 * 1024,
    probeLines: [
      'hasEffortSlider: Boolean(window.__agPrismEffortSlider || globalThis.__agPrismEffortSlider)',
      "effortSliderCodeHash: String((window.__agPrismEffortSlider || globalThis.__agPrismEffortSlider)?.__prismCodeHash || '')",
    ],
    defaultShouldEnable: (cfg) => {
      const raw = cfg?.effortSliderModule !== undefined ? cfg.effortSliderModule : cfg?.effortSlider;
      return raw !== 'off' && raw !== false;
    },
    cfgSig: (cfg) => {
      const raw = cfg?.effortSliderModule !== undefined ? cfg.effortSliderModule : cfg?.effortSlider;
      if (raw === 'off' || raw === false) return 'off';
      const mem = cfg?.effortMemory === 'off' || cfg?.effortMemory === false ? 'off' : 'on';
      const lang = resolveChannelLocaleSig(cfg);
      return lang ? `${String(raw || 'auto')}:${mem}:${lang}` : `${String(raw || 'auto')}:${mem}`;
    },
  }),
  defineSpec({
    id: 'workbenchEnhancer', channelNumber: 15, order: 150, tier: 'runtime', staticRuntimePack: true,
    label: 'Workbench Deep-Surface Enhancer',
    configKeys: ['sidebarNavFold', 'scrollBottomMotion', 'sidebarRestyle', 'motionLevel', 'language'],
    files: [
      'vendor/workbench/overlay-scrollbar-clip.js',
      'src/runtime/host-style-index.js',
      'src/runtime/sidebar-motion.js',
      'host-workbench-enhancer.js',
    ],
    mountGlobal: '__agPrismHostEnhancer',
    respectSkippedByLiveCfg: true, budgetBytes: 72 * 1024,
    probeLines: [
      'hasWorkbenchEnhancer: Boolean(window.__agPrismHostEnhancer || globalThis.__agPrismHostEnhancer)',
      "workbenchEnhancerCodeHash: String((window.__agPrismHostEnhancer || globalThis.__agPrismHostEnhancer)?.__prismCodeHash || '')",
    ],
    defaultShouldEnable: (cfg) => {
      if (cfg?.workbenchEnhancer === 'off' || cfg?.workbenchEnhancer === false) return false;
      return !(
        cfg?.sidebarRestyle === false &&
        (cfg?.sidebarNavFold === 'off' || cfg?.sidebarNavFold === false) &&
        (cfg?.scrollBottomMotion === 'instant' || cfg?.scrollBottomMotion === 'off') &&
        cfg?.motionLevel === 'off'
      );
    },
    cfgSig: (cfg) => {
      if (cfg?.workbenchEnhancer === 'off' || cfg?.workbenchEnhancer === false) return 'off';
      const disabled =
        cfg?.sidebarRestyle === false &&
        (cfg?.sidebarNavFold === 'off' || cfg?.sidebarNavFold === false) &&
        (cfg?.scrollBottomMotion === 'instant' || cfg?.scrollBottomMotion === 'off') &&
        cfg?.motionLevel === 'off';
      if (disabled) return 'off';
      const lang = resolveChannelLocaleSig(cfg);
      return lang ? `on:${lang}` : 'on';
    },
  }),
  defineSpec({
    id: 'contextMenu', channelNumber: 16, order: 160, tier: 'runtime', staticRuntimePack: true,
    label: 'Context Menu & /btw Side Chat', configKeys: ['contextMenu', 'language', 'motionLevel'],
    files: [
      'vendor/context-menu/context-menu-host-bridge.js',
      'vendor/context-menu/context-menu-i18n.js',
      'vendor/context-menu/context-menu-styles.js',
      'vendor/context-menu/context-menu-share-card.js',
      'vendor/context-menu/context-menu-actions.js',
      'vendor/context-menu/context-menu-zones.js',
      'vendor/context-menu/context-menu-turn-bar.js',
      'context-menu-btw.js',
    ],
    mountGlobal: '__agPrismContextMenu',
    respectSkippedByLiveCfg: true, budgetBytes: 120 * 1024,
    probeLines: [
      'hasContextMenu: Boolean((window.__agPrismContextMenu || globalThis.__agPrismContextMenu) && !(window.__agPrismContextMenu || globalThis.__agPrismContextMenu).getState?.()?.destroyed)',
      "contextMenuCodeHash: String((window.__agPrismContextMenu || globalThis.__agPrismContextMenu)?.__prismCodeHash || '')",
    ],
    defaultShouldEnable: (cfg) => cfg?.contextMenu !== false && cfg?.contextMenu !== 'off',
    cfgSig: (cfg) => (cfg?.contextMenu === false || cfg?.contextMenu === 'off' ? 'off' : 'on'),
  }),
  defineSpec({
    id: 'projectPartitions', channelNumber: 17, order: 170, tier: 'addon',
    label: 'Project Partitions 3-Level Hierarchy', configKeys: ['projectPartitions', 'language'],
    files: ['vendor/project-partitions/partitions-ui.js', 'vendor/project-partitions/partitions-host.js', 'vendor/project-partitions/partitions-client.js'],
    mountGlobal: '__agPrismProjectPartitions', respectSkippedByLiveCfg: true, tracksSkippedNonHost: true, budgetBytes: 64 * 1024,
    probeLines: [
      "hasProjectPartitions: Boolean((window.__agPrismProjectPartitions || globalThis.__agPrismProjectPartitions) && (window.__agPrismProjectPartitions || globalThis.__agPrismProjectPartitions).getStatus?.()?.status !== 'destroyed')",
      "projectPartitionsCodeHash: String((window.__agPrismProjectPartitions || globalThis.__agPrismProjectPartitions)?.__prismCodeHash || '')",
    ],
    fieldOverrides: {
      skippedField: 'projectPartitionsSkipped',
      bindingAddedField: 'projectPartitionsBindingAdded',
      cdpShouldFn: 'shouldEnableProjectPartitions',
      cdpBuildFn: 'buildProjectPartitionsExpression',
      cdpRemoveConst: 'PROJECT_PARTITIONS_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.projectPartitions === 'on' || cfg?.projectPartitions === true,
    cfgSig: (cfg) => (cfg?.projectPartitions === 'on' || cfg?.projectPartitions === true ? 'on' : 'off'),
  }),
  defineSpec({
    id: 'prismDock', channelNumber: 20, order: 200, tier: 'core', topLevelPack: true,
    label: 'Unified Prism Dock & Settings Studio',
    configKeys: ['language', 'prismDockPinned', 'hiddenDockTabs', 'dockWidthPx'],
    files: [...PRISM_DOCK_ALL_FILES],
    mountGlobal: '__agPrismDock', bindingConst: 'PRISM_DOCK_BINDING',
    tracksSkippedNonHost: true, budgetBytes: 288 * 1024,
    probeLines: [
      'hasPrismDock: Boolean((window.__agPrismDock || globalThis.__agPrismDock) && !(window.__agPrismDock || globalThis.__agPrismDock).getState?.()?.destroyed)',
      "prismDockCodeHash: String((window.__agPrismDock || globalThis.__agPrismDock)?.__prismCodeHash || '')",
    ],
    fieldOverrides: {
      skippedField: 'prismDockSkipped',
      bindingAddedField: 'prismDockBindingAdded',
      cdpShouldFn: '',
      cdpBuildFn: 'buildPrismDockExpression',
      cdpRemoveConst: 'PRISM_DOCK_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.prismDock !== 'off' && cfg?.prismDock !== false,
    cfgSig: (cfg) => {
      if (cfg?.prismDock === 'off' || cfg?.prismDock === false) return 'off';
      const lang = resolveChannelLocaleSig(cfg);
      return lang ? `on:${lang}` : 'on';
    },
  }),
  defineSpec({
    id: 'contextGuard', channelNumber: 24, order: 240, tier: 'addon', topLevelPack: true,
    label: 'Context Guard & Auto-Compact',
    configKeys: ['contextGuard', 'compactThreshold', 'language', 'motionLevel', 'performanceMode'],
    files: [
      'vendor/context-guard/context-guard-i18n.js',
      'vendor/context-guard/context-guard-shield.js',
      'vendor/context-guard/context-guard-client.js',
    ],
    mountGlobal: '__agPrismContextGuard', respectSkippedByLiveCfg: true, tracksSkippedNonHost: true, budgetBytes: 64 * 1024,
    probeLines: [
      "hasContextGuard: Boolean((window.__agPrismContextGuard || globalThis.__agPrismContextGuard) && !(window.__agPrismContextGuard || globalThis.__agPrismContextGuard).getDebugState?.()?.destroyed && (window.__agPrismContextGuard || globalThis.__agPrismContextGuard).getStatus?.()?.status !== 'destroyed')",
      "contextGuardCodeHash: String((window.__agPrismContextGuard || globalThis.__agPrismContextGuard)?.__prismCodeHash || '')",
    ],
    fieldOverrides: {
      skippedField: 'contextGuardSkipped',
      cdpShouldFn: 'shouldEnableContextGuard',
      cdpBuildFn: 'buildContextGuardChannelExpression',
      cdpRemoveConst: 'CONTEXT_GUARD_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.contextGuard === 'on' || cfg?.contextGuard === true,
    cfgSig: (cfg) => (cfg?.contextGuard === 'on' || cfg?.contextGuard === true ? `on:${String(cfg?.compactThreshold || '80')}:${resolveChannelLocaleSig(cfg)}` : 'off'),
  }),
  defineSpec({
    id: 'composerDrafts', channelNumber: 25, order: 250, tier: 'addon', topLevelPack: true,
    label: 'Composer Draft Persistence',
    configKeys: ['composerDrafts', 'language'],
    files: ['vendor/composer-drafts/composer-drafts-dom.js', 'vendor/composer-drafts/composer-drafts-client.js'],
    mountGlobal: '__agPrismComposerDrafts', bindingConst: 'DRAFTS_BINDING',
    respectSkippedByLiveCfg: true, tracksSkippedNonHost: true, budgetBytes: 32 * 1024,
    probeLines: [
      "hasComposerDrafts: Boolean((window.__agPrismComposerDrafts || globalThis.__agPrismComposerDrafts) && !(window.__agPrismComposerDrafts || globalThis.__agPrismComposerDrafts).getDebugState?.()?.destroyed && (window.__agPrismComposerDrafts || globalThis.__agPrismComposerDrafts).getStatus?.()?.status !== 'destroyed')",
      "composerDraftsCodeHash: String((window.__agPrismComposerDrafts || globalThis.__agPrismComposerDrafts)?.__prismCodeHash || '')",
    ],
    fieldOverrides: {
      skippedField: 'composerDraftsSkipped',
      bindingAddedField: 'composerDraftsBindingAdded',
      cdpShouldFn: 'shouldEnableComposerDrafts',
      cdpBuildFn: 'buildComposerDraftsChannelExpression',
      cdpRemoveConst: 'COMPOSER_DRAFTS_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.composerDrafts === 'on' || cfg?.composerDrafts === true,
    cfgSig: (cfg) => (cfg?.composerDrafts === 'on' || cfg?.composerDrafts === true ? 'on' : 'off'),
  }),
  defineSpec({
    id: 'hostPerf', channelNumber: 26, order: 260, tier: 'runtime', staticRuntimePack: true,
    label: 'Host Performance Accelerator & Media Guardian',
    configKeys: ['hostPerf', 'motionLevel', 'performanceMode'],
    files: ['src/runtime/host-perf-accelerator.js', 'src/runtime/host-media-reclaim.js'],
    mountGlobal: '__agPrismHostPerf', respectSkippedByLiveCfg: true, budgetBytes: 32 * 1024,
    probeLines: [
      "hasHostPerf: Boolean((window.__agPrismHostPerf || globalThis.__agPrismHostPerf) && !(window.__agPrismHostPerf || globalThis.__agPrismHostPerf).getDebugState?.()?.destroyed && (window.__agPrismHostPerf || globalThis.__agPrismHostPerf).getStatus?.()?.status !== 'destroyed')",
      "hostPerfCodeHash: String((window.__agPrismHostPerf || globalThis.__agPrismHostPerf)?.__prismCodeHash || '')",
    ],
    fieldOverrides: {
      cdpShouldFn: 'shouldEnableHostPerf',
      cdpBuildFn: 'buildHostPerfChannelExpression',
      cdpRemoveConst: 'HOST_PERF_REMOVE_EXPRESSION',
    },
    defaultShouldEnable: (cfg) => cfg?.hostPerf !== 'off' && cfg?.hostPerf !== false,
    cfgSig: (cfg) => (cfg?.hostPerf === 'off' || cfg?.hostPerf === false ? 'off' : 'on'),
  }),
]);

// Derived automatically from SSOT: disk cache keys, format map, and deferred runtime channel IDs
const CHANNEL_CACHE_NAMES = Object.freeze(CHANNEL_STATIC_SPECS.map((s) => s.cacheKey));
const CHANNEL_CACHE_FORMAT_MAP = Object.freeze(
  Object.fromEntries(CHANNEL_STATIC_SPECS.map((s) => [s.cacheKey, s.cacheFormat]))
);
const RUNTIME_TIER_CHANNEL_IDS = Object.freeze(
  CHANNEL_STATIC_SPECS.filter((s) => s.tier === 'runtime').map((s) => s.id)
);

module.exports = {
  PERIODIC_PICKER_MODULE_FILES,
  PERIODIC_PICKER_2D_MODULE_FILES,
  PERIODIC_PICKER_ALL_MODULE_FILES,
  resolvePeriodicPickerMode,
  resolveChannelLocaleSig,
  shouldEnableSuggester,
  CHANNEL_STATIC_SPECS,
  CHANNEL_CACHE_NAMES,
  CHANNEL_CACHE_FORMAT_MAP,
  RUNTIME_TIER_CHANNEL_IDS,
};
