export function extractRuntimeAddons(ctx) {
  const out = {};
  out['runtime:swarmSplitSub'] = { en: 'Main {0}% · Swarm {1}%', zhCN: '主会话 {0}% · 子代理 {1}%', def: 'ui-runtime.js:44', uses: ['ui-runtime.js:57'] };
  out['runtime:showMoreN'] = { en: 'Show {0} more', zhCN: '再显示 {0} 个', def: 'ui-runtime.js:45', uses: ['ui-runtime.js:58'] };

  // usage-core.js
  const ucFile = 'usage-core.js';
  const ucSrc = ctx.read(ucFile);
  const ucMod = ctx.requireCjs(ucFile);
  for (const r of ucMod.HOME_RANGES || []) {
    out[`usage:homeRange:${r.id}`] = {
      en: r.labels.en,
      zhCN: r.labels['zh-CN'],
      def: `${ucFile}:16`,
      uses: ctx.findUsesInFiles('HOME_RANGES', ['home-studio-panel.js', ucFile], `${ucFile}:16`),
    };
  }
  const l8Keys = ['bookCompare', 'estEmptyIn', 'resetsInLeft', 'quotaPool', 'refreshing', 'depletingEarly', 'burningFast', 'onTrack', 'standby'];
  const l8Start = ctx.findLine(ucSrc, 'const L8_T =');
  const l8Raw = ucSrc.slice(ucSrc.indexOf('`', ucSrc.indexOf('const L8_T =')) + 1, ucSrc.indexOf('`.split(', ucSrc.indexOf('const L8_T =')));
  l8Raw.split('\n').forEach((row, idx) => {
    const cols = row.split('|');
    const ln = l8Start + idx;
    out[`usage:l8:${l8Keys[idx]}`] = {
      en: cols[2],
      zhCN: cols[0],
      def: `${ucFile}:${ln}`,
      uses: ctx.findPatternLineUses(ucFile, [new RegExp(`t8\\(${idx}\\b`), ...(idx >= 5 ? [/Q_IDX/] : [])], ln)
        .concat(ctx.findUsesInFiles('t8', ['home-studio-panel.js', ucFile], `${ucFile}:${ln}`, 3))
        .slice(0, 6),
    };
  });
  out['usage:etaUnits'] = { en: 'd|h|m|m| ', zhCN: '天|小时|分|分钟|', def: `${ucFile}:192`, uses: [`${ucFile}:194`, `${ucFile}:197`] };
  out['usage:hourFormat'] = { en: '{h12} AM/PM (12h)', zhCN: '上午/下午 {h12} 点', def: `${ucFile}:97`, uses: [`${ucFile}:101`, 'home-studio-panel.js:480'] };
  const booksStart = ctx.findLine(ucSrc, 'const HOME_BOOKS =');
  (ucMod.HOME_BOOKS || []).forEach((b, idx) => {
    out[`usage:book:${b.key}`] = {
      en: b.en,
      zhCN: b.zh,
      def: `${ucFile}:${booksStart + idx}`,
      uses: [`${ucFile}:92`, ...ctx.findUsesInFiles('HOME_BOOKS', ['home-studio-panel.js', ucFile], `${ucFile}:22`, 3)],
    };
  });

  // home-studio-panel.js (17)
  const hsFile = 'home-studio-panel.js';
  const hsSrc = ctx.read(hsFile);
  const hsKeys = ['subagents', 'tokens', 'swarmLabel', 'inShort', 'outShort', 'lowQuota', 'runningLow', 'healthy', 'whatsUpNext', 'commaSep', 'questionMark', 'rangeAll', 'rangeCurrent', 'badgeActive', 'badgeArchived', 'localOnly', 'localOnlyNote'];
  const hsUses = [
    [`${hsFile}:606`], [`${hsFile}:606`], [`${hsFile}:606`, `${hsFile}:681`], [`${hsFile}:682`], [`${hsFile}:682`],
    [`${hsFile}:524`], [`${hsFile}:524`], [`${hsFile}:524`], [`${hsFile}:436`], [`${hsFile}:436`], [`${hsFile}:436`],
    [`${hsFile}:575`], [`${hsFile}:575`], [`${hsFile}:575`], [`${hsFile}:575`], [`${hsFile}:575`], [`${hsFile}:575`],
  ];
  const hsM = hsSrc.match(/const STUDIO_FB = Object\.fromEntries\(\s*`([\s\S]*?)`\.split/);
  if (hsM) {
    const rows = Object.fromEntries(hsM[1].split('\n').map((s) => { const [l, ...a] = s.split('|'); a[2] ||= 'Swarm'; a[9] ||= ', '; a[10] ||= '?'; return [l, a]; }));
    hsKeys.forEach((k, i) => {
      out[`studio:${k}`] = { en: rows.en[i], zhCN: rows['zh-CN'][i], def: `${hsFile}:82`, uses: hsUses[i] };
    });
  }

  // context-menu-btw.js (12)
  const cmFile = 'context-menu-btw.js';
  const cmSrc = ctx.read(cmFile);
  const cmKeys = ['copy', 'copied', 'btwPlain', 'btwSel', 'planSel', 'compact', 'learn', 'grill', 'draftBusy', 'noConv', 'noComposer', 'hintSuffix'];
  const cmUses = [
    [`${cmFile}:451`, `${cmFile}:466`], [`${cmFile}:361`], [`${cmFile}:452`, `${cmFile}:466`], [`${cmFile}:452`, `${cmFile}:466`],
    [`${cmFile}:453`, `${cmFile}:466`], [`${cmFile}:454`, `${cmFile}:466`], [`${cmFile}:454`, `${cmFile}:466`], [`${cmFile}:454`, `${cmFile}:466`],
    [`${cmFile}:208`], [`${cmFile}:257`], [`${cmFile}:207`], [`${cmFile}:473`],
  ];
  const cmObj = Function(`return {${cmSrc.match(/const I18N = \{([\s\S]*?)\n  \};/)[1]}}`)();
  const cmEn = String(cmObj.en).split('|');
  const cmZh = String(cmObj['zh-CN']).split('|');
  cmKeys.forEach((k, i) => {
    out[`context:${k}`] = { en: cmEn[i], zhCN: cmZh[i], def: `${cmFile}:37`, uses: cmUses[i] };
  });

  // host-workbench-enhancer.js (15)
  const hwFile = 'host-workbench-enhancer.js';
  const hwSrc = ctx.read(hwFile);
  const hwRaw = Function(`return {${hwSrc.match(/const UI_RAW = \{([\s\S]*?)\n  \};/)[1]}}`)();
  const hwEn = hwRaw.en.split('|');
  const hwZh = hwRaw['zh-CN'].split('|');
  const hwSpecs = [
    ['foldVerb', ['foldCode']], ['expandVerb', ['expandCode']], ['lineUnit', ['foldCode', 'expandCode']],
    ['outlineBtn', ['outlineBtn']], ['turnsUnit', ['outlineTitle']], ['foldSteps', ['foldSteps']],
    ['foldedPrefix', ['foldedFeedback']], ['foldedSuffix', ['foldedFeedback']], ['allClean', ['foldedFeedback']],
    ['searchPlaceholder', ['searchPlaceholder']], ['emptyMatch', ['emptyMatch']], ['chapterBadge', ['chapterBadge']],
    ['outlineTitlePrefix', ['outlineTitle']],
  ];
  hwSpecs.forEach(([k, props], i) => {
    out[`workbench:${k}`] = {
      en: hwEn[i],
      zhCN: hwZh[i],
      def: `${hwFile}:40`,
      uses: props.flatMap((p) => ctx.findUsesInFiles(p, [hwFile], `${hwFile}:40`, 3)).slice(0, 6),
    };
  });
  for (const k of ['sidebarMoreLabel', 'sidebarLessLabel']) {
    const obj = Function(`return ${hwSrc.match(new RegExp(`${k}:\\s*(\\{[^}]+\\})`))[1]}`)();
    const ln = ctx.findLine(hwSrc, `${k}:`, 298);
    out[`workbench:${k}`] = { en: obj.en, zhCN: obj['zh-CN'], def: `${hwFile}:${ln}`, uses: ctx.findUsesInFiles(k, [hwFile], `${hwFile}:${ln}`) };
  }

  // pulse-vial-bridge.js (19)
  const pvFile = 'pulse-vial-bridge.js';
  const pvSrc = ctx.read(pvFile);
  const pvM = pvSrc.match(/L0=Z\('([^']+)'\.replace/);
  const pvKeys = ['vial', 'bar', 'systemAndRules', 'messages', 'toolOutput', 'quota', 'modelQuota', 'resettingSoon', 'inserted', 'copied', 'insertCmd', 'lowQuota', 'runningLow', 'healthy', 'idle', 'weekly', 'fiveHourWin', 'mainSession', 'subagents'];
  if (pvM) {
    const rows = pvM[1].replace(/~/g, '/compact').replace(/\^/g, 'Swarm/').split('|').map((r) => {
      let p = '';
      return r.split(',').map((c) => (p = c || p));
    });
    rows.forEach((cols, i) => {
      const idxPat = i <= 1 ? 'L1\\(' : i >= 2 && i <= 4 ? 'T\\(2\\+h\\)' : i >= 11 && i <= 14 ? 'T\\(11\\+i\\)' : `T\\([^)]*\\b${i}\\b`;
      out[`vial:${pvKeys[i]}`] = { en: cols[2], zhCN: cols[0], def: `${pvFile}:1`, uses: ctx.findPatternLineUses(pvFile, [new RegExp(idxPat)]) };
    });
  }

  // vendor/pulse-dashboard/inline-fallback.js (14)
  const fbFile = 'vendor/pulse-dashboard/inline-fallback.js';
  const fbSrc = ctx.read(fbFile);
  const fbObj = Function(`return {${fbSrc.match(/const FB_ROWS=\{([\s\S]*?)\};/)[1]}}`)();
  const fbEn = fbObj.en.split('|');
  const fbZh = fbObj['zh-CN'].split('|');
  const fbSpecs = [
    ['cache', 'cache'], ['speedHeading', 'speedHeading'], ['ttft', 'ttft'], ['latestRate', 'latestRate'],
    ['ctxHeading', 'ctxHeading'], ['curModel', 'curModel'], ['usedWord', 'summary'], ['freeWord', 'summary'],
    ['agentsSuffix', 'agents'], ['fiveShort', 'fiveShort'], ['weekShort', 'weekShort'], ['fiveQuota', 'fiveQuota'], ['weekQuota', 'weekQuota'],
  ];
  fbSpecs.forEach(([k, prop], i) => {
    out[`pulse-fb:${k}`] = {
      en: fbEn[i],
      zhCN: fbZh[i],
      def: `${fbFile}:31`,
      uses: ctx.findPropOrCallUses(prop, [fbFile], ['t', 't0', 'data-fb-i18n'], `${fbFile}:31`),
    };
  });
  out['pulse-fb:contextShort'] = { en: 'Ctx', zhCN: '上下文', def: `${fbFile}:613`, uses: [`${fbFile}:613`] };

  // vendor/inline-diff/inline-diff-client.js (16)
  const idFile = 'vendor/inline-diff/inline-diff-client.js';
  const idSrc = ctx.read(idFile);
  for (const m of idSrc.match(/const DIFF_FALLBACK=\{([\s\S]*?)\n\};/)[1].matchAll(/(inlineDiff\w+):\s*(\{[^\n]+\})/g)) {
    const obj = Function(`return ${m[2]}`)();
    const ln = ctx.findLine(idSrc, `${m[1]}:`, 245);
    out[`inline-diff:${m[1]}`] = {
      en: obj.en,
      zhCN: obj['zh-CN'],
      def: `${idFile}:${ln}`,
      uses: ctx.findUsesInFiles(m[1], [idFile, 'i18n-locales.js'], `${idFile}:${ln}`),
    };
  }

  // dual-mascot-rig.js (4) & model-glyph-crystal.js (2)
  const dmFile = 'dual-mascot-rig.js';
  const dmSrc = ctx.read(dmFile);
  for (const [k, lbl] of [['cat', 'Gemini Cat'], ['clawd', 'Claude Clawd'], ['dragon', 'GPT Dragon'], ['whale', 'DeepSeek Whale']]) {
    const ln = ctx.findLine(dmSrc, `label: '${lbl}'`, 1365);
    out[`mascot:${k}`] = { en: lbl, zhCN: '', def: `${dmFile}:${ln}`, uses: [`${dmFile}:${ln}`, `${dmFile}:1383`] };
  }
  out['crystal:reasoningEffort'] = { en: 'Reasoning Effort', zhCN: '推理等级', def: 'model-glyph-crystal.js:365', uses: ['model-glyph-crystal.js:365'] };
  out['crystal:orchestratorAuto'] = { en: 'Orchestrator Auto', zhCN: '', def: 'model-glyph-crystal.js:368', uses: ['model-glyph-crystal.js:368'] };

  // wallpaper (38 + 5)
  const wpUiFile = 'vendor/wallpaper/wallpaper-settings-ui.js';
  const wpSrc = ctx.read(wpUiFile);
  const wpKeys = wpSrc.match(/const I18N_KEYS = '([^']+)'/)[1].split('|');
  const wpRows = Function(`return {${wpSrc.match(/const I18N_ROWS = \{([\s\S]*?)\n  \};/)[1]}}`)();
  const wpEn = wpRows.en.split('|'), wpZh = wpRows['zh-CN'].split('|');
  wpKeys.forEach((k, i) => {
    out[`wallpaper:${k}`] = { en: wpEn[i], zhCN: wpZh[i], def: `${wpUiFile}:14`, uses: ctx.findPropOrCallUses(k, ['vendor/wallpaper/'], ['pack', 'ERR_KEY_MAP'], `${wpUiFile}:14`) };
  });
  const wpSvcFile = 'vendor/wallpaper/wallpaper-service.mjs';
  for (const [k, enVal, ln] of [
    ['winFilter', 'Wallpapers (*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm)|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm|Images (*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif)|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif|Videos (*.mp4;*.webm)|*.mp4;*.webm', 122],
    ['macPrompt', 'Select Wallpaper', 125], ['winTitle', 'Select Wallpaper (Image / Video)', 1341],
    ['serviceDisposed', 'Wallpaper service is disposed', 1349], ['dialogFailed', 'File dialog failed', 1354],
  ]) {
    out[`wallpaper-svc:${k}`] = { en: enVal, zhCN: '', def: `${wpSvcFile}:${ln}`, uses: [`${wpSvcFile}:${ln}`] };
  }

  // prompt-suggester (38 + 2)
  const sgUiFile = 'vendor/prompt-suggester/suggester-settings-ui.js';
  const sgSrc = ctx.read(sgUiFile);
  const sgKeys = sgSrc.match(/const I18N_KEYS = '([^']+)'/)[1].split('|');
  const sgRows = Function(`return {${sgSrc.match(/const I18N_ROWS = \{([\s\S]*?)\n  \};/)[1]}}`)();
  const sgEn = sgRows.en.split('|'), sgZh = sgRows['zh-CN'].split('|');
  sgKeys.forEach((k, i) => {
    out[`suggester:${k}`] = { en: sgEn[i], zhCN: sgZh[i], def: `${sgUiFile}:16`, uses: ctx.findPropOrCallUses(k, ['vendor/prompt-suggester/'], ['pack'], `${sgUiFile}:16`) };
  });
  out['suggester:ariaAccept'] = { en: 'Use suggested prompt', zhCN: '使用建议的提示词', def: 'vendor/prompt-suggester/suggester-client.js:68', uses: ['vendor/prompt-suggester/suggester-client.js:65'] };
  out['suggester:samplingLangLabel'] = { en: 'English', zhCN: 'Simplified Chinese (简体中文 — strictly Simplified characters, NEVER Traditional Chinese)', def: 'vendor/prompt-suggester/suggester-service.mjs:381', uses: ['vendor/prompt-suggester/suggester-service.mjs:412'] };

  // project-partitions (32 + 1)
  const ppUiFile = 'vendor/project-partitions/partitions-ui.js';
  const ppSrc = ctx.read(ppUiFile);
  const ppKeys = Function(`return [${ppSrc.match(/const I18N_KEYS = \[([\s\S]*?)\];/)[1]}]`)();
  const ppPacks = Function(`return {${ppSrc.match(/const I18N_PACKS = \{([\s\S]*?)\n  \};/)[1]}}`)();
  const ppEn = ppPacks.en.split('|'), ppZh = ppPacks['zh-CN'].split('|');
  ppKeys.forEach((k, i) => {
    out[`partitions:${k}`] = { en: ppEn[i], zhCN: ppZh[i], def: `${ppUiFile}:113`, uses: ctx.findPropOrCallUses(k, ['vendor/project-partitions/'], ['t', 'L', 'pack', 'i18n'], `${ppUiFile}:113`) };
  });
  out['partitions:relTimeUnits'] = { en: 'm|h|d', zhCN: '分|时|天', def: `${ppUiFile}:219`, uses: [`${ppUiFile}:219`, `${ppUiFile}:221`] };

  return out;
}

