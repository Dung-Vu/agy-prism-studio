(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsI18nCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const LANG_OPTIONS = Object.freeze([
    Object.freeze({ id: 'vi', label: 'Tiếng Việt', htmlLang: 'vi', intl: 'vi-VN' }),
    Object.freeze({ id: 'en', label: 'English', htmlLang: 'en', intl: 'en-US' }),
  ]);

  const SUPPORTED_LANG_IDS = Object.freeze(['vi', 'en']);
  const LANG_META = Object.freeze({
    vi: LANG_OPTIONS[0],
    en: LANG_OPTIONS[1],
  });

  /**
   * Normalize UI language code to supported plugin locales (vi / en).
   */
  function normalizeLanguage(lang, fallback) {
    if (lang === true) return 'vi';
    if (lang === false) return 'en';
    const emptyFallback = fallback !== undefined ? fallback : 'vi';
    const unknownFallback = fallback !== undefined ? fallback : 'en';
    const raw = typeof lang === 'string' ? lang.trim().toLowerCase().replace(/_/g, '-') : '';
    if (!raw) return emptyFallback;
    const clean = raw.split(/[.@]/)[0];
    if (!clean) return emptyFallback;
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
    return unknownFallback;
  }

  function intlLocale(lang) {
    const id = normalizeLanguage(lang);
    return LANG_META[id]?.intl || 'en-US';
  }

  function htmlLangAttr(lang) {
    const id = normalizeLanguage(lang);
    return LANG_META[id]?.htmlLang || 'en';
  }

  // Retained as 1-line stubs for legacy test/API compatibility (host DOM override & CJK disabled)
  const isCjkLanguage = () => false;
  const createDomTranslator = () => null;

  return {
    SUPPORTED_LANG_IDS,
    LANG_OPTIONS,
    normalizeLanguage,
    intlLocale,
    htmlLangAttr,
    isCjkLanguage,
    createDomTranslator,
  };
});
