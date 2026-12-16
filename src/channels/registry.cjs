// Declarative multi-channel microkernel registry (SSOT for all 19 deferred channels Ch2-Ch3, Ch6-Ch18, Ch20, Ch24-Ch26)
'use strict';

const { reconcileConfigAliases } = require('../config/schema.cjs');
const { CHANNEL_TEARDOWN_MAP } = require('./channel-teardowns.cjs');
const {
  PERIODIC_PICKER_MODULE_FILES,
  PERIODIC_PICKER_2D_MODULE_FILES,
  resolvePeriodicPickerMode,
  CHANNEL_STATIC_SPECS,
  CHANNEL_CACHE_NAMES,
  CHANNEL_CACHE_FORMAT_MAP,
  RUNTIME_TIER_CHANNEL_IDS,
} = require('./channel-specs.cjs');

// Auto-assemble full-page health probe expression from declarative CHANNEL_REGISTRY probeExpr entries
function buildPageHealthProbeExpression(specs = CHANNEL_STATIC_SPECS) {
  const channelProbeSnippets = specs
    .map((s) => (typeof s?.probeExpr === 'string' ? s.probeExpr.trim() : ''))
    .filter(Boolean)
    .join(',\n    ');
  return `(() => {
  const root = typeof document !== 'undefined' && document.documentElement;
  if (!root || document.readyState === 'loading') return { ready: false };
  const api = window.__agPrism;
  const isHostDom = Boolean(
    api ||
      (document.body &&
        document.body.classList &&
        (document.body.classList.contains('theme-standalone') || document.body.classList.contains('monaco-workbench'))) ||
      document.querySelector(
        '.agy-shell, .agy-home, [data-testid="aux-pane-split"], [data-testid="conversation-view"], [data-testid="agent-input-box"], [data-testid="model-selector-trigger"], .monaco-workbench'
      )
  );
  const st = api && typeof api.getState === 'function' ? api.getState() : null;
  const telMode = st?.cfg?.telemetryModule || 'auto';
  const omniMode = st?.cfg?.omniModule || 'on';
  const sidebarMode = st?.cfg?.sidebarStudio === 'on' ? 'on' : 'off';
  const needTelCheck = Boolean(api && telMode !== 'off');
  const hasPulseBar = needTelCheck && Boolean(
    (typeof document.getElementById === 'function' &&
      (document.getElementById('ag-prism-pulse-bar') || document.getElementById('ag-pulse-status-bar'))) ||
      document.querySelector('[data-ag-prism-pulse-bar="true"], [data-ag-pulse-bar="true"]')
  );
  const isHome = needTelCheck && !hasPulseBar && Boolean(document.querySelector('.agy-home, [data-testid="home-greeting"]'));
  const hasModelBtn = needTelCheck && !hasPulseBar && !isHome && Boolean(document.querySelector('[data-testid="model-selector-trigger"]'));
  return {
    ready: true,
    isHostDom,
    href: (typeof location !== 'undefined' && location && typeof location.href === 'string') ? location.href : '',
    title: typeof document.title === 'string' ? document.title.slice(0, 200) : '',
    scopeAttr: root.getAttribute('data-ag-prism-scope') || '',
    prismAttr: root.getAttribute('data-ag-prism') || '',
    hasPrism: Boolean(api),
    hasRepoBridge: Boolean(window.__agPrismRepoBridge),
    hasUsageBridge: Boolean(window.__agPrismUsageBridge && typeof window.__agPrismUsageBridge.listSummaries === 'function'),
    ${channelProbeSnippets},
    codeHash: (api && api.codeHash) || '',
    hasLegacyCss: Boolean(document.getElementById('ag-claude-style-css')),
    needsDashboardSync: Boolean(api && telMode !== 'off' && !isHome && hasModelBtn && !hasPulseBar),
  };
})()`;
}

