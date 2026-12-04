import fs from 'node:fs';
import path from 'node:path';
import { patchOnce, normViCheck } from './apply-vi-utils.mjs';

function applyUiRuntimeAndUsage(rootDir, getVi, writeUtf8Lf, getEntriesByPrefix) {
  const uiRtPath = path.join(rootDir, 'ui-runtime.js');
  let uiRt = fs.readFileSync(uiRtPath, 'utf8');
  const swFmtVi = getVi('runtime:swarmSplitSub').replace('{m}', '{0}').replace('{s}', '{1}');
  const moreFmtVi = getVi('runtime:showMoreN').replace('{n}', '{0}');
  uiRt = patchOnce(
    uiRt,
    "tr: 'Ana {0}% · Swarm {1}%' };",
    `tr: 'Ana {0}% · Swarm {1}%', vi: ${JSON.stringify(swFmtVi)} };`,
    'ui-runtime LITE_SWARM_FMT'
  );
  uiRt = patchOnce(
    uiRt,
    "tr: '{0} tane daha göster' };",
    `tr: '{0} tane daha göster', vi: ${JSON.stringify(moreFmtVi)} };`,
    'ui-runtime LITE_MORE_FMT'
  );
  uiRt = patchOnce(
    uiRt,
    "return low.match(/^(en|ja|ko|es|fr|de)(?:-|$)/)?.[1] || 'en';",
    "return low.match(/^(en|ja|ko|es|fr|de|tr|vi)(?:-|$)/)?.[1] || (low === 'vietnamese' || low === 'tieng-viet' || low === 'tieng viet' || low === 'tiếng việt' || low === 'tiếng-việt' ? 'vi' : low === 'turkish' || low === 'türkçe' || low === 'turkce' ? 'tr' : 'en');",
    'ui-runtime getLang'
  );
  uiRt = patchOnce(
    uiRt,
    'isComposerRestyleEnabled: isCompOn, isZh, getLastPointerPos:',
    'isComposerRestyleEnabled: isCompOn, isZh, getLang, getLastPointerPos:',
    'ui-runtime modelGlyphCtl getLang'
  );
  uiRt = patchOnce(
    uiRt,
    "if (hiMode === 'auto' && curLang !== 'zh-CN' && curLang !== 'tr')",
    "if (hiMode === 'auto' && curLang !== 'zh-CN' && curLang !== 'tr' && curLang !== 'vi')",
    'ui-runtime hostI18n curLang'
  );
  writeUtf8Lf(uiRtPath, uiRt);

  const ucPath = path.join(rootDir, 'usage-core.js');
  let uc = fs.readFileSync(ucPath, 'utf8');
  uc = patchOnce(
    uc,
    "const L8 = 'zh-CN,zh-TW,en,ja,ko,es,fr,de,tr'.split(',');",
    "const L8 = 'zh-CN,zh-TW,en,ja,ko,es,fr,de,tr,vi'.split(',');",
    'usage-core L8'
  );
  uc = patchOnce(
    uc,
    "lo.match(/^(en|ja|ko|es|fr|de|tr)(?:$|[-_])/)?.[1] || 'en';",
    "lo.match(/^(en|ja|ko|es|fr|de|tr|vi)(?:$|[-_])/)?.[1] || (/^(?:vietnamese|tieng[- ]viet|tiếng[- ]việt)$/.test(lo) ? 'vi' : 'en');",
    'usage-core resolveLang'
  );
  const rAll = getVi('usage:homeRange:all'), r30 = getVi('usage:homeRange:30d'), r7 = getVi('usage:homeRange:7d');
  uc = patchOnce(
    uc,
    "const HOME_RANGES = 'all|0|全部,全部,All,全期間,전체,Todo,Tout,Alle,Tümü;30d|30|30 天,30 天,30d,30日間,30일,30d,30j,30T,30 gün;7d|7|7 天,7 天,7d,7日間,7일,7d,7j,7T,7 gün'.split(';')",
    `const HOME_RANGES = 'all|0|全部,全部,All,全期間,전체,Todo,Tout,Alle,Tümü,${rAll};30d|30|30 天,30 天,30d,30日間,30일,30d,30j,30T,30 gün,${r30};7d|7|7 天,7 天,7d,7日間,7일,7d,7j,7T,7 gün,${r7}'.split(';')`,
    'usage-core HOME_RANGES'
  );
  const bookMap = new Map();
  for (const [id, item] of getEntriesByPrefix('usage:book:')) bookMap.set(id.slice('usage:book:'.length), item.vi);
  uc = uc.replace(/(const HOME_BOOKS = `)([\s\S]*?)(`\.split)/, (_m, p1, body, p3) => {
    const rows = body.split('\n').map((row) => {
      const cols = row.split('|');
      const bk = cols[0];
      if (!bookMap.has(bk)) throw new Error(`Missing usage:book:${bk}`);
      return cols.length >= 7 ? [...cols.slice(0, 6), bookMap.get(bk)].join('|') : `${row}|${bookMap.get(bk)}`;
    });
    return `${p1}${rows.join('\n')}${p3}`;
  });
  uc = patchOnce(
    uc,
    "const [key, tk, z0, t0, j0, en] = row.split('|');\n    const zh = wrapTitle(z0, '《', '》');\n    return { key, tokens: +tk, zh, zhTW: t0 ? wrapTitle(t0, '《', '》') : zh, ja: wrapTitle(j0, '『', '』'), en };",
    "const [key, tk, z0, t0, j0, en, vi0] = row.split('|');\n    const zh = wrapTitle(z0, '《', '》');\n    return { key, tokens: +tk, zh, zhTW: t0 ? wrapTitle(t0, '《', '》') : zh, ja: wrapTitle(j0, '『', '』'), en, vi: vi0 || en };",
    'usage-core HOME_BOOKS map'
  );
  uc = patchOnce(
    uc,
    "const hBkT = (b, l) => (!b ? '' : (l = resolveLang(l), l === 'zh-CN' ? b.zh : l === 'zh-TW' ? b.zhTW || b.zh : l === 'ja' ? b.ja || b.en : b.en));",
    "const hBkT = (b, l) => (!b ? '' : (l = resolveLang(l), l === 'zh-CN' ? b.zh : l === 'zh-TW' ? b.zhTW || b.zh : l === 'ja' ? b.ja || b.en : l === 'vi' ? b.vi || b.en : b.en));",
    'usage-core hBkT'
  );
  const hrFmt = getVi('usage:hourFormat');
  const [saTok, chTok] = hrFmt.includes('SA/CH') ? [' CH', ' SA'] : [' PM', ' AM'];
  uc = patchOnce(
    uc,
    "if (l === 'en') return h12 + (pm ? ' PM' : ' AM');",
    `if (l === 'en') return h12 + (pm ? ' PM' : ' AM');\n    if (l === 'vi') return h12 + (pm ? '${saTok}' : '${chTok}');`,
    'usage-core fmtHH'
  );
  const l8Map = new Map();
  for (const [id, item] of getEntriesByPrefix('usage:l8:')) l8Map.set(id.slice('usage:l8:'.length), item.vi);
  const l8Keys = ['bookCompare', 'estEmptyIn', 'resetsInLeft', 'quotaPool', 'refreshing', 'depletingEarly', 'burningFast', 'onTrack', 'standby'];
  uc = uc.replace(/(const L8_T = `\n?|\bconst L8_T = `)([\s\S]*?)(`\.split\('\\n'\)\.map)/, (_m, p1, body, p3) => {
    const lines = body.split('\n');
    const out = lines.map((line, i) => {
      const k = l8Keys[i];
      if (!k || !l8Map.has(k)) return line;
      const cols = line.split('|');
      return cols.length >= 10 ? [...cols.slice(0, 9), l8Map.get(k)].join('|') : `${line}|${l8Map.get(k)}`;
    });
    return `${p1}${out.join('\n')}${p3}`;
  });
  uc = patchOnce(
    uc,
    "g|sa|dk|dk| '.split(',');",
    `g|sa|dk|dk| ,${getVi('usage:etaUnits')}'.split(',');`,
    'usage-core ETA_U'
  );
  uc = patchOnce(uc, "es-ES,fr-FR,de-DE,tr-TR'.split(',')", "es-ES,fr-FR,de-DE,tr-TR,vi-VN'.split(',')", 'usage-core dateFormat');
  writeUtf8Lf(ucPath, uc);
}

function applySimpleModules(rootDir, getVi, writeUtf8Lf) {
  const hsPath = path.join(rootDir, 'home-studio-panel.js');
  let hs = fs.readFileSync(hsPath, 'utf8');
  const stKeys = ['subagents', 'tokens', 'swarmLabel', 'inShort', 'outShort', 'lowQuota', 'runningLow', 'healthy', 'whatsUpNext', 'commaSep', 'questionMark', 'rangeAll', 'rangeCurrent', 'badgeActive', 'badgeArchived', 'localOnly', 'localOnlyNote'];
  const stVals = stKeys.map((k) => {
    const v = getVi(`studio:${k}`);
    if ((k === 'swarmLabel' && v === 'Swarm') || (k === 'commaSep' && v === ', ') || (k === 'questionMark' && v === '?')) return '';
    return v;
  });
  hs = patchOnce(
    hs,
    "tr|alt ajan|token||giriş|çıkış|Düşük Kota|Azalıyor|Yeterli|Sırada ne var|||Tümü|Güncel|Aktif|Arşiv|Yalnızca yerel|Yalnızca yerel kayıtlı oturumlar (bulut hariç)`",
    `tr|alt ajan|token||giriş|çıkış|Düşük Kota|Azalıyor|Yeterli|Sırada ne var|||Tümü|Güncel|Aktif|Arşiv|Yalnızca yerel|Yalnızca yerel kayıtlı oturumlar (bulut hariç)\nvi|${stVals.join('|')}\``,
    'home-studio-panel STUDIO_FB'
  );
  hs = patchOnce(hs, "lo.match(/^(ja|ko|es|fr|de|tr)/)?.[1]", "lo.match(/^(ja|ko|es|fr|de|tr|vi)/)?.[1]", 'home-studio-panel normStudioLang');
  writeUtf8Lf(hsPath, hs);

  const cmPath = path.join(rootDir, 'context-menu-btw.js');
  let cm = fs.readFileSync(cmPath, 'utf8');
  const cmKeys = ['copy', 'copied', 'btwPlain', 'btwSel', 'planSel', 'compact', 'learn', 'grill', 'draftBusy', 'noConv', 'noComposer', 'hintSuffix'];
  const cmViLine = `    vi: ${JSON.stringify(cmKeys.map((k) => getVi(`context:${k}`)).join('|'))},`;
  if (!cm.includes(cmViLine)) {
    const cmRe = /(\n    tr: '(?:\\.|[^'\\])*',)/;
    if (!cmRe.test(cm)) throw new Error('Anchor missing in context-menu-btw I18N');
    cm = cm.replace(cmRe, `$1\n${cmViLine}`);
  }
  cm = patchOnce(cm, "if (/^tr/.test(s) || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';", `if (/^tr/.test(s) || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';\n    if (/^vi/.test(s) || ${normViCheck('s')}) return 'vi';`, 'context-menu-btw rLang');
  writeUtf8Lf(cmPath, cm);

  const hwPath = path.join(rootDir, 'host-workbench-enhancer.js');
  let hw = fs.readFileSync(hwPath, 'utf8');
  const hwKeys = ['foldVerb', 'expandVerb', 'lineUnit', 'outlineBtn', 'turnsUnit', 'foldSteps', 'foldedPrefix', 'foldedSuffix', 'allClean', 'searchPlaceholder', 'emptyMatch', 'chapterBadge', 'outlineTitlePrefix'];
  hw = patchOnce(
    hw,
    "tr: 'Katla|Genişlet| satır|Anahat| tur|Adımları katla|Katlanan | adım|Katlanacak yok|İstemleri filtrele...|Eşleşen istem yok|Bölüm|İstemler',",
    `tr: 'Katla|Genişlet| satır|Anahat| tur|Adımları katla|Katlanan | adım|Katlanacak yok|İstemleri filtrele...|Eşleşen istem yok|Bölüm|İstemler',\n    vi: ${JSON.stringify(hwKeys.map((k) => getVi(`workbench:${k}`)).join('|'))},`,
    'host-workbench-enhancer UI_RAW'
  );
  hw = patchOnce(hw, "if (/^tr/.test(l) || l === 'turkish' || l === 'türkçe' || l === 'turkce') return 'tr';", `if (/^tr/.test(l) || l === 'turkish' || l === 'türkçe' || l === 'turkce') return 'tr';\n    if (/^vi/.test(l) || ${normViCheck('l')}) return 'vi';`, 'host-workbench-enhancer normEnhLang');
  hw = patchOnce(hw, "tr: 'Daha fazla' },", `tr: 'Daha fazla', vi: ${JSON.stringify(getVi('workbench:sidebarMoreLabel'))} },`, 'host-workbench-enhancer sidebarMoreLabel');
  hw = patchOnce(hw, "tr: 'Daha az' },", `tr: 'Daha az', vi: ${JSON.stringify(getVi('workbench:sidebarLessLabel'))} },`, 'host-workbench-enhancer sidebarLessLabel');
  writeUtf8Lf(hwPath, hw);

  const pvPath = path.join(rootDir, 'pulse-vial-bridge.js');
  let pv = fs.readFileSync(pvPath, 'utf8');
  const vialKeys = ['vial', 'bar', 'systemAndRules', 'messages', 'toolOutput', 'quota', 'modelQuota', 'resettingSoon', 'inserted', 'copied', 'insertCmd', 'lowQuota', 'runningLow', 'healthy', 'idle', 'weekly', 'fiveHourWin', 'mainSession', 'subagents'];
  const pvMatch = pv.match(/(,L0=Z\(')(实体试管,[^']+)(')/);
  if (!pvMatch) throw new Error('Could not find L0=Z vial dictionary in pulse-vial-bridge.js');
  const pvRows = pvMatch[2].split('|').map((r, i) => {
    const val = getVi(`vial:${vialKeys[i]}`).replace(/\/compact/g, '~').replace(/Swarm\//g, '^');
    const cols = r.split(',');
    return cols.length >= 10 ? [...cols.slice(0, 9), val].join(',') : `${r},${val}`;
  });
  pv = `${pv.slice(0, pvMatch.index)}${pvMatch[1]}${pvRows.join('|')}${pvMatch[3]}${pv.slice(pvMatch.index + pvMatch[0].length)}`;
  pv = patchOnce(pv, 'de:7,tr:8}', 'de:7,tr:8,vi:9}', 'pulse-vial-bridge gL');
  pv = patchOnce(pv, '/^zh|^yue/i.test(r)?0:', '/^zh|^yue/i.test(r)?0:/^(?:vietnamese|ti[eế]ng)/i.test(r)?9:', 'pulse-vial-bridge vi name');
  writeUtf8Lf(pvPath, pv);

  const pfPath = path.join(rootDir, 'vendor', 'pulse-dashboard', 'inline-fallback.js');
  let pf = fs.readFileSync(pfPath, 'utf8');
  const pfKeys = ['cache', 'speedHeading', 'ttft', 'latestRate', 'ctxHeading', 'curModel', 'usedWord', 'freeWord', 'agentsSuffix', 'fiveShort', 'weekShort', 'fiveQuota', 'weekQuota'];
  pf = patchOnce(
    pf,
    "tr:'Önbellek|Verim|TTFT|Son Hız|Bağlam|Aktif Model|dolu|boş| alt|5h|Hf|5s Kota|Haftalık Kota',",
    `tr:'Önbellek|Verim|TTFT|Son Hız|Bağlam|Aktif Model|dolu|boş| alt|5h|Hf|5s Kota|Haftalık Kota',\nvi:${JSON.stringify(pfKeys.map((k) => getVi(`pulse-fb:${k}`)).join('|'))},`,
    'inline-fallback FB_ROWS'
  );
  pf = patchOnce(pf, "[/^(?:tr|turkish$|türkçe$|turkce$)/,'tr']", "[/^(?:tr|turkish$|türkçe$|turkce$)/,'tr'],[/^(?:vi(?:\\b|-)|vietnamese$|ti[eế]ng)/,'vi']", 'inline-fallback LANG_M');
  const ctxShortVi = getVi('pulse-fb:contextShort');
  pf = patchOnce(
    pf,
    "return[lk,{cache:r[0],speedHeading:r[1],ttft:r[2],latestRate:r[3],ctxHeading:r[4],curModel:r[5],fiveShort:r[9],weekShort:r[10],fiveQuota:r[11],weekQuota:r[12],summary:(p,rem)=>`${p}% ${r[6]} · ${rem}% ${r[7]}`,agents:n=>`${n}${r[8]}`}];",
    `return[lk,{cache:r[0],speedHeading:r[1],ttft:r[2],latestRate:r[3],ctxHeading:r[4],curModel:r[5],fiveShort:r[9],weekShort:r[10],fiveQuota:r[11],weekQuota:r[12],contextShort:lk==='vi'?${JSON.stringify(ctxShortVi)}:'Ctx',summary:(p,rem)=>\`\${p}% \${r[6]} · \${rem}% \${r[7]}\`,agents:n=>\`\${n}\${r[8]}\`}];`,
    'inline-fallback FB_I18N contextShort'
  );
  pf = patchOnce(pf, "E('span',{cls:'context-label dim','data-i18n':'contextShort',text:'Ctx'})", "E('span',{cls:'context-label dim','data-i18n':'contextShort',text:t0.contextShort||'Ctx'})", 'inline-fallback contextShort text');
  writeUtf8Lf(pfPath, pf);

  const idPath = path.join(rootDir, 'vendor', 'inline-diff', 'inline-diff-client.js');
  let idSrc = fs.readFileSync(idPath, 'utf8');
  const idKeys = ['inlineDiffOpenSidebar', 'inlineDiffCollapse', 'inlineDiffLoading', 'inlineDiffBinary', 'inlineDiffNoPreview', 'inlineDiffSensitive', 'inlineDiffSnapshotNotice', 'inlineDiffLongLinesTag', 'inlineDiffStepBadge', 'inlineDiffMenuExpand', 'inlineDiffMenuCollapse', 'inlineDiffMenuCopyPath', 'inlineDiffLargeExpandBtn', 'inlineDiffExpandAll', 'inlineDiffExpandAllPlain', 'inlineDiffCumulativeNotice'];
  for (const k of idKeys) {
    idSrc = idSrc.replace(new RegExp(`(${k}:\\{[^}]*?,tr:(?:'(?:\\\\.|[^'\\\\])*'|"(?:\\\\.|[^"\\\\])*"))(?!,vi:)\\}`), `$1,vi:${JSON.stringify(getVi(`inline-diff:${k}`))}}`);
  }
  idSrc = patchOnce(idSrc, "if(/^tr|^(turkish|türkçe|turkce)$/.test(s))return'tr';", "if(/^tr|^(turkish|türkçe|turkce)$/.test(s))return'tr';\nif(/^vi|^(vietnamese|tieng viet|tieng-viet|tiếng việt)$/.test(s))return'vi';", 'inline-diff-client normLang');
  writeUtf8Lf(idPath, idSrc);

  const dmPath = path.join(rootDir, 'dual-mascot-rig.js');
  let dm = fs.readFileSync(dmPath, 'utf8');
  for (const sp of ['cat', 'clawd', 'dragon', 'whale']) {
    dm = dm.replace(new RegExp(`(kind:\\s*'${sp}',\\s*label:\\s*)'[^']*'`), `$1${JSON.stringify(getVi(`mascot:${sp}`))}`);
  }
  writeUtf8Lf(dmPath, dm);

  const mgPath = path.join(rootDir, 'model-glyph-crystal.js');
  let mg = fs.readFileSync(mgPath, 'utf8');
  mg = patchOnce(mg, 'animatedIcons, crystalPrismCore, getCrystalPrismCore, isDestroyed, isComposerRestyleEnabled, isZh, isDarkTheme,', 'animatedIcons, crystalPrismCore, getCrystalPrismCore, isDestroyed, isComposerRestyleEnabled, isZh, getLang, isDarkTheme,', 'model-glyph-crystal args');
  mg = patchOnce(
    mg,
    "hd.appendChild(markNoTr(mk('span', 'ces-ag-effort-title', isZh() ? '推理等级' : 'Reasoning Effort')));",
    `const curLg = typeof getLang === 'function' ? String(getLang() || '').toLowerCase() : String(getCfg?.()?.language || '').toLowerCase();\n        hd.appendChild(markNoTr(mk('span', 'ces-ag-effort-title', curLg.startsWith('vi') ? ${JSON.stringify(getVi('crystal:reasoningEffort'))} : isZh() ? '推理等级' : 'Reasoning Effort')));`,
    'model-glyph-crystal effTitle'
  );
  mg = patchOnce(mg, "sa(trk, 'aria-label', 'Orchestrator Auto')", `sa(trk, 'aria-label', ${JSON.stringify(getVi('crystal:orchestratorAuto'))})`, 'model-glyph-crystal orchAuto');
  writeUtf8Lf(mgPath, mg);
}

function applyWallpaperSuggesterPartitions(rootDir, getVi, writeUtf8Lf) {
  const wpUiPath = path.join(rootDir, 'vendor', 'wallpaper', 'wallpaper-settings-ui.js');
  let wpUi = fs.readFileSync(wpUiPath, 'utf8');
  const wpKeys = ['title', 'desc', 'enableLabel', 'on', 'off', 'pickBtn', 'applyBtn', 'clearBtn', 'pathPh', 'opacityLabel', 'blurLabel', 'dimLabel', 'convOverlayLabel', 'fitLabel', 'fitCover', 'fitContain', 'pauseBlurLabel', 'pauseBlurDesc', 'stIdle', 'stOffline', 'stActiveImg', 'stActiveVid', 'stBlobFallback', 'stVideoBlocked', 'stManualPath', 'stCanceled', 'stPicking', 'stSaving', 'stCleared', 'errUnsupportedExt', 'errSensitivePath', 'errSymlink', 'errUncDevice', 'errNotFound', 'errInvalidMagic', 'errTooLarge', 'errBlobTooLarge', 'errGeneric'];
  wpUi = patchOnce(wpUi, "    tr:\n      'Özel Statik / Canlı Duvar Kağıdı (Beta)", `    vi:\n      ${JSON.stringify(wpKeys.map((k) => getVi(`wallpaper:${k}`)).join('|'))},\n    tr:\n      'Özel Statik / Canlı Duvar Kağıdı (Beta)`, 'wallpaper-settings-ui TABLE');
  wpUi = patchOnce(wpUi, "if (/^tr\\b/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';", "if (/^tr\\b/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';\n    if (/^vi\\b/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';", 'wallpaper-settings-ui normalizeLang');
  wpUi = patchOnce(wpUi, 'bridge.pickMedia({ autoEnable: true })', "bridge.pickMedia({ autoEnable: true, lang: typeof getLang === 'function' ? getLang() : 'en' })", 'wallpaper-settings-ui pickMedia lang');
  writeUtf8Lf(wpUiPath, wpUi);

  const wpSvcPath = path.join(rootDir, 'vendor', 'wallpaper', 'wallpaper-service.mjs');
  let wpSvc = fs.readFileSync(wpSvcPath, 'utf8');
  const viFilt = getVi('wallpaper-svc:winFilter'), viTitle = getVi('wallpaper-svc:winTitle'), viMac = getVi('wallpaper-svc:macPrompt'), viFail = getVi('wallpaper-svc:dialogFailed'), viDisp = getVi('wallpaper-svc:serviceDisposed');
  wpSvc = patchOnce(wpSvc, '  let config = readConfigFileSync(configPath);', "  let config = readConfigFileSync(configPath);\n  const isVi = (p) => /^vi(?:\\b|-)/i.test(String(p?.lang || opts.lang || process.env.AG_PRISM_LANG || ''));", 'wallpaper-service isVi');
  wpSvc = patchOnce(wpSvc, "    if (disposed) {\n      return { ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' };\n    }", `    if (disposed) {\n      return { ok: false, code: 'service-disposed', error: isVi(payload) ? ${JSON.stringify(viDisp)} : 'Wallpaper service is disposed' };\n    }`, 'wallpaper-service runPickMedia disposed');
  wpSvc = patchOnce(wpSvc, "['--pick-file', '--title', 'Select Wallpaper (Image / Video)', '--filter', WIN_WALLPAPER_FILE_FILTER],", `['--pick-file', '--title', isVi(payload) ? ${JSON.stringify(viTitle)} : 'Select Wallpaper (Image / Video)', '--filter', isVi(payload) ? ${JSON.stringify(viFilt)} : WIN_WALLPAPER_FILE_FILTER],`, 'wallpaper-service win title+filter');
  wpSvc = patchOnce(wpSvc, "error: String(err?.message || 'File dialog failed'),", `error: String(err?.message || (isVi(payload) ? ${JSON.stringify(viFail)} : 'File dialog failed')),`, 'wallpaper-service pickFailed');
  wpSvc = patchOnce(wpSvc, "          'osascript',\n          ['-e', MAC_PICK_MEDIA_SCRIPT],", `          'osascript',\n          ['-e', isVi(payload) ? MAC_PICK_MEDIA_SCRIPT.replace('Select Wallpaper', ${JSON.stringify(viMac)}) : MAC_PICK_MEDIA_SCRIPT],`, 'wallpaper-service macPrompt');
  wpSvc = patchOnce(wpSvc, "  function pickMediaNative(payload = {}) {\n    if (disposed) {\n      return Promise.resolve({ ok: false, code: 'service-disposed', error: 'Wallpaper service is disposed' });\n    }", `  function pickMediaNative(payload = {}) {\n    if (disposed) {\n      return Promise.resolve({ ok: false, code: 'service-disposed', error: isVi(payload) ? ${JSON.stringify(viDisp)} : 'Wallpaper service is disposed' });\n    }`, 'wallpaper-service pickMediaNative disposed');
  writeUtf8Lf(wpSvcPath, wpSvc);

  const sgUiPath = path.join(rootDir, 'vendor', 'prompt-suggester', 'suggester-settings-ui.js');
  let sgUi = fs.readFileSync(sgUiPath, 'utf8');
  const sgKeys = ['title', 'desc', 'on', 'off', 'profilesLabel', 'defaultProfName', 'customProfPrefix', 'addProfile', 'delProfile', 'fieldName', 'fieldNamePh', 'fieldBaseUrl', 'fieldApiKey', 'fieldModel', 'fetchModels', 'saveBtn', 'testBtn', 'clearCacheBtn', 'clearKeyBtn', 'keyClearedBadge', 'keylessPh', 'keylessBadge', 'savedKeyPh', 'quickSelect', 'cacheBadge', 'fetchingModels', 'fetchOk', 'fetchErr', 'savingCfg', 'saveOk', 'saveErr', 'testingConn', 'testOk', 'testErr', 'clearOk', 'shareHint', 'ttlLabel', 'ttlFmt'];
  sgUi = patchOnce(sgUi, "    tr:\n      'Sonraki istemi öner (Beta)", `    vi:\n      ${JSON.stringify(sgKeys.map((k) => getVi(`suggester:${k}`)).join('|'))},\n    tr:\n      'Sonraki istemi öner (Beta)`, 'suggester-settings-ui TABLE');
  sgUi = patchOnce(sgUi, "if (/^tr(?:\\b|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';", "if (/^tr(?:\\b|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';\n    if (/^vi(?:\\b|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';", 'suggester-settings-ui normalizeLang');
  writeUtf8Lf(sgUiPath, sgUi);

  const sgClPath = path.join(rootDir, 'vendor', 'prompt-suggester', 'suggester-client.js');
  let sgCl = fs.readFileSync(sgClPath, 'utf8');
  sgCl = patchOnce(sgCl, "    tr: { accept: 'Önerilen istemi kullan' },", `    tr: { accept: 'Önerilen istemi kullan' },\n    vi: { accept: ${JSON.stringify(getVi('suggester:ariaAccept'))} },`, 'suggester-client ARIA_LABELS');
  sgCl = patchOnce(sgCl, "if (/^tr(?:\\b|-)/.test(s) || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';", "if (/^tr(?:\\b|-)/.test(s) || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';\n    if (/^vi(?:\\b|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';", 'suggester-client normalizeLang');
  writeUtf8Lf(sgClPath, sgCl);

  const sgSvPath = path.join(rootDir, 'vendor', 'prompt-suggester', 'suggester-service.mjs');
  let sgSv = fs.readFileSync(sgSvPath, 'utf8');
  sgSv = patchOnce(sgSv, "if (/^tr(?:\\b|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';", "if (/^tr(?:\\b|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';\n  if (/^vi(?:\\b|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';", 'suggester-service normalizeSuggesterLang');
  sgSv = patchOnce(sgSv, "    tr: 'Turkish (Türkçe)',", `    tr: 'Turkish (Türkçe)',\n    vi: ${JSON.stringify(getVi('suggester:samplingLangLabel'))},`, 'suggester-service langLabelMap');
  writeUtf8Lf(sgSvPath, sgSv);

  const ppUiPath = path.join(rootDir, 'vendor', 'project-partitions', 'partitions-ui.js');
  let ppUi = fs.readFileSync(ppUiPath, 'utf8');
  const ppKeys = ['partition', 'newPartition', 'renamePartition', 'deletePartition', 'moveUp', 'moveDown', 'removeFromPartition', 'noPartitions', 'emptyProjects', 'emptyConvs', 'copyProjectName', 'projectSettings', 'revealInExplorer', 'deleteProject', 'newConvInProject', 'projectOptions', 'partitionOptions', 'showMore', 'showLess', 'inputPlaceholder', 'confirm', 'cancel', 'copied', 'movedTo', 'removedToast', 'createdToast', 'renamedToast', 'deletedToast', 'duplicateName', 'emptyName', 'untitled', 'now'];
  ppUi = patchOnce(ppUi, "    tr: 'Bölüm|Yeni Bölüm|", `    vi: ${JSON.stringify(ppKeys.map((k) => getVi(`partitions:${k}`)).join('|'))},\n    tr: 'Bölüm|Yeni Bölüm|`, 'partitions-ui PARTITIONS_I18N');
  ppUi = patchOnce(ppUi, "if (s.startsWith('tr') || s === 'turkish') return 'tr';", `if (s.startsWith('tr') || s === 'turkish') return 'tr';\n    if (${normViCheck('s')}) return 'vi';`, 'partitions-ui resolveLang');
  const relVi = getVi('partitions:relTimeUnits');
  ppUi = patchOnce(
    ppUi,
    "function formatRelativeTime(tsMs, nowLabel) {\n    if (!tsMs) return '';\n    const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));\n    if (diffSec < 60) return nowLabel || 'now';\n    const mins = Math.floor(diffSec / 60);\n    if (mins < 60) return `${mins}m`;\n    const hrs = Math.floor(mins / 60);\n    return hrs < 24 ? `${hrs}h` : `${Math.floor(hrs / 24)}d`;\n  }",
    `function formatRelativeTime(tsMs, nowLabel, relUnits) {\n    if (!tsMs) return '';\n    const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));\n    if (diffSec < 60) return nowLabel || 'now';\n    const [mu, hu, du] = (relUnits || 'm|h|d').split('|');\n    const mins = Math.floor(diffSec / 60);\n    if (mins < 60) return \`\${mins}\${mu || 'm'}\`;\n    const hrs = Math.floor(mins / 60);\n    return hrs < 24 ? \`\${hrs}\${hu || 'h'}\` : \`\${Math.floor(hrs / 24)}\${du || 'd'}\`;\n  }`,
    'partitions-ui formatRelativeTime'
  );
  ppUi = patchOnce(ppUi, 'const timeStr = formatRelativeTime(c.updatedAt, labels.now);', `const timeStr = formatRelativeTime(c.updatedAt, labels.now, resolveLang(lang) === 'vi' ? ${JSON.stringify(relVi)} : '');`, 'partitions-ui formatRelativeTime call');
  writeUtf8Lf(ppUiPath, ppUi);

  const ppHostPath = path.join(rootDir, 'vendor', 'project-partitions', 'partitions-host.js');
  let ppHost = fs.readFileSync(ppHostPath, 'utf8');
  ppHost = patchOnce(ppHost, 'formatRelativeTime(c.updatedAt, nowLabel)', `formatRelativeTime(c.updatedAt, nowLabel, lang === 'vi' ? ${JSON.stringify(relVi)} : '')`, 'partitions-host formatRelativeTime call');
  writeUtf8Lf(ppHostPath, ppHost);
}

export function applyViAddons(ctx) {
  const { rootDir, getVi, writeUtf8Lf, getEntriesByPrefix } = ctx;
  applyUiRuntimeAndUsage(rootDir, getVi, writeUtf8Lf, getEntriesByPrefix);
  applySimpleModules(rootDir, getVi, writeUtf8Lf);
  applyWallpaperSuggesterPartitions(rootDir, getVi, writeUtf8Lf);
}
