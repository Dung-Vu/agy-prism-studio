// AGY Prism Studio — OpenAI-Compatible Thought Translator Settings Workbench UI (vi + en)
// Extracted modular UI component mounted on globalThis.__agPrismThoughtSettingsUi

(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G) return;

  const WB_STR_KEYS =
    'defaultProfName|customProfPrefix|viewLabel|optImmersive|optBilingual|styleLabel|optTech|optConcise|optCustom|customPromptPh|profilesLabel|addProfile|delProfile|fieldName|fieldNamePh|fetchModels|saveBtn|testBtn|clearCacheBtn|privacyHint|keylessPh|keylessBadge|clearKeyBtn|keyClearedBadge|fetchingModels|fetchErr|savingCfg|saveErr|testingConn|testErr|clearDualOk|clearLocalOk|usageHint|bridgeOfflineHint|proxyLabel|proxyModeAuto|proxyModeCustom|proxyModeDirect|proxyHintAuto|proxyHintDirect|proxyHintValid|proxyHintSavedAuth|proxyHintInvalid|proxyClearBtn|toolSumLabel|toolSumDesc|toolSumOn|toolSumOff'.split(
      '|'
    );
  const wbFmt = (t, args) => t.replace(/\{(\d)\}/g, (_, i) => String(args[i] ?? ''));
  const WB_FMT_SPECS = [
    ['savedKeyPh', (t) => (m) => wbFmt(t, [m])],
    ['cacheBadge', (t) => (n) => wbFmt(t, [n])],
    ['cacheDetail', (t) => (l, d, k) => wbFmt(t, [l, d]) + (k ? ` (${k})` : '')],
    ['quickSelect', (t) => (n) => wbFmt(t, [n])],
    ['fetchOk', (t) => (n, ms) => wbFmt(t, [n, ms])],
    ['saveOk', (t, f0, f1) => (nm, md) => wbFmt(t, [nm || f0, md || f1])],
    ['testOk', (t) => (ms, md, r) => wbFmt(t, [ms, md, r])],
  ];
  const WB_DATA = {
    en: [
      'Primary OpenAI Profile|Profile|Reading View|Translated Only|Bilingual Stacked|Polishing Style|Technical Manuscript|Concise Key Points|Custom Prompt|Enter local-only custom system prompt (saved in ~/.gemini/config/, never in Git)…|OpenAI Endpoint Profiles|+ New|Delete|Profile Name|e.g. Primary Gateway / Local Ollama|Fetch Models|Save Config|Send Test Message|Clear Cache|API keys & custom prompts are stored locally in ~/.gemini/config/ (0600) and never touch Git.|Optional for local endpoint|Keyless OK|Clear|Pending clear|Fetching upstream /models…|Failed to fetch models|Saving configuration…|Save failed (daemon offline)|Testing endpoint latency…|Connection test failed|✓ Cleared translation cache|✓ Cleared local cache|Expand an English thinking block to view translations; blocks already in your target language keep the original text; free machine translation automatically follows your system proxy.|Prism background service is disconnected. Please make sure the plugin daemon is running.|Custom Proxy URL|Auto|Custom|Direct|Leave blank to auto-detect env & OS system proxy; supports http://, https://, socks5://, socks5h://|Direct mode enabled: env & OS system proxies are bypassed.|✓ Proxy URL valid (prioritized after save; credentials redacted)|✓ Saved proxy with redacted credentials (clear or overwrite to change)|✕ Invalid proxy URL: only http://, https://, socks5://, socks5h:// (port 1–65535, no control chars)|Clear|Translate "Exploring" Tool Summaries|Batch-translate short English prose in Exploring/tool lists (off by default); auto-protects filenames, paths, line refs & exit codes, and restores raw text when off.|On|Off',
      ['Saved {0} (leave blank to keep)', 'Cache: {0}', 'Frontend: {0} / Daemon: {1}', '▾ Quick-select from {0} models…', '✓ Loaded {0} models · {1}ms', '✓ Saved ({0} · {1})', '✓ Connected · {0}ms · Reply: "{2}"'],
      'Profile',
      'No model',
    ],
    vi: [
      "Hồ sơ OpenAI chính|Hồ sơ|Chế độ đọc|Chỉ bản dịch|Song ngữ đối chiếu|Phong cách dịch|Ghi chú kỹ thuật|Ý chính súc tích|Prompt tùy chỉnh|Nhập prompt hệ thống tùy chỉnh chỉ lưu cục bộ (tại ~/.gemini/config/, không đưa lên Git)…|Hồ sơ kết nối OpenAI|+ Mới|Xóa|Tên hồ sơ|vd: Cổng chính / Ollama cục bộ|Tải model|Lưu cấu hình|Gửi tin nhắn thử|Xóa cache|API key và prompt tùy chỉnh được lưu cục bộ tại ~/.gemini/config/ (0600) và không bao giờ đẩy lên Git.|Tùy chọn cho endpoint cục bộ|Không cần key|Xóa|Đang chờ xóa|Đang lấy danh sách /models…|Không tải được model|Đang lưu cấu hình…|Lưu thất bại (daemon ngoại tuyến)|Đang kiểm tra độ trễ endpoint…|Kiểm tra kết nối thất bại|✓ Đã xóa cache dịch|✓ Đã xóa cache cục bộ|Mở rộng khối suy nghĩ tiếng Anh để xem bản dịch; các khối đã ở ngôn ngữ đích sẽ giữ nguyên văn bản gốc; dịch máy miễn phí tự động dùng proxy hệ thống.|Dịch vụ nền Prism đã ngắt kết nối. Hãy đảm bảo daemon của plugin đang chạy.|URL proxy tùy chỉnh|Tự động|Tùy chỉnh|Trực tiếp|Để trống để tự động phát hiện proxy môi trường & hệ điều hành; hỗ trợ http://, https://, socks5://, socks5h://|Đã bật chế độ trực tiếp: bỏ qua proxy môi trường và hệ điều hành.|✓ URL proxy hợp lệ (ưu tiên sau khi lưu; thông tin xác thực được ẩn)|✓ Đã lưu proxy kèm thông tin xác thực đã ẩn (xóa hoặc ghi đè để đổi)|✕ URL proxy không hợp lệ: chỉ hỗ trợ http://, https://, socks5://, socks5h:// (cổng 1–65535, không chứa ký tự điều khiển)|Xóa|Dịch tóm tắt công cụ \"Exploring\"|Dịch hàng loạt câu mô tả tiếng Anh ngắn trong danh sách Exploring/công cụ (mặc định tắt); tự động bảo vệ tên tệp, đường dẫn, tham chiếu dòng & mã thoát, và khôi phục văn bản gốc khi tắt.|Bật|Tắt",
      "Đã lưu {0} (để trống để giữ nguyên)|Cache: {0}|Giao diện: {0} / Daemon: {1}|▾ Chọn nhanh từ {0} model…|✓ Đã tải {0} model · {1}ms|✓ Đã lưu ({0} · {1})|✓ Đã kết nối · {0}ms · Phản hồi: \"{2}\"".split('|'),
      "Hồ sơ",
      "Chưa có model",
    ],
  };
  const WORKBENCH_I18N = Object.fromEntries(
    Object.entries(WB_DATA).map(([lk, [strRow, fmts, f0, f1]]) => {
      const vals = strRow.split('|');
      const obj = {};
      for (let i = 0; i < WB_STR_KEYS.length; i++) obj[WB_STR_KEYS[i]] = vals[i];
      for (let i = 0; i < WB_FMT_SPECS.length; i++) {
        obj[WB_FMT_SPECS[i][0]] = WB_FMT_SPECS[i][1](fmts[i], f0, f1);
      }
      return [lk, obj];
    })
  );

  const EXTRA_KEYS = 'titlesLabel|titlesDesc|diagBtn|diagRunning|diagBridgeLbl|diagBridgeOnline|diagBridgeOffline|diagProfileLbl|diagModeAi|diagModeMachine|diagModeOff|diagProfileOk|diagProfileMissing|diagIssueUrl|diagIssueModel|diagIssueKey|diagConnLbl|diagConnOk|diagConnSkipped|diagConnOffline|diagConnFail|diagProxyNone|diagProxyOs|diagRemedyLbl|diagHealthy|diagRemedyOffline|diagRemedyAuth|diagRemedyProxy|diagRemedyProfile|diagRemedyGeneral|diagCopyBtn|diagCopied|noThoughtBodyHint'.split('|');
  const EXTRA_ROWS = {
    en: 'Auto-Translate Conversation Titles|Translates English conversation titles in the render layer only (off by default); never modifies underlying session data, skips timestamps/paths/filenames, and restores raw titles when off.|Diagnose|Diagnosing…|1. Daemon Bridge|Online|Offline (daemon disconnected)|2. Mode & Profile|AI Polish|Machine|Off|Profile ready|Incomplete config|Invalid Base URL|Missing Model ID|Missing API Key|3. Proxy & Connectivity|Connected|Skipped (translator off)|Unavailable (bridge offline)|Unreachable|Direct / No proxy|OS Proxy|4. Troubleshooting|All checks passed. Expand an English thought block to see translation.|Run the status command below in a terminal to verify the daemon, then relaunch Antigravity via its patched shortcut.|Upstream authentication failed. Check your API key, quota, and model permissions.|Upstream or proxy timed out / unreachable. Switch Auto / Custom / Direct proxy mode and verify your local proxy port.|Fill in a valid Base URL, Model ID, and API Key (local Ollama can omit key), or switch to free Machine Translation.|Run the status command below to inspect installation & daemon health, or restart Antigravity.|Copy|Copied ✓|This conversation or selected model does not output expandable thought body text to the UI (only status/duration is shown), so there is no thought body to translate; tool step summary and conversation title translation still work normally.',
    vi: "Tự động dịch tiêu đề hội thoại|Chỉ dịch tiêu đề hội thoại tiếng Anh ở lớp hiển thị (mặc định tắt); không sửa dữ liệu phiên gốc, bỏ qua dấu thời gian/đường dẫn/tên tệp và khôi phục tiêu đề gốc khi tắt.|Chẩn đoán|Đang chẩn đoán…|1. Cầu nối Daemon|Trực tuyến|Ngoại tuyến (mất kết nối daemon)|2. Chế độ & Hồ sơ|AI biên tập|Dịch máy|Tắt|Hồ sơ sẵn sàng|Cấu hình chưa đủ|Base URL không hợp lệ|Thiếu ID model|Thiếu API Key|3. Proxy & Kết nối|Đã kết nối|Đã bỏ qua (trình dịch đang tắt)|Không khả dụng (cầu nối ngoại tuyến)|Không thể kết nối|Trực tiếp / Không proxy|Proxy OS|4. Khắc phục sự cố|Mọi kiểm tra đều đạt. Mở rộng khối suy nghĩ tiếng Anh để xem bản dịch.|Chạy lệnh kiểm tra trạng thái bên dưới trong Terminal để xác minh daemon, sau đó mở lại Antigravity qua lối tắt đã vá.|Xác thực nguồn thất bại. Hãy kiểm tra API key, quota và quyền truy cập model.|Kết nối nguồn hoặc proxy quá thời gian / không thể truy cập. Hãy chuyển chế độ proxy Tự động / Tùy chỉnh / Trực tiếp và kiểm tra cổng proxy cục bộ.|Nhập Base URL, ID model và API Key hợp lệ (Ollama cục bộ có thể bỏ trống key), hoặc chuyển sang Dịch máy miễn phí.|Chạy lệnh trạng thái bên dưới để kiểm tra cài đặt & tình trạng daemon, hoặc khởi động lại Antigravity.|Sao chép|Đã sao chép ✓|Cuộc trò chuyện này hoặc model đã chọn không xuất nội dung suy nghĩ có thể mở rộng ra giao diện (chỉ hiển thị trạng thái/thời lượng), nên không có nội dung suy nghĩ để dịch; phần dịch tóm tắt bước công cụ và tiêu đề hội thoại vẫn hoạt động bình thường.",
  };
  for (const [lk, row] of Object.entries(EXTRA_ROWS)) {
    if (!WORKBENCH_I18N[lk]) continue;
    const vals = row.split('|');
    for (let i = 0; i < EXTRA_KEYS.length; i++) WORKBENCH_I18N[lk][EXTRA_KEYS[i]] = vals[i];
  }

  function normalizeLangCode(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s || s === 'auto') return '';
    if (/^vi\b/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';
    if (/^en\b/.test(s) || s === 'english') return 'en';
    return '';
  }

  function isLocalKeylessUrl(rawUrl) {
    const raw = String(rawUrl || '').trim();
    if (!raw) return false;
    const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) ? raw : 'http://' + raw;
    try {
      const u = new URL(withProto);
      const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (
        !host ||
        host === '0.0.0.0' ||
        host === '100.100.100.200' ||
        host === 'metadata.google.internal' ||
        host === 'metadata' ||
        host === 'instance-data' ||
        /^fd00:ec2::254$/i.test(host) ||
        /^169\.254(?:\.\d{1,3}){2}$/.test(host)
      ) {
        return false;
      }
      if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host === '::1' ||
        host === 'host.docker.internal' ||
        host === 'gateway.docker.internal'
      ) {
        return true;
      }
      if (/^127(?:\.\d{1,3}){3}$/.test(host)) return true;
      if (/^10(?:\.\d{1,3}){3}$/.test(host)) return true;
      if (/^192\.168(?:\.\d{1,3}){2}$/.test(host)) return true;
      if (/^172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}$/.test(host)) return true;
      if (/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2}$/.test(host)) return true;
      if (/^(?:fc|fd|fe80:)/i.test(host)) return true;
      if (/\.(?:local|lan|internal|home|arpa)$/i.test(host)) return true;
      if (!host.includes('.') && !host.includes(':')) return true;
      return false;
    } catch {
      return false;
    }
  }

  function validateCustomProxyInput(rawProxy, savedMaskedProxy = '') {
    const rawStr = String(rawProxy || '');
    if (/[\r\n\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(rawStr)) {
      return { ok: false, empty: false, reason: 'control-chars' };
    }
    const s = rawStr.trim();
    if (!s) return { ok: true, empty: true, savedAuth: false };
    if (s.includes('••••')) {
      if (savedMaskedProxy && s === savedMaskedProxy) {
        return { ok: true, empty: false, savedAuth: true };
      }
      return { ok: false, empty: false, reason: 'invalid-mask' };
    }
    if (/[\u0000-\u001f\u007f]/.test(s)) {
      return { ok: false, empty: false, reason: 'control-chars' };
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) {
      if (!/^(?:https?|socks5h?):\/\//i.test(s)) {
        return { ok: false, empty: false, reason: 'unsupported-protocol' };
      }
    } else if (s.includes('=') || /^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+$)/.test(s)) {
      return { ok: false, empty: false, reason: 'invalid-format' };
    }
    const withScheme = /^(?:https?|socks5h?):\/\//i.test(s) ? s : `http://${s}`;
    try {
      const u = new URL(withScheme);
      if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(u.protocol)) {
        return { ok: false, empty: false, reason: 'unsupported-protocol' };
      }
      const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (
        !host ||
        /[\u0000-\u001f\u007f\s=@/?#]/.test(host) ||
        host === '0.0.0.0' ||
        host === '100.100.100.200' ||
        host === 'metadata.google.internal' ||
        host === 'metadata' ||
        host === 'instance-data' ||
        /^fd00:ec2::254$/i.test(host) ||
        /^169\.254(?:\.\d{1,3}){2}$/.test(host)
      ) {
        return { ok: false, empty: false, reason: 'invalid-host' };
      }
      if (u.port) {
        if (!/^\d{1,5}$/.test(u.port)) return { ok: false, empty: false, reason: 'invalid-port' };
        const p = Number(u.port);
        if (!Number.isInteger(p) || p < 1 || p > 65535) return { ok: false, empty: false, reason: 'invalid-port' };
      }
      let user = '';
      let pass = '';
      try { user = decodeURIComponent(u.username || ''); } catch { user = u.username || ''; }
      try { pass = decodeURIComponent(u.password || ''); } catch { pass = u.password || ''; }
      if (/[\u0000-\u001f\u007f]/.test(user) || /[\u0000-\u001f\u007f]/.test(pass)) {
        return { ok: false, empty: false, reason: 'control-chars' };
      }
      return { ok: true, empty: false, savedAuth: false, protocol: u.protocol };
    } catch {
      return { ok: false, empty: false, reason: 'invalid-url' };
    }
  }

  function applyNoTranslateAttrs(el) {
    if (!el || !el.setAttribute) return el;
    el.setAttribute('data-ag-no-i18n', '');
    for (const s of 'translate=no,data-no-translate=true,data-ag-localization-skip=true,data-agy-no-translate=true,data-antigravity-zh-skip=1'.split(',')) {
      const p = s.split('=');
      el.setAttribute(p[0], p[1]);
    }
    return el;
  }

  function setToggleAttr(el, name, on) {
    if (!el) return;
    if (typeof el.toggleAttribute === 'function') {
      el.toggleAttribute(name, Boolean(on));
    } else if (on) {
      el.setAttribute(name, '');
    } else {
      el.removeAttribute(name);
    }
  }

  // @host-compat: read-only check for reply/tool nodes without thinking-collapsible-trigger (Issue #184)
  function probeConvThoughtBodyState(doc) {
    const empty = { hasConv: false, hasActivity: false, triggerCount: 0, noThoughtBody: false };
    if (!doc || typeof doc.querySelector !== 'function') return empty;
    try {
      const conv = doc.querySelector('[data-testid="conversation-view"]');
      if (!conv || typeof conv.querySelector !== 'function') return empty;
      const hasActivity = Boolean(
        conv.querySelector('[data-testid="agent-response"], [data-testid="worked-for-collapsible"], [data-testid="tool-group-collapsible"]')
      );
      if (!hasActivity) return { hasConv: true, hasActivity: false, triggerCount: 0, noThoughtBody: false };
      const triggers =
        typeof conv.querySelectorAll === 'function'
          ? conv.querySelectorAll('button[data-testid="thinking-collapsible-trigger"]')
          : null;
      const triggerCount = triggers
        ? triggers.length
        : conv.querySelector('button[data-testid="thinking-collapsible-trigger"]')
        ? 1
        : 0;
      return { hasConv: true, hasActivity: true, triggerCount, noThoughtBody: triggerCount === 0 };
    } catch (_) {
      return empty;
    }
  }

  function resolveThoughtApi() {
    if (typeof window !== 'undefined' && window.__agPrismThought) return window.__agPrismThought;
    return G.__agPrismThought || null;
  }

  function resolveHostPrism() {
    if (typeof window !== 'undefined' && window.__agPrism) return window.__agPrism;
    return G.__agPrism || null;
  }

  function hasThoughtBridge() {
    const br =
      (typeof window !== 'undefined' && window.__agPrismThoughtBridge) || G.__agPrismThoughtBridge || null;
    return Boolean(br && typeof br === 'object');
  }

  // Strictly prioritize `__agPrismThoughtBridge` over raw V8 CDP binding `__agPrismThoughtCall(jsonStr) -> void`!
  function resolveThoughtRpcCall() {
    const br =
      (typeof window !== 'undefined' && window.__agPrismThoughtBridge) || G.__agPrismThoughtBridge || null;
    if (br) {
      return (payload) => {
        const act = payload && payload.action;
        if (act === 'cache-stats' && typeof br.cacheStats === 'function') return br.cacheStats();
        if (act === 'clear-cache' && typeof br.clearCache === 'function') return br.clearCache();
        if (act === 'cancel-translate' && typeof br.cancelTranslate === 'function') return br.cancelTranslate(payload);
        if (typeof br.call === 'function') return br.call(payload);
        return Promise.resolve({ ok: false, offline: true });
      };
    }
    const rawFn =
      (typeof window !== 'undefined' && typeof window.__agPrismThoughtCall === 'function' && window.__agPrismThoughtCall) ||
      (typeof G.__agPrismThoughtCall === 'function' && G.__agPrismThoughtCall) ||
      null;
    if (rawFn) {
      return (payload) => {
        const ret = rawFn(payload);
        return ret && typeof ret.then === 'function' ? ret : Promise.resolve({ ok: false, offline: true });
      };
    }
    return null;
  }

  function resolveWorkbenchLang(doc, explicitLang, getLangFn, isZhFn) {
    if (typeof getLangFn === 'function') {
      const fromFn = normalizeLangCode(getLangFn());
      if (fromFn) return fromFn;
    }
    const fromProp = normalizeLangCode(explicitLang);
    if (fromProp) return fromProp;
    try {
      const docEl = doc && doc.documentElement;
      if (docEl && docEl.getAttribute) {
        const csLang = normalizeLangCode(docEl.getAttribute('data-ag-cs-lang'));
        if (csLang) return csLang;
        const prismLang = normalizeLangCode(docEl.getAttribute('data-ag-prism-lang'));
        if (prismLang) return prismLang;
      }
      const hostLang = normalizeLangCode(resolveHostPrism()?.getState?.()?.cfg?.language);
      if (hostLang) return hostLang;
      const navObj = G && 'navigator' in G ? G.navigator : (typeof navigator !== 'undefined' ? navigator : null);
      const navLang = normalizeLangCode(navObj?.language || '');
      if (navLang) return navLang;
    } catch (_) {}
    return 'en';
  }

  function createThoughtAiConfigBox({
    mkEl,
    btnClass,
    ui = {},
    lang,
    getLang,
    isZh,
    getMode,
    hideViewBar,
    runGuardedMut,
  }) {
    const doc = typeof document !== 'undefined' ? document : G.document || null;
    if (!doc) {
      return {
        box: null,
        onModeSwitched() {},
        onViewSwitched() {},
        onLanguageChanged() {},
        ensureLoaded() {},
        reloadConfig() {
          return Promise.resolve({ ok: false });
        },
      };
    }

    const guard = typeof runGuardedMut === 'function' ? runGuardedMut : (fn) => fn();
    const modeFn = typeof getMode === 'function' ? getMode : () => 'ai';
    let currentExplicitLang = lang || '';

    const getPack = () => {
      const code = resolveWorkbenchLang(doc, currentExplicitLang, getLang, isZh);
      return WORKBENCH_I18N[code] || WORKBENCH_I18N.en;
    };

    const css = (el, s) => {
      if (el?.style) Object.assign(el.style, s);
      return el;
    };
    const setVis = (el, show, disp = '') => {
      el.hidden = !show;
      if (el.style) el.style.display = show ? disp : 'none';
    };
    const mkBtn = (cls, tid, text) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = cls;
      if (tid) b.setAttribute('data-testid', tid);
      if (text !== undefined) b.textContent = text;
      return b;
    };

    const box = mkEl('div', 'ag-cs-thought-cfg-box');
    box.setAttribute('data-testid', 'prism-thought-ai-config');
    applyNoTranslateAttrs(box);
    box.hidden = modeFn() !== 'ai';

    const sharedMountSlot = css(mkEl('div', ''), { display: 'flex', flexDirection: 'column', gap: '10px' });
    box.appendChild(sharedMountSlot);

    const hostCfgView = resolveHostPrism()?.getState?.()?.cfg?.thoughtView;
    const initialApi = resolveThoughtApi();
    const initialViewMode =
      hostCfgView === 'bilingual' || hostCfgView === 'immersive'
        ? hostCfgView
        : initialApi && typeof initialApi.getViewMode === 'function'
        ? initialApi.getViewMode()
        : 'immersive';

    const initialPack = getPack();
    const state = {
      loaded: false,
      busy: false,
      viewMode: initialViewMode === 'bilingual' ? 'bilingual' : 'immersive',
      stylePreset: 'technical',
      customPrompt: '',
      proxyMode: 'auto',
      customProxyUrl: '',
      savedMaskedProxy: '',
      hasProxyCredentials: false,
      translateToolSummaries: false,
      translateTitles: false,
      dirtyToolSum: false,
      dirtyTitles: false,
      dirtyStyle: false,
      diagnosing: false,
      lastDiag: null,
      cacheCount: 0,
      cacheDetailText: '',
      activeProfileId: 'default',
      profiles: [
        {
          id: 'default',
          name: initialPack.defaultProfName,
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
          hasApiKey: false,
          maskedKey: '',
          draftKey: '',
        },
      ],
      fetchedModels: [],
    };
    let loadConfigPromise = null;
    let styleSaving = false, pendingStyle = null, styleSynced = false, styleEpoch = 0;
    const normStyle = (r) => { const m = r === 'tech' ? 'technical' : r; return ['technical', 'concise', 'custom'].includes(m) ? m : null; };

    // -1) Usage Hint, Background Bridge Status Banner & One-Click Diagnostics Strip
    const usageBanner = css(mkEl('div', 'ag-cs-thought-hint'), {
      display: 'flex', flexDirection: 'column', gap: '6px', padding: '7px 10px',
      borderRadius: 'var(--ag-cs-r-md, 8px)',
      border: '1px solid var(--ag-cs-border-1, rgba(128, 128, 128, 0.22))',
      background: 'var(--ag-cs-pill-bg, rgba(128, 128, 128, 0.06))',
    });
    usageBanner.setAttribute('data-testid', 'thought-usage-banner');
    applyNoTranslateAttrs(usageBanner);
    const usageTopRow = css(mkEl('div', 'ag-cs-thought-bar'), { alignItems: 'flex-start', gap: '8px' });
    const usageHintEl = mkEl('p', 'ag-cs-thought-hint');
    usageHintEl.setAttribute('data-testid', 'thought-usage-hint');
    usageHintEl.textContent = ui.thoughtUsageHint || initialPack.usageHint;

    const diagBtn = css(mkBtn('ag-cs-thought-btn', 'thought-diagnose-btn', ui.thoughtDiagBtn || initialPack.diagBtn), { flexShrink: '0' });
    usageTopRow.appendChild(usageHintEl);
    usageTopRow.appendChild(diagBtn);

    const bridgeWarnEl = css(mkEl('p', 'ag-cs-thought-hint'), { color: 'var(--warning, #D97706)', fontWeight: '500', opacity: '1' });
    bridgeWarnEl.setAttribute('data-testid', 'thought-bridge-warning');
    bridgeWarnEl.setAttribute('role', 'status');

    const noThoughtNoticeEl = css(mkEl('p', 'ag-cs-thought-hint'), { color: 'var(--warning, #D97706)', fontWeight: '500', opacity: '0.95' });
    noThoughtNoticeEl.setAttribute('data-testid', 'thought-no-body-notice');
    noThoughtNoticeEl.setAttribute('role', 'status');
    setVis(noThoughtNoticeEl, false);

    const diagPanel = css(mkEl('div', 'ag-cs-thought-diag-panel'), {
      display: 'none', flexDirection: 'column', gap: '4px', paddingTop: '6px',
      borderTop: '1px solid var(--ag-cs-border-1, rgba(128, 128, 128, 0.18))', fontSize: '11.5px',
    });
    diagPanel.setAttribute('data-testid', 'thought-diagnose-panel');
    diagPanel.setAttribute('role', 'status');
    applyNoTranslateAttrs(diagPanel);
    diagPanel.hidden = true;

    const mkDiagRow = (tid) => {
      const row = css(mkEl('div', 'ag-cs-thought-diag-item'), {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', lineHeight: '1.45',
      });
      row.setAttribute('data-testid', tid);
      row.setAttribute('data-state', 'idle');
      const lbl = css(doc.createElement('span'), { fontWeight: '600', opacity: '0.88' });
      const val = doc.createElement('span');
      row.appendChild(lbl);
      row.appendChild(val);
      diagPanel.appendChild(row);
      return { row, lbl, val };
    };

    const diagBridgeRow = mkDiagRow('thought-diag-bridge');
    const diagProfileRow = mkDiagRow('thought-diag-profile');
    const diagConnRow = mkDiagRow('thought-diag-connectivity');
    const diagRemedyRow = mkDiagRow('thought-diag-remedy');

    const diagCmdWrap = css(mkEl('div', 'ag-cs-thought-diag-cmd-row'), {
      display: 'none', alignItems: 'center', gap: '6px', marginTop: '2px',
    });
    diagCmdWrap.setAttribute('data-testid', 'thought-diag-cmd-wrap');
    diagCmdWrap.hidden = true;
    const diagCmdCode = css(doc.createElement('code'), {
      fontFamily: 'monospace', fontSize: '11px', padding: '2px 6px', borderRadius: '4px',
      background: 'var(--ag-cs-pill-bg, rgba(128, 128, 128, 0.14))', userSelect: 'all',
    });
    diagCmdCode.setAttribute('data-testid', 'thought-diag-cmd');
    diagCmdCode.textContent = 'node tools/install-plugin.cjs --status';
    const diagCopyBtn = css(mkBtn('ag-cs-thought-btn', 'thought-diag-copy-cmd', initialPack.diagCopyBtn), {
      fontSize: '10.5px', padding: '1px 6px', minHeight: '20px',
    });
    diagCopyBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      const cmd = diagCmdCode.textContent || 'node tools/install-plugin.cjs --status';
      const clip = typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard : G.navigator?.clipboard;
      if (clip && typeof clip.writeText === 'function') void Promise.resolve().then(() => clip.writeText(cmd)).catch(() => {});
      guard(() => { diagCopyBtn.textContent = getPack().diagCopied; });
      setTimeout(() => {
        if (diagCopyBtn.isConnected === false) return;
        guard(() => { diagCopyBtn.textContent = getPack().diagCopyBtn; });
      }, 1600);
    });
    diagCmdWrap.appendChild(diagCmdCode);
    diagCmdWrap.appendChild(diagCopyBtn);
    diagPanel.appendChild(diagCmdWrap);

    usageBanner.appendChild(usageTopRow);
    usageBanner.appendChild(bridgeWarnEl);
    usageBanner.appendChild(noThoughtNoticeEl);
    usageBanner.appendChild(diagPanel);
    sharedMountSlot.appendChild(usageBanner);

    const setDiagItemState = (item, kind, labelText, valueText) => {
      item.row.setAttribute('data-state', kind);
      item.lbl.textContent = labelText;
      item.val.textContent = valueText;
      if (item.val.style) {
        item.val.style.color =
          kind === 'ok' ? 'var(--success, #50A37B)' : kind === 'err' ? 'var(--error, #E5534B)' : kind === 'warn' ? 'var(--warning, #D97706)' : '';
      }
    };

    const redactUiDiagText = (raw) =>
      String(raw || '')
        .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^@\s\x2f\x22\x27<>]+@/gi, '$1***REDACTED***@')
        .replace(
          /(sk-[A-Za-z0-9_\-]{6,}|Bearer\s+[A-Za-z0-9._\-:+/=]{6,}|(?:Proxy-)?Authorization\s*:\s*Basic\s+[A-Za-z0-9+/=]{4,})/gi,
          '***REDACTED***'
        )
        .slice(0, 160);

    const mkDiagFail = (mode, online, reason, err, extra) => ({
      ok: false,
      bridgeOnline: online,
      mode,
      proxyMode: state.proxyMode,
      effectiveProxy: '',
      osProxyDetected: '',
      profileReady: false,
      profileIssues: [],
      connectivity: { ok: false, latencyMs: 0, reason, ...(err ? { error: err } : {}) },
      translateToolSummaries: Boolean(state.translateToolSummaries),
      translateTitles: Boolean(state.translateTitles),
      suggestedCommands: ['node tools/install-plugin.cjs --status'],
      ...extra,
    });

    const renderDiagnostics = () => {
      const pack = getPack();
      guard(() => {
        diagBtn.textContent = state.diagnosing ? pack.diagRunning : ui.thoughtDiagBtn || pack.diagBtn;
        diagBtn.disabled = Boolean(state.diagnosing);
        diagCopyBtn.textContent = pack.diagCopyBtn;
        const d = state.lastDiag;
        if (!d) {
          setVis(diagPanel, false, 'flex');
          return;
        }
        setVis(diagPanel, true, 'flex');

        const bridgeOnline = d.bridgeOnline === true;
        setDiagItemState(diagBridgeRow, bridgeOnline ? 'ok' : 'err', pack.diagBridgeLbl, bridgeOnline ? `✓ ${pack.diagBridgeOnline}` : `✕ ${pack.diagBridgeOffline}`);

        const modeName = d.mode === 'ai' ? pack.diagModeAi : d.mode === 'machine' ? pack.diagModeMachine : pack.diagModeOff;
        const issueLabels = Array.isArray(d.profileIssues)
          ? d.profileIssues.map((code) => (code === 'invalid_base_url' ? pack.diagIssueUrl : code === 'missing_model' ? pack.diagIssueModel : code === 'missing_api_key' ? pack.diagIssueKey : code))
          : [];
        const profileOk = d.mode === 'ai' ? Boolean(d.profileReady) : d.mode !== 'off';
        const profileText = d.mode === 'ai' ? `${modeName} · ${d.profileReady ? `✓ ${pack.diagProfileOk}` : `✕ ${pack.diagProfileMissing} (${issueLabels.join(', ')})`}` : modeName;
        setDiagItemState(diagProfileRow, d.mode === 'off' ? 'warn' : profileOk ? 'ok' : 'err', pack.diagProfileLbl, profileText);

        const conn = d.connectivity || {};
        const proxyParts = [];
        if (d.proxyMode) proxyParts.push(d.proxyMode);
        proxyParts.push(d.effectiveProxy ? redactUiDiagText(d.effectiveProxy) : pack.diagProxyNone);
        if (d.osProxyDetected && d.osProxyDetected !== d.effectiveProxy) proxyParts.push(`${pack.diagProxyOs}: ${redactUiDiagText(d.osProxyDetected)}`);
        const proxyPrefix = proxyParts.length ? `[${proxyParts.join(' · ')}] ` : '';
        let connKind = 'idle';
        let connVal = '';
        if (!bridgeOnline) {
          connKind = 'err';
          connVal = `✕ ${pack.diagConnOffline}`;
        } else if (conn.skipped) {
          connKind = 'warn';
          connVal = `${proxyPrefix}${pack.diagConnSkipped}`;
        } else if (conn.ok) {
          connKind = 'ok';
          const ms = Number.isFinite(conn.latencyMs) ? ` · ${conn.latencyMs}ms` : '';
          connVal = `${proxyPrefix}✓ ${pack.diagConnOk}${ms}`;
        } else {
          connKind = 'err';
          const detail = conn.error ? ` (${redactUiDiagText(conn.error)})` : conn.reason ? ` (${conn.reason})` : '';
          connVal = `${proxyPrefix}✕ ${pack.diagConnFail}${detail}`;
        }
        setDiagItemState(diagConnRow, connKind, pack.diagConnLbl, connVal);

        const noThoughtBody = d.thoughtBodyProbe ? Boolean(d.thoughtBodyProbe.noThoughtBody) : probeConvThoughtBodyState(doc).noThoughtBody;
        diagPanel.setAttribute('data-thought-body-missing', noThoughtBody ? '1' : '0');
        const hasIssue = !bridgeOnline || d.mode === 'off' || (d.mode === 'ai' && !d.profileReady) || (conn && !conn.ok);
        let remedyMsg = noThoughtBody ? pack.noThoughtBodyHint : pack.diagHealthy;
        if (!bridgeOnline) remedyMsg = pack.diagRemedyOffline;
        else if (d.mode === 'ai' && !d.profileReady) remedyMsg = pack.diagRemedyProfile;
        else if (conn && !conn.ok && conn.reason === 'auth_error') remedyMsg = pack.diagRemedyAuth;
        else if (conn && !conn.ok && ['timeout', 'proxy_error', 'network_error', 'invalid_proxy'].includes(conn.reason)) remedyMsg = pack.diagRemedyProxy;
        else if (hasIssue) remedyMsg = pack.diagRemedyGeneral;
        setDiagItemState(diagRemedyRow, hasIssue || noThoughtBody ? 'warn' : 'ok', pack.diagRemedyLbl, remedyMsg);

        const cmdText = Array.isArray(d.suggestedCommands) && d.suggestedCommands[0] ? String(d.suggestedCommands[0]) : 'node tools/install-plugin.cjs --status';
        diagCmdCode.textContent = cmdText;
        setVis(diagCmdWrap, hasIssue, 'flex');
      });
    };

    const syncUsageBanner = () => {
      const pack = getPack();
      const offline = !hasThoughtBridge();
      const bodyProbe = probeConvThoughtBodyState(doc);
      guard(() => {
        usageHintEl.textContent = ui.thoughtUsageHint || pack.usageHint;
        usageBanner.setAttribute('data-bridge-state', offline ? 'offline' : 'online');
        usageBanner.setAttribute('data-thought-body-state', bodyProbe.noThoughtBody ? 'missing' : 'available');
        bridgeWarnEl.textContent = offline ? ui.thoughtBridgeOfflineHint || pack.bridgeOfflineHint : '';
        setVis(bridgeWarnEl, offline);
        noThoughtNoticeEl.textContent = bodyProbe.noThoughtBody ? pack.noThoughtBodyHint : '';
        setVis(noThoughtNoticeEl, bodyProbe.noThoughtBody);
      });
      renderDiagnostics();
    };

    const runDiagnostics = () => {
      if (state.diagnosing) return Promise.resolve(state.lastDiag);
      const curMode = modeFn() || 'off';
      const bodyProbe = probeConvThoughtBodyState(doc);
      const bodyMeta = { thoughtBodyMissing: bodyProbe.noThoughtBody, thoughtBodyProbe: bodyProbe };
      if (!hasThoughtBridge()) {
        syncFormIntoProfile();
        const cur = getActiveProfile();
        const issues = [];
        if (!cur?.baseUrl) issues.push('invalid_base_url');
        if (!cur?.model) issues.push('missing_model');
        if (!cur?.hasApiKey && !cur?.draftKey && !isLocalKeylessUrl(cur?.baseUrl)) issues.push('missing_api_key');
        state.lastDiag = mkDiagFail(curMode, false, 'bridge_offline', '', { profileReady: issues.length === 0, profileIssues: issues, ...bodyMeta });
        syncUsageBanner();
        return Promise.resolve(state.lastDiag);
      }
      state.diagnosing = true;
      renderDiagnostics();
      const waitLoad = () => {
        if (state.loaded) return Promise.resolve();
        let tm = null;
        return Promise.race([
          ensureConfigLoaded().catch(() => {}),
          new Promise((resolve) => { tm = setTimeout(resolve, 1500); }),
        ]).finally(() => { if (tm) clearTimeout(tm); });
      };
      return waitLoad()
        .then(() => {
          const reqPayload = { mode: curMode };
          if (state.loaded) {
            syncFormIntoProfile();
            const cur = getActiveProfile();
            Object.assign(reqPayload, {
              profileId: cur?.id, baseUrl: cur?.baseUrl, model: cur?.model, apiKey: cur?.draftKey || '',
              proxyMode: state.proxyMode, customProxyUrl: state.proxyMode === 'custom' ? String(state.customProxyUrl || '').trim() : '',
            });
          }
          const api = resolveThoughtApi();
          const rpcCall = resolveThoughtRpcCall();
          if (api && typeof api.diagnose === 'function') return api.diagnose(reqPayload);
          if (rpcCall) return rpcCall({ action: 'diagnose', ...reqPayload });
          return { ok: false, offline: true };
        })
        .then((res) => {
          const latestProbe = probeConvThoughtBodyState(doc);
          const latestMeta = { thoughtBodyMissing: latestProbe.noThoughtBody, thoughtBodyProbe: latestProbe };
          state.lastDiag = res && res.ok
            ? { ...res, bridgeOnline: true, ...latestMeta }
            : mkDiagFail(curMode, !res?.offline, res?.offline ? 'bridge_offline' : 'diagnose_failed', redactUiDiagText(res?.error || ''), latestMeta);
          return state.lastDiag;
        })
        .catch((err) => {
          const latestProbe = probeConvThoughtBodyState(doc);
          state.lastDiag = mkDiagFail(curMode, hasThoughtBridge(), 'diagnose_failed', redactUiDiagText(err?.message || String(err)), { thoughtBodyMissing: latestProbe.noThoughtBody, thoughtBodyProbe: latestProbe });
          return state.lastDiag;
        })
        .finally(() => {
          state.diagnosing = false;
          syncUsageBanner();
        });
    };

    diagBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      void runDiagnostics();
    });

    // 0) Reading View Bar: kept in DOM for standalone/test usage; auto-hidden when parent settings-panel already renders thoughtView row
    const viewBar = mkEl('div', 'ag-cs-thought-bar');
    const hasParentViewRow =
      hideViewBar === true || Boolean(ui && (ui.optThoughtImmersive || ui.optThoughtBilingual || ui.thoughtViewTitle));
    viewBar.hidden = hasParentViewRow;

    const viewLbl = mkEl('span', 'ag-cs-thought-label');
    viewLbl.textContent = ui.thoughtViewLabel || ui.thoughtViewTitle || initialPack.viewLabel;
    const viewGrp = mkEl(
      'div',
      'inline-flex items-center rounded-lg border border-border bg-secondary/20 p-0.5 gap-0.5 select-none min-h-8'
    );
    viewGrp.setAttribute('role', 'group');
    viewGrp.setAttribute('data-testid', 'thought-view-mode-group');

    const getViewLabel = (vid, pack) => {
      if (vid === 'bilingual') {
        return ui.optThoughtBilingual || ui.optViewBilingual || pack.optBilingual;
      }
      return ui.optThoughtImmersive || ui.optViewImmersive || pack.optImmersive;
    };

    const viewBtns = new Map();

    const syncViewModeUi = () => {
      guard(() => {
        const pack = getPack();
        for (const [vid, btn] of viewBtns.entries()) {
          const on = state.viewMode === vid;
          btn.setAttribute('aria-pressed', String(on));
          setToggleAttr(btn, 'data-pressed', on);
          btn.textContent = getViewLabel(vid, pack);
        }
      });
    };

    for (const vid of ['immersive', 'bilingual']) {
      const vb = doc.createElement('button');
      vb.type = 'button';
      vb.className = btnClass;
      vb.textContent = getViewLabel(vid, initialPack);
      vb.setAttribute('data-thought-view', vid);
      vb.addEventListener('click', (ev) => {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        state.viewMode = vid;
        syncViewModeUi();
        const api = resolveThoughtApi();
        if (api && typeof api.setViewMode === 'function') {
          api.setViewMode(vid);
        }
        const prism = resolveHostPrism();
        if (prism && typeof prism.saveSettingsBatch === 'function') {
          prism.saveSettingsBatch({ thoughtView: vid });
        }
      });
      viewBtns.set(vid, vb);
      viewGrp.appendChild(vb);
    }
    viewBar.appendChild(viewLbl);
    viewBar.appendChild(viewGrp);
    sharedMountSlot.appendChild(viewBar);

    // 0b) Optional "Exploring" Tool Execution Summaries Batch Translation Toggle (default false)
    const toolSumWrap = mkEl('div', 'ag-cs-thought-field');
    toolSumWrap.setAttribute('data-testid', 'thought-tool-summaries-row');
    const toolSumBar = mkEl('div', 'ag-cs-thought-bar');
    const toolSumLbl = mkEl('span', 'ag-cs-thought-label');
    toolSumLbl.textContent = ui.thoughtToolSumLabel || initialPack.toolSumLabel;
    const toolSumBtn = mkBtn('ag-cs-thought-btn', 'thought-tool-summaries-toggle', initialPack.toolSumOff);
    toolSumBtn.setAttribute('role', 'switch');
    toolSumBtn.setAttribute('aria-checked', 'false');
    const toolSumDesc = mkEl('p', 'ag-cs-thought-hint');
    toolSumDesc.setAttribute('data-testid', 'thought-tool-summaries-desc');
    toolSumDesc.textContent = ui.thoughtToolSumDesc || initialPack.toolSumDesc;

    const syncToolSumUi = () => {
      const pack = getPack();
      const on = Boolean(state.translateToolSummaries);
      guard(() => {
        toolSumLbl.textContent = ui.thoughtToolSumLabel || pack.toolSumLabel;
        toolSumDesc.textContent = ui.thoughtToolSumDesc || pack.toolSumDesc;
        toolSumBtn.setAttribute('aria-checked', String(on));
        setToggleAttr(toolSumBtn, 'data-pressed', on);
        if (on) toolSumBtn.setAttribute('data-primary', '1');
        else toolSumBtn.removeAttribute('data-primary');
        toolSumBtn.textContent = on ? pack.toolSumOn : pack.toolSumOff;
      });
    };

    toolSumBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      const next = !state.translateToolSummaries;
      state.translateToolSummaries = next;
      state.dirtyToolSum = true;
      syncToolSumUi();
      const api = resolveThoughtApi();
      api?.setTranslateToolSummaries?.(next, { persistDaemon: false });
      if (api && typeof api.saveConfig === 'function' && !state.busy) void api.saveConfig({ translateToolSummaries: next }).catch(() => {});
    });

    toolSumBar.appendChild(toolSumLbl);
    toolSumBar.appendChild(toolSumBtn);
    toolSumWrap.appendChild(toolSumBar);
    toolSumWrap.appendChild(toolSumDesc);
    sharedMountSlot.appendChild(toolSumWrap);

    // 0b2) Optional Conversation Titles Render-Layer Auto-Translation Toggle (default false)
    const titlesWrap = mkEl('div', 'ag-cs-thought-field');
    titlesWrap.setAttribute('data-testid', 'thought-titles-row');
    applyNoTranslateAttrs(titlesWrap);
    const titlesBar = mkEl('div', 'ag-cs-thought-bar');
    const titlesLbl = mkEl('span', 'ag-cs-thought-label');
    titlesLbl.textContent = ui.thoughtTitlesLabel || initialPack.titlesLabel;
    const titlesBtn = mkBtn('ag-cs-thought-btn', 'thought-titles-toggle', initialPack.toolSumOff);
    titlesBtn.setAttribute('role', 'switch');
    titlesBtn.setAttribute('aria-checked', 'false');
    const titlesDesc = mkEl('p', 'ag-cs-thought-hint');
    titlesDesc.setAttribute('data-testid', 'thought-titles-desc');
    titlesDesc.textContent = ui.thoughtTitlesDesc || initialPack.titlesDesc;

    const syncTitlesUi = () => {
      const pack = getPack();
      const on = Boolean(state.translateTitles);
      guard(() => {
        titlesLbl.textContent = ui.thoughtTitlesLabel || pack.titlesLabel;
        titlesDesc.textContent = ui.thoughtTitlesDesc || pack.titlesDesc;
        titlesBtn.setAttribute('aria-checked', String(on));
        setToggleAttr(titlesBtn, 'data-pressed', on);
        if (on) titlesBtn.setAttribute('data-primary', '1');
        else titlesBtn.removeAttribute('data-primary');
        titlesBtn.textContent = on ? pack.toolSumOn : pack.toolSumOff;
      });
    };

    titlesBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      const next = !state.translateTitles;
      state.translateTitles = next;
      state.dirtyTitles = true;
      syncTitlesUi();
      const api = resolveThoughtApi();
      api?.setTranslateTitles?.(next, { persistDaemon: false });
      if (api && typeof api.saveConfig === 'function' && !state.busy) void api.saveConfig({ translateTitles: next }).catch(() => {});
    });

    titlesBar.appendChild(titlesLbl);
    titlesBar.appendChild(titlesBtn);
    titlesWrap.appendChild(titlesBar);
    titlesWrap.appendChild(titlesDesc);
    sharedMountSlot.appendChild(titlesWrap);

    // 0c) Custom Proxy URL Setting (HTTP / HTTPS / SOCKS5 / SOCKS5H + Auto / Custom / Direct mode + live validation)
    const proxyWrap = mkEl('div', 'ag-cs-thought-field');
    proxyWrap.setAttribute('data-testid', 'thought-custom-proxy-section');
    const proxyHeaderBar = mkEl('div', 'ag-cs-thought-bar');
    const proxyLbl = mkEl('span', 'ag-cs-thought-label');
    proxyLbl.textContent = ui.thoughtProxyLabel || initialPack.proxyLabel;
    const proxyModeGrp = mkEl('div', 'inline-flex items-center rounded-lg border border-border bg-secondary/20 p-0.5 gap-0.5 select-none min-h-8');
    proxyModeGrp.setAttribute('role', 'group');
    proxyModeGrp.setAttribute('data-testid', 'thought-proxy-mode-group');

    const proxyModeBtns = new Map();
    const getProxyModeLabel = (mid, pack) => (mid === 'custom' ? pack.proxyModeCustom : mid === 'direct' ? pack.proxyModeDirect : pack.proxyModeAuto);

    const proxyInputRow = mkEl('div', 'ag-cs-thought-input-row');
    const proxyInput = doc.createElement('input');
    proxyInput.type = 'text';
    proxyInput.className = 'ag-cs-thought-input';
    proxyInput.setAttribute('data-mono', '1');
    proxyInput.setAttribute('data-testid', 'thought-custom-proxy-url');
    proxyInput.placeholder = 'http://127.0.0.1:7890 | socks5://127.0.0.1:1080';

    const clearProxyBtn = mkBtn('ag-cs-thought-btn', 'thought-clear-proxy-btn', initialPack.proxyClearBtn);
    setVis(clearProxyBtn, false);

    const proxyHintEl = mkEl('p', 'ag-cs-thought-hint');
    proxyHintEl.setAttribute('data-testid', 'thought-custom-proxy-hint');
    proxyHintEl.textContent = initialPack.proxyHintAuto;

    const syncProxyUi = () => {
      const pack = getPack();
      const rawVal = String(state.customProxyUrl || '').trim();
      const check = validateCustomProxyInput(rawVal, state.savedMaskedProxy);
      guard(() => {
        proxyLbl.textContent = ui.thoughtProxyLabel || pack.proxyLabel;
        clearProxyBtn.textContent = pack.proxyClearBtn;
        for (const [mid, btn] of proxyModeBtns.entries()) {
          const on = state.proxyMode === mid;
          btn.setAttribute('aria-pressed', String(on));
          setToggleAttr(btn, 'data-pressed', on);
          btn.textContent = getProxyModeLabel(mid, pack);
        }
        if (proxyInput.value !== state.customProxyUrl) proxyInput.value = state.customProxyUrl;
        const isDirect = state.proxyMode === 'direct';
        proxyInput.disabled = isDirect;
        setVis(clearProxyBtn, Boolean(rawVal && !isDirect));

        if (isDirect) {
          proxyHintEl.setAttribute('data-state', 'idle');
          proxyHintEl.textContent = pack.proxyHintDirect;
          css(proxyHintEl, { color: '' });
        } else if (state.proxyMode === 'auto' || !rawVal) {
          proxyHintEl.setAttribute('data-state', 'idle');
          proxyHintEl.textContent = pack.proxyHintAuto;
          css(proxyHintEl, { color: '' });
        } else if (check.ok) {
          proxyHintEl.setAttribute('data-state', 'ok');
          proxyHintEl.textContent = check.savedAuth || state.hasProxyCredentials ? pack.proxyHintSavedAuth : pack.proxyHintValid;
          css(proxyHintEl, { color: 'var(--success, #50A37B)' });
        } else {
          proxyHintEl.setAttribute('data-state', 'err');
          proxyHintEl.textContent = pack.proxyHintInvalid;
          css(proxyHintEl, { color: 'var(--error, #E5534B)' });
        }
      });
    };

    for (const mid of ['auto', 'custom', 'direct']) {
      const pb = mkBtn(btnClass, null, getProxyModeLabel(mid, initialPack));
      pb.setAttribute('data-proxy-mode', mid);
      pb.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        state.proxyMode = mid;
        syncProxyUi();
      });
      proxyModeBtns.set(mid, pb);
      proxyModeGrp.appendChild(pb);
    }

    proxyInput.addEventListener('input', () => {
      state.customProxyUrl = proxyInput.value;
      if (state.customProxyUrl.trim() && state.proxyMode !== 'custom') state.proxyMode = 'custom';
      if (state.customProxyUrl.trim() !== state.savedMaskedProxy) state.hasProxyCredentials = false;
      syncProxyUi();
    });

    clearProxyBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      state.customProxyUrl = '';
      state.savedMaskedProxy = '';
      state.hasProxyCredentials = false;
      if (state.proxyMode === 'custom') state.proxyMode = 'auto';
      syncProxyUi();
    });

    proxyHeaderBar.appendChild(proxyLbl);
    proxyHeaderBar.appendChild(proxyModeGrp);
    proxyInputRow.appendChild(proxyInput);
    proxyInputRow.appendChild(clearProxyBtn);
    proxyWrap.appendChild(proxyHeaderBar);
    proxyWrap.appendChild(proxyInputRow);
    proxyWrap.appendChild(proxyHintEl);
    sharedMountSlot.appendChild(proxyWrap);

    // 1) Style Preset Bar + Conditional Local Custom Prompt Textarea
    const styleBar = mkEl('div', 'ag-cs-thought-bar');
    const styleLbl = mkEl('span', 'ag-cs-thought-label');
    styleLbl.textContent = ui.thoughtStyleLabel || initialPack.styleLabel;
    const styleGrp = mkEl(
      'div',
      'inline-flex items-center rounded-lg border border-border bg-secondary/20 p-0.5 gap-0.5 select-none min-h-8'
    );
    styleGrp.setAttribute('role', 'group');

    const getStyleLabel = (sid, pack) => {
      if (sid === 'concise') return ui.optStyleConcise || pack.optConcise;
      if (sid === 'custom') return ui.optStyleCustom || pack.optCustom;
      return ui.optStyleTech || pack.optTech;
    };

    const styleBtns = new Map();

    const customField = mkEl('div', 'ag-cs-thought-field');
    const customTa = doc.createElement('textarea');
    customTa.className = 'ag-cs-thought-textarea';
    customTa.setAttribute('data-testid', 'thought-custom-prompt');
    customTa.placeholder = ui.thoughtCustomPromptPh || initialPack.customPromptPh;
    customTa.addEventListener('input', () => {
      state.customPrompt = customTa.value;
    });
    customField.appendChild(customTa);

    const syncStyleUi = () => {
      guard(() => {
        const p = getPack();
        for (const [sid, b] of styleBtns) { const on = state.stylePreset === sid; b.setAttribute('aria-pressed', String(on)); setToggleAttr(b, 'data-pressed', on); b.textContent = getStyleLabel(sid, p); }
        customField.hidden = state.stylePreset !== 'custom';
        if (customTa.value !== state.customPrompt) customTa.value = state.customPrompt;
      });
    };
    const flushStyle = (sid) => {
      const api = resolveThoughtApi();
      if (state.busy || typeof api?.saveConfig !== 'function') return;
      if (styleSaving) { pendingStyle = sid; return; }
      styleSaving = true;
      const ep = styleEpoch;
      const drain = () => {
        const next = pendingStyle; pendingStyle = null; styleSaving = false;
        if (next !== null && !state.busy) flushStyle(next);
      };
      let resOrProm;
      try { resOrProm = api.saveConfig({ stylePreset: sid }); } catch { drain(); return; }
      Promise.resolve(resOrProm).then((res) => {
        if (ep === styleEpoch && pendingStyle === null && res && res.ok) {
          const sv = normStyle(res.stylePreset);
          if (sv && state.stylePreset !== sv) { state.stylePreset = sv; syncStyleUi(); }
          styleSynced = true;
          if (!loadConfigPromise) state.dirtyStyle = false;
        }
      }, () => {}).finally(drain);
    };
    for (const sid of ['technical', 'concise', 'custom']) {
      const sb = doc.createElement('button');
      sb.type = 'button'; sb.className = btnClass; sb.textContent = getStyleLabel(sid, initialPack); sb.setAttribute('data-thought-style', sid);
      sb.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        state.stylePreset = sid; state.dirtyStyle = true; styleSynced = false; syncStyleUi();
        flushStyle(sid);
      });
      styleBtns.set(sid, sb); styleGrp.appendChild(sb);
    }
    styleBar.appendChild(styleLbl);
    styleBar.appendChild(styleGrp);
    box.appendChild(styleBar);
    box.appendChild(customField);

    // 2) Multi-Profile Selector Pills + Add/Delete
    const profBar = mkEl('div', 'ag-cs-thought-bar');
    const profLbl = mkEl('span', 'ag-cs-thought-label');
    profLbl.textContent = ui.thoughtProfilesLabel || initialPack.profilesLabel;
    const profPills = mkEl('div', 'ag-cs-thought-profiles');
    profBar.appendChild(profLbl);
    profBar.appendChild(profPills);
    box.appendChild(profBar);

    // 3) 2x2 Form Grid: Name, Base URL, API Key, Model + Fetch Models
    const grid = mkEl('div', 'ag-cs-thought-grid');

    const mkField = (labelText, inputEl, extraRightEl) => {
      const wrap = mkEl('div', 'ag-cs-thought-field');
      const lbl = doc.createElement('label');
      const lblSpan = doc.createElement('span');
      lblSpan.textContent = labelText;
      lbl.appendChild(lblSpan);
      if (extraRightEl) lbl.appendChild(extraRightEl);
      wrap.appendChild(lbl);
      wrap.appendChild(inputEl);
      return { wrap, lblSpan };
    };

    const nameInput = doc.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'ag-cs-thought-input';
    nameInput.setAttribute('data-testid', 'thought-prof-name');
    nameInput.placeholder = initialPack.fieldNamePh;

    const urlInput = doc.createElement('input');
    urlInput.type = 'text';
    urlInput.className = 'ag-cs-thought-input';
    urlInput.setAttribute('data-mono', '1');
    urlInput.setAttribute('data-testid', 'thought-base-url');
    urlInput.placeholder = 'https://api.openai.com/v1';

    const keyRightWrap = mkEl('span', 'inline-flex items-center gap-1.5');
    const keyMetaBadge = mkEl('span', 'text-[11px] opacity-80');
    const clearKeyBtn = css(mkBtn('ag-cs-thought-btn', 'thought-clear-key-btn', initialPack.clearKeyBtn), {
      display: 'none', fontSize: '10.5px', padding: '0 5px', minHeight: '18px', lineHeight: '16px',
    });
    clearKeyBtn.hidden = true;
    keyRightWrap.appendChild(keyMetaBadge);
    keyRightWrap.appendChild(clearKeyBtn);

    const keyInput = doc.createElement('input');
    keyInput.type = 'password';
    keyInput.autocomplete = 'off';
    keyInput.className = 'ag-cs-thought-input';
    keyInput.setAttribute('data-mono', '1');
    keyInput.setAttribute('data-testid', 'thought-api-key');
    keyInput.placeholder = 'sk-...';

    const modelRow = mkEl('div', 'ag-cs-thought-input-row');
    const modelInput = doc.createElement('input');
    modelInput.type = 'text';
    modelInput.className = 'ag-cs-thought-input';
    modelInput.setAttribute('data-mono', '1');
    modelInput.setAttribute('data-testid', 'thought-model-input');
    modelInput.placeholder = 'gpt-4o-mini';

    const fetchModelsBtn = mkBtn('ag-cs-thought-btn', 'thought-fetch-models-btn', ui.thoughtFetchModelsBtn || initialPack.fetchModels);
    modelRow.appendChild(modelInput);
    modelRow.appendChild(fetchModelsBtn);

    const modelSelectWrap = mkEl('div', 'ag-cs-thought-field');
    modelSelectWrap.setAttribute('data-span', '2');
    modelSelectWrap.hidden = true;
    const modelSelect = doc.createElement('select');
    modelSelect.className = 'ag-cs-thought-select';
    modelSelect.setAttribute('data-testid', 'thought-model-select');
    modelSelectWrap.appendChild(modelSelect);

    const nameField = mkField(ui.thoughtFieldName || initialPack.fieldName, nameInput);
    const urlField = mkField(ui.thoughtFieldBaseUrl || 'Base URL', urlInput);
    const keyField = mkField(ui.thoughtFieldApiKey || 'API Key', keyInput, keyRightWrap);
    const modelField = mkField(ui.thoughtFieldModel || 'Model ID', modelRow);

    grid.appendChild(nameField.wrap);
    grid.appendChild(urlField.wrap);
    grid.appendChild(keyField.wrap);
    grid.appendChild(modelField.wrap);
    grid.appendChild(modelSelectWrap);
    box.appendChild(grid);

    // 4) Action Buttons + Dual-End Cache Stats / Clear + Live Status Badge
    const actRow = mkEl('div', 'ag-cs-thought-actions');
    const btnGrp = mkEl('div', 'ag-cs-thought-btn-group');

    const saveBtn = mkBtn('ag-cs-thought-btn', 'thought-save-btn', ui.thoughtSaveBtn || initialPack.saveBtn);
    saveBtn.setAttribute('data-primary', '1');
    const testBtn = mkBtn('ag-cs-thought-btn', 'thought-test-btn', ui.thoughtTestBtn || initialPack.testBtn);
    const clearCacheBtn = mkBtn('ag-cs-thought-btn', 'thought-clear-cache-btn', ui.thoughtClearCacheBtn || initialPack.clearCacheBtn);

    const cacheStatsBadge = css(mkEl('span', 'ag-cs-thought-cache-badge'), {
      fontSize: '11px', opacity: '0.75', alignSelf: 'center', padding: '0 4px',
    });
    cacheStatsBadge.setAttribute('data-testid', 'thought-cache-stats');
    cacheStatsBadge.textContent = initialPack.cacheBadge(0);

    btnGrp.appendChild(saveBtn);
    btnGrp.appendChild(testBtn);
    btnGrp.appendChild(clearCacheBtn);
    btnGrp.appendChild(cacheStatsBadge);

    const statusBadge = mkEl('span', 'ag-cs-thought-status');
    statusBadge.setAttribute('data-testid', 'thought-status-badge');
    statusBadge.hidden = true;

    actRow.appendChild(btnGrp);
    actRow.appendChild(statusBadge);
    box.appendChild(actRow);

    const privHint = mkEl('p', 'ag-cs-thought-hint');
    privHint.textContent = ui.thoughtPrivacyHint || initialPack.privacyHint;
    box.appendChild(privHint);

    const setStatus = (kind, msg) => {
      guard(() => {
        if (!msg) {
          statusBadge.hidden = true;
          statusBadge.textContent = '';
          return;
        }
        statusBadge.hidden = false;
        statusBadge.setAttribute('data-state', kind);
        statusBadge.textContent = msg;
        statusBadge.title = msg;
      });
    };

    const renderCacheBadge = (count, detailTitle = '') => {
      const n = Math.max(0, Number(count) || 0);
      state.cacheCount = n;
      state.cacheDetailText = detailTitle || '';
      const pack = getPack();
      guard(() => {
        cacheStatsBadge.textContent =
          typeof ui.thoughtCacheBadgeFmt === 'function' ? ui.thoughtCacheBadgeFmt(n) : pack.cacheBadge(n);
        cacheStatsBadge.title = state.cacheDetailText;
      });
    };

    const refreshCacheStats = () => {
      const api = resolveThoughtApi();
      const localStats =
        api && typeof api.getLocalCacheStats === 'function' ? api.getLocalCacheStats() : { memEntries: 0 };
      const localCount = Number(localStats?.memEntries) || 0;
      const rpcCall = resolveThoughtRpcCall();
      if (!rpcCall) {
        renderCacheBadge(localCount);
        return Promise.resolve({ ok: true, localOnly: true, count: localCount });
      }
      return Promise.resolve()
        .then(() => rpcCall({ action: 'cache-stats' }))
        .then((res) => {
          const daemonCount =
            res && res.ok && typeof (res.entries ?? res.count) === 'number'
              ? Number(res.entries ?? res.count)
              : null;
          if (daemonCount !== null) {
            const total = Math.max(localCount, daemonCount);
            const kb = res.diskBytes ? `${(res.diskBytes / 1024).toFixed(1)} KB` : '';
            const pack = getPack();
            const detail = pack.cacheDetail(localCount, daemonCount, kb);
            renderCacheBadge(total, detail);
            return { ok: true, localOnly: false, count: total };
          }
          renderCacheBadge(localCount);
          return { ok: true, localOnly: true, count: localCount };
        })
        .catch(() => {
          renderCacheBadge(localCount);
          return { ok: true, localOnly: true, count: localCount };
        });
    };

    const getActiveProfile = () => state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0];

    const syncKeyHintForUrl = (cur) => {
      if (!cur) return;
      const pack = getPack();
      guard(() => {
        const showClearBtn = Boolean(cur.hasApiKey && !cur.draftKey && !cur.clearSavedKey);
        clearKeyBtn.hidden = !showClearBtn;
        if (clearKeyBtn.style) clearKeyBtn.style.display = showClearBtn ? '' : 'none';
        clearKeyBtn.textContent = ui.thoughtClearKeyBtn || pack.clearKeyBtn;

        if (cur.clearSavedKey && !cur.draftKey) {
          keyInput.placeholder = isLocalKeylessUrl(cur.baseUrl)
            ? ui.thoughtKeylessPh || pack.keylessPh
            : 'sk-...';
          keyMetaBadge.textContent = pack.keyClearedBadge;
        } else if (cur.hasApiKey && cur.maskedKey && !cur.draftKey) {
          keyInput.placeholder = pack.savedKeyPh(cur.maskedKey);
          keyMetaBadge.textContent = `✓ ${cur.maskedKey}`;
        } else if (!cur.draftKey && isLocalKeylessUrl(cur.baseUrl)) {
          keyInput.placeholder = ui.thoughtKeylessPh || pack.keylessPh;
          keyMetaBadge.textContent = ui.thoughtKeylessBadge || pack.keylessBadge;
        } else {
          keyInput.placeholder = 'sk-...';
          keyMetaBadge.textContent = '';
        }
      });
    };

    clearKeyBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      const cur = getActiveProfile();
      if (!cur) return;
      cur.clearSavedKey = true;
      cur.draftKey = '';
      keyInput.value = '';
      syncKeyHintForUrl(cur);
    });

    const syncFormIntoProfile = () => {
      const cur = getActiveProfile();
      if (!cur) return;
      cur.name = nameInput.value.trim() || cur.name || 'Profile';
      cur.baseUrl = urlInput.value.trim() || (cur.baseUrlError ? '' : 'https://api.openai.com/v1');
      cur.model = modelInput.value.trim();
      if (keyInput.value.trim()) {
        cur.draftKey = keyInput.value.trim();
      }
    };

    const renderProfilePillsAndForm = () => {
      const pack = getPack();
      guard(() => {
        while (profPills.firstChild) profPills.removeChild(profPills.firstChild);
        for (const p of state.profiles) {
          const chip = mkBtn('ag-cs-thought-prof-chip', null, p.name || p.id);
          chip.setAttribute('data-profile-id', p.id);
          chip.setAttribute('data-active', p.id === state.activeProfileId ? '1' : '0');
          chip.addEventListener('click', (ev) => {
            ev?.stopPropagation?.();
            syncFormIntoProfile();
            state.activeProfileId = p.id;
            state.fetchedModels = [];
            modelSelectWrap.hidden = true;
            renderProfilePillsAndForm();
          });
          profPills.appendChild(chip);
        }

        const addBtn = mkBtn('ag-cs-thought-btn', 'thought-add-profile-btn', ui.thoughtAddProfileBtn || pack.addProfile);
        addBtn.addEventListener('click', (ev) => {
          ev?.stopPropagation?.();
          syncFormIntoProfile();
          const curPack = getPack();
          const nextNum = state.profiles.length + 1;
          const newId = `prof_${Date.now().toString(36)}_${nextNum}`;
          state.profiles.push({
            id: newId, name: `${curPack.customProfPrefix} ${nextNum}`, baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4o-mini', hasApiKey: false, maskedKey: '', draftKey: '',
          });
          state.activeProfileId = newId;
          state.fetchedModels = [];
          modelSelectWrap.hidden = true;
          renderProfilePillsAndForm();
        });
        profPills.appendChild(addBtn);

        if (state.profiles.length > 1) {
          const delBtn = mkBtn('ag-cs-thought-btn', 'thought-del-profile-btn', ui.thoughtDelProfileBtn || pack.delProfile);
          delBtn.setAttribute('data-danger', '1');
          delBtn.addEventListener('click', (ev) => {
            ev?.stopPropagation?.();
            if (state.profiles.length <= 1) return;
            state.profiles = state.profiles.filter((item) => item.id !== state.activeProfileId);
            state.activeProfileId = state.profiles[0].id;
            renderProfilePillsAndForm();
          });
          profPills.appendChild(delBtn);
        }

        const cur = getActiveProfile();
        if (cur) {
          nameInput.value = cur.name || '';
          urlInput.value = cur.baseUrl || (cur.baseUrlError ? '' : 'https://api.openai.com/v1');
          modelInput.value = cur.model || '';
          keyInput.value = cur.draftKey || '';
          syncKeyHintForUrl(cur);
        }
      });
      const curErr = getActiveProfile()?.baseUrlError;
      if (curErr) setStatus('err', `✕ ${curErr}`);
    };

    const refreshStaticLabels = () => {
      const pack = getPack();
      guard(() => {
        viewLbl.textContent = ui.thoughtViewLabel || ui.thoughtViewTitle || pack.viewLabel;
        styleLbl.textContent = ui.thoughtStyleLabel || pack.styleLabel;
        customTa.placeholder = ui.thoughtCustomPromptPh || pack.customPromptPh;
        profLbl.textContent = ui.thoughtProfilesLabel || pack.profilesLabel;
        nameField.lblSpan.textContent = ui.thoughtFieldName || pack.fieldName;
        nameInput.placeholder = pack.fieldNamePh;
        fetchModelsBtn.textContent = ui.thoughtFetchModelsBtn || pack.fetchModels;
        saveBtn.textContent = ui.thoughtSaveBtn || pack.saveBtn;
        testBtn.textContent = ui.thoughtTestBtn || pack.testBtn;
        clearCacheBtn.textContent = ui.thoughtClearCacheBtn || pack.clearCacheBtn;
        privHint.textContent = ui.thoughtPrivacyHint || pack.privacyHint;
      });
      syncUsageBanner();
      syncViewModeUi();
      syncToolSumUi();
      syncTitlesUi();
      syncProxyUi();
      syncStyleUi();
      renderProfilePillsAndForm();
      renderCacheBadge(state.cacheCount, state.cacheDetailText);
    };

    nameInput.addEventListener('input', () => {
      const cur = getActiveProfile();
      if (cur) {
        cur.name = nameInput.value;
        const activeChip = profPills.querySelector?.(`[data-profile-id="${cur.id}"]`);
        if (activeChip) activeChip.textContent = cur.name.trim() || cur.id;
      }
    });
    urlInput.addEventListener('input', () => {
      const cur = getActiveProfile();
      if (cur) {
        cur.baseUrl = urlInput.value; cur.baseUrlError = '';
        syncKeyHintForUrl(cur);
      }
    });
    modelInput.addEventListener('input', () => {
      const cur = getActiveProfile();
      if (cur) cur.model = modelInput.value;
    });
    keyInput.addEventListener('input', () => {
      const cur = getActiveProfile();
      if (cur) {
        cur.draftKey = keyInput.value;
        if (cur.draftKey.trim()) cur.clearSavedKey = false;
        syncKeyHintForUrl(cur);
      }
    });
    modelSelect.addEventListener('change', () => {
      if (modelSelect.value) {
        modelInput.value = modelSelect.value;
        const cur = getActiveProfile();
        if (cur) cur.model = modelSelect.value;
      }
    });

    const syncActionButtons = () => {
      const waitingLoad = hasThoughtBridge() && !state.loaded;
      guard(() => {
        saveBtn.disabled = state.busy || waitingLoad;
        testBtn.disabled = state.busy || waitingLoad;
      });
    };

    const applySanitizedConfig = (res, opts = {}) => {
      if (!res || !res.ok) return;
      const fromSave = Boolean(opts && opts.fromSave);
      state.loaded = true;
      if (fromSave || !state.dirtyStyle) {
        state.stylePreset = normStyle(res.stylePreset) || 'technical';
        if (fromSave) state.dirtyStyle = false;
      } else if (styleSynced && !styleSaving && !pendingStyle) {
        state.dirtyStyle = false;
      }
      const hostView = resolveHostPrism()?.getState?.()?.cfg?.thoughtView;
      const api = resolveThoughtApi();
      const clientView = api && typeof api.getViewMode === 'function' ? api.getViewMode() : null;
      if (hostView === 'bilingual' || hostView === 'immersive') {
        state.viewMode = hostView;
      } else if (res.viewMode === 'bilingual' || res.viewMode === 'immersive') {
        state.viewMode = clientView || res.viewMode;
      }
      state.customPrompt = typeof res.customPrompt === 'string' ? res.customPrompt : '';
      if (['auto', 'custom', 'direct'].includes(res.proxyMode)) {
        state.proxyMode = res.proxyMode;
      }
      if (typeof res.customProxyUrl === 'string') {
        state.customProxyUrl = res.customProxyUrl;
        state.savedMaskedProxy = res.hasProxyCredentials ? res.customProxyUrl : '';
      }
      state.hasProxyCredentials = Boolean(res.hasProxyCredentials);
      if (typeof res.translateToolSummaries === 'boolean' && (fromSave || !state.dirtyToolSum)) {
        state.translateToolSummaries = res.translateToolSummaries;
        if (fromSave) state.dirtyToolSum = false;
      }
      if (typeof res.translateTitles === 'boolean' && (fromSave || !state.dirtyTitles)) {
        state.translateTitles = res.translateTitles;
        if (fromSave) state.dirtyTitles = false;
      }
      if (Array.isArray(res.profiles) && res.profiles.length > 0) {
        state.profiles = res.profiles.map((p) => ({
          id: p.id,
          name: p.name,
          baseUrl: p.baseUrl,
          baseUrlError: p.baseUrlError || '',
          model: p.model,
          hasApiKey: Boolean(p.hasApiKey),
          maskedKey: p.maskedKey || '',
          draftKey: '',
          clearSavedKey: false,
        }));
      }
      state.activeProfileId = state.profiles.some((p) => p.id === res.activeProfileId)
        ? res.activeProfileId
        : state.profiles[0].id;
      syncViewModeUi();
      syncToolSumUi();
      syncTitlesUi();
      syncProxyUi();
      syncStyleUi();
      renderProfilePillsAndForm();
      syncActionButtons();
    };

    const buildSavePayload = () => {
      syncFormIntoProfile();
      const trimmedProxy = String(state.customProxyUrl || '').trim();
      const includeProxyUrl =
        state.proxyMode === 'custom' ||
        !trimmedProxy ||
        validateCustomProxyInput(trimmedProxy, state.savedMaskedProxy).ok;
      const payload = {
        stylePreset: state.stylePreset,
        viewMode: state.viewMode,
        customPrompt: state.customPrompt,
        proxyMode: state.proxyMode,
        translateToolSummaries: Boolean(state.translateToolSummaries),
        translateTitles: Boolean(state.translateTitles),
        activeProfileId: state.activeProfileId,
        profiles: state.profiles.map((p) => ({
          id: p.id,
          name: p.name,
          baseUrl: p.baseUrl,
          model: p.model,
          apiKey: p.draftKey || '',
          keepExistingKey: Boolean(!p.draftKey && !p.clearSavedKey),
        })),
      };
      if (includeProxyUrl) {
        payload.customProxyUrl = trimmedProxy;
      }
      return payload;
    };

    const ensureConfigLoaded = () => {
      if (state.loaded) return Promise.resolve({ ok: true });
      if (loadConfigPromise) return loadConfigPromise;
      const api = resolveThoughtApi();
      if (!api || typeof api.getConfig !== 'function') {
        return Promise.resolve({ ok: false });
      }
      loadConfigPromise = Promise.resolve()
        .then(() => api.getConfig())
        .then((res) => {
          if (res && res.ok) applySanitizedConfig(res);
          else syncActionButtons();
          return res || { ok: false };
        })
        .catch(() => {
          syncActionButtons();
          return { ok: false };
        })
        .finally(() => {
          loadConfigPromise = null;
        });
      return loadConfigPromise;
    };

    const reloadConfig = () => {
      state.loaded = false;
      loadConfigPromise = null;
      state.dirtyToolSum = false;
      state.dirtyTitles = false;
      state.dirtyStyle = false; pendingStyle = null; styleSynced = false; styleEpoch += 1;
      syncUsageBanner();
      syncActionButtons();
      const hostView = resolveHostPrism()?.getState?.()?.cfg?.thoughtView;
      if (hostView === 'bilingual' || hostView === 'immersive') {
        state.viewMode = hostView;
        syncViewModeUi();
      }
      void refreshCacheStats();
      return ensureConfigLoaded();
    };

    const ensureLoaded = () => {
      syncUsageBanner();
      syncActionButtons();
      const hostView = resolveHostPrism()?.getState?.()?.cfg?.thoughtView;
      if (hostView === 'bilingual' || hostView === 'immersive') {
        state.viewMode = hostView;
        syncViewModeUi();
      }
      void refreshCacheStats();
      if (state.loaded) return;
      void ensureConfigLoaded();
    };

    fetchModelsBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      const api = resolveThoughtApi();
      if (!api || typeof api.fetchModels !== 'function' || state.busy) return;
      syncFormIntoProfile();
      const cur = getActiveProfile();
      const pack = getPack();
      if (state.proxyMode === 'custom' && !validateCustomProxyInput(state.customProxyUrl, state.savedMaskedProxy).ok) {
        setStatus('err', pack.proxyHintInvalid);
        return;
      }
      state.busy = true;
      fetchModelsBtn.disabled = true;
      syncActionButtons();
      setStatus('idle', pack.fetchingModels);
      void api
        .fetchModels({
          profileId: cur?.id,
          baseUrl: cur?.baseUrl,
          apiKey: cur?.draftKey || '',
          proxyMode: state.proxyMode,
          customProxyUrl: state.proxyMode === 'custom' ? String(state.customProxyUrl || '').trim() : '',
        })
        .then((res) => {
          const curPack = getPack();
          if (res && res.ok && Array.isArray(res.models)) {
            state.fetchedModels = res.models;
            guard(() => {
              while (modelSelect.firstChild) modelSelect.removeChild(modelSelect.firstChild);
              const placeholderOpt = doc.createElement('option');
              placeholderOpt.value = '';
              placeholderOpt.textContent = curPack.quickSelect(res.models.length);
              modelSelect.appendChild(placeholderOpt);
              for (const mid of res.models) {
                const opt = doc.createElement('option');
                opt.value = mid;
                opt.textContent = mid;
                if (cur && cur.model === mid) opt.selected = true;
                modelSelect.appendChild(opt);
              }
              modelSelectWrap.hidden = res.models.length === 0;
              if (
                res.models.length > 0 &&
                (!cur.model || cur.model === 'gpt-4o-mini') &&
                !res.models.includes(cur.model)
              ) {
                cur.model = res.models[0];
                modelInput.value = res.models[0];
              }
            });
            setStatus('ok', curPack.fetchOk(res.models.length, res.latencyMs || 0));
          } else {
            setStatus('err', `✕ ${res?.error || curPack.fetchErr}`);
          }
        })
        .finally(() => {
          state.busy = false;
          if (fetchModelsBtn.isConnected !== false) fetchModelsBtn.disabled = false;
          syncActionButtons();
        });
    });

    // Notify mounted Prompt Suggester settings card in same window to sync shared profiles and prevent stale overwrites
    const notifyPeerSuggesterUi = () => {
      try {
        const sgUi =
          (typeof window !== 'undefined' && window.__agPrismSuggesterSettingsUi) ||
          G.__agPrismSuggesterSettingsUi ||
          null;
        sgUi?.reloadProfiles?.();
      } catch {}
    };

    saveBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      const api = resolveThoughtApi();
      if (!api || typeof api.saveConfig !== 'function' || state.busy) return;
      if (hasThoughtBridge() && !state.loaded) return;
      const pack = getPack();
      if (state.proxyMode === 'custom' && !validateCustomProxyInput(state.customProxyUrl, state.savedMaskedProxy).ok) {
        setStatus('err', pack.proxyHintInvalid);
        return;
      }
      state.busy = true; pendingStyle = null; styleEpoch += 1;
      syncActionButtons();
      setStatus('idle', pack.savingCfg);
      void api
        .saveConfig(buildSavePayload())
        .then((res) => {
          const curPack = getPack();
          if (res && res.ok) {
            applySanitizedConfig(res, { fromSave: true });
            const cur = getActiveProfile();
            setStatus('ok', curPack.saveOk(cur?.name, cur?.model));
            try {
              api.scan?.();
            } catch {}
            notifyPeerSuggesterUi();
          } else {
            setStatus('err', `✕ ${res?.error || curPack.saveErr}`);
          }
        })
        .finally(() => {
          state.busy = false;
          syncActionButtons();
        });
    });

    testBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      const api = resolveThoughtApi();
      if (!api || typeof api.testConnection !== 'function' || state.busy) return;
      if (hasThoughtBridge() && !state.loaded) return;
      const pack = getPack();
      if (state.proxyMode === 'custom' && !validateCustomProxyInput(state.customProxyUrl, state.savedMaskedProxy).ok) {
        setStatus('err', pack.proxyHintInvalid);
        return;
      }
      state.busy = true; pendingStyle = null; styleEpoch += 1;
      syncActionButtons();
      setStatus('idle', pack.testingConn);
      const payload = buildSavePayload();
      void api
        .saveConfig(payload)
        .then((savedRes) => {
          if (savedRes && savedRes.ok) {
            applySanitizedConfig(savedRes, { fromSave: true });
            notifyPeerSuggesterUi();
          }
          const cur = getActiveProfile();
          return api.testConnection({
            profileId: cur?.id,
            baseUrl: cur?.baseUrl,
            model: cur?.model,
            proxyMode: state.proxyMode,
            customProxyUrl: state.proxyMode === 'custom' ? String(state.customProxyUrl || '').trim() : '',
          });
        })
        .then((res) => {
          const curPack = getPack();
          if (res && res.ok) {
            setStatus('ok', curPack.testOk(res.latencyMs, res.model, res.reply));
          } else {
            setStatus('err', `✕ ${res?.error || curPack.testErr}`);
          }
        })
        .finally(() => {
          state.busy = false;
          syncActionButtons();
        });
    });

    clearCacheBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      if (state.busy) return;
      state.busy = true;
      clearCacheBtn.disabled = true;
      const api = resolveThoughtApi();
      api?.clearLocalCache?.();

      const rpcCall = resolveThoughtRpcCall();
      const daemonClear = rpcCall
        ? Promise.resolve()
            .then(() => rpcCall({ action: 'clear-cache' }))
            .catch(() => ({ ok: false, offline: true }))
        : Promise.resolve({ ok: false, offline: true });

      void daemonClear
        .then((res) => {
          const curPack = getPack();
          renderCacheBadge(0);
          if (res && res.ok) {
            setStatus('ok', curPack.clearDualOk);
          } else {
            setStatus('ok', curPack.clearLocalOk);
          }
        })
        .finally(() => {
          state.busy = false;
          if (clearCacheBtn.isConnected !== false) clearCacheBtn.disabled = false;
        });
    });

    let machineBox = null;
    const syncModeLayout = (nextMode) => {
      guard(() => {
        box.hidden = nextMode !== 'ai';
        const hostParent = box.parentElement || null;
        if (nextMode === 'machine' && hostParent && typeof hostParent.appendChild === 'function') {
          if (!machineBox) {
            machineBox = mkEl('div', 'ag-cs-thought-cfg-box');
            machineBox.setAttribute('data-testid', 'prism-thought-general-config');
            applyNoTranslateAttrs(machineBox);
          }
          if (machineBox.parentElement !== hostParent) {
            hostParent.appendChild(machineBox);
          }
          machineBox.hidden = false;
          if (sharedMountSlot.parentElement !== machineBox) machineBox.appendChild(sharedMountSlot);
          if (actRow.parentElement !== machineBox) machineBox.appendChild(actRow);
          testBtn.hidden = true;
          if (testBtn.style) testBtn.style.display = 'none';
        } else {
          if (sharedMountSlot.parentElement !== box) {
            if (typeof box.insertBefore === 'function' && styleBar.parentElement === box) {
              box.insertBefore(sharedMountSlot, styleBar);
            } else {
              box.appendChild(sharedMountSlot);
            }
          }
          if (actRow.parentElement !== box) {
            if (typeof box.insertBefore === 'function' && privHint.parentElement === box) {
              box.insertBefore(actRow, privHint);
            } else {
              box.appendChild(actRow);
            }
          }
          testBtn.hidden = false;
          if (testBtn.style) testBtn.style.display = '';
          if (machineBox && machineBox.parentElement) {
            machineBox.remove();
          }
        }
      });
    };

    syncUsageBanner();
    syncViewModeUi();
    syncToolSumUi();
    syncTitlesUi();
    syncProxyUi();
    syncStyleUi();
    renderProfilePillsAndForm();
    syncActionButtons();
    if (!box.hidden) ensureLoaded();

    return {
      box,
      ensureLoaded,
      reloadConfig,
      refreshCacheStats,
      runDiagnostics,
      onViewSwitched(nextView) {
        if (nextView !== 'bilingual' && nextView !== 'immersive') return;
        state.viewMode = nextView;
        syncViewModeUi();
      },
      onLanguageChanged(nextLang) {
        if (nextLang) currentExplicitLang = nextLang;
        refreshStaticLabels();
      },
      onModeSwitched(nextMode) {
        syncModeLayout(nextMode);
        syncUsageBanner();
        syncActionButtons();
        if (nextMode === 'ai' || nextMode === 'machine') ensureLoaded();
      },
    };
  }

  G.__agPrismThoughtSettingsUi = { createThoughtAiConfigBox, isLocalKeylessUrl, validateCustomProxyInput, probeConvThoughtBodyState };
})(typeof globalThis !== 'undefined' ? globalThis : window);
