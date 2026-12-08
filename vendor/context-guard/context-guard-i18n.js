// AGY Prism Studio -- Ch24 Context Guard bilingual (vi + en) copy table (0 deps, 0 CJK)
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

  // [vi, en]
  const COPY = Object.freeze({
    title: [
      'Tự động nén',
      'Auto-Compact',
    ],
    titleTip: [
      'Đếm ngược có thể huỷ trước khi /compact và giữ nguyên vị trí đọc',
      'Runs interruptible countdown before /compact while pinning scroll',
    ],
    off: [
      'Tắt',
      'Off',
    ],
    clearBtn: [
      'Mở lại gọn',
      'Clean Restart',
    ],
    clearTip: [
      'Tạo phiên mới 0% cùng dự án kèm tóm tắt đã ẩn bí mật (hoặc gõ /clear)',
      'Fresh 0% same-project session with redacted brief (/clear)',
    ],
    briefHead: [
      '[Mở lại gọn]',
      '[Clean Restart]',
    ],
    briefGoal: [
      'Mục tiêu',
      'Goal',
    ],
    briefLatest: [
      'Tiến độ',
      'Latest',
    ],
    briefNext: [
      'Trọng tâm',
      'Next',
    ],
    briefTail: [
      'Hãy tiếp tục trực tiếp từ trạng thái này.',
      'Continue directly.',
    ],
    countdownPrefix: [
      'Ngữ cảnh đạt',
      'Context at',
    ],
    countdownSuffix: [
      's nữa tự động /compact',
      's until /compact',
    ],
    cancelBtn: [
      'Huỷ',
      'Cancel',
    ],
    snoozeBtn: [
      'Hoãn 2 phút',
      'Snooze 2m',
    ],
    compactNowBtn: [
      'Nén ngay',
      'Compact now',
    ],
  });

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

  function getCopyText(key, idx) {
    const row = COPY[key];
    if (!row) return '';
    return row[idx] !== undefined ? row[idx] : row[1] || '';
  }

  return Object.freeze({ LOCALES, LOCALE_MAP, COPY, resolveLocaleIdx, getCopyText });
});
