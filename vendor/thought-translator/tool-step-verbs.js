// AGY Prism Studio — Static Tool-Step Action Verbs & v2.35 Collapsible Body Resolver
// Pure browser module prepended before thought-client.js by Channel 5 (src/channels/builders-addons.cjs).
(function (root) {
  'use strict';
  const W = root || (typeof window !== 'undefined' ? window : globalThis);
  if (!W) return;

  // Exact standalone Antigravity tool-step action verb prefixes (0 API cost, 0ms replace, full undo tracking)
  const TOOL_STEP_VERB_KEYS = Object.freeze([
    'Analyzed',
    'Searched',
    'Ran',
    'Running',
    'Edited',
    'Viewed',
    'Explored',
    'Created',
    'Updated',
    'Deleted',
    'Listed',
    'Checked',
    'Read',
    'Killed',
    'Posted',
    'Waiting',
    'Asking',
  ]);

  const TOOL_STEP_VERB_LOCALES = Object.freeze({
    vi: "Đã phân tích|Đã tìm kiếm|Đã chạy|Đang chạy|Đã chỉnh sửa|Đã xem|Đã khám phá|Đã tạo|Đã cập nhật|Đã xóa|Đã liệt kê|Đã kiểm tra|Đã đọc|Đã ngắt|Đã đăng|Đang chờ|Đang hỏi",
  });

  const TOOL_STEP_VERB_MAP = Object.create(null);
  for (const lk of Object.keys(TOOL_STEP_VERB_LOCALES)) {
    const vals = TOOL_STEP_VERB_LOCALES[lk].split('|');
    const m = Object.create(null);
    for (let i = 0; i < TOOL_STEP_VERB_KEYS.length; i++) {
      m[TOOL_STEP_VERB_KEYS[i].toLowerCase()] = vals[i];
    }
    TOOL_STEP_VERB_MAP[lk] = m;
  }

  function normalizeVerbLang(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s || s === 'auto') return '';
    if (s === 'vi' || s.startsWith('vi-') || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';
    if (s === 'en' || s.startsWith('en-') || s === 'english') return 'en';
    return '';
  }

  function lookupStaticToolVerb(trimmed, targetLang) {
    if (!trimmed || trimmed.length < 3 || trimmed.length > 14 || /\s/.test(trimmed)) return null;
    const tl = normalizeVerbLang(targetLang);
    const map = tl ? TOOL_STEP_VERB_MAP[tl] : null;
    if (!map) return null;
    return map[trimmed.toLowerCase()] || null;
  }

  function ga(el, k) {
    return el && typeof el.getAttribute === 'function' ? el.getAttribute(k) : null;
  }

  function hasAttr(el, k) {
    if (!el) return false;
    return typeof el.hasAttribute === 'function' ? el.hasAttribute(k) : ga(el, k) !== null;
  }

  function nextSib(el) {
    return el ? el.nextElementSibling || null : null;
  }

  function parEl(el) {
    return el ? el.parentElement || null : null;
  }

  function isProseBoundaryEl(el) {
    if (!el || el.nodeType !== 1) return false;
    const tid = ga(el, 'data-testid') || '';
    if (tid === 'planner-response-text' || tid === 'user-message-bubble') return true;
    if (hasAttr(el, 'data-markdown-root')) return true;
    const cls = el.classList;
    if (cls && (cls.contains('prose') || cls.contains('markdown-body') || cls.contains('rendered-markdown'))) return true;
    return false;
  }

  function findToolCollapsibleBody(trig) {
    if (!trig) return null;
    const direct = nextSib(trig);
    if (direct && String(direct.tagName || '').toUpperCase() === 'DIV' && !isProseBoundaryEl(direct)) {
      return direct;
    }
    // Antigravity v2.35 may place [data-testid="step-plan-chip"] alongside worked-for-collapsible inside a flex header wrapper.
    let sib = direct ? nextSib(direct) : null;
    while (sib) {
      if (String(sib.tagName || '').toUpperCase() === 'DIV' && !isProseBoundaryEl(sib)) return sib;
      sib = nextSib(sib);
    }
    const parent = parEl(trig);
    if (parent && String(parent.tagName || '').toUpperCase() === 'DIV' && !isProseBoundaryEl(parent)) {
      const pNext = nextSib(parent);
      if (pNext && String(pNext.tagName || '').toUpperCase() === 'DIV' && !isProseBoundaryEl(pNext) && !hasAttr(pNext, 'data-step-index')) {
        return pNext;
      }
    }
    return null;
  }

  const api = Object.freeze({
    TOOL_STEP_VERB_KEYS,
    TOOL_STEP_VERB_LOCALES,
    TOOL_STEP_VERB_MAP,
    normalizeVerbLang,
    lookupStaticToolVerb,
    isProseBoundaryEl,
    findToolCollapsibleBody,
  });

  W.__agPrismToolStepVerbs = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
