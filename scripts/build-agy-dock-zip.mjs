#!/usr/bin/env node
// Build an AGY Dock external plugin package ZIP (dung-vu.agy-prism-studio-v<version>.zip).
// Zero external npm dependencies: reuses pure Node zlib ZIP builder from scripts/build-common.mjs
// and authoritative manifest helpers from src/utils/sync-manifest.cjs.
// Supports both live working-tree packaging (default, for CI/release) and historical git-tag
// packaging (--git-ref vX.Y.Z --repo <path>) without mutating working trees.
//
// AGY Dock managed-mode sanitization (applied only to packaged copies; source tree untouched):
// 1. Exclude standalone autostart/injection entrypoints (sidecars/daemon/sidecar.json, inject.js, remove.js, plugin.json)
// 2. Replace sidecars/daemon/update-service.mjs with a zero-network managed stub (prevents launching standalone .exe installer)
// 3. Sanitize cdp.js and src/platform/{win-lnk,shortcut-guard,host-relaunch,locale-dialog,relaunch-helper}.cjs
//    copies so shortcut patching, host probing, prompts, and detached relaunch are safe no-ops
// 4. Hide built-in updater, auto-update/channel selector, and one-click uninstall controls in settings-panel.js & style.css copies

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR, cdp, buildZip } from './build-common.mjs';

const require = createRequire(import.meta.url);
const {
  DEFAULT_SYNC_SUBDIRS,
  isSafeManagedRelPath,
  shouldExcludeSyncRelPath,
} = require('../src/utils/sync-manifest.cjs');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const AGY_DOCK_PLUGIN_ID = 'dung-vu.agy-prism-studio';
export const AGY_DOCK_PLUGIN_NAME = 'AGY Prism Studio';
export const AGY_DOCK_AUTHOR = 'Dung-Vu';
export const AGY_DOCK_HOMEPAGE = 'https://github.com/Dung-Vu/agy-prism-studio';
export const AGY_DOCK_DESCRIPTION =
  'Optical UI & Motion Suite for Antigravity — themes, 512K context vial, effort slider, thought translator & workbench tools.';

const BANNED_EXTS = new Set([
  '.exe', '.dll', '.msi', '.scr', '.com', '.pif', '.sys', '.drv',
  '.ocx', '.cpl', '.vbs', '.hta', '.bat', '.cmd',
]);

const NON_RUNTIME_TEST_RE = /\.(?:test|spec)\.(?:cjs|mjs|js)$/i;

// Standalone entrypoints and native Sidecar autostart manifest excluded from AGY Dock bundles
export const EXCLUDED_STANDALONE_FILES = new Set([
  'sidecars/daemon/sidecar.json',
  'inject.js',
  'remove.js',
  'plugin.json',
  'tools/patch-asar.cjs',
]);

function isSafeArchiveRelPath(rel) {
  if (!rel || typeof rel !== 'string') return false;
  const norm = rel.replace(/\\/g, '/');
  if (!isSafeManagedRelPath(norm)) return false;
  if (EXCLUDED_STANDALONE_FILES.has(norm)) return false;
  if (shouldExcludeSyncRelPath(norm)) return false;
  const segs = norm.split('/');
  if (segs.some((s) => s.startsWith('.'))) return false;
  if (NON_RUNTIME_TEST_RE.test(norm)) return false;
  const ext = path.extname(norm).toLowerCase();
  if (BANNED_EXTS.has(ext)) return false;
  return true;
}