export function extractThought(ctx) {
  const out = {};
  const tcFile = 'vendor/thought-translator/thought-client.js';
  const tcSrc = ctx.read(tcFile);
  const tcKeys = [
    'raw', 'hideRaw', 'fallbackBadge', 'aiUnavailableFallback', 'retranslate', 'translationIncomplete',
    'retryBtn', 'translating', 'aiPolishing', 'streaming', 'settling', 'errProxy', 'errRateLimit',
    'errAuth', 'errTimeout', 'errOffline', 'badgeProxy', 'badgeRateLimit', 'badgeAuth', 'badgeTimeout',
    'badgeOffline', 'badgeFailed', 'truncatedNotice', 'errMtRateLimit', 'badgeMtRateLimit',
  ];
  const tcObj = Function('ZH_TW_PACK', `return {${tcSrc.match(/const CLIENT_I18N = \{([\s\S]*?)\n  \};/)[1]}}`)([]);
  tcKeys.forEach((k, i) => {
    out[`thought-client:${k}`] = {
      en: tcObj.en[i],
      zhCN: tcObj['zh-CN'][i],
      def: `${tcFile}:88`,
      uses: ctx.findPatternLineUses(tcFile, [new RegExp(`\\bt\\[${i}\\]|\\bpack\\[${i}\\]|getClientPack\\(\\)\\[${i}\\]|\\b${i}\\b`)], 88),
    };
  });

  const tsFile = 'vendor/thought-translator/thought-settings-ui.js';
  const tsSrc = ctx.read(tsFile);
  const wbStrKeys = tsSrc.match(/const WB_STR_KEYS =\s*'([^']+)'/)[1].split('|');
  const wbFmtKeys = ['savedKeyPh', 'cacheBadge', 'cacheDetail', 'quickSelect', 'fetchOk', 'saveOk', 'testOk'];
  const wbData = Function(`return {${tsSrc.match(/const WB_DATA = \{([\s\S]*?)\n  \};/)[1]}}`)();
  const wbEn = wbData.en[0].split('|'), wbZh = wbData['zh-CN'][0].split('|');
  wbStrKeys.forEach((k, i) => {
    out[`thought-wb:${k}`] = { en: wbEn[i], zhCN: wbZh[i], def: `${tsFile}:37`, uses: ctx.findPropOrCallUses(k, [tsFile], ['pack', 't', 'wb'], `${tsFile}:37`) };
  });
  wbFmtKeys.forEach((k, i) => {
    out[`thought-wb:${k}`] = { en: wbData.en[1][i], zhCN: wbData['zh-CN'][1][i], def: `${tsFile}:38`, uses: ctx.findPropOrCallUses(k, [tsFile], ['pack', 't'], `${tsFile}:38`) };
  });
  out['thought-wb:fallbackProfileName'] = { en: wbData.en[2], zhCN: wbData['zh-CN'][2], def: `${tsFile}:39`, uses: [`${tsFile}:20`, `${tsFile}:85`] };
  out['thought-wb:fallbackNoModel'] = { en: wbData.en[3], zhCN: wbData['zh-CN'][3], def: `${tsFile}:40`, uses: [`${tsFile}:20`, `${tsFile}:85`] };

  const exKeys = tsSrc.match(/const EXTRA_KEYS = '([^']+)'/)[1].split('|');
  const exRows = Function(`return {${tsSrc.match(/const EXTRA_ROWS = \{([\s\S]*?)\n  \};/)[1]}}`)();
  const exEn = exRows.en.split('|'), exZh = exRows['zh-CN'].split('|');
  exKeys.forEach((k, i) => {
    out[`thought-wb:${k}`] = { en: exEn[i], zhCN: exZh[i], def: `${tsFile}:95`, uses: ctx.findPropOrCallUses(k, [tsFile], ['pack', 't'], `${tsFile}:95`) };
  });

  const tvFile = 'vendor/thought-translator/tool-step-verbs.js';
  const tvMod = ctx.requireCjs(tvFile);
  const tvZh = (tvMod.TOOL_STEP_VERB_LOCALES['zh-CN'] || '').split('|');
  (tvMod.TOOL_STEP_VERB_KEYS || []).forEach((verb, i) => {
    out[`thought-verb:${verb}`] = { en: verb, zhCN: tvZh[i] || '', def: `${tvFile}:${10 + i}`, uses: ctx.findUsesInFiles('lookupStaticToolVerb', [tcFile, tvFile], `${tvFile}:65`) };
  });

  const svcFile = 'vendor/thought-translator/translator-service.mjs';
  const svcSrc = ctx.read(svcFile);
  const sysObj = Function(`return {${svcSrc.match(/export const SYSTEM_PROMPTS_BY_LANG = Object\.freeze\(\{([\s\S]*?)\n\}\);/)[1].replace(/Object\.freeze\(/g, '(')}}`)();
  for (const style of ['technical', 'concise']) {
    out[`thought-svc:systemPrompt:${style}`] = {
      en: sysObj.en[style],
      zhCN: sysObj['zh-CN'][style],
      def: `${svcFile}:${ctx.findLine(svcSrc, `${style}:`, ctx.findLine(svcSrc, 'en: Object.freeze', 45))}`,
      uses: ctx.findUsesInFiles('SYSTEM_PROMPTS_BY_LANG', [svcFile], `${svcFile}:45`),
    };
  }
  out['thought-svc:toolSummaryLangName'] = {
    en: 'English', zhCN: 'Simplified Chinese', def: `${svcFile}:566`,
    uses: [`${svcFile}:561`, ...ctx.findUsesInFiles('TOOL_SUMMARY_PROMPTS_BY_LANG', [svcFile], `${svcFile}:563`, 3)],
  };
  return out;
}

