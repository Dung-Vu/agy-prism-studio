// Antigravity host UI resilient selector contract registry (L0 pure-data & read-only evaluator, 0 side effects, 0 deps)
'use strict';

const CONTRACT_TIERS = Object.freeze({ CRITICAL: 'critical', MAJOR: 'major', OPTIONAL: 'optional' });
const PROBE_STATUSES = Object.freeze({ OK: 'OK', FALLBACK_ONLY: 'FALLBACK_ONLY', BROKEN_CRITICAL: 'BROKEN_CRITICAL' });

const mkContract = (id, tier, scope, sinceHostVersion, affectedModules, primary, fallback, structural, deferOn) =>
  Object.freeze({
    id,
    tier,
    scope,
    sinceHostVersion,
    ...(deferOn && { deferOn }),
    affectedModules: Object.freeze(affectedModules),
    primary: Object.freeze({ selector: primary[0], description: primary[1] }),
    fallback: Object.freeze({ selector: fallback[0], description: fallback[1] }),
    structural: Object.freeze({ selector: structural[0], description: structural[1], fragile: true }),
  });

// 13 core host UI contracts: primary (stable data-testid/role) -> fallback (.agy-*) -> structural (fragile: true)
const HOST_SELECTOR_CONTRACTS = Object.freeze([
  mkContract(
    'sidebarSplit', 'critical', 'shell', '2.33.0',
    ['style.css', 'ui-runtime.js', 'host-workbench-enhancer.js'],
    ['[data-testid="sidebar-split"]', 'Primary sidebar split container testid anchor'],
    ['[data-testid="conversation-list-sidebar"], .agy-shell [data-testid="sidebar-sash"]', 'Conversation list sidebar or split sash semantic anchor'],
    ['.agy-shell aside, .agy-shell nav', 'Sidebar structural tag fallback']
  ),
  mkContract(
    'hoverCardPortal', 'optional', 'overlay', '2.34.0',
    ['style.css', 'ui-runtime.js'],
    ['[data-hover-card-popup], [data-radix-popper-content-wrapper], [data-testid="hover-card-content"]', 'Base UI HoverCard popup or Radix popper portal content node'],
    ['.agy-overlay[role="tooltip"], .agy-popover', 'Host semantic overlay class'],
    ['body > div[style*="translate"]', 'Top-level translated overlay structural fallback']
  ),
  mkContract(
    'modelSelectorTrigger', 'critical', 'conversation', '2.33.0',
    ['ui-runtime.js', 'vendor/periodic-picker/periodic-picker.js', 'vendor/effort-slider/slider-coexist.js'],
    ['[data-testid="model-selector-trigger"]', 'Model selector trigger button stable anchor'],
    ['button[aria-haspopup="listbox"][aria-label*="model" i], .agy-model-trigger', 'Model trigger ARIA/semantic class fallback'],
    ['.agy-composer-footer button[aria-expanded], [data-testid="composer-footer"] button[aria-expanded]', 'Composer footer expandable button structural fallback']
  ),
  mkContract(
    'modelSelectorPanel', 'optional', 'overlay', '2.33.0',
    ['style.css', 'ui-runtime.js', 'vendor/periodic-picker/periodic-picker.js'],
    ['[data-testid="model-selector-panel"]', 'Model selector overlay panel stable anchor (v2.38+ Base UI Portal cascading menu)'],
    ['[role="listbox"][aria-label*="model" i], .agy-fastpick', 'Model listbox role or fast-pick semantic class'],
    ['[data-base-ui-portal] [role="menu"], [data-radix-popper-content-wrapper] [role="menu"]', 'Base UI / Radix popup menu structural fallback']
  ),
  mkContract(
    'composerFooter', 'major', 'conversation', '2.33.0',
    ['style.css', 'ui-runtime.js', 'vendor/effort-slider/slider-coexist.js'],
    ['.agy-composer-footer', 'Composer footer action bar stable anchor (v2.37+ semantic class .agy-composer-footer)'],
    ['[data-testid="input-box-bottom-toolbar"], [data-testid="agent-input-box"] footer, [data-testid="composer-footer"], [data-testid="agent-input-footer"]', 'Input box bottom toolbar, footer child, and retired v2.35/v2.36 testid semantic fallback'],
    ['[data-testid="agent-input-box"] > div:last-child', 'Input box trailing child container structural fallback']
  ),
  mkContract(
    'composerEditor', 'critical', 'conversation', '2.33.0',
    ['style.css', 'ui-runtime.js', 'smooth-caret.js', 'vendor/prompt-suggester/suggester-client.js'],
    ['[data-testid="agent-input-box"], [data-testid="composer-editor"]', 'Chat composer core container anchor'],
    ['.agy-composer [contenteditable="true"], .ProseMirror[contenteditable="true"]', 'Rich-text contenteditable semantic class'],
    ['div[role="textbox"][contenteditable="true"]', 'Generic textbox contenteditable structural fallback']
  ),
  mkContract(
    'conversationView', 'critical', 'conversation', '2.33.0',
    ['style.css', 'ui-runtime.js', 'stream-choreography.js', 'conv-aura.js', 'context-menu-btw.js'],
    ['[data-testid="conversation-view"], [data-cascade-id]', 'Main conversation stream container or cascade anchor'],
    ['.agy-conversation, [data-testid="chat-panel"]', 'Conversation stream semantic class'],
    ['main [data-testid*="conversation"]', 'Main content fuzzy conversation testid fallback']
  ),
  mkContract(
    'autoscrollViewport', 'major', 'conversation', '2.34.0',
    ['style.css', 'ui-runtime.js', 'host-workbench-enhancer.js'],
    ['[data-testid="autoscroll-viewport"], [data-ag-autoscroll="true"]', 'Conversation autoscroll viewport stable anchor'],
    ['.agy-scroll-viewport, [data-testid="conversation-view"] [data-radix-scroll-area-viewport]', 'Radix scroll viewport or semantic class'],
    ['[data-testid="conversation-view"] .overflow-y-auto', 'Tailwind vertical-scroll structural fallback']
  ),
  mkContract(
    'overviewPanelHost', 'major', 'conversation', '2.34.0',
    ['style.css', 'ui-runtime.js', 'vendor/omni-viewer/omni-client.js'],
    ['[data-testid="overview-panel-host"], [data-testid="overview-panel"]', 'Right overview / auxiliary host panel anchor'],
    ['[data-testid="aux-pane-split"], [data-testid="overview-panel-host-sibling"]', 'Auxiliary pane split or sibling container anchor'],
    ['.agy-shell aside:last-of-type', 'Shell trailing aside structural fallback'],
    '.agy-home' // 2.43 keeps aux-pane-split mounted on home without an overview panel.
  ),
  mkContract(
    'chatBackdropChain', 'critical', 'shell', '2.33.0',
    ['style.css', 'ui-runtime.js', 'home-ripple-host.js', 'conv-aura.js'],
    ['.agy-shell, [data-testid="chat-backdrop-root"]', 'Outermost host backdrop chain root shell'],
    ['body.theme-standalone, body.monaco-workbench', 'Standalone/Workbench root theme host class'],
    ['.agy-layout-vars', 'Layout variables carrier structural fallback']
  ),
  mkContract(
    'stepPlan', 'optional', 'overlay', '2.34.0',
    ['style.css', 'ui-runtime.js'],
    ['[data-testid="step-plan-chip"], [data-testid="thinking-collapsible-trigger"], [data-testid="tool-group-collapsible"], [data-testid="worked-for-collapsible"]', 'Task plan / thought step & collapsible tool card stable anchor (v2.37+ mainline)'],
    ['[data-testid="step-plan"], [data-testid="agent-plan-card"], [data-testid*="thought"], [data-testid*="plan-step"]', 'Retired v2.35/v2.36 testid and thought/step fuzzy attribute semantic fallback'],
    ['[data-testid="conversation-view"] details', 'Collapsible details tag structural fallback']
  ),
  mkContract(
    'sideQuestionButton', 'optional', 'overlay', '2.35.0',
    ['context-menu-btw.js', 'ui-runtime.js'],
    ['[data-testid="side-question-toolbar-button"]', 'Side question (/btw) native trigger button anchor (v2.38+ shown on demand during active runs/side-questions)'],
    ['[data-testid="side-question-button"], [data-testid="btw-button"], button[aria-label*="side question" i]:not([data-testid="model-selector-trigger"]), button[aria-label*="/btw" i]:not([data-testid="model-selector-trigger"])', 'Retired v2.35/v2.36 testid and side question ARIA label semantic fallback (excludes v2.41+ model-selector-trigger aria-label mentioning /btw)'],
    ['.agy-composer-footer button[title*="btw" i], [data-testid="composer-footer"] button[title*="btw" i]', 'Footer fuzzy title structural fallback']
  ),
  mkContract(
    'mainContentBody', 'critical', 'shell', '2.33.0',
    ['style.css', 'ui-runtime.js', 'home-studio-panel.js', 'host-workbench-enhancer.js'],
    ['[data-testid="main-content-body"], [data-testid="pane-titlebar-toolbar"]', 'Main workspace content body and titlebar anchor'],
    ['.agy-shell main, .agy-home, .agy-shell .surface-glass', 'Main content semantic tag or home/glass surface'],
    ['.agy-shell > div', 'Shell direct child container structural fallback']
  ),
]);