function findMatchingDelimiter(sourceText, openIdx, openChar, closeChar) {
  let depth = 0;
  let quote = '';
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openIdx; i < sourceText.length; i += 1) {
    const ch = sourceText[i];
    const next = sourceText[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Locate and replace a function declaration via lexer-aware delimiter matching (supports top-level and indented factory functions).
 */
function replaceFunctionDeclaration(sourceText, fnName, replacementSource) {
  const re = new RegExp(`(?:^|\\r?\\n)([ \\t]*)((?:async\\s+)?function\\s+${fnName}\\s*\\()`);
  const match = re.exec(sourceText);
  if (!match) return sourceText;
  const lineStartOffset = match[0].startsWith('\r\n') ? 2 : match[0].startsWith('\n') ? 1 : 0;
  const indent = match[1] || '';
  const startIdx = match.index + lineStartOffset + indent.length;
  const openParen = sourceText.indexOf('(', startIdx);
  if (openParen < 0) return sourceText;
  const closeParen = findMatchingDelimiter(sourceText, openParen, '(', ')');
  if (closeParen < 0) return sourceText;
  const openBrace = sourceText.indexOf('{', closeParen + 1);
  if (openBrace < 0) return sourceText;
  const closeBrace = findMatchingDelimiter(sourceText, openBrace, '{', '}');
  if (closeBrace < 0) return sourceText;
  const indentedReplacement = replacementSource.replace(/\n/g, `\n${indent}`);
  return sourceText.slice(0, startIdx) + indentedReplacement + sourceText.slice(closeBrace + 1);
}

function clearMultilineArrayConst(sourceText, constNames) {
  let text = String(sourceText || '');
  for (const name of constNames) {
    const re = new RegExp(`const\\s+${name}\\s*=\\s*\\[[\\s\\S]*?\\]\\.join\\('\\\\n'\\);`);
    text = text.replace(re, `const ${name} = '';`);
  }
  return text;
}

const AGY_DOCK_CDP_EXPORTS_PATCH = [
  '',
  '// AGY Dock managed safety overrides: disable standalone shortcut, relaunch & prompt helpers',
  "module.exports.MAC_DETACHED_RELAUNCH_SH = '';",
  "module.exports.runWindowsShortcutAdapter = () => ({ supported: false, entries: [], patched: [], restored: [], skipped: [], disabled: 'agy-dock', applyUpdates: () => ({ applied: [], skipped: [] }) });",
  "module.exports.runWindowsShortcutAdapterAsync = async () => ({ supported: false, entries: [], patched: [], restored: [], skipped: [], disabled: 'agy-dock', applyUpdates: async () => ({ applied: [], skipped: [] }) });",
  "module.exports.ensureAntigravityShortcutsCdpFlag = () => ({ supported: false, scanned: 0, matched: 0, patched: [], alreadySet: [], skipped: [], disabled: 'agy-dock' });",
  "module.exports.ensureAntigravityShortcutsCdpFlagAsync = async () => ({ supported: false, scanned: 0, matched: 0, patched: [], alreadySet: [], skipped: [], disabled: 'agy-dock' });",
  "module.exports.restoreAntigravityShortcutsCdpFlag = () => ({ supported: false, restored: [], skipped: [], disabled: 'agy-dock' });",
  "module.exports.detectRunningAntigravityHostSync = () => ({ running: false, pid: 0, exePath: '', hasCdpFlag: true, disabled: 'agy-dock' });",
  "module.exports.detectRunningAntigravityHost = async () => ({ running: false, pid: 0, exePath: '', hasCdpFlag: true, disabled: 'agy-dock' });",
  "module.exports.promptUserForHostRelaunch = () => ({ confirmed: false, supported: false, reason: 'disabled-in-agy-dock' });",
  "module.exports.executeHostRelaunchSequence = async () => ({ relaunched: false, reason: 'disabled-in-agy-dock' });",
  "module.exports.spawnDetachedHostRelaunchHelper = () => ({ spawned: false, reason: 'disabled-in-agy-dock' });",
  "module.exports.runWindowsDetachedRelaunchTask = async () => ({ relaunched: false, reason: 'disabled-in-agy-dock' });",
  "module.exports.suspendAntigravityRunInBackground = () => ({ modified: false, originalValue: undefined, path: '', skippedReason: 'disabled-in-agy-dock' });",
  'module.exports.restoreAntigravityRunInBackground = async () => ({ restored: false, skipped: true, attempts: 0 });',
  'module.exports.requestLoopbackCdpBrowserClose = async () => false;',
  '',
].join('\n');

/**
 * Sanitize cdp.js copy for AGY Dock managed mode:
 * Supports both v1.0.7 monolithic layout and v1.0.8+ src/platform/ facade, turning shortcut/probe/prompt/relaunch exports into safe no-ops.
 */
export function adaptCdpForAgyDock(sourceText) {
  let text = clearMultilineArrayConst(sourceText, [
    'WIN_SHORTCUT_LIST_PS',
    'WIN_SHORTCUT_APPLY_PS',
    'WIN_HOST_PROBE_PS',
    'WIN_MESSAGEBOX_PS',
    'WIN_DETACHED_RELAUNCH_PS',
    'WIN_WMI_BREAKAWAY_PS',
    'MAC_DETACHED_RELAUNCH_SH',
  ]);

  const b64Consts = [
    'WIN_SHORTCUT_LIST_B64',
    'WIN_SHORTCUT_APPLY_B64',
    'WIN_HOST_PROBE_B64',
    'WIN_MESSAGEBOX_B64',
    'WIN_DETACHED_RELAUNCH_B64',
    'WIN_WMI_BREAKAWAY_B64',
  ];
  for (const name of b64Consts) {
    const re = new RegExp(`const\\s+${name}\\s*=[^\\r\\n;]+;`);
    text = text.replace(re, `const ${name} = '';`);
  }

  const noopFunctions = [
    [
      'runWindowsShortcutAdapter',
      "function runWindowsShortcutAdapter() {\n  return { supported: false, entries: [], patched: [], restored: [], skipped: [], disabled: 'agy-dock', applyUpdates: () => ({ applied: [], skipped: [] }) };\n}",
    ],
    [
      'runWindowsShortcutAdapterAsync',
      "async function runWindowsShortcutAdapterAsync() {\n  return { supported: false, entries: [], patched: [], restored: [], skipped: [], disabled: 'agy-dock', applyUpdates: async () => ({ applied: [], skipped: [] }) };\n}",
    ],
    [
      'ensureAntigravityShortcutsCdpFlagAsync',
      "async function ensureAntigravityShortcutsCdpFlagAsync() {\n  return { supported: false, scanned: 0, matched: 0, patched: [], alreadySet: [], skipped: [], disabled: 'agy-dock' };\n}",
    ],
    [
      'ensureAntigravityShortcutsCdpFlag',
      "function ensureAntigravityShortcutsCdpFlag() {\n  return { supported: false, scanned: 0, matched: 0, patched: [], alreadySet: [], skipped: [], disabled: 'agy-dock' };\n}",
    ],
    [
      'restoreAntigravityShortcutsCdpFlag',
      "function restoreAntigravityShortcutsCdpFlag() {\n  return { supported: false, restored: [], skipped: [], disabled: 'agy-dock' };\n}",
    ],
    [
      'detectRunningAntigravityHostSync',
      "function detectRunningAntigravityHostSync() {\n  return { running: false, pid: 0, exePath: '', hasCdpFlag: true, disabled: 'agy-dock' };\n}",
    ],
    [
      'detectRunningAntigravityHost',
      "async function detectRunningAntigravityHost() {\n  return { running: false, pid: 0, exePath: '', hasCdpFlag: true, disabled: 'agy-dock' };\n}",
    ],
    [
      'promptUserForHostRelaunch',
      "function promptUserForHostRelaunch() {\n  return { confirmed: false, supported: false, reason: 'disabled-in-agy-dock' };\n}",
    ],
    [
      'executeHostRelaunchSequence',
      "async function executeHostRelaunchSequence() {\n  return { relaunched: false, reason: 'disabled-in-agy-dock' };\n}",
    ],
    [
      'spawnDetachedHostRelaunchHelper',
      "function spawnDetachedHostRelaunchHelper() {\n  return { spawned: false, reason: 'disabled-in-agy-dock' };\n}",
    ],
  ];

  for (const [fnName, body] of noopFunctions) {
    text = replaceFunctionDeclaration(text, fnName, body);
  }

  // Strip standalone --run-relaunch-task CLI self-launch branch
  text = text.replace(/\r?\nif\s*\(require\.main\s*===\s*module\)\s*\{[\s\S]*?\r?\n\}\s*$/, '\n');

  if (text.includes('module.exports = {') && !text.includes('AGY Dock managed safety overrides')) {
    text += AGY_DOCK_CDP_EXPORTS_PATCH;
  }

  return text;
}

/**
 * Sanitize src/platform/*.cjs copies to neutralize standalone shortcut, host-probe, prompt, and detached-relaunch logic.
 */
export function adaptPlatformModuleForAgyDock(normRel, sourceText) {
  let text = String(sourceText || '');
  if (normRel === 'src/platform/win-lnk.cjs') {
    text = replaceFunctionDeclaration(
      text,
      'writeWindowsLnkArgumentsSync',
      "function writeWindowsLnkArgumentsSync() {\n  return { skipped: true, disabled: 'agy-dock' };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'runWindowsShortcutAdapter',
      "function runWindowsShortcutAdapter() {\n  return { supported: false, entries: [], patched: [], restored: [], skipped: [], disabled: 'agy-dock', applyUpdates: () => ({ applied: [], skipped: [] }) };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'runWindowsShortcutAdapterAsync',
      "async function runWindowsShortcutAdapterAsync() {\n  return { supported: false, entries: [], patched: [], restored: [], skipped: [], disabled: 'agy-dock', applyUpdates: async () => ({ applied: [], skipped: [] }) };\n}"
    );
    return text;
  }
  if (normRel === 'src/platform/shortcut-guard.cjs') {
    text = replaceFunctionDeclaration(
      text,
      'ensureAntigravityShortcutsCdpFlagAsync',
      "async function ensureAntigravityShortcutsCdpFlagAsync() {\n  return { supported: false, scanned: 0, matched: 0, patched: [], alreadySet: [], skipped: [], disabled: 'agy-dock' };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'ensureAntigravityShortcutsCdpFlag',
      "function ensureAntigravityShortcutsCdpFlag() {\n  return { supported: false, scanned: 0, matched: 0, patched: [], alreadySet: [], skipped: [], disabled: 'agy-dock' };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'restoreAntigravityShortcutsCdpFlag',
      "function restoreAntigravityShortcutsCdpFlag() {\n  return { supported: false, restored: [], skipped: [], disabled: 'agy-dock' };\n}"
    );
    return text;
  }
  if (normRel === 'src/platform/host-relaunch.cjs') {
    text = replaceFunctionDeclaration(
      text,
      'detectRunningAntigravityHostSync',
      "function detectRunningAntigravityHostSync() {\n  return { running: false, pid: 0, exePath: '', hasCdpFlag: true, disabled: 'agy-dock' };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'detectRunningAntigravityHost',
      "async function detectRunningAntigravityHost() {\n  return { running: false, pid: 0, exePath: '', hasCdpFlag: true, disabled: 'agy-dock' };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'recordRelaunchPromptState',
      "function recordRelaunchPromptState() {\n  return { disabled: 'agy-dock' };\n}"
    );
    return text;
  }
  if (normRel === 'src/platform/locale-dialog.cjs') {
    text = clearMultilineArrayConst(text, ['MAC_DIALOG_APPLESCRIPT']);
    text = replaceFunctionDeclaration(
      text,
      'promptUserForHostRelaunch',
      "function promptUserForHostRelaunch() {\n  return { confirmed: false, supported: false, reason: 'disabled-in-agy-dock' };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'executeHostRelaunchSequence',
      "async function executeHostRelaunchSequence() {\n  return { relaunched: false, reason: 'disabled-in-agy-dock' };\n}"
    );
    return text;
  }
  if (normRel === 'src/platform/relaunch-helper.cjs') {
    text = clearMultilineArrayConst(text, ['MAC_DETACHED_RELAUNCH_SH']);
    text = replaceFunctionDeclaration(
      text,
      'suspendAntigravityRunInBackground',
      "function suspendAntigravityRunInBackground() {\n  return { modified: false, originalValue: undefined, path: '', skippedReason: 'disabled-in-agy-dock' };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'restoreAntigravityRunInBackground',
      'async function restoreAntigravityRunInBackground() {\n  return { restored: false, skipped: true, attempts: 0 };\n}'
    );
    text = replaceFunctionDeclaration(
      text,
      'requestLoopbackCdpBrowserClose',
      'async function requestLoopbackCdpBrowserClose() {\n  return false;\n}'
    );
    text = replaceFunctionDeclaration(
      text,
      'runWindowsDetachedRelaunchTask',
      "async function runWindowsDetachedRelaunchTask() {\n  return { relaunched: false, reason: 'disabled-in-agy-dock' };\n}"
    );
    text = replaceFunctionDeclaration(
      text,
      'spawnDetachedHostRelaunchHelper',
      "function spawnDetachedHostRelaunchHelper() {\n  return { spawned: false, reason: 'disabled-in-agy-dock' };\n}"
    );
    return text;
  }
  return text;
}

/**
 * Zero-network, zero-download UpdateService stub for AGY Dock managed mode (replaces standalone update-service.mjs).
 */
export function createManagedUpdateServiceSource(version = cdp?.PLUGIN_VERSION || '1.0.0') {
  const cleanVer = String(version || cdp?.PLUGIN_VERSION || '1.0.0').replace(/^v/i, '');
  return [
    '// AGY Prism Studio — Managed No-Op UpdateService for AGY Dock',
    '// Updates and lifecycle are managed exclusively by AGY Dock.',
    "export const RELEASES_PAGE_URL = 'https://github.com/Dung-Vu/agy-prism-studio/releases';",
    '',
    'export class UpdateService {',
    `  constructor({ currentVersion = ${JSON.stringify(cleanVer)}, channel = 'stable' } = {}) {`,
    '    this.currentVersion = String(currentVersion || "1.0.0");',
    "    this.channel = channel === 'beta' ? 'beta' : 'stable';",
    '    this.applying = false;',
    '  }',
    '  setChannel(next) {',
    "    const norm = next === 'beta' ? 'beta' : 'stable';",
    '    const changed = norm !== this.channel;',
    '    this.channel = norm;',
    '    return changed;',
    '  }',
    '  getStatus() {',
    '    return {',
    '      ok: true,',
    "      managedBy: 'agy-dock',",
    '      currentVersion: this.currentVersion,',
    '      latestVersion: this.currentVersion,',
    '      hasUpdate: false,',
    '      channel: this.channel,',
    '      updateChannel: this.channel,',
    '      checking: false,',
    '      applying: false,',
    '      manualRequired: false,',
    '    };',
    '  }',
    '  async checkForUpdates() {',
    '    return this.getStatus();',
    '  }',
    '  async applyReleaseUpdate() {',
    "    return { ...this.getStatus(), ok: false, applied: false, error: 'managed_by_agy_dock' };",
    '  }',
    '  dispose() {}',
    '}',
    '',
  ].join('\n');
}

/**
 * Sanitize settings-panel.js copy for AGY Dock managed mode:
 * Hides Git sync, check/apply update, auto-update/channel cards, and one-click uninstall in About,
 * and short-circuits blocked repo actions while keeping storage diagnostics, credits, and license info.
 */
export function adaptSettingsPanelForAgyDock(sourceText) {
  let text = String(sourceText || '');

  // 1. Short-circuit managed-blocked actions in frontend invokePrismRepoAction (keep storage-* / gomemlimit-* tools)
  text = text.replace(
    /const\s+invokePrismRepoAction\s*=\s*\(([^)]*)\)\s*=>\s*\{/,
    "const invokePrismRepoAction = ($1) => {\n    if (action === 'uninstall' || action === 'check-update' || action === 'apply-update' || action === 'update-status' || action === 'pull' || action === 'sync' || action === 'status') return Promise.resolve({ ok: action === 'update-status' || action === 'status', action, managedBy: 'agy-dock', isGitRepo: false, hasRemote: false, noRemote: true, hasUpdate: false, hasUpdates: false });"
  );

  // 2. Omit Git sync, update check/apply, auto-update/channel card, and one-click uninstall rows from aboutBox
  text = text.replace(
    /ap\(aboutBox,\s*ap\(mkEl\('div',\s*'ag-cs-about-repo-row'\),\s*repoInfo,\s*syncBtn\)\);/g,
    '/* managed by AGY Dock: git sync hidden */'
  );
  text = text.replace(
    /ap\(aboutBox,\s*ap\(updRow,\s*ap\(mkEl\('div',\s*'ag-cs-about-repo-info'\),\s*updChip,\s*updLinkSlot\),\s*ap\(mkEl\('div',\s*'ag-cs-thought-btn-group'\),\s*checkUpdBtn,\s*applyUpdBtn\)\)\);/g,
    '/* managed by AGY Dock: built-in updater hidden */'
  );
  text = text.replace(
    /ap\(aboutBox,\s*updNote,\s*ap\(mkEl\('div',\s*CARD_CLS\),\s*buildRow\(rowDefs\.autoUpdate\),\s*buildRow\(rowDefs\.updateChannel\)\)\);/g,
    '/* managed by AGY Dock: autoUpdate & updateChannel hidden */'
  );
  text = text.replace(
    /ap\(aboutBox,\s*ap\(mkEl\('div',\s*'ag-cs-about-repo-row'\),\s*ap\(mkEl\('div',\s*'ag-cs-about-repo-info'\),\s*uChip\),\s*uBtn\)\);/g,
    '/* managed by AGY Dock: built-in uninstall button hidden */'
  );
  text = text.replace(
    /ap\(\s*aboutBox,\s*ap\(\s*uBox,[\s\S]*?\),\s*(mkEl\('p',\s*'ag-cs-about-disclaimer'[\s\S]*?\))\s*\);/,
    'ap(aboutBox, $1);'
  );

  // 3. Silent startup probe checks storage health only; skip git repo status probe
  text = text.replace(
    /void\s+invokePrismRepoAction\('status',\s*version\)\.then\(\(st\)\s*=>\s*st\s*&&\s*applyRepoStatusView\(st,\s*false\)\);/g,
    '/* managed by AGY Dock: repo status probe skipped */'
  );

  return text;
}

const AGY_DOCK_MANAGED_HIDE_CSS =
  '\n/* AGY Dock managed mode: hide built-in updater & uninstall controls */\n' +
  '[data-ag-cs-update-row],[data-ag-cs-update-note],[data-ag-cs-update-badge],[data-ag-cs-uninstall],[data-ag-cs-uninstall-box]{display:none!important}\n';

export function buildAgyPluginManifest({ version, description = AGY_DOCK_DESCRIPTION } = {}) {
  const cleanVer = String(version || '1.0.0').trim().replace(/^v/i, '');
  const entryRelWin = `plugins\\${AGY_DOCK_PLUGIN_ID}\\agy-dock-entry.mjs`;
  return {
    schemaVersion: 1,
    id: AGY_DOCK_PLUGIN_ID,
    name: AGY_DOCK_PLUGIN_NAME,
    version: cleanVer,
    author: AGY_DOCK_AUTHOR,
    description,
    homepage: AGY_DOCK_HOMEPAGE,
    type: 'node-cdp',
    command: 'node',
    launchArgs: [entryRelWin, '--daemon', '--port', '{CDP_PORT}'],
    attachArgs: [entryRelWin, '--daemon', '--port', '{CDP_PORT}'],
    stopArgs: [entryRelWin, '--stop'],
    processMatch: `${AGY_DOCK_PLUGIN_ID}\\agy-dock-entry.mjs`,
    enabled: true,
    autoAttach: true,
    hasSettings: false,
  };
}

function extractRootFilesFromCdpSource(cdpSource) {
  const src = String(cdpSource || '');
  const found = new Set();
  for (const constName of ['RUNTIME_PARTS', 'SYNC_ROOT_FILES', 'BASE_SYNC_ROOT_FILES', 'DEFERRED_ROOT_MODULES']) {
    const re = new RegExp(`const\\s+${constName}\\s*=\\s*(?:Object\\.freeze\\s*\\(\\s*)?\\[([\\s\\S]*?)\\]`);
    const m = src.match(re);
    if (!m) continue;
    for (const item of m[1].matchAll(/['"]([^'"]+)['"]/g)) {
      const rel = item[1];
      if (rel && !rel.endsWith('/')) found.add(rel);
    }
  }
  return [...found];
}

const PLATFORM_ADAPT_TARGETS = new Set([
  'src/platform/win-lnk.cjs',
  'src/platform/shortcut-guard.cjs',
  'src/platform/host-relaunch.cjs',
  'src/platform/locale-dialog.cjs',
  'src/platform/relaunch-helper.cjs',
]);

function transformArchiveFile(normRel, rawBuf, cleanVer) {
  if (normRel === 'cdp.js') {
    return Buffer.from(adaptCdpForAgyDock(rawBuf.toString('utf8')), 'utf8');
  }
  if (PLATFORM_ADAPT_TARGETS.has(normRel)) {
    return Buffer.from(adaptPlatformModuleForAgyDock(normRel, rawBuf.toString('utf8')), 'utf8');
  }
  if (normRel === 'settings-panel.js') {
    return Buffer.from(adaptSettingsPanelForAgyDock(rawBuf.toString('utf8')), 'utf8');
  }
  if (normRel === 'style.css') {
    return Buffer.from(rawBuf.toString('utf8') + AGY_DOCK_MANAGED_HIDE_CSS, 'utf8');
  }
  if (normRel === 'sidecars/daemon/update-service.mjs') {
    return Buffer.from(createManagedUpdateServiceSource(cleanVer), 'utf8');
  }
  return rawBuf;
}

function collectRuntimeFilesFromWorktree(repoDir, cleanVer) {
  const entries = [];
  const seen = new Set();
  const push = (rel, buf) => {
    const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!isSafeArchiveRelPath(norm) || seen.has(norm)) return;
    seen.add(norm);
    entries.push({ name: norm, data: transformArchiveFile(norm, buf, cleanVer) });
  };

  // Reuse authoritative manifest (SYNC_ROOT_FILES / part-preprocess.cjs) + walk DEFAULT_SYNC_SUBDIRS (incl. src/)
  const resolvedRepo = path.resolve(repoDir);
  let syncRootFiles = resolvedRepo === path.resolve(ROOT_DIR) ? [...(cdp.SYNC_ROOT_FILES || [])] : [];
  for (const cand of ['src/compiler/part-preprocess.cjs', 'cdp.js']) {
    try {
      const p = path.join(resolvedRepo, cand);
      if (fs.existsSync(p)) {
        const parsed = extractRootFilesFromCdpSource(fs.readFileSync(p, 'utf8'));
        if (parsed.length > 0) {
          syncRootFiles = [...new Set([...syncRootFiles, ...parsed])];
        }
      }
    } catch {}
  }

  for (const rel of syncRootFiles) {
    const abs = path.join(resolvedRepo, rel);
    try {
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink() || !st.isFile()) continue;
      push(rel, fs.readFileSync(abs));
    } catch {}
  }

  for (const extraDoc of ['LICENSE']) {
    const abs = path.join(resolvedRepo, extraDoc);
    try {
      const st = fs.lstatSync(abs);
      if (!st.isSymbolicLink() && st.isFile()) {
        push(extraDoc, fs.readFileSync(abs));
      }
    } catch {}
  }

  const cfgExample = path.join(resolvedRepo, 'config.example.json');
  if (fs.existsSync(cfgExample)) {
    push('config.json', fs.readFileSync(cfgExample));
  }

  const walk = (subRel) => {
    const absDir = path.join(resolvedRepo, subRel);
    try {
      const dirSt = fs.lstatSync(absDir);
      if (dirSt.isSymbolicLink() || !dirSt.isDirectory()) return;
    } catch {
      return;
    }
    for (const dirent of fs.readdirSync(absDir, { withFileTypes: true })) {
      const name = dirent.name;
      if (!name || name.startsWith('.') || dirent.isSymbolicLink()) continue;
      const nextRel = `${subRel}/${name}`;
      if (shouldExcludeSyncRelPath(nextRel)) continue;
      const nextAbs = path.join(absDir, name);
      try {
        const st = fs.lstatSync(nextAbs);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          walk(nextRel);
        } else if (st.isFile()) {
          push(nextRel, fs.readFileSync(nextAbs));
        }
      } catch {}
    }
  };

  for (const sub of DEFAULT_SYNC_SUBDIRS) {
    walk(sub);
  }
  return entries;
}

