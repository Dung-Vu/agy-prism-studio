// Usage: node scripts/i18n/extract-vi.mjs (extracts i18n-work/vi/*.json chunks with en, zhCN, def, uses).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { extractRuntimeAddons, extractThought, extractSidebar, extractPickerEffort } from './extract-vi-addons.mjs';
import { extractCliDaemon, extractInstallerCs, extractInstallerSwift } from './extract-vi-native.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'i18n-work', 'vi');
const CHUNK_SIZE = 400;

const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', 'i18n-work', 'test', 'docs', 'backups']);
const EXCLUDED_SCAN_FILES = new Set([
  'scripts/i18n/extract-tr.mjs', 'scripts/i18n/apply-tr.mjs',
  'scripts/i18n/extract-vi.mjs', 'scripts/i18n/extract-vi-addons.mjs', 'scripts/i18n/extract-vi-native.mjs',
  'src/runtime/i18n-tr-locale.js',
  'vendor/host-i18n/zh-CN.json', 'vendor/host-i18n/tr.json',
  'vendor/host-i18n/swarm-zh-CN.json', 'vendor/host-i18n/swarm-tr.json',
  'vendor/omni-viewer/workbench-i18n-tr.mjs', 'vendor/sidebar-studio/greetings-tr.mjs',
]);

function walkScanFiles(dirRel = '', out = []) {
  const abs = path.join(root, dirRel);
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = dirRel ? `${dirRel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      if (!EXCLUDED_DIRS.has(ent.name)) walkScanFiles(rel, out);
    } else if (ent.isFile() && /\.(?:js|mjs|cjs|cs|swift|html)$/.test(ent.name) && !EXCLUDED_SCAN_FILES.has(rel)) {
      out.push(rel);
    }
  }
  return out;
}

const fileTextCache = new Map();
const fileLinesCache = new Map();
const tokenIndex = new Map();
const scanFiles = walkScanFiles().sort();

function getFileText(rel) {
  let txt = fileTextCache.get(rel);
  if (txt === undefined) {
    txt = fs.readFileSync(path.join(root, rel), 'utf8');
    fileTextCache.set(rel, txt);
  }
  return txt;
}
function getFileLines(rel) {
  let lines = fileLinesCache.get(rel);
  if (!lines) {
    lines = getFileText(rel).split(/\r?\n/);
    fileLinesCache.set(rel, lines);
  }
  return lines;
}

for (const rel of scanFiles) {
  const lines = getFileLines(rel);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
    const ref = `${rel}:${i + 1}`;
    const seen = new Set();
    for (const m of line.matchAll(/\b[A-Za-z_$][\w$]{1,}\b/g)) {
      const tok = m[0];
      if (seen.has(tok)) continue;
      seen.add(tok);
      let arr = tokenIndex.get(tok);
      if (!arr) { arr = []; tokenIndex.set(tok, arr); }
      arr.push(ref);
    }
  }
}

function findLine(text, needle, fromLine = 1) {
  const lines = text.split(/\r?\n/);
  for (let i = Math.max(0, fromLine - 1); i < lines.length; i++) {
    if (lines[i].includes(needle)) return i + 1;
  }
  return 0;
}

function findUsesInFiles(token, scopePrefixes, defRef, max = 6) {
  const refs = tokenIndex.get(token) || [];
  const matches = [];
  for (const r of refs) {
    if (r === defRef) continue;
    if (scopePrefixes && scopePrefixes.length > 0 && !scopePrefixes.some((p) => r.startsWith(p))) continue;
    matches.push(r);
    if (matches.length >= max) break;
  }
  return matches;
}

function findPropOrCallUses(key, scopePrefixes, varHints, defRef, max = 6) {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const strictRe = new RegExp(`(?:\\.|['"])${esc}(?:['"]|\\b)`);
  const strict = [];
  for (const r of tokenIndex.get(key) || []) {
    if (r === defRef) continue;
    if (scopePrefixes && scopePrefixes.length > 0 && !scopePrefixes.some((p) => r.startsWith(p))) continue;
    const [f, ln] = r.split(':');
    const line = getFileLines(f)[Number(ln) - 1] || '';
    if (strictRe.test(line) || (varHints && varHints.some((v) => line.includes(v)))) {
      strict.push(r);
      if (strict.length >= max) return strict;
    }
  }
  return strict.length ? strict : findUsesInFiles(key, scopePrefixes, defRef, max);
}

function findPatternLineUses(relFile, patterns, defLine = 0, max = 6) {
  const lines = getFileLines(relFile);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (i + 1 === defLine) continue;
    const l = lines[i];
    if (l.trim().startsWith('//')) continue;
    if (patterns.some((p) => p.test(l))) {
      out.push(`${relFile}:${i + 1}`);
      if (out.length >= max) break;
    }
  }
  return out;
}

const ctx = {
  root,
  read: getFileText,
  fileLines: getFileLines,
  requireCjs: (rel) => require(path.join(root, rel)),
  importEsm: (rel) => import(path.join(root, rel)),
  findLine,
  findUsesInFiles,
  findPropOrCallUses,
  findPatternLineUses,
};

function* localeArrays(source) {
  const startRe = /([A-Za-z_$][\w$]*):\s*\[/g;
  for (let match; (match = startRe.exec(source));) {
    const open = startRe.lastIndex - 1;
    let quote = '', escaped = false, depth = 1, end = open + 1;
    for (; end < source.length && depth; end++) {
      const ch = source[end];
      if (quote) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === quote) quote = '';
      } else if (ch === "'" || ch === '"') quote = ch;
      else if (ch === '[') depth++;
      else if (ch === ']') depth--;
    }
    if (!depth) {
      const line = source.slice(0, match.index).split(/\r?\n/).length;
      yield { key: match[1], line, inner: source.slice(open + 1, end - 1) };
    }
    startRe.lastIndex = end;
  }
}

