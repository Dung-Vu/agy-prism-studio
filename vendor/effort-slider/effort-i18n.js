// AGY Prism Studio — Effort Slider Settings Dictionary (UMD, vi + en only)
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && typeof module.exports === 'object') module.exports = api;
  if (root && typeof root === 'object') root.__agEffortSliderI18n = api;
  if (typeof globalThis === 'object' && globalThis) globalThis.__agEffortSliderI18n = api;
  if (typeof window === 'object' && window) window.__agEffortSliderI18n = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var KEYS = [
    'motionLbl', 'fastLbl', 'fastHint', 'quickLbl', 'quickHint', 'fullLbl', 'fullHint',
    'ticksLbl', 'hiLbl', 'hiHint', 'dimLbl', 'dimHint', 'hidLbl', 'hidHint',
    'copyBtn', 'copiedBtn', 'resetBtn', 'closeBtn',
  ];

  function pack(vals) {
    var out = {};
    for (var i = 0; i < KEYS.length; i += 1) out[KEYS[i]] = vals[i];
    return Object.freeze(out);
  }

  var EFFORT_SETTINGS_I18N = Object.freeze({
    en: pack([
      'Animation',
      'Fast', 'Snaps after 1/3 travel (~70ms)',
      'Instant', 'No transition, immediate jump',
      'Full', 'Smooth physics catch-up + starfield',
      'Reached Tick Marks',
      'Bright', 'Default: highlight reached ticks',
      'Muted', 'Keep all ticks softly muted',
      'Hidden', 'Hide all tick marks',
      'Copy Debug', 'Copied', 'Reset', 'Close',
    ]),
    vi: pack([
      "Hiệu ứng",
      "Nhanh",
      "Chốt sau 1/3 hành trình (~70ms)",
      "Tức thì",
      "Không chuyển tiếp, nhảy mức ngay",
      "Đầy đủ",
      "Bắt nhịp vật lý mượt + dải sao",
      "Vạch mức đã đạt",
      "Sáng rõ",
      "Mặc định: tô sáng vạch mức đã đạt",
      "Mờ nhẹ",
      "Giữ mọi vạch mức mờ dịu",
      "Ẩn",
      "Ẩn toàn bộ vạch mức",
      "Chép debug",
      "Đã chép",
      "Đặt lại",
      "Đóng",
    ]),
  });

  function getPack(lang) {
    return EFFORT_SETTINGS_I18N[lang] || EFFORT_SETTINGS_I18N.en;
  }

  return Object.freeze({
    EFFORT_SETTINGS_I18N: EFFORT_SETTINGS_I18N,
    getPack: getPack,
  });
});
