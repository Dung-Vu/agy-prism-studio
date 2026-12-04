/**
 * AGY Prism Studio — Channel 4 Reverse English Restoration Rules (hostLocalization: 'off')
 * Zero-dependency UMD module exposing:
 *   - CommonJS: module.exports
 *   - Browser / Electron: globalThis.__agPrismHostI18nReversePatterns
 *
 * Guarantees:
 *   1. Preserves UMD export contract { REVERSE_EXACT_OVERRIDES, REVERSE_PATTERNS, REVERSE_CROSS_NODE_RULES, MODEL_PANEL_RULES }
 *   2. MODEL_PANEL_RULES allowlists English and Vietnamese static model panel chrome while protecting model names & effort labels
 */
(function (root, factory) {
  var api = factory();
  if (root) {
    root.__agPrismHostI18nReversePatterns = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var REVERSE_EXACT_OVERRIDES = Object.create(null);
  var REVERSE_PATTERNS = [];
  var REVERSE_CROSS_NODE_RULES = [];

  // Model panel chrome allowlist (static labels/badges/usage only; protects model names & effort; bounded safeRe prevents ReDoS)
  var MODEL_PANEL_MAX_LEN = 260;
  var MODEL_PANEL_RULES = {
    maxLen: MODEL_PANEL_MAX_LEN,
    scopedTestids: {
      'model-selector-panel': 1,
      'model-selector-list': 1,
      'model-selector-item': 1,
      'model-selector-orchestrator': 1,
      'orchestrator-picker-row': 1,
    },
    safeExact: {
      Model: 1,
      New: 1,
      'Leaving Soon': 1,
      Notice: 1,
      'View Usage': 1, 'View usage': 1, 'View Model Usage': 1, 'View Usage Details': 1,
      Usage: 1, 'Usage & Quota': 1,
      'Gemini Models': 1, 'Gemini models': 1,
      'Claude and GPT models': 1, 'Claude and GPT Models': 1,
      'Weekly limit': 1, 'Weekly Limit': 1,
      '5h limit': 1,
      'Loading token usage...': 1,
      'Resets in < 1m': 1, 'Resets in < 1m.': 1,
      'Offloads routine steps to a faster executor. Same quality, fewer tokens used.': 1,
      'Offloads routine steps to a faster executor. Same quality, fewer tokens used': 1,
      'For most deep reasoning and complex problems': 1,
      'For most deep reasoning and complex problems.': 1,
      'For your hardest, long-horizon tasks': 1,
      'For your hardest, long-horizon tasks.': 1,
      'For speed and efficiency in execution tasks': 1,
      'For speed and efficiency in execution tasks.': 1,
      'Mới': 1, 'Sắp ngừng hỗ trợ': 1, 'Thông báo': 1, 'Lưu ý': 1,
      'Xem mức sử dụng': 1, 'Xem sử dụng': 1, 'Xem mức sử dụng model': 1, 'Xem chi tiết sử dụng': 1,
      'Xem mức dùng': 1, 'Xem mức dùng model': 1, 'Xem chi tiết mức dùng': 1,
      'Mức sử dụng': 1, 'Sử dụng & Hạn mức': 1, 'Mức dùng': 1, 'Mức dùng & Quota': 1,
      'Các model Gemini': 1, 'Model Gemini': 1, 'Model Claude và GPT': 1, 'Các Model trong nhóm này': 1,
      'Giới hạn hằng tuần': 1, 'Giới hạn tuần': 1, 'Hạn mức tuần': 1, 'Giới hạn 5 giờ': 1, 'Giới hạn 5 giờ.': 1,
      'Đang tải mức sử dụng token...': 1, 'Đang tải mức dùng token...': 1,
      'Đặt lại sau < 1 phút': 1, 'Đặt lại sau < 1 phút.': 1,
      'Quota cho model này sắp hết.': 1, 'Quota cho model này đã hết.': 1,
      'Chuyển các bước thường ngày sang bộ thực thi nhanh hơn. Cùng chất lượng, tốn ít token hơn.': 1,
      'Chuyển các bước thường ngày sang bộ thực thi nhanh hơn. Cùng chất lượng, tốn ít token hơn': 1,
      'Chuyển các bước thường lệ sang trình thực thi nhanh hơn. Chất lượng giữ nguyên, tốn ít token hơn.': 1,
      'Chuyển các bước thường lệ sang trình thực thi nhanh hơn. Chất lượng giữ nguyên, tốn ít token hơn': 1,
      'Cho hầu hết tác vụ suy luận sâu và vấn đề phức tạp': 1, 'Cho hầu hết tác vụ suy luận sâu và vấn đề phức tạp.': 1,
      'Cho hầu hết tác vụ suy luận sâu và bài toán phức tạp': 1, 'Cho hầu hết tác vụ suy luận sâu và bài toán phức tạp.': 1,
      'Cho những tác vụ khó nhất và dài hạn của bạn': 1, 'Cho những tác vụ khó nhất và dài hạn của bạn.': 1,
      'Cho các tác vụ khó nhất, kéo dài nhiều bước': 1, 'Cho các tác vụ khó nhất, kéo dài nhiều bước.': 1,
      'Cho tốc độ và hiệu quả trong tác vụ thực thi': 1, 'Cho tốc độ và hiệu quả trong tác vụ thực thi.': 1,
    },
    safeRe: /^(?:\d{1,4}\s{0,2}[hdms]\s{1,2}(?:rate\s{1,2})?limit|\d{1,3}(?:\.\d{1,2})?%\s{1,2}left|resets?\b|use\s{1,2}[^\r\n]{1,80}?\s{1,2}for\s{1,2}better\s{1,2}quality\s{1,2}with\s{1,2}lower\s{1,2}quota\s{1,2}usage|the\s{1,2}original\s{1,2}[^\r\n]{1,80}?\s{1,2}model\s{1,2}for\s{1,2}advanced\s{1,2}workflows|[^\r\n]{1,80}?\s{1,2}that\s{1,2}may\s{1,2}offload\s{1,2}routine\s{1,2}steps\s{1,2}to\s{1,2}[^\r\n]{1,80}|[^\r\n]{1,120}?\s{1,2}will\s{1,2}be\s{1,2}removed\s{1,2}from\s{1,2}antigravity\s{1,2}on\s{1,2}[^\r\n]{1,60}|leaving\s{1,2}on\b|models\s{1,2}within\s{1,2}this\s{1,2}group|your\s{1,2}quota\s{1,2}for\s{1,2}this\s{1,2}model|giới\s{1,2}hạn\s{1,2}(?:\d{1,4}\s{0,2}(?:giờ|ngày|phút|giây)|tốc\s{1,2}độ\s{1,2}\d{1,4}\s{0,2}(?:giờ|ngày|phút|giây)|5\s{1,2}giờ|hằng\s{1,2}tuần)|hạn\s{1,2}mức\s{1,2}(?:5\s{1,2}giờ|tuần)|còn\s{1,2}\d{1,3}(?:\.\d{1,2})?%|đặt\s{1,2}lại\s{1,2}(?:sau\s{1,2}(?:<\s{0,2}1\s{1,2}phút|dưới\s{1,2}1\s{1,2}phút|\d{1,4}\s{0,2}(?:ngày|giờ|phút|giây)|vài\s{1,2}giây)|lúc)|sắp\s{1,2}đặt\s{1,2}lại|làm\s{1,2}mới\s{1,2}sau\b|sắp\s{1,2}làm\s{1,2}mới|dùng\s{1,2}[^\r\n]{1,80}?\s{1,2}để\s{1,2}(?:có|đạt)\s{1,2}chất\s{1,2}lượng\s{1,2}tốt\s{1,2}hơn|model\s{1,2}[^\r\n]{1,80}?\s{1,2}bản\s{1,2}gốc\s{1,2}cho\s{1,2}các\s{1,2}quy\s{1,2}trình\s{1,2}nâng\s{1,2}cao|[^\r\n]{1,80}?\s{1,2}có\s{1,2}thể\s{1,2}chuyển\s{1,2}các\s{1,2}bước\s{1,2}thường\s{1,2}lệ\s{1,2}sang\s{1,2}[^\r\n]{1,80}|(?:[^\r\n]{1,120}?\s{1,2}sẽ\s{1,2})?bị\s{1,2}gỡ\s{1,2}khỏi\s{1,2}antigravity|(?:sắp\s{1,2})?ngừng\s{1,2}hỗ\s{1,2}trợ|các\s{1,2}model\s{1,2}trong\s{1,2}nhóm\s{1,2}này|quota\s{1,2}(?:cho\s{1,2}model\s{1,2}này|(?:cơ\s{1,2}bản\s{1,2}của\s{1,2}gói|model)\s{1,2}sẽ\s{1,2}làm\s{1,2}mới\s{1,2}vào)|đã\s{1,2}(?:dùng\s{1,2}một\s{1,2}phần|chạm)\s{1,2}hạn\s{1,2}mức)/i,
    revZh: {},
    isSafeText: function (trimmed) {
      if (!trimmed || typeof trimmed !== 'string' || trimmed.length > MODEL_PANEL_MAX_LEN) return false;
      return Boolean(Object.prototype.hasOwnProperty.call(MODEL_PANEL_RULES.safeExact, trimmed) || MODEL_PANEL_RULES.safeRe.test(trimmed));
    },
    isScopedTid: function (tid) {
      return Boolean(tid && Object.prototype.hasOwnProperty.call(MODEL_PANEL_RULES.scopedTestids, tid));
    },
    resolveUnit: function (trimmed, isScoped, isOff, eng, fallbackFn) {
      if (isScoped && isOff && Object.prototype.hasOwnProperty.call(MODEL_PANEL_RULES.revZh, trimmed)) {
        return MODEL_PANEL_RULES.revZh[trimmed];
      }
      return fallbackFn(trimmed);
    },
    queueNode: function (list, n) {
      if (n && n.nodeType === 1 && list.indexOf(n) === -1 && list.length < 16) list.push(n);
    },
  };

  return {
    REVERSE_EXACT_OVERRIDES: REVERSE_EXACT_OVERRIDES,
    REVERSE_PATTERNS: REVERSE_PATTERNS,
    REVERSE_CROSS_NODE_RULES: REVERSE_CROSS_NODE_RULES,
    MODEL_PANEL_RULES: MODEL_PANEL_RULES,
  };
});