function skipCharClass(re, idx) {
  let j = idx + 1;
  while (j < re.length) {
    if (re[j] === '\\' && j + 1 < re.length) { j += 2; continue; }
    if (re[j] === ']') return j + 1;
    j++;
  }
  return re.length;
}

function countCaptureGroups(regex) {
  let count = 0;
  for (let i = 0; i < regex.length; i++) {
    if (regex[i] === '\\') { i++; continue; }
    if (regex[i] === '[') { i = skipCharClass(regex, i) - 1; continue; }
    if (regex[i] === '(' && regex[i + 1] !== '?') count++;
  }
  return count;
}

function replaceCaptureGroups(input) {
  let out = '', groupIndex = 0, i = 0;
  while (i < input.length) {
    if (input[i] === '\\' && i + 1 < input.length) { out += input.slice(i, i + 2); i += 2; continue; }
    if (input[i] === '[') { const end = skipCharClass(input, i); out += input.slice(i, end); i = end; continue; }
    if (input[i] === '(' && input[i + 1] !== '?') {
      let j = i + 1, depth = 1;
      while (j < input.length && depth > 0) {
        if (input[j] === '\\' && j + 1 < input.length) j += 2;
        else if (input[j] === '[') j = skipCharClass(input, j);
        else if (input[j] === '(') { depth++; j++; }
        else if (input[j] === ')') { depth--; j++; }
        else j++;
      }
      if (depth > 0) { out += input.slice(i); break; }
      out += `$${++groupIndex}`;
      i = j;
      continue;
    }
    out += input[i++];
  }
  return out;
}

function hintFor(regex) {
  let hint = replaceCaptureGroups(String(regex).replace(/^\^|\$$/g, ''))
    .replace(/\\s\*/g, ' ').replace(/\\s\+/g, ' ').replace(/\\d\+/g, 'number')
    .replace(/\\n/g, ' line break ').replace(/\\([()+\-./])/g, '$1')
    .replace(/[?*]/g, '').replace(/\s+/g, ' ').trim();
  if (!hint || /[\[\\{}]/.test(hint)) hint = `English text matching this pattern: ${hint || regex}`;
  return hint;
}

function buildSettingsPanelDynamicUses() {
  const map = new Map();
  const lines = getFileLines('settings-panel.js');
  const add = (k, ln) => {
    let arr = map.get(k);
    if (!arr) { arr = []; map.set(k, arr); }
    arr.push(`settings-panel.js:${ln}`);
  };
  for (let i = 2430; i < Math.min(lines.length, 2492); i++) {
    const line = lines[i];
    const rs = line.match(/^\s*RS\('([^']+)'/);
    if (rs) {
      const k = rs[1];
      const sufM = line.match(/,\s*'([^']+)'\s*\),?\s*$/);
      const suf = sufM ? sufM[1] : (k[0].toUpperCase() + k.slice(1));
      add(`set${suf}Title`, i + 1);
      add(`set${suf}Desc`, i + 1);
    }
  }
  // home-studio-panel.js dynamic string splits (L575, L606)
  const hsLines = getFileLines('home-studio-panel.js');
  for (let i = 0; i < hsLines.length; i++) {
    const m = hsLines[i].match(/'([A-Za-z0-9_,]+)'\.split\(','\)/);
    if (m) {
      for (const k of m[1].split(',')) {
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(`home-studio-panel.js:${i + 1}`);
      }
    }
  }
  return map;
}

