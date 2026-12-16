// AGY Prism Studio -- Ch20 Prism Dock bilingual (vi + en) i18n pack loader & compressor (0 CJK)
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { serializeJsonForEval, getFileSig } = require('../utils/fs-safe.cjs');
const { packDeflateBase91Expr } = require('../compiler/pack-deflate-b91.cjs');
const { minifySingleSource } = require('../compiler/js-string-pool.cjs');

const CANONICAL_DOCK_LOCALES = Object.freeze(['vi', 'en']);
const DOCK_I18N_REL_FILES = Object.freeze([
  'vendor/prism-dock/dock-i18n-en.js',
  'vendor/prism-dock/dock-i18n-vi.js',
]);
const PACK_CACHE = new Map();

function normalizeExplicitDockLocale(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!s || s.length > 32 || s === 'auto') return '';
  if (
    s === 'vi' ||
    s.startsWith('vi-') ||
    s === 'vietnamese' ||
    s === 'tieng viet' ||
    s === 'tieng-viet'
  ) {
    return 'vi';
  }
  if (s === 'en' || s.startsWith('en-') || s === 'english') return 'en';
  return '';
}

function normalizeDockLocale(raw) {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!s || s === 'auto') return 'vi';
  return normalizeExplicitDockLocale(raw) || 'en';
}

function resolveKeepLocales(targetSpec = 'vi') {
  if (Array.isArray(targetSpec)) {
    const out = [];
    for (const item of targetSpec) {
      const norm = normalizeDockLocale(item);
      if (!out.includes(norm)) out.push(norm);
    }
    if (!out.includes('vi')) out.push('vi');
    if (!out.includes('en')) out.push('en');
    return out;
  }
  const raw = String(targetSpec || 'vi').trim();
  if (raw === 'auto' || raw.startsWith('auto:')) {
    return ['vi', 'en'];
  }
  const loc = normalizeDockLocale(raw);
  return loc === 'en' ? ['en', 'vi'] : ['vi', 'en'];
}

function loadMergedDockI18nPacks(i18nEntries) {
  if (!Array.isArray(i18nEntries) || !i18nEntries.length) return null;
  const sig = i18nEntries.map((e) => `${e.fullPath}:${getFileSig(e.fullPath)}`).join('|');
  const cached = PACK_CACHE.get(sig);
  if (cached) return cached;
  const sandbox = { globalThis: null, window: null };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  for (const entry of i18nEntries) {
    vm.runInNewContext(fs.readFileSync(entry.fullPath, 'utf8'), sandbox, { filename: entry.rel, timeout: 2000 });
  }
  const packs = sandbox.__agPrismDockI18n && sandbox.__agPrismDockI18n.packs;
  if (packs && typeof packs === 'object') {
    if (PACK_CACHE.size > 8) PACK_CACHE.clear();
    PACK_CACHE.set(sig, packs);
    return packs;
  }
  return null;
}

function extractDockI18nDict(rootDir, rawLang) {
  const explicit = normalizeExplicitDockLocale(rawLang);
  const lang = explicit || (String(rawLang || '').trim().toLowerCase() === 'auto' ? 'vi' : '');
  if (!lang || !CANONICAL_DOCK_LOCALES.includes(lang)) {
    return { ok: false, code: 'invalid_locale', error: 'Invalid or unsupported dock locale (supported: vi, en)' };
  }
  const entries = DOCK_I18N_REL_FILES
    .map((rel) => ({ rel, fullPath: path.join(rootDir, ...rel.split('/')) }))
    .filter((e) => fs.existsSync(e.fullPath));
  if (!entries.length) {
    return { ok: false, code: 'i18n_packs_missing', error: 'Dock i18n dictionary files not found' };
  }
  const packs = loadMergedDockI18nPacks(entries);
  if (!packs) {
    return { ok: false, code: 'i18n_load_failed', error: 'Failed to load dock i18n packs' };
  }
  const enPack = packs.en && typeof packs.en === 'object' ? packs.en : {};
  const targetPack = packs[lang] && typeof packs[lang] === 'object' ? packs[lang] : {};
  const dict = { ...enPack };
  for (const [k, v] of Object.entries(targetPack)) {
    if (typeof v === 'string' && v.length > 0) dict[k] = v;
  }
  return { ok: true, lang, dict };
}

function packI18nTextExpr(text) {
  return packDeflateBase91Expr(text, { lzThreshold: 5600, minSavingsBytes: 64 });
}

