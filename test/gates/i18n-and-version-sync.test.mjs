import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { checkVersionSync } from '../../scripts/bump-version.mjs';
import { WORKBENCH_I18N } from '../../vendor/omni-viewer/workbench-page.mjs';
import {
  GREETING_POOLS,
  HERO_GREETING_POOLS,
  normalizeGreetingLang,
} from '../../vendor/sidebar-studio/state-machine.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const i18nCore = require(path.join(ROOT, 'i18n-core.js'));
const i18nLocales = require(path.join(ROOT, 'i18n-locales.js'));

const CANONICAL_LOCALES = ['vi', 'en'];
const VISIBLE_LANG_OPTIONS = ['vi', 'en'];
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const LITERAL_CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const FORBIDDEN_TERM_RE = /\u516b\u65b9\u65c5\u4eba|octopath/i;
const BINARY_ASSET_EXT_RE = /\.(?:png|jpe?g|gif|webp|ico|icns|bmp|tiff?|woff2?|ttf|otf|eot|zip|tar|gz|7z|dmg|pkg|exe|dll|so|dylib|bin|pdb|pdf|svg|db|sqlite|vscdb|asar)$/i;

function listRepoFiles() {
  try {
    const tracked = execFileSync('git', ['ls-files'], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return [...new Set([...tracked.split(/\r?\n/), ...untracked.split(/\r?\n/)])]
      .map((s) => s.trim())
      .filter((s) => s && fs.existsSync(path.join(ROOT, s)))
      .sort();
  } catch {
    return [];
  }
}

test('Law 9a: Bilingual vi + en completeness, LANG_OPTIONS=[vi, en], 0 CJK in vi/en, 0 standalone yue dictionaries', () => {
  // 1) Core i18n-core.js + i18n-locales.js
  assert.deepEqual(
    i18nCore.LANG_OPTIONS.map((o) => o.id),
    VISIBLE_LANG_OPTIONS,
    'i18n-core LANG_OPTIONS must expose [vi, en]'
  );
  assert.deepEqual([...i18nCore.SUPPORTED_LANG_IDS], CANONICAL_LOCALES, 'i18n-core SUPPORTED_LANG_IDS must be [vi, en]');
  assert.equal(i18nCore.normalizeLanguage('vi-VN'), 'vi');
  assert.equal(i18nCore.normalizeLanguage('en-US'), 'en');
  assert.equal(i18nCore.normalizeLanguage('yue'), 'en');
  assert.equal(i18nCore.normalizeLanguage('zh-yue'), 'en');
  assert.equal(i18nCore.normalizeLanguage('tr-TR'), 'en');

  assert.deepEqual(i18nLocales.LANG_IDS, CANONICAL_LOCALES, 'i18n-locales LANG_IDS must be [vi, en]');
  const viKeys = Object.keys(i18nLocales.getUiStrings('vi'));
  const enKeys = Object.keys(i18nLocales.getUiStrings('en'));
  assert.deepEqual(enKeys, viKeys, 'i18n-locales vi and en keysets must match 100%');
  for (const loc of CANONICAL_LOCALES) {
    const dict = i18nLocales.getUiStrings(loc);
    for (const k of viKeys) {
      const rawVal = dict[k];
      const rendered = typeof rawVal === 'function' ? String(rawVal(3, 5)) : rawVal;
      assert.ok(typeof rendered === 'string' && rendered.length > 0, `i18n-locales[${loc}].${k} must be non-empty`);
      assert.equal(
        CJK_RE.test(rendered),
        false,
        `i18n-locales[${loc}].${k} must contain 0 CJK chars: "${rendered}"`
      );
    }
  }

  // 2) Omni Workbench 2-column table ([vi, en], zero yue column)
  for (const [k, row] of Object.entries(WORKBENCH_I18N)) {
    assert.equal(row.length, CANONICAL_LOCALES.length, `WORKBENCH_I18N.${k} must have exactly 2 locale columns [vi, en]`);
    for (let i = 0; i < CANONICAL_LOCALES.length; i++) {
      const loc = CANONICAL_LOCALES[i];
      assert.ok(typeof row[i] === 'string' && row[i].length > 0, `WORKBENCH_I18N.${k}[${loc}] must be non-empty`);
      assert.equal(CJK_RE.test(row[i]), false, `WORKBENCH_I18N.${k}[${loc}] must contain 0 CJK chars: "${row[i]}"`);
    }
  }

  // 3) Sidebar Studio greeting pools (vi + en, zero standalone yue, legacy yue -> en fallback)
  assert.equal(GREETING_POOLS.yue, undefined, 'GREETING_POOLS must not contain standalone yue');
  assert.equal(HERO_GREETING_POOLS.yue, undefined, 'HERO_GREETING_POOLS must not contain standalone yue');
  assert.deepEqual(Object.keys(GREETING_POOLS).sort(), ['en', 'vi'], 'GREETING_POOLS must cover exactly vi and en');
  assert.deepEqual(Object.keys(HERO_GREETING_POOLS).sort(), ['en', 'vi'], 'HERO_GREETING_POOLS must cover exactly vi and en');
  assert.equal(normalizeGreetingLang('vi-VN'), 'vi');
  assert.equal(normalizeGreetingLang('en-US'), 'en');
  assert.equal(normalizeGreetingLang('yue'), 'en');
  assert.equal(normalizeGreetingLang('zh-yue'), 'en');
  assert.equal(normalizeGreetingLang('tr-TR'), 'en');
  for (const loc of CANONICAL_LOCALES) {
    assert.ok(GREETING_POOLS[loc]?.withUser?.length > 0, `GREETING_POOLS[${loc}].withUser missing`);
    assert.ok(HERO_GREETING_POOLS[loc]?.headlines?.length > 0, `HERO_GREETING_POOLS[${loc}].headlines missing`);
    const texts = [
      ...GREETING_POOLS[loc].withUser,
      ...GREETING_POOLS[loc].anonymous,
      ...HERO_GREETING_POOLS[loc].eyebrowWithUser,
      ...HERO_GREETING_POOLS[loc].eyebrowAnonymous,
      ...HERO_GREETING_POOLS[loc].headlines,
    ];
    for (const s of texts) {
      assert.equal(CJK_RE.test(s), false, `Sidebar greeting [${loc}] leaked CJK: "${s}"`);
    }
  }

  // 4) Sidebar client & modals have no standalone yue dictionary/option
  for (const rel of ['vendor/sidebar-studio/sidebar-client.js', 'vendor/sidebar-studio/sidebar-client-modals.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/^\s*['"]?yue['"]?\s*:/m.test(src), false, `${rel} must not declare standalone yue dictionary`);
  }
});