function safeQueryAll(doc, selector) {
  if (!doc || typeof doc.querySelectorAll !== 'function' || !selector) return [];
  try {
    const list = doc.querySelectorAll(selector);
    return list ? Array.from(list) : [];
  } catch { return []; }
}

function inspectMatchGeometry(nodes) {
  let visibleCount = 0;
  let sampleRect = null;
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (!el || typeof el.getBoundingClientRect !== 'function') continue;
    try {
      const r = el.getBoundingClientRect();
      if (!r || typeof r.width !== 'number' || typeof r.height !== 'number') continue;
      if (r.width > 0 && r.height > 0) {
        visibleCount += 1;
        if (!sampleRect) {
          sampleRect = { x: Math.round(r.x || r.left || 0), y: Math.round(r.y || r.top || 0), width: Math.round(r.width), height: Math.round(r.height) };
        }
      }
    } catch {}
  }
  return { visibleCount, sampleRect };
}

// Pure read-only evaluator: calls querySelectorAll and optional getBoundingClientRect only (0 DOM writes, 0 clicks, 0 side effects)
function evaluateSelectorsInDoc(doc, opts = {}) {
  const contracts = Array.isArray(opts.contracts) ? opts.contracts : HOST_SELECTOR_CONTRACTS;
  const snapshotShellOnly = opts.snapshotShellOnly === true;
  const results = [];
  let primary = 0, fallback = 0, structural = 0, missing = 0, deferred = 0, brokenCritical = 0, degradedCore = 0;

  for (let i = 0; i < contracts.length; i++) {
    const c = contracts[i];
    const pNodes = safeQueryAll(doc, c.primary?.selector);
    const defer = !pNodes.length && c.deferOn && safeQueryAll(doc, c.deferOn).length;
    const fNodes = pNodes.length || defer ? [] : safeQueryAll(doc, c.fallback?.selector);
    const sNodes = pNodes.length || defer || fNodes.length ? [] : safeQueryAll(doc, c.structural?.selector);

    let matchedLayer = 'none', matchedNodes = [], status = 'MISSING', fragile = false, matchedSelector = '';
    if (pNodes.length > 0) {
      matchedLayer = 'primary'; matchedNodes = pNodes; status = 'OK'; matchedSelector = c.primary.selector; primary += 1;
    } else if (fNodes.length > 0) {
      matchedLayer = 'fallback'; matchedNodes = fNodes; status = 'FALLBACK_ONLY'; matchedSelector = c.fallback.selector; fallback += 1;
      if (c.tier === 'critical' || c.tier === 'major') degradedCore += 1;
    } else if (sNodes.length > 0) {
      matchedLayer = 'structural'; matchedNodes = sNodes; status = 'FALLBACK_ONLY'; fragile = c.structural?.fragile !== false;
      matchedSelector = c.structural.selector; structural += 1;
      if (c.tier === 'critical' || c.tier === 'major') degradedCore += 1;
    } else if (defer || (snapshotShellOnly && c.scope !== 'shell')) {
      status = 'DEFERRED_DYNAMIC'; deferred += 1;
    } else {
      status = c.tier === 'critical' ? 'BROKEN_CRITICAL' : 'MISSING'; missing += 1;
      if (c.tier === 'critical') brokenCritical += 1;
    }

    const geom = inspectMatchGeometry(matchedNodes);
    results.push({
      id: c.id, tier: c.tier, scope: c.scope || 'shell', status, matchedLayer, fragile,
      count: matchedNodes.length, visibleCount: geom.visibleCount, sampleRect: geom.sampleRect,
      sinceHostVersion: c.sinceHostVersion,
      affectedModules: Array.isArray(c.affectedModules) ? [...c.affectedModules] : [],
      matchedSelector,
    });
  }

  const overallStatus =
    brokenCritical > 0 ? PROBE_STATUSES.BROKEN_CRITICAL : degradedCore > 0 ? PROBE_STATUSES.FALLBACK_ONLY : PROBE_STATUSES.OK;

  return {
    overallStatus,
    mode: snapshotShellOnly ? 'shell-snapshot' : 'strict',
    total: contracts.length,
    counts: { primary, fallback, structural, missing, deferred, brokenCritical },
    results,
  };
}