export async function extractSidebar(ctx) {
  const out = {};
  const sbJsonFile = 'vendor/sidebar-studio/sidebar-i18n.json';
  const sbSrc = ctx.read(sbJsonFile);
  const sbJson = JSON.parse(sbSrc);
  const enStart = ctx.findLine(sbSrc, '"en": {');
  const sbScope = ['vendor/sidebar-studio/sidebar-client.js', 'vendor/sidebar-studio/sidebar-service.mjs', 'vendor/sidebar-studio/state-machine.mjs', 'src/channels/builders-core.cjs'];
  for (const [k, enVal] of Object.entries(sbJson.en || {})) {
    const zhVal = sbJson['zh-CN']?.[k];
    const defLine = ctx.findLine(sbSrc, `"${k}":`, enStart) || enStart;
    if (Array.isArray(enVal)) {
      enVal.forEach(([lbl, prompt], i) => {
        const zhPair = zhVal?.[i] || ['', ''];
        const uses = ctx.findPropOrCallUses(k, sbScope, ['tr', 't', 'i18n'], `${sbJsonFile}:${defLine}`);
        out[`sidebar:${k}:${i}:label`] = { en: lbl, zhCN: zhPair[0], def: `${sbJsonFile}:${defLine + 1 + i}`, uses };
        out[`sidebar:${k}:${i}:prompt`] = { en: prompt, zhCN: zhPair[1], def: `${sbJsonFile}:${defLine + 1 + i}`, uses };
      });
    } else {
      out[`sidebar:${k}`] = {
        en: enVal,
        zhCN: zhVal ?? '',
        def: `${sbJsonFile}:${defLine}`,
        uses: ctx.findPropOrCallUses(k, sbScope, ['tr', 't', 'i18n', 'lblKey', 'fullKey', 'descKey'], `${sbJsonFile}:${defLine}`),
      };
    }
  }

  const smFile = 'vendor/sidebar-studio/state-machine.mjs';
  const smMod = await ctx.importEsm(smFile);
  const smSrc = ctx.read(smFile);
  const gEn = smMod.GREETING_POOLS.en, gZh = smMod.GREETING_POOLS['zh-CN'];
  for (const kind of ['withUser', 'anonymous']) {
    const len = Math.max(gEn[kind].length, gZh[kind].length);
    const baseLine = ctx.findLine(smSrc, `${kind}:`, ctx.findLine(smSrc, 'en:', ctx.findLine(smSrc, 'export const GREETING_POOLS')));
    for (let i = 0; i < len; i++) {
      out[`sidebar-greet:${kind}:${i}`] = {
        en: gEn[kind][i] ?? '', zhCN: gZh[kind][i] ?? '', def: `${smFile}:${baseLine + 1 + i}`,
        uses: ctx.findUsesInFiles('formatGreeting', ['vendor/sidebar-studio/', 'workbench/'], `${smFile}:216`),
      };
    }
  }
  const hEn = smMod.HERO_GREETING_POOLS.en, hZh = smMod.HERO_GREETING_POOLS['zh-CN'];
  for (const kind of ['eyebrowWithUser', 'eyebrowAnonymous', 'headlines']) {
    const len = Math.max(hEn[kind].length, hZh[kind].length);
    const baseLine = ctx.findLine(smSrc, `${kind}:`, ctx.findLine(smSrc, 'en:', ctx.findLine(smSrc, 'export const HERO_GREETING_POOLS')));
    for (let i = 0; i < len; i++) {
      out[`sidebar-hero:${kind}:${i}`] = {
        en: hEn[kind][i] ?? '', zhCN: hZh[kind][i] ?? '', def: `${smFile}:${baseLine + 1 + i}`,
        uses: ctx.findUsesInFiles('formatHeroGreeting', ['vendor/sidebar-studio/', 'workbench/'], `${smFile}:369`),
      };
    }
  }

  const scFile = 'vendor/sidebar-studio/sidebar-client.js';
  const scSrc = ctx.read(scFile);
  const minEn = Function(`return {${scSrc.match(/const SB_I18N_MIN_EN = \{([\s\S]*?)\};/)[1]}}`)();
  for (const [k, v] of Object.entries(minEn)) {
    if (typeof v === 'string' && v && sbJson.en[k] !== v) {
      const ln = ctx.findLine(scSrc, `${k}:`, 66);
      out[`sidebar-min-fb:${k}`] = {
        en: v, zhCN: sbJson['zh-CN']?.[k] ?? '', def: `${scFile}:${ln}`,
        uses: [`${scFile}:741`, ...ctx.findPropOrCallUses(k, [scFile], ['tr', 't'], `${scFile}:${ln}`, 4)],
      };
    }
  }
  return out;
}