function createChannelRegistry({ builders, readConfig }) {
  const alwaysEnabled = () => true;
  const specMap = new Map(CHANNEL_STATIC_SPECS.map((s) => [s.id, s]));

  const bindEntry = (id, shouldEnable, build, buildForReport) => {
    const spec = specMap.get(id);
    const resolvedShouldEnable =
      typeof shouldEnable === 'function'
        ? shouldEnable
        : (cfg) => spec.defaultShouldEnable(cfg && typeof cfg === 'object' ? reconcileConfigAliases(cfg) : readConfig());
    return Object.freeze({
      ...spec,
      shouldEnable: resolvedShouldEnable,
      build,
      teardown: CHANNEL_TEARDOWN_MAP[id] || '',
      _buildForReport: buildForReport || ((cfg, opts) => build(cfg, opts)),
    });
  };

  const CHANNEL_REGISTRY = Object.freeze([
    bindEntry(
      'omni',
      null,
      builders.buildOmniClientExpression,
      (_cfg, opts) => builders.buildOmniClientExpression(null, null, opts)
    ),
    bindEntry(
      'sidebar',
      null,
      builders.buildSidebarStudioExpression,
      (cfg, opts) => builders.buildSidebarStudioExpression(null, null, { ...(opts || {}), config: cfg })
    ),
    bindEntry('inlineDiff', builders.shouldEnableInlineDiff, builders.buildInlineDiffInjectExpression),
    bindEntry('wallpaper', null, builders.buildWallpaperExpression),
    bindEntry('periodicPicker', builders.shouldEnablePeriodicPicker, builders.buildPeriodicPickerExpression),
    bindEntry('settings', alwaysEnabled, builders.buildSettingsChannelExpression),
    bindEntry('mascot', builders.shouldEnableMascot, builders.buildMascotChannelExpression),
    bindEntry('suggester', null, builders.buildSuggesterExpression),
    bindEntry('homeStudio', builders.shouldEnableHomeStudio, builders.buildHomeStudioChannelExpression),
    bindEntry('rippleEngine', builders.shouldEnableRippleEngine, builders.buildRippleEngineChannelExpression),
    bindEntry('telemetry', builders.shouldEnableTelemetry, builders.buildTelemetryChannelExpression),
    bindEntry('effortSlider', builders.shouldEnableEffortSlider, builders.buildEffortSliderChannelExpression),
    bindEntry('workbenchEnhancer', builders.shouldEnableWorkbenchEnhancer, builders.buildWorkbenchEnhancerChannelExpression),
    bindEntry('contextMenu', builders.shouldEnableContextMenu, builders.buildContextMenuChannelExpression),
    bindEntry('projectPartitions', builders.shouldEnableProjectPartitions, builders.buildProjectPartitionsExpression),
    bindEntry('prismDock', builders.shouldEnablePrismDock, builders.buildPrismDockExpression),
    bindEntry('contextGuard', builders.shouldEnableContextGuard, builders.buildContextGuardChannelExpression),
    bindEntry('composerDrafts', builders.shouldEnableComposerDrafts, builders.buildComposerDraftsChannelExpression),
    bindEntry('hostPerf', builders.shouldEnableHostPerf, builders.buildHostPerfChannelExpression),
  ]);

  const registryById = new Map(CHANNEL_REGISTRY.map((ch) => [ch.id, ch]));
  const findChannel = (id) => (typeof id === 'string' && id ? registryById.get(id) || null : null);
  const getChannelsByTier = (tier) => CHANNEL_REGISTRY.filter((ch) => ch.tier === tier);
  const getChannelsByInjectMode = (injectMode) => CHANNEL_REGISTRY.filter((ch) => ch.injectMode === injectMode);
  const getChannelDescriptors = () =>
    CHANNEL_REGISTRY.map((ch) => ({
      id: ch.id,
      cacheKey: ch.cacheKey,
      channelNumber: ch.channelNumber,
      order: ch.order,
      tier: ch.tier,
      injectMode: ch.injectMode,
      label: ch.label,
      mountGlobal: ch.mountGlobal,
      probeKey: ch.probeKey,
      configKeys: [...ch.configKeys],
      files: [...ch.files],
      budgetBytes: ch.budgetBytes,
      hasTeardown: typeof ch.teardown === 'string' && ch.teardown.length > 0,
    }));

  function getChannelBudgetReport(config = null, opts = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    const buildOpts = opts && typeof opts === 'object' ? opts : { noDiskCache: true };
    const channels = [];
    const overBudgetChannels = [];
    let totalBytes = 0;
    let totalBudgetBytes = 0;

    for (const ch of CHANNEL_REGISTRY) {
      const enabled = Boolean(ch.shouldEnable(cfg));
      const expr = enabled ? String(ch._buildForReport(cfg, buildOpts) || '') : '';
      const bytes = Buffer.byteLength(expr, 'utf8');
      const withinBudget = bytes <= ch.budgetBytes;
      totalBytes += bytes;
      totalBudgetBytes += ch.budgetBytes;
      if (!withinBudget) overBudgetChannels.push(ch.id);
      channels.push({
        id: ch.id,
        channelNumber: ch.channelNumber,
        label: ch.label,
        enabled,
        bytes,
        budgetBytes: ch.budgetBytes,
        withinBudget,
        files: [...ch.files],
        configKeys: [...ch.configKeys],
      });
    }

    return { ok: overBudgetChannels.length === 0, totalBytes, totalBudgetBytes, overBudgetChannels, channels };
  }

  return {
    CHANNEL_REGISTRY,
    CHANNEL_CACHE_NAMES,
    RUNTIME_TIER_CHANNEL_IDS,
    buildPageHealthProbeExpression,
    findChannel,
    getChannelsByTier,
    getChannelsByInjectMode,
    getChannelDescriptors,
    getChannelBudgetReport,
  };
}

module.exports = {
  PERIODIC_PICKER_MODULE_FILES,
  PERIODIC_PICKER_2D_MODULE_FILES,
  resolvePeriodicPickerMode,
  CHANNEL_STATIC_SPECS,
  CHANNEL_CACHE_NAMES,
  CHANNEL_CACHE_FORMAT_MAP,
  RUNTIME_TIER_CHANNEL_IDS,
  buildPageHealthProbeExpression,
  createChannelRegistry,
};
