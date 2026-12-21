// Per-channel lossless teardown expressions
'use strict';

const OMNI_REMOVE_EXPRESSION = `(() => {
  try { window.__agPrismOmni?.destroy?.(); } catch {}
  try { window.__agPrismOmniBridge?.dispose?.(); } catch {}
  try { document.getElementById?.('ag-prism-omni-css')?.remove?.(); } catch {}
  try { document.getElementById?.('ag-prism-artifact-polish-css')?.remove?.(); } catch {}
  try {
    document.querySelectorAll?.('[data-ag-artifact-fm-target="1"]')?.forEach?.((el) => {
      el.hidden = false;
      el.removeAttribute?.('data-ag-artifact-fm-target');
    });
  } catch {}
  try { document.querySelectorAll?.('[data-ag-artifact-polished]')?.forEach?.((el) => el.removeAttribute?.('data-ag-artifact-polished')); } catch {}
  try { document.querySelectorAll?.('.ag-omni-dock, .ag-omni-menu, .ag-prism-omni-menu, .ag-prism-omni-pane, [data-ag-prism-omni-owned="1"], [data-ag-prism-artifact-polish="1"], [data-ag-artifact-owned="1"], #ag-prism-aux-portal')?.forEach?.((n) => n.remove()); } catch {}
  for (const k of ['__agPrismOmni', '__agPrismOmniBridge', '__agPrismOmniResolve', '__agPrismOmniServerMeta', '__agPrismOmniBootCfg', '__agPrismOmniDisableAutoBoot', '__agPrismOmniArtifactPolish', '__agPrismOmniUrlPath', '__agPrismOmniAuxOverlay']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const SIDEBAR_REMOVE_EXPRESSION = `(() => {
  try { window.__agPrismSidebar?.destroy?.({ preserveRuntimeState: false }); } catch {}
  try { window.__agPrismSidebarBridge?.dispose?.(); } catch {}
  try { document.getElementById?.('ag-prism-sidebar-studio-css')?.remove?.(); } catch {}
  try { document.querySelectorAll?.('[data-ag-prism-sidebar-owned="1"], .ag-prism-sidebar-studio, .ag-prism-sidebar-rail, .ag-prism-sidebar-popover, .ag-prism-sidebar-modal')?.forEach?.((n) => n.remove()); } catch {}
  try {
    if (document.documentElement) {
      ['data-ag-prism-sidebar-studio', 'data-ag-prism-mode', 'data-ag-prism-chat-kind', 'data-ag-prism-chat-telemetry', 'data-ag-cs-space', 'data-ag-cs-space-palette', 'data-ag-cs-space-accent'].forEach((a) => document.documentElement.removeAttribute(a));
    }
  } catch {}
  try { delete window.__agPrismSidebar; } catch {}
  try { delete globalThis.__agPrismSidebar; } catch {}
  try { delete window.__agPrismSidebarBridge; } catch {}
  try { delete window.__agPrismSidebarResolve; } catch {}
  try { delete window.__agPrismSidebarMeta; } catch {}
  for (const k of ['__agPrismSidebarHostOps', '__agPrismSidebarI18n', '__agPrismSidebarModals', '__agPrismSidebarLastSendError', '__agPrismSidebarLastStartStage', '__agPrismSidebarLastStartFallback', '__agPrismSidebarLastSendFallback']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const INLINE_DIFF_REMOVE_EXPRESSION = `(() => {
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
  for (const k of ['__agPrismInlineDiff', '__agPrismInlineDiffFactory', '__agPrismInlineDiffI18n', '__agPrismInlineDiffCss', '__agPrismInlineDiffSyntax', '__agPrismInlineDiffRenderer', '__agPrismInlineDiffResolve', '__agPrismResolveInlineDiff']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const WALLPAPER_REMOVE_EXPRESSION = `(() => {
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
  try {
    const de = document.documentElement;
    if (de) {
      de.removeAttribute?.('data-ag-prism-wallpaper');
      de.removeAttribute?.('data-ag-prism-wallpaper-hole');
      if (de.style && typeof de.style.removeProperty === 'function') {
        ['--ag-prism-wp-opacity', '--ag-prism-wp-blur', '--ag-prism-wp-blur-pad', '--ag-prism-wp-dim', '--ag-prism-wp-fit'].forEach((p) =>
          de.style.removeProperty(p)
        );
      }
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
  return { ok: true, status: 'off' };
})()`;

const PERIODIC_PICKER_REMOVE_EXPRESSION = `(() => {
  try { window.__agPrismPeriodicStub?.destroy?.(); } catch {}
  try { window.__agPrismPeriodicPicker?.destroy?.(); } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-prism-periodic-picker'); } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-pp-open'); } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-pp-holding'); } catch {}
  try {
    document
      .querySelectorAll?.('#ag-prism-periodic-stub-css, #ag-prism-periodic-picker-css, #ag-prism-periodic-picker-root, .ag-pp-hold-ring, .ag-pp-mini-keycap')
      .forEach((n) => n.remove());
  } catch {}
  for (const k of ['__agPrismPeriodicStub', '__agPrismPeriodicStubFactory', '__agPeriodicPendingOpen', '__agPeriodicFullLoaded', '__agPeriodicStubHash', '__agPrismPeriodicPicker', '__agPrismPeriodicPickerFactory', '__prismPickerMode', '__agPeriodic2dStyle', '__agPeriodic2dView', '__agPeriodic2dPicker', '__agPrismKeyboard3D', '__agPrismPeriodicKeyboard3D', '__agPrismOledScreen', '__agPrismGrainAssets', '__agPeriodicAudioFx', '__agPeriodicModelCatalog', '__agPeriodicHostBridge', '__agPeriodicOrchLiveBadge', '__agPeriodicMockHost', '__agPeriodicBentoUi', '__agPeriodicPbrGrainAssets', '__agPeriodicOledScreen', '__agPeriodicKeyboard3D', '__agPeriodicKeyboard3DMath', '__agPeriodicKeyboard3DChassis', '__agPeriodicKeyboard3DTextures', '__agPeriodicPickerDeck']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const SETTINGS_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrismSettingsPanel || globalThis.__agPrismSettingsPanel)?.destroy?.(document); } catch {}
  try {
    const sec = document.getElementById('ag-cs-settings-sec');
    sec?.__agMascotStageApi?.dispose?.();
    sec?.remove?.();
  } catch {}
  try { (window.__agPrismSettingsExtBeta4 || globalThis.__agPrismSettingsExtBeta4)?.dispose?.(document); } catch {}
  try { document.getElementById?.('ag-prism-settings-bridge-css')?.remove?.(); } catch {}
  try { document.getElementById?.('ag-prism-settings-ext-beta4-css')?.remove?.(); } catch {}
  try { document.getElementById?.('ag-prism-local-fonts-list')?.remove?.(); } catch {}
  for (const k of ['__agPrismSettingsPanel', '__agSettingsReady', '__agOpenSettings', '__agToggleSettings', '__agPrismSettingsExtBeta4', '__agPrismI18nExtBeta4', '__agPrismBrandLogoSvg', '__agOctopathStageWebGL', '__agOctopathTavernAtlas', '__agPrismMascotFallbackArt', '__agPrismMascotCastingStage']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const MASCOT_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrismMascotHop || globalThis.__agPrismMascotHop)?.dispose?.(); } catch {}
  try { window.__agDualMascotRig?.dispose?.(); } catch {}
  try { (window.__agPrism || window.__agClaudeStyle)?.sync?.(); } catch {}
  try { document.getElementById?.('ag-prism-mascot-hop-style')?.remove?.(); } catch {}
  try {
    document.querySelectorAll?.('.ag-cs-crab, .ag-cs-dual-stage, .ag-cs-crab-stage, .ag-cs-mascot-stage, .ag-v2-mascot-stage, .ag-v2-habitat-prop, .ag-prism-mascot-hop-layer').forEach((n) => {
      try { n.__agMascotApi?.dispose?.(); } catch {}
      n.remove?.();
    });
  } catch {}
  try { document.querySelectorAll?.('[data-ag-cs-crab-anchor]').forEach((n) => n.removeAttribute?.('data-ag-cs-crab-anchor')); } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-cs-has-crab'); } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-cs-mascot-drag'); } catch {}
  try { delete window.__agDualMascotRig; } catch {}
  try { delete globalThis.__agDualMascotRig; } catch {}
  try { delete window.__agPrismMascotArt; } catch {}
  try { delete globalThis.__agPrismMascotArt; } catch {}
  try { delete window.__agPrismMascotHop; } catch {}
  try { delete globalThis.__agPrismMascotHop; } catch {}
  try { delete window.__agPrismMascotRigCore; } catch {}
  try { delete globalThis.__agPrismMascotRigCore; } catch {}
  return { ok: true, status: 'off' };
})()`;

const SUGGESTER_REMOVE_EXPRESSION = `(() => {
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
  try {
    const slot = document.querySelector?.('[data-testid="prism-suggester-slot"]');
    if (slot) {
      try { slot.__agPrismSgUiHandle?.destroy?.(); } catch {}
      slot.__agPrismSgUiHandle = null;
      while (slot.firstChild) slot.removeChild(slot.firstChild);
    }
  } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-prism-suggester'); } catch {}
  try { delete window.__agPrismSuggester; } catch {}
  try { delete globalThis.__agPrismSuggester; } catch {}
  try { delete window.__agPrismSuggesterFactory; } catch {}
  try { delete globalThis.__agPrismSuggesterFactory; } catch {}
  try { delete window.__agPrismSuggesterSettingsUi; } catch {}
  try { delete globalThis.__agPrismSuggesterSettingsUi; } catch {}
  try { delete window.__prismMountSuggesterUi; } catch {}
  try { delete globalThis.__prismMountSuggesterUi; } catch {}
  try { delete window.__agPrismSuggesterBridge; } catch {}
  try { delete globalThis.__agPrismSuggesterBridge; } catch {}
  try { delete window.__agPrismSuggesterResolve; } catch {}
  try { delete globalThis.__agPrismSuggesterResolve; } catch {}
  return { ok: true, status: 'off' };
})()`;

const HOME_STUDIO_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrism || window.__agClaudeStyle)?.detachHomeStudio?.(); } catch {}
  try { document.getElementById?.('ag-prism-studio-v101-css')?.remove?.(); } catch {}
  try { document.querySelectorAll?.('.ag-cs-home-panel-seat, .ag-cs-home-panel')?.forEach?.((n) => n.remove()); } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-prism-scope'); } catch {}
  try { delete window.__agPrismHomeStudioPanel; } catch {}
  try { delete globalThis.__agPrismHomeStudioPanel; } catch {}
  try { delete window.__agHomeStudioPanel; } catch {}
  try { delete globalThis.__agHomeStudioPanel; } catch {}
  try { delete window.__agPrismHomeStorage; } catch {}
  try { delete globalThis.__agPrismHomeStorage; } catch {}
  try { delete window.__agPrismHomeExpand; } catch {}
  try { delete globalThis.__agPrismHomeExpand; } catch {}
  try { delete window.__agCsUsageCore; } catch {}
  try { delete globalThis.__agCsUsageCore; } catch {}
  return { ok: true, status: 'off' };
})()`;

