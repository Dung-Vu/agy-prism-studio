// AGY Prism Studio -- Ch16 Context Menu Bilingual (vi + en) Dictionary (vendor/context-menu/context-menu-i18n.js)
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;

  const SUPPORTED_LOCALES = Object.freeze(['vi', 'en']);

  const KEYS = [
    'railCopy', 'railCopyMd', 'railPaste', 'railQuote', 'railAskBtw', 'railOpen', 'railCopyPath', 'railReveal',
    'copy', 'copied', 'btwPlain', 'btwSel', 'btwTurn', 'quoteReply', 'planSel',
    'openTurnDiff', 'expandDiff', 'collapseDiff', 'openInSidebar', 'copyFilePath',
    'saveCodeBlock', 'diffWithClipboard', 'copyImage', 'openImageLightbox',
    'forkSubmenu', 'forkHere', 'forkWorktree', 'forkNewWorkspace',
    'exportMarkdown',
    'renameSession', 'pinSession', 'togglePartition', 'deleteSession', 'newSession',
    'pastePlain', 'clearComposer',
    'closeTab', 'closeOtherTabs', 'closeRightTabs', 'openExternal',
    'turnDiffBtn', 'moreActions',
    'draftBusy', 'noConv', 'noComposer',
    'userRole', 'assistantRole',
    'exportedMdToast',
    'copyFailedToast', 'noTurnsToast', 'savedFileToast',
    'diffModalTitle', 'diffEmptyClipboard', 'diffNoChanges', 'diffStatsLabel', 'close', 'cancel',
    'copySelection', 'cutSelection', 'toggleFullscreen', 'togglePreviewSource', 'forkUnavailable', 'noTurnDiff',
    'enterFullscreen', 'exitFullscreen', 'widenPreview', 'narrowPreview', 'openToc', 'copyFullMarkdown',
    'copyCode', 'openLink', 'copyLink', 'openInEditor', 'exportMdFile', 'exportMdFileToast',
    'saveImage', 'copiedImageBitmapToast', 'writtenMainHidden', 'reloadWb',
    'revealFolder', 'openExternalRun', 'openInBuiltinBrowser', 'openInSystemBrowser', 'copyRelPath', 'mentionInChat', 'copyMarkdownLink', 'selectAll', 'cutDone',
  ];

  const RAW = {
    vi: 'Sao chép|Sao chép Markdown|Dán|Trích dẫn|Hỏi /btw|Mở|Sao chép đường dẫn|Hiển thị|Sao chép|Đã sao chép|Mở trò chuyện bên|Hỏi /btw về vùng chọn|Hỏi /btw về lượt này|Trích dẫn & hỏi|Lập kế hoạch vùng chọn|Xem thay đổi lượt|Mở rộng diff tại chỗ|Thu gọn diff tại chỗ|Mở ở khung bên|Sao chép đường dẫn tệp|Lưu khối mã|So sánh Diff với khay nhớ|Sao chép ảnh|Phóng to ảnh|Rẽ nhánh hội thoại|Rẽ nhánh tại chỗ|Rẽ nhánh trong worktree|Rẽ nhánh ở workspace mới|Xuất Markdown|Đổi tên phiên|Ghim phiên|Chuyển vào phân vùng|Xóa phiên|Phiên mới|Dán văn bản thuần|Xóa ô nhập|Đóng tab|Đóng tab khác|Đóng tab bên phải|Mở bên ngoài|Thay đổi|Thêm|Đang có bản nháp; hãy gửi hoặc xóa trước|Hãy mở một cuộc trò chuyện trước|Không tìm thấy ô nhập|Người dùng|Trợ lý|Đã xuất Markdown|Lỗi ghi khay nhớ|Chọn ít nhất 1 lượt|Đã lưu tệp|So sánh khối mã và khay nhớ|Khay nhớ trống hoặc không đọc được|Giống hệt khay nhớ|+{a} / -{r}|Đóng|Hủy|Sao chép vùng chọn|Cắt|Chuyển toàn màn hình|Chuyển mã nguồn / xem trước|Chưa hỗ trợ rẽ nhánh tại đây|Không có thay đổi tệp trong lượt này|Toàn màn hình|Thoát toàn màn hình|Toàn chiều rộng|Chiều rộng gọn|Mở mục lục|Sao chép toàn bộ Markdown|Sao chép mã|Mở liên kết|Sao chép liên kết|Mở trong trình sửa|Xuất tệp .md|Đã xuất tệp Markdown|Lưu ảnh về máy|Đã sao chép ảnh|Đã điền vào khung chính; quay lại để xem|Tải lại xem trước|Hiển thị trong thư mục|Chạy / Mở bên ngoài|Mở trong trình duyệt tích hợp|Mở trong trình duyệt hệ thống|Sao chép đường dẫn tương đối|Nhắc đến trong chat (@)|Sao chép liên kết Markdown|Chọn tất cả|Đã cắt',
    en: 'Copy|Copy Markdown|Paste|Quote|Ask /btw|Open|Copy path|Reveal|Copy|Copied|Open side chat|Ask /btw on selection|Ask /btw about this turn|Quote & ask|Plan selection|View turn diff|Expand inline diff|Collapse inline diff|Open in Sidebar|Copy file path|Save code block|Diff with clipboard|Copy image|Open in lightbox|Fork conversation|Fork in place|Fork in worktree|Fork in new workspace|Export Markdown|Rename session|Pin session|Move to partition|Delete session|New session|Paste plain text|Clear composer|Close tab|Close other tabs|Close tabs to right|Open externally|Turn Diff|More actions|Draft in composer; send or clear first|Open a conversation first|Composer not found|User|Assistant|Exported Markdown|Clipboard write failed|Select at least 1 turn|Saved file|Code Block vs Clipboard Diff|Clipboard is empty or unreadable|Identical to clipboard|+{a} / -{r}|Close|Cancel|Copy selection|Cut|Toggle fullscreen|Toggle source / preview|Fork conversation is unavailable here|No file diffs in this turn|Fullscreen|Exit fullscreen|Full width|Comfortable width|Open outline|Copy full Markdown|Copy code|Open link|Copy link|Open in editor|Export as .md file|Exported Markdown file|Save image locally|Copied image|Inserted into main composer; switch back to view|Reload preview|Reveal in folder|Run / Open externally|Open in built-in browser|Open in system browser|Copy relative path|Mention in chat (@)|Copy Markdown link|Select all|Cut',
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
    if (/^vi(?:\b|-)|^vietnamese$|^tiếng việt$|^tieng viet$|^tieng-viet$/.test(s)) return 'vi';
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

  const api = { SUPPORTED_LOCALES, KEYS, DICT, normalizeLang, resolveLang, t };
  G.__agPrismContextMenuI18n = api;
  if (typeof window !== 'undefined' && window && window !== G) window.__agPrismContextMenuI18n = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
