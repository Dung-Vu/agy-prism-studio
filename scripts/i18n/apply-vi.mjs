import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyViAddons } from './apply-vi-addons.mjs';
import { applyViThoughtOmni } from './apply-vi-thought-omni.mjs';
import { applyViPicker } from './apply-vi-picker.mjs';
import { applyViNative } from './apply-vi-native.mjs';
import { applyViHost } from './apply-vi-host.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');
const VI_DIR = path.join(ROOT, 'i18n-work', 'vi');

function writeUtf8Lf(filePath, content) {
  const clean = String(content).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, clean, 'utf8');
}

function patchOnce(src, before, after, label) {
  if (src.includes(after)) return src;
  if (!src.includes(before)) throw new Error(`Anchor missing in ${label}: ${before.slice(0, 120)}`);
  return src.replace(before, after);
}

function loadAllTranslations() {
  const files = fs.readdirSync(VI_DIR).filter((f) => f.endsWith('.vi.json')).sort();
  const entries = new Map();
  for (const f of files) {
    const data = JSON.parse(fs.readFileSync(path.join(VI_DIR, f), 'utf8'));
    for (const [id, item] of Object.entries(data)) {
      if (entries.has(id)) throw new Error(`Duplicate translation id ${id} in ${f}`);
      entries.set(id, item);
    }
  }
  return { files, entries };
}