export function extractPickerEffort(ctx) {
  const out = {};
  const efFile = 'vendor/effort-slider/effort-i18n.js';
  const efSrc = ctx.read(efFile);
  const efMod = ctx.requireCjs(efFile);
  const efEnStart = ctx.findLine(efSrc, 'en: pack([');
  for (const [k, enVal] of Object.entries(efMod.EFFORT_SETTINGS_I18N.en || {})) {
    out[`effort-ui:${k}`] = { en: enVal, zhCN: efMod.EFFORT_SETTINGS_I18N['zh-CN']?.[k] ?? '', def: `${efFile}:${efEnStart}`, uses: ctx.findUsesInFiles(k, ['vendor/effort-slider/'], `${efFile}:${efEnStart}`) };
  }

  const upFile = 'vendor/effort-slider/upstream-client.js';
  const upSrc = ctx.read(upFile);
  for (const [tbl, key] of [['SET_TITLE_I18N', 'settingsTitle'], ['SET_HEAD_I18N', 'settingsHeading'], ['FIXED_I18N', 'fixed'], ['EFFORT_TITLE_I18N', 'effortTitle']]) {
    const obj = Function(`return ${upSrc.match(new RegExp(`var ${tbl}\\s*=\\s*(\\{[^}]+\\})`))[1]}`)();
    const ln = ctx.findLine(upSrc, `var ${tbl}`);
    out[`effort:${key}`] = { en: obj.en, zhCN: obj['zh-CN'], def: `${upFile}:${ln}`, uses: ctx.findUsesInFiles(tbl, [upFile], `${upFile}:${ln}`) };
  }
  const sch = Function('_F', `return _F([${upSrc.match(/var SETTINGS_SCHEMA = _F\(\[([\s\S]*?)\]\);/)[1]}]);`)(Object.freeze);
  for (const s of sch) {
    out[`effort-schema:${s.key}:label`] = { en: s.labelEn, zhCN: s.label, def: `${upFile}:48`, uses: [`${upFile}:531`] };
    for (const opt of s.options) {
      out[`effort-schema:${s.key}:${opt.value}:label`] = { en: opt.labelEn, zhCN: opt.label, def: `${upFile}:49`, uses: [`${upFile}:531`] };
      out[`effort-schema:${s.key}:${opt.value}:hint`] = { en: opt.hintEn, zhCN: opt.hint, def: `${upFile}:49`, uses: [`${upFile}:531`] };
    }
  }
  const agEff = Function(`return {${upSrc.match(/var AG_EFFORT_LABELS = \{([^}]+)\}/)[1]}}`)();
  for (const [k, v] of Object.entries(agEff)) {
    out[`effort-label:${k}`] = { en: v, zhCN: '', def: `${upFile}:12`, uses: ctx.findUsesInFiles('AG_EFFORT_LABELS', [upFile], `${upFile}:12`) };
  }

  const p9File = 'vendor/periodic-picker/periodic-i18n-9loc.js';
  const p9Mod = ctx.requireCjs(p9File);
  const p9En = p9Mod.PACKS.en, p9Zh = p9Mod.PACKS['zh-CN'];
  const ppFile = 'vendor/periodic-picker/periodic-picker.js';
  const p9Uses = (sec) => sec === 'groups'
    ? [`${ppFile}:1901`, `${p9File}:307`]
    : ctx.findUsesInFiles(sec, ['vendor/periodic-picker/'], `${p9File}:97`, 4);
  for (const sec of ['groups', 'eff', 'elTag', 'elLore', 'auxTag']) {
    for (const [k, v] of Object.entries(p9En[sec] || {})) {
      out[`periodic9:${sec}:${k}`] = { en: v, zhCN: p9Zh[sec]?.[k] ?? '', def: `${p9File}:97`, uses: p9Uses(sec) };
    }
  }
  for (const sec of ['elScenes', 'auxScenes']) {
    for (const [k, arr] of Object.entries(p9En[sec] || {})) {
      arr.forEach((v, i) => {
        out[`periodic9:${sec}:${k}:${i}`] = { en: v, zhCN: p9Zh[sec]?.[k]?.[i] ?? '', def: `${p9File}:113`, uses: p9Uses(sec) };
      });
    }
  }

  const ppSrc = ctx.read(ppFile);
  const ppObj = Function(`${ppSrc.match(/var PP_I18N = \(function \(\) \{([\s\S]*?)\n    \}\)\(\);/)[1].replace(/var out = \{\};[\s\S]*?return out;\s*$/m, 'return { ks, rows };')}`)();
  ppObj.ks.forEach((k, i) => {
    const enVal = ppObj.rows.en.split('|')[i], zhVal = ppObj.rows['zh-CN'].split('|')[i];
    const uses = ctx.findPropOrCallUses(k, [ppFile], ['pk'], `${ppFile}:134`);
    if (k === 'orchLockedTags') {
      const eParts = enVal.split('~'), zParts = zhVal.split('~');
      eParts.forEach((ev, j) => { out[`pp:${k}:${j}`] = { en: ev, zhCN: zParts[j] ?? '', def: `${ppFile}:134`, uses }; });
    } else {
      out[`pp:${k}`] = { en: enVal, zhCN: zhVal, def: `${ppFile}:134`, uses };
    }
  });

  const bnFile = 'vendor/periodic-picker/bento-ui.js';
  const bn = Function(`return {${ctx.read(bnFile).match(/var BENTO_I18N = \{([\s\S]*?)\n    \};/)[1]}}`)();
  for (const [k, enVal] of Object.entries(bn.en || {})) {
    const zhVal = bn['zh-CN']?.[k];
    const uses = ctx.findPropOrCallUses(k, [bnFile, ppFile], ['bi', 'i18n', 'pk', 'packInit', 'pack'], `${bnFile}:41`);
    if (Array.isArray(enVal)) {
      enVal.forEach((v, i) => { out[`bento:${k}:${i}`] = { en: v, zhCN: zhVal?.[i] ?? '', def: `${bnFile}:41`, uses }; });
    } else {
      out[`bento:${k}`] = { en: enVal, zhCN: zhVal ?? '', def: `${bnFile}:41`, uses };
    }
  }

  const olFile = 'vendor/periodic-picker/oled-cyber-screen.js';
  const ol = Function(
    'ORCH_NON_PLANNER_LABEL_ZH', 'ORCH_NON_PLANNER_LABEL_EN', 'SYNC_BADGE_DEFAULT_ZH', 'SYNC_BADGE_DEFAULT_EN',
    `return {${ctx.read(olFile).match(/var OLED_I18N = \{([\s\S]*?)\n    \};/)[1]}}`
  )('NON-PLANNER · 编排态不可选', 'NON-PLANNER · LOCKED IN ORCH', '已同步会话', 'SYNCED');
  for (const [k, enVal] of Object.entries(ol.en || {})) {
    out[`oled:${k}`] = { en: enVal, zhCN: ol['zh-CN']?.[k] ?? '', def: `${olFile}:325`, uses: ctx.findPropOrCallUses(k, [olFile], ['oi', 'i18n', 'pack'], `${olFile}:325`) };
  }

  const p2File = 'vendor/periodic-picker/periodic-2d-view.js';
  const p2Mod = ctx.requireCjs(p2File);
  const p2En = p2Mod.I18N_PACKS.en, p2Zh = p2Mod.I18N_PACKS['zh-CN'];
  for (const [k, enVal] of Object.entries(p2En || {})) {
    if (k === 'orchShort') continue;
    const zhVal = p2Zh?.[k];
    const uses = k === 'groups' ? [`${p2File}:389`] : ctx.findPropOrCallUses(k, ['vendor/periodic-picker/periodic-2d-'], ['pk'], `${p2File}:44`);
    if (enVal && typeof enVal === 'object') {
      for (const [sk, sv] of Object.entries(enVal)) out[`p2d:${k}:${sk}`] = { en: sv, zhCN: zhVal?.[sk] ?? '', def: `${p2File}:44`, uses };
    } else {
      out[`p2d:${k}`] = { en: enVal, zhCN: zhVal ?? '', def: `${p2File}:44`, uses };
    }
  }

  const mcFile = 'vendor/periodic-picker/model-catalog.js';
  const mcMod = ctx.requireCjs(mcFile);
  for (const [k, v] of Object.entries(mcMod.EFFORT_LABELS || {})) out[`catalog:eff:${k}`] = { en: v, zhCN: mcMod.EFFORT_LABELS_ZH?.[k] ?? '', def: `${mcFile}:49`, uses: [`${mcFile}:49`] };
  for (const [k, v] of Object.entries(mcMod.GROUP_META || {})) out[`catalog:group:${k}`] = { en: v.en, zhCN: v.zh, def: `${mcFile}:260`, uses: [`${mcFile}:260`] };
  for (const [k, v] of Object.entries(mcMod.ELEMENT_LORE || {})) out[`catalog:lore:${k}`] = { en: v.en, zhCN: v.zh, def: `${mcFile}:273`, uses: [`${mcFile}:273`, `${ppFile}:2125`] };
  for (const ax of mcMod.RADAR_AXES || []) {
    out[`catalog:radar:${ax.key}`] = { en: ax.en, zhCN: ax.zh, def: `${mcFile}:491`, uses: [`${mcFile}:491`] };
    out[`catalog:radarVert:${ax.key}`] = { en: ax.vertexEn, zhCN: ax.vertexZh, def: `${mcFile}:491`, uses: [`${mcFile}:491`] };
  }
  for (const [k, p] of Object.entries(mcMod.ELEMENT_SPEC_PROFILES || {})) {
    out[`catalog:elSpec:${k}:tagline`] = { en: p.taglineEn, zhCN: p.taglineZh, def: `${mcFile}:606`, uses: [`${mcFile}:1665`] };
    (p.scenesEn || []).forEach((s, i) => { out[`catalog:elSpec:${k}:scene:${i}`] = { en: s, zhCN: p.scenesZh?.[i] ?? '', def: `${mcFile}:606`, uses: [`${mcFile}:1665`] }; });
  }
  for (const ax of mcMod.AUX_MODEL_PRESETS || []) {
    out[`catalog:aux:${ax.id}:tagline`] = { en: ax.taglineEn, zhCN: ax.taglineZh, def: `${mcFile}:684`, uses: [`${mcFile}:1215`] };
    (ax.scenesEn || []).forEach((s, i) => { out[`catalog:aux:${ax.id}:scene:${i}`] = { en: s, zhCN: ax.scenesZh?.[i] ?? '', def: `${mcFile}:684`, uses: [`${mcFile}:1215`] }; });
  }
  return out;
}