function extractUiSettings() {
  const out = {};
  const dynUses = buildSettingsPanelDynamicUses();
  const locFile = 'i18n-locales.js';
  const locSrc = getFileText(locFile);
  for (const m of localeArrays(locSrc)) {
    try {
      const vals = Function(`return [${m.inner}]`)();
      if (vals.length >= 8 && typeof vals[2] === 'string') {
        const def = `${locFile}:${m.line}`;
        const realUses = findPropOrCallUses(
          m.key,
          ['settings-panel.js', 'ui-runtime.js', 'src/', 'vendor/', 'sidecars/'],
          ['ui', 'u', 'U', 'strings'],
          def
        );
        const extraDyn = dynUses.get(m.key) || [];
        const ch1Ref = findUsesInFiles(m.key, ['src/compiler/ch1-templates.cjs'], def, 1);
        const combined = [...new Set([...realUses, ...extraDyn, ...ch1Ref])].slice(0, 6);
        out[`ui:${m.key}`] = { en: vals[2], zhCN: vals[0], def, uses: combined };
      }
    } catch {}
  }
  out['ui-fn:swarmSplitSub'] = {
    en: 'Main {m}% · Swarm {s}%', zhCN: '主会话 {m}% · 子代理 {s}%', def: `${locFile}:1785`,
    uses: findUsesInFiles('swarmSplitSub', ['settings-panel.js', 'ui-runtime.js'], `${locFile}:1785`),
  };
  out['ui-fn:showMoreN'] = {
    en: 'Show {n} more', zhCN: '再显示 {n} 个', def: `${locFile}:1786`,
    uses: findUsesInFiles('showMoreN', ['settings-panel.js', 'ui-runtime.js'], `${locFile}:1786`),
  };

  const extFile = 'src/runtime/i18n-ext-beta4.js';
  const extSrc = getFileText(extFile);
  const extMod = require(path.join(root, extFile));
  for (const [k, row] of Object.entries(extMod.TABLE || {})) {
    const defLine = findLine(extSrc, `${k}:`, 19) || 19;
    const def = `${extFile}:${defLine}`;
    const realUses = findPropOrCallUses(k, ['src/runtime/settings-ext-beta4.js', 'settings-panel.js'], ['extUi', 's'], def);
    const extraDyn = dynUses.get(k) || [];
    out[`ui-ext:${k}`] = {
      en: row[2], zhCN: row[0], def,
      uses: [...new Set([...realUses, ...extraDyn])].slice(0, 6),
    };
  }
  const sExtFile = 'src/runtime/settings-ext-beta4.js';
  for (const [k, enVal, zhRef, ln] of [
    ['fontLocalUnsupportedShort', 'Local font enumeration is unavailable here', '当前宿主不支持读取本机字体', 208],
    ['fontLocalLoadedShort', 'Loaded {n} local fonts', '已加载 {n} 个本机字体', 215],
    ['chatFontCustomPlaceholderShort', 'Font family names, comma-separated', '输入字体名称，多个以逗号分隔', 625],
    ['codeFontCustomPlaceholderShort', 'Monospace font families, comma-separated', '输入等宽字体名，逗号分隔', 655],
  ]) {
    out[`ui-ext-fb:${k}`] = { en: enVal, zhCN: zhRef, def: `${sExtFile}:${ln}`, uses: [`${sExtFile}:${ln}`] };
  }

  const spFile = 'settings-panel.js';
  const spSrc = getFileText(spFile);
  const wbM = spSrc.match(/const STORAGE_WB_UI = O\.freeze\(\{([\s\S]*?)\n  \}\);/);
  if (wbM) {
    const wb = Function('O', `return O.freeze({${wbM[1]}});`)(Object);
    const enStart = findLine(spSrc, 'en: O.freeze({', 1616);
    for (const [k, enVal] of Object.entries(wb.en || {})) {
      const defLine = findLine(spSrc, `${k}:`, enStart) || enStart;
      out[`settings-wb:${k}`] = {
        en: enVal, zhCN: wb['zh-CN']?.[k] ?? '', def: `${spFile}:${defLine}`,
        uses: findPropOrCallUses(k, [spFile], ['swb', 'wbUi'], `${spFile}:${defLine}`),
      };
    }
  }
  out['settings:targetTitleAppearance'] = { en: 'Appearance', zhCN: '外观', def: `${spFile}:1834`, uses: [`${spFile}:1846`] };
  return out;
}

