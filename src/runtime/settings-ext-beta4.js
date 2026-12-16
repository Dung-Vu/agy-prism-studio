// Beta.4 settings panel extension (performance mode, hostPerf, ignore OS reduced-motion, home glow, footer quota, project partitions, context guard, compact threshold & composer drafts)
// Strictly 0 HTML-sink writes; mounted on demand in Ch9 settings panel without growing legacy ratcheted files
(function (root, factory) {
  const api = factory(root);
  if (root) root.__agPrismSettingsExtBeta4 = api;
  if (typeof window !== 'undefined' && window && window !== root) {
    window.__agPrismSettingsExtBeta4 = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (G) {
  'use strict';

  const PERF_MODES = Object.freeze(['performance', 'balanced', 'quality']);
  const PERF_MODE_OPT_KEYS = Object.freeze({
    performance: 'optPerfPerformance',
    balanced: 'optPerfBalanced',
    quality: 'optPerfQuality',
  });
  const QUOTA_MODES = Object.freeze(['compact', 'both']);
  const QUOTA_MODE_OPT_KEYS = Object.freeze({
    compact: 'optQuotaCompact',
    both: 'optQuotaBoth',
  });
  const COMPACT_THRESHOLDS = Object.freeze(['off', '75', '80', '85', '90']);

  const sa = (el, k, v = '') => el && el.setAttribute && el.setAttribute(k, String(v));
  const ga = (el, k) => (el && el.getAttribute ? el.getAttribute(k) : null);
  const ra = (el, k) => el && el.removeAttribute && el.removeAttribute(k);
  const qs = (el, s) => (el && el.querySelector ? el.querySelector(s) : null);
  const mk = (doc, tag, cls, txt) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (txt !== undefined && txt !== null) el.textContent = String(txt);
    return el;
  };

  function getExtStrings(lang, baseUi) {
    const mod = G.__agPrismI18nExtBeta4 || (typeof window !== 'undefined' ? window.__agPrismI18nExtBeta4 : null);
    if (mod && typeof mod.mergeIntoUiStrings === 'function') {
      return mod.mergeIntoUiStrings(baseUi, lang);
    }
    return Object.assign({}, baseUi || {});
  }

  function readLiveCfg(ctx, key, fallback) {
    try {
      if (typeof ctx.effVal === 'function') {
        const v = ctx.effVal(key, ctx.lang);
        if (v !== undefined && v !== null) return v;
      }
    } catch {}
    try {
      const st = (ctx.win || G).__agPrism?.getState?.();
      if (st && st.cfg && Object.prototype.hasOwnProperty.call(st.cfg, key)) {
        return st.cfg[key];
      }
    } catch {}
    return fallback;
  }

  function normPerfMode(raw) {
    const bus = G.__agPrismDomBus || (typeof window !== 'undefined' ? window.__agPrismDomBus : null);
    if (bus && typeof bus.normalizePerformanceMode === 'function') return bus.normalizePerformanceMode(raw);
    const low = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (low === 'performance' || low === 'eco') return 'performance';
    if (low === 'quality') return 'quality';
    return 'balanced';
  }

  function applyPerfMode(win, doc, val) {
    const bus = (win && win.__agPrismDomBus) || G.__agPrismDomBus;
    if (bus && typeof bus.applyPerformanceMode === 'function') {
      bus.applyPerformanceMode(val, doc, win);
    } else if (doc && doc.documentElement) {
      try { if (doc.documentElement.dataset) doc.documentElement.dataset.agCsPerfMode = val; } catch {}
      sa(doc.documentElement, 'data-ag-cs-perf-mode', val);
    }
  }

  function applyIgnoreRm(win, doc, val) {
    const applyFn = (win && win.__agPrismApplyIgnoreReducedMotion) || G.__agPrismApplyIgnoreReducedMotion;
    if (typeof applyFn === 'function') applyFn(val, doc, win);
  }

  function applyTelQuota(win, doc, val) {
    if (doc && doc.documentElement) sa(doc.documentElement, 'data-ag-cs-telemetry-quota', val);
    const tel = (win && win.__agPrismTelemetry) || G.__agPrismTelemetry;
    if (tel && typeof tel.sync === 'function') {
      let curCfg = {};
      try { curCfg = (win || G).__agPrism?.getState?.()?.cfg || {}; } catch {}
      try { tel.sync(Object.assign({}, curCfg, { telemetryQuotaMode: val })); } catch {}
    }
  }

  const SEG_BTN_CLS = 'ag-cs-seg-btn data-[pressed]:bg-secondary data-[pressed]:text-foreground';

  function createExtRowShell(doc, key, anchorRow, before, ctrlEl) {
    const row = mk(doc, 'div');
    sa(row, 'data-ag-cs-row', key);
    sa(row, 'data-ag-cs-ext-owned', '1');
    const inner = mk(doc, 'div', 'py-2');
    const textCol = mk(doc, 'div', 'flex-1');
    const titleLine = mk(doc, 'div', 'ag-cs-settings-title-line');
    const tSpan = mk(doc, 'span'); sa(tSpan, 'data-k', 't');
    const dSpan = mk(doc, 'span', 'whitespace-pre-wrap'); sa(dSpan, 'data-k', 'd');
    titleLine.appendChild(tSpan); textCol.appendChild(titleLine); textCol.appendChild(dSpan);
    const ctrlWrap = mk(doc, 'div', 'shrink-0');
    ctrlWrap.appendChild(ctrlEl);
    inner.appendChild(textCol); inner.appendChild(ctrlWrap); row.appendChild(inner);
    const parent = anchorRow.parentElement;
    const refNode = before ? anchorRow : anchorRow.nextSibling;
    if (refNode && typeof parent.insertBefore === 'function') parent.insertBefore(row, refNode);
    else parent.appendChild(row);
    return row;
  }

  function ensurePerformanceModeRow(rootEl, doc, ctx) {
    let row = qs(rootEl, '[data-ag-cs-row="performanceMode"]');
    if (row) return row;
    const motionRow = qs(rootEl, '[data-ag-cs-row="motionLevel"]');
    if (!motionRow || !motionRow.parentElement) return null;
    const grp = mk(doc, 'div', 'ag-cs-seg-group');
    sa(grp, 'role', 'group');
    row = createExtRowShell(doc, 'performanceMode', motionRow, true, grp);
    for (let i = 0; i < PERF_MODES.length; i++) {
      const val = PERF_MODES[i];
      const btn = mk(doc, 'button', SEG_BTN_CLS);
      btn.type = 'button'; sa(btn, 'type', 'button');
      sa(btn, 'data-ag-cs-ext-key', 'performanceMode');
      sa(btn, 'data-ag-cs-ext-val', JSON.stringify(val));
      sa(btn, 'data-ag-cs-ext-perf', val);
      btn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        applyPerfMode(ctx.win, doc, val);
        if (typeof ctx.saveSetting === 'function') ctx.saveSetting('performanceMode', val);
        if (typeof row.__extResync === 'function') row.__extResync();
      });
      grp.appendChild(btn);
    }
    return row;
  }

  function ensureSwitchRow(rootEl, doc, key, anchorKey, onPick, options = [[true, 'on'], [false, 'off']]) {
    let row = qs(rootEl, `[data-ag-cs-row="${key}"]`);
    if (row) return row;
    const anchorRow = qs(rootEl, `[data-ag-cs-row="${anchorKey}"]`);
    if (!anchorRow || !anchorRow.parentElement) return null;
    const grp = mk(doc, 'div', 'ag-cs-seg-group');
    sa(grp, 'role', 'group'); sa(grp, 'data-ui-kind', 'switch'); sa(grp, 'data-switch-on', '0');
    const thumb = mk(doc, 'span', 'ag-cs-switch-thumb'); sa(thumb, 'aria-hidden', 'true');
    grp.appendChild(thumb);
    row = createExtRowShell(doc, key, anchorRow, false, grp);
    for (const [val, roleTag] of options) {
      const btn = mk(doc, 'button', SEG_BTN_CLS);
      btn.type = 'button'; sa(btn, 'type', 'button');
      sa(btn, 'data-ag-cs-ext-key', key); sa(btn, 'data-ag-cs-ext-val', JSON.stringify(val)); sa(btn, 'data-ag-cs-ext-role', roleTag);
      btn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        const hadFocus = doc.activeElement === btn || ev?.detail === 0;
        onPick(val, row);
        if (hadFocus) {
          const nextFocus = Array.from(grp.children || []).find((s) => s !== btn && s.tagName === 'BUTTON' && s.tabIndex === 0);
          try { nextFocus?.focus?.(); } catch {}
        }
      });
      grp.appendChild(btn);
    }
    return row;
  }

  function ensureIgnoreRmRow(rootEl, doc, ctx) {
    return ensureSwitchRow(rootEl, doc, 'ignoreReducedMotion', 'motionLevel', (val, row) => {
      applyIgnoreRm(ctx.win, doc, val);
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('ignoreReducedMotion', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    });
  }

  function ensureHomeGlowRow(rootEl, doc, ctx) {
    return ensureSwitchRow(rootEl, doc, 'homeGlow', 'homeRipple', (val, row) => {
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('homeGlow', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    });
  }

  function ensureProjectPartitionsRow(rootEl, doc, ctx) {
    return ensureSwitchRow(rootEl, doc, 'projectPartitions', 'sidebarNavFold', (val, row) => {
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('projectPartitions', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    }, [['on', 'on'], ['off', 'off']]);
  }

  function ensureHostPerfRow(rootEl, doc, ctx) {
    return ensureSwitchRow(rootEl, doc, 'hostPerf', 'performanceMode', (val, row) => {
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('hostPerf', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    }, [['on', 'on'], ['off', 'off']]);
  }

  function ensureContextGuardRow(rootEl, doc, ctx) {
    return ensureSwitchRow(rootEl, doc, 'contextGuard', 'linkTarget', (val, row) => {
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('contextGuard', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    }, [['on', 'on'], ['off', 'off']]);
  }

  function ensureCompactThresholdRow(rootEl, doc, ctx) {
    let row = qs(rootEl, '[data-ag-cs-row="compactThreshold"]');
    if (row) return row;
    const anchorRow = qs(rootEl, '[data-ag-cs-row="contextGuard"]');
    if (!anchorRow || !anchorRow.parentElement) return null;
    const grp = mk(doc, 'div', 'ag-cs-seg-group');
    sa(grp, 'role', 'group');
    row = createExtRowShell(doc, 'compactThreshold', anchorRow, false, grp);
    for (let i = 0; i < COMPACT_THRESHOLDS.length; i++) {
      const val = COMPACT_THRESHOLDS[i];
      const btn = mk(doc, 'button', SEG_BTN_CLS);
      btn.type = 'button'; sa(btn, 'type', 'button');
      sa(btn, 'data-ag-cs-ext-key', 'compactThreshold');
      sa(btn, 'data-ag-cs-ext-val', JSON.stringify(val));
      sa(btn, 'data-ag-cs-ext-thr', val);
      btn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        if (typeof ctx.saveSetting === 'function') ctx.saveSetting('compactThreshold', val);
        if (typeof row.__extResync === 'function') row.__extResync();
      });
      grp.appendChild(btn);
    }
    return row;
  }

  function ensureComposerDraftsRow(rootEl, doc, ctx) {
    const anchorKey = qs(rootEl, '[data-ag-cs-row="compactThreshold"]') ? 'compactThreshold' : 'linkTarget';
    return ensureSwitchRow(rootEl, doc, 'composerDrafts', anchorKey, (val, row) => {
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('composerDrafts', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    }, [['on', 'on'], ['off', 'off']]);
  }

  function ensureTelemetrySpeedCardRow(rootEl, doc, ctx) {
    const anchorKey = qs(rootEl, '[data-ag-cs-row="telemetryQuotaMode"]') ? 'telemetryQuotaMode' : 'telemetryModule';
    return ensureSwitchRow(rootEl, doc, 'telemetrySpeedCard', anchorKey, (val, row) => {
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('telemetrySpeedCard', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    });
  }

  function ensureTelemetryPassiveQuotaOnlyRow(rootEl, doc, ctx) {
    const anchorKey = qs(rootEl, '[data-ag-cs-row="telemetrySpeedCard"]')
      ? 'telemetrySpeedCard'
      : qs(rootEl, '[data-ag-cs-row="telemetryQuotaMode"]')
      ? 'telemetryQuotaMode'
      : 'telemetryModule';
    return ensureSwitchRow(rootEl, doc, 'telemetryPassiveQuotaOnly', anchorKey, (val, row) => {
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('telemetryPassiveQuotaOnly', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    });
  }

  function ensureInlineDiffRow(rootEl, doc, ctx) {
    const anchorKey = qs(rootEl, '[data-ag-cs-row="composerDrafts"]') ? 'composerDrafts' : 'linkTarget';
    return ensureSwitchRow(rootEl, doc, 'inlineDiffModule', anchorKey, (val, row) => {
      if (typeof ctx.saveSetting === 'function') ctx.saveSetting('inlineDiffModule', val);
      if (typeof row.__extResync === 'function') row.__extResync();
    }, [['on', 'on'], ['off', 'off']]);
  }

  function syncSwitchRow(row, key, val, dimmed, titleText, descText, extUi, resyncNow) {
    if (!row) return;
    row.__extResync = resyncNow;
    const tEl = qs(row, '[data-k="t"]'), dEl = qs(row, '[data-k="d"]');
    if (tEl && tEl.textContent !== titleText) tEl.textContent = titleText;
    if (dEl && dEl.textContent !== descText) dEl.textContent = descText;
    if (row.style) row.style.opacity = dimmed ? '0.55' : '';
    if (dimmed) sa(row, 'data-ag-cs-dimmed', '1'); else ra(row, 'data-ag-cs-dimmed');
    const grp = qs(row, '.ag-cs-seg-group');
    if (!grp) return;
    sa(grp, 'data-switch-on', val ? '1' : '0');
    const btns = grp.querySelectorAll ? grp.querySelectorAll(`button[data-ag-cs-ext-key="${key}"]`) : [];
    const ownerDoc = row.ownerDocument || (typeof document !== 'undefined' ? document : null);
    let lostFocus = false;
    let focusTarget = null;
    for (let i = 0; i < btns.length; i++) {
      const b = btns[i], isOnBtn = ga(b, 'data-ag-cs-ext-role') === 'on';
      const lbl = isOnBtn ? (extUi.onLabel || 'On') : (extUi.offLabel || 'Off');
      if (b.textContent !== lbl) b.textContent = lbl;
      const act = isOnBtn === val;
      sa(b, 'aria-pressed', act ? 'true' : 'false');
      if (act) sa(b, 'data-pressed'); else ra(b, 'data-pressed');
      if (act && ownerDoc && ownerDoc.activeElement === b) lostFocus = true;
      if (!act) focusTarget = b;
      b.tabIndex = act ? -1 : 0; sa(b, 'tabindex', act ? '-1' : '0');
    }
    if (lostFocus && focusTarget) try { focusTarget.focus?.(); } catch {}
  }

  function ensureTelemetryQuotaModeRow(rootEl, doc, ctx) {
    let row = qs(rootEl, '[data-ag-cs-row="telemetryQuotaMode"]');
    if (row) return row;
    const telRow = qs(rootEl, '[data-ag-cs-row="telemetryModule"]');
    if (!telRow || !telRow.parentElement) return null;
    const grp = mk(doc, 'div', 'ag-cs-seg-group');
    sa(grp, 'role', 'group');
    row = createExtRowShell(doc, 'telemetryQuotaMode', telRow, false, grp);
    for (let i = 0; i < QUOTA_MODES.length; i++) {
      const val = QUOTA_MODES[i];
      const btn = mk(doc, 'button', SEG_BTN_CLS);
      btn.type = 'button'; sa(btn, 'type', 'button');
      sa(btn, 'data-ag-cs-ext-key', 'telemetryQuotaMode');
      sa(btn, 'data-ag-cs-ext-val', JSON.stringify(val));
      sa(btn, 'data-ag-cs-ext-qmode', val);
      btn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        applyTelQuota(ctx.win, doc, val);
        if (typeof ctx.saveSetting === 'function') ctx.saveSetting('telemetryQuotaMode', val);
        if (typeof row.__extResync === 'function') row.__extResync();
      });
      grp.appendChild(btn);
    }
    return row;
  }

  function sync(rootEl, rawCtx) {
    if (!rootEl || ga(rootEl, 'data-body-built') !== '1') return false;
    const doc = (rawCtx && rawCtx.doc) || rootEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return false;
    const win = (rawCtx && rawCtx.win) || doc.defaultView || (typeof window !== 'undefined' ? window : G);
    const lang = (rawCtx && rawCtx.lang) || ga(rootEl, 'data-ag-cs-lang') || 'en';
    const extUi = getExtStrings(lang, rawCtx && rawCtx.ui);
    const ctx = Object.assign({}, rawCtx || {}, { doc, win, lang, ui: extUi });
    const runMut = typeof ctx.runGuardedMut === 'function' ? ctx.runGuardedMut : (fn) => fn();

    const perfMode = normPerfMode(readLiveCfg(ctx, 'performanceMode', 'balanced'));
    const rawIgRm = readLiveCfg(ctx, 'ignoreReducedMotion', false);
    const ignoreRm = rawIgRm === true || rawIgRm === 'on' || rawIgRm === 'true';
    const motionOff = readLiveCfg(ctx, 'motionLevel', 'ultra') === 'off';
    const homeLayoutOff = readLiveCfg(ctx, 'homeLayout', 'studio') === 'off';
    const homeGlow = readLiveCfg(ctx, 'homeGlow', true) !== false;
    const telOff = readLiveCfg(ctx, 'telemetryModule', 'auto') === 'off';
    const telQuotaMode = readLiveCfg(ctx, 'telemetryQuotaMode', 'compact') === 'both' ? 'both' : 'compact';
    const rawPart = readLiveCfg(ctx, 'projectPartitions', 'off');
    const partOn = rawPart === 'on' || rawPart === true;
    const rawCg = readLiveCfg(ctx, 'contextGuard', 'off');
    const cgOn = rawCg === 'on' || rawCg === true;
    const rawThr = String(readLiveCfg(ctx, 'compactThreshold', '80') || '80');
    const compactThr = COMPACT_THRESHOLDS.includes(rawThr) ? rawThr : '80';
    const rawDrafts = readLiveCfg(ctx, 'composerDrafts', 'off');
    const draftsOn = rawDrafts === 'on' || rawDrafts === true;
    const rawHostPerf = readLiveCfg(ctx, 'hostPerf', 'on');
    const hostPerfOn = rawHostPerf !== 'off' && rawHostPerf !== false;
    const rawSpeedCard = readLiveCfg(ctx, 'telemetrySpeedCard', false);
    const speedCardOn = rawSpeedCard === true || rawSpeedCard === 'on' || rawSpeedCard === 'true';
    const rawPassiveQuota = readLiveCfg(ctx, 'telemetryPassiveQuotaOnly', false);
    const passiveQuotaOn = rawPassiveQuota === true || rawPassiveQuota === 'on' || rawPassiveQuota === 'true';
    const rawInlineDiff = readLiveCfg(ctx, 'inlineDiffModule', 'on');
    const inlineDiffOn = rawInlineDiff !== 'off' && rawInlineDiff !== false;

    const extSig = `${lang}|${perfMode}|${ignoreRm ? 1 : 0}|${motionOff ? 1 : 0}|${homeLayoutOff ? 1 : 0}|${homeGlow ? 1 : 0}|${telOff ? 1 : 0}|${telQuotaMode}|${speedCardOn ? 1 : 0}|${passiveQuotaOn ? 1 : 0}|${partOn ? 1 : 0}|${cgOn ? 1 : 0}|${compactThr}|${draftsOn ? 1 : 0}|${hostPerfOn ? 1 : 0}|${inlineDiffOn ? 1 : 0}`;
    if (
      rootEl.__extBeta4Sig === extSig &&
      qs(rootEl, '[data-ag-cs-row="performanceMode"]') &&
      qs(rootEl, '[data-ag-cs-row="ignoreReducedMotion"]') &&
      (!qs(rootEl, '[data-ag-cs-row="performanceMode"]') || qs(rootEl, '[data-ag-cs-row="hostPerf"]')) &&
      (!qs(rootEl, '[data-ag-cs-row="homeRipple"]') || qs(rootEl, '[data-ag-cs-row="homeGlow"]')) &&
      (!qs(rootEl, '[data-ag-cs-row="telemetryModule"]') || (qs(rootEl, '[data-ag-cs-row="telemetryQuotaMode"]') && qs(rootEl, '[data-ag-cs-row="telemetrySpeedCard"]') && qs(rootEl, '[data-ag-cs-row="telemetryPassiveQuotaOnly"]'))) &&
      (!qs(rootEl, '[data-ag-cs-row="sidebarNavFold"]') || qs(rootEl, '[data-ag-cs-row="projectPartitions"]')) &&
      (!qs(rootEl, '[data-ag-cs-row="linkTarget"]') || (qs(rootEl, '[data-ag-cs-row="contextGuard"]') && qs(rootEl, '[data-ag-cs-row="compactThreshold"]') && qs(rootEl, '[data-ag-cs-row="composerDrafts"]') && qs(rootEl, '[data-ag-cs-row="inlineDiffModule"]')))
    ) {
      return true;
    }

    const resyncNow = () => { rootEl.__extBeta4Sig = ''; sync(rootEl, rawCtx); };

    runMut(() => {
      // 0. Non-destructive performance mode segmented control (top of Motion section; does not overwrite motion/ripple/mascot settings)
      const perfRow = ensurePerformanceModeRow(rootEl, doc, ctx);
      if (perfRow) {
        perfRow.__extResync = resyncNow;
        const tEl = qs(perfRow, '[data-k="t"]');
        const dEl = qs(perfRow, '[data-k="d"]');
        if (tEl && tEl.textContent !== extUi.setPerformanceModeTitle) tEl.textContent = extUi.setPerformanceModeTitle || 'Performance Mode';
        if (dEl && dEl.textContent !== extUi.setPerformanceModeDesc) dEl.textContent = extUi.setPerformanceModeDesc || '';
        const grp = qs(perfRow, '.ag-cs-seg-group');
        if (grp) {
          const btns = grp.querySelectorAll ? grp.querySelectorAll('button[data-ag-cs-ext-key="performanceMode"]') : [];
          for (let i = 0; i < btns.length; i++) {
            const b = btns[i];
            const val = ga(b, 'data-ag-cs-ext-perf') || 'balanced';
            const optKey = PERF_MODE_OPT_KEYS[val];
            const lbl = (optKey && extUi[optKey]) || val;
            if (b.textContent !== lbl) b.textContent = lbl;
            const act = val === perfMode;
            sa(b, 'aria-pressed', act ? 'true' : 'false');
            if (act) sa(b, 'data-pressed');
            else ra(b, 'data-pressed');
          }
        }
      }

      // 0b. Host Performance Accelerator toggle (right after Performance Mode)
      syncSwitchRow(
        ensureHostPerfRow(rootEl, doc, ctx),
        'hostPerf',
        hostPerfOn,
        false,
        extUi.setHostPerfTitle || 'Host Performance Accelerator',
        extUi.setHostPerfDesc || '',
        extUi,
        resyncNow
      );

      // 1. Ignore OS reduced-motion toggle (Motion section) & home bottom glow toggle (right after homeRipple)
      syncSwitchRow(
        ensureIgnoreRmRow(rootEl, doc, ctx),
        'ignoreReducedMotion',
        ignoreRm,
        motionOff,
        extUi.setIgnoreReducedMotionTitle || 'Ignore System Reduced Motion',
        extUi.setIgnoreReducedMotionDesc || '',
        extUi,
        resyncNow
      );
      syncSwitchRow(
        ensureHomeGlowRow(rootEl, doc, ctx),
        'homeGlow',
        homeGlow,
        motionOff || homeLayoutOff,
        extUi.setHomeGlowTitle || 'Home Horizon Glow',
        extUi.setHomeGlowDesc || '',
        extUi,
        resyncNow
      );
      syncSwitchRow(
        ensureProjectPartitionsRow(rootEl, doc, ctx),
        'projectPartitions',
        partOn,
        false,
        extUi.setProjectPartitionsLabel || 'Project Partitions',
        extUi.setProjectPartitionsDesc || '',
        extUi,
        resyncNow
      );

      // 2. Footer quota display mode (Modules section, right after telemetryModule)
      const qmRow = ensureTelemetryQuotaModeRow(rootEl, doc, ctx);
      if (qmRow) {
        qmRow.__extResync = resyncNow;
        const tEl = qs(qmRow, '[data-k="t"]');
        const dEl = qs(qmRow, '[data-k="d"]');
        if (tEl && tEl.textContent !== extUi.setTelemetryQuotaModeTitle) tEl.textContent = extUi.setTelemetryQuotaModeTitle || 'Footer Quota Display';
        if (dEl && dEl.textContent !== extUi.setTelemetryQuotaModeDesc) dEl.textContent = extUi.setTelemetryQuotaModeDesc || '';
        if (qmRow.style) qmRow.style.opacity = telOff ? '0.55' : '';
        if (telOff) sa(qmRow, 'data-ag-cs-dimmed', '1');
        else ra(qmRow, 'data-ag-cs-dimmed');
        const grp = qs(qmRow, '.ag-cs-seg-group');
        if (grp) {
          const btns = grp.querySelectorAll ? grp.querySelectorAll('button[data-ag-cs-ext-key="telemetryQuotaMode"]') : [];
          for (let i = 0; i < btns.length; i++) {
            const b = btns[i];
            const val = ga(b, 'data-ag-cs-ext-qmode') || 'compact';
            const optKey = QUOTA_MODE_OPT_KEYS[val];
            const lbl = (optKey && extUi[optKey]) || val;
            if (b.textContent !== lbl) b.textContent = lbl;
            const act = val === telQuotaMode;
            sa(b, 'aria-pressed', act ? 'true' : 'false');
            if (act) sa(b, 'data-pressed');
            else ra(b, 'data-pressed');
          }
        }
      }

      syncSwitchRow(
        ensureTelemetrySpeedCardRow(rootEl, doc, ctx),
        'telemetrySpeedCard',
        speedCardOn,
        telOff,
        extUi.setTelemetrySpeedCardTitle || 'Independent Telemetry Speed Card',
        extUi.setTelemetrySpeedCardDesc || '',
        extUi,
        resyncNow
      );
      syncSwitchRow(
        ensureTelemetryPassiveQuotaOnlyRow(rootEl, doc, ctx),
        'telemetryPassiveQuotaOnly',
        passiveQuotaOn,
        telOff,
        extUi.setTelemetryPassiveQuotaOnlyTitle || 'Passive Quota Reading Only',
        extUi.setTelemetryPassiveQuotaOnlyDesc || '',
        extUi,
        resyncNow
      );

      // 3. Context Guard, Auto-Compact Threshold (dimmed when Context Guard is off), Composer Drafts & Inline Diff (Modules section)
      syncSwitchRow(
        ensureContextGuardRow(rootEl, doc, ctx),
        'contextGuard',
        cgOn,
        false,
        extUi.setContextGuardTitle || 'Context Guard & Auto-Compact',
        extUi.setContextGuardDesc || '',
        extUi,
        resyncNow
      );
      const thrRow = ensureCompactThresholdRow(rootEl, doc, ctx);
      if (thrRow) {
        thrRow.__extResync = resyncNow;
        const tEl = qs(thrRow, '[data-k="t"]');
        const dEl = qs(thrRow, '[data-k="d"]');
        if (tEl && tEl.textContent !== extUi.setCompactThresholdTitle) tEl.textContent = extUi.setCompactThresholdTitle || 'Auto-Compact Threshold';
        if (dEl && dEl.textContent !== extUi.setCompactThresholdDesc) dEl.textContent = extUi.setCompactThresholdDesc || '';
        if (thrRow.style) thrRow.style.opacity = !cgOn ? '0.55' : '';
        if (!cgOn) sa(thrRow, 'data-ag-cs-dimmed', '1');
        else ra(thrRow, 'data-ag-cs-dimmed');
        const grp = qs(thrRow, '.ag-cs-seg-group');
        if (grp) {
          const btns = grp.querySelectorAll ? grp.querySelectorAll('button[data-ag-cs-ext-key="compactThreshold"]') : [];
          for (let i = 0; i < btns.length; i++) {
            const b = btns[i];
            const val = ga(b, 'data-ag-cs-ext-thr') || '80';
            const lbl = val === 'off' ? (extUi.optCompactOff || extUi.offLabel || 'Off') : `${val}%`;
            if (b.textContent !== lbl) b.textContent = lbl;
            const act = val === compactThr;
            sa(b, 'aria-pressed', act ? 'true' : 'false');
            if (act) sa(b, 'data-pressed');
            else ra(b, 'data-pressed');
          }
        }
      }
      syncSwitchRow(
        ensureComposerDraftsRow(rootEl, doc, ctx),
        'composerDrafts',
        draftsOn,
        false,
        extUi.setComposerDraftsTitle || 'Composer Draft Persistence',
        extUi.setComposerDraftsDesc || '',
        extUi,
        resyncNow
      );
      syncSwitchRow(
        ensureInlineDiffRow(rootEl, doc, ctx),
        'inlineDiffModule',
        inlineDiffOn,
        false,
        extUi.setInlineDiffTitle || 'Inline Diff Preview',
        extUi.setInlineDiffDesc || '',
        extUi,
        resyncNow
      );
    });

    const prevVals = rootEl.__extBeta4Vals;
    if (prevVals) {
      if (prevVals.perfMode !== perfMode) applyPerfMode(win, doc, perfMode);
      if (prevVals.ignoreRm !== ignoreRm) applyIgnoreRm(win, doc, ignoreRm);
      if (prevVals.telQuotaMode !== telQuotaMode) applyTelQuota(win, doc, telQuotaMode);
    }

    rootEl.__extBeta4Sig = extSig;
    rootEl.__extBeta4Vals = { perfMode, ignoreRm, telQuotaMode };
    return true;
  }

  function formatSettingsSummary(pal, lightPreset, motLvl, ui = {}) {
    const palLbl = ({ host: ui.optHost || 'Host', warm: ui.optWarm || 'Alabaster' })[pal] || ui.optObsidian || 'Obsidian';
    const lightLbl = lightPreset === 'alabaster' ? (ui.optLightAlabaster || 'Warm Alabaster') : (ui.optLightCrystal || 'Daylight Crystal');
    const motLbl = ({ off: ui.optMotionOff || 'Off', subtle: ui.optMotionSubtle || 'Subtle', standard: ui.optMotionStandard || 'Standard' })[motLvl] || ui.optMotionUltra || 'Ultra';
    return `${palLbl} · ${lightLbl} · ${motLbl}`;
  }

  function resolveSettingRowActiveValue(key, lang, rawCfg, normCfgFn) {
    if (key === 'language') return lang;
    if (key === 'mascot' && rawCfg?.mascot === 'dual') return 'crab';
    const nc = typeof normCfgFn === 'function' ? normCfgFn(rawCfg) : rawCfg;
    return nc?.[key];
  }

  function isSettingButtonMatch(key, btnValJson, curVal) {
    return JSON.stringify(curVal) === btnValJson || (key === 'palette' && (curVal === 'warm' || curVal === 'claude') && (btnValJson === '"warm"' || btnValJson === '"claude"'));
  }

  function dispose(docOverride) {
    const doc = docOverride || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    try { doc.querySelectorAll?.('[data-ag-cs-ext-owned="1"]')?.forEach?.((n) => n.remove?.()); } catch {}
  }

  return {
    PERF_MODES,
    QUOTA_MODES,
    COMPACT_THRESHOLDS,
    sync,
    formatSettingsSummary,
    resolveSettingRowActiveValue,
    isSettingButtonMatch,
    dispose,
  };
});