const TELEMETRY_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrism || window.__agClaudeStyle)?.detachTelemetry?.(); } catch {}
  try { (window.__agCsPulseBridgeInst || globalThis.__agCsPulseBridgeInst)?.destroy?.(); } catch {}
  try { (window.__agPrismTelemetry || globalThis.__agPrismTelemetry)?.destroy?.(); } catch {}
  try { document.querySelectorAll?.('[data-ag-prism-fallback="1"],style[data-pv-static="1"]')?.forEach?.((n) => n.remove()); } catch {}
  try {
    document.querySelectorAll?.('#ag-prism-pulse-bar,[data-ag-prism-pulse-bar],[data-ag-prism-fallback="1"],#ag-pulse-status-bar,[data-ag-pulse-bar="true"]')?.forEach?.((host) => {
      host?.shadowRoot?.querySelectorAll?.('style[data-pv-static="1"]')?.forEach?.((n) => n.remove());
    });
  } catch {}
  try {
    document.querySelectorAll?.('[data-ag-prism-hidden="1"]')?.forEach?.((el) => {
      el.removeAttribute('data-ag-prism-hidden');
      const st = el.style;
      if (st && typeof st.removeProperty === 'function') {
        ['display','position','left','top','width','height','opacity','pointer-events','visibility','overflow'].forEach((p) => st.removeProperty(p));
      }
    });
  } catch {}
  for (const k of ['__agPrismTelemetry','__agVialCore','__agPrismCapsuleSkin','__agCsPulseVialBridge','__agCsPulseBridgeInst','__agPrismMetricsBridge','__agPulseExternalBridge','__agCsPulseCardLayout','__agCsTelemetrySpeedCard','__agPrismRendererRpc','__agPrismLazyQuota','__agPrismMetricsLast','__agPrismMetricsInflight']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  try {
    if (typeof window !== 'undefined' && window && !window.__agPulseDispose) {
      try { window.__agPulseRuntimeBridge?.dispose?.(); } catch {}
      try { delete window.__agPulseRuntimeBridge; delete globalThis.__agPulseRuntimeBridge; } catch {}
      try { delete window.__agPulseRuntimeOwner; delete globalThis.__agPulseRuntimeOwner; } catch {}
    }
  } catch {}
  return { ok: true, status: 'off' };
})()`;

const EFFORT_SLIDER_REMOVE_EXPRESSION = `(() => {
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
  return { ok: true, status: 'off' };
})()`;

const WORKBENCH_ENHANCER_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrism || window.__agClaudeStyle)?.detachHostEnhancer?.(); } catch {}
  try { const sc = window.__agPrismScrollbarClip || globalThis.__agPrismScrollbarClip; sc?.__activeGuard?.destroy?.(); sc?.c?.(document); } catch {}
  try { document.getElementById?.('ag-prism-sidebar-motion-css')?.remove?.(); } catch {}
  try { document.getElementById?.('ag-prism-scroll-guard-css')?.remove?.(); } catch {}
  try { document.querySelectorAll?.('[data-ag-sidebar-motion]')?.forEach?.((n) => n.removeAttribute?.('data-ag-sidebar-motion')); } catch {}
  try {
    document.querySelectorAll?.('.ag-cs-code-fold-btn,.ag-cs-nav-outline-popover,.ag-cs-nav-outline-trigger,.ag-cs-sb-more-wrap,.ag-af-new-out-dot')?.forEach?.((n) => n.remove());
  } catch {}
  for (const k of ['__agPrismHostEnhancer', '__agPrismScrollbarClip', '__agPrismHostStyleIndex', '__agPrismSidebarMotion']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const CONTEXT_MENU_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrismContextMenuTurnBar || globalThis.__agPrismContextMenuTurnBar)?.destroy?.(); } catch {}
  try { (window.__agPrismContextMenu || globalThis.__agPrismContextMenu)?.destroy?.(); } catch {}
  try { document.getElementById?.('ag-prism-ctx-menu-css')?.remove?.(); } catch {}
  try { document.getElementById?.('ag-prism-share-card-css')?.remove?.(); } catch {}
  try { document.querySelectorAll?.('.ag-cs-ctx-menu,.ag-cs-ctx-submenu,.ag-cs-ctx-toast,.ag-prism-share-backdrop,[data-ag-prism-ctx-menu="1"],[data-ag-prism-turn-btn],[data-ag-prism-turn-bar="1"],.ag-prism-turn-bar-menu')?.forEach?.((n) => n.remove()); } catch {}
  try { const p = document.getElementById?.('ag-prism-overlay-portal'); if (p && !p.childElementCount) p.remove?.(); } catch {}
  for (const k of ['__agPrismContextMenu', '__agPrismContextMenuBtw', '__agPrismContextMenuTurnBar', '__agPrismContextMenuZones', '__agPrismContextMenuActions', '__agPrismContextMenuShareCard', '__agPrismContextMenuShare', '__agPrismContextMenuStyles', '__agPrismContextMenuCss', '__agPrismContextMenuStyleId', '__agPrismContextMenuIcons', '__agPrismContextMenuInferIcon', '__agPrismContextMenuI18n']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const PROJECT_PARTITIONS_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrismProjectPartitions || globalThis.__agPrismProjectPartitions)?.destroy?.(); } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-prism-project-partitions'); } catch {}
  try { document.getElementById?.('ag-prism-project-partitions-css')?.remove?.(); } catch {}
  try { document.getElementById?.('ag-prism-part-hide-css')?.remove?.(); } catch {}
  try {
    document.querySelectorAll?.('.ag-prism-partitions-root,.ag-prism-part-add-btn,.ag-prism-part-menu-item,.ag-prism-part-menu-sep,.ag-prism-part-popup,.ag-prism-part-dialog-backdrop')?.forEach?.((n) => n.remove());
  } catch {}
  for (const k of ['__agPrismProjectPartitions', '__agPrismProjectPartitionsFactory', '__agPrismProjectPartitionsUi', '__agPrismProjectPartitionsHost']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const RIPPLE_ENGINE_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrism || window.__agClaudeStyle)?.detachRippleEngine?.(); } catch {}
  try { (window.__agPrismRippleWorker || globalThis.__agPrismRippleWorker)?.disposeAll?.(); } catch {}
  try { document.querySelectorAll?.('.ag-cs-ripple-host, .ag-cs-ripple-layer')?.forEach?.((n) => n.remove()); } catch {}
  for (const k of ['__agPrismRippleEngine', '__agPrismRippleWorker', '__agCsRippleCore', '__agPrismHomeRippleHost']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const CONTEXT_GUARD_REMOVE_EXPRESSION = `(() => {
  try { ((typeof window !== 'undefined' && window.__agPrismContextGuardPending) || globalThis.__agPrismContextGuardPending)?.(); } catch {}
  try { ((typeof window !== 'undefined' && window.__agPrismContextGuard) || globalThis.__agPrismContextGuard)?.destroy?.(); } catch {}
  try { document.getElementById?.('ag-prism-context-guard-cd-css')?.remove?.(); } catch {}
  try { document.documentElement?.removeAttribute?.('data-cg-reduced'); } catch {}
  try { document.querySelectorAll?.('[data-ag-prism-cg-owned="1"],[data-testid="ag-prism-context-guard-countdown"]')?.forEach?.((n) => n.remove?.()); } catch {}
  try {
    const hosts = new Set();
    const pb = document.getElementById?.('ag-prism-pulse-bar');
    if (pb) hosts.add(pb);
    ['#ag-prism-pulse-bar', '[data-ag-prism-pulse-bar]', '#ag-pulse-status-bar', '[data-ag-pulse-bar="true"]'].forEach((sel) => {
      try { document.querySelectorAll?.(sel)?.forEach?.((h) => { if (h) hosts.add(h); }); } catch {}
    });
    hosts.forEach((h) => { try { h?.shadowRoot?.querySelectorAll?.('[data-ag-prism-cg-owned="1"]')?.forEach?.((n) => n.remove?.()); } catch {} });
  } catch {}
  try { if (typeof window !== 'undefined' && window.__agSessionGuardOwner === 'agy-prism-studio') delete window.__agSessionGuardOwner; } catch {}
  try { if (globalThis.__agSessionGuardOwner === 'agy-prism-studio') delete globalThis.__agSessionGuardOwner; } catch {}
  for (const k of ['__agPrismContextGuard', '__agPrismContextGuardFactory', '__agPrismContextGuardShield', '__agPrismContextGuardI18n', '__agPrismContextGuardPending']) {
    try { if (typeof window !== 'undefined') delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const COMPOSER_DRAFTS_REMOVE_EXPRESSION = `(() => {
  try { ((typeof window !== 'undefined' && window.__agPrismComposerDraftsPending) || globalThis.__agPrismComposerDraftsPending)?.(); } catch {}
  try { ((typeof window !== 'undefined' && window.__agPrismComposerDrafts) || globalThis.__agPrismComposerDrafts)?.destroy?.(); } catch {}
  try { ((typeof window !== 'undefined' && window.__agPrismComposerDraftsBridge) || globalThis.__agPrismComposerDraftsBridge)?.dispose?.(); } catch {}
  for (const k of ['__agPrismComposerDrafts', '__agPrismComposerDraftsFactory', '__agPrismComposerDraftsDom', '__agPrismComposerDraftsBridge', '__agPrismComposerDraftsResolve', '__agPrismComposerDraftsPending']) {
    try { if (typeof window !== 'undefined') delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const HOST_PERF_REMOVE_EXPRESSION = `(() => {
  try { window.__agPrismHostPerfPending?.(); } catch {}
  try { globalThis.__agPrismHostPerfPending?.(); } catch {}
  try { window.__agPrismHostPerf?.destroy?.(); } catch {}
  try { globalThis.__agPrismHostPerf?.destroy?.(); } catch {}
  try { window.__agPrismHostMediaReclaim?.destroy?.(); } catch {}
  try { globalThis.__agPrismHostMediaReclaim?.destroy?.(); } catch {}
  try { document.getElementById?.('ag-prism-host-perf-css')?.remove?.(); } catch {}
  try {
    const r = document.documentElement;
    ['data-ag-cs-host-perf', 'data-ag-host-perf', 'data-ag-hp-streaming', 'data-ag-hp-blur', 'data-ag-hp-hidden'].forEach((a) => r?.removeAttribute?.(a));
    document.querySelectorAll?.('[data-ag-hp-offscreen],[data-ag-hp-hist],[data-ag-hp-streaming],[data-ag-hp-media-offloaded]')?.forEach?.((n) => {
      ['data-ag-hp-offscreen', 'data-ag-hp-hist', 'data-ag-hp-streaming', 'data-ag-hp-media-offloaded'].forEach((a) => n?.removeAttribute?.(a));
    });
  } catch {}
  for (const k of ['__agPrismHostPerf', '__agPrismHostPerfFactory', '__agPrismHostPerfPending', '__agPrismHostMediaReclaim', '__agPrismHostMediaReclaimFactory']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const PRISM_DOCK_REMOVE_EXPRESSION = `(() => {
  try { (window.__agPrismDock || globalThis.__agPrismDock)?.destroy?.(); } catch {}
  try { (window.__agPrismDockBridge || globalThis.__agPrismDockBridge)?.dispose?.(); } catch {}
  try { document.getElementById?.('ag-prism-dock-trigger-css')?.remove?.(); } catch {}
  try { document.querySelectorAll?.('[data-testid="ag-prism-dock-host"],[data-testid="ag-prism-dock-trigger"]')?.forEach?.((n) => n.remove()); } catch {}
  try {
    const de = document.documentElement;
    if (de) {
      de.removeAttribute?.('data-ag-dock-sheet-yield');
      de.removeAttribute?.('data-ag-dock-right-slot-yield');
      de.style?.removeProperty?.('--ag-dock-user-width');
    }
  } catch {}
  for (const k of ['__agPrismDock', '__agPrismDockHostTrigger', '__agPrismDockBridges', '__agPrismDockStore', '__agPrismDockUiKit', '__agPrismDockSpecimen', '__agPrismDockI18n', '__agPrismDockModules', '__agPrismDockReopenState', '__agPrismDockCssText', '__agPrismDockCodeHash', '__agPrismDockMountGen', '__agPrismDockBridge', '__agPrismDockResolve', '__agStarTavernPanel', '__agStarTavernStage', '__agStarTavernStageHash']) {
    try { delete window[k]; } catch {}
    try { delete globalThis[k]; } catch {}
  }
  return { ok: true, status: 'off' };
})()`;

const CHANNEL_TEARDOWN_MAP = Object.freeze({
  omni: OMNI_REMOVE_EXPRESSION,
  sidebar: SIDEBAR_REMOVE_EXPRESSION,
  inlineDiff: INLINE_DIFF_REMOVE_EXPRESSION,
  wallpaper: WALLPAPER_REMOVE_EXPRESSION,
  periodicPicker: PERIODIC_PICKER_REMOVE_EXPRESSION,
  settings: SETTINGS_REMOVE_EXPRESSION,
  mascot: MASCOT_REMOVE_EXPRESSION,
  suggester: SUGGESTER_REMOVE_EXPRESSION,
  homeStudio: HOME_STUDIO_REMOVE_EXPRESSION,
  rippleEngine: RIPPLE_ENGINE_REMOVE_EXPRESSION,
  telemetry: TELEMETRY_REMOVE_EXPRESSION,
  effortSlider: EFFORT_SLIDER_REMOVE_EXPRESSION,
  workbenchEnhancer: WORKBENCH_ENHANCER_REMOVE_EXPRESSION,
  contextMenu: CONTEXT_MENU_REMOVE_EXPRESSION,
  projectPartitions: PROJECT_PARTITIONS_REMOVE_EXPRESSION,
  prismDock: PRISM_DOCK_REMOVE_EXPRESSION,
  contextGuard: CONTEXT_GUARD_REMOVE_EXPRESSION,
  composerDrafts: COMPOSER_DRAFTS_REMOVE_EXPRESSION,
  hostPerf: HOST_PERF_REMOVE_EXPRESSION,
});

module.exports = {
  OMNI_REMOVE_EXPRESSION,
  SIDEBAR_REMOVE_EXPRESSION,
  INLINE_DIFF_REMOVE_EXPRESSION,
  WALLPAPER_REMOVE_EXPRESSION,
  PERIODIC_PICKER_REMOVE_EXPRESSION,
  SETTINGS_REMOVE_EXPRESSION,
  MASCOT_REMOVE_EXPRESSION,
  SUGGESTER_REMOVE_EXPRESSION,
  HOME_STUDIO_REMOVE_EXPRESSION,
  RIPPLE_ENGINE_REMOVE_EXPRESSION,
  TELEMETRY_REMOVE_EXPRESSION,
  EFFORT_SLIDER_REMOVE_EXPRESSION,
  WORKBENCH_ENHANCER_REMOVE_EXPRESSION,
  CONTEXT_MENU_REMOVE_EXPRESSION,
  PROJECT_PARTITIONS_REMOVE_EXPRESSION,
  PRISM_DOCK_REMOVE_EXPRESSION,
  CONTEXT_GUARD_REMOVE_EXPRESSION,
  COMPOSER_DRAFTS_REMOVE_EXPRESSION,
  HOST_PERF_REMOVE_EXPRESSION,
  CHANNEL_TEARDOWN_MAP,
};