function extractOmni() {
  const out = {};
  const wpFile = 'vendor/omni-viewer/workbench-page.mjs';
  const wpSrc = getFileText(wpFile);
  const wpM = wpSrc.match(/export const WORKBENCH_I18N = \{([\s\S]*?)\n\};/);
  if (wpM) {
    for (const m of wpM[1].matchAll(/(\w+):\s*\[([^\]]*)\]/g)) {
      const vals = Function(`return [${m[2]}]`)();
      const ln = findLine(wpSrc, `${m[1]}:`, 183);
      out[`omni:${m[1]}`] = {
        en: vals[2], zhCN: vals[0], def: `${wpFile}:${ln}`,
        uses: findPropOrCallUses(m[1], [wpFile], ['tr', 'I18N_TABLE'], `${wpFile}:${ln}`),
      };
    }
  }
  for (const [k, enVal, zhVal, ln] of [
    ['fontSpecimen', 'The quick brown fox jumps over the lazy dog · 0123456789 != === => <= ->', '天地玄黄 宇宙洪荒 · The quick brown fox jumps over the lazy dog · 0123456789 != === => <= ->', 2405],
    ['asciiSymbols', 'ASCII & Symbols', '', 2434],
    ['mermaidDiagram', 'Mermaid Diagram', '', 2560],
    ['workbenchTitle', 'Workbench', '', 2560],
  ]) {
    out[`omni-extra:${k}`] = { en: enVal, zhCN: zhVal, def: `${wpFile}:${ln}`, uses: [`${wpFile}:${ln}`] };
  }
  const ocFile = 'vendor/omni-viewer/omni-client.js';
  const ocSrc = getFileText(ocFile);
  const ocObj = Function(`return {${ocSrc.match(/const FALLBACK_ROWS = \{([\s\S]*?)\n  \};/)[1]}}`)();
  for (const [k, vals] of Object.entries(ocObj)) {
    const ln = findLine(ocSrc, `${k}:`, 35);
    out[`omni-client:${k}`] = {
      en: vals[2], zhCN: vals[0], def: `${ocFile}:${ln}`,
      uses: findPropOrCallUses(k, [ocFile, 'i18n-locales.js'], ['s', 'ui', 'strings'], `${ocFile}:${ln}`),
    };
  }
  return out;
}