function applyCoreAndSettings(rootDir, getVi, writeUtf8LfFn) {
  // 1. Generate src/runtime/i18n-vi-locale.js (345 ui:* keys)
  const trSrc = fs.readFileSync(path.join(rootDir, 'src', 'runtime', 'i18n-tr-locale.js'), 'utf8');
  const uiKeys = [...trSrc.matchAll(/^\s{4}([A-Za-z0-9_]+):/gm)].map((m) => m[1]);
  const viLocLines = [
    '// Obsidian Prism — Vietnamese (vi) UI locale table for i18n-locales.js (index 9)',
    '// Extracted into src/runtime/ to keep legacy monolith i18n-locales.js within Law 2 size ratchet.',
    '(function (root, factory) {',
    '  const data = factory();',
    '  if (root) root.__agPrismI18nVi = data;',
    "  if (typeof window !== 'undefined' && window && window !== root) window.__agPrismI18nVi = data;",
    "  if (typeof module === 'object' && module.exports) module.exports = data;",
    "})(typeof globalThis !== 'undefined' ? globalThis : window, function () {",
    "  'use strict';",
    '  return Object.freeze({',
    ...uiKeys.map((k) => `    ${k}: ${JSON.stringify(getVi(`ui:${k}`))},`),
    '  });',
    '});',
    '',
  ];
  writeUtf8LfFn(path.join(rootDir, 'src', 'runtime', 'i18n-vi-locale.js'), viLocLines.join('\n'));

  // 2. i18n-core.js
  const corePath = path.join(rootDir, 'i18n-core.js');
  let core = fs.readFileSync(corePath, 'utf8');
  core = patchOnce(
    core,
    "    { id: 'tr', label: 'Türkçe', htmlLang: 'tr', intl: 'tr-TR' },\n  ]);",
    "    { id: 'tr', label: 'Türkçe', htmlLang: 'tr', intl: 'tr-TR' },\n    { id: 'vi', label: 'Tiếng Việt', htmlLang: 'vi', intl: 'vi-VN' },\n  ]);",
    'i18n-core LANG_OPTIONS'
  );
  core = patchOnce(
    core,
    "if (clean === 'tr' || clean.startsWith('tr-') || clean === 'turkish' || clean === 'türkçe' || clean === 'turkce') return 'tr';",
    "if (clean === 'tr' || clean.startsWith('tr-') || clean === 'turkish' || clean === 'türkçe' || clean === 'turkce') return 'tr';\n    if (clean === 'vi' || clean.startsWith('vi-') || clean === 'vietnamese' || clean === 'tieng viet' || clean === 'tieng-viet' || clean === 'tiếng việt' || clean === 'tiếng-việt') return 'vi';",
    'i18n-core normalizeLanguage'
  );
  writeUtf8LfFn(corePath, core);

  // 3. i18n-locales.js
  const locPath = path.join(rootDir, 'i18n-locales.js');
  let loc = fs.readFileSync(locPath, 'utf8');
  loc = patchOnce(
    loc,
    "const LANG_IDS = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr'];",
    "const LANG_IDS = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr', 'vi'];",
    'i18n-locales LANG_IDS'
  );
  loc = patchOnce(
    loc,
    "const LANG_INDEX = { 'zh-CN': 0, 'zh-TW': 1, en: 2, ja: 3, ko: 4, es: 5, fr: 6, de: 7, tr: 8 };",
    "const LANG_INDEX = { 'zh-CN': 0, 'zh-TW': 1, en: 2, ja: 3, ko: 4, es: 5, fr: 6, de: 7, tr: 8, vi: 9 };",
    'i18n-locales LANG_INDEX'
  );
  loc = patchOnce(
    loc,
    "if (c === 'tr' || c.startsWith('tr-') || c === 'turkish' || c === 'türkçe' || c === 'turkce') return 'tr';",
    "if (c === 'tr' || c.startsWith('tr-') || c === 'turkish' || c === 'türkçe' || c === 'turkce') return 'tr';\n    if (c === 'vi' || c.startsWith('vi-') || c === 'vietnamese' || c === 'tieng viet' || c === 'tieng-viet' || c === 'tiếng việt' || c === 'tiếng-việt') return 'vi';",
    'i18n-locales resolveLangId'
  );
  loc = patchOnce(
    loc,
    "  for (const _k in UI_TABLE) {\n    if (UI_TABLE[_k].length === 8) UI_TABLE[_k].push((_trPack && _trPack[_k]) || UI_TABLE[_k][2]);\n  }",
    "  const _viPack =\n    (typeof globalThis !== 'undefined' && globalThis.__agPrismI18nVi) ||\n    (typeof window !== 'undefined' && window.__agPrismI18nVi) ||\n    (typeof require === 'function' ? (() => { try { return require('./src/runtime/i18n-vi-locale.js'); } catch { return null; } })() : null);\n  for (const _k in UI_TABLE) {\n    if (UI_TABLE[_k].length === 8) UI_TABLE[_k].push((_trPack && _trPack[_k]) || UI_TABLE[_k][2]);\n    if (UI_TABLE[_k].length === 9) UI_TABLE[_k].push((_viPack && _viPack[_k]) || UI_TABLE[_k][2]);\n  }",
    'i18n-locales _viPack attach'
  );
  const swarmViTpl = getVi('ui-fn:swarmSplitSub').replace('{m}', '${m}').replace('{s}', '${s}');
  const moreViTpl = getVi('ui-fn:showMoreN').replace('{n}', '${n}');
  loc = patchOnce(
    loc,
    "lang === 'tr' ? `Ana ${m}% · Swarm ${s}%` : `Main ${m}% · Swarm ${s}%`;",
    `lang === 'tr' ? \`Ana \${m}% · Swarm \${s}%\` : lang === 'vi' ? \`${swarmViTpl}\` : \`Main \${m}% · Swarm \${s}%\`;`,
    'i18n-locales swarmSplitSub'
  );
  loc = patchOnce(
    loc,
    "lang === 'tr' ? `${n} tane daha göster` : `Show ${n} more`;",
    `lang === 'tr' ? \`\${n} tane daha göster\` : lang === 'vi' ? \`${moreViTpl}\` : \`Show \${n} more\`;`,
    'i18n-locales showMoreN'
  );
  writeUtf8LfFn(locPath, loc);

  // 4. src/runtime/i18n-ext-beta4.js (36 ui-ext:* keys)
  const extPath = path.join(rootDir, 'src', 'runtime', 'i18n-ext-beta4.js');
  let ext = fs.readFileSync(extPath, 'utf8');
  ext = patchOnce(
    ext,
    "const LOCALES = Object.freeze(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr']);",
    "const LOCALES = Object.freeze(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr', 'vi']);",
    'i18n-ext-beta4 LOCALES'
  );
  ext = ext.replace(/(const TABLE = Object\.freeze\(\{)([\s\S]*?)(\n  \}\);)/, (_m, p1, body, p3) => {
    const updatedBody = body.replace(/^(\s+([A-Za-z0-9_]+):\s*\[)([\s\S]*?)(\n\s+\],)/gm, (blk, b1, k, items, b3) => {
      const viStr = getVi(`ui-ext:${k}`);
      const lines = items.split('\n').filter((l) => l.trim().length > 0);
      if (lines.length === 10) lines[9] = `      ${JSON.stringify(viStr)},`;
      else if (lines.length === 9) lines.push(`      ${JSON.stringify(viStr)},`);
      else throw new Error(`Unexpected column count (${lines.length}) for ui-ext:${k}`);
      return `${b1}\n${lines.join('\n')}${b3}`;
    });
    return `${p1}${updatedBody}${p3}`;
  });
  ext = patchOnce(
    ext,
    "if (raw === 'tr' || raw.startsWith('tr-') || raw === 'turkish' || raw === 'türkçe' || raw === 'turkce') return 'tr';",
    "if (raw === 'tr' || raw.startsWith('tr-') || raw === 'turkish' || raw === 'türkçe' || raw === 'turkce') return 'tr';\n    if (raw === 'vi' || raw.startsWith('vi-') || raw === 'vietnamese' || raw === 'tieng viet' || raw === 'tieng-viet' || raw === 'tiếng việt' || raw === 'tiếng-việt') return 'vi';",
    'i18n-ext-beta4 normalizeLocale'
  );
  writeUtf8LfFn(extPath, ext);

  // 5. src/runtime/settings-ext-beta4.js (4 ui-ext-fb:* keys)
  const sePath = path.join(rootDir, 'src', 'runtime', 'settings-ext-beta4.js');
  let se = fs.readFileSync(sePath, 'utf8');
  const fbObj = {
    fontLocalUnsupportedShort: getVi('ui-ext-fb:fontLocalUnsupportedShort'),
    fontLocalLoadedShort: getVi('ui-ext-fb:fontLocalLoadedShort'),
    chatFontCustomPlaceholderShort: getVi('ui-ext-fb:chatFontCustomPlaceholderShort'),
    codeFontCustomPlaceholderShort: getVi('ui-ext-fb:codeFontCustomPlaceholderShort'),
  };
  se = patchOnce(
    se,
    "const extUi = getExtStrings(lang, rawCtx && rawCtx.ui);",
    `const extUi = getExtStrings(lang, rawCtx && rawCtx.ui);\n    const isViUi = /^vi(?:\\b|-)|^vietnamese$|^tieng[- ]viet$|^tiếng[- ]việt$/i.test(String(lang || '').trim());`,
    'settings-ext-beta4 isViUi'
  );
  se = patchOnce(
    se,
    "hint.textContent = s.fontLocalUnsupported || 'Local font enumeration is unavailable here';",
    `hint.textContent = s.fontLocalUnsupported || (box.__extIsVi ? ${JSON.stringify(fbObj.fontLocalUnsupportedShort)} : 'Local font enumeration is unavailable here');`,
    'settings-ext-beta4 fb1'
  );
  se = patchOnce(
    se,
    "hint.textContent = String(s.fontLocalLoaded || 'Loaded {n} local fonts').replace('{n}', String(res.families.length));",
    `hint.textContent = String(s.fontLocalLoaded || (box.__extIsVi ? ${JSON.stringify(fbObj.fontLocalLoadedShort)} : 'Loaded {n} local fonts')).replace('{n}', String(res.families.length));`,
    'settings-ext-beta4 fb2'
  );
  se = patchOnce(
    se,
    "cUi.box.__extStrings = extUi;",
    "cUi.box.__extStrings = extUi;\n          cUi.box.__extIsVi = isViUi;",
    'settings-ext-beta4 cUi chat __extIsVi'
  );
  se = patchOnce(
    se,
    "sa(cUi.inp, 'placeholder', extUi.chatFontCustomPlaceholder || 'Font family names, comma-separated');",
    `sa(cUi.inp, 'placeholder', extUi.chatFontCustomPlaceholder || (isViUi ? ${JSON.stringify(fbObj.chatFontCustomPlaceholderShort)} : 'Font family names, comma-separated'));`,
    'settings-ext-beta4 fb3'
  );
  // 2nd occurrence of cUi.box.__extStrings (for code custom box)
  const firstIdx = se.indexOf("cUi.box.__extStrings = extUi;");
  const secondIdx = se.indexOf("cUi.box.__extStrings = extUi;", firstIdx + 10);
  if (secondIdx !== -1 && !se.slice(secondIdx, secondIdx + 120).includes('cUi.box.__extIsVi')) {
    se = se.slice(0, secondIdx) + "cUi.box.__extStrings = extUi;\n          cUi.box.__extIsVi = isViUi;" + se.slice(secondIdx + "cUi.box.__extStrings = extUi;".length);
  }
  se = patchOnce(
    se,
    "sa(cUi.inp, 'placeholder', extUi.codeFontCustomPlaceholder || 'Monospace font families, comma-separated');",
    `sa(cUi.inp, 'placeholder', extUi.codeFontCustomPlaceholder || (isViUi ? ${JSON.stringify(fbObj.codeFontCustomPlaceholderShort)} : 'Monospace font families, comma-separated'));`,
    'settings-ext-beta4 fb4'
  );
  writeUtf8LfFn(sePath, se);

  // 6. settings-panel.js (11 settings-wb:* + settings:targetTitleAppearance)
  const spPath = path.join(rootDir, 'settings-panel.js');
  let sp = fs.readFileSync(spPath, 'utf8');
  sp = patchOnce(
    sp,
    "language: mkSp(['auto', 'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr'], 'auto',",
    "language: mkSp(['auto', 'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr', 'vi'], 'auto',",
    'settings-panel schema language'
  );
  sp = patchOnce(
    sp,
    "const low = String(nav).toLowerCase().replace(/_/g, '-'), m = /^(ja|ko|es|fr|de)\\b/.exec(low);",
    "const low = String(nav).toLowerCase().replace(/_/g, '-'), m = /^(ja|ko|es|fr|de|tr|vi)\\b/.exec(low);",
    'settings-panel sanitizeKeyVal'
  );
  const wbKeys = ['summary', 'oldMainBtn', 'oldMainConfirmDesc', 'oldMainConfirmBtn', 'oldMainReadyTpl', 'refreshBtn', 'loading', 'batchSelectLabel', 'restoreSelectedDescTpl', 'restoreScriptBtn', 'restoreScriptReadyTpl'];
  const wbLines = ['    vi: Object.freeze({'];
  for (const k of wbKeys) wbLines.push(`      ${k}: ${JSON.stringify(getVi(`settings-wb:${k}`))},`);
  wbLines.push('    }),');
  sp = patchOnce(
    sp,
    "      restoreScriptReadyTpl: 'Geri yükleme betiği hazır ({0}). Antigravity’yi kapatıp çalıştırın: {1}',\n    }),\n  });",
    `      restoreScriptReadyTpl: 'Geri yükleme betiği hazır ({0}). Antigravity’yi kapatıp çalıştırın: {1}',\n    }),\n${wbLines.join('\n')}\n  });`,
    'settings-panel STORAGE_WB_UI'
  );
  sp = patchOnce(
    sp,
    "if (s === 'tr' || s.startsWith('tr-') || s === 'turkish' || s === 'türkçe' || s === 'turkce') return STORAGE_WB_UI.tr;",
    "if (s === 'tr' || s.startsWith('tr-') || s === 'turkish' || s === 'türkçe' || s === 'turkce') return STORAGE_WB_UI.tr;\n    if (s === 'vi' || s.startsWith('vi-') || s === 'vietnamese' || s === 'tieng viet' || s === 'tieng-viet' || s === 'tiếng việt') return STORAGE_WB_UI.vi;",
    'settings-panel getStorageWbUi'
  );
  sp = patchOnce(
    sp,
    "const targetTitles = ['Appearance', '外观', '外觀', '外観', '외관', '모양', 'Apariencia', 'Apparence', 'Darstellung', 'Erscheinungsbild', 'Görünüm'];",
    `const targetTitles = ['Appearance', '外观', '外觀', '外観', '외관', '모양', 'Apariencia', 'Apparence', 'Darstellung', 'Erscheinungsbild', 'Görünüm', ${JSON.stringify(getVi('settings:targetTitleAppearance'))}];`,
    'settings-panel targetTitles'
  );
  sp = patchOnce(
    sp,
    "const hiDisabledNow = hiModeNow === 'off' || (hiModeNow === 'auto' && l !== 'zh-CN');",
    "const hiDisabledNow = hiModeNow === 'off' || (hiModeNow === 'auto' && l !== 'zh-CN' && l !== 'tr' && l !== 'vi');",
    'settings-panel hiDisabledNow'
  );
  sp = patchOnce(
    sp,
    "              { id: 'tr', label: 'Türkçe' },\n            ]",
    "              { id: 'tr', label: 'Türkçe' },\n              { id: 'vi', label: 'Tiếng Việt' },\n            ]",
    'settings-panel fallback LANG_OPTIONS'
  );
  writeUtf8LfFn(spPath, sp);
}

