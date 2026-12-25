// AGY Prism Studio Home Studio Expandable Two-Column Mode & 300Hz GPU Motion
(function (G) {
  'use strict';
  if (!G) return;

  const EXPAND_STORAGE_KEY = 'ag_prism_home_studio_expanded';
  const COMPACT_WIDTH_PX = 520;
  const EXPAND_DURATION_MS = 240;
  const COLLAPSE_FADE_MS = 110;
  const COLLAPSE_SETTLE_MS = 190;
  const isFn = (value) => typeof value === 'function';

  const EXPAND_I18N = Object.freeze(
    Object.fromEntries(
      [
        'vi|Mở rộng giao diện 2 cột|Thu gọn về giao diện gọn|Quota trực tiếp|Đồng bộ|Chi tiết|Đang chờ dữ liệu quota trực tiếp…|Chưa có nhóm quota hoạt động|5h|Tuần|{n} nhóm',
        'en|Expand two-column view|Collapse to compact view|Live Quotas|Sync|Inspect|Waiting for live quota snapshot…|No active quota pools|5h|Wk|{n} pools',
      ].map((row) => {
        const [locale, expand, collapse, pools, sync, inspect, loading, empty, fiveHour, weekly, poolCount] = row.split('|');
        return [locale, Object.freeze({ expand, collapse, pools, sync, inspect, loading, empty, fiveHour, weekly, poolCount })];
      })
    )
  );

  const normalizeExpandLang = (lang) => {
    const coreNorm = G.__agCsI18nCore?.normalizeLanguage;
    if (isFn(coreNorm)) {
      const normalized = coreNorm(lang, 'en');
      if (EXPAND_I18N[normalized]) return normalized;
    }
    const raw = String(lang || '').trim();
    if (EXPAND_I18N[raw]) return raw;
    const low = raw.toLowerCase().replace(/_/g, '-');
    return /^(?:vi(?:$|[-_])|vietnamese$|tieng[- ]viet$|tiếng[- ]việt$)/.test(low) ? 'vi' : 'en';
  };

  const getExpandStrings = (lang) => EXPAND_I18N[normalizeExpandLang(lang)] || EXPAND_I18N.en;

  const EXPAND_CSS =
    '.ag-cs-quota-wrap{gap:10px;margin-top:4px;position:relative;z-index:1}.ag-cs-quota-toolbar,.ag-cs-quota-card-head,.ag-cs-quota-win-row{display:flex;align-items:center;justify-content:space-between;gap:6px}.ag-cs-quota-toolbar{font-size:11px;color:var(--muted-foreground)}.ag-cs-quota-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}.ag-cs-quota-name,.ag-cs-quota-pace,.ag-cs-quota-win-val{font-weight:600}.ag-cs-quota-name{font-size:12px;letter-spacing:-.01em;color:var(--foreground)}.ag-cs-quota-pace{padding:1.5px 7px;font-size:10px;border:1px solid var(--_kb);color:var(--muted-foreground);background:color-mix(in srgb,currentColor 7%,#0000);box-shadow:var(--_sp);&[data-pace="ok"]{color:var(--ag-cs-accent);border-color:color-mix(in srgb,currentColor 24%,var(--_kb))}&[data-pace="tight"]{color:#FBBF24;border-color:#F59E0B47}&[data-pace="low"]{color:#F87171;border-color:#EF44444D}}.ag-cs-quota-win{gap:4px}.ag-cs-quota-win-row{align-items:baseline;font-size:11px}.ag-cs-quota-win-lbl{color:var(--muted-foreground);font-size:10.5px}.ag-cs-quota-win-val{color:var(--foreground);font-family:var(--ag-cs-mono-stack);font-size:11px;text-align:right;font-variant-numeric:tabular-nums}.ag-cs-quota-bar{position:relative;height:6px;background:var(--_k1);box-shadow:var(--_kw);overflow:visible}.ag-cs-qbar-solid{position:absolute;inset:0 auto 0 0;color:var(--ag-cs-accent);background:linear-gradient(90deg,currentColor,color-mix(in srgb,currentColor 72%,#FFF))}.ag-cs-qbar-mark,.ag-cs-hs-mark{position:absolute;top:-2px;bottom:-2px;width:1.5px;margin-left:-.75px;border-radius:99px;background:#FFFFFFE0;box-shadow:0 0 3px #00000066;pointer-events:none;z-index:2}.ag-cs-quota-win[data-warn="1"] .ag-cs-qbar-solid{background:linear-gradient(90deg,#D97706,#FBBF24)}.ag-cs-quota-win[data-warn="2"] .ag-cs-qbar-solid{background:linear-gradient(90deg,#DC2626,#F87171)}' +
    '.ag-cs-home-panel-seat[data-expanded="1"]{align-items:stretch}.ag-cs-home-panel[data-expanded="1"]{width:100%;container-type:inline-size;& .ag-cs-home-panel-body{padding:16px 16px 15px;gap:14px}}' +
    '.ag-cs-hs-exp-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;margin:0;border:1px solid var(--_kb);border-radius:6px;background:var(--_tb);color:var(--muted-foreground);cursor:pointer;flex:none;transition:background .14s,border-color .14s,color .14s,transform .12s cubic-bezier(.22,1,.36,1);&:hover{background:var(--ag-cs-hover-wash);border-color:var(--ag-cs-border-2);color:var(--foreground)}&:active{transform:scale(.94)}&[aria-expanded="true"]{color:var(--_a);border-color:color-mix(in srgb,currentColor 32%,#0000);background:color-mix(in srgb,currentColor 10%,#0000)}}' +
    ':is(.ag-cs-hs-exp-btn,.ag-cs-hs-sync,.ag-cs-hs-inspect):focus-visible{outline:2px solid var(--_a);outline-offset:1px}:is(.ag-cs-hs-exp-btn,.ag-cs-hs-inspect) svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex:none}' +
    '.ag-cs-hs-split{display:grid;grid-template-columns:minmax(0,1.58fr) minmax(0,1fr);gap:18px;align-items:stretch;min-width:0}' +
    '.ag-cs-hs-main,.ag-cs-hs-side,.ag-cs-hs-pools,.ag-cs-hs-pool,.ag-cs-hs-tracks,.ag-cs-hs-track{display:flex;flex-direction:column;min-width:0}' +
    '.ag-cs-hs-side-head,.ag-cs-hs-pool-head,.ag-cs-hs-track-row,.ag-cs-hs-side-foot{display:flex;align-items:center;justify-content:space-between;min-width:0}' +
    '.ag-cs-hs-main{gap:12px;& .ag-cs-home-stats{gap:7px}& .ag-cs-home-stat{padding:8px 10px}& .ag-cs-home-local-note{margin-top:auto}}' +
    '.ag-cs-hs-side{justify-content:space-between;gap:12px;padding-left:18px;border-left:1px solid var(--_kd)}.ag-cs-hs-side-head{gap:8px}' +
    '.ag-cs-hs-side-title{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;letter-spacing:.02em;color:var(--muted-foreground);white-space:nowrap}' +
    '.ag-cs-hs-dot{width:6px;height:6px;border-radius:999px;background:var(--ag-cs-accent);opacity:.86;flex:none;&[data-pace="tight"]{background:#F59E0B}&[data-pace="low"]{background:#EF4444}}' +
    '.ag-cs-hs-sync{appearance:none;height:22px;padding:0 8px;border:1px solid var(--_kb);border-radius:6px;background:var(--_tb);box-shadow:var(--_sp);color:var(--muted-foreground);font-family:inherit;font-size:10.5px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background .14s,border-color .14s,color .14s;&:hover:not(:disabled){color:var(--foreground);border-color:var(--ag-cs-border-2);background:var(--ag-cs-hover-wash)}&:disabled{opacity:.55;cursor:default}}' +
    '.ag-cs-hs-pools{gap:10px;flex:1 1 auto;justify-content:flex-start}' +
    '.ag-cs-hs-pool{gap:8px;padding:10px 11px;border-radius:var(--ag-cs-r-md);border:1px solid var(--_kb);background:var(--_tb);box-shadow:var(--_sp);transition:var(--_t3),box-shadow .14s;&:hover{border-color:var(--ag-cs-border-2);background:color-mix(in srgb,var(--foreground) 4.8%,var(--card));box-shadow:var(--_sp),0 2px 8px -4px #0000003D}&[data-quota-kind="gemini"] .ag-cs-hs-fill{background:linear-gradient(90deg,#3B82F6,#60A5FA)}&[data-quota-kind="claude"] .ag-cs-hs-fill{background:linear-gradient(90deg,#D97757,#F29674)}&[data-quota-kind="other"] .ag-cs-hs-fill{background:linear-gradient(90deg,#14B8A6,#2DD4BF)}& .ag-cs-hs-track[data-warn="1"] .ag-cs-hs-fill{background:linear-gradient(90deg,#D97706,#FBBF24)}& .ag-cs-hs-track[data-warn="1"] .ag-cs-hs-track-pct{color:#FBBF24}& .ag-cs-hs-track[data-warn="2"] .ag-cs-hs-fill{background:linear-gradient(90deg,#DC2626,#F87171)}& .ag-cs-hs-track[data-warn="2"] .ag-cs-hs-track-pct{color:#F87171}}' +
    '.ag-cs-hs-pool-head{gap:6px}.ag-cs-hs-pool-name{font-size:12px;font-weight:600;line-height:16px;letter-spacing:-.01em;color:var(--foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
    '.ag-cs-hs-pace{flex:none;padding:1px 6px;border-radius:999px;font-size:9.5px;font-weight:600;line-height:14px;border:1px solid var(--_kb);color:var(--muted-foreground);background:color-mix(in srgb,currentColor 7%,#0000);&[data-pace="ok"]{color:var(--ag-cs-accent);border-color:color-mix(in srgb,currentColor 26%,var(--_kb))}&[data-pace="tight"]{color:#FBBF24;border-color:#F59E0B4D}&[data-pace="low"]{color:#F87171;border-color:#EF444452}}' +
    '.ag-cs-hs-tracks{gap:7px}.ag-cs-hs-track{gap:4px}.ag-cs-hs-track-row{align-items:baseline;gap:6px}.ag-cs-hs-track-lbl{flex:none;font-size:10.5px;font-weight:500;line-height:14px;color:var(--muted-foreground);white-space:nowrap}' +
    '.ag-cs-hs-track-val{flex:none;display:inline-flex;align-items:baseline;gap:5px;font-family:var(--ag-cs-mono-stack);font-size:11px;font-weight:600;line-height:14px;color:var(--foreground);font-variant-numeric:tabular-nums}.ag-cs-hs-track-eta{font-size:10px;font-weight:400;color:var(--muted-foreground);opacity:.88}' +
    '.ag-cs-hs-bar{position:relative;height:5px;border-radius:999px;background:var(--_k1);box-shadow:var(--_kw);overflow:visible}.ag-cs-hs-fill{position:absolute;inset:0 auto 0 0;border-radius:999px;transform-origin:0 50%;background:linear-gradient(90deg,var(--ag-cs-accent),color-mix(in srgb,var(--ag-cs-accent) 72%,#FFF))}' +
    ':where(html[data-ag-cs-theme="light"],html>body:is(.theme-light,.light-theme,.light)){' +
    '& .ag-cs-hs-pool:hover{box-shadow:inset 0 1px 0 #FFFFFFF5,0 2px 6px -2px #0F172A14}' +
    '& .ag-cs-hs-pace[data-pace="tight"]{color:#B45309;border-color:#D977064D}& .ag-cs-hs-pace[data-pace="low"]{color:#DC2626;border-color:#DC26264D}' +
    '& .ag-cs-hs-pool[data-quota-kind="gemini"] .ag-cs-hs-fill{background:linear-gradient(90deg,#2563EB,#38BDF8)}& .ag-cs-hs-pool[data-quota-kind="claude"] .ag-cs-hs-fill{background:linear-gradient(90deg,#C95D3A,#E57A54)}& .ag-cs-hs-pool[data-quota-kind="other"] .ag-cs-hs-fill{background:linear-gradient(90deg,#0D9488,#14B8A6)}' +
    '& .ag-cs-hs-pool .ag-cs-hs-track[data-warn="1"] .ag-cs-hs-track-pct{color:#B45309}& .ag-cs-hs-pool .ag-cs-hs-track[data-warn="2"] .ag-cs-hs-track-pct{color:#DC2626}' +
    '& :is(.ag-cs-qbar-mark,.ag-cs-hs-mark){background:#0F172AC7;box-shadow:0 0 3px #FFFFFFCC}}' +
    '.ag-cs-hs-empty{padding:20px 6px;font-size:11.5px;line-height:1.45;color:var(--muted-foreground);text-align:center;opacity:.86}.ag-cs-hs-side-foot{gap:8px;padding-top:8px;border-top:1px solid var(--_kd)}' +
    '.ag-cs-hs-summary{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:11px;font-weight:500;line-height:16px;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.ag-cs-hs-inspect{appearance:none;display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 7px;border:1px solid #0000;border-radius:6px;background:#0000;color:var(--ag-cs-accent);font-family:inherit;font-size:11px;font-weight:500;cursor:pointer;white-space:nowrap;flex:none;transition:background .14s,border-color .14s,color .14s;&:hover{background:color-mix(in srgb,var(--ag-cs-accent) 11%,#0000);border-color:color-mix(in srgb,var(--ag-cs-accent) 28%,#0000)}}' +
    '.ag-cs-home-panel[data-ag-hs-anim="expand"]{.ag-cs-hs-side{animation:ag-hs-side-in .22s cubic-bezier(.22,1,.36,1) .055s both}.ag-cs-hs-fill{animation:ag-hs-bar-in .28s cubic-bezier(.22,1,.36,1) .09s both}}' +
    '.ag-cs-home-panel[data-ag-hs-anim="collapse-out"] .ag-cs-hs-side{transition:opacity .11s cubic-bezier(.32,0,.67,0),transform .11s cubic-bezier(.32,0,.67,0);opacity:0;transform:translate3d(10px,0,0)}' +
    '.ag-cs-home-panel[data-ag-hs-anim="collapse-in"] .ag-cs-home-stats{animation:ag-hs-compact-in .18s cubic-bezier(.22,1,.36,1) both}' +
    '@keyframes ag-hs-side-in{0%{opacity:0;transform:translate3d(12px,0,0)}to{opacity:1;transform:translate3d(0,0,0)}}@keyframes ag-hs-bar-in{0%{transform:scaleX(0)}to{transform:scaleX(1)}}@keyframes ag-hs-compact-in{0%{opacity:.86;transform:translate3d(0,3px,0)}to{opacity:1;transform:translate3d(0,0,0)}}' +
    'html:is([data-ag-cs-motion="off"],[data-ag-cs-perf-mode="performance"]) :is(.ag-cs-hs-side,.ag-cs-hs-fill,.ag-cs-home-stats){animation:none!important;transition:none!important}' +
    '@container (max-width:680px){.ag-cs-hs-split{grid-template-columns:1fr;gap:14px}.ag-cs-hs-side{padding-left:0;border-left:0;padding-top:12px;border-top:1px solid var(--_kd)}}' +
    '@media (max-width:680px){.ag-cs-hs-split{grid-template-columns:1fr;gap:14px}.ag-cs-hs-side{padding-left:0;border-left:0;padding-top:12px;border-top:1px solid var(--_kd)}}';

  const readExpandedPref = (storage) => {
    try {
      return storage?.getItem?.(EXPAND_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  };

  const writeExpandedPref = (storage, expanded) => {
    try {
      storage?.setItem?.(EXPAND_STORAGE_KEY, expanded ? '1' : '0');
    } catch {}
  };

  const isMotionDisabled = (doc, win) => {
    const root = doc?.documentElement;
    if (root?.getAttribute) {
      if (root.getAttribute('data-ag-cs-motion') === 'off') return true;
      if (root.getAttribute('data-ag-cs-perf-mode') === 'performance') return true;
    }
    try {
      const targetWin = win || G;
      if (isFn(targetWin?.matchMedia) && targetWin.matchMedia('(prefers-reduced-motion: reduce)')?.matches) {
        return root?.getAttribute?.('data-ag-cs-ignore-rm') !== '1';
      }
    } catch {}
    return false;
  };

  const syncExpandedAttrs = (panelSeat, panelEl, expanded) => {
    for (const node of [panelSeat, panelEl]) {
      if (!node) continue;
      if (expanded) node.setAttribute?.('data-expanded', '1');
      else node.removeAttribute?.('data-expanded');
    }
  };

  const animStates = typeof WeakMap === 'function' ? new WeakMap() : null;
  const fallbackAnimState = { seq: 0, timerId: 0, cleanTimerId: 0, rafId: 0 };
  const getAnimState = (panelEl) => {
    if (!panelEl || !animStates) return fallbackAnimState;
    let state = animStates.get(panelEl);
    if (!state) {
      state = { seq: 0, timerId: 0, cleanTimerId: 0, rafId: 0 };
      animStates.set(panelEl, state);
    }
    return state;
  };

  const resetPanelInlineAnim = (panelEl) => {
    if (!panelEl) return;
    panelEl.removeAttribute?.('data-ag-hs-anim');
    const st = panelEl.style;
    if (!st) return;
    st.transition = '';
    st.transform = '';
    st.transformOrigin = '';
    st.clipPath = '';
    st.willChange = '';
  };

  const cancelPanelAnim = (panelEl, win) => {
    const state = getAnimState(panelEl);
    state.seq += 1;
    const host = win || G;
    if (state.timerId) {
      try { (host.clearTimeout || G.clearTimeout)(state.timerId); } catch {}
      state.timerId = 0;
    }
    if (state.cleanTimerId) {
      try { (host.clearTimeout || G.clearTimeout)(state.cleanTimerId); } catch {}
      state.cleanTimerId = 0;
    }
    if (state.rafId) {
      try { (host.cancelAnimationFrame || G.cancelAnimationFrame)?.(state.rafId); } catch {}
      state.rafId = 0;
    }
    resetPanelInlineAnim(panelEl);
    return state.seq;
  };

  const syncPrismRim = (win) => {
    const syncFn = win?.__agPrismRimSync || G.__agPrismRimSync;
    if (isFn(syncFn)) {
      try { syncFn(); } catch {}
    }
  };

  const animatePanelToggle = (panelEl, nextExpanded, commitDomFn, doc, win) => {
    const host = win || G;
    const seq = cancelPanelAnim(panelEl, host);
    const state = getAnimState(panelEl);
    const canMeasure = !!(panelEl && isFn(panelEl.getBoundingClientRect));
    const firstRect = canMeasure ? panelEl.getBoundingClientRect() : null;
    const hasGeometry = !!(firstRect && firstRect.width > 0 && firstRect.height > 0);
    const raf = isFn(host.requestAnimationFrame) ? host.requestAnimationFrame.bind(host) : null;
    const setT = isFn(host.setTimeout) ? host.setTimeout.bind(host) : G.setTimeout;

    if (!panelEl || !hasGeometry || !raf || isMotionDisabled(doc, host)) {
      commitDomFn();
      syncPrismRim(host);
      return { animated: false, durationMs: 0, seq };
    }

    if (nextExpanded) {
      commitDomFn();
      syncPrismRim(host);
      const lastRect = panelEl.getBoundingClientRect();
      const dx = Math.round(firstRect.left - lastRect.left);
      const dy = Math.round(firstRect.top - lastRect.top);
      const clipRight = Math.max(0, Math.round(lastRect.width - firstRect.width));
      const clipBottom = Math.max(0, Math.round(lastRect.height - firstRect.height));
      if (clipRight <= 2 && Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
        return { animated: false, durationMs: 0, seq };
      }
      panelEl.setAttribute('data-ag-hs-anim', 'expand');
      const st = panelEl.style;
      st.willChange = 'transform, clip-path';
      st.transition = 'none';
      st.transformOrigin = '0 0';
      st.transform = `translate3d(${dx}px,${dy}px,0)`;
      st.clipPath = `inset(0 ${clipRight}px ${clipBottom}px 0 round 13px)`;
      void panelEl.offsetWidth;
      state.rafId = raf(() => {
        state.rafId = 0;
        if (state.seq !== seq) return;
        st.transition = `transform ${EXPAND_DURATION_MS}ms cubic-bezier(.22,1,.36,1),clip-path ${EXPAND_DURATION_MS}ms cubic-bezier(.22,1,.36,1)`;
        st.transform = 'translate3d(0,0,0)';
        st.clipPath = 'inset(0 0 0 0 round 13px)';
      });
      state.cleanTimerId = setT(() => {
        state.cleanTimerId = 0;
        if (state.seq !== seq) return;
        cancelPanelAnim(panelEl, host);
        syncPrismRim(host);
      }, EXPAND_DURATION_MS + 145);
      return { animated: true, durationMs: EXPAND_DURATION_MS, seq };
    }

    const toggleBtn = panelEl.querySelector?.('[data-ag-hs-expand]');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    const hasSidePane = !!panelEl.querySelector?.('.ag-cs-hs-side');
    const finishCollapse = () => {
      if (state.seq !== seq) return;
      if (state.rafId) {
        try { (host.cancelAnimationFrame || G.cancelAnimationFrame)?.(state.rafId); } catch {}
        state.rafId = 0;
      }
      resetPanelInlineAnim(panelEl);
      commitDomFn();
      syncPrismRim(host);
      panelEl.setAttribute('data-ag-hs-anim', 'collapse-in');
      const st = panelEl.style;
      st.willChange = 'transform';
      st.transition = 'none';
      st.transformOrigin = '0 0';
      st.transform = 'translate3d(0,0,0) scale(1.015,.994)';
      void panelEl.offsetWidth;
      state.rafId = raf(() => {
        state.rafId = 0;
        if (state.seq !== seq) return;
        st.transition = `transform ${COLLAPSE_SETTLE_MS}ms cubic-bezier(.22,1,.36,1)`;
        st.transform = 'translate3d(0,0,0) scale(1,1)';
      });
      state.cleanTimerId = setT(() => {
        state.cleanTimerId = 0;
        if (state.seq !== seq) return;
        cancelPanelAnim(panelEl, host);
        syncPrismRim(host);
      }, COLLAPSE_SETTLE_MS + 35);
    };

    if (hasSidePane && firstRect.width > COMPACT_WIDTH_PX + 2) {
      const targetClip = Math.max(0, Math.round(firstRect.width - COMPACT_WIDTH_PX));
      panelEl.setAttribute('data-ag-hs-anim', 'collapse-out');
      const st = panelEl.style;
      st.willChange = 'clip-path';
      st.transition = 'none';
      st.clipPath = 'inset(0 0 0 0 round 13px)';
      void panelEl.offsetWidth;
      state.rafId = raf(() => {
        state.rafId = 0;
        if (state.seq !== seq) return;
        st.transition = `clip-path ${COLLAPSE_FADE_MS}ms cubic-bezier(.32,0,.67,0)`;
        st.clipPath = `inset(0 ${targetClip}px 0 0 round 13px)`;
      });
      state.timerId = setT(() => {
        state.timerId = 0;
        finishCollapse();
      }, COLLAPSE_FADE_MS + 8);
      return { animated: true, durationMs: COLLAPSE_FADE_MS + COLLAPSE_SETTLE_MS, seq };
    }

    finishCollapse();
    return { animated: true, durationMs: COLLAPSE_SETTLE_MS, seq };
  };

  const makeEl = (doc, tag, cls, text, attrs) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    if (attrs) {
      for (const key in attrs) {
        if (attrs[key] != null) el.setAttribute(key, String(attrs[key]));
      }
    }
    return el;
  };

  const makeSvgIcon = (doc, pathData, viewBox = '0 0 24 24') => {
    if (!isFn(doc?.createElementNS)) return null;
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const pathEl = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.setAttribute('d', pathData);
    svg.appendChild(pathEl);
    return svg;
  };

  const createExpandToggleButton = (doc, expanded, lang, onToggle) => {
    const strings = getExpandStrings(lang);
    const tip = expanded ? strings.collapse : strings.expand;
    const btn = makeEl(doc, 'button', 'ag-cs-hs-exp-btn', null, {
      'data-ag-hs-expand': '1',
      'aria-expanded': expanded ? 'true' : 'false',
      'aria-label': tip,
    });
    btn.type = 'button';
    btn.title = tip;
    const iconPath = expanded
      ? 'M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7'
      : 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7';
    const svg = makeSvgIcon(doc, iconPath);
    if (svg) btn.appendChild(svg);
    btn.addEventListener('click', onToggle);
    return btn;
  };

  const resolvePoolTracks = (usageCore, grp, nowMs) => {
    if (!grp || !isFn(usageCore?.quotaWindows)) return [];
    const tracks = [];
    for (const [windowKey, bucket] of usageCore.quotaWindows(grp)) {
      const liveRem = isFn(usageCore.quotaRemaining) ? usageCore.quotaRemaining(bucket, nowMs) : null;
      if (liveRem === null) continue;
      const forecast = isFn(usageCore.quotaForecast) ? usageCore.quotaForecast(bucket, windowKey, nowMs) : null;
      const finN = (v) => typeof v === 'number' && Number.isFinite(v);
      const remaining = Math.max(0, Math.min(1, finN(forecast?.remaining) ? forecast.remaining : liveRem));
      const resetInMs = finN(forecast?.resetInMs) ? forecast.resetInMs : 0;
      const expectedRemaining = finN(forecast?.expectedRemaining) ? Math.max(0, Math.min(1, forecast.expectedRemaining)) : null;
      const paceDelta = finN(forecast?.paceDelta) ? forecast.paceDelta : null;
      const rt = typeof forecast?.paceTrend === 'string' ? forecast.paceTrend : 'idle';
      tracks.push({ windowKey, remaining, resetInMs, expectedRemaining, paceDelta, paceTrend: rt === 'steady' ? 'on_track' : rt, forecast });
    }
    return tracks;
  };

  const resolvePaceBadge = (minRem, ui, fb) => {
    if (minRem > 1) return ['idle', '—'];
    if (minRem <= 0.15) return ['low', ui.quotaLow || fb?.[5] || 'Low Quota'];
    if (minRem <= 0.35) return ['tight', ui.quotaTight || fb?.[6] || 'Running Low'];
    return ['ok', ui.quotaHealthy || fb?.[7] || 'Healthy'];
  };

  const renderExpandedOverview = (ctx) => {
    const {
      panel, doc, mainNodes, lang, ui, fb,
      liveQuotaSnap, quotaPending, usageCore,
      quotaCooldownSec = 0,
      onSyncQuota, onInspectQuotas,
    } = ctx;
    const tr = getExpandStrings(lang), nowMs = Date.now(), E = (t, c, x, a) => makeEl(doc, t, c, x, a), ap = (p, ...cs) => { for (const c of cs) if (c) p.appendChild(c); return p; };
    const split = E('div', 'ag-cs-hs-split', null, { 'data-ag-hs-layout': '2col' });
    const mainCol = ap(E('div', 'ag-cs-hs-main'), ...(mainNodes || []));
    // Use <div role="region"> instead of <aside> so prism-rim-canvas SB_SEL ('aside,...') never misclassifies it.
    const sideCol = E('div', 'ag-cs-hs-side', null, { 'data-ag-hs-quotas': '1', role: 'region', 'aria-label': tr.pools });
    const sideTitle = ap(E('span', 'ag-cs-hs-side-title'), E('i', 'ag-cs-hs-dot', null, { 'aria-hidden': 'true' }), E('span', '', tr.pools));
    const cdSec = Number(quotaCooldownSec) > 0 ? Math.ceil(Number(quotaCooldownSec)) : 0;
    const syncLbl = cdSec > 0 ? `${tr.sync} (${cdSec}s)` : tr.sync;
    const syncBtn = E('button', 'ag-cs-hs-sync', quotaPending ? (ui.thinkingEllipsis || '…') : syncLbl, { 'data-ag-hs-sync': '1', ...(cdSec > 0 ? { 'data-quota-cooldown': String(cdSec), title: syncLbl } : {}) });
    syncBtn.type = 'button';
    syncBtn.disabled = !!quotaPending;
    syncBtn.addEventListener('click', onSyncQuota);
    ap(sideCol, ap(E('div', 'ag-cs-hs-side-head'), sideTitle, syncBtn));

    const poolsWrap = E('div', 'ag-cs-hs-pools'), pools = [];
    let minAll = 2;
    for (const grp of liveQuotaSnap?.groups || []) {
      const tracks = resolvePoolTracks(usageCore, grp, nowMs);
      if (!tracks.length) continue;
      let poolMin = 2;
      for (const tk of tracks) {
        if (tk.remaining < poolMin) poolMin = tk.remaining;
        if (tk.remaining < minAll) minAll = tk.remaining;
      }
      pools.push({ grp, tracks, poolMin });
    }

    if (!pools.length) {
      ap(poolsWrap, E('div', 'ag-cs-hs-empty', quotaPending ? tr.loading : tr.empty));
    } else {
      for (const { grp, tracks, poolMin } of pools) {
        const kind = isFn(usageCore?.quotaGroupKind) ? usageCore.quotaGroupKind(grp) : 'other';
        const [pKey, pTxt] = resolvePaceBadge(poolMin, ui, fb);
        const poolEl = E('div', 'ag-cs-hs-pool', null, { 'data-quota-kind': kind });
        const lbl = isFn(usageCore?.quotaGroupLabel) ? usageCore.quotaGroupLabel(grp, lang) : (grp.name || grp.id || '');
        const nameEl = E('span', 'ag-cs-hs-pool-name', lbl);
        nameEl.title = lbl;
        const tracksEl = E('div', 'ag-cs-hs-tracks');
        for (const tk of tracks) {
          const wk = tk.windowKey === 'weekly', warn = tk.remaining <= 0.15 ? '2' : tk.remaining <= 0.35 ? '1' : null;
          const pm = isFn(usageCore?.quotaPaceMeta) ? usageCore.quotaPaceMeta(tk.forecast || tk, lang) : null;
          const tA = { 'data-win': wk ? 'weekly' : '5h' };
          if (warn) tA['data-warn'] = warn;
          if (pm) { tA['data-pace-trend'] = pm.trend; tA.title = pm.full; }
          const valW = ap(E('span', 'ag-cs-hs-track-val'), E('span', 'ag-cs-hs-track-pct', `${Math.round(tk.remaining * 100)}%`), tk.resetInMs > 0 && isFn(usageCore?.shortEta) ? E('span', 'ag-cs-hs-track-eta', usageCore.shortEta(tk.resetInMs, lang)) : null);
          const bar = E('div', 'ag-cs-hs-bar'), fill = E('i', 'ag-cs-hs-fill');
          fill.style.width = `${(tk.remaining * 100).toFixed(1)}%`;
          ap(bar, fill);
          if (pm) {
            const mk = E('i', 'ag-cs-hs-mark', null, { 'data-pace-trend': pm.trend, 'data-expected-pct': String(pm.expectedPct), 'aria-hidden': 'true' });
            mk.style.left = `${(pm.expectedRemaining * 100).toFixed(1)}%`;
            ap(bar, mk);
          }
          ap(tracksEl, ap(E('div', 'ag-cs-hs-track', null, tA), ap(E('div', 'ag-cs-hs-track-row'), E('span', 'ag-cs-hs-track-lbl', wk ? tr.weekly : tr.fiveHour), valW), bar));
        }
        ap(poolsWrap, ap(poolEl, ap(E('div', 'ag-cs-hs-pool-head'), nameEl, E('span', 'ag-cs-hs-pace', pTxt, { 'data-pace': pKey })), tracksEl));
      }
    }
    ap(sideCol, poolsWrap);

    const sumEl = E('span', 'ag-cs-hs-summary'), [allKey, allTxt] = resolvePaceBadge(minAll, ui, fb);
    if (pools.length) ap(sumEl, E('i', 'ag-cs-hs-dot', null, { 'data-pace': allKey, 'aria-hidden': 'true' }), E('span', '', `${tr.poolCount.replace('{n}', String(pools.length))} · ${allTxt}`));
    else ap(sumEl, E('span', '', tr.pools));

    const insBtn = ap(E('button', 'ag-cs-hs-inspect', null, { 'data-ag-hs-inspect': '1' }), E('span', '', tr.inspect), makeSvgIcon(doc, 'M9 6l6 6-6 6'));
    insBtn.type = 'button';
    insBtn.addEventListener('click', onInspectQuotas);
    ap(sideCol, ap(E('div', 'ag-cs-hs-side-foot'), sumEl, insBtn));
    ap(panel, ap(split, mainCol, sideCol));
  };

  const api = {
    EXPAND_STORAGE_KEY,
    EXPAND_I18N,
    EXPAND_CSS,
    normalizeExpandLang,
    getExpandStrings,
    readExpandedPref,
    writeExpandedPref,
    isMotionDisabled,
    syncExpandedAttrs,
    cancelPanelAnim,
    animatePanelToggle,
    createExpandToggleButton,
    resolvePoolTracks,
    renderExpandedOverview,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agPrismHomeExpand = api;
})(typeof globalThis < 'u' ? globalThis : window);
