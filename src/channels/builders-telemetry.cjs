// Channel 13 (Telemetry status bar, pulse vial, speed card & popover layout) standalone builder
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  getFileSig,
  sha256Text,
  computeHash,
  serializeJsonForEval,
} = require('../utils/fs-safe.cjs');
const { reconcileConfigAliases } = require('../config/schema.cjs');
const { resolveBundleCachePathOption } = require('../compiler/cache-validate.cjs');
const { tokenizeJs } = require('../compiler/js-tokenizer.cjs');
const { mangleSafeLocals } = require('../compiler/js-mangler.cjs');
const { minifyEmbeddedCssTemplate, serializeTokens, decodeSimpleJsString } = require('../compiler/js-serializer.cjs');
const {
  minifyEmbeddedGlslTemplates,
  desugarInterpolatedTemplateTokens,
  foldStaticCssConstTokens,
} = require('../compiler/part-preprocess.cjs');
const {
  minifyJs,
  minifySingleSource,
  scanModulePoolCandidates,
  applyModulePoolReplacements,
} = require('../compiler/js-string-pool.cjs');
const { packDeflateBase91Expr } = require('../compiler/pack-deflate-b91.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');

const TELEMETRY_FILES = Object.freeze([
  'vial-core.js',
  'vendor/pulse-dashboard/capsule-skin.js',
  'vendor/pulse-dashboard/telemetry-popover-layout.js',
  'vendor/pulse-dashboard/telemetry-speed-card.js',
  'pulse-vial-bridge.js',
  'vendor/pulse-dashboard/inline-fallback.js',
]);

const TELEMETRY_CFG_KEYS = Object.freeze([
  'telemetryModule',
  'telemetryQuotaMode',
  'telemetryPassiveQuotaOnly',
  'telemetryMetrics',
  'telemetrySpeedCard',
  'telemetryCardOrder',
  'language',
  'lang',
]);

const TELEMETRY_WRAPPER_TPL =
  '((bC)=>{const targetHash = __TH__;try{return(__RT__)(bC,targetHash)}catch(e){return{ok:!1,status: \'error\', channel: \'telemetry\',error:String(e&&e.message||e).slice(0,300),stack:String(e&&e.stack||\'\').slice(0,600)}}})(__BC__)';

function unwrapConfigAndOpts(config, opts, cfgKeys) {
  let resolvedCfg = config;
  let resolvedOpts = opts;
  if (
    !resolvedOpts &&
    config &&
    typeof config === 'object' &&
    ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config) &&
    !cfgKeys.some((k) => k in config)
  ) {
    resolvedOpts = config;
    resolvedCfg = null;
  }
  return { resolvedCfg, resolvedOpts };
}

function packDataPoolExpr(text) {
  return packDeflateBase91Expr(text, { lzThreshold: 760, sharedGlobal: true, vmTimeoutMs: 1500 });
}