function extractCompactI18nData(i18nEntries, targetLocale = 'vi') {
  if (!i18nEntries.length) return { flat: '', fallback: '' };
  const keepList = resolveKeepLocales(targetLocale);
  try {
    const packs = loadMergedDockI18nPacks(i18nEntries);
    const langs = packs && typeof packs === 'object' ? keepList.filter((l) => packs[l] && typeof packs[l] === 'object') : [];
    const fallbackLangs = langs.length > 0 ? langs : (packs && typeof packs === 'object' ? Object.keys(packs).slice(0, 2) : []);
    if (fallbackLangs.length > 0) {
      const keySet = new Set();
      for (const l of fallbackLangs) for (const k of Object.keys(packs[l] || {})) keySet.add(k);
      const keys = [...keySet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (keys.length > 0) {
        const rows = {};
        for (const lang of fallbackLangs) {
          const p = packs[lang] || {};
          rows[lang] = keys.map((k) => (typeof p[k] === 'string' ? p[k] : ''));
        }
        const canFlat = !keys.some((k) => /[|\n]/.test(k)) && fallbackLangs.every((l) => rows[l].every((v) => !/[|\n]/.test(v)));
        if (canFlat) {
          const flat = [keys.join('|'), ...fallbackLangs.map((l) => [l, ...rows[l]].join('|'))].join('\n');
          return { flat, fallback: '' };
        }
        const json = serializeJsonForEval({ k: keys, r: rows });
        const packed = packI18nTextExpr(json);
        return {
          flat: '',
          fallback: '(()=>{const d=JSON.parse(__PACKED__),g=typeof globalThis!=="undefined"?globalThis:window,r=g.__agPrismDockI18n=g.__agPrismDockI18n||{packs:{}};if(!r.packs||typeof r.packs!=="object")r.packs={};for(const l of Object.keys(d.r)){const p={},v=d.r[l];for(let i=0;i<d.k.length;i++)p[d.k[i]]=v[i]||"";r.packs[l]=p}typeof window!=="undefined"&&window!==g&&(window.__agPrismDockI18n=r)})()'.replace('__PACKED__', () => packed),
        };
      }
    }
  } catch {}
  return { flat: '', fallback: '' };
}

function buildI18nUnpackCode(packedExprVar, packedExprInline, hasGW) {
  const srcExpr = packedExprVar || packedExprInline;
  const gwDecl = hasGW ? '' : ',g=typeof globalThis!="undefined"?globalThis:window,w=typeof window!="undefined"?window:g';
  return 'let l=__SRC__.split("\\n"),k=l[0].split("|")__GW__,r=g.__agPrismDockI18n||={packs:{}},P=r.packs;if(!P||typeof P!="object")P=r.packs={};for(let a=1,c,p,i;a<l.length;a++){for(c=l[a].split("|"),p={},i=0;i<k.length;i++)p[k[i]]=c[i+1]||"";P[c[0]]=p}w!=g&&(w.__agPrismDockI18n=r)'
    .replace('__SRC__', () => srcExpr)
    .replace('__GW__', () => gwDecl);
}

function compileFallbackI18nPart(i18nEntries, i18nData, targetLocale = 'vi') {
  if (i18nData.flat) {
    const packed = packI18nTextExpr(i18nData.flat);
    return '(()=>{__UNPACK__})()'.replace('__UNPACK__', () => buildI18nUnpackCode(null, packed));
  }
  if (i18nData.fallback) return i18nData.fallback;
  const keep = resolveKeepLocales(targetLocale);
  const rawMin = i18nEntries
    .map((e) => minifySingleSource(fs.readFileSync(e.fullPath, 'utf8'), { allowMemberProps: false }))
    .filter(Boolean)
    .join(';\n');
  if (!rawMin) return '';
  return `${rawMin};(()=>{const g=typeof globalThis!=="undefined"?globalThis:window,r=g.__agPrismDockI18n;if(r&&r.packs){const k=new Set(${serializeJsonForEval(keep)});for(const l of Object.keys(r.packs))if(!k.has(l))delete r.packs[l]}})()`;
}

module.exports = {
  CANONICAL_DOCK_LOCALES,
  DOCK_I18N_REL_FILES,
  normalizeExplicitDockLocale,
  normalizeDockLocale,
  resolveKeepLocales,
  packI18nTextExpr,
  extractCompactI18nData,
  buildI18nUnpackCode,
  compileFallbackI18nPart,
  extractDockI18nDict,
};
