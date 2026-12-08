// Channel 1 runtime locale slice, incremental configRefresh template & main injection shell builder
'use strict';

const fs = require('fs');
const path = require('path');
const { getFileSig, serializeJsonForEval } = require('../utils/fs-safe.cjs');
const {
  STYLE_ID,
  LEGACY_STYLE_ID,
  SETTING_BINDING,
  DEFAULT_CONFIG,
  isPerformanceModeExplicit,
  wasPerformanceModeAuto,
  reconcileConfigAliases,
} = require('../config/schema.cjs');
const { minifySingleSource } = require('./js-string-pool.cjs');

// Minimal runtime i18n keys consumed by Ch1 itself (deferred channels inject their own UI slices)
const CH1_RUNTIME_UI_KEYS = Object.freeze([
  'optHost', 'optLightAlabaster', 'optLightCrystal', 'optMotionOff', 'optMotionStandard', 'optMotionSubtle',
  'optMotionUltra', 'optObsidian', 'optWarm', 'studioPlaceholder',
]);

const HOME_STUDIO_UI_KEYS = Object.freeze([
  'cacheRead', 'cacheShort', 'fiveHourLabel',
  'homeLocalOnlyTag', 'homeLocalScopeNote', 'homeScopeActive', 'homeScopeActiveCount', 'homeScopeAll', 'homeScopeArchivedCount', 'homeScopeHistoryNote',
  'kpiCacheHit', 'kpiCalls', 'kpiDays', 'kpiFavModel', 'kpiSessions', 'kpiTokens',
  'noModelUsage', 'quotaEmptyHint', 'quotaLoading', 'quotaPoolsTitle', 'refreshBtnTitle', 'sessionsUnit',
  'showLess', 'subagentsUnit', 'swarmBadge',
  'tabModels', 'tabOverview', 'tabQuotas', 'thinkingEllipsis', 'tokenUnit', 'tokensInShort', 'tokensOutShort',
  'weeklyLabel', 'workspaceAll', 'workspaceFilterAria',
]);

const WORKBENCH_ENHANCER_UI_KEYS = Object.freeze(['sidebarLessLabel', 'sidebarMoreLabel']);
const EFFORT_UI_KEYS = Object.freeze(['effortTitle']);

const _sharedLocalesCache = new Map();

function loadLocalesModuleForRoot(rootDir) {
  const locPath = path.join(rootDir, 'i18n-locales.js');
  if (!fs.existsSync(locPath)) return null;
  try {
    const sig = getFileSig(locPath);
    const cached = _sharedLocalesCache.get(locPath);
    if (cached && cached.sig === sig && cached.mod) return cached.mod;
    try { delete require.cache[require.resolve(locPath)]; } catch {}
    const mod = require(locPath);
    _sharedLocalesCache.set(locPath, { sig, mod });
    return mod;
  } catch {
    return null;
  }
}

function extractLocaleKeysForLang(mod, langId, keys) {
  if (!mod || !Array.isArray(keys) || !keys.length) return {};
  const src =
    typeof mod.getUiStrings === 'function'
      ? mod.getUiStrings(langId)
      : typeof mod.getRuntimeUiSlice === 'function'
        ? mod.getRuntimeUiSlice(langId)?.strings
        : null;
  if (!src || typeof src !== 'object') return {};
  const out = {};
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (typeof src[k] === 'string') out[k] = src[k];
  }
  return out;
}

function resolveDeferredPrimaryLang(rawLang, detectSystemUiLocale) {
  const s = typeof rawLang === 'string' ? rawLang.trim().toLowerCase() : '';
  if (!s || s === 'auto') {
    let hint = '';
    if (typeof detectSystemUiLocale === 'function') {
      try { hint = String(detectSystemUiLocale() || ''); } catch {}
    }
    if (!hint) {
      try { hint = String(Intl.DateTimeFormat().resolvedOptions().locale || ''); } catch {}
    }
    const stripped = hint.trim().split(/[.@]/)[0];
    return { isAuto: true, primary: normalizeLangIdNode(stripped, 'vi') };
  }
  return { isAuto: false, primary: normalizeLangIdNode(s, 'en') };
}

// Build a compact self-contained IIFE that merges deferred channel locale keys into globalThis.__agCsChanUi
// and wraps Ch1's lite __agCsLocales shim when full Ch9 locales have not loaded yet.
function buildDeferredChannelUiSliceExpr(rootDir, config, keys, detectSystemUiLocale = null) {
  if (!Array.isArray(keys) || !keys.length) return '';
  const mod = loadLocalesModuleForRoot(rootDir);
  if (!mod) return '';
  const rawLang = (config && (config.language || config.lang)) || 'auto';
  const { isAuto, primary } = resolveDeferredPrimaryLang(rawLang, detectSystemUiLocale);
  const pObj = extractLocaleKeysForLang(mod, primary, keys);
  const altLang = isAuto && primary !== 'en' ? 'en' : '';
  const altObj = altLang ? extractLocaleKeysForLang(mod, altLang, keys) : null;
  const activeKeys = keys.filter((k) => typeof pObj[k] === 'string' || typeof altObj?.[k] === 'string');
  if (!activeKeys.length) return '';
  const vals = { [primary]: activeKeys.map((k) => pObj[k] ?? '') };
  if (altObj) vals[altLang] = activeKeys.map((k) => altObj[k] ?? '');
  const keysStr = serializeJsonForEval(activeKeys.join(','));
  const valsJson = serializeJsonForEval(vals);
  const actJson = serializeJsonForEval(primary);
  return `((G,A,K,V)=>{const c=G.__agCsChanUi||(G.__agCsChanUi={}),g=x=>{const u=G.__agCsChanUi,k=(typeof x==='string'&&x)||u._act||'vi';return u[k]||u[u._act]||u.vi||u.en};c._act=A;for(const l in V){const d=c[l]||(c[l]={}),a=V[l];for(let i=0;i<K.length;i++)if(a[i])d[K[i]]=a[i]}const L=G.__agCsLocales;if(L&&!L.__isFullLocales&&!L.UI_TABLE&&!L.__chanWrapped&&typeof L.getUiStrings==='function'){const o=L.getUiStrings.bind(L);L.getUiStrings=x=>Object.assign({},o(x)||{},g(x)||{});L.__chanWrapped=!0}else if(!L)G.__agCsLocales={getUiStrings:x=>Object.assign({},g(x)||{})}})(globalThis,${actJson},${keysStr}.split(','),${valsJson});`;
}