function collectRuntimeFilesFromGitRef(repoDir, gitRef, versionOverride = null) {
  const tracked = execFileSync('git', ['-C', repoDir, 'ls-tree', '-r', '--name-only', gitRef], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  const trackedSet = new Set(tracked);

  const readGitFile = (rel) =>
    execFileSync('git', ['-C', repoDir, 'show', `${gitRef}:${rel}`], {
      maxBuffer: 32 * 1024 * 1024,
    });

  let version = versionOverride || null;
  if (!version && trackedSet.has('package.json')) {
    try {
      version = JSON.parse(readGitFile('package.json').toString('utf8')).version || null;
    } catch {}
  }
  if (!version) version = String(gitRef).replace(/^v/i, '');
  const cleanVer = String(version).trim().replace(/^v/i, '');

  const cdpRaw = readGitFile('cdp.js').toString('utf8');
  let syncRootFiles = extractRootFilesFromCdpSource(cdpRaw);
  if (trackedSet.has('src/compiler/part-preprocess.cjs')) {
    const ppRaw = readGitFile('src/compiler/part-preprocess.cjs').toString('utf8');
    syncRootFiles = [...new Set([...syncRootFiles, ...extractRootFilesFromCdpSource(ppRaw)])];
  }
  if (syncRootFiles.length === 0) {
    syncRootFiles = tracked.filter((f) => !f.includes('/') && !f.endsWith('.bat') && !f.endsWith('.md'));
  }

  const entries = [];
  const seen = new Set();
  const push = (rel, buf) => {
    const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!isSafeArchiveRelPath(norm) || seen.has(norm)) return;
    seen.add(norm);
    entries.push({ name: norm, data: transformArchiveFile(norm, buf, cleanVer) });
  };

  for (const rel of syncRootFiles) {
    if (!trackedSet.has(rel)) continue;
    push(rel, rel === 'cdp.js' ? Buffer.from(cdpRaw, 'utf8') : readGitFile(rel));
  }

  for (const extraDoc of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
    if (trackedSet.has(extraDoc)) push(extraDoc, readGitFile(extraDoc));
  }

  if (trackedSet.has('config.example.json')) {
    push('config.json', readGitFile('config.example.json'));
  }

  for (const rel of tracked) {
    if (!DEFAULT_SYNC_SUBDIRS.some((sub) => rel.startsWith(`${sub}/`))) {
      continue;
    }
    push(rel, readGitFile(rel));
  }

  return { entries, version: cleanVer };
}