test('Law 9b: Zero forbidden third-party game terms across all user-facing docs, metadata, UI copy, locales & src/', () => {
  const tracked = listRepoFiles();
  // Legacy internal physical filename & teardown global bridge symbols preserved solely for backward-compatible loading/cleanup
  const LEGACY_INTERNAL_SYMBOL_RE = /octopath-stage-webgl\.js|__agOctopath(?:StageWebGL|TavernAtlas)\b/g;
  const userFacingTargets = new Set([
    'README.md',
    'CHANGELOG.md',
    'package.json',
    'plugin.json',
    'i18n-core.js',
    'i18n-locales.js',
    'settings-panel.js',
    'ui-runtime.js',
    'home-studio-panel.js',
    'context-menu-btw.js',
    'vendor/omni-viewer/workbench-page.mjs',
    'vendor/sidebar-studio/state-machine.mjs',
    'vendor/sidebar-studio/sidebar-client.js',
    'vendor/sidebar-studio/sidebar-client-modals.js',
  ]);
  for (const rel of tracked) {
    if (
      rel.startsWith('src/') ||
      rel.startsWith('docs/') ||
      rel.startsWith('.github/') ||
      rel.startsWith('installer/')
    ) {
      userFacingTargets.add(rel);
    }
  }

  const hits = [];
  for (const rel of [...userFacingTargets].sort()) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    if (!/\.(?:md|json|mjs|cjs|js|html|cff|cs|swift|txt|yml|yaml|manifest)$/i.test(rel)) continue;
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const scrubbed = line.replace(LEGACY_INTERNAL_SYMBOL_RE, '');
      if (FORBIDDEN_TERM_RE.test(scrubbed)) {
        hits.push(`${rel}:${idx + 1}: ${line.trim().slice(0, 100)}`);
      }
    });
  }

  assert.deepEqual(hits, [], `Forbidden terminology detected in user-facing/src files:\n${hits.join('\n')}`);
});

