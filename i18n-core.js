(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsI18nCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const LANG_OPTIONS = Object.freeze([
    { id: 'vi', label: 'Tiếng Việt', htmlLang: 'vi', intl: 'vi-VN' },
  ]);

  const SUPPORTED_LANG_IDS = Object.freeze(['vi', 'en']);
  const CJK_LANG_IDS = new Set();
  const LANG_META = Object.freeze({
    vi: LANG_OPTIONS[0],
    en: Object.freeze({ id: 'en', label: 'English', htmlLang: 'en', intl: 'en-US' }),
  });

  /**
   * Normalize UI language code to supported plugin locales (vi / en).
   */
  function normalizeLanguage(lang, fallback = 'en') {
    if (lang === true) return 'vi';
    if (lang === false) return 'en';
    const raw = typeof lang === 'string' ? lang.trim().toLowerCase().replace(/_/g, '-') : '';
    if (!raw) return fallback;
    const clean = raw.split(/[.@]/)[0];
    if (!clean) return fallback;
    if (
      clean === 'vi' ||
      clean.startsWith('vi-') ||
      clean === 'vietnamese' ||
      clean === 'tieng viet' ||
      clean === 'tieng-viet' ||
      clean === 'tiếng việt' ||
      clean === 'tiếng-việt'
    ) {
      return 'vi';
    }
    if (clean === 'en' || clean.startsWith('en-') || clean === 'english') return 'en';
    return fallback;
  }

  function intlLocale(lang) {
    const id = normalizeLanguage(lang);
    return LANG_META[id]?.intl || 'en-US';
  }

  function htmlLangAttr(lang) {
    const id = normalizeLanguage(lang);
    return LANG_META[id]?.htmlLang || 'en';
  }

  function isCjkLanguage(lang) {
    return CJK_LANG_IDS.has(normalizeLanguage(lang));
  }

  const DURATION_TOKEN = /(\d+)\s*(months?|mo|weeks?|w|days?|d|hours?|h|minutes?|mins?|m|seconds?|secs?|s|years?|y)\b/g;

  function formatDuration(text, units) {
    if (!text || !units) return null;
    DURATION_TOKEN.lastIndex = 0;
    const parts = [...String(text).matchAll(DURATION_TOKEN)];
    if (!parts.length) return null;
    const leftover = String(text)
      .replace(DURATION_TOKEN, '')
      .replace(/,|\band\b/gi, '')
      .trim();
    if (leftover) return null;
    if (parts.length === 1 && parts[0][2] === 'm' && units.singleMin) {
      return parts[0][1] + units.singleMin;
    }
    const sep = typeof units.joiner === 'string' ? units.joiner : '';
    return parts
      .map((p) => {
        const key = p[2].toLowerCase();
        const unit = units[key] || units[key.replace(/s$/, '')] || key;
        return p[1] + unit;
      })
      .join(sep);
  }

  /**
   * Global host DOM dictionary override is disabled (always returns null) to avoid conflicting
   * with host language packs or external localization layers and eliminate extra MutationObserver overhead.
   */
  function createDomTranslator() {
    return null;
  }

  return {
    SUPPORTED_LANG_IDS,
    LANG_OPTIONS,
    normalizeLanguage,
    intlLocale,
    htmlLangAttr,
    isCjkLanguage,
    formatDuration,
    createDomTranslator,
  };
});
