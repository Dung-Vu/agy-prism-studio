// Beta.4 standalone extension locale table (vi / en)
(function (root, factory) {
  const api = factory();
  if (root) root.__agPrismI18nExtBeta4 = api;
  if (typeof window !== 'undefined' && window && window !== root) {
    window.__agPrismI18nExtBeta4 = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const LOCALES = Object.freeze(['vi', 'en']);
  const LOCALE_INDEX = Object.freeze(Object.fromEntries(LOCALES.map((l, i) => [l, i])));

  // Column order strictly matches LOCALES: [vi, en]
  const TABLE = Object.freeze({
    setPerformanceModeTitle: [
      "Chế độ hiệu năng",
      "Performance Mode",
    ],
    setPerformanceModeDesc: [
      "Tự động giới hạn FPS, tỷ lệ kết xuất DPR và hiệu ứng làm mờ nặng mà không làm thay đổi cài đặt chuyển động, gợn sóng hay linh vật; có thể đổi lại bất cứ lúc nào.",
      "Losslessly caps runtime FPS, render DPR, and heavy blur without altering your motion, ripple, or mascot settings; switch back anytime to restore.",
    ],
    optPerfPerformance: [
      "Hiệu năng",
      "Performance",
    ],
    optPerfBalanced: [
      "Cân bằng",
      "Balanced",
    ],
    optPerfQuality: [
      "Chất lượng",
      "Quality",
    ],
    setIgnoreReducedMotionTitle: [
      "Bỏ qua giảm chuyển động hệ thống",
      "Ignore System Reduced Motion",
    ],
    setIgnoreReducedMotionDesc: [
      "Cho phép hoạt ảnh Prism chạy theo Mức chuyển động đã chọn ngay cả khi hệ điều hành tắt hiệu ứng. Mức chuyển động \"Tắt\" luôn vô hiệu hóa toàn bộ hoạt ảnh.",
      "Allow Prism animations to play at the selected Motion Level even when OS animations are disabled. Motion Level \"Off\" always disables all animations.",
    ],
    setChatFontTitle: [
      "Font nội dung hội thoại",
      "Chat Body Font",
    ],
    setChatFontDesc: [
      "Tùy chỉnh font phần nội dung tin nhắn và ô nhập mà không ảnh hưởng đến khối mã monospace hay biểu tượng giao diện. Ký tự thiếu sẽ tự động dự phòng.",
      "Customize chat message body and input font without affecting monospace code blocks or UI icons. Missing glyphs fall back automatically.",
    ],
    optChatFontDefault: [
      "Mặc định Host",
      "Host Default",
    ],
    optChatFontSystemSans: [
      "Sans hệ thống",
      "System Sans",
    ],
    optChatFontNotoSans: [
      "Noto Sans",
      "Noto Sans",
    ],
    optChatFontInter: [
      "Inter",
      "Inter",
    ],
    optFontCustom: [
      "Tùy chỉnh",
      "Custom",
    ],
    chatFontCustomPlaceholder: [
      "Tên họ font, phân tách bằng dấu phẩy (vd: Inter, Segoe UI)",
      "Font family names, comma-separated (e.g. Inter, Segoe UI)",
    ],
    codeFontCustomPlaceholder: [
      "Các họ font monospace, phân tách bằng dấu phẩy (vd: Maple Mono, Fira Code)",
      "Monospace font families, comma-separated (e.g. Maple Mono, Fira Code)",
    ],
    btnLoadLocalFonts: [
      "Tải font cục bộ",
      "Load Local Fonts",
    ],
    btnResetFontDefault: [
      "Đặt lại mặc định",
      "Reset Default",
    ],
    fontLocalLoading: [
      "Đang tải font cục bộ…",
      "Loading local fonts...",
    ],
    fontLocalLoaded: [
      "Đã tải {n} font cục bộ để gợi ý tự động",
      "Loaded {n} local fonts for autocomplete",
    ],
    fontLocalUnsupported: [
      "Không thể liệt kê font cục bộ tại đây; hãy nhập tên font thủ công",
      "Local font enumeration is unavailable here; type font names manually",
    ],
    fontLocalDenied: [
      "Quyền truy cập font bị từ chối; vẫn có thể nhập tên font thủ công",
      "Font permission was declined; you can still enter font names manually",
    ],
    fontSanitizedNotice: [
      "Đã lọc bỏ ký tự không an toàn; chỉ áp dụng tên họ font hợp lệ",
      "Unsafe characters were stripped; only valid font family names are applied",
    ],
    setTelemetryQuotaModeTitle: [
      "Hiển thị Quota thanh đáy",
      "Footer Quota Display",
    ],
    setTelemetryQuotaModeDesc: [
      "Điều chỉnh ô hiển thị quota ở đáy ô nhập: Thu gọn chỉ hiện khung sát hạn hơn (5h hoặc Tuần) kèm chi tiết khi di chuột/nhấp; Cả hai hiện 5h và Tuần cạnh nhau khi đủ chỗ.",
      "Controls quota slots in the composer footer: Compact shows only the tighter window (5h or Weekly) with full details on hover/click; Both shows 5h and Weekly side by side when space allows.",
    ],
    optQuotaCompact: [
      "Thu gọn",
      "Compact",
    ],
    optQuotaBoth: [
      "Cả hai (5h + Tuần)",
      "Both (5h + Wk)",
    ],
    setHomeGlowTitle: [
      "Ánh sáng chân trời trang chủ",
      "Home Horizon Glow",
    ],
    setHomeGlowDesc: [
      "Vầng sáng chân trời tán sắc dịu nhẹ ở đáy trang chủ; hoạt động độc lập với gợn sóng ma trận ký tự.",
      "Soft prismatic horizon glow at the bottom of the home screen; works independently from the character matrix ripple.",
    ],
    setProjectPartitionsLabel: [
      "Phân vùng dự án",
      "Project Partitions",
    ],
    setProjectPartitionsDesc: [
      "Nhóm các dự án vào phân vùng tùy chỉnh ở thanh bên cạnh Projects với cây 3 cấp.",
      "Group projects into custom sidebar partitions alongside Projects with 3-level drill-down.",
    ],
    setPeriodicPickerDesc: [
      "Nhấp huy hiệu hoặc nhấn giữ bộ chọn model để mở bảng tuần hoàn tiêu chuẩn (mặc định), hoặc tùy chọn bàn phím cơ 3D tải cao; nhấn nhanh mở danh sách gốc.",
      "Click the badge or long-press the model selector for the standard periodic table (default), or optional high-load 3D mechanical keyboard; short-click opens the native list.",
    ],
    optPeriodicOff: [
      "Tắt",
      "Off",
    ],
    optPeriodicStandard: [
      "Tiêu chuẩn (Mặc định)",
      "Standard (Default)",
    ],
    optPeriodic3d: [
      "Bàn phím 3D (Tải cao)",
      "3D Keyboard (High Load)",
    ],
  });

  function normalizeLocale(lang) {
    let raw = typeof lang === 'string' ? lang.trim().toLowerCase().replace(/_/g, '-') : '';
    if (raw === 'auto') {
      raw =
        typeof navigator !== 'undefined'
          ? String(navigator?.languages?.[0] || navigator?.language || '')
              .trim()
              .toLowerCase()
              .replace(/_/g, '-')
          : '';
    }
    if (!raw) return 'vi';
    if (
      raw === 'vi' ||
      raw.startsWith('vi-') ||
      raw === 'vietnamese' ||
      raw === 'tieng viet' ||
      raw === 'tieng-viet' ||
      raw === 'tiếng việt' ||
      raw === 'tiếng-việt'
    ) {
      return 'vi';
    }
    return 'en';
  }

  function getStrings(lang) {
    const idx = LOCALE_INDEX[normalizeLocale(lang)] ?? 1;
    const out = {};
    for (const key of Object.keys(TABLE)) {
      out[key] = TABLE[key][idx];
    }
    return out;
  }

  function mergeIntoUiStrings(baseUi, lang) {
    return Object.assign({}, baseUi || {}, getStrings(lang));
  }

  return {
    LOCALES,
    TABLE,
    normalizeLocale,
    getStrings,
    mergeIntoUiStrings,
  };
});