test('Law 9c: Zero literal CJK characters across all tracked text files (production & tests)', () => {
  const tracked = listRepoFiles();
  assert.ok(tracked.length > 50, `Expected > 50 tracked repo files, got ${tracked.length}`);
  const hits = [];
  for (const rel of tracked) {
    if (BINARY_ASSET_EXT_RE.test(rel)) continue;
    const abs = path.join(ROOT, rel);
    let buf;
    try {
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink() || !st.isFile()) continue;
      buf = fs.readFileSync(abs);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue;
    const lines = buf.toString('utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (LITERAL_CJK_RE.test(lines[i])) {
        hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 100)}`);
      }
    }
  }
  assert.equal(
    hits.length,
    0,
    `Literal CJK characters detected in ${hits.length} line(s) across tracked files:\n${hits.slice(0, 40).join('\n')}${hits.length > 40 ? `\n... (+${hits.length - 40} more)` : ''}`
  );
});

test('Law 3: Single version SSOT (package.json#version) matches all static anchors & CHANGELOG hygiene', () => {
  const result = checkVersionSync(ROOT);
  assert.equal(
    result.ok,
    true,
    `Version SSOT sync failed (${result.version}):\n${result.errors.join('\n')}`
  );
  assert.ok(result.checked.length >= 15, `Expected >= 15 version anchors verified, got ${result.checked.length}`);
});

test('Permanent Slim Gate: deleted Ch4/Ch5 paths stay absent & 0 unused UI keys in i18n-locales.js', () => {
  const cdp = require(path.join(ROOT, 'cdp.js'));

  // 1) Deleted Ch4/Ch5 modules & obsolete swarm coordinator must remain permanently absent
  for (const deletedRel of [
    'vendor/host-i18n',
    'vendor/thought-translator',
    'src/channels/builders-i18n.cjs',
    'src/daemon/swarm-session-manager.mjs',
  ]) {
    assert.equal(
      fs.existsSync(path.join(ROOT, deletedRel)),
      false,
      `Permanently deleted path must stay absent: ${deletedRel}`
    );
  }
  const channelIds = cdp.CHANNEL_REGISTRY.map((c) => c.id);
  assert.equal(channelIds.includes('hostI18n'), false, 'hostI18n channel must stay permanently removed');
  assert.equal(channelIds.includes('thoughtTranslate'), false, 'thoughtTranslate channel must stay permanently removed');

  // 2) Every UI key in i18n-locales.js must be referenced in production source (0 dead i18n keys)
  let untracked = [];
  try {
    untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {}
  const prodFiles = [...new Set([...listRepoFiles(), ...untracked])].filter(
    (rel) =>
      /\.(?:js|cjs|mjs|cs|swift)$/.test(rel) &&
      !rel.startsWith('test/') &&
      rel !== 'i18n-locales.js' &&
      fs.existsSync(path.join(ROOT, rel))
  );
  let corpus = '';
  for (const rel of prodFiles) {
    corpus += '\n' + fs.readFileSync(path.join(ROOT, rel), 'utf8');
  }

  // Account cleanly for dynamic RS(key, opts, explicitStem?) calls in settings-panel.js
  const spSrc = fs.readFileSync(path.join(ROOT, 'settings-panel.js'), 'utf8');
  const dynamicKeys = new Set();
  const rsRe = /\bRS\(\s*'([A-Za-z0-9_]+)'/g;
  let rm;
  while ((rm = rsRe.exec(spSrc))) {
    const key = rm[1];
    let idx = rm.index + 3;
    let depth = 1;
    let inStr = null;
    const args = [];
    let argStart = idx;
    for (; idx < spSrc.length && depth > 0; idx++) {
      const ch = spSrc[idx];
      if (inStr) {
        if (ch === '\\') { idx += 1; continue; }
        if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1;
        if (depth === 0) args.push(spSrc.slice(argStart, idx).trim());
      } else if (ch === ',' && depth === 1) {
        args.push(spSrc.slice(argStart, idx).trim());
        argStart = idx + 1;
      }
    }
    let stem = key[0].toUpperCase() + key.slice(1);
    if (args.length >= 3) {
      const sm = args[2].match(/^['"]([A-Za-z0-9_]+)['"]$/);
      if (sm) stem = sm[1];
    }
    dynamicKeys.add(`set${stem}Title`);
    dynamicKeys.add(`set${stem}Desc`);
  }

  const allKeys = Object.keys(i18nLocales.getUiStrings('vi'));
  const unused = [];
  for (const k of allKeys) {
    if (dynamicKeys.has(k)) continue;
    const re = new RegExp(`(?<![A-Za-z0-9_$])${k}(?![A-Za-z0-9_$])`);
    if (!re.test(corpus)) unused.push(k);
  }
  assert.deepEqual(unused, [], `Unused i18n-locales.js UI keys detected (${unused.length}): ${unused.join(', ')}`);
});
