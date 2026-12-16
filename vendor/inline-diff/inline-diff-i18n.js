// AGY Prism Studio -- Ch6 Inline Diff Bilingual Dictionary (vendor/inline-diff/inline-diff-i18n.js)
// Strictly bilingual vi + en, 0 CJK characters.
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;

  const SUPPORTED_LOCALES = Object.freeze(['vi', 'en']);

  const KEYS = [
    'openSidebar', 'collapse', 'wrap', 'copy', 'copied', 'loading', 'binary', 'noPreview', 'sensitive',
    'snapshotNotice', 'longLineTag', 'stepBadge', 'newFileBadge', 'largeExpandBtn', 'expandAll',
    'expandAllPlain', 'cumulativeNotice', 'annotateLine', 'annotatePlaceholder', 'annotateAdd', 'annotateCancel',
    'expandContext', 'expandMoreHunks', 'annotateEdit', 'annotateDelete',
  ];

  const RAW = {
    vi: [
      'Mở diff đầy đủ ở thanh bên',
      'Thu gọn',
      'Ngắt dòng mềm',
      'Sao chép mã',
      'Đã chép',
      'Đang tải khác biệt...',
      'Không hỗ trợ xem tệp nhị phân',
      'Không có diff cho bước này',
      'Đã bỏ qua xem trực tiếp',
      'Tệp hiện tại',
      'dòng dài',
      'Bước này',
      'Tệp mới',
      'Xem diff đầy đủ',
      'Mở rộng tất cả (còn {n} dòng)',
      'Mở rộng tất cả',
      'Tổng +{a} -{d}',
      'Ghi chú',
      'Nhập yêu cầu sửa...',
      'Thêm',
      'Hủy',
      'Mở rộng {n} dòng',
      'Hiển thị thêm {n} thay đổi',
      'Sửa',
      'Xóa',
    ].join('|'),
    en: [
      'Open full diff in Sidebar',
      'Collapse',
      'Soft wrap',
      'Copy code',
      'Copied',
      'Loading diff...',
      'Binary file preview unavailable',
      'No inline diff for this step',
      'Inline preview skipped',
      'Current file',
      'long line',
      'This step',
      'New file',
      'View full diff',
      'Expand all ({n} more lines)',
      'Expand all',
      'Total +{a} -{d}',
      'Annotate',
      'Describe change...',
      'Add',
      'Cancel',
      'Expand {n} lines',
      'Show {n} more changes',
      'Edit',
      'Delete',
    ].join('|'),
  };

  const DICT = {};
  for (const loc of SUPPORTED_LOCALES) {
    const parts = RAW[loc].split('|');
    const row = {};
    for (let i = 0; i < KEYS.length; i++) row[KEYS[i]] = parts[i];
    DICT[loc] = Object.freeze(row);
  }
  Object.freeze(DICT);

  function normalizeLang(raw, win) {
    let v = String(raw || '').trim();
    if (!v || v.toLowerCase() === 'auto') {
      const nav = win && 'navigator' in win ? win.navigator : (typeof navigator !== 'undefined' ? navigator : null);
      v = String(nav?.language || '').trim();
    }
    const s = v.toLowerCase().replace(/_/g, '-');
    if (!s || s === 'auto') return 'en';
    if (
      s === 'vi' ||
      s.startsWith('vi-') ||
      s === 'vietnamese' ||
      s === 'tieng viet' ||
      s === 'tieng-viet' ||
      s === 'tiếng việt' ||
      s === 'tiếng-việt'
    ) {
      return 'vi';
    }
    return 'en';
  }

  function resolveLang(doc, win, cfg) {
    const c = String(cfg?.language || cfg?.lang || '').trim();
    if (c && c.toLowerCase() !== 'auto') return normalizeLang(c, win);
    const attr = String(doc?.documentElement?.getAttribute?.('data-ag-cs-lang') || '').trim();
    if (attr && attr.toLowerCase() !== 'auto') return normalizeLang(attr, win);
    return normalizeLang(doc?.documentElement?.lang || '', win);
  }

  function t(lang, key, vars) {
    const loc = DICT[lang] ? lang : normalizeLang(lang);
    const tbl = DICT[loc] || DICT.en;
    let out = typeof tbl[key] === 'string' ? tbl[key] : (typeof DICT.en[key] === 'string' ? DICT.en[key] : String(key));
    if (vars && typeof vars === 'object') {
      for (const k of Object.keys(vars)) out = out.split('{' + k + '}').join(String(vars[k]));
    }
    return out;
  }

  const api = { SUPPORTED_LOCALES, DICT, normalizeLang, resolveLang, t };
  G.__agPrismInlineDiffI18n = api;
  if (typeof window !== 'undefined' && window && window !== G) window.__agPrismInlineDiffI18n = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
