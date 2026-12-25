// Home Studio tiered storage: <80KB hot window + cold archive in localStorage & async full ledger in IndexedDB
(function (G) {
  'use strict';
  if (!G) return;
  const LS_CHAR_BUDGET = 72000, COLD_PREFIX = '__ag_cold__:', IDB_STORE = 'scopes';
  const K = 'calls,total,input,output,cacheRead,cacheWrite'.split(','), O = Object, max = Math.max;
  const ok = (k) => k && !/^(?:__proto__|constructor|prototype)$/.test(k);
  const ks = (o) => (o ? O.keys(o).filter(ok) : []);
  const tn = (v) => { const n = /^(?:num|big|str)/.test(typeof v) ? Number(v) : 0; return Number.isFinite(n) ? n : 0; };
  const isColdId = (id, r) => !!(r?._cold || (typeof id === 'string' && id.startsWith(COLD_PREFIX)));
  const gProp = (k) => { try { return G[k] || null; } catch { return null; } };
  const getLs = () => gProp('localStorage'), getIdb = () => gProp('indexedDB');
  const addTok = (d, s) => { for (let i = 0, k, v; i < 6; i++) if ((v = tn(s?.[k = K[i]])) > 0 || i < 2) d[k] = (d[k] || 0) + v; };
  const addMH = (d, s) => {
    for (const k of ks(s.hours)) { const h = +k, v = tn(s.hours[k]); if (h >= 0 && h < 24 && v > 0) (d.hours ||= {})[h] = (d.hours[h] || 0) + v; }
    for (const mk of ks(s.models)) if (s.models[mk]) addTok((d.models ||= {})[mk] ||= { calls: 0, total: 0 }, s.models[mk]);
  };
  const mergeDay = (days, dk, s, mhOnly, slim) => {
    if (!s || typeof s !== 'object' || !ok(dk)) return;
    const d = days[dk] ||= { calls: 0, total: 0 };
    if (!mhOnly) addTok(d, s);
    if (!slim) addMH(d, s);
  };
  const compactRecord = (id, r) => {
    if (!r?.days) return null;
    const o = { ...r, cascadeId: String(r.cascadeId || id || ''), lastModifiedSec: tn(r.lastModifiedSec), days: {} };
    for (const k of O.keys(o)) { const v = o[k]; if (!ok(k) || v === undefined || ((k === 'dbMtimeSec' || k === 'dbSize') && tn(v) <= 0)) delete o[k]; else if (typeof v === 'bigint') o[k] = tn(v); }
    for (const dk of ks(r.days)) mergeDay(o.days, dk, r.days[dk]);
    return o;
  };
  const buildTieredLocalPayload = (map, opts = {}) => {
    const maxR = max(1, tn(opts.maxRecords) || 4000), hotMax = max(1, tn(opts.hotMax) || 120), budget = max(4096, tn(opts.charBudget) || LS_CHAR_BUDGET);
    const real = [], coldIn = [];
    for (const e of map instanceof Map ? map : O.entries(map || {})) if (ok(e[0]) && e[1]?.days) (isColdId(e[0], e[1]) ? coldIn : real).push(e);
    real.sort((a, b) => tn(b[1].lastModifiedSec) - tn(a[1].lastModifiedSec));
    const fullEntries = real.slice(0, maxR).map(([id, r]) => [id, compactRecord(id, r)]), evictedIds = real.slice(maxR).map((e) => e[0]);
    const now = Date.now(), cut = new Date(now - 185 * 864e5).toISOString().slice(0, 10), cut30 = new Date(now - 32 * 864e5).toISOString().slice(0, 10);
    let json = '{}', hotCount = 0, coldCount = 0;
    const addC = (cm, r, cCut, mWs, slimOld) => {
      const ws = mWs ? '' : String(r.workspace || ''), arch = !!r.archived, sub = !!r.subagent, bk = `${ws}\0${+arch}\0${+sub}`;
      let b = cm.get(bk);
      if (!b) cm.set(bk, b = { cascadeId: COLD_PREFIX + cm.size, lastModifiedSec: 0, subagent: sub, workspace: ws, calls: 0, days: {}, _cold: 1, _sc: 0, ...(arch ? { archived: true } : null) });
      b.lastModifiedSec = max(b.lastModifiedSec, tn(r.lastModifiedSec));
      b._sc += r._cold ? max(1, tn(r._sc || 1)) : 1;
      b.calls += tn(r.calls);
      for (const dk of ks(r.days)) {
        if (cCut && dk < cCut) mergeDay(b.days, '1970-01-01', r.days[dk]);
        else if (slimOld && dk < cut30) { mergeDay(b.days, dk, r.days[dk], 0, 1); mergeDay(b.days, '1970-01-01', r.days[dk], 1, 0); }
        else mergeDay(b.days, dk, r.days[dk]);
      }
    };
    for (const t of [hotMax, 48, 16, 4, 0, -1]) {
      const tk = Math.min(max(0, t), fullEntries.length), out = {}, cm = new Map(), cCut = t < 0 ? '9999' : t < hotMax ? cut : '', mWs = t <= 4, slimOld = t >= 0 && t < hotMax;
      for (let i = 0; i < fullEntries.length; i++) { const e = fullEntries[i]; i < tk ? (out[e[0]] = e[1]) : addC(cm, e[1], cCut, mWs, slimOld); }
      for (const e of coldIn) addC(cm, e[1], cCut, mWs, slimOld);
      for (const b of cm.values()) out[b.cascadeId] = b;
      hotCount = tk; coldCount = cm.size;
      if ((json = JSON.stringify(out)).length <= budget) break;
    }
    return { json, fullEntries, evictedIds, hotCount, coldCount, hasColdBuckets: coldIn.length > 0 || coldCount > 0 };
  };

  let dbP = null;
  const idbOp = async (key, full) => {
    const idb = getIdb(), rw = !!full, fb = rw ? false : null;
    if (!idb?.open) return fb;
    const db = await (dbP ||= new Promise((ok) => {
      try {
        const q = idb.open('ag-prism-usage-v1', 1);
        q.onupgradeneeded = () => { try { q.result.objectStoreNames?.contains?.(IDB_STORE) || q.result.createObjectStore(IDB_STORE); } catch {} };
        q.onsuccess = () => ok(q.result || null);
        q.onerror = () => ok(dbP = null);
      } catch { ok(dbP = null); }
    }));
    return db ? new Promise((ok) => {
      try {
        const tx = db.transaction(IDB_STORE, rw ? 'readwrite' : 'readonly'), st = tx.objectStore(IDB_STORE), k = String(key || '');
        if (rw) { st.put({ v: 1, records: O.fromEntries(full) }, k); tx.oncomplete = () => ok(true); tx.onerror = tx.onabort = () => ok(fb); }
        else { const q = st.get(k); q.onsuccess = () => ok(q.result?.records || fb); q.onerror = () => ok(fb); }
      } catch { ok(fb); }
    }) : fb;
  };

  const createScopeCacheStore = (recs, scopeKey, fixRec, hasReal, isDead, onHyd) => {
    let dirty = false, healed = false, hasCold = false, seq = 0, tm = 0, idle = 0;
    const x = () => { if (tm) tm = (G.clearTimeout?.(tm), 0); if (idle) { try { G.cancelIdleCallback?.(idle); } catch {} idle = 0; } };
    const dropCold = () => { if (!hasCold) return false; for (const [k, v] of recs) if (isColdId(k, v)) recs.delete(k); return !(hasCold = false); };
    const f = (sc, blk, lf) => {
      x();
      if ((sc === 'local' && blk) || (!recs.size && !lf) || (!dirty && !healed)) return false;
      try {
        const ls = getLs(), idb = getIdb(), k = (ls || idb) && scopeKey(sc);
        if (!k) return false;
        const p = buildTieredLocalPayload(recs);
        let w = 0;
        try { ls.setItem(k, p.json); w = 1; } catch {}
        if (!hasCold && p.fullEntries.length && idb) w = (idbOp(k, p.fullEntries), 1);
        if (!w) return false;
        for (const id of p.evictedIds) recs.delete(id);
        return !(dirty = healed = false);
      } catch { return false; }
    };
    return {
      x, f, m: () => { dirty = true; }, h: () => healed, d: () => dirty,
      n: () => { let n = 0; for (const [k, r] of recs) n += isColdId(k, r) ? max(1, tn(r?._sc || 1)) : 1; return n; },
      l: (sc, getSc) => {
        recs.clear(); dirty = healed = hasCold = false;
        const k = scopeKey(sc);
        try {
          const s = getLs()?.getItem(k), raw = s && JSON.parse(s);
          if (raw && typeof raw === 'object') {
            for (const id of ks(raw)) {
              const r = raw[id];
              if (!r?.days) continue;
              const c = isColdId(id, r), cr = c ? r : fixRec(id, r);
              if (c) hasCold = true; else if (cr !== r) healed = true;
              recs.set(id, cr);
            }
            if (s.length > LS_CHAR_BUDGET) dirty = true;
          }
        } catch {}
        if (getIdb()) {
          const q = ++seq;
          void idbOp(k).then((ir) => {
            if (isDead() || q !== seq || getSc() !== sc || !ir) return;
            let chg = 0;
            for (const id of ks(ir)) {
              const raw = ir[id];
              if (!raw?.days || isColdId(id, raw)) continue;
              if (!chg) chg = dropCold() ? 2 : 1;
              const cr = fixRec(id, raw), cur = recs.get(id);
              if (!cur || (!hasReal(cur) && hasReal(cr)) || tn(cr.lastModifiedSec) > tn(cur.lastModifiedSec)) { recs.set(id, cr); chg = 2; }
            }
            if (chg > 1) onHyd?.();
          }).catch(() => {});
        }
        return recs.size > 0;
      },
      s: (getSt) => {
        const s0 = getSt();
        if (s0[0] === 'local' && s0[1]) return;
        if (isDead() || typeof G.setTimeout !== 'function') return f(...s0);
        x();
        tm = G.setTimeout(() => { tm = 0; const r = () => { idle = 0; if (!isDead()) f(...getSt()); }; if (!isDead()) idle = G.requestIdleCallback ? G.requestIdleCallback(r, { timeout: 2500 }) : (r(), 0); }, 1200);
      },
      c: (bRecs) => {
        if (!hasCold || !bRecs?.length) return false;
        let mx = 0;
        for (const [k, v] of recs) if (isColdId(k, v)) mx = max(mx, tn(v.lastModifiedSec));
        return bRecs.some((h) => h?.archived || (h?.record?.days && mx > 0 && tn(h.record.lastModifiedSec) <= mx)) && dropCold() ? (dirty = true) : false;
      },
    };
  };

  // Models Chart & Click-to-Focus Highlight (#367)
  const isFn = (v) => typeof v === 'function';
  const MODELS_CHART_I18N = O.freeze({
    vi: O.freeze({ focusLabel: 'Tập trung', resetAll: 'Xem tất cả' }),
    en: O.freeze({ focusLabel: 'Focused', resetAll: 'Reset View' }),
  });
  const normChartLang = (lang) => {
    const low = String(lang || '').trim().toLowerCase().replace(/_/g, '-');
    return /^(?:vi(?:$|[-_])|vietnamese$|tieng[- ]viet$|tiếng[- ]việt$)/.test(low) ? 'vi' : 'en';
  };
  const getChartStrings = (lang) => MODELS_CHART_I18N[normChartLang(lang)] || MODELS_CHART_I18N.en;
  const parsePal = (s) => s.split(' ').map((p) => p.split('/').map((x) => '#' + x));
  const [P_GM, P_CL, P_GP, P_DS, P_OV] =
    '4F8BFF/2563EB 22D3EE/0891B2 818CF8/4F46E5 2DD4BF/0D9488 93C5FD/1E40AF|F59E0B/D97706 FB7185/E11D48 F97316/C2410C FBBF24/B45309 F43F5E/BE123C|34D399/059669 A3E635/65A30D 4ADE80/16A34A 5EEAD4/0F766E|A78BFA/7C3AED E879F9/C026D3 C084FC/9333EA F472B6/DB2777|38BDF8/0284C7 EC4899/BE185D 84CC16/4D7C0F FB923C/EA580C C4B5FD/6D28D9 FACC15/CA8A04 14B8A6/115E59 94A3B8/475569'
      .split('|').map(parsePal);
  const MODEL_CAMP_PALETTES = { gemini: P_GM, claude: P_CL, gpt: P_GP, deepseek: P_DS };
  const MODEL_ALL_FALLBACKS = [...P_OV, ...P_GM, ...P_CL, ...P_GP, ...P_DS];
  const detectModelCamp = (id) => {
    const s = String(id || '').toLowerCase();
    return /gemini|neon|carbon|hydrogen|argon|helium|orchestrator|palm|bard/.test(s) ? 'gemini' : /claude|anthropic|opus|sonnet|haiku/.test(s) ? 'claude' : /gpt|openai|codex|chatgpt|\bo[134](?:-|\b)/.test(s) ? 'gpt' : /deepseek/.test(s) ? 'deepseek' : 'other';
  };
  const hslToHex = (hDeg, sPct, lPct) => {
    const h = (((hDeg % 360) + 360) % 360) / 360, s = sPct / 100, l = lPct / 100, q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const ch = (t) => { const k = t < 0 ? t + 1 : t > 1 ? t - 1 : t; return Math.round((k < 1 / 6 ? p + (q - p) * 6 * k : k < 0.5 ? q : k < 2 / 3 ? p + (q - p) * (2 / 3 - k) * 6 : p) * 255).toString(16).padStart(2, '0').toUpperCase(); };
    return '#' + ch(h + 1 / 3) + ch(h) + ch(h - 1 / 3);
  };
  const resolveHomeModelColours = (ids, fbIdx) => {
    const usedD = new Set(), usedL = new Set(), out = {};
    let seq = 0;
    const uniq = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))].sort();
    const ordered = [...uniq.filter((id) => /\bhelium\b/i.test(id)), ...uniq.filter((id) => !/\bhelium\b/i.test(id))];
    for (const id of ordered) {
      const camp = detectModelCamp(id);
      let picked =
        (/\bhelium\b/i.test(id) && !usedD.has('#2DD4BF') && !usedL.has('#0D9488') ? ['#2DD4BF', '#0D9488'] : null) ||
        [...(MODEL_CAMP_PALETTES[camp] || []), ...MODEL_ALL_FALLBACKS].find((p) => !usedD.has(p[0]) && !usedL.has(p[1])) ||
        null;
      if (!picked) {
        let h = 2166136261;
        for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
        for (let st = 0, bH = (h >>> 0) % 360; st < 360; st += 1) {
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
    const c = lightNow ? spec.light : spec.dark, st = el.style;
    el.setAttribute('data-color', String(spec.idx ?? 0)); el.setAttribute('data-ag-mc', c);
    if (st) { if (isFn(st.setProperty)) { st.setProperty('--_mc-d', spec.dark); st.setProperty('--_mc-l', spec.light); } else st.background = c; }
    return el;
  };
  const buildSplinePaths = (series, top, nP) => {
    const f = (v) => v.toFixed(1), cl = (v, a, b) => max(a, Math.min(b, v));
    const pts = series.map((v, i) => [nP < 2 ? 500 : ((i + 0.5) / nP) * 1000, max(2, 160 - (top > 0 ? (v / top) * 160 : 0))]);
    let dl = nP < 2 ? `M0 ${f(pts[0][1])} L1000 ${f(pts[0][1])}` : `M${f(pts[0][0])} ${f(pts[0][1])}`;
    for (let i = 0; i < nP - 1; i += 1) {
      const a = pts[i ? i - 1 : 0], b = pts[i], c = pts[i + 1], e = pts[i + 2 < nP ? i + 2 : nP - 1], lo = Math.min(b[1], c[1]), hi = max(b[1], c[1]);
      dl += ` C${f(b[0] + (c[0] - a[0]) / 6)} ${f(cl(b[1] + (c[1] - a[1]) / 6, lo, hi))} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(cl(c[1] - (e[1] - b[1]) / 6, lo, hi))} ${f(c[0])} ${f(c[1])}`;
    }
    return { pts, lineD: dl, areaD: `${dl} L${nP < 2 ? 1000 : f(pts[nP - 1][0])} 160 L${nP < 2 ? 0 : f(pts[0][0])} 160 Z` };
  };
  const renderModelsView = (opts) => {
    const { panel, doc, data, ui, fb, lang, modelsExpanded, focusedModelId, emptyModelsText, onToggleExpanded, onFocusChange, makeLocalNote, fmtTok, fmtD, fmt, usageCore, runGuardedMut, isDestroyed } = opts;
    const HC = 'ag-cs-home-', isFin = (v) => typeof v === 'number' && Number.isFinite(v);
    const mk = (t, c, x, a) => {
      if (x && typeof x === 'object') { a = x; x = null; }
      const e = doc.createElement(t);
      if (c) e.className = c;
      if (x != null) e.textContent = x;
      if (a) for (const k in a) if (a[k] != null) e.setAttribute(k, String(a[k]));
      return e;
    };
    const sp = (c, x, a) => mk('span', c, x, a), dv = (c, x, a) => mk('div', c, x, a);
    const bt = (c, x, fn, a) => { const e = mk('button', c, x, a); e.type = 'button'; e.addEventListener('click', fn); return e; };
    const ap = (p, ...cs) => { for (const c of cs) if (c) p.appendChild(c); return p; };
    const mkSv = (t, a) => { const n = doc.createElementNS('http://www.w3.org/2000/svg', t); for (let i = 0; i < a.length; i += 2) n.setAttribute(a[i], String(a[i + 1])); return n; };
    const models = data.models || [], emptyMsg = emptyModelsText || ui.noModelUsage || 'No model usage data yet';
    if (!models.length) return ap(panel, dv(HC + 'models-empty', emptyMsg), makeLocalNote?.());
    const columns = data.modelDays || [], ids = models.map((m) => m.id);
    for (const col of columns) for (const id in col.models || {}) ids.push(id);
    const uniqueIds = new Set(ids);
    let activeFocus = focusedModelId && uniqueIds.has(focusedModelId) ? focusedModelId : '';
    if (activeFocus !== (focusedModelId || '') && isFn(onFocusChange)) onFocusChange(activeFocus, { silent: true });
    const colourSpecs = resolveHomeModelColours(ids), mcOf = (id) => colourSpecs[id] || { idx: 0, dark: '#4F8BFF', light: '#2563EB' };
    const lightNow = isLightHomeTheme(doc), strings = getChartStrings(lang), totalAll = models.reduce((s, m) => s + m.tokens, 0);
    const wrap = dv(HC + 'models-wrap', { 'data-has-focus': activeFocus ? '1' : '0', 'data-focused-model': activeFocus, 'data-metric-mode': data.metricMode === 'billable' ? 'billable' : 'all' });
    const interactiveTargets = [];
    let trendAreaEl = null, trendLineEl = null, peakDotEl = null, dayTotals = [], chartTop = 0;
    const focusBar = dv(HC + 'focus-bar', { 'data-ag-hs-focus-bar': '1' }), focusSwatch = sp(HC + 'focus-swatch'), focusText = sp(HC + 'focus-text');
    ap(focusBar, ap(sp(HC + 'focus-info'), focusSwatch, focusText), bt(HC + 'focus-reset', strings.resetAll, (ev) => { ev?.stopPropagation?.(); setFocus(''); }, { 'data-ag-hs-focus-reset': '1' }));
    focusBar.hidden = !activeFocus;
    const updateFocusUi = (nextId) => {
      activeFocus = nextId && uniqueIds.has(nextId) ? nextId : '';
      wrap.setAttribute('data-has-focus', activeFocus ? '1' : '0'); wrap.setAttribute('data-focused-model', activeFocus);
      for (const item of interactiveTargets) { const mId = item.getAttribute('data-model-id') || ''; item.setAttribute('data-focus', !activeFocus ? 'none' : mId === activeFocus ? 'active' : 'dim'); }
      if (activeFocus) {
        const rec = models.find((m) => m.id === activeFocus), pct = rec && totalAll > 0 ? ((Math.round((rec.tokens / totalAll) * 1000) / 10).toFixed(1) + '%') : '';
        applyModelSwatchColor(focusSwatch, mcOf(activeFocus), lightNow);
        focusText.textContent = `${strings.focusLabel}: ${activeFocus}${rec ? ` (${fmtTok(rec.tokens)}${pct ? ' · ' + pct : ''})` : ''}`;
      }
      focusBar.hidden = !activeFocus;
      if (trendLineEl && trendAreaEl && columns.length && chartTop > 0) {
        const series = activeFocus ? columns.map((col) => (col.models && col.models[activeFocus]) || 0) : dayTotals;
        const { lineD, areaD } = buildSplinePaths(series, chartTop, columns.length);
        trendAreaEl.setAttribute('d', areaD); trendLineEl.setAttribute('d', lineD);
        if (peakDotEl) {
          let pVal = 0, pIdx = 0;
          for (let i = 0; i < series.length; i += 1) if (series[i] > pVal) { pVal = series[i]; pIdx = i; }
          peakDotEl.style.left = `${columns.length < 2 ? 50 : ((pIdx + 0.5) / columns.length) * 100}%`;
          peakDotEl.style.bottom = `${Math.min(99, (pVal / chartTop) * 100).toFixed(2)}%`;
        }
      }
    };
    const setFocus = (nextId) => { const target = nextId === activeFocus ? '' : (nextId || ''); updateFocusUi(target); if (isFn(onFocusChange)) onFocusChange(activeFocus); };
    if (columns.length) {
      let peak = 0, peakIdx = -1;
      dayTotals = columns.map((col, ci) => { let sum = 0; for (const k in col.models) sum += col.models[k]; if (sum > peak) { peak = sum; peakIdx = ci; } return sum; });
      chartTop = usageCore.axisMax(peak);
      const cC = HC + 'chart-', plot = dv(cC + 'plot'), bars = dv(cC + 'bars'), dayTopModels = [];
      for (const at of [1, 0.75, 0.5, 0.25, 0]) { const tick = sp(cC + 'tick', chartTop > 0 ? fmtTok(chartTop * at) : ''); tick.style.bottom = `${at * 100}%`; ap(plot, tick); }
      for (let ci = 0; ci < columns.length; ci += 1) {
        const col = columns[ci], dayTotal = dayTotals[ci], colEl = sp(cC + 'col');
        colEl.title = `${fmtD(fmt, col.date)} · ${fmtTok(dayTotal)}`; colEl.style.height = `${chartTop > 0 ? (dayTotal / chartTop) * 100 : 0}%`;
        const sortedSegs = O.entries(col.models || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        if (sortedSegs[0]) dayTopModels[ci] = sortedSegs[0][0];
        for (const [mId, tok] of sortedSegs) {
          const seg = applyModelSwatchColor(sp(cC + 'seg', '', { 'data-model-id': mId }), mcOf(mId), lightNow);
          seg.style.height = `${dayTotal > 0 ? (tok / dayTotal) * 100 : 0}%`;
          seg.addEventListener('click', (ev) => { ev?.stopPropagation?.(); setFocus(mId); });
          interactiveTargets.push(seg); ap(colEl, seg);
        }
        ap(bars, colEl);
      }
      ap(plot, bars);
      if (chartTop > 0 && isFn(doc?.createElementNS)) {
        const nP = dayTotals.length, svg = mkSv('svg', ['class', cC + 'svg', 'viewBox', '0 0 1000 160', 'preserveAspectRatio', 'none', 'aria-hidden', 'true']);
        const lg = mkSv('linearGradient', ['id', 'ag-cs-ag', 'x1', 0, 'y1', 0, 'x2', 0, 'y2', 1]);
        for (const [o, p] of [[0, 0.22], [62, 0.05], [100, 0]]) ap(lg, mkSv('stop', ['offset', o + '%', 'stop-color', 'currentColor', 'stop-opacity', p]));
        ap(svg, ap(mkSv('defs', []), lg));
        for (const y of [0, 40, 80, 120]) ap(svg, mkSv('line', ['class', cC + 'grid', 'x1', 0, 'y1', y, 'x2', 1000, 'y2', y, 'vector-effect', 'non-scaling-stroke']));
        const { pts, lineD, areaD } = buildSplinePaths(dayTotals, chartTop, nP);
        trendAreaEl = mkSv('path', ['class', cC + 'area', 'd', areaD, 'fill', 'url(#ag-cs-ag)']);
        trendLineEl = mkSv('path', ['class', cC + 'line', 'd', lineD, 'fill', 'none', 'vector-effect', 'non-scaling-stroke']);
        ap(svg, trendAreaEl, trendLineEl);
        for (let ci = 0; ci < pts.length; ci += 1) {
          const domModel = dayTopModels[ci];
          if (!domModel) continue;
          const dotNode = mkSv('circle', ['class', cC + 'dot', 'cx', pts[ci][0].toFixed(1), 'cy', pts[ci][1].toFixed(1), 'r', '3', 'fill', lightNow ? mcOf(domModel).light : mcOf(domModel).dark, 'data-model-id', domModel]);
          dotNode.addEventListener('click', (ev) => { ev?.stopPropagation?.(); setFocus(domModel); });
          interactiveTargets.push(dotNode); ap(svg, dotNode);
        }
        ap(plot, svg);
        if (peak > 0 && peakIdx >= 0) {
          peakDotEl = sp(cC + 'peak', { 'aria-hidden': 'true' });
          peakDotEl.style.left = `${nP < 2 ? 50 : ((peakIdx + 0.5) / nP) * 100}%`;
          peakDotEl.style.bottom = `${Math.min(99, (peak / chartTop) * 100).toFixed(2)}%`;
          ap(plot, peakDotEl);
        }
      }
      const axis = dv(cC + 'axis');
      ap(wrap, ap(dv(HC + 'chart'), plot, axis));
      G.requestAnimationFrame?.(() => {
        if (isDestroyed?.() || !axis.isConnected) return;
        const labels = columns.map((c) => fmtD(fmt, c.date)), ticks = usageCore.homeChartTicks(labels.map((l) => max(32, l.length * 6.5)), plot.clientWidth || 420);
        const applyTicks = () => {
          if (axis.replaceChildren) axis.replaceChildren(); else if (axis.children) axis.children.length = 0;
          for (const tk of ticks) { const lb = sp(cC + 'label', labels[tk.index]); lb.style.left = `${tk.left}px`; ap(axis, lb); }
        };
        if (isFn(runGuardedMut)) runGuardedMut(applyTicks); else applyTicks();
      });
    }
    ap(wrap, focusBar);
    const rowCap = usageCore.HOME_MODEL_ROWS, shown = modelsExpanded ? models : models.slice(0, rowCap), mC = HC + 'model', listEl = dv(mC + 's');
    for (const m of shown) {
      const row = dv(mC, { 'data-model-id': m.id });
      const inp = data.metricMode === 'billable' ? (m.input || 0) + (m.cacheWrite || 0) : (m.input || 0) + (m.cacheRead || 0) + (m.cacheWrite || 0);
      row.title = `${m.id} · ${m.sessions} ${ui.sessionsUnit || 'sessions'}${m.tokens > 0 && m.subagentTokens > 0 ? ` · ${ui.swarmBadge || fb[2]} ${Math.round((m.subagentTokens / m.tokens) * 100)}%` : ''}`;
      ap(listEl, ap(row, applyModelSwatchColor(sp(mC + '-swatch'), mcOf(m.id), lightNow), sp(mC + '-name', m.id), sp(mC + '-split', `${fmtTok(inp)} ${ui.tokensInShort || fb[3]} · ${fmtTok(m.output || 0)} ${ui.tokensOutShort || fb[4]}${isFin(m.cacheHitRate) ? ` · ${Math.round(m.cacheHitRate * 100)}% ${ui.cacheShort || 'Cache'}` : ''}`), sp(mC + '-share', totalAll > 0 ? (Math.round((m.tokens / totalAll) * 1000) / 10).toFixed(1) + '%' : '—')));
      row.addEventListener('click', (ev) => { ev?.stopPropagation?.(); setFocus(m.id); });
      interactiveTargets.push(row);
    }
    if (models.length > rowCap) {
      const hc = models.length - rowCap;
      ap(listEl, bt(mC + 's-more', modelsExpanded ? ui.showLess || 'Show less' : isFn(ui.showMoreN) ? ui.showMoreN(hc) : (ui.showMoreFmt || 'Show {0} more').replace('{0}', hc), (ev) => { ev?.stopPropagation?.(); onToggleExpanded?.(); }));
    }
    wrap.addEventListener('click', () => { if (activeFocus) setFocus(''); });
    updateFocusUi(activeFocus);
    ap(wrap, listEl, makeLocalNote?.());
    ap(panel, wrap);
    return { setFocus, getFocus: () => activeFocus };
  };

  const pub = { isColdId, createScopeCacheStore, MODELS_CHART_I18N, normChartLang, getChartStrings, resolveHomeModelColours, applyModelSwatchColor, renderModelsView };
  if (typeof module === 'object' && module.exports) module.exports = { ...pub, LS_CHAR_BUDGET, COLD_PREFIX, compactRecord, buildTieredLocalPayload, idbReadScope: (k) => idbOp(k), idbWriteScope: (k, full) => idbOp(k, full || []), resetIdbHandle: () => { dbP = null; } };
  G.__agPrismHomeStorage = pub;
})(typeof globalThis < 'u' ? globalThis : window);