// Build read-only CDP Runtime.evaluate probe expression for a live Antigravity main window (0 clicks, 0 writes, 0 side effects)
function buildLiveProbeExpression(contracts = HOST_SELECTOR_CONTRACTS, opts = {}) {
  const payload = JSON.stringify(
    contracts.map((c) => ({
      id: c.id, tier: c.tier, scope: c.scope || 'shell', sinceHostVersion: c.sinceHostVersion,
      affectedModules: c.affectedModules, primary: c.primary.selector, fallback: c.fallback.selector,
      deferOn: c.deferOn, structural: c.structural.selector, structuralFragile: c.structural.fragile !== false,
    }))
  );
  const shellOnlyFlag = opts.snapshotShellOnly === true ? 'true' : 'false';
  return `(() => {
  const contracts = ${payload}, shellOnly = ${shellOnlyFlag};
  const qsa = (sel) => { try { return sel ? Array.from(document.querySelectorAll(sel)) : []; } catch { return []; } };
  const geom = (nodes) => {
    let visibleCount = 0, sampleRect = null;
    for (let i = 0; i < nodes.length; i++) {
      try {
        const r = nodes[i].getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0) {
          visibleCount += 1;
          if (!sampleRect) sampleRect = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
        }
      } catch {}
    }
    return { visibleCount, sampleRect };
  };
  let primary = 0, fallback = 0, structural = 0, missing = 0, deferred = 0, brokenCritical = 0, degradedCore = 0;
  const results = contracts.map((c) => {
    const p = qsa(c.primary), defer = !p.length && c.deferOn && qsa(c.deferOn).length;
    const f = p.length || defer ? [] : qsa(c.fallback), s = p.length || defer || f.length ? [] : qsa(c.structural);
    let matchedLayer = 'none', nodes = [], status = 'MISSING', fragile = false, matchedSelector = '';
    if (p.length) { matchedLayer = 'primary'; nodes = p; status = 'OK'; matchedSelector = c.primary; primary += 1; }
    else if (f.length) { matchedLayer = 'fallback'; nodes = f; status = 'FALLBACK_ONLY'; matchedSelector = c.fallback; fallback += 1; if (c.tier === 'critical' || c.tier === 'major') degradedCore += 1; }
    else if (s.length) { matchedLayer = 'structural'; nodes = s; status = 'FALLBACK_ONLY'; fragile = c.structuralFragile; matchedSelector = c.structural; structural += 1; if (c.tier === 'critical' || c.tier === 'major') degradedCore += 1; }
    else if (defer || (shellOnly && c.scope !== 'shell')) { status = 'DEFERRED_DYNAMIC'; deferred += 1; }
    else { status = c.tier === 'critical' ? 'BROKEN_CRITICAL' : 'MISSING'; missing += 1; if (c.tier === 'critical') brokenCritical += 1; }
    const g = geom(nodes);
    return { id: c.id, tier: c.tier, scope: c.scope, status, matchedLayer, fragile, count: nodes.length, visibleCount: g.visibleCount, sampleRect: g.sampleRect, sinceHostVersion: c.sinceHostVersion, affectedModules: c.affectedModules, matchedSelector };
  });
  const overallStatus = brokenCritical > 0 ? 'BROKEN_CRITICAL' : (degradedCore > 0 ? 'FALLBACK_ONLY' : 'OK');
  return {
    overallStatus, mode: shellOnly ? 'shell-snapshot' : 'live', total: contracts.length,
    counts: { primary, fallback, structural, missing, deferred, brokenCritical },
    host: {
      title: String(document.title || ''), protocol: String(location && location.protocol || ''),
      userAgent: typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '',
      prismVersion: document.documentElement ? String(document.documentElement.getAttribute('data-ag-prism') || '') : '',
    },
    results,
  };
})()`;
}

