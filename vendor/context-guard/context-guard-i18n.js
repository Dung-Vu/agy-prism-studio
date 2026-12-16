// AGY Prism Studio - Ch24 Context Guard (1/3): bilingual (vi + en) copy, monochrome card CSS & selectors
(function (root, factory) {
  const api = factory();
  if (root) root.__agPrismContextGuardI18n = api;
  if (typeof window !== 'undefined' && window && window !== root) window.__agPrismContextGuardI18n = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const LOCALES = Object.freeze(['vi', 'en']);
  const LOCALE_MAP = Object.freeze({
    vi: 0,
    'vi-vn': 0,
    en: 1,
    'en-us': 1,
    'en-gb': 1,
  });

  // @@COPY = key + 2 locales (0:vi, 1:en); @@SEL = selectors (~ -> [data-testid=")
  const ASSET_TABLE = [
    '@@COPY',
    'title\tTự động nén\tAuto-Compact',
    'titleTip\tTự nén ngầm ở nền, không làm gián đoạn nội dung đang soạn\tSilent background compact',
    'off\tTắt\tOff',
    'thLabel\tNgưỡng\tThreshold',
    'compactNowBtn\tNén ngay\tCompact now',
    'stIdle\tSẵn sàng\tReady',
    'stWaiting\tChờ lượt\tWaiting',
    'stCompacting\tĐang nén…\tCompacting…',
    'stQueuedLs\tĐã xếp hàng\tQueued',
    'stFreed\tGiải phóng\tFreed',
    'stFailed\tChưa chạy\tNot sent',
    'stFailedTip\tKhông có phản hồi nền; thử lại hoặc gõ /compact\tNo response; retry or /compact',
    'stWaitTip\tĐang chờ phản hồi hoặc phê duyệt hoàn tất\tWaiting for current reply or approval to finish',
    '@@SEL',
    'CONV\t~conversation-view"]',
    'VIEWPORT\t~autoscroll-viewport"]',
    'SIDE_PANEL\t[data-side-panel-focus-scope="true"],[data-side-panel-body],~side-question-panel"],~side-question-conversation"],~side-question-tab-conversation"],~side-question-tab-content"],~side-question-tab-composer"],~subagent-tab-conversation"],~subagent-tab-content"],~subagent-tab-composer"]',
    'DIFF_SKIP\t~changed-files-card"],.monaco-diff-editor',
    'APPROVAL_BOX\t~ask-question-entry"],~ask-question-option"],~run-command-confirmation"],~command-approval-card"],~tool-approval-card"],~takeover-banner"],~takeover-dialog"],~user-takeover-prompt"],~permission-prompt"],~confirm-action-card"]',
    'APPROVAL_BTN\t~run-command-button"],~run-command-confirm-button"],~accept-command-button"],~approve-command-button"],~approve-tool-button"],~takeover-continue-button"]',
    'DIALOG_SKIP\t[role="dialog"],.agy-overlay,~overview-panel"]',
    'STREAM\t~input-cancel-button"],~stop-button"],~cancel-button"],[data-is-streaming="true"],[data-streaming="true"],[aria-busy="true"]',
    'PULSE_BAR\t#ag-prism-pulse-bar,[data-ag-prism-pulse-bar="true"],#ag-pulse-status-bar,[data-ag-pulse-bar="true"]',
    'COMPACTING\t[data-testid*="compact"],[data-compacting="true"]',
    'NOTICE\t~cleared-step-notice"]',
    'COLLAPSED\t.grid-rows-\\[0fr\\]',
  ].join('\n');

  const copyRows = {};
  const selectorRows = {};
  let section = '';
  for (const line of ASSET_TABLE.split('\n')) {
    if (line.startsWith('@@')) { section = line.slice(2); continue; }
    const tab = line.indexOf('\t');
    if (tab <= 0) continue;
    if (section === 'COPY') copyRows[line.slice(0, tab)] = line.slice(tab + 1).split('\t');
    else if (section === 'SEL') selectorRows[line.slice(0, tab)] = line.slice(tab + 1);
  }

  const COPY = Object.freeze(Object.fromEntries(Object.entries(copyRows).map(([key, vals]) => [key, Object.freeze(vals)])));
  const SEL = Object.freeze(Object.fromEntries(Object.entries(selectorRows).map(([key, raw]) => [key, raw.replace(/~/g, '[data-testid="')])));

  // Pure ASCII monochrome charcoal (dark) & crisp paper (light) CSS, 0 cool blue, <= 1.6 KB
  const CARD_CSS =
    '.ag-pcg-sec{--w:255,255,255;--fd:rgba(var(--w),.08);--tr:rgba(var(--w),.04);--tb:rgba(var(--w),.08);--ac:rgba(var(--w),.12);--ab:rgba(var(--w),.16);--at:var(--f,#ececef);--sh:none;--bc:var(--mu,#98989f);--bh:rgba(var(--w),.07);--hc:#f4f4f5;--pb:rgba(var(--w),.09);--ob:rgba(var(--w),.10);--oc:var(--at);--wb:rgba(var(--w),.07);--wc:var(--at);grid-column:1/-1;display:flex;flex-direction:column;gap:6px;margin:4px 0 0;padding:9px 0 1px;border-top:1px solid var(--d,var(--fd));font:500 11px/1.3 var(--ui,system-ui,sans-serif);color:var(--bc);min-width:0;box-sizing:border-box}' +
    ':host([data-pv-light="1"]) .ag-pcg-sec{--w:24,24,24;--ac:#fff;--ab:rgba(24,24,24,.1);--at:#181818;--sh:0 1px 2px rgba(0,0,0,.07);--bc:#525252;--hc:#141414;--ob:rgba(24,24,24,.08);--oc:#181818;--wb:rgba(24,24,24,.06);--wc:#303030}' +
    '.ag-pcg-hd,.ag-pcg-row{display:flex;align-items:center;gap:6px;min-width:0}.ag-pcg-hd{justify-content:space-between}' +
    '.ag-pcg-lbl{font-weight:600;color:var(--at);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.ag-pcg-st{flex:none;padding:2px 7px;border-radius:99px;background:var(--tr);color:var(--bc);font-size:10px;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}' +
    '.ag-pcg-st[data-tone="ok"]{background:var(--ob);color:var(--oc)}.ag-pcg-st[data-tone="warn"]{background:var(--wb);color:var(--wc)}.ag-pcg-st[data-tone="wait"]{background:var(--ac);color:var(--at)}' +
    '.ag-pcg-cap{flex:none;min-width:26px;font-size:10.5px}.ag-pcg-seg{flex:1 1 auto;min-width:0;display:flex;gap:2px;padding:2px;border-radius:7px;background:var(--tr);border:1px solid var(--tb)}' +
    '.ag-pcg-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--bc);font:500 10.5px/1 var(--ui,system-ui,sans-serif);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background-color .14s,border-color .14s,color .14s}' +
    '.ag-pcg-seg .ag-pcg-btn{flex:1 1 0;min-width:0;height:20px;padding:0 3px}.ag-pcg-btn:hover{background:var(--bh);color:var(--hc)}' +
    '.ag-pcg-seg [aria-pressed="true"]{background:var(--ac);border-color:var(--ab);color:var(--at);box-shadow:var(--sh)}' +
    '.ag-pcg-act-btn{width:100%;height:26px;padding:0 8px;border-radius:6px;background:var(--pb);border-color:var(--ab);color:var(--at);font-size:11px}' +
    '.ag-pcg-act-btn:hover:not(:disabled){background:var(--ac)}.ag-pcg-act-btn:disabled{opacity:.55;cursor:default}' +
    '.ag-pcg-btn:focus-visible{outline:1.5px solid var(--ab);outline-offset:1px}:host([data-pv-motion="off"]) .ag-pcg-btn{transition:none}';

  const THRESHOLDS = Object.freeze(['off', '75', '80', '85', '90']);
  const THRESHOLD_ORDER = Object.freeze(['75', '80', '85', '90', 'off']);
  const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const SCROLL_NAV_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' ']);

  function resolveLocaleIdx(rawLang, doc, win) {
    const picked = String(
      (rawLang && rawLang !== 'auto' ? rawLang : '') ||
        doc?.documentElement?.getAttribute?.('data-ag-cs-lang') ||
        doc?.documentElement?.getAttribute?.('data-ag-prism-lang') ||
        win?.navigator?.languages?.[0] ||
        win?.navigator?.language ||
        ''
    )
      .trim()
      .toLowerCase()
      .replace(/_/g, '-');
    if (!picked) return 0;
    const clean = picked.split(/[.@]/)[0];
    if (!clean) return 0;
    if (
      clean === 'vi' ||
      clean.startsWith('vi-') ||
      clean === 'vietnamese' ||
      clean === 'tieng viet' ||
      clean === 'tieng-viet' ||
      clean === 'ti\u1ebfng vi\u1ec7t' ||
      clean === 'ti\u1ebfng-vi\u1ec7t'
    ) {
      return 0;
    }
    if (Object.prototype.hasOwnProperty.call(LOCALE_MAP, clean)) return LOCALE_MAP[clean];
    const base = clean.split('-')[0];
    return Object.prototype.hasOwnProperty.call(LOCALE_MAP, base) ? LOCALE_MAP[base] : 1;
  }

  const getCopyText = (key, idx) => (COPY[key] ? (COPY[key][idx] !== undefined ? COPY[key][idx] : COPY[key][1] || '') : '');

  const ASSETS = Object.freeze({
    CARD_CSS, SELECTORS: SEL, SEL, THRESHOLDS, THRESHOLD_ORDER, GUID_RE, SCROLL_NAV_KEYS,
    VERIFY_POLL_MS: 900, VERIFY_MAX_MS: 30000, VERIFY_QUEUED_MAX_MS: 120000,
    COOLDOWN_MS: 120000, SETTLE_MS: 500, RESULT_HOLD_MS: 5000, RESULT_DROP_PCT: 8, NOTICE_JITTER_MS: 8000,
  });

  return Object.freeze({ LOCALES, LOCALE_MAP, COPY, ASSETS, resolveLocaleIdx, getCopyText });
});