export function buildAgyDockZip({
  repoDir = ROOT_DIR,
  gitRef = null,
  versionOverride = null,
  outDir = path.join(ROOT_DIR, 'dist'),
  outputPath = null,
} = {}) {
  let runtimeEntries;
  let version;

  if (gitRef) {
    const res = collectRuntimeFilesFromGitRef(repoDir, gitRef, versionOverride);
    runtimeEntries = res.entries;
    version = versionOverride || res.version;
  } else {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8'));
    version = versionOverride || pkg.version;
    const cleanForCollect = String(version || '').trim().replace(/^v/i, '');
    runtimeEntries = collectRuntimeFilesFromWorktree(repoDir, cleanForCollect);
  }

  const cleanVer = String(version || '').trim().replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+$/.test(cleanVer)) {
    throw new Error(`AGY Dock ZIP only supports stable X.Y.Z release versions, got: ${version}`);
  }

  const entryScriptBuf = fs.readFileSync(path.join(__dirname, 'agy-dock-entry.mjs'));
  const manifestObj = buildAgyPluginManifest({ version: cleanVer });
  const manifestBuf = Buffer.from(JSON.stringify(manifestObj, null, 2) + '\n', 'utf8');

  const allEntries = [
    { name: 'agy-plugin.json', data: manifestBuf },
    { name: 'agy-dock-entry.mjs', data: entryScriptBuf },
    ...runtimeEntries.filter((e) => e.name !== 'agy-plugin.json' && e.name !== 'agy-dock-entry.mjs'),
  ];

  allEntries.sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const zipBuf = buildZip(allEntries);
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
  const fileName = `${AGY_DOCK_PLUGIN_ID}-v${cleanVer}.zip`;
  const finalPath = outputPath ? path.resolve(outputPath) : path.resolve(outDir, fileName);

  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  fs.writeFileSync(finalPath, zipBuf);

  return {
    outputPath: finalPath,
    fileName,
    version: cleanVer,
    sizeBytes: zipBuf.length,
    sha256,
    fileCount: allEntries.length,
    manifest: manifestObj,
  };
}

function parseCli(argv) {
  const args = argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if ((a === '--out' || a === '-o') && args[i + 1]) opts.outputPath = args[++i];
    else if (a === '--out-dir' && args[i + 1]) opts.outDir = args[++i];
    else if (a === '--repo' && args[i + 1]) opts.repoDir = path.resolve(args[++i]);
    else if (a === '--git-ref' && args[i + 1]) opts.gitRef = args[++i];
    else if (a === '--version' && args[i + 1]) opts.versionOverride = args[++i];
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const opts = parseCli(process.argv);
  const res = buildAgyDockZip(opts);
  console.log(
    `[✓] Built ${res.fileName} (${(res.sizeBytes / 1024).toFixed(1)} KiB, ${res.fileCount} files, sha256=${res.sha256})`
  );
}