function normalizeLangIdNode(rawLang, fallback = 'en') {
  const raw = typeof rawLang === 'string' ? rawLang.trim().toLowerCase().replace(/_/g, '-') : '';
  if (!raw || raw === 'auto') return fallback;
  if (
    raw === 'vi' ||
    raw.startsWith('vi-') ||
    raw === 'vietnamese' ||
    raw === 'tieng viet' ||
    raw === 'tieng-viet' ||
    raw === 'tiếng việt' ||
    raw === 'tiếng-việt'
  ) {
    return 'vi';
  }
  if (raw === 'en' || raw.startsWith('en-') || raw === 'english') return 'en';
  return fallback;
}

function extractSingleLangRuntimeSlice(mod, langId) {
  if (!mod) return {};
  const src =
    typeof mod.getRuntimeUiSlice === 'function'
      ? mod.getRuntimeUiSlice(langId)?.strings
      : typeof mod.getUiStrings === 'function'
        ? mod.getUiStrings(langId)
        : null;
  if (!src || typeof src !== 'object') return {};
  const out = {};
  for (let i = 0; i < CH1_RUNTIME_UI_KEYS.length; i++) {
    const k = CH1_RUNTIME_UI_KEYS[i];
    if (typeof src[k] === 'string') out[k] = src[k];
  }
  return out;
}

