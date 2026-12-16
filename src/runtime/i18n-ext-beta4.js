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
    setContextGuardTitle: [
      "Bảo vệ ngữ cảnh & Tự thu gọn",
      "Context Guard & Auto-Compact",
    ],
    setContextGuardDesc: [
      "Theo dõi dung lượng ngữ cảnh và tự động gửi /compact ngầm ở nền khi vượt ngưỡng mà không làm gián đoạn nội dung đang soạn hay cướp tiêu điểm.",
      "Monitors context usage and silently runs /compact in the background past the threshold without stealing focus or altering unsent drafts.",
    ],
    setCompactThresholdTitle: [
      "Ngưỡng tự động thu gọn",
      "Auto-Compact Threshold",
    ],
    setCompactThresholdDesc: [
      "Mức sử dụng ngữ cảnh để tự động nén ngầm khi Bảo vệ ngữ cảnh đang bật; chọn Tắt để chỉ dùng nút Nén ngay trong thẻ ngữ cảnh.",
      "Context usage threshold for silent auto-compact while Context Guard is enabled; choose Off to keep manual Compact now in the context card only.",
    ],
    optCompactOff: [
      "Tắt",
      "Off",
    ],
    setComposerDraftsTitle: [
      "Lưu nháp ô nhập tự động",
      "Composer Draft Persistence",
    ],
    setComposerDraftsDesc: [
      "Tự động lưu nội dung đang soạn theo từng cuộc trò chuyện và khôi phục khi chuyển phiên hoặc mở lại ứng dụng; tắt để xóa sạch tệp nháp cục bộ.",
      "Automatically saves unsent composer drafts per conversation and restores them across switches or restarts; turning off purges the local drafts file.",
    ],
    setHostPerfTitle: [
      "Tăng tốc hiệu năng Host",
      "Host Performance Accelerator",
    ],
    setHostPerfDesc: [
      "Cô lập bố cục an toàn cho tin nhắn ngoài khung nhìn, giải mã ảnh bất đồng bộ không phá hủy và tạm dừng canvas trang trí ẩn để cuộn mượt mà mà vẫn giữ nguyên kính mờ và hoạt ảnh GPU.",
      "Safely isolates offscreen turn layout, enables non-destructive async image decoding, and pauses idle decorative canvases for smoother scrolling while preserving backdrop blur and GPU animations.",
    ],
    setTelemetrySpeedCardTitle: [
      "Thẻ tốc độ Telemetry độc lập",
      "Independent Telemetry Speed Card",
    ],
    setTelemetrySpeedCardDesc: [
      "Mở thẻ tốc độ riêng (TTFT, tốc độ mới nhất, cửa sổ 5 bước, tốc độ phiên và tỷ lệ cache) khi nhấp vào chip tốc độ ở thanh đáy.",
      "Opens a dedicated speed card (TTFT, latest rate, 5-step window, session TPS, and cache hit) when clicking the speed chip in the footer bar.",
    ],
    setTelemetryPassiveQuotaOnlyTitle: [
      "Chỉ đọc Quota thụ động (Không gọi Cloud)",
      "Passive Quota Reading Only",
    ],
    setTelemetryPassiveQuotaOnlyDesc: [
      "Chỉ đọc dữ liệu quota sẵn có từ Redux và phản hồi thụ động (0 yêu cầu làm mới Cloud chủ động). Khung 5h vẫn cập nhật liên tục; khung Tuần chỉ đồng bộ khi Antigravity tự làm mới.",
      "Read quota solely from passive Redux state and cached snapshots (0 proactive Cloud summary calls). The 5h window stays live; Weekly updates only when Antigravity refreshes it.",
    ],
    setInlineDiffTitle: [
      "Xem trước Diff nội tuyến",
      "Inline Diff Preview",
    ],
    setInlineDiffDesc: [
      "Hiển thị xem trước thay đổi Git nội tuyến ngay trong thẻ tệp đã chỉnh sửa; tắt để giải phóng hoàn toàn kênh Ch6 và binding nền.",
      "Displays inline Git diff previews inside edited file cards; turn off to unload Ch6 and its background binding completely.",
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