function extractSwarmAndHost() {
  const swarmFile = 'vendor/host-i18n/swarm-zh-CN.json';
  const swRt = 'vendor/host-i18n/swarm-i18n-runtime.js';
  const swarm = JSON.parse(getFileText(swarmFile));
  const swarmOut = {};
  for (const [k, zhVal] of Object.entries(swarm.exact || {})) {
    swarmOut[`swarm-exact:${k}`] = { en: k, zhCN: zhVal, def: `${swarmFile}:1`, uses: [`${swRt}:241`] };
  }
  for (const [i, item] of (swarm.patterns || []).entries()) {
    swarmOut[`swarm-pattern:${String(i + 1).padStart(4, '0')}`] = {
      regex: item.regex, groups: countCaptureGroups(item.regex), en_hint: hintFor(item.regex),
      zhCN: item.replacement, def: `${swarmFile}:1`, uses: [`${swRt}:245`],
    };
  }
  for (const [i, item] of (swarm.optionPatterns || []).entries()) {
    swarmOut[`swarm-option:${String(i + 1).padStart(4, '0')}`] = {
      regex: item.regex, groups: countCaptureGroups(item.regex), en_hint: hintFor(item.regex),
      zhCN: item.replacement, def: `${swarmFile}:1`, uses: [`${swRt}:244`],
    };
  }
  const protUseLine = {
    team: 289, threads: 290, needs: 292, waiting: 292, stuck: 292, running: 292, blocked: 292, planned: 292, done: 292,
    none_needs: 301, none_waiting: 301, none_stuck: 301, none_running: 301, none_blocked: 301, none_planned: 301,
    lead: 305, progress: 307, goal: 310, now: 313, compare: 315, expand: 316, more: 317,
  };
  for (const [k, enVal] of Object.entries(swarm.protectedUiKeys || {})) {
    swarmOut[`protected:${k}`] = {
      en: enVal, zhCN: swarm.exact?.[enVal] ?? '', def: `${swarmFile}:1`,
      uses: [`${swRt}:233`, `${swRt}:${protUseLine[k] || 284}`],
    };
  }

  const hostFile = 'vendor/host-i18n/zh-CN.json';
  const hrFile = 'vendor/host-i18n/host-i18n-runtime.js';
  const rpFile = 'vendor/host-i18n/reverse-patterns.js';
  const host = JSON.parse(getFileText(hostFile));
  const hostRefIndex = new Map();
  for (const rel of [hrFile, rpFile]) {
    const lines = getFileLines(rel);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.trim().startsWith('//')) continue;
      for (const m of l.matchAll(/'((?:\\.|[^'\\]){1,120})'|"((?:\\.|[^"\\]){1,120})"/g)) {
        const lit = m[1] ?? m[2];
        let arr = hostRefIndex.get(lit);
        if (!arr) { arr = []; hostRefIndex.set(lit, arr); }
        const ref = `${rel}:${i + 1}`;
        if (!arr.includes(ref) && arr.length < 6) arr.push(ref);
      }
    }
  }
  const hostExact = {};
  for (const [k, zhVal] of Object.entries(host.exact || {})) {
    const refs = hostRefIndex.get(k) || [];
    hostExact[`exact:${k}`] = { en: k, zhCN: zhVal, def: `${hostFile}:1`, uses: refs.length ? refs : [`${hrFile}:1267`] };
  }
  const hostPatterns = {};
  for (const [i, item] of (host.patterns || []).entries()) {
    hostPatterns[`pattern:${String(i + 1).padStart(4, '0')}`] = {
      regex: item.regex, groups: countCaptureGroups(item.regex), en_hint: hintFor(item.regex),
      zhCN: item.replacement, def: `${hostFile}:1`, uses: [`${hrFile}:1269`],
    };
  }
  hostPatterns['cross-node:planAlertType'] = { en: 'Type', zhCN: '输入', def: `${hrFile}:2077`, uses: [`${hrFile}:2076`, `${rpFile}:533`] };
  hostPatterns['cross-node:alsoIncludesLead'] = { en: 'Also includes', zhCN: '在此项目中工作时，也包含', def: `${hrFile}:2085`, uses: [`${hrFile}:2087`, `${rpFile}:539`] };
  hostPatterns['cross-node:alsoIncludesTail'] = { en: 'when working in this project.', zhCN: '。', def: `${hrFile}:2085`, uses: [`${hrFile}:2091`, `${rpFile}:540`] };
  return { swarmOut, hostExact, hostPatterns };
}

function writeChunks(prefix, entries) {
  const rows = Object.entries(entries);
  const files = [];
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const n = String(Math.floor(i / CHUNK_SIZE) + 1).padStart(2, '0');
    const filename = `${prefix}-${n}.json`;
    const sliceObj = Object.fromEntries(rows.slice(i, i + CHUNK_SIZE));
    fs.writeFileSync(path.join(outDir, filename), `${JSON.stringify(sliceObj, null, 2)}\n`, 'utf8');
    files.push({ filename, count: Object.keys(sliceObj).length });
  }
  return files;
}

fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) {
  if (f.endsWith('.json')) fs.unlinkSync(path.join(outDir, f));
}

const { swarmOut, hostExact, hostPatterns } = extractSwarmAndHost();
const domains = [
  ['ui-settings', extractUiSettings()],
  ['runtime-addons', extractRuntimeAddons(ctx)],
  ['thought', extractThought(ctx)],
  ['sidebar', await extractSidebar(ctx)],
  ['picker-effort', extractPickerEffort(ctx)],
  ['omni', extractOmni()],
  ['cli-daemon', extractCliDaemon(ctx)],
  ['installer-cs', extractInstallerCs(ctx)],
  ['installer-swift', extractInstallerSwift(ctx)],
  ['swarm', swarmOut],
  ['host-exact', hostExact],
  ['host-patterns', hostPatterns],
];

const summary = domains.map(([prefix, data]) => ({ prefix, total: Object.keys(data).length, files: writeChunks(prefix, data) }));
for (const s of summary) {
  console.log(`${s.prefix}: ${s.total} items -> ${s.files.map((f) => `${f.filename}(${f.count})`).join(', ')}`);
}
console.log(`GRAND TOTAL: ${summary.reduce((a, b) => a + b.total, 0)} items across ${summary.reduce((a, b) => a + b.files.length, 0)} JSON files.`);
