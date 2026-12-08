(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root, require('./capsule-skin.js'), require('./telemetry-speed-card.js'));
  } else {
    try { root.__agPrismTelemetry?.destroy?.(); } catch {}
    if (typeof window !== 'undefined' && window !== root) {
      try { window.__agPrismTelemetry?.destroy?.(); } catch {}
    }
    const api = factory(root, root.__agPrismCapsuleSkin, root.__agCsTelemetrySpeedCard);
    root.__agPrismTelemetry = api;
    if (typeof window !== 'undefined') window.__agPrismTelemetry = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function (globalRoot, skinDep, speedCardDep) {
  'use strict';

  const now = Date.now, mx = Math.max, mn = Math.min, rd = Math.round, isArr = Array.isArray;
  const isFn = (v) => typeof v === 'function', isStr = (v) => typeof v === 'string', isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const gA = (e, k) => e?.getAttribute?.(k), sA = (e, k, v) => e?.setAttribute?.(k, v), rA = (e, k) => e?.removeAttribute?.(k);
  const syncA = (e, k, v) => { if (gA(e, k) !== v) sA(e, k, v); };
  const togA = (e, k, on) => (on ? sA(e, k, '1') : rA(e, k));
  const qs = (e, s) => e?.querySelector?.(s), qsa = (e, s) => e?.querySelectorAll?.(s);
  const qAll = (d, s) => {
    const r = isFn(d?.querySelectorAll) ? Array.from(d.querySelectorAll(s)) : [];
    if (!r.length && isFn(d?.querySelector)) { const o = d.querySelector(s); if (o) r.push(o); }
    return r;
  };
  const gBR = (e) => e?.getBoundingClientRect?.();
  const cTry = (f) => { try { f(); } catch {} return null; };
  const emitBridge = (w, p) => { try { w?.__agPulseExternalBridge?.(p); } catch {} };
  const tid = (s) => `[data-testid="${s}"]`, tids = (s) => s.split('|').map(tid).join(',');
  const clrT = (t) => (t !== null && clearTimeout(t), null);
  const later = (fn, ms) => { const t = setTimeout(fn, ms); t?.unref?.(); return t; };
  const on = (e, t, f, c) => (e?.addEventListener?.(t, f, c), () => e?.removeEventListener?.(t, f, c));
  const onM = (e, vs, f) => { const fs = vs.map((v) => on(e, v, f)); return () => fs.forEach(cTry); };
  const lruSet = (m, k, v, cap) => { m.delete(k); m.set(k, v); if (m.size > cap) m.delete(m.keys().next().value); };
  const mkTier = (anc, host) => ({ anc, host, ro: null, raf: 0, fT: 0, bT: 0, pW: 0, hW: !1, lW: 0, lF: '', lB: '', lD: !1 });

  const BI = 'ag-pulse-status-bar', PI = 'ag-prism-pulse-bar', PA = 'data-ag-prism-pulse-bar', FA = 'data-ag-prism-fallback', HA = 'data-ag-prism-hidden', MB = '__agPrismMetricsCall';
  const WM = 1500, GM = 3500, SWM = 30, HOM = 180, HCM = 220, LMX = 32;
  const GRE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const TA = 'data-t', TSA = 'data-pt', TVS = ['0', '1', '1 2', '1 2 3', '1 2 3 4', '1 2 3 4 5'], FVS = ['0', '1', '1 2'];
  const CID_A = 'data-cascade-id', CID_S = `[${CID_A}]`, CV_S = tid('conversation-view'), AE_A = 'aria-expanded', IB_S = tid('agent-input-box'), MS_S = tid('model-selector-trigger');
  const LE = 'local-estimate', RP = 'renderer-proxy', AG = 'data-ag-cs-', CK = 'conversationId', IK = 'includeConversations', QC = 'quotaContext';
  const FTC = [440, 360], BRC = [680, 620, 530, 440, 360], BRB = [720, 650, 560, 440, 360], WDC = 1080;
  const FT_S = '.agy-composer-footer,' + tid('input-box-bottom-toolbar'), HC_A = 'data-hover-card-popup', QMA = AG + 'telemetry-quota';
  const HS = '.agy-home,' + tid('home-greeting'), HA_S = '.agy-home,aside,' + tids('conversation-list-sidebar|conversation-row-sidebar') + ',[hidden],[inert]';
  const SB_S = 'aside,' + tid('sidebar-split') + '>div:first-child,' + tids('conversation-row-sidebar|project-header') + `,[${HC_A}]`;
  const IGN_S = tids('autoscroll-viewport|planner-response-text|agent-response|background-task-command|running-items-card')
    + ',[data-markdown-root],' + SB_S
    + ',[data-op-thought="1"],.ag-prism-thought-overlay,.ag-cs-conv-aura-host,.ag-cs-crab,.ag-cs-prism-rim-cv,.ag-anim-icon,.ag-cs-thinking-spark,[data-agy-hans-ui],#agy-theme-switcher,#agy-theme-menu,#antigravity-quota-widget,#antigravity-translation-audit,#ag-usage-monitor-capsule,#ag-usage-monitor-portal';
  const BST = [450, 700, 900, 1100, 1400, 1800, 2200, 2500], BSY_S = tids('input-cancel-button|stop-button|cancel-button|stop-generation-button');
  const SND_S = tids('input-send-button|send-button') + ',' + IB_S + ' button[type="submit"]';
  const SLO_S = '[id^="typeahead-item-"][role="option"],' + tid('slash-command-menu') + ' [role="option"],[role="listbox"] [role="option"]';
  const PT_S = tids('agy-context-ring-trigger|agy-speed-stats-trigger'), UM_S = '#ag-usage-monitor-capsule', CMP_RE = /^\/compact(?:\s|$)/i;
  const MET_ATTR = AG + 'telemetry-metrics', SC_ATTR = AG + 'telemetry-speed-card', ORD_ATTR = AG + 'telemetry-card-order';

  const HOST_ATTRS = Object.freeze({
    [FA]: '1', [PA]: 'true', 'data-ag-owned': '1', 'data-ag-no-i18n': '', translate: 'no',
    'data-no-translate': 'true', 'data-ag-localization-skip': 'true', 'data-agy-no-translate': 'true', 'data-antigravity-zh-skip': '1',
  });
  const HIDE_PROPS = 'position:fixed|left:-9999px|top:-9999px|width:1px|height:1px|opacity:0|pointer-events:none|visibility:hidden|overflow:hidden'.split('|').map((s) => s.split(':'));

  const skinOf = (w) => (w && Object.hasOwn(w, '__agPrismCapsuleSkin') ? w.__agPrismCapsuleSkin : w?.__agPrismCapsuleSkin || globalRoot?.__agPrismCapsuleSkin || (typeof window !== 'undefined' ? window.__agPrismCapsuleSkin : null) || skinDep || null);
  const hasSkin = (w = gW()) => { const s = skinOf(w); return !!(s && isFn(s.createFallbackDom) && isFn(s.paintFallbackDom) && s.TIER_CSS); };
  const speedCardOf = (w) => w?.__agCsTelemetrySpeedCard || globalRoot?.__agCsTelemetrySpeedCard || (typeof window !== 'undefined' ? window.__agCsTelemetrySpeedCard : null) || speedCardDep || null;
  const qKind = (g) => skinOf()?.qKind?.(g) || 'other';
  const chooseQuotaGroupFallback = (gs, m) => skinOf()?.chooseQuotaGroupFallback?.(gs, m) || null;
  const normLang = (raw, win) => {
    let v = String(raw || '').trim();
    if (!v || v.toLowerCase() === 'auto') {
      const nv = win && 'navigator' in win ? win.navigator : (typeof navigator !== 'undefined' ? navigator : null);
      v = String(nv?.languages?.[0] || nv?.language || '').trim();
    }
    if (!v || v.toLowerCase() === 'auto') return 'en';
    const ic = win?.__agCsI18nCore || globalRoot?.__agCsI18nCore;
    return isFn(ic?.normalizeLanguage) ? ic.normalizeLanguage(v, 'en') : (speedCardOf(win)?.normalizeLang?.(v, win) || 'en');
  };

  function stepTier(cur, w, cuts) {
    let t = cur;
    while (t < cuts.length && w < cuts[t]) t++;
    while (t > 0 && w >= cuts[t - 1] + 12) t--;
    return t;
  }
  const readEntryW = (e) => (isArr(e?.borderBoxSize) ? e.borderBoxSize[0] : e?.borderBoxSize)?.inlineSize
    ?? (isArr(e?.contentBoxSize) ? e.contentBoxSize[0] : e?.contentBoxSize)?.inlineSize ?? e?.contentRect?.width;

  function isConn(d, e) {
    if (!e || e.isConnected === !1) return !1;
    if (e.isConnected === !0) return !0;
    if (!e.parentNode && !e.parentElement) return !1;
    if (d && isFn(d.getElementById) && e.id && !isFn(d.querySelectorAll)) { const b = d.getElementById(e.id); if (b && b !== e) return !1; }
    return !0;
  }
  function isVisHost(e) {
    for (let c = e; c && (c.nodeType == null || c.nodeType === 1); c = c.parentElement) {
      if (c.hidden || c.inert || c.hasAttribute?.('hidden') || c.hasAttribute?.('inert')
        || gA(c, 'aria-hidden') === 'true' || c.style?.display === 'none' || c.style?.visibility === 'hidden') return !1;
    }
    return !!e;
  }
  function isConv(d, w, anc) {
    if (!d || anc?.closest?.('.agy-home')) return !1;
    const h = qs(d, HS);
    if (h && (isVisHost(h) || [...qsa(d, HS) || []].some((e) => e !== h && isVisHost(e)))) return !1;
    const pn = w?.location?.pathname;
    return !(isStr(pn) && pn && !/\/c\/[0-9a-f-]{8,}/i.test(pn) && !qs(d, CV_S) && !anc?.closest?.(CID_S) && !qs(d, CID_S));
  }
  function findExtBars(d) {
    if (!d) return [];
    const s = new Set(), add = (e) => { if (e && (e.id === BI || String(e.id || '').startsWith(BI) || gA(e, 'data-ag-pulse-bar') === 'true')) s.add(e); };
    try { for (const e of qsa(d, `#${BI},[id^="${BI}"],[data-ag-pulse-bar="true"]`) || []) add(e); } catch {}
    add(d.getElementById?.(BI));
    return [...s];
  }
  const usableExtBar = (d, b, allowBody = !1) => !!(b && gA(b, FA) !== '1' && isConn(d, b) && gA(b, HA) !== '1' && gA(b, 'data-layout') !== 'blocked'
    && b.hidden !== !0 && b.style?.display !== 'none' && (allowBody || !d?.body || (b.parentElement !== d.body && b.parentNode !== d.body)) && !b.closest?.('.agy-home'));
  const isHidAnc = (e) => !e || e.hidden === !0 || e.style?.display === 'none' || !!e.closest?.(HA_S);
  const isTxtWrap = (p) => { if (!p) return !0; const c = String(p.className || '').trim(); return !!(c && /\bmin-w-0\b/.test(c) && !/\b(?:flex|inline-flex|agy-composer-footer)\b/.test(c)); };
  const canUseMb = (mb, d, w, kC) => { const a = mb?.parentElement; return a && !isHidAnc(mb) && !isTxtWrap(a) && (kC || isConv(d, w, mb)) ? a : null; };

  function findAnchors(d, w, kC = !1) {
    if (!d || (!kC && !isConv(d, w))) return [];
    const out = [], sn = new Set(), bm = new Map(), iF = (e) => /\bagy-composer-footer\b/.test(String(e.className || ''));
    for (const ft of qAll(d, FT_S)) {
      if (!ft || sn.has(ft) || isHidAnc(ft) || (!kC && !isConv(d, w, ft))) continue;
      const bx = ft.closest?.(IB_S) || null;
      if (bx) {
        const pv = bm.get(bx);
        if (pv) {
          if (iF(ft) && !iF(pv)) { const i = out.indexOf(pv); if (i >= 0) out[i] = ft; sn.delete(pv); sn.add(ft); bm.set(bx, ft); }
          continue;
        }
        bm.set(bx, ft);
      }
      sn.add(ft); out.push(ft);
    }
    if (out.length) return out;
    for (const mb of qAll(d, MS_S)) { const a = canUseMb(mb, d, w, kC); if (a && !sn.has(a)) { sn.add(a); out.push(a); } }
    return out;
  }
  function hasAnyAnchor(d, w, kC = !1) {
    if (!d || (!kC && !isConv(d, w))) return !1;
    const ft = qs(d, FT_S);
    return (ft && !isHidAnc(ft) && (kC || isConv(d, w, ft))) || !!canUseMb(qs(d, MS_S), d, w, kC);
  }
  function safeInsertBar(anc, el) {
    if (!anc || !el) return !1;
    const k = anc.children || [];
    if (/\bagy-composer-footer\b/.test(String(anc.className || '')) && k.length >= 2 && isFn(anc.insertBefore)) {
      const l = k[k.length - 1];
      if (l && l !== el) { anc.insertBefore(el, l); return !0; }
    }
    anc.appendChild(el);
    return !0;
  }
  function isHoverPopup(e) {
    if (!e || e.tagName === 'BODY' || e.tagName === 'HTML') return !1;
    const h = (n, k) => !!n?.hasAttribute?.(k), f = e.firstElementChild;
    return h(e, HC_A) || h(f, HC_A) || h(f?.firstElementChild, HC_A) || (h(e, 'data-base-ui-portal') && !!qs(e, `[${HC_A}]`));
  }
  const ignNd = (t) => { const e = t?.nodeType === 1 ? t : t?.parentElement; return !!(e && (isHoverPopup(e) || (e.closest && !e.closest(FT_S) && e.closest(IGN_S)))); };

  let reqSeq = 0;

  function createTelemetryController(envOpts) {
    const gW = () => (envOpts && envOpts.window) || (typeof window !== 'undefined' ? window : globalRoot);
    const gD = () => (envOpts && envOpts.document) || gW()?.document || null;
    const gDE = () => gD()?.documentElement;
    const gSC = () => speedCardOf(gW());
    const parseMet = (s) => gSC()?.parseMetrics?.(s) || null;
    const isLE = (s) => !!gSC()?.isLocalEst?.(s);
    const ctxTs = (s) => gSC()?.ctxTs?.(s) ?? NaN;
    const isValidSnap = (c, s, p) => (gSC()?.isValidSnap ? gSC().isValidSnap(c, s, p) : !!(s && typeof s === 'object'));

    let md = 'auto', qm = 'compact', mStr = '', scOn = !1, ordStr = '';
    let wTm = null, rTm = null, pTm = null, swTm = null, bTm = null, bIdx = 0, bGen = 0, bBase = null, bCid = null, cOff = null, pCmAt = 0, wBsy = !1, pxM = !1;
    let hHost = !1, yld = !1, lSg = '', dAt = 0, lHlAt = 0, dOff = null, pOff = null, wrOff = null, lS = null, mApi = null, mRes = null, sObs = null, hTm = null;
    let eLng = '', aH = null, wBl = !1, pSp = !1, bOff = null, bObs = null, eGH = !1;
    const qBox = { q: null }, nav = { lHr: '', lUC: '', pNC: null, pNE: 0, pNA: 0, nEp: 0, pNS: new Set() };
    const PD = new Map(), IF = new Map(), LM = new Map(), IS = new Map(), IH = new WeakMap(), ET = new Map(), SC = new Map(), LS = new WeakMap();

    const cPN = () => gSC()?.clearNavPend?.(nav);
    const syQG = (s, fr = !1) => (gSC()?.syncQuotaGroups ? gSC().syncQuotaGroups(s, qBox, fr) : s);
    const pCS = (c, s) => {
      if (!c || !s || typeof s !== 'object') return;
      s = syQG(s, !1);
      const p = SC.get(c);
      if (p) {
        const sE = isLE(s), pE = isLE(p);
        if (sE && !pE) return;
        if (sE === pE) { const pt = ctxTs(p), nt = ctxTs(s); if (isNum(pt) && isNum(nt) && nt < pt) return; }
      }
      lruSet(SC, c, s, LMX);
    };
    const gCS = (c) => { if (!c || !SC.has(c)) return null; const v = syQG(SC.get(c), !1); lruSet(SC, c, v, LMX); return v; };

    const iV = () => IS.values();
    const lvI = (d = gD()) => { const o = []; for (const it of iV()) if (isConn(d, it.host)) o.push(it); return o; };
    const gPI = () => { const ls = lvI(); return ls.find((it) => it.host.id === PI) || ls[0] || null; };
    const iCO = (it) => !!(it && ((it.xD && !it.xD.hidden) || (it.sD && !it.sD.hidden)));
    const actIn = () => {
      const d = gD(), ls = lvI(d);
      for (const it of ls) if (iCO(it)) return it;
      if (aH && isConn(d, aH)) { const h = IH.get(aH); if (h) return h; }
      const cv = d?.activeElement?.closest?.(CV_S + ',' + IB_S);
      if (cv) for (const it of ls) if (cv === it.anc || cv.contains?.(it.anc)) return it;
      return gPI();
    };
    const syPI = () => {
      const ls = lvI(), p = ls.find((it) => it.host.id === PI) || ls[0] || null;
      for (const it of iV()) {
        if (it === p) { if (it.host.id !== PI) sA(it.host, 'id', PI); }
        else if (it.host.id) { rA(it.host, 'id'); if (it.host.id) it.host.id = ''; }
      }
    };
    const syH = (h) => skinOf(gW())?.syncHostSkin?.(h, gD(), gW());
    const syAH = () => { for (const it of iV()) syH(it.host); for (const b of findExtBars(gD())) syH(b); };
    const pRA = (tier) => {
      const r = tier?.sr?.getElementById?.('context-ring');
      if (!r) return;
      tier.ringTm = clrT(tier.ringTm); syncA(r, 'data-anim', '1');
      tier.ringTm = later(() => { tier.ringTm = null; rA(r, 'data-anim'); }, 320);
    };
    const clrCF = (c) => skinOf(gW())?.clearCardFit?.(c);
    const fitC = (it, c) => skinOf(gW())?.fitCardPopup?.(it, c, gW(), CV_S);

    const apT = (tier, force = !1) => {
      tier.raf = 0;
      const d = gD(), ft = md !== 'off' && tier.anc && isConn(d, tier.anc) ? tier.anc : null;
      const w = tier.hW ? tier.pW : gBR(ft)?.width;
      tier.pW = 0; tier.hW = !1;
      if (!ft || !isNum(w) || w <= 0) return;
      tier.lW = w;
      const pB = tier.lB, fT = FVS[(tier.fT = stepTier(tier.fT, w, FTC))] || '0';
      const bT = TVS[(tier.bT = stepTier(tier.bT, w, qm === 'both' ? BRB : BRC))] || '0', iW = w >= WDC;
      const fitOpen = () => { if (tier.xD && !tier.xD.hidden) fitC(tier, tier.xD); if (tier.sD && !tier.sD.hidden) fitC(tier, tier.sD); };
      if (!force && fT === tier.lF && gA(ft, TA) === fT && bT === tier.lB && iW === tier.lD) {
        if (tier.host && gA(tier.host, HA) !== '1') fitOpen();
        return;
      }
      tier.lF = fT; tier.lB = bT; tier.lD = iW; syncA(ft, TA, fT);
      if (tier.host) {
        if (gA(tier.host, HA) !== '1') {
          syncA(tier.host, TA, bT);
          if (pB && pB.includes('5') !== bT.includes('5')) pRA(tier);
          togA(tier.host, 'data-wide', iW); fitOpen();
        }
        return;
      }
      const ex = findExtBars(d), lc = ex.filter((b) => b && (ft.contains?.(b) || b.parentElement === ft)), tCss = skinOf(gW())?.TIER_CSS || '';
      for (const b of (lc.length ? lc : ET.size <= 1 ? ex : [])) {
        if (!b || gA(b, HA) === '1') continue;
        syncA(b, TA, bT); syH(b);
        if (tCss && b.shadowRoot && !qs(b.shadowRoot, `style[${TSA}="1"]`)) {
          try { const st = d.createElement('style'); sA(st, TSA, '1'); st.textContent = tCss; b.shadowRoot.appendChild(st); } catch {}
        }
      }
    };

    const gBus = () => { const w = gW(); return w?.__agDomBus || w?.__agPrismDomBus || null; };
    const subMo = (id, root, opt, fn, pri) => {
      const b = gBus(), w = gW();
      if (b?.subscribe) return { disconnect: b.subscribe(id, fn, { doc: gD(), win: w, priority: pri, observeOptions: opt }) };
      if (!isFn(w?.MutationObserver) || !root) return null;
      const mo = new w.MutationObserver(fn);
      try { mo.observe(root, opt); } catch {}
      return mo;
    };
    const scT = (tier, es) => {
      if (es && typeof es.length === 'number') {
        let rw = NaN;
        for (let i = es.length - 1; i >= 0; i--) { const w0 = readEntryW(es[i]); if (isNum(w0) && w0 >= 0) { rw = w0; break; } }
        if (isNum(rw)) { tier.pW = rw; tier.hW = !0; }
      } else tier.hW = !1;
      if (!tier.raf && md !== 'off') {
        const w = gW();
        if (w?.requestAnimationFrame) {
          let rn = !1;
          const id = w.requestAnimationFrame(() => { rn = !0; apT(tier, !1); });
          tier.raf = rn ? 0 : id;
        } else apT(tier, !1);
      }
    };
    const eWR = () => {
      const w = gW();
      if (!wrOff && w && isFn(w.addEventListener)) {
        wrOff = on(w, 'resize', () => { for (const it of iV()) scT(it, null); for (const et of ET.values()) scT(et, null); }, { passive: !0 });
      }
    };
    const atT = (tier) => {
      const w = gW();
      if (!w || !tier?.anc || md === 'off') return;
      if (!tier.ro) {
        const b = gBus();
        if (b?.observeSize) {
          try { tier.ro = { disconnect: b.observeSize(tier.anc, (sz, en) => scT(tier, [en || { borderBoxSize: [{ inlineSize: sz.width }] }])) }; } catch {}
        } else if (isFn(w.ResizeObserver)) {
          try { tier.ro = new w.ResizeObserver((es) => scT(tier, es)); tier.ro.observe(tier.anc); } catch {}
        }
      }
      eWR();
      if (!tier.lB || !tier.ro) apT(tier, !0);
    };
    const dtT = (tier) => {
      if (!tier) return;
      try {
        if (tier.raf) gW()?.cancelAnimationFrame?.(tier.raf);
        tier.ringTm = clrT(tier.ringTm); tier.ro?.disconnect?.();
        rA(tier.anc, TA); if (tier.host) rA(tier.host, 'data-wide');
      } catch {}
      Object.assign(tier, { raf: 0, ro: null, fT: 0, bT: 0, pW: 0, hW: !1, lW: 0, lF: '', lB: '', lD: !1 });
    };
    const reT = () => { for (const r of [...iV(), ...ET.values()]) { r.bT = 0; if (r.lW > 0) { r.pW = r.lW; r.hW = !0; } apT(r, !0); } };
    const cET = () => { for (const et of ET.values()) dtT(et); ET.clear(); };
    const cTr = () => {
      for (const it of iV()) dtT(it);
      cET();
      if (wrOff) wrOff = cTry(wrOff);
      for (const b of qsa(gD(), `#${PI},[${PA}],#${BI},[id^="${BI}"],[data-ag-pulse-bar]`) || []) {
        try { rA(b, TA); rA(b, 'data-wide'); qs(b.shadowRoot, `style[${TSA}="1"]`)?.remove?.(); } catch {}
      }
    };
    const eTO = () => {
      const d = gD();
      if (!d || md === 'off') return;
      if (IS.size > 0) { cET(); for (const it of iV()) atT(it); return; }
      const fts = findAnchors(d, gW(), !0), fs = new Set(fts);
      for (const [anc, et] of ET) if (!fs.has(anc) || !isConn(d, anc)) { dtT(et); ET.delete(anc); }
      for (const ft of fts) { let et = ET.get(ft); if (!et) ET.set(ft, et = mkTier(ft, null)); atT(et); }
    };

    const gLm = () => { const w = gW(); return w ? (w.__agPrismMetricsLast ||= new Map()) : LM; };
    const iRm = () => !!gSC()?.isRemoteHost?.(gW(), gD(), gLm(), lS);
    const pLm = (cid, sn, inc, sig, tr) => {
      const res = gSC()?.recordLastMetrics?.(gLm(), qBox, cid, sn, inc, sig, tr);
      if (!res) return;
      if (res.px !== null) pxM = res.px;
      if (res.resched && pTm !== null) sPl();
    };
    const bHk = () => {
      const w = gW();
      if (!w) return;
      if (!mRes) {
        mRes = (id, pl) => {
          const it = PD.get(id);
          if (!it) return;
          clrT(it.timer); PD.delete(id);
          const fin = (v) => { it.onSettle?.(); it.resolve(v); }, cache = gLm(), ctx = pl?.[QC];
          const prev = cache.get(it.cid || '')?.snap, gPv = () => (it.cid && SC.get(it.cid)) || (!it.cid ? lS : null);
          const stGl = (s) => { if (it.cid) pCS(it.cid, s); if (!lS || !it.cid || actIn()?.cid === it.cid) lS = s; };
          if (!isValidSnap(it.cid, pl, prev?.[QC] === ctx ? prev : null)) {
            return fin(prev?.[QC] === ctx && isValidSnap(it.cid, prev, null) ? prev : null);
          }
          if (ctx && ctx !== cache[QC]) { if (it.context !== cache[QC]) return fin(eSn()); cache.clear(); cache[QC] = ctx; qBox.q = null; }
          if (ctx && ctx !== lS?.[QC]) {
            SC.clear(); lS = null; qBox.q = null;
            for (const ins of iV()) if (ins.snap && ins.snap[QC] !== ctx) apSn(ins, { [QC]: ctx, groups: [] });
          }
          let sy = pl, uc = !1;
          if (pl?.unchanged === !0) {
            if (pl.transport === RP) pxM = !0;
            const ck = it.cid || '', rc = cache.get(ck), pv = rc?.snap || gPv();
            if (pv && pv[QC] === ctx && (!rc || rc.sig === pl.sig)) {
              uc = !0; sy = syQG(pv, !1);
              if (rc) { rc.snap = sy; rc.at = now(); if (isStr(pl.sig) && pl.sig) rc.sig = pl.sig; }
              else pLm(it.cid, sy, it.inc, pl.sig, pl.transport);
              stGl(sy);
            } else sy = eSn();
          }
          if (!uc) {
            if (sy && !isLE(sy) && (sy[QC] || sy.groups?.length > 0)) {
              sy = gSC()?.mergeCarrySnap ? gSC().mergeCarrySnap(sy, gPv(), ctx, qBox) : syQG(sy, !0);
              stGl(sy);
            }
            if (sy && !isLE(sy)) pLm(it.cid, sy, it.inc, pl?.sig, pl?.transport);
          }
          if ((it.syncUi || uc) && sy && !isLE(sy) && sy.speed?.context && IS.size > 0) {
            const d = gD(), ml = IS.size > 1;
            syPN(w, ml);
            for (const ins of iV()) {
              if (!isConn(d, ins.host)) continue;
              const lc = dCd(ins.host, ml);
              if ((it.cid ? (ins.cid === it.cid && lc === it.cid && (ml || !it.ne || it.ne === nav.nEp)) : (!ml && !ins.cid)) && ins.snap !== sy) apSn(ins, sy);
            }
          }
          fin(sy);
        };
      }
      if (w.__agPrismMetricsResolve !== mRes) w.__agPrismMetricsResolve = mRes;
    };

    const cWt = () => { wTm = clrT(wTm); rTm = clrT(rTm); };
    const cSw = () => { swTm = clrT(swTm); };
    const cBs = () => { bGen++; bTm = clrT(bTm); bIdx = 0; bBase = bCid = null; };
    const cPl = () => { pTm = clrT(pTm); };
    const clCW = () => { if (cOff) cOff = cTry(cOff); pCmAt = 0; wBsy = !1; };
    const iBl = () => !!(gD()?.hidden || gA(gDE(), AG + 'win-blur') === '1' || wBl);
    const rdQm = () => { const a = gA(gDE(), QMA); return a === 'both' ? 'both' : a === 'compact' ? 'compact' : ''; };
    const rdMet = () => String(gA(gDE(), MET_ATTR) || '').trim();
    const rdSc = () => !!gSC()?.isSpeedCardEnabled?.(null, gD());
    const cBl = () => { try { bOff?.(); bObs?.disconnect?.(); } catch {} bOff = bObs = null; wBl = pSp = !1; };
    const aOp = () => { for (const it of iV()) if (iCO(it)) return !0; return !1; };
    const hasBs = (d) => !!gSC()?.hasBusyButton?.(d, BSY_S);
    const gPM = () => (iRm() ? ((aOp() || hasBs(gD())) ? 15000 : 20000) : ((aOp() || hasBs(gD())) ? 2800 : (pxM ? 6000 : 5000)));
    const rPoll = () => { if (IS.size && md !== 'off' && !iBl()) sPl(); };
    const sPl = () => {
      cPl();
      if (!IS.size || md === 'off') return;
      if (iBl()) { pSp = !0; return; }
      pSp = !1;
      pTm = later(() => {
        pTm = null;
        if (!IS.size || md === 'off') return;
        if (iBl()) { pSp = !0; return; }
        void refresh({ poll: !0 }).finally(() => { if (pTm === null) rPoll(); });
      }, gPM());
    };
    const syBl = (r) => {
      if (!IS.size || md === 'off') { cPl(); cBs(); pSp = !1; return; }
      if (iBl()) { pSp = !0; cPl(); cBs(); return; }
      const w = pSp;
      pSp = !1;
      if (pTm === null) sPl();
      if (w && r) void refresh();
    };
    const eBl = () => {
      const w = gW(), d = gD();
      if (!w || !d) return;
      if (!bOff && isFn(w.addEventListener)) {
        const u = [
          on(w, 'blur', () => { wBl = !0; syBl(!1); }),
          on(w, 'focus', () => { wBl = !1; syBl(!0); }),
          on(d, 'visibilitychange', () => { const h = !!gD()?.hidden; if (!h) wBl = !1; syBl(!h); }),
          on(w, 'ag-prism-wp-vars-updated', () => { skinOf(gW())?.invalidateWpCache?.(gD()); syAH(); }),
        ];
        bOff = () => { u.forEach(cTry); };
      }
      if (!bObs && d.documentElement) {
        try {
          bObs = subMo('pulse-blur', d.documentElement, {
            childList: !1, subtree: !1, attributes: !0,
            attributeFilter: [AG + 'win-blur', QMA, MET_ATTR, SC_ATTR, ORD_ATTR, AG + 'theme', AG + 'resizing', AG + 'ignore-rm', 'data-ag-wp-live', 'data-ag-wp-tint'],
          }, () => {
            const de = gDE(), b = gA(de, AG + 'win-blur') === '1';
            if (!b) wBl = !1;
            syBl(!b); syAH();
            const q = rdQm(), ms = rdMet(), sa = gA(de, SC_ATTR), or = gA(de, ORD_ATTR);
            let chg = 0;
            if (q && q !== qm) { qm = q; chg = 1; }
            if (ms !== mStr && gA(de, MET_ATTR) !== null) { mStr = ms; chg = 1; }
            if (sa !== null && (sa === '1') !== scOn) {
              scOn = sa === '1'; chg = 1;
              if (!scOn) for (const it of iV()) if (it.sD && !it.sD.hidden) clC(it, !0);
            }
            if (or !== null && String(or).trim() !== ordStr) { ordStr = String(or).trim(); chg = 1; }
            if (chg) {
              for (const it of iV()) { const sn = fSn(it); if (sn) apSn(it, sn); else apM(it); emitBridge(gW(), { event: 'render', data: sn || lS, host: it.host }); }
              reT();
            }
          }, 'high');
        } catch {}
      }
    };

    const cSt = () => { cSw(); hTm = clrT(hTm); try { sObs?.disconnect?.(); pOff?.(); } catch {} sObs = pOff = null; cTr(); };
    const pOr = (d) => {
      const lv = new Set([...iV()].map((it) => it.host));
      for (const e of qsa(d, `[${FA}="1"],#${PI},[${PA}]`) || []) if (!lv.has(e)) try { e.remove(); } catch {}
    };
    const hEx = (bs, kC = !1) => {
      const w = gW(), d = gD();
      if (!w || !d || (!kC && !isConv(d, w))) return !1;
      let sD = !1;
      for (const b of bs || findExtBars(d)) {
        if (!b || gA(b, FA) === '1' || !isConn(d, b) || gA(b, HA) === '1') continue;
        if (usableExtBar(d, b)) { dAt = 0; return !0; }
        sD = !0;
      }
      for (const e of qAll(d, PT_S)) if (usableExtBar(d, e)) { dAt = 0; return !0; }
      for (const e of qAll(d, UM_S)) if (usableExtBar(d, e, !0)) { dAt = 0; return !0; }
      if (sD) return !1;
      const sg = [w.__agPulseRuntimeOwner ? String(w.__agPulseRuntimeOwner) : '', w.__agPulseRuntimeBridge ? 'b' : '', w.__agPulseInlineInstalled && !eGH ? '1' : '', w.agPulseHost && !w.agPulseHost.__prismFallback ? 'h' : ''].join('|');
      if (sg !== '|||') {
        const nw = now();
        if (sg !== lSg) { lSg = sg; dAt = nw; return !0; }
        if (!dAt) dAt = nw;
        return nw - dAt < GM;
      }
      lSg = ''; dAt = 0;
      return !1;
    };
    const setExt = (hide, dE = !1) => {
      const w = gW(), d = gD();
      if (hide && dE && w) { cTry(() => w.__agPulseDispose?.()); w.__agPulseInlineInstalled = !0; eGH = !0; }
      else if (!hide && eGH) { eGH = !1; if (w && !w.__agPulseDispose) w.__agPulseInlineInstalled = !1; }
      for (const b of findExtBars(d)) {
        if (!b || (hide ? gA(b, FA) === '1' : gA(b, HA) !== '1')) continue;
        togA(b, HA, hide);
        const s = b.style;
        if (!s) continue;
        s.removeProperty?.('display');
        if (hide) {
          if (isFn(s.setProperty)) for (const [p, v] of HIDE_PROPS) s.setProperty(p, v, 'important');
          else Object.assign(s, { position: 'fixed', left: '-9999px', opacity: '0', pointerEvents: 'none' });
        } else if (isFn(s.removeProperty)) for (const [p] of HIDE_PROPS) s.removeProperty(p);
        else { s.display = ''; for (const [p] of HIDE_PROPS) s[p === 'pointer-events' ? 'pointerEvents' : p] = ''; }
      }
    };
    const eBr = () => {
      const w = gW();
      if (!w) return;
      bHk();
      mApi ||= { __prismOwned: !0, getMetrics: (i) => rSF(i?.[CK] || '__bridge', i, null, !0), getLatestSnapshot: () => lS };
      w.__agPrismMetricsBridge = mApi;
    };
    const rmH = () => { const w = gW(); if (hHost && w?.agPulseHost?.__prismFallback) delete w.agPulseHost; hHost = !1; };
    const eHs = () => {
      const w = gW();
      if (!w) return;
      eBr();
      if (!w.agPulseHost || !isFn(w.agPulseHost.getMetrics)) {
        w.agPulseHost = {
          __prismFallback: !0, getMetrics: (i) => rSF(i?.[CK] || '__host', i, null, !0),
          getLatestSnapshot: mApi.getLatestSnapshot, getPreferences: () => Promise.resolve({ language: rCL() }),
          setPreferences: (v) => Promise.resolve(v || {}), report: () => {},
        };
        hHost = !0;
      }
    };

    const cHv = (it) => { if (it) { it.hO = clrT(it.hO); it.hC = clrT(it.hC); it.hT = null; } };
    const dIn = (it, nb = !0) => {
      if (!it) return;
      cHv(it); it.pn = null; it.hV = !1; dtT(it);
      try { if (it.xD) it.xD.hidden = !0; if (it.sD) it.sD.hidden = !0; if (nb) emitBridge(gW(), { event: 'dispose', host: it.host }); } catch {}
      try { it.host.remove(); } catch {}
      if (aH === it.host) aH = null;
      IH.delete(it.host); IS.delete(it.anc);
    };
    const uFb = (kB = !1) => {
      cWt(); cSw(); cBs(); cPl(); clCW(); cBl();
      if (dOff) dOff = cTry(dOff);
      if (!kB) {
        cSt();
        for (const it of PD.values()) { clrT(it.timer); it.onSettle?.(); it.resolve(null); }
        PD.clear(); IF.clear(); rmH();
      }
      const d = gD(), n = IS.size;
      for (const it of [...iV()]) dIn(it, !1);
      if (n) emitBridge(gW(), { event: 'dispose' });
      pOr(d); aH = null;
    };

    const syPN = (w, ml = !1) => gSC()?.syncNavPending?.(nav, w, lvI(), gD(), ml) || { uC: !1, cU: '', uU: !1 };
    const dCd = (n, ml = !1) => gSC()?.resolveNavCid?.(nav, n, gW(), ml) || null;

    const eSn = (n = null, cid = '') => {
      const d = gD(), sc = n?.closest?.(CV_S) || d, nw = now(), ck = cid || '', c = sc ? LS.get(sc) : null;
      if (c && c.cid === ck && nw - c.at < 5000) return c.snap;
      let model = 'Gemini 4', ch = 0;
      try {
        const tr = qs(sc, MS_S) || qs(d, MS_S), lb = gA(tr, 'aria-label') || tr?.textContent?.trim();
        if (lb) model = lb;
        const vw = sc && sc !== d ? sc : qs(d, CV_S);
        const ts = qsa(vw, '[data-testid="planner-response-text"],[data-testid="agent-response"],[data-testid="user-message-bubble"]');
        if (ts?.length > 0) {
          const k = mn(4, ts.length);
          let s = 0;
          for (let i = ts.length - k; i < ts.length; i++) s += (ts[i].textContent || '').length;
          ch = rd((s / k) * ts.length);
        }
      } catch {}
      const usedTokens = mx(4200, rd(ch / 3.2) + 8400);
      const snap = gSC()?.buildEstSnap?.(model, usedTokens, nw) || { connection: LE, speed: { model, totalTokens: usedTokens, context: { model, usedTokens, sampledAt: nw } }, groups: [] };
      if (sc) LS.set(sc, { cid: ck, at: nw, snap });
      return snap;
    };
    const gFb = (c, sc) => (c && SC.get(c)) || (!c && lS) || eSn(sc, c);
    const iBy = (o) => !!(o?.force || o?.freshContext || o?.quotaRefresh);
    const rSn = (inp, scN = null, onS = null, sUi = !1) => {
      const w = gW();
      bHk();
      const si = inp && typeof inp === 'object' ? { ...inp } : {};
      delete si.usageSync; delete si.maxAgeMs;
      const cid = isStr(si[CK]) ? si[CK] : null, inc = si[IK] !== !1, fb = () => gFb(cid, scN);
      if (!cid) si.selectLatest ??= !1;
      if (!iBy(si) && !si.includeUsage && !isStr(si.lastSig)) {
        const lr = gLm().get(cid || '');
        si.lastSig = lr?.sig && lr.snap && (!inc || lr.inc) ? lr.sig : '';
        if (si.lastSig) si[QC] = lr.snap[QC];
      }
      if (w && isFn(w[MB])) {
        return new Promise((resolve) => {
          if (PD.size >= mx(8, IS.size * 3)) { onS?.(); resolve(fb()); return; }
          const id = ++reqSeq;
          const timer = setTimeout(() => { PD.delete(id); onS?.(); resolve(fb()); }, si.force || si.quotaRefresh ? 10000 : 4500);
          PD.set(id, { resolve, timer, cid, context: gLm()[QC], onSettle: onS, syncUi: sUi, inc, ne: nav.nEp });
          try { w[MB](JSON.stringify({ id, input: si })); }
          catch { clrT(timer); PD.delete(id); onS?.(); resolve(fb()); }
        });
      }
      onS?.();
      return Promise.resolve(eSn(scN, cid));
    };
    const gSf = () => { const w = gW(); return w ? (w.__agPrismMetricsInflight ||= new Map()) : IF; };
    const rSF = (key, inp, scN, sUi = !1) => {
      const by = iBy(inp), sf = gSf(), cid = isStr(inp?.[CK]) ? inp[CK] : '', inc = inp?.[IK] !== !1;
      const k0 = cid + ':0', k1 = cid + ':1', rk = cid ? (inc ? k1 : k0) : `${key}:${inc ? 1 : 0}`;
      if (!by) {
        const mA = isNum(inp?.maxAgeMs) && inp.maxAgeMs > 0 ? inp.maxAgeMs : 0;
        if (mA) {
          const lr = gLm().get(cid || '');
          if (lr?.snap && !isLE(lr.snap) && (!inc || lr.inc) && now() - lr.at < mA) return Promise.resolve(syQG(lr.snap, !1));
        }
        const hk = sf.has(k1) ? k1 : !inc && sf.has(k0) ? k0 : sf.has(rk) ? rk : '', h = hk && sf.get(hk);
        if (h) {
          return new Promise((r) => {
            let d = 0, tm = null;
            const fin = (v, dl) => { if (d) return; d = 1; clrT(tm); if (dl && sf.get(hk) === h) sf.delete(hk); r(v || gFb(cid, scN)); };
            tm = later(() => fin(0, 1), 4600);
            Promise.resolve(h).then((v) => fin(v, !v), () => fin(0, 1));
          });
        }
      }
      let st = !1, p = null;
      const dn = () => { if (!st) { st = !0; if (p && sf.get(rk) === p) sf.delete(rk); } };
      p = rSn(inp, scN, dn, sUi);
      if (!st) { sf.set(rk, p); p.finally(dn); }
      return p;
    };

    const rCL = () => { const a = gA(gDE(), AG + 'lang'); return normLang((a && a !== 'auto' ? a : '') || (eLng && eLng !== 'auto' ? eLng : ''), gW()); };
    const gStr = () => { const d = skinOf(gW())?.FB_I18N; return d?.[rCL()] || d?.en || {}; };
    const sLb = (sr) => skinOf(gW())?.applyFbLabels?.(sr, gStr());
    const ownSnap = (it) => (it && it.snapCid === it.cid ? it.snap : null);
    const fSn = (it) => ownSnap(it) || (it?.cid ? SC.get(it.cid) || null : lS);
    const apM = (it, m, s5, sW) => {
      const h = it.host, m0 = m === void 0 ? parseMet(mStr) : m, sK = !!(m0 && m0.has('tokens')), sC = !m0 || m0.has('cache');
      if (it.sC) it.sC.hidden = !(!m0 || m0.has('speed'));
      if (it.tC) it.tC.hidden = !(m0 && m0.has('ttft'));
      if (it.cC) it.cC.hidden = !sC && !sK;
      if (it.xC) it.xC.hidden = !(!m0 || m0.has('context'));
      togA(h, 'data-show-speed', m0 && m0.has('speed'));
      togA(h, 'data-show-tok', sK);
      togA(h, 'data-hide-cache', m0 && !sC);
      if (s5 !== void 0) togA(h, 'data-no-q', !s5 && !sW);
    };
    const sySC = (it, sn) => {
      const h = scOn && it?.sD && gSC();
      if (!h) return;
      const d = gD(), l = { ...gStr(), lang: rCL() };
      try { h.ensureSpeedCardRows?.(d, it.sD, l); if (sn) h.syncSpeedCard?.(it.sr, sn, l, { doc: d }); } catch {}
    };
    const clrUI = (it) => { if (it) { it.snap = it.snapCid = null; it.pAt = 0; apSn(it, null, 1); } };
    const swIt = (it, nC) => { it.cid = nC; it.rG++; const c = nC ? gCS(nC) : null; if (c) apSn(it, c); else clrUI(it); };

    const apSn = (it, sn, clr = 0) => {
      if (!it?.sr || !it.host || (!clr && (!sn || !isValidSnap(it.cid, sn, ownSnap(it))))) return;
      if (clr) sn = { groups: [] };
      else {
        sn = syQG(sn, !1);
        it.pAt = now(); it.snap = sn; it.snapCid = it.cid;
        if (it.cid) pCS(it.cid, sn);
        const act = actIn();
        if (!lS || !act || act === it) lS = sn;
      }
      const mSet = parseMet(mStr);
      const qRes = skinOf(gW())?.paintFallbackDom?.(it, sn, clr, { win: gW(), str: gStr(), mSet, qm, isLe: isLE(sn), cardOpen: iCO(it) });
      apM(it, mSet, qRes?.s5 ?? !1, qRes?.sW ?? !1);
      sySC(it, clr ? null : sn);
      if (!clr) emitBridge(gW(), { event: 'render', data: sn, host: it.host, [CK]: it.cid });
    };

    const tCd = (it, c) => {
      const k = gA(c, 'data-card') || (c === it.sC ? 'speed' : c === it.tC ? 'ttft' : '');
      return gSC()?.resolveChipTargetCard?.(k, scOn, it.sD, it.xD) || it.xD;
    };
    const aCh = (it) => [it.fC, it.wC, it.sC, it.tC, it.cC, it.xC].filter(Boolean);
    const clC = (it, nt = !1) => {
      if (!it) return !1;
      cHv(it); it.pn = null; it.hV = !1;
      if (!iCO(it)) return !1;
      [it.xD, it.sD].forEach((cd) => { if (cd) { cd.hidden = !0; clrCF(cd); } });
      aCh(it).forEach((c) => sA(c, AE_A, 'false'));
      if (nt) emitBridge(gW(), { event: 'card', host: it.host, open: !1 });
      if (pTm !== null) sPl();
      return !0;
    };
    const opC = (it, cd, b, pn) => {
      if (!it || !cd) return;
      if (cd === it.sD && !scOn) cd = it.xD;
      cHv(it); aH = it.host; it.nT = !0; rA(it.fC, 'title'); rA(it.wC, 'title');
      for (const o of iV()) if (o !== it) clC(o, !1);
      if (it.sD) it.sD.hidden = !0;
      if (it.xD) it.xD.hidden = !0;
      aCh(it).forEach((c) => sA(c, AE_A, 'false'));
      if (cd === it.sD && scOn) sySC(it, ownSnap(it));
      cd.hidden = !1;
      if (b) sA(b, AE_A, 'true');
      it.pn = pn ? cd : null; it.hV = !pn;
      void rIn(it);
      emitBridge(gW(), { event: 'card', host: it.host, open: !0, [CK]: it.cid, data: ownSnap(it) });
      const rf = gW()?.requestAnimationFrame;
      if (isFn(rf)) rf(() => fitC(it, cd)); else { fitC(it, cd); later(() => fitC(it, cd), 0); }
      if (pTm !== null) sPl();
    };
    const eDC = (d) => {
      if (!dOff && d && isFn(d.addEventListener)) {
        dOff = on(d, 'click', (ev) => { for (const it of iV()) if (ev?.target !== it.host && !it.host.contains?.(ev?.target)) clC(it, !0); });
      }
    };
    const iSR = (it, rC, rG, nE) => IS.get(it.anc) !== it || !isConn(gD(), it.host) || rG !== it.rG || (nE !== void 0 && nE !== nav.nEp) || it.cid !== rC || dCd(it.host, IS.size > 1) !== rC;
    const apF = (it, sn) => !(sn && sn === it.snap && it.pAt && now() - it.pAt < 30000) && apSn(it, sn);
    const rIn = async (it) => {
      const d = gD();
      if (!it || !d || !isConn(d, it.host) || md === 'off') return null;
      const ml = IS.size > 1;
      syPN(gW(), ml);
      const nE = nav.nEp, cid = dCd(it.host, ml);
      if (cid !== it.cid) { it.cid = cid; it.rG++; }
      const rg = it.rG, sn = await rSF(cid || `__inst_${rg}`, { [CK]: cid, force: !1, [IK]: iCO(it) }, it.host);
      if (!iSR(it, cid, rg, nE)) apF(it, sn);
      return sn;
    };

    const cBI = (d, anc) => {
      const sk = hasSkin(gW()) ? skinOf(gW()) : null;
      const parts = sk?.createFallbackDom?.(d, HOST_ATTRS, gStr());
      const srK = parts?.sr?.children || parts?.sr?.childNodes;
      if (!parts || !parts.host || !parts.sr || (srK && srK.length === 0)) return null;
      const { host, sr, fC, wC, xD, sD } = parts;
      const it = { ...mkTier(anc, host), ...parts, sr, pn: null, hV: !1, hO: null, hC: null, hT: null, nT: !1, cid: null, snap: null, lG: null, rG: 0 };
      const mA = () => { aH = host; };
      const tg = (cd, b) => (cd && !cd.hidden && it.pn === cd ? clC(it, !0) : opC(it, cd, b, !0));
      const oE = (b) => {
        if (b === fC || b === wC) { it.nT = !0; rA(fC, 'title'); rA(wC, 'title'); }
        it.hC = clrT(it.hC);
        const cd = tCd(it, b);
        if (cd && !it.pn && cd.hidden && md !== 'off' && (it.hO === null || it.hT !== cd)) {
          it.hO = clrT(it.hO); it.hT = cd;
          it.hO = later(() => {
            it.hO = it.hT = null;
            const tc = tCd(it, b);
            if (tc && md !== 'off' && isConn(gD(), it.host) && !it.pn && tc.hidden) opC(it, tc, b, !1);
          }, HOM);
        }
      };
      const oL = () => {
        it.hO = clrT(it.hO); it.hT = null;
        if (!it.pn && it.hV && iCO(it) && it.hC === null) {
          it.hC = later(() => { it.hC = null; if (!it.pn && it.hV && iCO(it)) clC(it, !0); }, HCM);
        }
      };
      const EV = ['pointerenter', 'mouseenter'], LV = ['pointerleave', 'mouseleave'];
      on(host, 'pointerdown', mA); on(host, 'focusin', mA);
      for (const c of aCh(it)) {
        onM(c, EV, () => oE(c)); onM(c, LV, oL);
        on(c, 'click', (e) => { e?.stopPropagation?.(); tg(tCd(it, c), c); });
      }
      for (const cd of [xD, sD].filter(Boolean)) {
        onM(cd, EV, () => { it.hC = clrT(it.hC); }); onM(cd, LV, oL);
        on(cd, 'pointerdown', () => { if (it.hV && !cd.hidden) { cHv(it); it.pn = cd; it.hV = !1; } });
        on(cd, 'click', () => later(() => fitC(it, cd), 0));
      }
      safeInsertBar(anc, host); IS.set(anc, it); IH.set(host, it);
      syH(host); apM(it); atT(it);
      const iCid = dCd(host, IS.size > 1);
      if (iCid) { it.cid = iCid; const c = gCS(iCid); if (c) apSn(it, c); }
      return it;
    };
    const recB = (d) => {
      const w = gW();
      if (!d || !w) return { mounted: !1, added: [], reseated: [] };
      const ancs = findAnchors(d, w, !0), aS = new Set(ancs);
      for (const [a, it] of [...IS.entries()]) if (!aS.has(a) || !isConn(d, a)) dIn(it, !0);
      const added = [], reseated = [];
      for (const a of ancs) {
        const ex = IS.get(a);
        if (ex) {
          if (!isConn(d, ex.host) || ex.host.parentElement !== a) try { safeInsertBar(a, ex.host); reseated.push(ex); } catch {}
          atT(ex);
        } else { const cr = cBI(d, a); if (cr) added.push(cr); }
      }
      syPI(); pOr(d);
      if (IS.size) { cET(); eDC(d); enCW(d); yld = !1; }
      else { if (dOff) dOff = cTry(dOff); clCW(); cBs(); cPl(); }
      [...added, ...reseated].forEach((x) => emitBridge(w, { event: 'mount', host: x.host }));
      return { mounted: IS.size > 0, added, reseated };
    };

    const aChg = (d) => {
      const a = findAnchors(d, gW(), !0);
      if (a.length !== IS.size) return !0;
      for (const x of a) { const it = IS.get(x); if (!it || !isConn(d, it.host) || it.host.parentElement !== x) return !0; }
      return !1;
    };
    const armB = (sc = null, cH = null, ds = null) => {
      if (md === 'off' || iBl() || !IS.size) return !1;
      const b = sc ? gBV(sc) : null, ins = (b && IH.get(b)) || actIn();
      const cid = (isStr(cH) && GRE.test(cH) ? cH : null) || dCd(sc || ins?.host, IS.size > 1) || ins?.cid || null;
      const p = ins?.snap?.speed?.context || (cid && SC.get(cid)?.speed?.context) || lS?.speed?.context, sq = ds?.length ? ds : BST;
      cBs();
      const gn = bGen; bCid = cid; bBase = gSC()?.readCtxState?.(p) || null;
      const tk = () => {
        if (gn !== bGen) return;
        bTm = null;
        if (md === 'off' || iBl() || !IS.size) return cBs();
        const tg = bCid;
        void refresh({ immediate: !0, freshContext: !0, cascadeId: tg }).then((s) => {
          if (gn !== bGen || bCid !== tg) return;
          if (gSC()?.isCompactDrop?.(bBase, s) || bIdx >= sq.length) return cBs();
          bTm = later(tk, sq[bIdx++]);
        }).catch(() => { if (gn === bGen) cBs(); });
      };
      bTm = later(tk, sq[bIdx++]);
      return !0;
    };
    const enCW = (d) => {
      const w = gW();
      if (cOff || !d || md === 'off') return;
      wBsy = hasBs(d);
      const hP = () => pCmAt && now() - pCmAt < 4000, rdIn = (n) => gSC()?.readInputText?.(n, IB_S) || '';
      const u = [
        on(d, 'keydown', (ev) => {
          if (md !== 'off' && ev?.key === 'Enter' && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.isComposing && ev.target?.closest?.(IB_S + ',[contenteditable="true"],textarea')) {
            const x = rdIn(ev.target);
            if (CMP_RE.test(x) || (hP() && (!x || CMP_RE.test(x)))) { pCmAt = 0; armB(ev.target); }
          }
        }, !0),
        on(d, 'click', (ev) => {
          const t = ev?.target;
          if (md === 'off' || !t?.closest) return;
          const o = t.closest(SLO_S);
          if (o && /^\s*\/?compact(?:\s|$)/i.test(String(o.textContent || ''))) { pCmAt = now(); armB(t, null, [700, 1100, 1500, 2000]); return; }
          const b = t.closest(SND_S);
          if (b && (CMP_RE.test(rdIn(b)) || hP())) { pCmAt = 0; armB(b); }
        }, !0),
        on(w, 'ag-prism:compact', (ev) => { if (md !== 'off') armB(null, ev?.detail?.conversationId || null, ev?.detail?.delays || null); }),
      ];
      cOff = () => { u.forEach(cTry); };
    };
    const sSR = (tC) => {
      cPl(); cSw(); cBs();
      swTm = later(() => { swTm = null; if (md !== 'off' && IS.size) void refresh({ immediate: !0, cascadeId: tC }).finally(rPoll); }, SWM);
    };
    const chkSw = (d, w, fR = !1) => {
      const { uC, cU, uU } = syPN(w, IS.size > 1);
      if (!IS.size) return !1;
      const ml = IS.size > 1;
      let sw = !1, tC = null;
      for (const it of lvI(d)) {
        const nC = !ml && (fR || uU) && cU ? cU : dCd(it.host, ml);
        if (nC !== it.cid) { sw = !0; tC = nC; swIt(it, nC); }
        else if (fR && uC) { sw = !0; tC = nC; it.rG++; }
      }
      if (sw) sSR(tC);
      return sw;
    };
    const clrH = (f, u) => { yld = !1; if (u || IS.size) uFb(!0); setExt(md !== 'auto' && md !== 'off', f); };
    const handleExtMode = (unmountTiered = !0) => {
      if (md === 'on') { setExt(!0, !0); return !1; }
      setExt(!1, !1);
      if (!hEx(null, !0)) return !1;
      yld = !0;
      if (unmountTiered || IS.size) uFb(!0);
      eTO();
      return !0;
    };
    const eSO = () => {
      const w = gW(), d = gD();
      if (!w || !d || md === 'off') return;
      lHrSync();
      const rH = () => {
        hTm = null; lHlAt = now();
        if (md === 'off') return;
        const dc = gD(), wn = gW();
        if (!dc || !wn) return;
        if (!isConv(dc, wn)) { clrH(!1, 0); return; }
        if (handleExtMode(!1)) return;
        if (IS.size) { const r = recB(dc), sw = chkSw(dc, wn, !1); if (r.added.length && !sw) void refresh(); else if (IS.size) eTO(); }
        else if ((md === 'on' || wTm === null) && findAnchors(dc, wn, !0).length) mFb();
      };
      const sH = (f = !1) => { if (md !== 'off' && hTm === null) hTm = later(rH, f || now() - lHlAt >= 180 ? 45 : 180); };
      if (!sObs && (d.body || d.documentElement)) {
        sObs = subMo('pulse-seat', d.body || d.documentElement, { childList: !0, subtree: !0, attributes: !0, attributeFilter: [CID_A] }, (rs) => {
          if (md === 'off') return;
          if (isArr(rs) && rs.length) {
            const iA0 = (l) => { if (l) for (let j = 0; j < l.length; j++) if (!ignNd(l[j])) return !1; return !0; };
            let rl = !1;
            for (const r of rs) {
              const a = r?.addedNodes, rm = r?.removedNodes;
              if ((r?.type === 'attributes' && r?.attributeName === CID_A) || (!ignNd(r?.target) && !(((a?.length || 0) + (rm?.length || 0)) && iA0(a) && iA0(rm)))) { rl = !0; break; }
            }
            if (!rl) return;
          }
          const dc = gD(), wn = gW(), inC = isConv(dc, wn);
          let bs = null;
          const gB = () => bs || (bs = findExtBars(dc)), vB = (b) => b && gA(b, HA) !== '1';
          if (!inC) { if (IS.size || gB().some(md === 'auto' ? (b) => b && gA(b, HA) === '1' : vB)) sH(!0); return; }
          if (IS.size) {
            if (md === 'auto' && hEx(gB(), !0)) { sH(!0); return; }
            const nB = hasBs(dc);
            if (wBsy && !nB) { wBsy = !1; armB(null, null, [180, 650, 1100]); } else wBsy = nB;
            const sw = chkSw(dc, wn, !1);
            if (aChg(dc)) { sH(sw); return; }
            if (sw) return;
          } else if (wTm === null && !hEx(gB(), !0) && hasAnyAnchor(dc, wn, !0)) { sH(!0); return; }
          if (hTm !== null) return;
          const eMT = gB().some((b) => vB(b) && b.shadowRoot && !qs(b.shadowRoot, `style[${TSA}="1"]`));
          let dE = !1;
          for (const a of ET.keys()) if (!isConn(dc, a)) { dE = !0; break; }
          if (dE || eMT || (md === 'on' && gB().some((b) => vB(b) && gA(b, FA) !== '1'))) sH(!1);
        }, 'low');
      }
      if (!pOff) {
        const oR = () => {
          if (md === 'off') return;
          const dc = gD(), wn = gW();
          if (!dc || !wn) return;
          if (!isConv(dc, wn) || !IS.size) { sH(!0); return; }
          chkSw(dc, wn, !0);
          if (aChg(dc)) sH(!0);
        };
        const hk = skinOf(w)?.hookHistory?.(w, oR);
        const os = [isFn(w.addEventListener) ? onM(w, ['popstate', 'hashchange'], oR) : null, hk].filter(Boolean);
        if (os.length) pOff = () => { os.forEach(cTry); };
      }
    };
    const lHrSync = () => { const w = gW(), sc = gSC(); if (!nav.lHr && sc?.routeKey) nav.lHr = sc.routeKey(w); if (!nav.lUC && sc?.extractUrlCid) nav.lUC = sc.extractUrlCid(w) || ''; };

    async function refresh(opts) {
      const w = gW(), d = gD();
      if (!envOpts && w?.__agPrismTelemetry && w.__agPrismTelemetry !== api) { uFb(); return null; }
      if (!isConv(d, w)) { clrH(!1, 1); return null; }
      if (handleExtMode(!0)) return null;
      if (md !== 'off' && (IS.size || ((md === 'on' || !hEx(null, !0)) && wTm === null && findAnchors(d, w, !0).length))) recB(d);
      if (!IS.size) return null;
      if (opts?.immediate) cSw();
      eTO();
      const lv = lvI(d);
      if (!lv.length) return null;
      wBsy = hasBs(d);
      const ml = lv.length > 1;
      syPN(w, ml);
      const nE = nav.nEp, fc0 = !!opts?.force, fc = !!opts?.freshContext, iP = !!opts?.poll;
      const hC = !ml && isStr(opts?.cascadeId) && GRE.test(opts.cascadeId) ? opts.cascadeId : null, rBK = new Map(), pl = [];
      for (let i = 0; i < lv.length; i++) {
        const it = lv[i], nC = hC || dCd(it.host, ml);
        if (nC !== it.cid) swIt(it, nC); else if (fc) it.rG++;
        const key = it.cid || `__pane_${i}`, op = iCO(it);
        pl.push({ it, rC: it.cid, rG: it.rG, nE, key });
        if (!rBK.has(key)) {
          rBK.set(key, rSF(key, {
            [CK]: it.cid, force: fc0, [IK]: op, ...(fc ? { freshContext: !0 } : {}),
            ...(iP && !fc0 && !fc ? { maxAgeMs: iRm() ? ((op || wBsy) ? 14000 : 18000) : ((op || wBsy) ? 2400 : 4500) } : {}),
          }, it.host));
        }
      }
      const sns = new Map();
      await Promise.all([...rBK.entries()].map(async ([k, p]) => { sns.set(k, await p); }));
      let aS = null;
      const act = actIn();
      for (let i = 0; i < pl.length; i++) {
        const { it, rC, rG, nE: rE, key } = pl[i], sn = sns.get(key) || null;
        if (iSR(it, rC, rG, rE)) continue;
        apF(it, sn);
        if (it === act || (!act && i === 0)) aS = sn;
      }
      return aS ?? lS;
    }

    function mFb() {
      const w = gW(), d = gD();
      if (!w || !d || (typeof d.attachShadow === 'undefined' && !isFn(d.createElement))) return !1;
      if (!envOpts && w.__agPrismTelemetry && w.__agPrismTelemetry !== api) { uFb(); return !1; }
      if (md === 'off' || !hasSkin(w)) { if (!hasSkin(w)) uFb(); return !1; }
      if (!isConv(d, w)) { clrH(!1, 1); eSO(); return !1; }
      if (md === 'on') setExt(!0, !0);
      else if (hEx(null, !0)) { yld = !0; uFb(!0); eSO(); return !1; }
      const r = recB(d);
      eSO();
      if (!r.mounted) return !1;
      eHs(); eTO(); eBl();
      const sc = gSC();
      if (sc?.routeKey) nav.lHr = sc.routeKey(w);
      if (sc?.extractUrlCid) nav.lUC = sc.extractUrlCid(w) || '';
      if (r.added.length || pTm === null) { void refresh(); sPl(); }
      return !0;
    }

    const getBars = () => lvI().map((it) => it.host);
    const gBV = (n) => {
      const d = gD();
      if (!n || !d) return null;
      const x = IH.get(n);
      if (x && isConn(d, x.host)) return x.host;
      const cv = n.matches?.(CV_S + ',' + IB_S + ',.agy-composer-footer') ? n : n.closest?.(CV_S + ',' + IB_S + ',.agy-composer-footer');
      if (cv) {
        for (const it of lvI(d)) if (cv === it.anc || cv.contains?.(it.anc) || it.anc.contains?.(cv)) return it.host;
        const ex = qs(cv, `#${BI},[data-ag-pulse-bar="true"]`);
        if (ex && usableExtBar(d, ex)) return ex;
      }
      return null;
    };
    const setActiveBar = (t) => {
      const d = gD();
      if (!t) { aH = null; return null; }
      const h = IH.has(t) ? t : gBV(t);
      if (!h || !isConn(d, h)) return null;
      const it = IH.get(h);
      aH = h;
      emitBridge(gW(), { event: 'focus', host: h, [CK]: it?.cid, data: ownSnap(it) });
      return h;
    };
    const getSnapshotForBar = (x) => (!x ? (actIn()?.snap || lS) : isStr(x) ? (SC.get(x) || (lS && isValidSnap(x, lS, null) && lS.speed?.[CK] === x ? lS : null)) : fSn(IH.get(x) || IH.get(gBV(x))));
    const getState = () => {
      const n = lvI().length, m = n > 0 && hasSkin(gW()), bl = iBl();
      if (m && bl && pTm !== null) { pSp = !0; cPl(); }
      return {
        mode: md, quotaMode: qm, telemetryMetrics: mStr, telemetrySpeedCard: scOn, telemetryCardOrder: ordStr,
        mountedFallback: m, mountedCount: n, waitingForExternal: wTm !== null,
        yieldedToExternal: !!(md === 'auto' && (yld || hEx())), hasExternal: hEx(),
        pollSuspended: !!(m && (pSp || bl)), pollIntervalMs: m && pTm !== null ? gPM() : 0,
      };
    };

    function sync(cfg) {
      const csv = (v) => (isArr(v) ? v.join(',') : String(v || '')).trim();
      if (cfg && isStr(cfg.language) && cfg.language) eLng = cfg.language.trim().toLowerCase() === 'auto' ? '' : normLang(cfg.language, gW());
      const pQm = qm, pMs = mStr, pOr = ordStr, ho = (k) => cfg && Object.hasOwn(cfg, k), de = gDE();
      if (ho('telemetryQuotaMode')) qm = cfg.telemetryQuotaMode === 'both' ? 'both' : 'compact';
      else { const a = rdQm(); if (a) qm = a; }
      if (ho('telemetryMetrics')) mStr = csv(cfg.telemetryMetrics); else if (gA(de, MET_ATTR) !== null) mStr = rdMet();
      if (ho('telemetrySpeedCard')) scOn = cfg.telemetrySpeedCard === !0; else if (gA(de, SC_ATTR) !== null) scOn = rdSc();
      if (ho('telemetryCardOrder')) ordStr = csv(cfg.telemetryCardOrder); else if (gA(de, ORD_ATTR) !== null) ordStr = String(gA(de, ORD_ATTR) || '').trim();
      if (!scOn) for (const it of iV()) if (it.sD && !it.sD.hidden) clC(it, !0);
      const raw = cfg?.telemetryModule;
      md = raw === 'on' || raw === 'off' ? raw : 'auto';
      if (IS.size && md !== 'off') {
        for (const it of iV()) {
          sLb(it.sr);
          const sn = fSn(it);
          if (sn) apSn(it, sn); else apM(it);
          if (ordStr !== pOr) emitBridge(gW(), { event: 'render', data: sn || lS, host: it.host });
        }
      }
      if ((qm !== pQm || mStr !== pMs) && md !== 'off' && (IS.size || ET.size)) reT();
      if (md === 'off') { yld = !1; uFb(); setExt(!1); return getState(); }
      eBr(); eSO();
      const d = gD(), w = gW();
      if (!isConv(d, w)) { clrH(!1, 1); eHs(); return getState(); }
      if (md === 'on') { yld = !1; cWt(); if (hasSkin(w)) { setExt(!0, !0); eHs(); mFb(); } else { uFb(); setExt(!1); } return getState(); }
      setExt(!1);
      if (hEx()) {
        yld = !0; uFb(!0); eHs(); eTO();
        if (dAt > 0 && rTm === null) rTm = later(() => { rTm = null; if (md !== 'off' && !hEx()) mFb(); }, GM + 60);
        return getState();
      }
      if (IS.size) { recB(d); if (IS.size) return getState(); }
      if (findExtBars(d).some((b) => b && gA(b, FA) !== '1' && isConn(d, b) && !usableExtBar(d, b))) { cWt(); mFb(); return getState(); }
      if (wTm === null) wTm = later(wTD, isNum(cfg?.__fallbackDelayMs) && cfg.__fallbackDelayMs >= 0 ? cfg.__fallbackDelayMs : WM);
      return getState();
    }
    function wTD() {
      wTm = null;
      if (md !== 'auto') return;
      if (!isConv(gD(), gW())) { clrH(!1, 1); return; }
      if (hEx()) { yld = !0; uFb(!0); eHs(); eTO(); return; }
      mFb();
    }
    function destroy() {
      cWt(); cSw(); cBs(); clCW(); cSt(); uFb(); setExt(!1);
      SC.clear(); IF.clear(); LM.clear();
      const w = gW();
      if (w) {
        w.__agPrismMetricsLast?.clear?.();
        if (mApi && w.__agPrismMetricsBridge === mApi) delete w.__agPrismMetricsBridge;
        if (mRes && w.__agPrismMetricsResolve === mRes) delete w.__agPrismMetricsResolve;
      }
      yld = !1; lSg = ''; dAt = 0; lS = null; nav.lHr = nav.lUC = ''; qBox.q = null; pxM = !1; cPN(); nav.nEp = 0;
    }

    const notifyCompact = (cid = null, delays = null) => armB(null, cid, delays);
    const api = {
      BAR_ID: BI, PRISM_BAR_ID: PI, PRISM_BAR_ATTR: PA, FALLBACK_ATTR: FA, METRICS_BINDING: MB,
      sync, destroy, refresh, notifyCompact, qKind, chooseQuotaGroupFallback,
      getLatestSnapshot: () => actIn()?.snap || lS,
      getSnapshotForBar, getBars,
      getPrimaryBar: () => gPI()?.host || null,
      getActiveBar: () => actIn()?.host || null,
      setActiveBar, getBarForView: gBV, getState, createTelemetryController,
    };
    return api;
  }

  return createTelemetryController();
});