// Cross-module interaction, titlebar, aux/subagent & v2.37-v2.39 selector contract (@host-compat)
const HOST_INTERACTION_SELECTORS = Object.freeze({
  takeoverCard: '[data-testid="interaction-takeover-card"]',
  takeoverFrame: '.agy-takeover-frame',
  sideQuestionPanel: '[data-testid="side-question-panel"]',
  takeoverSurface: '[data-testid="interaction-takeover-card"], .agy-takeover-frame, [data-testid="side-question-panel"]',
  subagentConversation: '[data-testid="subagent-tab-conversation"]',
  sideQuestionTabConversation: '[data-testid="side-question-tab-conversation"]',
  sideQuestionTabContent: '[data-testid="side-question-tab-content"]',
  sideQuestionConversation: '[data-testid="side-question-tab-conversation"], [data-testid="side-question-conversation"]',
  scrollToBottomButton: '.agy-scroll-bottom',
  autoscrollOverlayHost: '[data-autoscroll-overlay-host]',
  auxPaneSplit: '[data-testid="aux-pane-split"]',
  // Antigravity v2.37+ titlebar, main pane, aux/subagent & split pane anchors
  titleMenuBar: '[data-testid="title-menu-bar"]',
  titlebarShellCanvas: '.agy-shell>div.shrink-0.flex>[class*="shell-canvas"], .agy-inset-shell>div.shrink-0.flex>[class*="shell-canvas"]',
  legacyWindowControlsReserve: '[data-testid="legacy-window-controls-reserve"]',
  mainContentHeader: '[data-main-content-header="true"]',
  mainContentBody: '[data-main-content-body="true"]',
  overviewPanelHostGutter: '[data-testid="overview-panel-host-gutter"]',
  auxPaneLast: '[data-testid="aux-pane-split"]>div:last-child',
  sidePanelBody: '[data-side-panel-body]',
  sidePanelStrip: '[data-side-panel-strip]',
  sidePanelFocusScope: '[data-side-panel-focus-scope="true"]',
  sidePanelMaximized: '[data-side-panel-maximized]',
  subagentTabContent: '[data-testid="subagent-tab-content"]',
  subagentTabSidebar: '[data-testid="subagent-tab-sidebar"]',
  subagentTabComposer: '[data-testid="subagent-tab-composer"]',
  subagentSurface: '[data-testid="subagent-tab-content"], [data-testid="subagent-tab-conversation"], [data-testid="subagent-tab-sidebar"], [data-testid="subagent-tab-composer"]',
  splitPanes: '[data-split-panes]',
  tilingPane: '[data-split-panes] [data-tiling-pane]',
  // Base UI portals, sticky sidebar, overlays & permissions anchors
  baseUiPortal: '[data-base-ui-portal]',
  hoverCardPopup: '[data-hover-card-popup]',
  sidebarConversationList: '[data-testid="conversation-list-sidebar"]',
  sidebarStickySection: '[data-testid="conversation-list-sidebar"] [data-sidebar-section-drop-id][style*="sticky"]',
  projectHeader: 'button[data-testid="project-header"]',
  projectHeaderMachine: '[data-testid="project-header-machine"]',
  modelOverlay: '.agy-overlay[data-ag-cs-model-overlay="1"]',
  modelSubmenu: '[data-ag-cs-model-submenu="1"]',
  modelSelectorTrigger: '[data-testid="model-selector-trigger"]',
  composerAttachButton: '.agy-composer-footer>div:nth-child(1)>button[aria-haspopup="menu"]',
  triggerEffortLabel: '[data-ces-part="trigger-effort"]',
  orchestratorEffortBar: '[data-testid="orchestrator-effort-bar"]',
  userMessageBubble: '[data-testid="user-message-bubble"], .agy-user-bubble',
  permissionsSelectorTrigger: '[data-testid="permissions-selector-trigger"]',
  permissionsMenu: '[data-testid="permissions-menu"]',
  permissionsPresetOption: '[data-testid^="permissions-preset-option-"]',
  permissionsGlobalSettingsOption: '[data-testid="permissions-use-global-settings"], [data-testid="permissions-global-settings-option"]',
  rightClusterFade: '[data-testid="pane-titlebar-toolbar"] > div[aria-hidden="true"].right-full, [data-testid="right-cluster-fade"]',
  agySheet: '.agy-sheet',
  browserHoleActive: '[data-browser-hole]:not([data-browser-hole="false"])',
  statusLoadingSpinner: '[data-testid="status-loading-spinner"], [data-testid="status-task-running"]',
  inputCancelButton: '[data-testid="input-cancel-button"]',
  // Antigravity v2.38-v2.39 native model icon, cascading effort rows, custom window controls & holiday snow/frost
  modelSelectorIcon: '[data-testid="model-selector-icon"]',
  modelSelectorEffortGroupRow: '[data-testid="model-selector-effort-group-row"]',
  modelSelectorEffortHeader: '[data-testid="model-selector-effort-header"]',
  customWindowControls: '[data-testid="custom-window-controls"]',
  holidaySnowOverlay: '[data-testid="holiday-snow-overlay"]',
  holidaySnowRidgeHit: '[data-testid="holiday-snow-ridge-hit"]',
  holidayFrostOverlay: '[data-testid="holiday-frost-overlay"]',
  holidayFrostDismissButton: '[data-testid="holiday-frost-dismiss-button"]',
  conversationNavigator: '[data-testid="conversation-navigator"]',
  voiceLivePill: '[data-testid="voice-live-pill"]',
});

module.exports = {
  CONTRACT_TIERS,
  PROBE_STATUSES,
  HOST_SELECTOR_CONTRACTS,
  HOST_INTERACTION_SELECTORS,
  evaluateSelectorsInDoc,
  buildLiveProbeExpression,
};
