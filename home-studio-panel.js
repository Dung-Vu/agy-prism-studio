// AGY Prism Studio Home Studio Panel
(function (G) {
  'use strict';
  if (!G) return;

  const STUDIO_STYLE_ID = 'ag-prism-studio-v101-css';
  const isFn = (v) => typeof v === 'function', isFin = (v) => typeof v === 'number' && Number.isFinite(v);
  const toNum = (v) => { const t = typeof v, n = t === 'number' || t === 'bigint' || t === 'string' ? Number(v) : 0; return isFin(n) ? n : 0; };
  const markNoTr = (e) => { if (e?.setAttribute) for (const s of 'translate=no,data-no-translate=true,data-ag-localization-skip=true,data-agy-no-translate=true,data-antigravity-zh-skip=1,data-ag-no-i18n='.split(',')) { const p = s.split('='); e.setAttribute(p[0], p[1]); } return e; };

  const STUDIO_EXTRA_CSS = '.ag-cs-home-panel' + '-body{display:flex;flex-direction:column;gap:12px;box-sizing:border-box;flex:auto;min-height:0;padding:14px;overflow:hidden auto}.' + 'ag-cs-home-panel' + '-head{flex-wrap:wrap;row-gap:8px}.ag-cs-home-tab,.ag-cs-home-range{white-space:nowrap}.ag-cs-home-ws-select{color-scheme:inherit}.ag-cs-home-ws-select option{background:var(--card,#141418);color:var(--foreground,#F2F2F5);}.agy-home{--_a:var(--ag-cs-accent);--_b:1px solid var(--_kb)}.ag-cs-hs-tg,.ag-cs-home-local-note{font-size:11px}.ag-cs-hs-tg,.ag-cs-home-settings-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:24px;border:var(--_b);border-radius:6px;background:var(--_tb);color:var(--foreground);font-family:inherit;font-weight:500;white-space:nowrap;cursor:pointer;&:hover{background:var(--ag-cs-hover-wash)}& svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}}.ag-cs-hs-tg{padding:0 8px;&[aria-pressed="true"]{color:var(--_a);border-color:color-mix(in srgb,currentColor 32%,#0000);background:color-mix(in srgb,currentColor 11%,#0000)}}.ag-cs-home-settings-btn{width:24px;padding:0;color:var(--muted-foreground);&:hover{color:var(--foreground)}}:is(.ag-cs-home-ws-select,.ag-cs-hs-tg,.ag-cs-home-settings-btn,.ag-cs-quota-refresh):focus-visible{outline:2px solid var(--_a);outline-offset:1px}.ag-cs-home-local-note{line-height:1.4;color:var(--muted-foreground);opacity:.86;padding-top:8px;border-top:var(--_b)}html :is(.ag-cs-home-chart-seg,.ag-cs-home-model-swatch)[data-ag-mc]{background-color:var(--_mc-d);}:is(html[data-ag-cs-theme="light"],html>body:is(.theme-light,.light-theme,.light)) :is(.ag-cs-home-chart-seg,.ag-cs-home-model-swatch)[data-ag-mc]{background-color:var(--_mc-l);}';

  const pH = (s) => s.split(' ').map((p) => p.split('/').map((x) => '#' + x));
  const [P_GM, P_CL, P_GP, P_DS, P_OV] = '4F8BFF/2563EB 22D3EE/0891B2 818CF8/4F46E5 2DD4BF/0D9488 93C5FD/1E40AF|F59E0B/D97706 FB7185/E11D48 F97316/C2410C FBBF24/B45309 F43F5E/BE123C|34D399/059669 A3E635/65A30D 4ADE80/16A34A 5EEAD4/0F766E|A78BFA/7C3AED E879F9/C026D3 C084FC/9333EA F472B6/DB2777|38BDF8/0284C7 EC4899/BE185D 84CC16/4D7C0F FB923C/EA580C C4B5FD/6D28D9 FACC15/CA8A04 14B8A6/115E59 94A3B8/475569'.split('|').map(pH);
  const MODEL_CAMP_PALETTES = { gemini: P_GM, claude: P_CL, gpt: P_GP, deepseek: P_DS }, MODEL_ALL_FALLBACKS = [...P_OV, ...P_GM, ...P_CL, ...P_GP, ...P_DS];
  const detectModelCamp = (id) => { const s = String(id || '').toLowerCase(); return /gemini|palm|bard/.test(s) ? 'gemini' : /claude|anthropic|opus|sonnet|haiku/.test(s) ? 'claude' : /gpt|openai|codex|chatgpt|\bo[134](?:-|\b)/.test(s) ? 'gpt' : /deepseek/.test(s) ? 'deepseek' : 'other'; };
  const hslToHex = (hDeg, sPct, lPct) => {
    const h = (((hDeg % 360) + 360) % 360) / 360, s = sPct / 100, l = lPct / 100, q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const ch = (t) => { const k = t < 0 ? t + 1 : t > 1 ? t - 1 : t; return Math.round((k < 1 / 6 ? p + (q - p) * 6 * k : k < 0.5 ? q : k < 2 / 3 ? p + (q - p) * (2 / 3 - k) * 6 : p) * 255).toString(16).padStart(2, '0').toUpperCase(); };
    return '#' + ch(h + 1 / 3) + ch(h) + ch(h - 1 / 3);
  };
  const resolveHomeModelColours = (ids, fbIdx) => {
    const usedD = new Set(), usedL = new Set(), out = {};
    let seq = 0;
    for (const id of [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))].sort()) {
      const camp = detectModelCamp(id);
      let picked = [...(MODEL_CAMP_PALETTES[camp] || []), ...MODEL_ALL_FALLBACKS].find((p) => !usedD.has(p[0]) && !usedL.has(p[1])) || null;
      if (!picked) {
        let h = 2166136261;
        for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
        for (let st = 0, bH = (h >>> 0) % 360; st < 360; st++) {
          const hue = (bH + st * 137.508) % 360, dH = hslToHex(hue, 76, st % 2 ? 54 : 64), lH = hslToHex(hue, 72, st % 2 ? 34 : 42);
          if (!usedD.has(dH) && !usedL.has(lH)) { picked = [dH, lH]; break; }
        }
      }
      usedD.add(picked[0]); usedL.add(picked[1]);
      out[id] = { idx: fbIdx && Number.isInteger(fbIdx[id]) ? fbIdx[id] : seq % 10, dark: picked[0], light: picked[1], camp };
      seq += 1;
    }
    return out;
  };
  const isLightHomeTheme = (d) => d?.documentElement?.getAttribute?.('data-ag-cs-theme') === 'light' || /(?:^|\s)(?:theme-light|light-theme|light)(?:\s|$)/.test(String(d?.body?.className || ''));
  const applyModelSwatchColor = (el, spec, lightNow) => {
    if (!el || !spec) return el;
    el.setAttribute('data-color', String(spec.idx ?? 0));
    el.setAttribute('data-ag-mc', lightNow ? spec.light : spec.dark);
    if (el.style) { if (isFn(el.style.setProperty)) { el.style.setProperty('--_mc-d', spec.dark); el.style.setProperty('--_mc-l', spec.light); } else el.style.background = lightNow ? spec.light : spec.dark; }
    return el;
  };

  const REMOTE_TITLE_RE = /\[(SSH|WSL|Dev Container|Codespaces|Tunnel|Remote):\s*([^\]]+)\]/i;
  const LOCAL_URI_RE = /^(?:file:\/\/|[a-z]:[\\/])/i;
  const decUri = (v) => { const s = String(v || '').trim(); try { return s ? decodeURIComponent(s) : ''; } catch { return s; } };
  const BAD_PROTO = /^(?:__proto__|constructor|prototype)$/i;
  const packScope = (pfx, v) => { const c = decUri(v).toLowerCase().replace(/[^a-z0-9._:@]+/g, '-').replace(/^-|-$/g, '').slice(0, 64); return !c || BAD_PROTO.test(c) ? '' : `${pfx}:${c}`; };
  const mkRem = (k, v) => (/^ssh(?:-remote)?$/i.test(k) ? packScope('ssh', v) : BAD_PROTO.test(k) || BAD_PROTO.test(v) ? '' : packScope('remote', `${k.toLowerCase()}-${v}`));
  const extractScopeFromUri = (u) => { const s = decUri(u), q = s.match(/[?&#]remoteAuthority=([^&#\s]+)/i)?.[1], t = (q || s).replace(/^vscode-remote:\/\//i, ''), m = t.match(/^([a-z0-9_-]+)\+([^/&#?\s]+)/i); return !m || (!q && t === s && (!/^(?:ssh-remote|wsl|(?:dev|attached|k8s)-container|codespaces|tunnel|vsonline)$/i.test(m[1]) || !'/?&#'.includes(t[m[0].length] || ''))) ? '' : mkRem(m[1], m[2]); };
  const normalizeScopeKey = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^local$/i.test(s)) return 'local';
    const pm = s.match(/^(ssh|remote):(.+)$/i);
    if (pm) return packScope(pm[1].toLowerCase(), pm[2]);
    const tm = s.match(REMOTE_TITLE_RE);
    return tm ? mkRem(tm[1], tm[2]) : extractScopeFromUri(s);
  };
  const formatScopeBadge = (sc) => (!sc || sc === 'local' ? '' : sc.startsWith('ssh:') ? 'SSH · ' + sc.slice(4) : sc.startsWith('remote:') ? 'Remote' + (sc.slice(7) ? ' · ' + sc.slice(7) : '') : '');
  const eqId = (a, b) => !!(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());
  const fixRec = (id, r) => {
    if (!r) return r;
    const s = id || r.cascadeId, sp = eqId(r.parentId, s), sr = eqId(r.rootId, s), sc = eqId(r.rootConversationId, s);
    if (!sp && !sr && !sc) return r;
    const o = { ...r };
    if (sp) o.parentId = '';
    if (sr) delete o.rootId;
    if (sc) delete o.rootConversationId;
    if (!o.parentId) o.subagent = false;
    return o;
  };
  const STUDIO_FB = Object.fromEntries(
    `en|subagents|tokens||in|out|Low Quota|Running Low|Healthy|What's up next|||All|Current|Active|History|Local only|Counts saved local sessions only (excludes cloud)|Includes cached usage from archived & deleted sessions
vi|subagent|token||vào|ra|Quota thấp|Còn ít|Dồi dào|Làm gì tiếp theo|||Cả lịch sử|Hiện tại|Hiện có|Lịch sử|Chỉ cục bộ|Chỉ đếm các phiên đã lưu cục bộ (không gồm đám mây)|Bao gồm mức sử dụng đã lưu đệm từ các phiên lưu trữ & đã xóa`.split('\n').map((s) => { const [lang, ...a] = s.split('|'); a[2] ||= 'Swarm'; a[9] ||= ', '; a[10] ||= '?'; return [lang, a]; })
  );
  const normStudioLang = (l) => {
    const c = G.__agCsI18nCore?.normalizeLanguage;
    if (isFn(c)) return c(l, 'en');
    const s = String(l || '').trim();
    if (STUDIO_FB[s]) return s;
    const lo = s.toLowerCase().replace(/_/g, '-');
    return /^(?:vi(?:$|[-_])|vietnamese$|tieng[- ]viet$|tiếng[- ]việt$)/.test(lo) ? 'vi' : 'en';
  };
  const studioFb = (l) => STUDIO_FB[normStudioLang(l)] || STUDIO_FB.en;
  const hasTok = (r, c) => !!(r?.days && (toNum(r.calls) > 0 || Object.values(r.days).some((d) => d && (toNum(d.total || d.tokens) > 0 || (c && toNum(d.calls) > 0)))));
  const sT = (f, m) => G.setTimeout(f, m), cT = (t) => G.clearTimeout(t);
  const hasRealUsage = (r) => hasTok(r, 1), hasPersistedTokens = (r) => hasTok(r), sleep = (ms) => new Promise((r) => sT(r, ms));
  const getDoc = () => (typeof document < 'u' ? document : null), getWin = () => (typeof window < 'u' ? window : G);
  const loadRuntimeMod = (key, relPath) => G[key] || (typeof require === 'function' ? (() => { try { return require(relPath); } catch { return null; } })() : null);
  const getStoreApi = () => loadRuntimeMod('__agPrismHomeStorage', './src/runtime/home-studio-storage.js');
  const getExpandApi = () => loadRuntimeMod('__agPrismHomeExpand', './src/runtime/home-studio-expand.js');

  const createHomeStudioPanelController = (cfg) => {
    const { usageCore, storageUsageCacheKey = 'ag-prism:trajRollup.v1', waitTickMs = 120, getHomeLayout, getLang, uiText, getDisplayName, ensureHooks, canMountRealCanvas, setAttrIfChanged, runGuardedMut } = cfg;
    const scOpt = cfg.scopeKey || '', isHostDead = cfg.isDestroyed;
    let disposed = false;
    const isDestroyed = () => disposed || !!isHostDead?.(), usageRecords = new Map(), replacedGreetings = new Map(), stApi = getStoreApi(), expApi = getExpandApi();
    const isColdRec = (id, r) => (stApi ? stApi.isColdId(id, r) : !!r?._cold);
    let usageLoading = false, usageHasData = false, modelsExpanded = false, wasHero = false, localSaveBlocked = false, isExpanded = false;
    let lastUsageFetchAt = 0, lastQuotaFetchAt = 0, lastQuotaFailAt = 0, lastQuotaTabTriggerAt = 0, lastManualRefreshAt = 0, lastOfflineWaitAt = 0, quotaEpoch = 0, quotaBindingSeq = 0, usageDataEpoch = 0, deferredUsageTimer = 0, heatTipRaf = 0;
    let liveQuotaSnap = null, quotaPending = null, cachedAggData = null, panelSeat = null, panelEl = null, panelBody = null, heatTipEl = null, shownHeatCell = null, pendingHeatCell = null, pendingHeatGrid = null;
    let bookPick = 0.07, activeTab = 'overview', activeRange = 'all', activeWorkspace = 'all', includeArchived = true, detectedCurrentWorkspace = '', lastPanelRenderKey = '', cachedAggKey = '', curScope = 'local';
    const scopePrefKey = 'ag-prism:homeSessionScope.v1', HC = 'ag-cs-home-', QC = 'ag-cs-quota-';
    const mk = (tag, cls, txt, attrs) => {
      if (txt && typeof txt === 'object') { attrs = txt; txt = null; }
      const e = getDoc().createElement(tag);
      if (cls) e.className = cls;
      if (txt != null) e.textContent = txt;
      if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
      return e;
    };
    const sp = (c, t, a) => mk('span', c, t, a), dv = (c, t, a) => mk('div', c, t, a);
    const bt = (c, t, fn, a) => { const e = mk('button', c, t, a); e.type = 'button'; e.addEventListener('click', fn); return e; };
    const ap = (p, ...cs) => { for (const c of cs) if (c) p.appendChild(c); return p; };
    const mkSv = (d, t, a) => { const n = d.createElementNS('http://www.w3.org/2000/svg', t); for (let i = 0; i < a.length; i += 2) n.setAttribute(a[i], a[i + 1]); return n; };
    const setArch = (r, on) => { const o = { ...r }; if (on) o.archived = true; else delete o.archived; return o; };
    const scopeStorageKey = (sc) => (sc && sc !== 'local' ? `${storageUsageCacheKey}:${sc}` : storageUsageCacheKey);
    const wsUrisOf = (s) => {
      const o = [], tm = s?.trajectoryMetadata;
      for (const w of [...(s?.workspaces || tm?.workspaces || []), s?.workspaceUri, s?.workspacePath, tm?.workspaceUri]) {
        const u = String(typeof w === 'string' ? w : w?.workspaceFolderAbsoluteUri || w?.gitRootAbsoluteUri || w?.uri || w?.path || '').trim();
        if (u && !o.includes(u) && o.length < 4) o.push(u);
      }
      return o;
    };
    const detectScope = (entries, st, bScope) => {
      const w = getWin(), d = getDoc() || w?.document, bn = normalizeScopeKey(bScope);
      for (const c of [scOpt, w?.__agPrismScopeKey, bn, w?.location?.href, d?.title, st?.remoteAuthority, st?.workspace?.uri, st?.workspaceUri]) {
        const sc = normalizeScopeKey(c);
        if (sc && sc !== 'local') return sc;
      }
      if (bn === 'local') return 'local';
      let rem = '', rc = 0, lc = 0;
      for (const [, sum] of entries || []) {
        let rh = '', lh = false;
        for (const u of wsUrisOf(sum)) { const sc = extractScopeFromUri(u); if (sc) { rh = sc; break; } if (LOCAL_URI_RE.test(u)) lh = true; }
        if (rh) { rem ||= rh; rc++; } else if (lh) lc++;
      }
      return rem && rc >= lc ? rem : 'local';
    };
    try { const st = ensureHooks?.()?.store?.getState?.(); curScope = detectScope(st?.trajectorySummaries?.summaries ? Object.entries(st.trajectorySummaries.summaries) : null, st, ''); } catch { curScope = detectScope(null, null, ''); }
    const syncScopeAttr = (sc) => { try { const de = getDoc()?.documentElement; if (de) sc && sc !== 'local' ? setAttrIfChanged(de, 'data-ag-prism-scope', sc) : de.removeAttribute?.('data-ag-prism-scope'); } catch {} };
    syncScopeAttr(curScope);

    const getLs = () => typeof localStorage < 'u' && localStorage;
    try { if (getLs()?.getItem(scopePrefKey) === 'active') includeArchived = false; } catch {}
    isExpanded = !!expApi?.readExpandedPref?.(getLs());
    const needsQuotaUi = () => activeTab === 'quotas' || (activeTab === 'overview' && isExpanded);
    const cacheStore = stApi?.createScopeCacheStore?.(
      usageRecords, scopeStorageKey, fixRec, hasRealUsage, isDestroyed,
      () => { usageHasData = true; usageDataEpoch += 1; cachedAggKey = ''; if (panelEl?.isConnected) renderHomePanel(); }
    ) || null;
    const loadScopeCache = (sc) => {
      if (cacheStore) { usageHasData = cacheStore.l(sc, () => curScope); if (usageHasData) usageDataEpoch += 1; }
      else { usageRecords.clear(); usageHasData = false; }
    };
    loadScopeCache(curScope);

    let qGen = 0, qCtx;
    const isDegradedQuota = (s) => !!(s && (s.connection === 'degraded' || s.stale));
    const clearQuota = (ctx) => { qCtx = ctx; quotaEpoch++; liveQuotaSnap = quotaPending = null; lastQuotaFetchAt = lastQuotaFailAt = lastManualRefreshAt = 0; return ++qGen; };
    const switchScope = (next) => {
      const norm = normalizeScopeKey(next) || 'local';
      if (norm === curScope) return false;
      clearQuota();
      cacheStore?.x();
      curScope = norm; localSaveBlocked = false; syncScopeAttr(curScope);
      activeWorkspace = 'all'; detectedCurrentWorkspace = cachedAggKey = lastPanelRenderKey = ''; lastUsageFetchAt = 0; cachedAggData = null; usageDataEpoch += 1;
      loadScopeCache(curScope);
      return true;
    };

    const mkD = () => cacheStore?.m();
    const putRec = (id, r) => { usageRecords.set(id, r); mkD(); };
    const flushUsageCacheNow = () => cacheStore?.f(curScope, localSaveBlocked, lastUsageFetchAt);
    const saveUsageCache = () => cacheStore?.s(() => [curScope, localSaveBlocked, lastUsageFetchAt]);
    if (cacheStore?.d()) saveUsageCache();

    const toSec = (n, o, iso) => { const s = toNum(n || o?.seconds); if (s) return s; const t = typeof o === 'string' ? o : iso; return typeof t === 'string' ? Math.floor((Date.parse(t) || 0) / 1000) : 0; };
    const pickStr = (a, b, c) => String(a || b || c || '').trim();
    const extractMeta = (sum, id) => {
      const tm = sum?.trajectoryMetadata, s = pickStr(id, sum?.id, sum?.cascadeId);
      const workspace = usageCore?.extractWorkspaceId ? usageCore.extractWorkspaceId(sum) : String(sum?.workspace || '');
      const dp = pickStr(tm?.parentConversationId, sum?.parentConversationId, sum?.parentId), rp = pickStr(tm?.rootConversationId, sum?.rootConversationId, sum?.rootId);
      const parentId = dp && !eqId(dp, s) ? dp : rp && s && !eqId(rp, s) ? rp : '';
      return { workspace, u: wsUrisOf(sum), parentId, subagent: !!(parentId || usageCore?.isSubagentSummary?.(sum, s) || (sum?.subagent && !(eqId(dp, s) || (!dp && eqId(rp, s))))), lastModifiedSec: toSec(sum?.lastModifiedSec, sum?.lastModifiedTime, sum?.modifiedAt), createdSec: toSec(sum?.createdSec, sum?.createdTime, sum?.createdAt), stepCount: toNum(sum?.stepCount ?? sum?.steps ?? 0) };
    };
    const advanceCachedCursor = (prev, id, sum, defer) => {
      const m = extractMeta(sum, id), p = fixRec(id, prev), base = { stepCount: m.stepCount, lastModifiedSec: m.lastModifiedSec, workspace: m.workspace || p?.workspace || '', parentId: m.parentId || p?.parentId || '', ...(defer ? { _do: 1 } : null) };
      if (p?.days) return setArch({ ...p, ...base, subagent: !!(p.subagent || m.subagent) }, false);
      const sec = m.lastModifiedSec || m.createdSec || 0, days = {};
      if (sec > 0 && usageCore?.homeDayKey) { const d = new Date(sec * 1000); days[usageCore.homeDayKey(d)] = { calls: 1, total: 0, hours: { [d.getHours()]: 1 } }; }
      return { cascadeId: String(id || ''), gmCount: 0, subagent: m.subagent, calls: 0, days, ...base };
    };
    const detectCurrentWorkspaceName = (entries) => {
      try {
        const t = getDoc()?.title, c = t && String(t).replace(REMOTE_TITLE_RE, ' ').split(/\s+[-—|]\s+/).map((s) => s.trim()).find((p) => p && !/antigravity/i.test(p) && p.length <= 64);
        if (c && !/^\.+$/.test(c) && /^[\p{Script=Latin}\p{N}._\- \u0300-\u036F]+$/u.test(c)) return c;
      } catch {}
      let latestSec = 0, latestWs = '';
      for (const [eid, sum] of entries || []) { const m = extractMeta(sum, eid); if (!m.subagent && m.workspace && m.lastModifiedSec >= latestSec) { latestSec = m.lastModifiedSec; latestWs = m.workspace; } }
      return latestWs;
    };
    const inCooldown = (at, ms, now = Date.now()) => at > 0 && now >= at && now - at < ms;
    const hasUsableQuotas = (snap) => Array.isArray(snap?.groups) && snap.groups.some((g) => g && (!usageCore?.quotaWindows || usageCore.quotaWindows(g).length > 0));
    const withTimeout = (fn, ms, onT) => new Promise((res) => {
      let s = 0, t = sT(() => { try { onT?.(); } catch {} done(null); }, ms);
      const done = (v) => { if (!s) { s = 1; cT(t); res(v); } };
      Promise.resolve().then(fn).then((v) => done(v || null), () => done(null));
    });
    const callPrismMetricsBinding = (win, input) => {
      const k = '__agPrismMetricsResolve', reqId = 8e8 + (++quotaBindingSeq), prev = win[k];
      let cb, done, restore = () => { if (!done && (done = 1) && win[k] === cb) prev ? (win[k] = prev) : delete win[k]; };
      return withTimeout(() => new Promise((res) => {
        win[k] = cb = (id, p) => (id === reqId ? (restore(), res(p && typeof p === 'object' ? p : null)) : isFn(prev) && prev(id, p));
        try { win.__agPrismMetricsCall(JSON.stringify({ id: reqId, input })); } catch { restore(); res(null); }
      }), 10500, restore);
    };

    const refreshLiveTelemetrySnapshot = (force = false, opts = null) => {
      if (isDestroyed()) return liveQuotaSnap;
      const win = getWin(), qk = 'quotaContext', chk = (c) => (c && c !== qCtx ? clearQuota(c) : qGen);
      let gen = chk(win.__agPrismMetricsLast?.[qk]);
      if (quotaPending) return quotaPending;
      const isLoc = curScope === 'local', isForce = !!(force || opts?.forceRefresh || opts?.manual), isDegradedSnap = isDegradedQuota(liveQuotaSnap);
      if (!isForce && ((liveQuotaSnap && !isDegradedSnap && inCooldown(lastQuotaFetchAt, 45000)) || (!opts?.ignoreFailCooldown && inCooldown(lastQuotaFailAt, 15000)))) return liveQuotaSnap;
      const telOff = getDoc()?.documentElement?.getAttribute?.('data-ag-cs-telemetry') === 'off';
      const p = (async () => {
        let ok = 0;
        try {
          const req = { conversationId: null, force: isForce, quotaRefresh: !!(opts?.quotaRefresh ?? isForce), selectLatest: false };
          const host = win.agPulseHost, hm = isFn(host?.getMetrics) && host.getMetrics, isPH = !!host?.__prismFallback, mb = win.__agPrismMetricsBridge, br = isFn(mb?.getMetrics) && mb, mc = isFn(win.__agPrismMetricsCall), tel = win.__agPrismTelemetry;
          let snap = null;
          const pick = (v) => { if (v?.[qk] || hasUsableQuotas(v)) snap = v; }, wt = (fn, ms) => withTimeout(fn, ms).then(pick), callHm = (ms) => wt(() => host.getMetrics(req), ms);
          if (isLoc && hm && !isPH && (!qGen || telOff || !(br || mc))) await callHm(3000);
          if (!snap && !telOff) {
            if (isPH && hm) await callHm(10500);
            else if (br) await wt(() => br.getMetrics(req), 10500);
            else if (mc) pick(await callPrismMetricsBinding(win, req));
            else if (!hm && isFn(tel?.refresh)) await wt(() => tel.refresh(), 4500);
            if (!snap && !qGen && isLoc) pick(tel?.getLatestSnapshot?.());
          }
          if (gen !== qGen || isDestroyed()) return liveQuotaSnap;
          gen = chk(snap?.[qk]);
          if (hasUsableQuotas(snap)) {
            liveQuotaSnap = snap; lastQuotaFailAt = 0; quotaEpoch++; ok = 1;
            if (isDegradedQuota(snap)) lastQuotaFetchAt = lastManualRefreshAt = 0;
            else lastQuotaFetchAt = Date.now();
          }
        } catch {}
        finally { if (gen === qGen) { if (!ok) { lastQuotaFailAt = Date.now(); lastManualRefreshAt = 0; } quotaPending = null; if (!isDestroyed() && needsQuotaUi()) renderHomePanel(); } }
        return liveQuotaSnap;
      })();
      quotaPending = p;
      if (needsQuotaUi()) renderHomePanel();
      return p;
    };

    const scheduleUsageRollupRefresh = (delayMs = 1800) => {
      if (isDestroyed() || usageLoading || getHomeLayout() !== 'studio') return;
      if (!usageHasData && !canMountRealCanvas(getDoc()?.body)) { void refreshUsageRollup(false); return; }
      if (deferredUsageTimer) return;
      const onHome = () => !isDestroyed() && getDoc()?.querySelector('.agy-home') && getHomeLayout() === 'studio';
      deferredUsageTimer = sT(() => {
        deferredUsageTimer = 0;
        if (!onHome()) return;
        const run = () => { if (onHome()) void refreshUsageRollup(false); };
        if (usageHasData && isFn(G.requestIdleCallback)) G.requestIdleCallback(run, { timeout: 2200 });
        else run();
      }, usageHasData ? Math.max(400, delayMs) : 80);
    };

    const refreshUsageRollup = async (force = false) => {
      if (isDestroyed() || usageLoading || !usageCore) return;
      const h = ensureHooks(), st = h?.store?.getState?.() || {}, reduxSums = st.trajectorySummaries?.summaries || {};
      switchScope(detectScope(Object.entries(reduxSums), st));
      const liveSnapProm = refreshLiveTelemetrySnapshot(force);
      if (!h) { if (!usageHasData) { usageHasData = true; renderHomePanel(); } return; }
      const now = Date.now();
      if (!force && usageHasData && now - lastUsageFetchAt < 60000) return;

      const win = getWin(), usageBridge = win?.__agPrismUsageBridge;
      if (!usageHasData && canMountRealCanvas(getDoc()?.body) && usageBridge && !usageBridge.isOnline?.() && !inCooldown(lastOfflineWaitAt, 15000)) {
        const wTick = Math.max(5, toNum(waitTickMs) || 120);
        usageLoading = true; renderHomePanel();
        for (let w = 0; w < 10 && !isDestroyed() && !usageBridge.isOnline?.(); w++) await sleep(wTick);
        usageLoading = false;
        if (isDestroyed()) return;
        if (usageBridge.isOnline?.()) !liveQuotaSnap && refreshLiveTelemetrySnapshot(true, { ignoreFailCooldown: true });
        else lastOfflineWaitAt = Date.now();
      }

      const sumsMap = new Map();
      for (const id in reduxSums) if (reduxSums[id]) sumsMap.set(id, reduxSums[id]);
      let seededCache = false, bridgeScopeKey = '', bridgeRecs = null;
      const bridgeOnline = !!usageBridge?.isOnline?.();
      if (bridgeOnline && isFn(usageBridge.listSummaries)) {
        try {
          const sr = await usageBridge.listSummaries(8000);
          if (typeof sr?.scopeKey === 'string') bridgeScopeKey = normalizeScopeKey(sr.scopeKey);
          bridgeRecs = Array.isArray(sr?.records) ? sr.records : null;
          const bs = sr?.summaries, bList = Array.isArray(bs) ? bs : bs && typeof bs === 'object' ? Object.entries(bs).map(([k, v]) => ({ id: k, ...v })) : [];
          for (const it of bList) {
            const sid = String(it?.id || it?.cascadeId || '').trim();
            if (!sid) continue;
            if (!sumsMap.has(sid)) sumsMap.set(sid, it);
            else {
              const cur = { ...sumsMap.get(sid) }, im = extractMeta(it, sid), cm = extractMeta(cur, sid);
              if (it.workspace && !cur.workspace && !cur.workspaces) cur.workspace = it.workspace;
              if (im.u.length && !cur.workspaces) cur.workspaces = im.u;
              if (im.parentId && !cm.parentId) cur.parentId = im.parentId;
              if (it.dbMtimeSec > 0) cur.dbMtimeSec ||= it.dbMtimeSec;
              if (it.dbSize > 0) cur.dbSize ||= it.dbSize;
              if (it.diskUnchanged) cur.diskUnchanged = true;
              if (!cm.stepCount && im.stepCount > 0) cur.stepCount = im.stepCount;
              sumsMap.set(sid, cur);
            }
          }
        } catch {}
      } else if (!liveQuotaSnap) { try { await liveSnapProm; } catch {} }

      const resolvedScope = detectScope([...sumsMap], st, bridgeScopeKey);
      if (switchScope(resolvedScope)) void refreshLiveTelemetrySnapshot(force);
      if (cacheStore?.c(bridgeRecs)) seededCache = true;
      for (const hit of bridgeRecs || []) {
        if (!hit?.id || !hit.record?.days) continue;
        const cur = usageRecords.get(hit.id);
        let cr = fixRec(hit.id, hit.record);
        if (!!hit.archived !== !!cr.archived) cr = setArch(cr, !!hit.archived);
        if (!cur || fixRec(hit.id, cur) !== cur || !!cur.archived !== !!cr.archived || ((cur._do || !hasRealUsage(cur)) && hasRealUsage(cr))) { putRec(hit.id, cr); seededCache = true; }
      }

      for (const c of (curScope === 'local' && liveQuotaSnap?.conversations) || []) if (c?.id && !sumsMap.has(c.id)) sumsMap.set(c.id, { stepCount: toNum(c.steps), subagent: !!c.subagent, parentId: c.parentConversationId || '', rootId: c.rootConversationId || '', workspace: c.workspace || '', modifiedAt: c.modifiedAt || '' });
      const entries = [...sumsMap], canPrune = bridgeOnline, rawTitle = String((getDoc() || win?.document)?.title || '').trim();
      localSaveBlocked = curScope === 'local' && !!(usageBridge && !bridgeOnline) && (!rawTitle || /^antigravity$/i.test(rawTitle)) && !normalizeScopeKey(scOpt) && !normalizeScopeKey(win?.__agPrismScopeKey) && !bridgeScopeKey && !entries.some(([, s]) => wsUrisOf(s).some((u) => LOCAL_URI_RE.test(u)));
      detectedCurrentWorkspace = detectCurrentWorkspaceName(entries) || detectedCurrentWorkspace;
      if (!entries.length) { usageHasData = true; if (seededCache || cacheStore?.h()) { mkD(); usageDataEpoch += 1; saveUsageCache(); } if (canPrune) lastUsageFetchAt = now; renderHomePanel(); return; }

      const staleIds = [], presentIds = new Set();
      let patchedMeta = seededCache || !!cacheStore?.h(), deletedAny = false;
      for (const [id, sum] of entries) {
        presentIds.add(id);
        if (sum?.dormant) continue;
        const m = extractMeta(sum, id), c = usageRecords.get(id), dS = toNum(sum?.dbSize), dM = toNum(sum?.dbMtimeSec);
        const sameDb = dM > 0 && toNum(c?.dbMtimeSec || c?.lastModifiedSec) === dM && (!dS || !toNum(c?.dbSize) || toNum(c.dbSize) === dS);
        const sameRpc0 = !dM && !m.stepCount && m.lastModifiedSec > 0 && toNum(c?.lastModifiedSec) === m.lastModifiedSec && (hasRealUsage(c) || toNum(c?.stepCount) > 0);
        const diskMatch = !!(c && !c._do && (sum?.diskUnchanged ? (sameDb || !dM) : (sameDb && (!m.stepCount || hasRealUsage(c))) || sameRpc0));
        if (!diskMatch && (!c || (bridgeOnline && c._do) || toNum(c.stepCount) !== m.stepCount || toNum(c.lastModifiedSec) !== m.lastModifiedSec)) staleIds.push([id, sum, m]);
        else if (c) {
          const nc = fixRec(id, c);
          if (nc !== c || nc.archived || (m.workspace && !nc.workspace) || (m.parentId && !nc.parentId)) { putRec(id, setArch({ ...nc, workspace: nc.workspace || m.workspace || '', parentId: nc.parentId || m.parentId || '' }, false)); patchedMeta = true; }
        }
      }
      staleIds.sort((a, b) => b[2].lastModifiedSec - a[2].lastModifiedSec);
      if (canPrune) {
        for (const oldId of [...usageRecords.keys()]) {
          if (presentIds.has(oldId)) continue;
          const oldRec = usageRecords.get(oldId);
          if (isColdRec(oldId, oldRec)) continue;
          if (oldRec?.subagent && oldRec?.parentId && presentIds.has(oldRec.parentId)) { if (oldRec.archived) { putRec(oldId, setArch(oldRec, false)); patchedMeta = true; } continue; }
          if (hasPersistedTokens(oldRec)) { if (!oldRec.archived) { putRec(oldId, setArch(oldRec, true)); patchedMeta = true; } continue; }
          usageRecords.delete(oldId); deletedAny = true; mkD();
        }
      }
      if (deletedAny || patchedMeta) { mkD(); usageDataEpoch += 1; }
      if (!staleIds.length) { usageHasData = true; if (canPrune) lastUsageFetchAt = now; if (patchedMeta || deletedAny) saveUsageCache(); renderHomePanel(); return; }

      usageLoading = true;
      if (seededCache) saveUsageCache();
      if (!usageHasData || seededCache) renderHomePanel();
      const dbMeta = (a, b) => { const m = toNum(a?.dbMtimeSec || b?.dbMtimeSec), s = toNum(a?.dbSize || b?.dbSize); return { ...(m > 0 ? { dbMtimeSec: m } : {}), ...(s > 0 ? { dbSize: s } : {}) }; };
      const deferRec = (id, prev, sum) => putRec(id, advanceCachedCursor(prev, id, sum, true));
      const applyRecord = (id, sum, prev, rec, m) => {
        if (hasRealUsage(prev) && !hasRealUsage(rec)) return deferRec(id, prev, sum);
        const cr = fixRec(id, rec), n = setArch({ ...cr, ...dbMeta(sum, cr), subagent: !!(cr.subagent || m.subagent), workspace: cr.workspace || m.workspace || '', parentId: cr.parentId || m.parentId || '' }, false);
        delete n._do; putRec(id, n);
      };
      try {
        if (bridgeOnline && isFn(usageBridge?.fetchBatch)) {
          for (let i = 0; i < staleIds.length && !isDestroyed(); i += 6) {
            const slice = staleIds.slice(i, i + 6);
            const res = await usageBridge.fetchBatch(slice.map(([id, sum, m]) => {
              const c = usageRecords.get(id), { u, ...mr } = m, gm = toNum(c?.gmCount);
              return { id, ...mr, ...dbMeta(sum), ...(u.length ? { workspaces: u } : {}), gmOffset: c && !c._do && Number.isInteger(gm) && gm > 0 ? gm : 0 };
            }), 18000);
            const byId = res?.ok && Array.isArray(res.records) ? new Map(res.records.map((r) => [r.id, r])) : null;
            for (const [id, sum, m] of slice) {
              const prev = usageRecords.get(id), hit = byId?.get(id);
              if (hit?.mode === 'full' && hit.record) applyRecord(id, sum, prev, hit.record, m);
              else if (hit?.mode === 'delta' && hit.delta && usageCore.mergeUsageRecordDelta) {
                const nr = usageCore.mergeUsageRecordDelta(fixRec(id, prev), hit.delta, { cascadeId: id, ...m, gmCount: toNum(hit.gmCount) });
                if (nr && typeof nr === 'object') { delete nr._do; delete nr.archived; }
                putRec(id, fixRec(id, nr));
              } else deferRec(id, prev, sum);
            }
            if (i + 6 < staleIds.length && !isDestroyed()) await sleep(40);
          }
        } else {
          const CONC = usageHasData ? 1 : 2, fn = h.svc?.getCascadeTrajectory;
          for (let i = 0; i < staleIds.length && !isDestroyed(); i += CONC) {
            await Promise.all(staleIds.slice(i, i + CONC).map(async ([id, sum, m]) => {
              const prev = usageRecords.get(id);
              if (!isFn(fn) || m.stepCount > 240) return deferRec(id, prev, sum);
              let tId = null;
              try {
                const res = await Promise.race([fn.call(h.svc, { cascadeId: id }), new Promise((_, rej) => { tId = sT(() => rej(new Error('timeout')), 2800); })]).finally(() => cT(tId));
                applyRecord(id, sum, prev, usageCore.analyzeTrajectoryForUsage(res, sum, id), m);
              } catch { deferRec(id, prev, sum); }
            }));
            if (i + CONC < staleIds.length && !isDestroyed()) await sleep(usageHasData ? 120 : 24);
          }
        }
        if (!isDestroyed()) { usageHasData = true; usageDataEpoch += 1; if (canPrune) lastUsageFetchAt = Date.now(); saveUsageCache(); }
      } catch { if (!isDestroyed()) usageHasData = true; }
      finally { usageLoading = false; if (!isDestroyed()) renderHomePanel(); }
    };

    const syncGreeting = (inHero) => {
      if (inHero && !wasHero) { if (!usageHasData) bookPick = Math.random(); if (getHomeLayout() === 'studio') scheduleUsageRollupRefresh(1800); }
      else if (!inHero && deferredUsageTimer) deferredUsageTimer = (cT(deferredUsageTimer), 0);
      wasHero = !!inHero;
      const h1 = getDoc()?.querySelector('[data-testid="home-greeting"] h1');
      if (!h1) return;
      if (getHomeLayout() !== 'studio') {
        h1.removeAttribute('data-ag-no-i18n');
        const orig = replacedGreetings.get(h1);
        if (orig) { if (h1.textContent !== orig.host) h1.textContent = orig.host; replacedGreetings.delete(h1); }
        return;
      }
      const name = getDisplayName(), fb = studioFb(getLang()), target = fb[8] + (name ? fb[9] + name : '') + fb[10];
      setAttrIfChanged(h1, 'data-ag-no-i18n', '');
      if (h1.textContent !== target) {
        const prev = replacedGreetings.get(h1);
        replacedGreetings.set(h1, { host: prev && h1.textContent === prev.written ? prev.host : h1.textContent || '', written: target });
        h1.textContent = target;
      }
    };
    const restoreGreetings = () => { for (const [el, rec] of replacedGreetings) { el.removeAttribute('data-ag-no-i18n'); if (el.isConnected && el.textContent === rec.written) el.textContent = rec.host; } replacedGreetings.clear(); };
    const useAnchorTip = () => { try { return !!(getWin()?.CSS || G.CSS)?.supports?.('anchor-name', '--a'); } catch { return false; } };
    const hideHeatTip = () => {
      shownHeatCell?.style?.removeProperty?.('anchor-name');
      shownHeatCell = pendingHeatCell = null;
      if (heatTipRaf && isFn(G.cancelAnimationFrame)) heatTipRaf = (G.cancelAnimationFrame(heatTipRaf), 0);
      if (heatTipEl) { heatTipEl.removeAttribute('data-shown'); try { heatTipEl.hidePopover?.(); } catch {} }
    };
    const flushHeatTip = () => {
      heatTipRaf = 0;
      const cell = pendingHeatCell, grid = pendingHeatGrid, tipText = cell?.isConnected !== false && grid && heatTipEl ? cell.getAttribute('data-tip') : '';
      if (!tipText) return;
      const prev = shownHeatCell;
      shownHeatCell = cell;
      if (useAnchorTip() && cell.style?.setProperty) {
        return runGuardedMut(() => {
          if (prev && prev !== cell) prev.style?.removeProperty?.('anchor-name');
          cell.style.setProperty('anchor-name', '--ag-heat-cell');
          const sa = (k, v) => setAttrIfChanged(heatTipEl, k, v);
          sa('data-ag-anchor', '1'); sa('popover', 'manual');
          if (heatTipEl.textContent !== tipText) heatTipEl.textContent = tipText;
          sa('data-shown', 'true');
          try { if (!heatTipEl.matches?.(':popover-open')) heatTipEl.showPopover?.(); } catch {}
        });
      }
      const gW = grid.clientWidth || 480, gH = grid.clientHeight || 96, cL = cell.offsetLeft || 0, cT = cell.offsetTop || 0, cW = cell.offsetWidth || 10, cH = cell.offsetHeight || 10;
      const estW = Math.max(88, Math.min(240, tipText.length * 6.8 + 18)), left = Math.min(Math.max(cL + (cW - estW) * 0.5, 0), Math.max(0, gW - estW)), bH = gH - cT - cH, top = bH > cT && bH >= 30 ? cT + cH + 6 : cT - 30;
      runGuardedMut(() => {
        if (heatTipEl.textContent !== tipText) heatTipEl.textContent = tipText;
        heatTipEl.style.transform = `translate3d(${Math.round(left)}px,${Math.round(top)}px,0)`;
        setAttrIfChanged(heatTipEl, 'data-shown', 'true');
      });
    };
    const showHeatTip = (cell, grid) => {
      if (!cell || !heatTipEl || cell === shownHeatCell) return;
      pendingHeatCell = cell; pendingHeatGrid = grid;
      if (isFn(G.requestAnimationFrame)) heatTipRaf ||= G.requestAnimationFrame(flushHeatTip);
      else flushHeatTip();
    };
    const parkPanelSeat = () => { hideHeatTip(); expApi?.cancelPanelAnim?.(panelEl, getWin()); panelSeat?.parentElement?.removeChild(panelSeat); };
    const unmountPanelSeat = () => { if (deferredUsageTimer) deferredUsageTimer = (cT(deferredUsageTimer), 0); parkPanelSeat(); panelSeat = panelEl = panelBody = heatTipEl = null; lastPanelRenderKey = ''; };
    const ensurePanelSeat = () => {
      if (getHomeLayout() !== 'studio') { unmountPanelSeat(); return null; }
      const d = getDoc(), st = d?.head && d.getElementById(STUDIO_STYLE_ID), css = STUDIO_EXTRA_CSS + (expApi?.EXPAND_CSS || '');
      if (d?.head && (!st || st.textContent !== css)) runGuardedMut(() => { if (st) st.textContent = css; else { const s = mk('style', '', css, { 'data-ag-owned': '1' }); s.id = STUDIO_STYLE_ID; ap(d.head, s); } });
      const home = d?.querySelector('.agy-home');
      if (!home) { parkPanelSeat(); return null; }
      const greeting = home.querySelector('[data-testid="home-greeting"]');
      if (!greeting?.parentElement) return null;
      if (!panelBody) { panelSeat = markNoTr(dv(HC + 'panel-seat', { 'data-ag-owned': '1' })); panelEl = mk('section', HC + 'panel'); panelBody = dv(HC + 'panel-body'); ap(panelSeat, panelEl); }
      expApi?.syncExpandedAttrs?.(panelSeat, panelEl, isExpanded);
      if (panelBody.parentElement !== panelEl) ap(panelEl, panelBody);
      if (!panelSeat.isConnected || panelSeat.parentElement !== greeting.parentElement || panelSeat.previousSibling !== greeting) greeting.parentElement.insertBefore(panelSeat, greeting.nextSibling);
      return panelBody;
    };

    const dAct = (k, v, on) => (on ? { [k]: v, 'data-active': '' } : { [k]: v });
    const syncQuotaNow = () => { const now = Date.now(); if (quotaPending || inCooldown(lastManualRefreshAt, 5000, now)) return; lastManualRefreshAt = lastQuotaTabTriggerAt = now; void refreshLiveTelemetrySnapshot(true); };
    const warmQuotaSnap = () => { if ((!liveQuotaSnap || isDegradedQuota(liveQuotaSnap)) && !inCooldown(lastQuotaTabTriggerAt, 20000)) { lastQuotaTabTriggerAt = Date.now(); void refreshLiveTelemetrySnapshot(false, { quotaRefresh: true, ignoreFailCooldown: true }); } };

    const renderQuotasView = (panel, lang, ui) => {
      const fmtTok = usageCore.formatCompactTokens, qWin = usageCore.quotaWindows, wrap = dv(QC + 'wrap', isDegradedQuota(liveQuotaSnap) ? { 'data-quota-stale': '1' } : null);
      const refreshBtn = bt(QC + 'refresh', quotaPending ? ui.thinkingEllipsis || 'Loading…' : ui.refreshBtnTitle || 'Refresh', syncQuotaNow);
      refreshBtn.disabled = !!quotaPending;
      ap(wrap, ap(dv(QC + 'toolbar'), sp('', ui.quotaPoolsTitle || 'Model Quota Pools Remaining'), refreshBtn));
      const groups = (liveQuotaSnap?.groups || []).filter((g) => g && (!qWin || qWin(g).length > 0));
      if (!groups.length) return ap(panel, ap(wrap, dv(HC + 'models-empty', quotaPending ? ui.quotaLoading || 'Loading…' : ui.quotaEmptyHint || 'Waiting for live quota snapshot…')));
      const grid = dv(QC + 'grid'), qUsage = liveQuotaSnap?.usage?.quotaWindows, qFb = studioFb(lang);
      for (const grp of groups) {
        const card = dv(QC + 'card', { 'data-quota-kind': usageCore.quotaGroupKind?.(grp) || 'other' }), wins = [];
        let minRem = 2;
        for (const [wk, bucket] of qWin ? qWin(grp) : []) {
          const fc = usageCore.quotaForecast?.(bucket, wk);
          if (!fc) continue;
          const rem = isFin(fc.remaining) ? Math.max(0, Math.min(1, fc.remaining)) : 0;
          if (rem < minRem) minRem = rem;
          wins.push([wk, fc, rem]);
        }
        const b = minRem > 1 ? ['idle', '—'] : minRem <= 0.15 ? ['low', ui.quotaLow || qFb[5]] : minRem <= 0.35 ? ['tight', ui.quotaTight || qFb[6]] : ['ok', ui.quotaHealthy || qFb[7]];
        ap(card, ap(dv(QC + 'card-head'), sp(QC + 'name', usageCore.quotaGroupLabel?.(grp, lang) || grp.name || grp.id), sp(QC + 'pace', b[1], { 'data-pace': b[0] })));
        for (const [wk, fc, rem] of wins) {
          const eta = fc.resetInMs > 0 && usageCore.shortEta ? ` · ${usageCore.shortEta(fc.resetInMs, lang)}` : '', solid = mk('i', 'ag-cs-qbar-solid');
          solid.style.width = `${(rem * 100).toFixed(1)}%`;
          ap(card, ap(dv(QC + 'win', rem <= 0.35 ? { 'data-warn': rem <= 0.15 ? '2' : '1' } : null), ap(dv(QC + 'win-row'), sp(QC + 'win-lbl', wk === 'weekly' ? ui.weeklyLabel || 'Weekly' : ui.fiveHourLabel || '5h'), sp(QC + 'win-val', `${Math.round(rem * 100)}%${eta}`)), ap(dv(QC + 'bar'), solid)));
        }
        const tok = qUsage?.[grp.id]?.totalTokens;
        if (tok > 0) ap(card, dv(QC + 'foot', `${fmtTok(tok)} tok`));
        ap(grid, card);
      }
      ap(panel, ap(wrap, grid));
    };

    const renderHomePanel = (force = false) => {
      if (isDestroyed() || !usageCore) return;
      const panel = ensurePanelSeat();
      if (!panel) return;
      const fmtTok = usageCore.formatCompactTokens, fmtCnt = usageCore.formatHomeCount, fmtD = usageCore.homeShortDate;
      const lang = normStudioLang(getLang()), rawUi = uiText(lang), hm = getWin()?.__agPrismHomeI18n || G.__agPrismHomeI18n, hs = hm && (hm[lang] || hm.en);
      const ui = hs ? { ...hs } : {};
      if (rawUi) for (const k in rawUi) if (rawUi[k] !== undefined && rawUi[k] !== '') ui[k] = rawUi[k];
      const fb = studioFb(lang), skeleton = !usageHasData;
      const aggKey = `${usageDataEpoch}|${usageRecords.size}|${activeRange}|${activeWorkspace}|${+includeArchived}|${lang}|${bookPick}`;
      if (!cachedAggData || cachedAggKey !== aggKey) {
        cachedAggData = usageCore.aggregateUsageRollup([...usageRecords.values()], activeRange, bookPick, lang, undefined, { workspace: activeWorkspace, includeArchived });
        cachedAggKey = aggKey;
      }
      const data = cachedAggData, dm = data.model || '—', wsList = Array.isArray(data.workspaces) ? data.workspaces : [];
      if (activeWorkspace !== 'all' && wsList.length && !wsList.some((w) => w.id === activeWorkspace)) { activeWorkspace = 'all'; return renderHomePanel(true); }
      const isQuotasTab = activeTab === 'quotas', arch = toNum(data.archivedSessions), hasArch = !!(data.hasArchived || arch > 0);
      const renderKey = [curScope, lang, ui.tabOverview || '', ui.homeScopeAll || '', activeTab, activeRange, activeWorkspace, +includeArchived, +hasArch, +modelsExpanded, +isExpanded, +skeleton, needsQuotaUi() ? `${+!!quotaPending}:${quotaEpoch}` : 0, usageRecords.size, data.sessions, arch, data.calls, data.tokens, data.subagentTokens || 0, data.cacheHitRate?.toFixed(3) ?? '-', data.activeDays, dm].join('|');
      if (!force && renderKey === lastPanelRenderKey && panel.childElementCount > 0) return;
      lastPanelRenderKey = renderKey;

      const d = getDoc(), ae = d?.activeElement;
      let focusSel = '';
      if (ae && panel.contains?.(ae)) for (const a of ['data-ag-hs-expand', 'data-ag-scope-toggle', 'data-tab', 'data-range', 'data-ag-cs-ws-filter', 'data-ag-cs-open-settings']) { const v = ae.getAttribute?.(a); if (v != null) { focusSel = a.startsWith('data-ag-') && a !== 'data-ag-cs-ws-filter' ? `[${a}]` : `[${a}="${v}"]`; break; } }

      const openPrismSettings = () => {
        const w = getWin();
        if (w) w.__agPrismOpenSettingsIntent = Date.now();
        if (d?.querySelector?.('[role="dialog"]')) {
          try { G.__agPrismHostEnhancer?.syncSettingsDialogChrome?.(d, runGuardedMut); } catch {}
          return;
        }
        const hostBtn = d?.querySelectorAll?.('button, [role="button"]') ? Array.from(d.querySelectorAll('button, [role="button"]')).find((b) => {
          if (!b || b.hidden || b.closest?.('#ag-cs-settings-sec, .ag-cs-home-panel')) return false;
          const m = `${b.getAttribute?.('data-testid') || ''} ${b.getAttribute?.('aria-label') || ''} ${b.getAttribute?.('title') || ''}`;
          return /\bsettings\b|cài đặt/i.test(m);
        }) : null;
        if (hostBtn?.click) { hostBtn.click(); return; }
        try {
          const isMac = /mac/i.test(String(w?.navigator?.platform || w?.navigator?.userAgent || ''));
          const KE = w?.KeyboardEvent || (typeof KeyboardEvent === 'function' ? KeyboardEvent : null);
          const ev = KE ? new KE('keydown', { key: ',', code: 'Comma', ctrlKey: !isMac, metaKey: isMac, bubbles: true, cancelable: true }) : null;
          if (ev) (d?.body || d?.documentElement || w)?.dispatchEvent?.(ev);
        } catch {}
      };

      const clrEl = (e) => { if (G.__agPrismSvgUtil) G.__agPrismSvgUtil.mount(e); else if (e.replaceChildren) e.replaceChildren(); else for (let c; (c = e.firstChild || e.children?.[0]); ) e.removeChild ? e.removeChild(c) : (e.children.length = 0); };
      runGuardedMut(() => { clrEl(panel);

        const headLeft = dv(HC + 'head-left'), tabs = dv(HC + 'tabs', { role: 'tablist', 'aria-label': lang === 'vi' ? 'Chế độ xem Studio' : 'Studio views' });
        const tabIds = ['overview', 'models', 'quotas'];
        for (const [id, k, fbT] of [['overview', 'tabOverview', 'Overview'], ['models', 'tabModels', 'Models'], ['quotas', 'tabQuotas', 'Quotas']]) {
          const sel = activeTab === id;
          ap(tabs, bt(HC + 'tab', ui[k] || fbT, () => {
            activeTab = id;
            if (id === 'quotas') warmQuotaSnap();
            renderHomePanel();
          }, { ...dAct('data-tab', id, sel), role: 'tab', 'aria-selected': String(sel), tabindex: sel ? '0' : '-1' }));
        }
        tabs.addEventListener?.('keydown', (ev) => {
          const k = ev?.key;
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) return;
          ev.preventDefault?.();
          const cur = tabIds.indexOf(activeTab);
          const nxt = k === 'Home' ? 0 : k === 'End' ? tabIds.length - 1 : (cur + (k === 'ArrowRight' ? 1 : -1) + tabIds.length) % tabIds.length;
          activeTab = tabIds[nxt];
          renderHomePanel();
          panel.querySelector?.(`[data-tab="${activeTab}"]`)?.focus?.();
        });
        ap(headLeft, tabs);
        const scopeLabel = formatScopeBadge(curScope);
        if (scopeLabel) { const badge = markNoTr(sp('ag-cs-home-scope-badge', scopeLabel, { 'data-scope': curScope, 'data-scope-kind': curScope.startsWith('ssh:') ? 'ssh' : 'remote' })); badge.title = scopeLabel; ap(headLeft, badge); }

        const scL = 'homeScopeAll,homeScopeActive,homeScopeActiveCount,homeScopeArchivedCount,homeLocalOnlyTag,homeLocalScopeNote,homeScopeHistoryNote'.split(',').map((k, i) => ui[k] || fb[11 + i]);
        const headRight = dv(HC + 'head-right');
        if (!isQuotasTab) {
          if (wsList.length) {
            const sel = mk('select', HC + 'ws-select', { 'data-ag-cs-ws-filter': '1', 'aria-label': ui.workspaceFilterAria || 'Workspace filter' });
            const addOpt = (v, t) => { const o = mk('option', '', t); o.value = v; ap(sel, o); };
            addOpt('all', ui.workspaceAll || 'All Projects');
            for (const ws of wsList) addOpt(ws.id, `${detectedCurrentWorkspace && ws.id === detectedCurrentWorkspace ? '● ' : ''}${ws.id} (${fmtTok(ws.tokens)})`);
            sel.value = activeWorkspace;
            sel.addEventListener('change', () => { activeWorkspace = sel.value || 'all'; renderHomePanel(); });
            ap(headRight, sel);
          }
          if (!skeleton && (hasArch || !includeArchived)) {
            const tTip = `${scL[0]} / ${scL[1]}`, sv = isFn(d?.createElementNS) ? ap(mkSv(d, 'svg', ['viewBox', '0 0 24 24', 'aria-hidden', 'true', 'focusable', 'false']), mkSv(d, 'path', ['d', 'M7 10h14l-4-4m0 8H3l4 4'])) : null;
            const tg = ap(bt('ag-cs-hs-tg', '', () => { includeArchived = !includeArchived; try { getLs()?.setItem(scopePrefKey, includeArchived ? 'all' : 'active'); } catch {} cachedAggKey = ''; renderHomePanel(true); }, { 'data-ag-scope-toggle': includeArchived ? 'all' : 'active', 'aria-pressed': String(!includeArchived), 'aria-label': tTip }), sv, sp('', includeArchived ? scL[0] : scL[1]));
            tg.title = scL[6] ? `${tTip} · ${scL[6]}` : tTip;
            ap(headRight, tg);
          }
          const ranges = dv(HC + 'ranges', { role: 'group', 'aria-label': lang === 'vi' ? 'Khoảng thời gian' : 'Time range' });
          for (const r of usageCore.HOME_RANGES) {
            const on = activeRange === r.id;
            ap(ranges, bt(HC + 'range', usageCore.homeRangeLabel?.(r, lang) || r.labelEn, () => { activeRange = r.id; renderHomePanel(); }, { ...dAct('data-range', r.id, on), 'aria-pressed': String(on) }));
          }
          ap(headRight, ranges);
        }
        if (expApi) {
          ap(headRight, expApi.createExpandToggleButton(d, isExpanded, lang, () => {
            isExpanded = !isExpanded;
            expApi.writeExpandedPref(getLs(), isExpanded);
            if (isExpanded) warmQuotaSnap();
            expApi.animatePanelToggle(panelEl, isExpanded, () => { expApi.syncExpandedAttrs(panelSeat, panelEl, isExpanded); renderHomePanel(true); }, d, getWin());
          }));
        }
        const setLbl = lang === 'vi' ? 'Mở cài đặt AGY Prism Studio' : 'Open AGY Prism Studio Settings';
        const gSv = isFn(d?.createElementNS) ? ap(mkSv(d, 'svg', ['viewBox', '0 0 24 24', 'aria-hidden', 'true', 'focusable', 'false']), mkSv(d, 'circle', ['cx', '12', 'cy', '12', 'r', '3']), mkSv(d, 'path', ['d', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z'])) : null;
        const setBtn = ap(bt(HC + 'settings-btn', '', openPrismSettings, { 'data-ag-cs-open-settings': '1', 'aria-label': setLbl }), gSv);
        setBtn.title = setLbl;
        ap(headRight, setBtn);
        ap(panel, ap(dv(HC + 'panel-head'), headLeft, headRight));
        if (isQuotasTab) return renderQuotasView(panel, lang, ui);

        const makeLocalNote = () => dv(HC + 'local-note', scL[5], { 'data-local-scope-note': '1' });
        const ac = fmtCnt(toNum(data.activeSessions)), ar = fmtCnt(arch), arSplit = arch > 0 ? `${scL[2]} ${ac} · ${scL[3]} ${ar}` : '', sS = arSplit || (!includeArchived ? scL[1] : ''), stC = HC + 'stat', skA = skeleton ? { 'data-skeleton': '' } : null, fmt = usageCore.homeShortDateFormat(lang);
        if (activeTab === 'overview') {
          const stats = dv(stC + 's'), cacheVal = isFin(data.cacheHitRate) ? usageCore.fmtPct(data.cacheHitRate * 100, 1) : '—';
          const cacheTitle = isFin(data.cacheHitRate) ? `${ui.cacheRead || 'Cache'}: ${fmtTok(data.cacheReadTokens || 0)} / ${fmtTok(data.totalInput || 0)}${data.peakHour ? ` · ${data.peakHour}` : ''}` : data.peakHour || '—';
          const subTok = toNum(data.subagentTokens), subSes = toNum(data.subagentSessions), subPct = data.tokens > 0 && subTok > 0 ? Math.round((subTok / data.tokens) * 100) : 0;
          const uL = 'subagentsUnit,tokenUnit,swarmBadge'.split(',').map((k, i) => ui[k] || fb[i]);
          const swarmSub = subTok > 0 ? (isFn(ui.swarmSplitSub) ? ui.swarmSplitSub(100 - subPct, subPct) : `Main ${100 - subPct}% · ${uL[2]} ${subPct}%`) : '';
          const sT = `${data.sessions}${subSes > 0 ? ` + ${subSes} ${uL[0]}` : ''}${arSplit ? ` (${arSplit})` : ''}`;
          const sTip = arch > 0 && scL[6] ? `${sT} · ${scL[6]}` : sT;

          for (const [k, lb, vt, tt, stx] of [
            ['sessions', ui.kpiSessions || 'Sessions', fmtCnt(data.sessions), sTip, sS],
            ['calls', ui.kpiCalls || 'Messages', fmtCnt(data.calls), data.calls],
            ['tokens', ui.kpiTokens || 'Total tokens', fmtTok(data.tokens), `${fmtCnt(data.tokens)} ${uL[1]}${swarmSub ? ` (${swarmSub})` : ''} · ${scL[5]}`, swarmSub || scL[4]],
            ['days', ui.kpiDays || 'Active days', fmtCnt(data.activeDays), data.activeDays],
            ['cache', ui.kpiCacheHit || 'Cache Hit Rate', cacheVal, cacheTitle !== '—' ? `${cacheTitle} · ${scL[5]}` : scL[5], scL[4]],
            ['model', ui.kpiFavModel || 'Favorite model', dm, dm],
          ]) {
            const cell = dv(stC, { 'data-stat': k, ...skA }), val = sp(stC + '-value', skeleton ? '' : vt), sEl = !skeleton && stx ? sp(stC + '-sub', stx) : null;
            if (!skeleton) { val.title = tt; if (sEl) sEl.title = tt; }
            ap(stats, ap(cell, sp(stC + '-label', lb), val, sEl));
          }

          const heat = dv(HC + 'heat', { ...skA, 'data-local-only': '1', 'aria-label': scL[5] }), heatFrag = isFn(d?.createDocumentFragment) ? d.createDocumentFragment() : heat;
          for (const c of data.grid.cells) {
            const lv = c.level, tip = skeleton ? '' : `${fmtD(fmt, c.date)} — ${fmtTok(c.tokens)} ${uL[1]}`;
            ap(heatFrag, sp(HC + 'heat-cell', skeleton ? { 'data-level': lv } : { 'data-level': lv, 'data-tip': tip, 'aria-label': tip }));
          }
          if (heatFrag !== heat) ap(heat, heatFrag);
          ap(heat, heatTipEl = markNoTr(sp(HC + 'heat-hint', { 'aria-hidden': 'true' })));
          heat.addEventListener('mouseover', (ev) => { const t = ev.target?.closest?.('.' + HC + 'heat-cell'); if (t) showHeatTip(t, heat); });
          heat.addEventListener('mouseleave', hideHeatTip);
          const funEl = data.funBook ? sp(HC + 'fun', data.funBook) : null, noteEl = makeLocalNote();
          if (isExpanded && expApi) {
            expApi.renderExpandedOverview({
              panel, doc: d, mainNodes: [stats, heat, funEl, noteEl], lang, ui, fb, liveQuotaSnap, quotaPending, usageCore,
              onSyncQuota: syncQuotaNow,
              onInspectQuotas: () => { activeTab = 'quotas'; warmQuotaSnap(); renderHomePanel(); },
            });
            return;
          }
          ap(panel, stats, heat, funEl, noteEl);
        } else {
          const models = data.models || [], emptyMsg = ui.noModelUsage || 'No model usage data yet';
          if (!models.length) return ap(panel, dv(HC + 'models-empty', !includeArchived && arch > 0 ? `${emptyMsg} (${scL[3]} ${ar})` : emptyMsg), makeLocalNote());
          const ids = models.map((m) => m.id), columns = data.modelDays || [];
          for (const col of columns) for (const id in col.models || {}) ids.push(id);
          const colourSpecs = resolveHomeModelColours(ids), mcOf = (id) => colourSpecs[id] || { idx: 0, dark: '#4F8BFF', light: '#2563EB' }, lightNow = isLightHomeTheme(d);

          if (columns.length) {
            let peak = 0, peakIdx = -1;
            const dayTotals = columns.map((col, ci) => { let sum = 0; for (const k in col.models) sum += col.models[k]; if (sum > peak) { peak = sum; peakIdx = ci; } return sum; });
            const top = usageCore.axisMax(peak), cC = HC + 'chart-', plot = dv(cC + 'plot'), bars = dv(cC + 'bars');
            for (const at of [1, 0.75, 0.5, 0.25, 0]) { const tick = sp(cC + 'tick', top > 0 ? fmtTok(top * at) : ''); tick.style.bottom = `${at * 100}%`; ap(plot, tick); }
            for (let ci = 0; ci < columns.length; ci++) {
              const col = columns[ci], dayTotal = dayTotals[ci], colEl = sp(cC + 'col');
              colEl.title = `${fmtD(fmt, col.date)} · ${fmtTok(dayTotal)}`;
              colEl.style.height = `${top > 0 ? (dayTotal / top) * 100 : 0}%`;
            for (const [mId, tok] of Object.entries(col.models).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) { const seg = applyModelSwatchColor(sp(cC + 'seg'), mcOf(mId), lightNow); seg.style.height = `${dayTotal > 0 ? (tok / dayTotal) * 100 : 0}%`; ap(colEl, seg); }
            ap(bars, colEl);
          }
          ap(plot, bars);
          if (top > 0 && isFn(d?.createElementNS)) {
            const sv = (t, a) => mkSv(d, t, a), nP = dayTotals.length, f = (v) => v.toFixed(1), cl = (v, a, b) => Math.max(a, Math.min(b, v)), vE = 'vector-effect', nS = 'non-scaling-stroke';
            const svg = sv('svg', ['class', cC + 'svg', 'viewBox', '0 0 1000 160', 'preserveAspectRatio', 'none', 'aria-hidden', 'true']), lg = sv('linearGradient', ['id', 'ag-cs-ag', 'x1', 0, 'y1', 0, 'x2', 0, 'y2', 1]);
            for (const [o, p] of [[0, .22], [62, .05], [100, 0]]) ap(lg, sv('stop', ['offset', o + '%', 'stop-color', 'currentColor', 'stop-opacity', p]));
            ap(svg, ap(sv('defs', []), lg));
            for (const y of [0, 40, 80, 120]) ap(svg, sv('line', ['class', cC + 'grid', 'x1', 0, 'y1', y, 'x2', 1000, 'y2', y, vE, nS]));
            const pts = dayTotals.map((v, i) => [nP < 2 ? 500 : ((i + 0.5) / nP) * 1000, Math.max(2, 160 - (v / top) * 160)]);
            let dl = nP < 2 ? `M0 ${f(pts[0][1])} L1000 ${f(pts[0][1])}` : `M${f(pts[0][0])} ${f(pts[0][1])}`;
            for (let i = 0; i < nP - 1; i++) {
              const a = pts[i ? i - 1 : 0], b = pts[i], c = pts[i + 1], e = pts[i + 2 < nP ? i + 2 : nP - 1], lo = Math.min(b[1], c[1]), hi = Math.max(b[1], c[1]);
              dl += ` C${f(b[0] + (c[0] - a[0]) / 6)} ${f(cl(b[1] + (c[1] - a[1]) / 6, lo, hi))} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(cl(c[1] - (e[1] - b[1]) / 6, lo, hi))} ${f(c[0])} ${f(c[1])}`;
            }
            ap(plot, ap(svg, sv('path', ['class', cC + 'area', 'd', `${dl} L${nP < 2 ? 1000 : f(pts[nP - 1][0])} 160 L${nP < 2 ? 0 : f(pts[0][0])} 160 Z`, 'fill', 'url(#ag-cs-ag)']), sv('path', ['class', cC + 'line', 'd', dl, 'fill', 'none', vE, nS])));
            if (peak > 0 && peakIdx >= 0) { const dot = sp(cC + 'peak', { 'aria-hidden': 'true' }); dot.style.left = `${nP < 2 ? 50 : ((peakIdx + 0.5) / nP) * 100}%`; dot.style.bottom = `${Math.min(99, (peak / top) * 100).toFixed(2)}%`; ap(plot, dot); }
          }
            const axis = dv(cC + 'axis');
            ap(panel, ap(dv(HC + 'chart'), plot, axis));
            G.requestAnimationFrame?.(() => {
              if (isDestroyed() || !axis.isConnected) return;
              const labels = columns.map((c) => fmtD(fmt, c.date)), ticks = usageCore.homeChartTicks(labels.map((l) => Math.max(32, l.length * 6.5)), plot.clientWidth || 420);
              runGuardedMut(() => { clrEl(axis); for (const tk of ticks) { const lb = sp(cC + 'label', labels[tk.index]); lb.style.left = `${tk.left}px`; ap(axis, lb); } });
            });
          }

      const totalAll = models.reduce((s, m) => s + m.tokens, 0), rowCap = usageCore.HOME_MODEL_ROWS, shown = modelsExpanded ? models : models.slice(0, rowCap), mC = HC + 'model', listEl = dv(mC + 's');
      for (const m of shown) {
        const row = dv(mC), inp = (m.input || 0) + (m.cacheRead || 0) + (m.cacheWrite || 0);
        row.title = `${m.id} · ${m.sessions} ${ui.sessionsUnit || 'sessions'}${m.tokens > 0 && m.subagentTokens > 0 ? ` · ${ui.swarmBadge || fb[2]} ${Math.round((m.subagentTokens / m.tokens) * 100)}%` : ''}`;
        ap(listEl, ap(row, applyModelSwatchColor(sp(mC + '-swatch'), mcOf(m.id), lightNow), sp(mC + '-name', m.id), sp(mC + '-split', `${fmtTok(inp)} ${ui.tokensInShort || fb[3]} · ${fmtTok(m.output || 0)} ${ui.tokensOutShort || fb[4]}${isFin(m.cacheHitRate) ? ` · ${Math.round(m.cacheHitRate * 100)}% ${ui.cacheShort || 'Cache'}` : ''}`), sp(mC + '-share', totalAll > 0 ? (Math.round((m.tokens / totalAll) * 1000) / 10).toFixed(1) + '%' : '—')));
      }
          if (models.length > rowCap) { const hc = models.length - rowCap; ap(listEl, bt(mC + 's-more', modelsExpanded ? ui.showLess || 'Show less' : isFn(ui.showMoreN) ? ui.showMoreN(hc) : `Show ${hc} more`, () => { modelsExpanded = !modelsExpanded; renderHomePanel(); })); }
          ap(panel, listEl, makeLocalNote());
        }
      });
      if (focusSel) try { panel.querySelector?.(focusSel)?.focus?.(); } catch {}
    };

    const dispose = () => {
      if (disposed) return;
      flushUsageCacheNow();
      disposed = true; unmountPanelSeat(); restoreGreetings(); usageRecords.clear();
      cachedAggData = null; clearQuota();
    };

    return {
      scheduleUsageRollupRefresh, refreshUsageRollup, refreshLiveTelemetrySnapshot, syncGreeting, restoreGreetings, parkPanelSeat, unmountPanelSeat, renderHomePanel, flushUsageCacheNow, clearQuota, dispose,
      wasHero: () => wasHero, getScopeKey: () => curScope,
      getUsageRecordsCount: () => cacheStore?.n() ?? usageRecords.size,
      hasConnectedPanel: () => !!(panelEl && panelEl.isConnected),
    };
  };

  const api = { createHomeStudioPanelController, hasPersistedTokens, resolveHomeModelColours };
  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agPrismHomeStudioPanel = G.__agHomeStudioPanel = api;
})(typeof globalThis < 'u' ? globalThis : window);