function preprocessTelemetryEntry(rel, rawSrc) {
  let src = minifyEmbeddedCssTemplate(minifyEmbeddedGlslTemplates(rawSrc));

  if (rel === 'vendor/pulse-dashboard/telemetry-popover-layout.js') {
    src = src.replace(/const CSS=\(\(\)=>\{[\s\S]*?\}\)\(\);/, (m) => {
      try {
        const val = vm.runInNewContext(m.replace(/^const CSS=/, ''), { Z: (s) => s.split('|') }, { timeout: 500 });
        return typeof val === 'string' ? `const CSS=${serializeJsonForEval(val)};` : m;
      } catch { return m; }
    });
  } else if (rel === 'vendor/pulse-dashboard/capsule-skin.js') {
    src = src.replace(/const WD\s*=[\s\S]*?const wpCss\s*=[\s\S]*?\.replace\([^;]+;\s*\n/, (m) => {
      try {
        const ctx = {};
        vm.runInNewContext(`${m};globalThis.__W=wpCss;globalThis.__D=WD;`, ctx, { timeout: 500 });
        if (typeof ctx.__W === 'string' && typeof ctx.__D === 'string') {
          return `const WD=${serializeJsonForEval(ctx.__D)},wpCss=${serializeJsonForEval(ctx.__W)};\n`;
        }
      } catch {}
      return m;
    });
  } else if (rel === 'pulse-vial-bridge.js') {
    const iN = src.indexOf('let N=null');
    const iCut = src.indexOf(',PV=');
    const iL0 = src.indexOf(',L0=Z(');
    if (iN >= 0 && iCut > iN && iL0 > iCut) {
      try {
        const ctx = { G: {} };
        vm.runInNewContext(`${src.slice(iN, iL0)};globalThis.__C=CSS;globalThis.__U=U0;`, ctx, { timeout: 800 });
        if (typeof ctx.__C === 'string' && typeof ctx.__U === 'string') {
          src = `${src.slice(0, iCut)},CSS=${serializeJsonForEval(ctx.__C)},U0=${serializeJsonForEval(ctx.__U)}${src.slice(iL0)}`;
        }
      } catch {}
    }
    src = src.replace(
      /\(function\(r,f\)\{if\(typeof module==='object'&&module\.exports\)\{[^}]+\}else\{r\.__agCsPulseVialBridge=f\([^)]+\)\}\}\)/,
      '(function(r,f){r.__agCsPulseVialBridge=f(r,r.__agPrismCapsuleSkin,r.__agCsSideQuestionCid||r.__agCsTelemetrySpeedCard?.sideQuestionCid,r.__agCsTelemetrySpeedCard)})'
    );
  }

  src = src
    .replace(/(?:^|[;\n])\s*(['"])use strict\1\s*;?/g, '')
    .replace(/'use strict';|"use strict";/g, '')
    .replace(/\bif\s*\(\s*typeof\s+module\s*===\s*['"]object['"]\s*(?:&&\s*module\s*)?&&\s*module\.exports\s*\)\s*\{\s*module\.exports\s*=\s*[^}]+\}\s*else\s*\{/g, '{')
    .replace(/\bif\s*\(\s*typeof\s+module\s*===\s*['"]object['"]\s*(?:&&\s*module\s*)?&&\s*module\.exports\s*\)\s*module\.exports\s*=\s*[^;]+;\s*else\b/g, '')
    .replace(/\bif\s*\(\s*typeof\s+module\s*===\s*['"]object['"]\s*(?:&&\s*module\s*)?&&\s*module\.exports\s*\)\s*module\.exports\s*=\s*[^;}\n]+;?(?!\s*else\b)/g, '')
    .replace(/if\s*\(\s*typeof\s+module\s*===\s*['"]object['"]\s*&&\s*module\.exports\s*\)\s*module\.exports\s*=\s*A\s*;?/g, '')
    .replace(/typeof\s+globalThis\s*!==\s*['"]undefined['"]\s*\?\s*globalThis\s*:\s*\(\s*typeof\s+window\s*!==\s*['"]undefined['"]\s*\?\s*window\s*:\s*(?:this|null|\{\})\s*\)/g, 'globalThis')
    .replace(/typeof\s+globalThis\s*!==\s*['"]undefined['"]\s*\?\s*globalThis\s*:\s*typeof\s+window\s*!==\s*['"]undefined['"]\s*\?\s*window\s*:\s*(?:this|null|\{\})/g, 'globalThis')
    .replace(/typeof\s+globalThis\s*!==\s*['"]undefined['"]\s*\?\s*globalThis\s*:\s*window\b/g, 'globalThis')
    .replace(/typeof\s+window\s*!==\s*['"]undefined['"]\s*&&\s*window\s*&&\s*window\s*!==\s*([A-Za-z_$][\w$]*)/g, '__W&&__W!==$1')
    .replace(/typeof\s+window\s*!==\s*['"]undefined['"]\s*\?\s*window\s*:\s*null\b/g, '__W')
    .replace(/typeof\s+window\s*!==\s*['"]undefined['"]\s*\?\s*window\s*:\s*globalThis\b/g, '(__W||globalThis)')
    .replace(/typeof\s+document\s*!==\s*['"]undefined['"]\s*\?\s*document\s*:\s*null\b/g, '__D');

  return minifyJs(src);
}

function compileMergedTelemetryPayload(entries) {
  const bodies = entries.map((e) => preprocessTelemetryEntry(e.rel, fs.readFileSync(e.fullPath, 'utf8'))).filter(Boolean);
  if (!bodies.length) return '';
  const mangledBodies = serializeTokens(mangleSafeLocals(foldStaticCssConstTokens(tokenizeJs(`(()=>{${bodies.join(';')}})()`))));
  const buildCombined = (bodyExpr) => `'use strict';const __W=typeof window!=='undefined'?window:null,__D=typeof document!=='undefined'?document:null;${CHANNEL_MAIN_FRAME_HOST_GUARD}
const g=globalThis,w=__W||g,d=__D||document,GK='__agPrismTelemetry __agVialCore __agPrismCapsuleSkin __agCsPulseCardLayout __agCsTelemetrySpeedCard __agCsSideQuestionCid __agCsPulseVialBridge __agCsPulseBridgeInst'.split(' '),HP='display position left top width height opacity pointer-events visibility overflow'.split(' '),gp=()=>w.__agPrism||w.__agClaudeStyle;
const sv=(k,v)=>{if(v)try{w[k]=g[k]=v}catch{}};
const cl=()=>{try{gp()?.detachTelemetry?.()}catch{}try{(w[GK[7]]||g[GK[7]])?.destroy?.()}catch{}try{(w[GK[0]]||g[GK[0]])?.destroy?.()}catch{}try{d.querySelectorAll?.('[data-ag-prism-fallback="1"]')?.forEach?.(n=>n.remove())}catch{}try{d.querySelectorAll?.('[data-ag-prism-hidden="1"]')?.forEach?.(e=>{e.removeAttribute('data-ag-prism-hidden');const s=e.style;if(s?.removeProperty)for(const p of HP)s.removeProperty(p)})}catch{}for(const k of GK)try{delete w[k];delete g[k]}catch{}};
const mR=()=>{if(needDomMarkerOnReady&&!hasDomMarker()&&(isPlainHttpLocalhost||!/\\bantigravity\\b/i.test(''+(d.title||''))))return{ok:!1,status:'skipped-non-host'};let lC=null;try{const s=gp()?.getState?.();if(s?.cfg&&typeof s.cfg==='object')lC=s.cfg}catch{}if(lC&&(lC.telemetryModule==='off'||lC.telemetryModule===!1)){cl();return{ok:!0,status:'off',skippedByLiveCfg:!0}}const eC=lC||bC,ex=w[GK[0]]||g[GK[0]];if(ex&&ex.__prismCodeHash===tH&&(w[GK[1]]||g[GK[1]])&&(w[GK[2]]||g[GK[2]])&&(w[GK[6]]||g[GK[6]])){try{ex.sync?.(eC)}catch{}try{gp()?.syncTelemetry?.()}catch{}return{ok:!0,reused:!0,codeHash:tH}}cl();${bodyExpr};const mt=w[GK[0]]||g[GK[0]];if(mt&&typeof mt==='object'){mt.__prismCodeHash=tH;sv(GK[0],mt)}for(let i=1;i<7;i++)sv(GK[i],g[GK[i]]||w[GK[i]]);try{mt?.sync?.(eC)}catch{}try{gp()?.syncTelemetry?.()}catch{}try{gp()?.syncAbsorbed?.()}catch{}return{ok:!0,status:'mounted',codeHash:tH}};
if((needDomMarkerOnReady||!d.documentElement)&&d.addEventListener){d.addEventListener('DOMContentLoaded',()=>{try{mR()}catch{}},{once:!0});return{ok:!0,status:'deferred',codeHash:tH}}return mR()`;
  const combined = buildCombined(mangledBodies);
  const baseBodies = minifySingleSource(`(()=>{${bodies.join(';')}})()`, { allowMemberProps: false });
  const baseline = '(bC,tH)=>{__BODY__}'.replace('__BODY__', () => minifyJs(buildCombined(baseBodies)));

  try {
    const tokens = desugarInterpolatedTemplateTokens(foldStaticCssConstTokens(tokenizeJs(combined)));
    const occurrences = scanModulePoolCandidates(tokens, true);
    const prevSig = new Array(tokens.length).fill(null);
    const nextSig = new Array(tokens.length).fill(null);
    let last = null;
    for (let i = 0; i < tokens.length; i++) { prevSig[i] = last; if (tokens[i].type !== 'ws' && tokens[i].type !== 'nl') last = tokens[i]; }
    last = null;
    for (let i = tokens.length - 1; i >= 0; i--) { nextSig[i] = last; if (tokens[i].type !== 'ws' && tokens[i].type !== 'nl') last = tokens[i]; }
    let wVar = null, dVar = null;
    for (let i = 2; i < tokens.length; i++) {
      if (tokens[i].type === 'id' && tokens[i].val === 'typeof' && prevSig[i]?.val === '=') {
        let eq = i - 1; while (eq > 0 && tokens[eq] !== prevSig[i]) eq--;
        const vName = prevSig[eq]?.val;
        if (vName && nextSig[i]?.val === 'window') wVar = vName;
        if (vName && nextSig[i]?.val === 'document') { dVar = vName; break; }
      }
    }
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i], p = prevSig[i], nx = nextSig[i];
      if (t.type === 'id' && (t.val === 'window' || t.val === 'document') && (!p || (p.val !== '.' && p.val !== '?.' && p.val !== 'typeof' && p.val !== 'let' && p.val !== 'const' && p.val !== 'var' && p.val !== 'function' && p.val !== 'class' && p.val !== '{' && p.val !== ',')) && (!nx || (nx.val !== ':' && nx.val !== '=' && nx.val !== '=>'))) {
        const rep = t.val === 'window' ? wVar : dVar;
        if (rep && nx && (nx.val === '.' || nx.val === '?.')) t.val = rep;
      }
      if (t.type !== 'lit' || (t.val[0] !== "'" && t.val[0] !== '"')) continue;
      if (p?.val === '?' && nx?.val === ':') {
        const s = decodeSimpleJsString(t.val);
        if (s && !s.includes('\x7f') && Buffer.byteLength(s, 'utf8') >= 10) {
          if (!occurrences.has(s)) occurrences.set(s, []);
          occurrences.get(s).push({ kind: 'str', startIdx: i, endIdx: i, origBytes: Buffer.byteLength(t.val, 'utf8') });
        }
      }
    }
    const selected = [];
    for (const [strVal, list] of occurrences.entries()) {
      const valBytes = Buffer.byteLength(strVal, 'utf8');
      const count = list.length;
      const totalOrig = list.reduce((s, x) => s + x.origBytes, 0);
      const hasStrLit = list.some((x) => x.kind === 'str');
      if ((count >= 2 && totalOrig > valBytes * 0.35 + 4 + count * 2) || (hasStrLit && valBytes >= 8)) {
        selected.push({ strVal, list, totalOrig });
      }
    }
    if (selected.length > 0) {
      selected.sort((a, b) => (a.strVal < b.strVal ? -1 : a.strVal > b.strVal ? 1 : 0));
      const packedRaw = applyModulePoolReplacements(tokens, selected, (activeItems, bodyCode) => {
        const varNames = activeItems.map((x) => x.varName);
        const joined = activeItems.map((x) => x.strVal).join('\x7f');
        const poolExpr = packDataPoolExpr(joined);
        const iStrict = bodyCode.indexOf("'use strict';");
        const safeBody = iStrict > 0
          ? bodyCode.slice(0, iStrict).replace(/=(setTimeout|clearTimeout|setInterval|clearInterval|performance)(?=[,;])/g, (_, gn) => `=(typeof ${gn}<'u'?${gn}:void 0)`) + bodyCode.slice(iStrict)
          : bodyCode;
        return '(bC,tH)=>{\'use strict\';const[__VARS__]=__POOL__.split("\\x7f");__BODY__}'
          .replace('__VARS__', () => varNames.join(','))
          .replace('__POOL__', () => poolExpr)
          .replace('__BODY__', () => safeBody);
      });
      const packed = packedRaw ? minifyJs(packedRaw) : '';
      if (packed && Buffer.byteLength(packed, 'utf8') + 20 < Buffer.byteLength(baseline, 'utf8')) {
        new vm.Script(packed, { filename: 'telemetry-channel-bundle.js' });
        return packed;
      }
    }
  } catch {}

  return baseline;
}

function createTelemetryChannelBuilders({ rootDir, readConfig, bundleCache }) {
  function resolveCfg(config) {
    if (config && typeof config === 'object') return reconcileConfigAliases(config);
    return typeof readConfig === 'function' ? readConfig() : {};
  }

  function shouldEnableTelemetry(config = null) {
    const cfg = resolveCfg(config);
    return cfg.telemetryModule !== 'off' && cfg.telemetryModule !== false;
  }

  function readCompiledTelemetryAssets(opts = null) {
    const sigParts = [];
    const fileEntries = [];
    for (const rel of TELEMETRY_FILES) {
      const fullPath = path.join(rootDir, ...rel.split('/'));
      if (fs.existsSync(fullPath)) {
        fileEntries.push({ rel, fullPath });
        sigParts.push(`${rel}:${getFileSig(fullPath)}`);
      } else {
        sigParts.push(`${rel}:none`);
      }
    }
    if (
      !fileEntries.some((e) => e.rel === 'vial-core.js') ||
      !fileEntries.some((e) => e.rel === 'vendor/pulse-dashboard/capsule-skin.js') ||
      !fileEntries.some((e) => e.rel === 'pulse-vial-bridge.js') ||
      !fileEntries.some((e) => e.rel === 'vendor/pulse-dashboard/inline-fallback.js')
    ) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }

    const sig = `v2|${sigParts.join('|')}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const hasCache = Boolean(
      bundleCache &&
      typeof bundleCache.getChannelMemCache === 'function' &&
      typeof bundleCache.resolveChannelAssetsWithDiskCache === 'function'
    );
    const curMem = hasCache ? bundleCache.getChannelMemCache('telemetry') : null;
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) return curMem;

    const compileFn = () => {
      const minRuntime = compileMergedTelemetryPayload(fileEntries);
      const codeHash = minRuntime ? computeHash(minRuntime) : '';
      return { minRuntime, codeHash };
    };
    if (!hasCache) return { sig, ...compileFn() };

    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'telemetry',
      sig,
      fileEntries,
      opts,
      compileFn,
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minRuntime: entry.minRuntime,
        codeHash: entry.codeHash,
      }),
    });
  }

  function buildTelemetryChannelExpression(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, TELEMETRY_CFG_KEYS);
    const cfg = resolveCfg(resolvedCfg);
    if (!shouldEnableTelemetry(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledTelemetryAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const bootCfgJson = serializeJsonForEval({
      telemetryModule: cfg.telemetryModule,
      telemetryQuotaMode: cfg.telemetryQuotaMode,
      ...(typeof cfg.telemetryMetrics === 'string' && cfg.telemetryMetrics ? { telemetryMetrics: cfg.telemetryMetrics } : {}),
      ...(cfg.telemetrySpeedCard === true ? { telemetrySpeedCard: true } : {}),
      ...(cfg.telemetryCardOrder !== undefined ? { telemetryCardOrder: cfg.telemetryCardOrder } : {}),
      language: cfg.language,
      ...(cfg.__fallbackDelayMs !== undefined ? { __fallbackDelayMs: cfg.__fallbackDelayMs } : {}),
    });
    const hashJson = serializeJsonForEval(codeHash);
    const tplMap = { __BC__: bootCfgJson, __TH__: hashJson, __RT__: minRuntime };

    return TELEMETRY_WRAPPER_TPL.replace(/__BC__|__TH__|__RT__/g, (m) => tplMap[m]);
  }

  return {
    shouldEnableTelemetry,
    readCompiledTelemetryAssets,
    buildTelemetryChannelExpression,
  };
}

module.exports = {
  TELEMETRY_FILES,
  createTelemetryChannelBuilders,
};