function createCh1Templates({
  rootDir = path.resolve(__dirname, '..', '..'),
  pluginVersion,
  readConfig,
  resolveCurrentBundleCodeHash,
  detectSystemUiLocale,
}) {
  let _localesFreshCache = { sig: '', mod: null };
  let _diskPerfCache = { sig: '', exists: false, explicit: false, isAuto: false };
  const _configRefreshTemplates = new Map();
  let _injectWrapperTemplate = null;
  const DEFAULT_KEY_COUNT = Object.keys(DEFAULT_CONFIG).length;

  function readDiskPerfExplicitState() {
    const cfgPath = path.join(rootDir, 'config.json');
    try {
      const st = fs.statSync(cfgPath);
      if (!st.isFile()) {
        _diskPerfCache = { sig: '', exists: false, explicit: false, isAuto: false };
        return _diskPerfCache;
      }
      const sig = `${st.mtimeMs}:${st.size}:${st.ctimeMs}`;
      if (_diskPerfCache.sig === sig) return _diskPerfCache;
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const explicit = isPerformanceModeExplicit(raw);
      const isAuto = Boolean(
        raw &&
          typeof raw === 'object' &&
          !Array.isArray(raw) &&
          typeof raw.performanceMode === 'string' &&
          raw.performanceMode.trim().toLowerCase() === 'auto'
      );
      _diskPerfCache = { sig, exists: true, explicit, isAuto };
      return _diskPerfCache;
    } catch {
      _diskPerfCache = { sig: '', exists: false, explicit: false, isAuto: false };
      return _diskPerfCache;
    }
  }

  // Returns 0=explicitly locked, 1=unset default (low-end auto-defaults to performance), 2=explicit auto
  function resolvePerfModeAutoTag(config, rawInput = undefined) {
    if (rawInput !== undefined) {
      if (rawInput === null) {
        const disk = readDiskPerfExplicitState();
        return disk.explicit ? 0 : disk.isAuto ? 2 : 1;
      }
      if (typeof rawInput === 'object' && !Array.isArray(rawInput)) {
        if (rawInput.perfModeExplicit === true || rawInput.perfModeAuto === false) return 0;
        if (rawInput.perfModeAuto === true) return 1;
        if (!Object.prototype.hasOwnProperty.call(rawInput, 'performanceMode')) return 0;
        if (isPerformanceModeExplicit(rawInput)) return 0;
        const rv = typeof rawInput.performanceMode === 'string' ? rawInput.performanceMode.trim().toLowerCase() : '';
        return rv === 'auto' ? 2 : 1;
      }
      return 0;
    }
    if (!config || typeof config !== 'object') {
      const disk = readDiskPerfExplicitState();
      return disk.explicit ? 0 : disk.isAuto ? 2 : 1;
    }
    if (config.perfModeExplicit === true || config.perfModeAuto === false) return 0;
    if (config.perfModeAuto === true) return 1;
    if (wasPerformanceModeAuto(config)) return 2;
    if (!Object.prototype.hasOwnProperty.call(config, 'performanceMode')) return 1;
    const raw = typeof config.performanceMode === 'string' ? config.performanceMode.trim().toLowerCase() : '';
    if (!raw) return 1;
    if (raw === 'auto') return 2;
    if (raw !== 'balanced') return 0;
    // performanceMode === 'balanced': distinguish default object filled by readConfig() from explicit balanced setting
    const keyCount = Object.keys(config).length;
    if (keyCount < DEFAULT_KEY_COUNT) return 0;
    const disk = readDiskPerfExplicitState();
    return disk.explicit ? 0 : disk.isAuto ? 2 : 1;
  }

  function loadLocalesModuleFresh() {
    const locPath = path.join(rootDir, 'i18n-locales.js');
    if (!fs.existsSync(locPath)) return null;
    try {
      const sig = getFileSig(locPath);
      if (_localesFreshCache.sig === sig && _localesFreshCache.mod) {
        return _localesFreshCache.mod;
      }
      try { delete require.cache[require.resolve(locPath)]; } catch {}
      const mod = require(locPath);
      _localesFreshCache = { sig, mod };
      return mod;
    } catch {
      return null;
    }
  }

  function resolveSystemLangNode(hostLocaleHint = null) {
    const sysLocale = hostLocaleHint || detectSystemUiLocale();
    const stripped = String(sysLocale || '').trim().split(/[.@]/)[0];
    return normalizeLangIdNode(stripped, 'vi');
  }

  // Build compact runtime dict for Ch1 bootCfg (active locale + en fallback for auto; columnar layout avoids duplicate keys)
  function buildRuntimeUiSlicePayload(config) {
    const mod = loadLocalesModuleFresh();
    if (!mod) return null;
    const rawLang = (config && (config.language || config.lang)) || 'auto';
    const isAuto = String(rawLang).trim().toLowerCase() === 'auto';
    const primary = isAuto ? resolveSystemLangNode() : normalizeLangIdNode(rawLang, 'en');
    const pObj = extractSingleLangRuntimeSlice(mod, primary);
    const enObj = isAuto && primary !== 'en' ? extractSingleLangRuntimeSlice(mod, 'en') : null;
    const keys = CH1_RUNTIME_UI_KEYS.filter((k) => typeof pObj[k] === 'string' || typeof enObj?.[k] === 'string');
    const vals = { [primary]: keys.map((k) => pObj[k] ?? '') };
    if (enObj) vals.en = keys.map((k) => enObj[k] ?? '');
    const pmAuto = resolvePerfModeAutoTag(config);
    return pmAuto ? { active: primary, keys, vals, pmAuto } : { active: primary, keys, vals };
  }

  const REFRESH_ALIAS_PAIRS = [
    ['lang', 'language'], ['homeMode', 'homeLayout'], ['ripple', 'homeRipple'],
    ['composer', 'composerRestyle'], ['promptStyle', 'placeholderStyle'], ['sidebar', 'sidebarRestyle'],
  ];

  // Safe single-quoted JS string literal (keeps '"' unescaped to save bytes on embedded JSON)
  const SQ_MAP = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '</': '<\\/', '\u2028': '\\u2028', '\u2029': '\\u2029' };
  const quoteSingleJs = (str) => `'${str.replace(/[\\'\n\r\u2028\u2029]|<\//g, (m) => SQ_MAP[m])}'`;

  // Pure-JS printable-ASCII hybrid packer (Stage 1: 1-byte BPE; Stage 2: base-85 LZ77; 0 eval, 0 CJK, 100% lossless)
  function packRefreshBlobInit(text) {
    const plain = `k=${quoteSingleJs(text)}.split('\\n')`;
    const escCands = ['~', '!', '$', '#', '%', '&'].filter((ch) => !text.includes(ch));
    if (!escCands.length) return plain;

    const enc85 = (v) => String.fromCharCode(v + 40 + (v >= 52 ? 1 : 0));
    const packVariant = (useShortEsc) => {
      const lzEsc = escCands[0];
      const lzShortEsc = useShortEsc && escCands.length >= 2 ? escCands[1] : '';
      const used = new Set([lzEsc.charCodeAt(0)]);
      if (lzShortEsc) used.add(lzShortEsc.charCodeAt(0));
      for (let i = 0; i < text.length; i++) used.add(text.charCodeAt(i));
      const free = [];
      for (let c = 33; c <= 126; c++) {
        if (c !== 39 && c !== 60 && c !== 92 && !used.has(c)) free.push(String.fromCharCode(c));
      }

      let cur = text;
      const rules = [];
      const sep = free.length >= 2 ? free.shift() : '';
      if (sep) {
        for (const tok of free) {
          const counts = new Map();
          for (let len = 2; len <= 14; len++) {
            for (let i = 0; i <= cur.length - len; i++) {
              const sub = cur.slice(i, i + len);
              if (!sub.includes(sep)) counts.set(sub, (counts.get(sub) || 0) + 1);
            }
          }
          let bestSub = '', bestSaving = 0;
          for (const [sub, rawCnt] of counts) {
            if (rawCnt < 2 || rawCnt * (sub.length - 1) - (sub.length + 2) <= bestSaving) continue;
            let cnt = 0, pos = 0;
            while ((pos = cur.indexOf(sub, pos)) !== -1) { cnt++; pos += sub.length; }
            const saving = cnt * (sub.length - 1) - (sub.length + 2);
            if (saving > bestSaving || (saving === bestSaving && sub.length > bestSub.length)) {
              bestSaving = saving;
              bestSub = sub;
            }
          }
          if (bestSaving < 3) break;
          cur = cur.split(bestSub).join(tok);
          rules.push(tok + bestSub);
        }
      }

      const n = cur.length;
      const scanWin = (idx, minL, maxW, maxL, isShort) => {
        let gain = 0, len = 0, dist = 0, short = isShort;
        const cap = Math.min(maxL, n - idx);
        if (idx === 0 || cap < minL) return { gain, len, dist, short };
        const winStart = Math.max(0, idx - maxW);
        const needle = cur.slice(idx, idx + minL);
        let pos = cur.lastIndexOf(needle, idx - 1);
        while (pos >= winStart) {
          let l = minL;
          while (l < cap && cur.charCodeAt(pos + l) === cur.charCodeAt(idx + l)) l++;
          const useS = isShort || (Boolean(lzShortEsc) && idx - pos <= 85 && l <= 88);
          const g = l - (useS ? 3 : 4);
          if (g > gain) { gain = g; len = l; dist = idx - pos; short = useS; if (l === cap) break; }
          if (pos === 0) break;
          pos = cur.lastIndexOf(needle, pos - 1);
        }
        return { gain, len, dist, short };
      };
      const findBest = (idx) => {
        const far = scanWin(idx, 5, 7224, 89, false);
        if (!lzShortEsc) return far;
        const sh = scanWin(idx, 4, 85, 88, true);
        return sh.gain > far.gain ? sh : far;
      };

      const out = [];
      for (let i = 0; i < n;) {
        const m = findBest(i);
        if (m.gain > 0) {
          if (i + 1 < n && findBest(i + 1).gain > m.gain + 1) { out.push(cur[i++]); continue; }
          const d = m.dist - 1;
          if (m.short) out.push(lzShortEsc, enc85(d), enc85(m.len - 4));
          else out.push(lzEsc, enc85(Math.floor(d / 85)), enc85(d % 85), enc85(m.len - 5));
          i += m.len;
        } else out.push(cur[i++]);
      }
      const dictStr = rules.length ? rules.reverse().join(sep) : '';
      const bpeLoop = dictStr
        ? `for(let r of ${quoteSingleJs(dictStr)}.split(${quoteSingleJs(sep)}))s=s.split(r[0]).join(r.slice(1));`
        : '';
      const pLit = quoteSingleJs(out.join(''));
      const eLit = quoteSingleJs(lzEsc);
      if (lzShortEsc) {
        const sLit = quoteSingleJs(lzShortEsc);
        return `p=${pLit},s='',g=j=>(j=p.charCodeAt(j))-40-(j>92);for(let i=0;i<p.length;i++){let q=p[i];if(q==${eLit}||q==${sLit}){let a=q==${sLit},d=(a?g(++i):g(++i)*85+g(++i))+1,l=g(++i)+(a?4:5);for(;l--;)s+=s.at(-d)}else s+=q}${bpeLoop}let k=s.split('\\n')`;
      }
      return `p=${pLit},s='',g=j=>(j=p.charCodeAt(j))-40-(j>92);for(let i=0;i<p.length;i++)if(p[i]==${eLit}){let d=g(++i)*85+g(++i)+1,l=g(++i)+5;for(;l--;)s+=s.at(-d)}else s+=p[i];${bpeLoop}let k=s.split('\\n')`;
    };

    let best = plain;
    for (const flag of escCands.length >= 2 ? [false, true] : [false]) {
      const cand = packVariant(flag);
      if (Buffer.byteLength(cand, 'utf8') < Buffer.byteLength(best, 'utf8')) best = cand;
    }
    return best;
  }

  function buildConfigRefreshPlan(flags = 31) {
    const mask = typeof flags === 'number' ? flags & 31 : 31;
    const cached = _configRefreshTemplates.get(mask);
    if (cached) return cached;

    const rows = [];
    const rowIdx = {};
    const addRow = (name, sel, attrs, globs) => { rowIdx[name] = rows.length + 1; rows.push(`${sel};${attrs};${globs}`); };
    addRow('tel', '', '', '__agPrismCapsuleSkin,__agCsPulseBridgeInst');
    addRow('eff', '', '', '__agOrchCrystalPanel,__agPrismModelSync,__agEffortSliderI18n');
    if (mask & 8) addRow('sb', '', 'data-ag-prism-mode,data-ag-prism-chat-kind,data-ag-prism-chat-telemetry,data-ag-cs-space,data-ag-cs-space-palette,data-ag-cs-space-accent', '__agPrismSidebar,__agPrismSidebarModals,__agPrismSidebarI18n');
    if (mask & 4) addRow('ms', '#ag-prism-mascot-hop-style,.ag-prism-mascot-hop-layer', 'data-ag-cs-has-crab,data-ag-cs-mascot-drag', '__agDualMascotRig,__agPrismMascotArt,__agPrismMascotHop,__agPrismMascotRigCore');
    if (mask & 2) addRow('hs', '#ag-prism-studio-v101-css,.ag-cs-home-panel-seat,.ag-cs-home-panel', 'data-ag-prism-scope', '__agPrismHomeStudioPanel,__agHomeStudioPanel,__agPrismHomeStorage,__agCsUsageCore');
    if (mask & 1) addRow('pp', '#ag-prism-periodic-stub-css,#ag-prism-periodic-picker-css,#ag-prism-periodic-picker-root,.ag-pp-hold-ring,.ag-pp-mini-keycap', 'data-ag-prism-periodic-picker,data-ag-pp-open,data-ag-pp-holding', '__agPrismPeriodicStub,__agPrismPeriodicStubFactory,__agPrismPeriodicPicker,__agPrismPeriodicPickerFactory,__agPrismKeyboard3D,__agPrismPeriodicKeyboard3D,__agPrismOledScreen,__agPrismGrainAssets,__agPeriodicPendingOpen,__agPeriodicFullLoaded,__agPeriodicStubHash,__agPeriodic2dStyle,__agPeriodic2dView,__agPeriodic2dPicker,__agPeriodicAudioFx,__agPeriodicModelCatalog,__agPeriodicHostBridge,__agPeriodicOrchLiveBadge,__agPeriodicMockHost,__agPeriodicBentoUi,__agPeriodicPbrGrainAssets,__agPeriodicOledScreen,__agPeriodicKeyboard3D,__agPeriodicKeyboard3DMath,__agPeriodicKeyboard3DChassis,__agPeriodicKeyboard3DTextures,__agPeriodicPickerDeck,__prismPickerMode');
    if (mask & 16) addRow('re', '.ag-cs-ripple-host,.ag-cs-ripple-layer', '', '__agPrismRippleEngine,__agPrismRippleWorker,__agCsRippleCore,__agPrismHomeRippleHost');
    let msStageIdx = -1;
    if (mask & 4) { msStageIdx = rows.length + 1; rows.push('.ag-cs-crab,.ag-cs-dual-stage,.ag-cs-crab-stage,.ag-cs-mascot-stage,.ag-v2-mascot-stage,.ag-v2-habitat-prop'); }

    const dict = [];
    const I = (s) => { let idx = dict.indexOf(s); if (idx < 0) { idx = dict.length; dict.push(s); } return idx; };
    const iSync = I('sync'), iDest = I('destroy'), iDisp = I('dispose'), iRem = I('remove');
    const iTel = I('Telemetry'), iEff = I('EffortSlider'), iCtx = I('ContextMenu'), iIdf = I('InlineDiff');
    const iOmn = I('Omni'), iOmM = I('OmniServerMeta'), iSb = I('Sidebar'), iSbM = I('SidebarMeta');
    const iPp = I('ProjectPartitions'), iCg = I('ContextGuard'), iCd = I('ComposerDrafts'), iHp = I('HostPerf'), iHm = I('HostMediaReclaim'), iDb = I('DomBus'), iRm = I('ApplyIgnoreReducedMotion');
    const iSbAttr = I('data-ag-prism-sidebar-studio'), iPfAttr = I('data-ag-cs-perf-mode');
    const iTelK = I('telemetryModule'), iEffK = I('effortSliderModule'), iCtxK = I('contextMenu');
    const iOmnK = I('omniModule'), iSbK = I('sidebarStudio'), iPpK = I('projectPartitions'), iCgK = I('contextGuard'), iCdK = I('composerDrafts'), iHpK = I('hostPerf'), iIdfK = I('inlineDiffModule');
    const iPfK = I('performanceMode'), iRmK = I('ignoreReducedMotion');
    const iDetTel = I('detachTelemetry'), iSynTel = I('syncTelemetry');
    const iAppPf = I('applyPerformanceMode');
    const iRemAttr = I('removeAttribute'), iSetAttr = I('setAttribute');
    const iPulseInst = I('__agCsPulseBridgeInst'), iDomBusG = I('__agDomBus'), iResAuto = I('resolveAutoBootPerfMode');
    const iQsa = I('querySelectorAll'), iDocEl = I('documentElement');
    const iHomeLay = mask & 18 ? I('homeLayout') : -1;
    const hlDecl = (mask & 18) === 18 ? `L=E(${iHomeLay}),` : '';
    const hlRef = (mask & 18) === 18 ? 'L' : `E(${iHomeLay})`;

    const sb = mask & 8 ? `let u=()=>S(${iSb},P(${iSbM}));E(${iSbK})!='on'?(u(),Z(${iSb}),R(${rowIdx.sb})):u();` : `S(${iSb},P(${iSbM}));`;
    const ms = mask & 4 ? `if(c(e.mascot)){C(M(${I('__agDualMascotRig')}),${iDisp});C(P(${I('MascotHop')}),${iDisp});C(b,${iSync});Q(k[${msStageIdx}],x=>{C(x[m[${I('__agMascotApi')}]],${iDisp});C(x,${iRem})});Q('['+m[${I('data-ag-cs-crab-anchor')}]+']',x=>C(x,${iRemAttr},m[${I('data-ag-cs-crab-anchor')}]));R(${rowIdx.ms})}` : '';
    const hs = mask & 2 ? `if(${hlRef}&&${hlRef}!='studio'){C(b,${I('detachHomeStudio')});R(${rowIdx.hs})}` : '';
    const pp = mask & 1 ? `if(N(${I('periodicModelPicker')})){Z(${I('PeriodicStub')});Z(${I('PeriodicPicker')});R(${rowIdx.pp})}` : '';
    const iAmb = mask & 16 ? I('ambientIntensity') : -1;
    const re = mask & 16 ? `if(!(${hlRef}!='off'&&(E(${I('homeRipple')})!==!1||E(${I('homeGlow')})!==!1))&&!(E(${I('convRipple')})&&E(${I('convRipple')})!='off')&&(N(${iAmb})||E(${iAmb})=='0')){C(b,${I('detachRippleEngine')});C(P(${I('RippleWorker')}),${I('disposeAll')});R(${rowIdx.re})}` : '';
    const dictRowIdx = rows.length + 1;
    rows.push(dict.join(','));

    const tailTpl =
      `,m=k[${dictRowIdx}].split(','),d={...JSON.parse(k[0]),__AG_REF_PAL__"codeHash":__AG_REF_HASH__,__fromFile:__AG_REF_FF__},V=__AG_REF_VER__,W=window,D=document,G=globalThis,b=W.__agPrism||W.__agClaudeStyle;` +
      `if(!(b&&b.version===V&&b.codeHash===d.codeHash&&typeof b.refreshConfig=='function'))return{refreshed:!1};` +
      `let c=v=>v=='off'||v===!1,T=g=>{try{g()}catch{}},C=(o,i,...a)=>T(()=>o[m[i]](...a)),M=i=>W[m[i]]||G[m[i]],r={refreshed:!0,version:V};` +
      `if(d.__pmAuto)C(M(${iDomBusG}),${iResAuto},d,W);` +
      `if(b.refreshConfig(d)===!1)return{...r,skippedStale:!0};` +
      `let e=b.getState?.()?.cfg||d,h=D[m[${iDocEl}]],E=i=>e[m[i]],N=i=>c(E(i)),${hlDecl}Q=(s,f)=>T(()=>D[m[${iQsa}]]?.(s)?.forEach?.(f)),P=i=>W['__agPrism'+m[i]],S=(i,a)=>C(P(i),${iSync},e,a??null),Y=i=>C(P(i),${iSync},e),Z=i=>C(P(i),${iDest}),O=(k,i)=>E(k)=='on'||E(k)===!0?Y(i):Z(i),F=(s,f)=>s&&s.split(',').forEach(f),A=(i,v)=>h&&h[m[${iSetAttr}]](m[i],v),` +
      `R=i=>T(()=>{let[s,a,g]=k[i].split(';');s&&Q(s,x=>C(x,${iRem}));h&&F(a,x=>C(h,${iRemAttr},x));F(g,x=>T(()=>{delete W[x];delete G[x]}))});` +
      `N(${iTelK})?(C(b,${iDetTel}),Z(${iTel}),C(M(${iPulseInst}),${iDest}),R(1)):(Y(${iTel}),C(b,${iSynTel}));` +
      `N(${iEffK})?(Z(${iEff}),R(2)):Y(${iEff});` +
      `N(${iCtxK})&&Z(${iCtx});N(${iIdfK})?Z(${iIdf}):Y(${iIdf});E(${iOmnK})=='off'?Z(${iOmn}):S(${iOmn},P(${iOmM}));` +
      sb + ms + hs + pp + re +
      `O(${iPpK},${iPp});O(${iCgK},${iCg});O(${iCdK},${iCd});N(${iHpK})?(Z(${iHp}),Z(${iHm})):Y(${iHp});A(${iSbAttr},E(${iSbK})=='on'?'on':'off');` +
      `T(()=>{let f=E(${iPfK}),u=P(${iDb});u?.[m[${iAppPf}]]?u[m[${iAppPf}]](f,D,W):f&&A(${iPfAttr},f=='eco'?'performance':f=='auto'?'balanced':f);P(${iRm})?.(!!E(${iRmK}))});` +
      `return r})()`;

    const plan = { rows, tailTpl };
    _configRefreshTemplates.set(mask, plan);
    return plan;
  }

  function getConfigRefreshTemplate(flags = 31) {
    const { rows, tailTpl } = buildConfigRefreshPlan(flags);
    return `(()=>{let ${packRefreshBlobInit(['{}', ...rows].join('\n'))}${tailTpl}`.replace('__AG_REF_PAL__', '');
  }

  function buildConfigRefreshExpression(customConfig, extraMeta = null) {
    const config = customConfig ? reconcileConfigAliases(customConfig) : readConfig();
    const codeHash = resolveCurrentBundleCodeHash();
    const omitUiSlice = Boolean(extraMeta && typeof extraMeta === 'object' && extraMeta.omitUiSlice === true);
    let cleanExtraMeta = null;
    if (extraMeta && typeof extraMeta === 'object') {
      const { omitUiSlice: _dropOmit, ...rest } = extraMeta;
      if (Object.keys(rest).length > 0) cleanExtraMeta = rest;
    }
    const hasOwn = (o, k) => Boolean(o && Object.prototype.hasOwnProperty.call(o, k));
    const hasExplicitLang = !omitUiSlice && (!customConfig || hasOwn(config, 'language') || hasOwn(config, 'lang'));
    const uiSlice = hasExplicitLang ? buildRuntimeUiSlicePayload(config) : null;
    const pmAuto = resolvePerfModeAutoTag(config, customConfig ? customConfig : null);
    const sbOff = config.sidebarStudio === 'on' ? 0 : 8;
    const msOff = hasOwn(config, 'mascot') && config.mascot !== 'off' && config.mascot !== false ? 0 : 4;
    const hsOff = (config.homeLayout || config.homeMode) === 'studio' ? 0 : 2;
    const ppOff = hasOwn(config, 'periodicModelPicker') && config.periodicModelPicker !== 'off' && config.periodicModelPicker !== false ? 0 : 1;
    const hasRippleKeys = hasOwn(config, 'homeLayout') || hasOwn(config, 'homeMode') || hasOwn(config, 'homeRipple') || hasOwn(config, 'homeGlow') || hasOwn(config, 'convRipple') || hasOwn(config, 'ambientIntensity');
    const rippleOn =
      ((config.homeLayout || config.homeMode || 'studio') !== 'off' && (config.homeRipple !== false || config.homeGlow !== false)) ||
      (config.convRipple && config.convRipple !== 'off') ||
      (config.ambientIntensity !== 'off' && config.ambientIntensity !== false && config.ambientIntensity !== '0' && config.ambientIntensity !== 0);
    const reOff = hasRippleKeys && rippleOn ? 0 : 16;

    const compactCfg = { ...config };
    for (const [alias, canon] of REFRESH_ALIAS_PAIRS) {
      if (canon in compactCfg) delete compactCfg[alias];
    }
    const restObj = {
      ...compactCfg,
      ...(uiSlice ? { __uiSlice: uiSlice } : {}),
      ...(pmAuto ? { __pmAuto: pmAuto } : {}),
      ...(cleanExtraMeta || {}),
    };
    if (restObj.binding === SETTING_BINDING) delete restObj.binding;
    let palLiteral = '';
    if (typeof restObj.palette === 'string') {
      palLiteral = `"palette":${serializeJsonForEval(restObj.palette)},`;
      delete restObj.palette;
    }

    const { rows, tailTpl } = buildConfigRefreshPlan(reOff | sbOff | msOff | hsOff | ppOff);
    const kInit = packRefreshBlobInit([JSON.stringify(restObj), ...rows].join('\n'));
    return `(()=>{let ${kInit}${tailTpl}`
      .replace('__AG_REF_PAL__', () => palLiteral)
      .replace('__AG_REF_HASH__', () => serializeJsonForEval(codeHash))
      .replace('__AG_REF_FF__', '!0')
      .replace('__AG_REF_VER__', () => quoteSingleJs(pluginVersion));
  }

  function getInjectWrapperTemplate() {
    if (_injectWrapperTemplate) return _injectWrapperTemplate;
    // Main injection shell: pre-expanded compile-time CSS, adoptedStyleSheets manager, Repo/Usage sidecar bridge & host window guard
    const rawTpl = `(() => {
      const W = window, D = document, G = globalThis;
      const f = (v) => typeof v == 'function', S = (v) => typeof v == 'string', O = (v) => !!(v && typeof v == 'object');
      const T = (x) => { try { return x(); } catch {} }, p = (s) => s.split(','), j = (s, h) => p(s).map(h);
      const g = (i) => D.getElementById?.(i), Q = (s) => D.querySelectorAll?.(s) || [], q = (s) => T(() => D.querySelector(s));
      const V = ${JSON.stringify(pluginVersion)}, I = ${JSON.stringify(STYLE_ID)}, L = ${JSON.stringify(LEGACY_STYLE_ID)}, U = 'Sidecar daemon offline';
      let _ = null;
      const H = () => (_ ??= __AG_INJ_CSS__), A = () => W.__agPrism || W.__agClaudeStyle, M = () => W.__agPrismCssMgr;
      const K = () => {
        T(() => g(L)?.remove());
        T(() => { const o = W.__agClaudeStyle; if (o && (!W.__agPrism || Number(o.version) <= 2)) { f(o.destroy) && o.destroy(); delete W.__agClaudeStyle; } });
      };
      const E = () => {
        const k = __AG_INJ_CSSHASH__, v = M();
        if (v && v.cssHash == k && !v._disposed) return v;
        T(() => v?.destroy?.());
        const c = H(), C = W.CSSStyleSheet || (f(G.CSSStyleSheet) ? G.CSSStyleSheet : null), B = 'data-ag-cs-adopted';
        const u = () => f(D.adoptedStyleSheets?.[Symbol.iterator]), a = () => !!T(() => C && f(C.prototype?.replaceSync) && u()), l = () => Array.from(D.adoptedStyleSheets);
        let h = null;
        const d = () => { h && u() && T(() => { D.adoptedStyleSheets = l().filter((s) => s != h); }); };
        const y = (t, z) => {
          const r = D.head || D.documentElement; if (!r) return;
          let s = g(I); if (!s) { s = D.createElement('style'); s.id = I; }
          const w = (x, v) => { s.getAttribute?.(x) != v && s.setAttribute?.(x, v); };
          z ? (s.textContent && (s.textContent = ''), w(B, '1')) : (s.hasAttribute?.(B) && s.removeAttribute?.(B), s.textContent != t && (s.textContent = t));
          w('data-ag-cs-css-hash', k); w('data-ag-cs-flat', k + ':' + (z ? 0 : t.length));
          (s.parentNode != r || (!z && r.lastElementChild != s)) && r.appendChild(s);
        };
        const m = {
          cssHash: k, singlePack: !0, _disposed: !1,
          sync() {
            if (m._disposed) return m;
            const z = a(); m.mode = z ? 'adopted' : 'style'; m.activeKeys = ['all']; m.activeBytes = c.length;
            if (z) {
              if (!h) { h = new C(); h.replaceSync(c); }
              const x = l(); x.includes(h) || (D.adoptedStyleSheets = x.concat(h));
              y('', !0);
            } else d(), y(c, !1);
            return m;
          },
          destroy(o) {
            if (m._disposed) return;
            m._disposed = !0; d(); h = null; m.activeKeys = []; m.activeBytes = 0;
            T(() => { const s = g(I); s && (o?.keepStyleNode ? (s.textContent = '') : s.remove?.()); });
          },
        };
        return (W.__agPrismCssMgr = G.__agPrismCssMgr = m);
      };
      const N = () => { (D.head || D.documentElement) && (K(), E().sync()); };
      const J = (a) => {
        if (!a || a.__agCssMgrHooked) return;
        a.__agCssMgrHooked = !0;
        const o = M(), d = f(a.destroy) && a.destroy.bind(a);
        if (d) a.destroy = (...x) => { T(() => { const m = M(); m && !m._hold && (!o || m == o) && m.destroy?.(); }); return d(...x); };
      };
      const F = (x) => ({ ok: !1, ...x }), P = (v) => Promise.resolve(v), Z = F({ disposed: !0 }), Y = (e) => F({ error: e });
      const R = (k, n, t, e = Y, z = Z) => {
        const d = new Map(); let i = 0;
        const s = (m, w, x, b) => new Promise((r) => {
          if (!b && d.size >= n) return r(e('busy', 1));
          const c = ++i, v = x ? { r, t: null, ...x } : { r, t: null };
          v.a = (u = w) => { clearTimeout(v.t); v.t = setTimeout(() => { d.delete(c); r(t()); }, u); };
          v.a(); d.set(c, v);
          try { W[k](JSON.stringify(m(c))); } catch (u) { clearTimeout(v.t); d.delete(c); r(e(String(u?.message || u), 0)); }
        });
        const resolve = (c, r) => { const v = d.get(c); if (v) { clearTimeout(v.t); d.delete(c); v.r(r); } };
        const dispose = () => { for (const v of d.values()) { clearTimeout(v.t); v.r(z); } d.clear(); };
        return { d, s, resolve, b: { __prismBridgeReady: !0, resolve, dispose } };
      };
      const B = () => {
        const w = (x, b, r) => { W['__agPrism' + x + 'Bridge'] = b; W['__agPrism' + x + 'Resolve'] = r; };
        T(() => {
          if (W.__agPrismRepoBridge?.__prismBridgeReady) return;
          const k = '__agPrismRepoCall', t = 'status', c = R(k, 8, () => F({ timeout: !0, noRemote: !0, hasRemote: !1 }));
          const n = (v) => {
            const o = S(v) ? { action: v } : O(v) ? { ...v } : { action: t }, a = o.action || t;
            return f(W[k]) ? c.s((i) => ({ id: i, action: a, input: o }), a === 'archive-and-restart' || a === 'restore-archive' ? 30000 : 16000).then((r) => (r && !r.action ? { ...r, action: a } : r)) : P(F({ offline: !0, action: a, isGitRepo: !1, noRemote: !0, hasRemote: !1, branch: 'local', commit: V, shortHash: V, remoteUrl: '', hasUpdates: !1, upToDate: !0, updated: !1, message: U }));
          };
          const l = () => n({ action: 'pull' });
          Object.assign(n, c.b, { call: n, request: n, status: () => n({ action: t }), pull: l, sync: l });
          w('Repo', n, c.resolve);
        });
        T(() => {
          const u = W.__agPrismUsageBridge;
          if (u?.__prismBridgeReady && f(u.listSummaries)) return;
          T(() => u?.dispose?.());
          const k = '__agPrismUsageCall', z = (x) => F({ records: [], summaries: [], ...x });
          const c = R(k, 12, () => z({ timeout: !0 }), (e, b) => z(b ? { busy: !0 } : { error: e }), z({ disposed: !0 }));
          const r = (o, d = 18000) => (f(W[k]) ? c.s((i) => ({ id: i, ...o }), d) : P(z({ offline: !0 })));
          const y = Array.isArray, b = {
            ...c.b, isOnline: () => f(W[k]),
            fetchBatch: (o, d = 18000) => { const q = O(o) && !y(o), a = q ? o.items : o; return r({ action: (q && o.action) || 'fetch-batch', items: y(a) ? a : [], ...(q ? { includeSummaries: !!o.includeSummaries } : {}) }, d); },
            listSummaries: (d = 12000) => r({ action: 'list-summaries', items: [], includeSummaries: !0 }, d),
          };
          w('Usage', b, c.resolve);
        });
      };
      const m = (e) => {
        T(() => W.__agPrismRippleWorker?.disposeAll?.());
        j('__agPrismTelemetry,__agPrismEffortSlider,__agPrismOmni,__agPrismContextMenu' + (e ? ',' + e : ''), (k) => T(() => W[k]?.destroy?.()));
      };
      const s = () => {
        m('__agPrism,__agPrismInlineDiff,__agPrismPeriodicStub,__agPrismPeriodicPicker,__agPrismProjectPartitions,__agPrismContextGuard,__agPrismComposerDrafts,__agPrismHostPerf,__agPrismHostMediaReclaim,__agPrismCssMgr');
        T(() => {
          const e = D.documentElement;
          j('data-ag-prism-periodic-picker,data-ag-pp-open,data-ag-cs-model-menu', (a) => e?.removeAttribute?.(a));
          j('data-ag-cs-aux-dual,data-ag-cs-model-overlay', (a) => Q('[' + a + ']').forEach((n) => n.removeAttribute(a)));
          Q('.ag-cs-ctx-menu,.ag-cs-ctx-toast,.ag-cs-inline-diff-box,.ag-cs-diff-ctx-menu,.ag-pp-hold-ring,.ag-pp-mini-keycap').forEach((n) => n.remove());
        });
        j('__agPrismRepoBridge,__agPrismUsageBridge,__agPrismOmniBridge', (k) => T(() => W[k]?.dispose?.()));
        [I, L, ...p('ag-prism-settings-v101-css,ag-prism-studio-v101-css,ag-prism-omni-css,ag-prism-inline-diff-css,ag-prism-periodic-stub-css,ag-prism-periodic-picker-css')].map((i) => T(() => g(i)?.remove()));
        j('__agPrismCssMgr,__agPrismGuard,__agPrismRippleEngine,__agPrismPeriodicStub,__agPrismPeriodicStubFactory,__agPeriodicPendingOpen,__agPeriodicFullLoaded,__agPeriodicStubHash,__agPrismInlineDiff,__agPrismInlineDiffFactory,__agPrismInlineDiffResolve,__agPrismOmni,__agPrismContextMenu,__agPrism,__agClaudeStyle', (k) => { delete W[k]; delete G[k]; });
        j(',Factory,Ui,Host', (x) => { const k = '__agPrismProjectPartitions' + x; delete W[k]; delete G[k]; });
      };
      const r = () => String(D.readyState || '');
      const dm = () => !!T(() => { const c = D.body?.classList; return (c && (c.contains('theme-standalone') || c.contains('monaco-workbench'))) || q('.agy-shell,.agy-home,[data-testid="aux-pane-split"],[data-testid="conversation-view"],[data-testid="agent-input-box"],[data-testid="model-selector-trigger"],.monaco-workbench'); });
      const X = (mode) => {
        if (mode === 'main') {
          try { if (W.self !== W.top) return { s: 'skipped-subframe' }; } catch { return { s: 'skipped-subframe' }; }
        }
        const out = { s: '', h: dm, d: !1, p: !1 };
        T(() => {
          const a = S(W.location?.href) ? W.location.href : ''; if (!a) return;
          const l = a.toLowerCase(), t = String(D.title || ''), sk = 'skipped-non-host';
          if (/^(?:devtools:\\/\\/|(?:data|chrome(?:-extension)?|edge|blob|plugin):)/.test(l)) { out.s = sk; return; }
          if (/^(?:vscode-file|app):\\/\\/|^about:/.test(l)) { if (/^(?:untitled|launchpad)$/i.test(t.trim()) || /\\/launchpad(?:\\.html)?(?:[?#]|$)/.test(l)) out.s = sk; return; }
          if (!/^https?:/.test(l)) return;
          const z = /^(https?):\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(?::\\d+)?(\\/[^?#]*)?(?:[?#]|$)/.exec(l);
          if (!z || /^\\/(?:viewer|sandbox|stream|api)(?:\\/|$)/.test(z[3] || '/')) { out.s = sk; return; }
          const ip = z[1].length < 5;
          if (mode === 'omni') {
            if (!(A() || dm()) && !(!ip && /\\bantigravity\\b/i.test(t)) && (ip || r() == 'complete')) out.s = sk;
            return;
          }
          if (!dm()) {
            out.p = ip;
            if (ip || !/\\bantigravity\\b/i.test(t)) {
              if (r() == 'loading') out.d = !0;
              else if (mode === 'main' || ip || r() == 'complete') out.s = sk;
            }
          }
        });
        return out;
      };
      const h = () => { const z = X('ch1'); return z.s ? 'reject' : (z.d && z.p ? 'defer' : 'ok'); };
      W.__agPrismGuard = G.__agPrismGuard = X;
      let t = 'ok', n = 0;
      const e = (a, b, c) => D.addEventListener(a, b, c), d = 'DOMContentLoaded', o = { once: !0 };
      const u = () => {
        const a = D.documentElement;
        if (n || !a) return;
        const v = h();
        if (v == 'reject') { t = 'skipped-non-host'; s(); return; }
        if (v == 'defer') { t = 'deferred'; e(d, u, o); return; }
        n = 1;
        r() != 'complete' && W.addEventListener?.('load', () => { h() == 'reject' && s(); }, o);
        try {
          K(); B();
          const b = __AG_INJ_BOOTCFG__;
          D.head ? N() : e(d, N, o);
          const w = A(), y = () => T(() => (W.__agDomBus || G.__agDomBus)?.resolveAutoBootPerfMode?.(b, W));
          if (w && w.version == V && w.codeHash == __AG_INJ_CODEHASH__) { y(); w.refreshConfig(b); }
          else {
            m(); T(() => Q('[data-ag-prism-fallback="1"]').forEach((x) => x.remove()));
            __AG_INJ_BUNDLE__(); y();
            const k = M(); if (k) k._hold = 1;
            try { f(G.__agCsUiMain) && G.__agCsUiMain(b); } finally { if (k) k._hold = 0; }
            T(() => { const l = G.__agCsLocales; if (l && l.__isLiteShim && !l.__chanWrapped && f(l.getUiStrings)) { const o = l.getUiStrings.bind(l); l.getUiStrings = (x) => { const r = o(x) || {}, u = G.__agCsChanUi, q = (S(x) && x) || (u && u._act) || 'vi', e = u && (u[q] || u[u._act] || u.vi || u.en); return e ? Object.assign({}, r, e) : r; }; l.__chanWrapped = !0; } });
            const i = M(); (i?._disposed || (D.head && !i)) && N();
          }
          let z = W.__agPrism;
          z ? (W.__agClaudeStyle = z) : W.__agClaudeStyle && (z = W.__agPrism = W.__agClaudeStyle);
          J(z);
          const c = (f(z?.getState) ? z.getState()?.cfg : null) || b;
          T(() => M()?.sync?.());
          const x = W.__agPrismOmni;
          T(() => (c?.omniModule == 'off' ? x?.destroy?.() : x?.sync?.(c, W.__agPrismOmniServerMeta || null)));
          a.hasAttribute('data-ag-prism') || a.setAttribute('data-ag-prism', V);
        } catch (x) {
          t = 'error: ' + (x?.message || String(x));
          T(() => console.error('[agy-prism-studio] init error:', x));
        }
      };
      if (D.documentElement) u();
      else {
        t = 'deferred';
        const c = 'readystatechange', x = () => { if (D.documentElement) { D.removeEventListener(c, x); D.removeEventListener(d, x); u(); } };
        e(c, x); e(d, x);
      }
      return { version: V, status: t, codeHash: A()?.codeHash || __AG_INJ_CODEHASH__ };
    })()`;
    _injectWrapperTemplate = minifySingleSource(rawTpl);
    return _injectWrapperTemplate;
  }

  return {
    CH1_RUNTIME_UI_KEYS,
    normalizeLangIdNode,
    resolveSystemLangNode,
    loadLocalesModuleFresh,
    resolvePerfModeAutoTag,
    buildRuntimeUiSlicePayload,
    getConfigRefreshTemplate,
    buildConfigRefreshExpression,
    getInjectWrapperTemplate,
  };
}

module.exports = {
  CH1_RUNTIME_UI_KEYS,
  HOME_STUDIO_UI_KEYS,
  WORKBENCH_ENHANCER_UI_KEYS,
  EFFORT_UI_KEYS,
  normalizeLangIdNode,
  extractSingleLangRuntimeSlice,
  buildDeferredChannelUiSliceExpr,
  createCh1Templates,
};
