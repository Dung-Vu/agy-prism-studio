(() => {
const g = globalThis, SEC = 'ag-cs-settings-sec', CID = 'ag-prism-settings-bridge-css', D = 'Prism Dock', V = 'var(--ag-prism-', BR = 'data-ag-prism-settings-bridge';
const PRISM_STORAGE_KEYS = 'ag-prism:config|ag-prism:lastFileConfig|agClaudeStyle.settings.v3|ag-claude-style:config|ag-prism:trajRollup.v1|ag-prism:homeSessionScope.v1|ag-prism:settings-open|ag-prism:settings-subtab|__op_chroma_v1|agCs.pulseVialMode.v1|ag_prism_thought_zh_cache_v1|ag_prism_thought_view_mode_v1|ag_prism_thought_style_tag_v1|ag_prism_pp_muted|ag.prism.effortMemory.v1|ag.codexEffortSlider.settings.v1'.split('|');
const PRISM_STORAGE_PREFIXES = ['ag-prism:trajRollup.v1:'];
const AP = /^(Appearance|Giao di\u1ec7n)$/i;
const L10N = {
  vi: [`C\u00e0i \u0111\u1eb7t giao di\u1ec7n & m\u00f4-\u0111un t\u1ea1i ${D}`, `M\u1edf ${D}`],
  en: [`Visual & module settings in ${D}`, `Open ${D}`],
};
const CSS = `#${SEC}{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0;padding:10px;border-radius:8px;border:1px solid ${V}border-default,#5554);background:${V}bg-card,#8881);color:${V}text-primary,inherit)}#${SEC} p{margin:0;font-size:12px;opacity:.8}#${SEC} button{border:0;background:${V}accent,#6366f1);color:var(--primary-foreground,#fff);border-radius:6px;padding:6px 10px;cursor:pointer}`;
const getWin = () => (g.window && typeof g.window === 'object' ? g.window : g);
const resolveLocale = (r) => {
  const w = getWin(), doc = w.document || g.document;
  const raw = String(r || w.__agPrism?.getLanguage?.() || g.__agPrism?.getLanguage?.() || doc?.documentElement?.lang || 'vi').trim().toLowerCase().replace(/_/g, '-');
  if (!raw || raw === 'auto') return 'vi';
  if (raw === 'vi' || raw.startsWith('vi-') || raw === 'vietnamese') return 'vi';
  return 'en';
};
const mapTab = (t) => (t = String(t || '').toLowerCase(), /wall|bg/.test(t) ? 'wallpaper' : /work|ws|home|part/.test(t) ? 'workspace' : /masc|pet/.test(t) ? 'mascot' : /ai|sug|telem|prompt/.test(t) ? 'ai' : /sys|mod|gen|perf|i18n|back|about/.test(t) ? 'system' : 'appearance');
const openSettings = (t, tg) => {
  const k = mapTab(t), w = getWin(), d = w.__agPrismDock || g.__agPrismDock, fn = (tg && d?.toggle) || d?.open;
  if (typeof fn === 'function') return fn.call(d, { tab: k }), { ok: !0, tab: k };
  const CE = w.CustomEvent || g.CustomEvent, evWin = w.dispatchEvent ? w : g;
  if (typeof evWin.dispatchEvent === 'function' && typeof CE === 'function') return evWin.dispatchEvent(new CE('ag-prism-open-dock', { detail: { tab: k } })), { ok: !0, tab: k };
  return { ok: !1, tab: k };
};
const cleanCfg = (v) => { try { return v && typeof v === 'object' ? JSON.parse(JSON.stringify(v, (k, x) => k && (k[0] === '_' || /proto|constr|token|secret|pass|key|auth|cookie/i.test(k)) ? void 0 : x)) : {}; } catch { return {}; } };
const buildSanitizedConfigExport = (currentSettings = {}, version = '1.0.9-beta.2', legacyVer) => {
  if (typeof version !== 'string' || !version) version = typeof legacyVer === 'string' && legacyVer ? legacyVer : '1.0.9-beta.2';
  return { schema: 'agy-prism-studio-config-v1', version: String(version || '1.0.9-beta.2'), settings: cleanCfg(currentSettings) };
};
const clearStorage = (s = getWin().localStorage || g.localStorage) => {
  let n = 0;
  if (s?.removeItem) {
    for (const k of PRISM_STORAGE_KEYS) try { if (!s.getItem || s.getItem(k) !== null) { s.removeItem(k); n++; } } catch {}
    for (let i = s.length || 0; i--;) try { const k = s.key?.(i); if (k?.startsWith(PRISM_STORAGE_PREFIXES[0])) { s.removeItem(k); n++; } } catch {}
  }
  return n;
};
const findHost = (d) => {
  const q = (r, s) => r?.querySelector?.(s), sc = q(d, '[data-testid="settings-main-scroller"]'), sb = !sc && q(d, '[data-testid="settings-sidebar"]');
  if (sb) return [sb];
  for (const r of sc ? [sc] : d.querySelectorAll?.('[role="dialog"]') || []) {
    const a = q(r, '[data-prism-anchor="appearance"]'); if (a) return [a.parentElement || a, a];
    for (const tag of ['h2', 'h1', 'h3']) for (const h of r.querySelectorAll?.(tag) || []) if (AP.test((h.textContent || '').trim())) return [h.parentElement || r];
    if (sc) return [sc];
  }
  return [];
};
const mountBridge = (ctx = {}) => {
  const d = ctx.document || getWin().document || g.document; if (!d?.createElement) return { mounted: !1 };
  const [h, a] = findHost(d), ge = (i) => d.getElementById?.(i), mk = (t, p) => (p ? p.appendChild(d.createElement(t)) : d.createElement(t));
  let s = ge(SEC); if (!h) return s?.remove?.(), { mounted: !1 };
  if (!ge(CID) && d.head) Object.assign(mk('style', d.head), { id: CID, textContent: CSS });
  const l = resolveLocale(ctx.lang || ctx.getLang?.() || ctx.settings?.language || ctx.getConfig?.()?.language), [ds, ct] = L10N[l] || L10N.vi;
  if (s && s.getAttribute?.(BR) !== '1') s.__agMascotStageApi?.dispose?.(), s.remove?.(), s = null;
  if (!s) {
    s = mk('section'); s.id = SEC;
    ['data-ag-owned', 'data-ag-no-i18n', BR].forEach((k) => s.setAttribute(k, '1'));
    const x = mk('div', s); mk('b', x).textContent = 'AGY Prism Studio'; s._p = mk('p', x);
    const b = mk('button', s); b.type = 'button'; b.setAttribute('data-ag-prism-open-dock-btn', '1');
    b.addEventListener?.('click', (e) => {
      e?.stopPropagation?.();
      if (s.closest?.('[role="dialog"]')) setTimeout(() => openSettings('appearance'), 0);
      else openSettings('appearance');
    });
    s._b = b;
  }
  s.setAttribute('data-ag-locale', l); s.setAttribute('data-ag-cs-lang', l);
  const p = s._p || s.querySelector?.('p'), b = s._b || s.querySelector?.('button');
  if (p) p.textContent = ds; if (b) b.textContent = ct;
  if (s.parentNode !== h) a?.nextSibling ? h.insertBefore(s, a.nextSibling) : h.appendChild(s);
  return { mounted: !0, locale: l };
};
const destroyBridge = (d = getWin().document || g.document) => {
  try { [SEC, CID].forEach((x) => d?.getElementById?.(x)?.remove?.()); } catch {}
  for (const w of [getWin(), g]) try { delete w.__agSettingsReady; delete w.__agOpenSettings; delete w.__agToggleSettings; } catch {}
};
const api = g.__agPrismSettingsPanel = Object.assign(g.__agPrismSettingsPanel || {}, {
  SETTINGS_SEC_ID: SEC, PRISM_STORAGE_KEYS, PRISM_STORAGE_PREFIXES,
  clearPrismLocalStorage: clearStorage, buildSanitizedConfigExport,
  mountOrSyncSettingsSection: mountBridge, openSettings,
  toggleSettings: (t) => openSettings(t, 1), destroy: destroyBridge, resolveLocale,
});
for (const w of [getWin(), g]) try { w.__agPrismSettingsPanel = api; w.__agSettingsReady = !0; w.__agOpenSettings = openSettings; w.__agToggleSettings = api.toggleSettings; } catch {}
if (typeof module === 'object' && module?.exports) module.exports = api;
})();
