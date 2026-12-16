(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsLocales = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const LANG_IDS = ['vi', 'en'];
  const LANG_INDEX = { vi: 0, en: 1 };
  function resolveLangId(lang) {
    if (Object.prototype.hasOwnProperty.call(LANG_INDEX, lang)) return lang;
    const core = typeof globalThis !== 'undefined' ? globalThis.__agCsI18nCore : null;
    if (core && typeof core.normalizeLanguage === 'function') return core.normalizeLanguage(lang, 'en');
    if (typeof lang !== 'string') return 'en';
    const c = lang.trim().toLowerCase().replace(/_/g, '-').split(/[.@]/)[0];
    if (!c) return 'en';
    if (
      c === 'vi' ||
      c.startsWith('vi-') ||
      c === 'vietnamese' ||
      c === 'tieng viet' ||
      c === 'tieng-viet' ||
      c === 'tiếng việt' ||
      c === 'tiếng-việt'
    ) {
      return 'vi';
    }
    return 'en';
  }
  function pick(lang, arr) {
    const id = resolveLangId(lang);
    const idx = LANG_INDEX[id] ?? 1;
    return arr[idx] !== undefined ? arr[idx] : arr[1];
  }
  const UI_TABLE = {
    // ── Storage Guard & Uninstall ────────────────────────────────────────────
    storageGuardTitle: ["Bảo vệ bộ nhớ & DB hội thoại", "Memory & Conversation DB Guard"],
    storageGuardSummaryTpl: ["DB {0} · {1} subagent có thể lưu trữ ({2}) · RAM nền {3} (giữ 100% hội thoại chính, không xóa)", "DB {0} · {1} archivable subagents ({2}) · Background RAM {3} (100% main chats kept, zero deletion)"],
    storageGuardEnableAutoExitBtn: ["Bật tự lưu trữ khi thoát", "Enable Auto-Archive on Exit"],
    storageGuardSnooze24hBtn: ["Hoãn 24h", "Snooze 24h"],
    storageGuardBusyMsg: ["AI hoặc Swarm đang chạy; thử lại khi không bận", "AI or Swarm is currently running; retry when idle"],
    storageAutoExitEnabledMsg: ["Đã bật tự lưu trữ khi thoát", "Auto-archive on exit enabled"],
    storageArchiveRestartBtn: ["Lưu trữ & khởi động lại", "Archive & Restart"],
    storageArchiveRestartConfirmDesc: ["Thao tác này sẽ: 1) lưu thống kê dùng token; 2) đóng Antigravity an toàn cho đến khi dịch vụ nền thoát; 3) di chuyển subagent đã xong (>2h) mà không xóa tệp nào (giữ nguyên mọi hội thoại chính); 4) tự động mở lại.", "This will: 1) persist token usage stats; 2) close Antigravity gracefully until its background service exits; 3) move finished subagents (>2h) without deleting any files (all main chats kept); 4) relaunch automatically."],
    storageArchiveRestartConfirmBtn: ["Xác nhận & khởi động lại", "Confirm & Restart"],
    storageArchiveRestartRunning: ["Đang lưu sổ thống kê & khởi chạy trình lưu trữ an toàn…", "Saving usage ledger & starting safe archiver…"],
    storageArchiveRestartScheduled: ["Đã bắt đầu lưu trữ ngoại tuyến an toàn; Antigravity sẽ tự đóng và mở lại", "Safe offline archive started; Antigravity will close and relaunch automatically"],
    uninstallBtn: ["Gỡ cài đặt Prism", "Uninstall Prism"],
    uninstallCancelBtn: ["Hủy", "Cancel"],
    uninstallDone: ["Đang gỡ cài đặt; khôi phục giao diện gốc", "Uninstalling; restoring UI"],

    // ── Studio Placeholder & Home Dashboard ──────────────────────────────────
    studioPlaceholder: ["Mô tả tác vụ hoặc đặt câu hỏi", "How can I help you today?"],
    tabOverview: ["Tổng quan", "Overview"],
    tabModels: ["Model", "Models"],
    kpiSessions: ["Phiên", "Sessions"],
    kpiCalls: ["Tin nhắn", "Messages"],
    kpiTokens: ["Tổng token", "Total tokens"],
    kpiDays: ["Ngày hoạt động", "Active days"],
    kpiFavModel: ["Model hay dùng", "Favorite model"],
    noModelUsage: ["Chưa có dữ liệu dùng model", "No model usage data yet"],
    sessionsUnit: ["phiên", "sessions"],
    subagentsUnit: ["subagent", "subagents"],
    swarmBadge: ["Swarm", "Swarm"],
    tokensInShort: ["vào", "in"],
    tokensOutShort: ["ra", "out"],
    tokenUnit: ["token", "tokens"],
    showLess: ["Thu gọn", "Show less"],

    // ── Studio Quotas & Effort Slider ────────────────────────────────────────
    thinkingEllipsis: ["Đang nghĩ…", "Thinking…"],
    kpiCacheHit: ["Tỉ lệ trúng cache", "Cache Hit Rate"],
    cacheRead: ["Đọc cache", "Cache Read"],
    cacheShort: ["Cache", "Cache"],
    quotaPoolsTitle: ["Quỹ Quota Model còn lại", "Model Quota Pools Remaining"],
    quotaLoading: ["Đang tải trạng thái quota model…", "Loading model quota status…"],
    weeklyLabel: ["Theo tuần", "Weekly"],
    refreshBtnTitle: ["Làm mới telemetry", "Refresh telemetry"],
    tabQuotas: ["Quota", "Quotas"],
    effortTitle: ["Mức độ suy luận", "Reasoning effort"],

    // ── Runtime Palette, Motion & Mascot Stage Labels ────────────────────────
    optObsidian: ["Obsidian", "Obsidian"],
    optWarm: ["Alabaster Warm", "Alabaster Warm"],
    optHost: ["Theo Host", "Follow Host"],
    optLightCrystal: ["Daylight Crystal", "Daylight Crystal"],
    optLightAlabaster: ["Warm Alabaster", "Warm Alabaster"],
    optMotionOff: ["Tắt", "Off"],
    optMotionSubtle: ["Nhẹ", "Subtle"],
    optMotionStandard: ["Tiêu chuẩn", "Standard"],
    optMotionUltra: ["Đầy đủ", "Ultra"],
    optMascotQuadMinis: ["Bộ bốn + Cua", "Quad + Crabs"],
    mascotRosterCount: ["Chính {n}/4", "Main {n}/4"],
    mascotRosterMinis: ["+3 Cua Mini", "+3 Mini Crabs"],
    mascotSpeciesCrab: ["Claude Crab", "Claude Crab"],
    mascotSpeciesCat: ["Gemini Cat", "Gemini Cat"],
    mascotSpeciesDragon: ["GPT Dragon", "GPT Dragon"],
    mascotSpeciesWhale: ["DeepSeek Whale", "DeepSeek Whale"],
    mascotStageTitle: ["Sân khấu chọn đội hình Linh vật", "Mascot Casting Stage"],
    mascotStageBackBtn: ["Quay lại Cài đặt", "Back to Settings"],
    mascotStageHint: ["Nhấp vào linh vật trên sân khấu hoặc thẻ bên dưới để bật/tắt đèn rọi; di chuyển con trỏ để xem thị sai 3D", "Click mascots on stage or badges below to toggle spotlights; move pointer for 3D parallax"],
    mascotStagePresetDual: ["Bộ đôi chuẩn", "Classic Dual"],
    mascotStagePresetQuad: ["Cả bốn", "All Four"],
    mascotStagePresetOff: ["Tất cả nghỉ", "All Resting"],
    mascotStageMinisSlot: ["Góc Cua Mini", "Mini Crab Corner"],
    mascotStageActiveOn: ["Trên sân khấu", "On Stage"],
    mascotStageActiveOff: ["Đang nghỉ", "Resting"],

    // ── Home Scope, Sidebar & Omni Context Menu ──────────────────────────────
    workspaceAll: ["Tất cả dự án", "All Projects"],
    workspaceFilterAria: ["Lọc mức sử dụng theo workspace", "Filter usage by workspace"],
    homeScopeAll: ["Cả lịch sử", "All"],
    homeScopeActive: ["Hiện tại", "Current"],
    homeScopeActiveCount: ["Hiện có", "Active"],
    homeScopeArchivedCount: ["Lịch sử", "History"],
    homeLocalOnlyTag: ["Chỉ cục bộ", "Local only"],
    homeLocalScopeNote: ["Chỉ đếm các phiên đã lưu cục bộ (không gồm đám mây)", "Counts saved local sessions only (excludes cloud)"],
    homeScopeHistoryNote: ["Bao gồm mức sử dụng đã lưu đệm từ các phiên lưu trữ & đã xóa", "Includes cached usage from archived & deleted sessions"],
    fiveHourLabel: ["Cửa sổ 5 giờ", "5-Hour Window"],
    quotaEmptyHint: ["Đang chờ ảnh chụp quota trực tiếp — nhấp Làm mới để thử lại", "Waiting for live quota snapshot — click Refresh to retry"],
    sidebarMoreLabel: ["Thêm", "More"],
    sidebarLessLabel: ["Thu gọn", "Less"],
    omniOpenBuiltin: ["Mở ở Khung bên", "Open in Side Pane"],
    omniOpenPreview: ["Xem trước trong Workbench", "Preview in Workbench"],
    omniOpenExternal: ["Mở bằng ứng dụng mặc định", "Open in Default App"],
    omniOpenBrowser: ["Mở trong trình duyệt hệ thống", "Open in System Browser"],
    omniRevealFolder: ["Hiện trong thư mục", "Reveal in Folder"],
    omniInsertMention: ["Chèn dạng @Mention", "Insert as @Mention"],
    omniCopyLink: ["Sao chép URL liên kết", "Copy Link URL"],
    omniCopyAbsPath: ["Sao chép đường dẫn tuyệt đối", "Copy Absolute Path"],
    omniCopyRelPath: ["Sao chép đường dẫn tương đối", "Copy Relative Path"],
    omniCopyText: ["Sao chép văn bản", "Copy Text"],
    omniZoomDiagram: ["Phóng to sơ đồ", "Zoom Diagram"],
    omniViewWorkbench: ["Xem Workbench", "Workbench View"],
    omniViewRaw: ["Dạng thô", "Raw View"],
  };

  // Static UI keys required by non-settings runtime modules (Channel 1 slim slice)
  const RUNTIME_UI_KEYS = Object.freeze([
    'studioPlaceholder',
    'optObsidian',
    'optWarm',
    'optHost',
    'optLightCrystal',
    'optLightAlabaster',
    'optMotionOff',
    'optMotionSubtle',
    'optMotionStandard',
    'optMotionUltra',
    'tabOverview',
    'tabModels',
    'tabQuotas',
    'kpiSessions',
    'kpiCalls',
    'kpiTokens',
    'kpiDays',
    'kpiCacheHit',
    'kpiFavModel',
    'cacheRead',
    'cacheShort',
    'noModelUsage',
    'sessionsUnit',
    'subagentsUnit',
    'swarmBadge',
    'tokensInShort',
    'tokensOutShort',
    'tokenUnit',
    'showLess',
    'thinkingEllipsis',
    'quotaPoolsTitle',
    'quotaLoading',
    'quotaEmptyHint',
    'weeklyLabel',
    'fiveHourLabel',
    'refreshBtnTitle',
    'workspaceAll',
    'workspaceFilterAria',
    'homeScopeAll',
    'homeScopeActive',
    'homeScopeActiveCount',
    'homeScopeArchivedCount',
    'homeLocalOnlyTag',
    'homeLocalScopeNote',
    'homeScopeHistoryNote',
    'sidebarMoreLabel',
    'sidebarLessLabel',
    'effortTitle',
    'omniOpenBuiltin',
    'omniOpenPreview',
    'omniOpenExternal',
    'omniOpenBrowser',
    'omniRevealFolder',
    'omniInsertMention',
    'omniCopyLink',
    'omniCopyAbsPath',
    'omniCopyRelPath',
    'omniCopyText',
    'omniZoomDiagram',
    'omniViewWorkbench',
    'omniViewRaw',
  ]);

  function getUiStrings(lang) {
    const id = resolveLangId(lang);
    const out = {};
    for (const key in UI_TABLE) out[key] = pick(id, UI_TABLE[key]);
    out.swarmSplitSub = (m, s) => (id === 'vi' ? `Chính ${m}% · Swarm ${s}%` : `Main ${m}% · Swarm ${s}%`);
    out.showMoreN = (n) => (id === 'vi' ? `Hiện thêm ${n}` : `Show ${n} more`);
    return out;
  }

  function getRuntimeUiSlice(lang) {
    const norm = resolveLangId(lang);
    const strings = {};
    for (let i = 0; i < RUNTIME_UI_KEYS.length; i++) {
      const k = RUNTIME_UI_KEYS[i];
      if (Object.prototype.hasOwnProperty.call(UI_TABLE, k)) {
        strings[k] = pick(norm, UI_TABLE[k]);
      }
    }
    return { lang: norm, strings };
  }

  return {
    LANG_IDS,
    LANG_INDEX,
    UI_TABLE,
    RUNTIME_UI_KEYS,
    getUiStrings,
    getRuntimeUiSlice,
    __isFullLocales: true,
  };
});