function applyChannelsAndConfig(rootDir, writeUtf8LfFn) {
  // src/config/schema.cjs
  const schPath = path.join(rootDir, 'src', 'config', 'schema.cjs');
  let sch = fs.readFileSync(schPath, 'utf8');
  sch = patchOnce(
    sch,
    "const CANONICAL_LANG_VALUES = Object.freeze(['auto', 'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr']);",
    "const CANONICAL_LANG_VALUES = Object.freeze(['auto', 'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr', 'vi']);",
    'schema CANONICAL_LANG_VALUES'
  );
  writeUtf8LfFn(schPath, sch);

  // src/compiler/ch1-templates.cjs
  const ch1Path = path.join(rootDir, 'src', 'compiler', 'ch1-templates.cjs');
  let ch1 = fs.readFileSync(ch1Path, 'utf8');
  ch1 = patchOnce(
    ch1,
    "if (raw === 'tr' || raw.startsWith('tr-') || raw === 'turkish' || raw === 'türkçe' || raw === 'turkce') return 'tr';",
    "if (raw === 'tr' || raw.startsWith('tr-') || raw === 'turkish' || raw === 'türkçe' || raw === 'turkce') return 'tr';\n  if (raw === 'vi' || raw.startsWith('vi-') || raw === 'vietnamese' || raw === 'tieng viet' || raw === 'tieng-viet' || raw === 'tiếng việt') return 'vi';",
    'ch1-templates normalizeLangIdNode'
  );
  ch1 = patchOnce(
    ch1,
    "else if ((l && l !== 'zh-CN' && l !== 'tr' && l !== 'auto') || ((!l || l === 'auto') && navL && !/^(?:zh(?:$|-(?:cn|hans|sg)(?:-|$))|tr(?:$|-))/i.test(navL))) hi?.destroy?.();",
    "else if ((l && l !== 'zh-CN' && l !== 'tr' && l !== 'vi' && l !== 'auto') || ((!l || l === 'auto') && navL && !/^(?:zh(?:$|-(?:cn|hans|sg)(?:-|$))|tr(?:$|-)|vi(?:$|-))/i.test(navL))) hi?.destroy?.();",
    'ch1-templates hostLocalization check'
  );
  writeUtf8LfFn(ch1Path, ch1);

  // src/channels/registry.cjs
  const regPath = path.join(rootDir, 'src', 'channels', 'registry.cjs');
  let reg = fs.readFileSync(regPath, 'utf8');
  reg = patchOnce(
    reg,
    "files: ['vendor/host-i18n/reverse-patterns.js', 'vendor/host-i18n/host-i18n-runtime.js', 'vendor/host-i18n/zh-CN.json', 'vendor/host-i18n/tr.json'],",
    "files: ['vendor/host-i18n/reverse-patterns.js', 'vendor/host-i18n/host-i18n-runtime.js', 'vendor/host-i18n/zh-CN.json', 'vendor/host-i18n/tr.json', 'vendor/host-i18n/vi.json'],",
    'registry hostI18n.files'
  );
  reg = patchOnce(
    reg,
    "files: ['vendor/host-i18n/swarm-i18n-runtime.js', 'vendor/host-i18n/swarm-zh-CN.json', 'vendor/host-i18n/swarm-tr.json'],",
    "files: ['vendor/host-i18n/swarm-i18n-runtime.js', 'vendor/host-i18n/swarm-zh-CN.json', 'vendor/host-i18n/swarm-tr.json', 'vendor/host-i18n/swarm-vi.json'],",
    'registry swarmI18n.files'
  );
  reg = patchOnce(
    reg,
    "'src/runtime/i18n-tr-locale.js', 'i18n-locales.js',",
    "'src/runtime/i18n-tr-locale.js', 'src/runtime/i18n-vi-locale.js', 'i18n-locales.js',",
    'registry settings.files'
  );
  writeUtf8LfFn(regPath, reg);

  // src/channels/builders-i18n.cjs
  const biPath = path.join(rootDir, 'src', 'channels', 'builders-i18n.cjs');
  let bi = fs.readFileSync(biPath, 'utf8');
  bi = patchOnce(
    bi,
    "    return effective === 'tr' || effective.startsWith('tr-') || effective === 'turkish' || effective === 'türkçe' || effective === 'turkce'\n      ? 'tr'\n      : 'zh-CN';",
    "    if (effective === 'tr' || effective.startsWith('tr-') || effective === 'turkish' || effective === 'türkçe' || effective === 'turkce') return 'tr';\n    if (effective === 'vi' || effective.startsWith('vi-') || effective === 'vietnamese' || effective === 'tieng viet' || effective === 'tieng-viet' || effective === 'tiếng việt') return 'vi';\n    return 'zh-CN';",
    'builders-i18n resolveHostI18nLocale'
  );
  bi = patchOnce(
    bi,
    "return path.join(rootDir, 'vendor', 'host-i18n', effective === 'tr' ? 'tr.json' : 'zh-CN.json');",
    "return path.join(rootDir, 'vendor', 'host-i18n', effective === 'tr' ? 'tr.json' : effective === 'vi' ? 'vi.json' : 'zh-CN.json');",
    'builders-i18n getHostI18nDictionaryPath'
  );
  bi = patchOnce(
    bi,
    "return path.join(rootDir, 'vendor', 'host-i18n', effective === 'tr' ? 'swarm-tr.json' : 'swarm-zh-CN.json');",
    "return path.join(rootDir, 'vendor', 'host-i18n', effective === 'tr' ? 'swarm-tr.json' : effective === 'vi' ? 'swarm-vi.json' : 'swarm-zh-CN.json');",
    'builders-i18n getSwarmI18nDictionaryPath'
  );
  bi = patchOnce(
    bi,
    "    if (effective === 'tr') {\n      if (mode === 'off') return false;\n      return fs.existsSync(path.join(rootDir, 'vendor', 'host-i18n', 'tr.json'));\n    }",
    "    if (effective === 'tr' || effective === 'vi') {\n      if (mode === 'off') return false;\n      return fs.existsSync(path.join(rootDir, 'vendor', 'host-i18n', `${effective}.json`));\n    }",
    'builders-i18n shouldEnableHostI18n'
  );
  bi = patchOnce(
    bi,
    "effectiveLang === 'tr' || Buffer.byteLength(plainJson, 'utf8') > DICT_COMPRESS_THRESHOLD_BYTES",
    "effectiveLang === 'tr' || effectiveLang === 'vi' || Buffer.byteLength(plainJson, 'utf8') > DICT_COMPRESS_THRESHOLD_BYTES",
    'builders-i18n compress check'
  );
  bi = patchOnce(
    bi,
    "const localeOption = effectiveHostLang === 'tr' ? 'locale: \"tr\",' : '';",
    "const localeOption = effectiveHostLang === 'tr' || effectiveHostLang === 'vi' ? `locale: ${JSON.stringify(effectiveHostLang)},` : '';",
    'builders-i18n localeOption'
  );
  bi = patchOnce(
    bi,
    "if (${effectiveLangJson} === 'tr') {\n            if (liveLang && liveLang !== 'tr' && liveLang !== 'auto') {",
    "if (${effectiveLangJson} === 'tr' || ${effectiveLangJson} === 'vi') {\n            if (liveLang && liveLang !== ${effectiveLangJson} && liveLang !== 'auto') {",
    'builders-i18n liveCfg'
  );
  writeUtf8LfFn(biPath, bi);

  // src/channels/builders-core.cjs & builders-studio.cjs & builders-addons.cjs
  const bcPath = path.join(rootDir, 'src', 'channels', 'builders-core.cjs');
  let bc = fs.readFileSync(bcPath, 'utf8');
  bc = patchOnce(bc, "const SIDEBAR_LOCALES_9 = new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr']);", "const SIDEBAR_LOCALES_9 = new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr', 'vi']);", 'builders-core SIDEBAR_LOCALES_9');
  bc = patchOnce(bc, "if (lo.startsWith('tr') || lo === 'turkish' || lo === 'türkçe') return 'tr';", "if (lo.startsWith('tr') || lo === 'turkish' || lo === 'türkçe') return 'tr';\n  if (lo.startsWith('vi') || lo === 'vietnamese' || lo === 'tieng viet' || lo === 'tieng-viet' || lo === 'tiếng việt') return 'vi';", 'builders-core normalizeSidebarLocale9');
  writeUtf8LfFn(bcPath, bc);

  const bsPath = path.join(rootDir, 'src', 'channels', 'builders-studio.cjs');
  let bs = fs.readFileSync(bsPath, 'utf8');
  bs = patchOnce(bs, "if (/^tr(?:$|-)/.test(eff) || eff === 'turkish' || eff === 'türkçe' || eff === 'turkce') return 'tr';", "if (/^tr(?:$|-)/.test(eff) || eff === 'turkish' || eff === 'türkçe' || eff === 'turkce') return 'tr';\n  if (/^vi(?:$|-)/.test(eff) || eff === 'vietnamese' || eff === 'tieng viet' || eff === 'tieng-viet' || eff === 'tiếng việt') return 'vi';", 'builders-studio normalizeChannelLocale9');
  writeUtf8LfFn(bsPath, bs);

  const baPath = path.join(rootDir, 'src', 'channels', 'builders-addons.cjs');
  let ba = fs.readFileSync(baPath, 'utf8');
  ba = patchOnce(
    ba,
    "const locTrPath = path.join(rootDir, 'src', 'runtime', 'i18n-tr-locale.js');",
    "const locTrPath = path.join(rootDir, 'src', 'runtime', 'i18n-tr-locale.js');\n    const locViPath = path.join(rootDir, 'src', 'runtime', 'i18n-vi-locale.js');",
    'builders-addons locViPath'
  );
  ba = patchOnce(ba, "const hasLocTr = fs.existsSync(locTrPath);", "const hasLocTr = fs.existsSync(locTrPath);\n    const hasLocVi = fs.existsSync(locViPath);", 'builders-addons hasLocVi');
  ba = patchOnce(ba, "const sig = `${hasLocTr ? getFileSig(locTrPath) : '0'}|", "const sig = `${hasLocTr ? getFileSig(locTrPath) : '0'}|${hasLocVi ? getFileSig(locViPath) : '0'}|", 'builders-addons sig');
  ba = patchOnce(
    ba,
    "if (hasLocTr) fileEntries.push({ rel: 'src/runtime/i18n-tr-locale.js', fullPath: locTrPath });",
    "if (hasLocTr) fileEntries.push({ rel: 'src/runtime/i18n-tr-locale.js', fullPath: locTrPath });\n    if (hasLocVi) fileEntries.push({ rel: 'src/runtime/i18n-vi-locale.js', fullPath: locViPath });",
    'builders-addons fileEntries'
  );
  ba = patchOnce(
    ba,
    "          parts.push(`globalThis.__agPrismI18nTr=JSON.parse(${packedTr});if(typeof window!==\"undefined\")window.__agPrismI18nTr=globalThis.__agPrismI18nTr`);\n        }",
    "          parts.push(`globalThis.__agPrismI18nTr=JSON.parse(${packedTr});if(typeof window!==\"undefined\")window.__agPrismI18nTr=globalThis.__agPrismI18nTr`);\n        }\n        if (hasLocVi) {\n          try { delete require.cache[require.resolve(locViPath)]; } catch {}\n          const viData = require(locViPath);\n          const viJson = JSON.stringify(viData).replace(/\\u2028/g, '\\\\u2028').replace(/\\u2029/g, '\\\\u2029');\n          const packedVi = packTextJsExpr(viJson, 5600);\n          parts.push(`globalThis.__agPrismI18nVi=JSON.parse(${packedVi});if(typeof window!==\"undefined\")window.__agPrismI18nVi=globalThis.__agPrismI18nVi`);\n        }",
    'builders-addons pack viData'
  );
  ba = patchOnce(
    ba,
    "const L=['zh-CN','zh-TW','en','ja','ko','es','fr','de','tr'],I=Object.fromEntries(L.map((l,i)=>[l,i])),T=JSON.parse(${packedExt}),n=l=>{const r=typeof l==='string'?l.trim().toLowerCase().replace(/_/g,'-'):'';if(!r||r==='auto')return'en';if(r==='zh-tw'||r==='zh-hk'||r==='zh-mo'||r==='zh-hant'||r.startsWith('zh-hant-'))return'zh-TW';if(r==='zh'||r==='zh-cn'||r==='zh-hans'||r.startsWith('zh-')||r==='yue'||r.startsWith('yue-'))return'zh-CN';if(r==='tr'||r.startsWith('tr-')||r==='turkish'||r==='t\\\\u00fcrk\\\\u00e7e'||r==='turkce')return'tr';",
    "const L=['zh-CN','zh-TW','en','ja','ko','es','fr','de','tr','vi'],I=Object.fromEntries(L.map((l,i)=>[l,i])),T=JSON.parse(${packedExt}),n=l=>{const r=typeof l==='string'?l.trim().toLowerCase().replace(/_/g,'-'):'';if(!r||r==='auto')return'en';if(r==='zh-tw'||r==='zh-hk'||r==='zh-mo'||r==='zh-hant'||r.startsWith('zh-hant-'))return'zh-TW';if(r==='zh'||r==='zh-cn'||r==='zh-hans'||r.startsWith('zh-')||r==='yue'||r.startsWith('yue-'))return'zh-CN';if(r==='tr'||r.startsWith('tr-')||r==='turkish'||r==='t\\\\u00fcrk\\\\u00e7e'||r==='turkce')return'tr';if(r==='vi'||r.startsWith('vi-')||r==='vietnamese'||r==='tieng viet'||r==='tieng-viet'||r==='ti\\\\u1ebfng vi\\\\u1ec7t'||r==='ti\\\\u1ebfng-vi\\\\u1ec7t')return'vi';",
    'builders-addons inline extBeta4'
  );
  writeUtf8LfFn(baPath, ba);
}

export function main() {
  const { files, entries } = loadAllTranslations();
  const consumed = new Set();

  const getVi = (id) => {
    if (!entries.has(id)) throw new Error(`Missing translation entry: ${id}`);
    consumed.add(id);
    return entries.get(id).vi;
  };
  const getEntriesByPrefix = (prefix) => {
    const out = [];
    for (const [id, item] of entries.entries()) {
      if (id.startsWith(prefix)) {
        consumed.add(id);
        out.push([id, item]);
      }
    }
    return out;
  };

  const ctx = { rootDir: ROOT, getVi, writeUtf8Lf, getEntriesByPrefix };
  applyCoreAndSettings(ROOT, getVi, writeUtf8Lf);
  applyChannelsAndConfig(ROOT, writeUtf8Lf);
  applyViAddons(ctx);
  applyViThoughtOmni(ctx);
  applyViPicker(ctx);
  applyViNative(ctx);
  const hostCounts = applyViHost(ctx);

  const missing = [...entries.keys()].filter((id) => !consumed.has(id));
  const extra = [...consumed].filter((id) => !entries.has(id));
  console.log(JSON.stringify({
    jsonFiles: files.length,
    totalEntries: entries.size,
    consumedEntries: consumed.size,
    missing: missing.length,
    extra: extra.length,
    hostCounts,
    missingSample: missing.slice(0, 20),
    extraSample: extra.slice(0, 20),
  }, null, 2));
  if (missing.length > 0 || extra.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
