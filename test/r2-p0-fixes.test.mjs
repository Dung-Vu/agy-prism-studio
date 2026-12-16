// R2 P0 Bug A (periodic picker v2.35.2 running unlock + 12px drift) and P0 Bug B (.gemini allowlist + sensitive inline hint) regression tests
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';

import {
  isSensitiveInlineDiffPath,
  resolveInlineDiffCandidatePath,
} from '../src/daemon/inline-diff-filter.mjs';
import { readSafeInlineDiff } from '../sidecars/daemon/main.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const hostBridge = require(path.join(ROOT, 'vendor', 'periodic-picker', 'host-bridge.js'));
require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-ls-bridge.js'));
require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-annotations.js'));
const inlineDiffI18nMod = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-i18n.js'));
require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-styles.js'));
require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-syntax.js'));
require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-renderer.js'));
const inlineDiffClientMod = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-client.js'));
const stubMod = require(path.join(ROOT, 'vendor', 'periodic-picker', 'periodic-picker-stub.js'));
const { tokenizeJs } = require(path.join(ROOT, 'src', 'compiler', 'js-tokenizer.cjs'));
const { mangleSafeLocals } = require(path.join(ROOT, 'src', 'compiler', 'js-mangler.cjs'));
const { serializeTokens } = require(path.join(ROOT, 'src', 'compiler', 'js-serializer.cjs'));
const vialCore = require(path.join(ROOT, 'vial-core.js'));
const cdp = require(path.join(ROOT, 'cdp.js'));

function makeMockBox({ ariaLabel = '', disabled = false, attrs = {}, className = '', withCancelBtn = true, cancelHidden = false } = {}) {
  const attrMap = new Map(Object.entries(attrs));
  if (ariaLabel) attrMap.set('aria-label', ariaLabel);
  const cancelBtn = withCancelBtn
    ? {
        hidden: cancelHidden,
        style: { display: cancelHidden ? 'none' : '' },
        getAttribute: (k) => (k === 'data-testid' ? 'input-cancel-button' : null),
      }
    : null;
  const inputBox = {
    getAttribute: (k) => (k === 'data-testid' ? 'agent-input-box' : null),
    querySelector: (sel) => (sel === '[data-testid="input-cancel-button"]' ? cancelBtn : null),
    closest: () => null,
  };
  const triggerBtn = {
    disabled,
    className,
    hasAttribute: (k) => (k === 'disabled' ? disabled || attrMap.has('disabled') : attrMap.has(k)),
    getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
    closest: (sel) => (sel === '[data-testid="agent-input-box"]' ? inputBox : null),
  };
  const doc = {
    activeElement: null,
    querySelectorAll: () => [inputBox],
    querySelector: () => triggerBtn,
  };
  return { doc, inputBox, triggerBtn };
}

test('P0 Bug A: v2.35.2 running trigger with /btw or next-turn aria-label is NOT falsely locked, while true disabled signals & v2.35.1 cancel-only state stay locked', () => {
  // 1) v2.35.2 running state: visible input-cancel-button in card, button not disabled, aria-label hints Applies to /btw / next turn -> unlocked (false)
  const v2352Labels = [
    'Gemini 4 Carbon (High) — Applies to /btw and messages sent after this turn',
    'Claude Opus 4.6 (Applies to   /btw)',
    'Gemini 4 Neon, messages sent after this turn',
    'Gemini 4 Carbon (Áp dụng cho /btw và tin nhắn sau lượt này)',
    'Gemini 4 Carbon · Áp dụng cho lượt tiếp theo',
  ];
  for (const label of v2352Labels) {
    const { doc, triggerBtn } = makeMockBox({ ariaLabel: label, withCancelBtn: true });
    assert.equal(
      hostBridge.isModelTriggerLocked(triggerBtn, doc),
      false,
      `v2.35.2 running unlocked trigger must NOT be locked: ${label}`
    );
  }

  // 2) Even if aria-label includes Applies to /btw, any true disabled signal on the button must still return true
  const trueDisabledCases = [
    { name: 'btn.disabled=true', opts: { ariaLabel: 'Applies to /btw', disabled: true } },
    { name: 'disabled attr', opts: { ariaLabel: 'Applies to /btw', attrs: { disabled: '' } } },
    { name: 'aria-disabled=true', opts: { ariaLabel: 'Applies to /btw', attrs: { 'aria-disabled': 'true' } } },
    { name: 'data-disabled=""', opts: { ariaLabel: 'Applies to /btw', attrs: { 'data-disabled': '' } } },
    { name: 'data-disabled="true"', opts: { ariaLabel: 'Applies to /btw', attrs: { 'data-disabled': 'true' } } },
    { name: 'cursor-not-allowed class', opts: { ariaLabel: 'Applies to /btw', className: 'btn cursor-not-allowed opacity-50' } },
    { name: 'cannot be changed while running', opts: { ariaLabel: 'Model cannot be changed while agent is running' } },
    { name: 'cannot be changed while running (vi)', opts: { ariaLabel: 'Không thể thay đổi khi đang chạy' } },
  ];
  for (const tc of trueDisabledCases) {
    const { doc, triggerBtn } = makeMockBox({ ...tc.opts, withCancelBtn: true });
    assert.equal(
      hostBridge.isModelTriggerLocked(triggerBtn, doc),
      true,
      `True disabled signal must still lock trigger (${tc.name})`
    );
  }

  // 3) Legacy v2.35.1: no unlock aria-label + visible input-cancel-button -> locked (true); hidden cancel -> unlocked (false)
  {
    const { doc, triggerBtn } = makeMockBox({ ariaLabel: 'Gemini 4 Carbon (High)', withCancelBtn: true, cancelHidden: false });
    assert.equal(hostBridge.isModelTriggerLocked(triggerBtn, doc), true, 'Legacy v2.35.1 visible cancel button without /btw hint must stay locked');
  }
  {
    const { doc, triggerBtn } = makeMockBox({ ariaLabel: 'Gemini 4 Carbon (High)', withCancelBtn: true, cancelHidden: true });
    assert.equal(hostBridge.isModelTriggerLocked(triggerBtn, doc), false, 'Hidden cancel button must not lock trigger');
  }

  // 4) HOLD_MAX_DRIFT_PX widened to 12px to reduce false cancel from high-DPI trackpad/mouse jitter during 420ms hold
  const pickerSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'periodic-picker', 'periodic-picker.js'), 'utf8');
  assert.ok(/\bHOLD_MAX_DRIFT_PX\s*=\s*12\b/.test(pickerSrc), 'HOLD_MAX_DRIFT_PX must be tuned to 12');
});

test('P0 Bug B (Filter & RPC): .gemini code/doc subtrees are allowed while all credential/config/db/transcript/conversation paths remain 100% blocked_sensitive', async () => {
  // 1) Non-sensitive .gemini code and doc paths are explicitly allowed
  const allowedPaths = [
    'C:\\Users\\Administrator\\.gemini\\config\\skills\\t3code-dispatcher\\SKILL.md',
    'C:\\Users\\Administrator\\.gemini\\config\\rules\\AGENTS.md',
    'C:\\Users\\Administrator\\.gemini\\config\\plugins\\agy-prism-studio\\ui-runtime.js',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\worktrees\\agy-prism-studio\\feat\\src\\app.js',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\brain\\46c42ea7\\plan.md',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\_manual-archive-runner.mjs',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\helper.js',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\run.cmd',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\README.md',
    '/home/alice/.gemini/config/skills/demo/SKILL.md',
    '/home/alice/.gemini/antigravity/brain/conv-1/report.md',
    '/home/alice/.gemini/antigravity/conversations_archive/restore.sh',
  ];
  for (const p of allowedPaths) {
    assert.equal(isSensitiveInlineDiffPath(p), false, `Expected .gemini code/doc path allowed: ${p}`);
  }

  // 2) Sensitive paths remain 100% blocked (blocked_sensitive)
  const blockedPaths = [
    'C:\\Users\\Administrator\\.gemini\\config.json',
    'C:\\Users\\Administrator\\.gemini\\oauth_creds.json',
    'C:\\Users\\Administrator\\.gemini\\google_accounts.json',
    'C:\\Users\\Administrator\\.gemini\\config\\agy-prism-studio-thought.json',
    'C:\\Users\\Administrator\\.gemini\\config\\agy-prism-studio-thought.json.tmp',
    'C:\\Users\\Administrator\\.gemini\\config\\agy-prism-studio-suggester.json',
    'C:\\Users\\Administrator\\.gemini\\config\\agy-prism-studio-wallpaper.json',
    'C:\\Users\\Administrator\\.gemini\\config\\plugins\\agy-prism-studio\\config.json',
    'C:\\Users\\Administrator\\.gemini\\config\\plugins\\agy-prism-studio\\daemon.log',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\brain\\conv-1\\transcript.jsonl',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\brain\\conv-1\\.system_generated\\logs\\transcript_full.jsonl',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations\\1234.db',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations\\1234.pb',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\123.db',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\123.db-wal',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\123.db-shm',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\123.pb',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\123.sqlite',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\index.json',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\.env',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\sub\\a.db',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\conversations_archive\\sub\\nested.mjs',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\sidecar_data\\agy-prism-studio\\state.json',
    'C:\\Users\\Administrator\\.gemini\\config\\skills\\demo\\.env',
    'C:\\Users\\Administrator\\.gemini\\config\\skills\\demo\\.env.local',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\worktrees\\proj\\state.vscdb',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\worktrees\\proj\\local.db',
    'C:\\Users\\Administrator\\.gemini\\config\\skills\\demo\\.gemini\\secret.txt',
    '/home/alice/.gemini/config.json',
    '/home/alice/.gemini/antigravity/conversations/a.pb',
    '/repo/oauth_creds.json',
    '/repo/google_accounts.json',
    '/repo/agy-prism-studio-suggester.json',
    '/repo/agy-prism-studio-wallpaper.json',
    '/repo/daemon.log',
  ];
  for (const p of blockedPaths) {
    assert.equal(isSensitiveInlineDiffPath(p), true, `Expected sensitive path blocked: ${p}`);
    if (process.platform === 'win32' ? /^[A-Za-z]:\\/.test(p) : p.startsWith('/')) {
      const resolved = resolveInlineDiffCandidatePath(p);
      assert.equal(resolved.ok, false);
      assert.equal(resolved.error, 'blocked_sensitive', `Expected blocked_sensitive from resolveInlineDiffCandidatePath for ${p}`);
    }
  }

  // 3) Real disk Git repo: .gemini/config/skills/t3code-dispatcher/SKILL.md returns git-diff while config.json stays blocked_sensitive
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-gemini-diff-'));
  try {
    const skillRepo = path.join(tmpDir, '.gemini', 'config', 'skills', 't3code-dispatcher');
    fs.mkdirSync(skillRepo, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Prism Test',
      GIT_AUTHOR_EMAIL: 'prism-test@example.invalid',
      GIT_COMMITTER_NAME: 'Prism Test',
      GIT_COMMITTER_EMAIL: 'prism-test@example.invalid',
    };
    const runGit = (args) => execFileSync('git', ['-C', skillRepo, ...args], { encoding: 'utf8', windowsHide: true, env: gitEnv });
    runGit(['init']);
    runGit(['config', 'user.name', 'Prism Test']);
    runGit(['config', 'user.email', 'prism-test@example.invalid']);
    runGit(['config', 'core.autocrlf', 'false']);

    const skillMd = path.join(skillRepo, 'SKILL.md');
    const secretCfg = path.join(skillRepo, 'config.json');
    fs.writeFileSync(skillMd, '# T3 Dispatcher\nline-a\n', 'utf8');
    fs.writeFileSync(secretCfg, '{"secret":"x"}\n', 'utf8');
    runGit(['add', '.']);
    runGit(['commit', '-m', 'init']);
    fs.writeFileSync(skillMd, '# T3 Dispatcher\nline-b\n', 'utf8');

    const okRes = await readSafeInlineDiff(pathToFileURL(skillMd).href);
    assert.equal(okRes.ok, true, `Expected .gemini/config/skills/.../SKILL.md git-diff allowed, got ${JSON.stringify(okRes)}`);
    assert.equal(okRes.mode, 'git-diff');
    assert.ok(okRes.lines.some((l) => l.kind === 'add' && l.text === 'line-b'));

    const blkRes = await readSafeInlineDiff(pathToFileURL(secretCfg).href);
    assert.equal(blkRes.ok, false);
    assert.equal(blkRes.error, 'blocked_sensitive');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P0 Bug B (Client UI): inline-diff-client renders explicit vi + en privacy hint on blocked_sensitive with 0 CJK leaks & 0 innerHTML', async () => {
  const clientSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-client.js'), 'utf8');
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-i18n.js'), 'utf8');
  assert.equal(clientSrc.includes('innerHTML'), false, 'inline-diff-client.js must contain 0 innerHTML');
  assert.equal(i18nSrc.includes('innerHTML'), false, 'inline-diff-i18n.js must contain 0 innerHTML');

  // Verify vi + en completeness & 0 CJK for sensitive notice in modular inline-diff-i18n.js
  const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  for (const loc of ['vi', 'en']) {
    const val = inlineDiffI18nMod?.DICT?.[loc]?.sensitive;
    assert.ok(typeof val === 'string' && val.length > 8, `inline-diff-i18n DICT.${loc}.sensitive missing or empty`);
    assert.equal(CJK_RE.test(val), false, `inline-diff-i18n DICT.${loc}.sensitive must contain 0 CJK chars: ${val}`);
    assert.notEqual(val, inlineDiffI18nMod?.DICT?.[loc]?.noPreview, `${loc} sensitive notice must differ from generic noPreview`);
  }

  // Runtime DOM test: blocked_sensitive RPC response renders explicit Vietnamese privacy notice instead of generic noPreview
  const makeNode = (tag, attrs = {}) => {
    const am = new Map(Object.entries(attrs));
    const kids = [];
    const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    const n = {
      nodeType: 1, tagName: tag.toUpperCase(), children: kids, childNodes: kids,
      parentNode: null, parentElement: null, isConnected: true, _txt: '',
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
      get className() { return [...cls].join(' '); },
      set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); },
      classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c) },
      get firstChild() { return kids[0] || null; },
      get textContent() { return kids.length && !n._txt ? kids.map((c) => c.textContent).join('') : n._txt; },
      set textContent(v) { kids.length = 0; n._txt = String(v ?? ''); },
      setAttribute(k, v) { am.set(k, String(v)); if (k === 'class') n.className = v; },
      getAttribute(k) { return am.has(k) ? am.get(k) : null; },
      hasAttribute(k) { return am.has(k); },
      removeAttribute(k) { am.delete(k); },
      appendChild(c) { c.parentNode = c.parentElement = n; kids.push(c); return c; },
      insertBefore(c, ref) { c.parentNode = c.parentElement = n; const i = ref ? kids.indexOf(ref) : -1; if (i >= 0) kids.splice(i, 0, c); else kids.push(c); return c; },
      removeChild(c) { const i = kids.indexOf(c); if (i >= 0) kids.splice(i, 1); c.parentNode = c.parentElement = null; return c; },
      remove() { n.parentNode?.removeChild(n); },
      addEventListener() {}, removeEventListener() {},
      get nextElementSibling() { if (!n.parentNode) return null; const i = n.parentNode.children.indexOf(n); return i >= 0 ? n.parentNode.children[i + 1] || null : null; },
      matches(sel) {
        return String(sel || '').split(',').map((p) => p.trim()).some((part) => {
          if (!part) return false;
          if (part.startsWith('.')) return cls.has(part.slice(1));
          if (part.startsWith('#')) return am.get('id') === part.slice(1);
          const amatch = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(part);
          if (amatch) return amatch[2] === undefined ? am.has(amatch[1]) : am.get(amatch[1]) === amatch[2];
          return n.tagName === part.toUpperCase();
        });
      },
      closest(s) { let p = n; while (p) { if (p.matches?.(s)) return p; p = p.parentElement; } return null; },
      querySelector(s) { return n.querySelectorAll(s)[0] || null; },
      querySelectorAll(s) {
        const out = [];
        const walk = (x) => { for (const k of x.children) { if (k.matches?.(s)) out.push(k); walk(k); } };
        walk(n);
        return out;
      },
    };
    return n;
  };
  const html = makeNode('html', { 'data-ag-cs-lang': 'vi' });
  const head = makeNode('head');
  const body = makeNode('body');
  html.appendChild(head);
  html.appendChild(body);
  const doc = {
    documentElement: html, head, body, readyState: 'complete',
    createElement: (t) => makeNode(t),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {}, removeEventListener() {},
  };
  const win = {
    document: doc,
    getComputedStyle: (el) => ({ display: 'flex', flexDirection: el?.className?.includes('flex-col') ? 'column' : 'row' }),
    addEventListener() {}, removeEventListener() {},
    __agPrismInlineDiffCall(rawPayload) {
      const req = JSON.parse(rawPayload);
      queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, { ok: false, error: 'blocked_sensitive' }));
    },
  };

  const client = inlineDiffClientMod.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  const col = makeNode('div', { class: 'flex flex-col' });
  const row = makeNode('div', {
    class: 'group flex w-full',
    'data-testid': 'tool-call-row',
    'data-ag-diff-uri': 'file:///C:/Users/Administrator/.gemini/config.json',
  });
  const badge = makeNode('span', { 'data-testid': 'diff-line-count' });
  badge.textContent = '+1 -0';
  row.appendChild(badge);
  col.appendChild(row);
  body.appendChild(col);

  assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
  await new Promise((r) => setTimeout(r, 20));
  const emptyMsg = col.querySelector('.ag-cs-inline-diff-empty');
  assert.ok(emptyMsg, 'Expected .ag-cs-inline-diff-empty notice');
  assert.equal(
    emptyMsg.textContent,
    inlineDiffI18nMod.DICT.vi.sensitive,
    'blocked_sensitive must render explicit localized privacy-protection message'
  );
  client.destroy();
});

test('Redteam P0 #1: js-mangler distinguishes LHS/RHS in declarations (free var in object shorthand never renamed) and preserves export names', () => {
  const src1 = `
    function run() {
      const res = { freeGlobalVar, use: () => freeGlobalVar };
      const { a = { anotherFreeVar }, b } = { a: undefined, b: 2 };
      return { res, a, b };
    }
    run();
  `;
  const mangled1 = serializeTokens(mangleSafeLocals(tokenizeJs(src1)));
  assert.ok(mangled1.includes('freeGlobalVar'), `freeGlobalVar must not be mangled: ${mangled1}`);
  assert.ok(mangled1.includes('anotherFreeVar'), `anotherFreeVar in destructuring default must not be mangled: ${mangled1}`);
  const out = vm.runInNewContext(mangled1, { freeGlobalVar: 'G_OK', anotherFreeVar: 'D_OK' });
  assert.equal(out.res.freeGlobalVar, 'G_OK');
  assert.equal(out.res.use(), 'G_OK');
  assert.equal(out.a.anotherFreeVar, 'D_OK');
  assert.equal(out.b, 2);

  const src2 = `
    export function testExp(x) { const localLongName = x + 1; return localLongName + localLongName; }
    export async function testAsyncExp(v) { const innerVal = v * 2; return innerVal + innerVal; }
    export const exportedAlpha = 10, exportedBeta = 20;
    export class ExportedBox { get() { return exportedAlpha + exportedBeta; } }
  `;
  const mangled2 = serializeTokens(mangleSafeLocals(tokenizeJs(src2)));
  assert.ok(/export function testExp\(/.test(mangled2), `export function name must not be mangled: ${mangled2}`);
  assert.ok(/export async function testAsyncExp\(/.test(mangled2), `export async function name must not be mangled: ${mangled2}`);
  assert.ok(mangled2.includes('exportedAlpha') && mangled2.includes('exportedBeta'), `export const names must not be mangled: ${mangled2}`);
  assert.ok(/export class ExportedBox\b/.test(mangled2), `export class name must not be mangled: ${mangled2}`);
});

test('Redteam P0 #2: periodic-picker-stub stays <4KB, renders first-frame [10Ne] mini-keycap badges, blocks short-click (<260ms) 3D open, and opens smoothly on >=260ms hold', async () => {
  const stubSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'periodic-picker', 'periodic-picker-stub.js'), 'utf8');
  assert.ok(Buffer.byteLength(stubSrc, 'utf8') < 4096, `periodic-picker-stub.js must be <4096B, got ${Buffer.byteLength(stubSrc, 'utf8')}B`);
  assert.equal(/[^\x00-\x7f]/.test(stubSrc), false, 'periodic-picker-stub.js must be pure ASCII');
  assert.equal(stubSrc.includes('innerHTML'), false, 'periodic-picker-stub.js must contain 0 innerHTML');

  const mkEl = (tag, attrs = {}, txt = '') => {
    const am = new Map(Object.entries(attrs));
    const kids = [];
    let t = txt;
    const el = {
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      className: attrs.class || '',
      children: kids,
      childNodes: kids,
      parentNode: null,
      get textContent() { return t || kids.map((c) => c.textContent).join(''); },
      set textContent(v) { t = String(v ?? ''); },
      setAttribute(k, v) { am.set(k, String(v)); if (k === 'id') el.id = String(v); if (k === 'class') el.className = String(v); },
      getAttribute(k) { return am.has(k) ? am.get(k) : null; },
      appendChild(c) { c.parentNode = el; kids.push(c); return c; },
      remove() { if (el.parentNode) { const i = el.parentNode.children.indexOf(el); if (i >= 0) el.parentNode.children.splice(i, 1); el.parentNode = null; } },
      closest(sel) { let p = el; while (p) { if (sel === '[data-testid="model-selector-trigger"]' && p.getAttribute('data-testid') === 'model-selector-trigger') return p; p = p.parentNode; } return null; },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            const match =
              (sel === '[data-testid="model-selector-trigger"]' && c.getAttribute('data-testid') === 'model-selector-trigger') ||
              (sel === '.ag-pp-mini-keycap' && c.className.split(/\s+/).includes('ag-pp-mini-keycap')) ||
              (sel === '[data-ag-pp-stub="1"]' && c.getAttribute('data-ag-pp-stub') === '1') ||
              (sel.startsWith('#') && c.id === sel.slice(1));
            if (match) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  const listeners = new Map();
  const html = mkEl('html');
  const head = mkEl('head');
  const body = mkEl('body');
  html.appendChild(head);
  html.appendChild(body);
  const neonBtn = mkEl('button', { 'data-testid': 'model-selector-trigger', 'aria-label': 'Gemini 4 Neon' }, 'Gemini 4 Neon');
  const carbonBtn = mkEl('button', { 'data-testid': 'model-selector-trigger' }, 'Gemini 4 Carbon (High)');
  body.appendChild(neonBtn);
  body.appendChild(carbonBtn);
  const doc = {
    documentElement: html, head, body, readyState: 'complete', title: 'Antigravity',
    createElement: (t) => mkEl(t),
    getElementById: (id) => html.querySelector('#' + id),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(k, fn) { if (!listeners.has(k)) listeners.set(k, new Set()); listeners.get(k).add(fn); },
    removeEventListener(k, fn) { listeners.get(k)?.delete(fn); },
  };
  const win = { document: doc, __agPrismSetting() {}, Date, JSON, String, Number, Boolean, Object, Array, Math, setTimeout, clearTimeout };
  win.window = win; win.globalThis = win; win.self = win; win.top = win;

  // 1) First-frame stub mount immediately renders [10Ne] and [6C] mini keycap badges
  const stub = stubMod.mountPeriodicPickerStub({ root: win, doc });
  const neBadge = neonBtn.querySelector('.ag-pp-mini-keycap');
  const cBadge = carbonBtn.querySelector('.ag-pp-mini-keycap');
  assert.ok(neBadge, 'First-frame stub must render .ag-pp-mini-keycap on Neon trigger');
  assert.equal(neBadge.getAttribute('data-z'), '10');
  assert.equal(neBadge.getAttribute('data-symbol'), 'Ne');
  assert.equal(neBadge.children[0].textContent, '10');
  assert.equal(neBadge.children[1].textContent, 'Ne');
  assert.ok(cBadge && cBadge.getAttribute('data-z') === '6' && cBadge.getAttribute('data-symbol') === 'C');

  // 2) Short tap (<260ms): pointerdown -> immediate pointerup -> sets autoOpen=false, releasedEarly=true, never opens 3D keyboard
  for (const fn of listeners.get('pointerdown') || []) fn({ target: neonBtn, button: 0 });
  assert.equal(win.__agPeriodicPendingOpen.autoOpen, true);
  for (const fn of listeners.get('pointerup') || []) fn({ target: neonBtn });
  assert.equal(win.__agPeriodicPendingOpen.autoOpen, false, 'Short click <260ms must clear autoOpen');
  assert.equal(win.__agPeriodicPendingOpen.releasedEarly, true, 'Short click <260ms must mark releasedEarly=true');

  // Verify via buildPeriodicPickerExpression consumePendingOpen that short tap never opens and long press >=260ms opens
  const fullExpr = cdp.buildPeriodicPickerExpression(cdp.DEFAULT_CONFIG, { noDiskCache: true });
  const hashMatch = /const targetHash = ("[^"]+")/.exec(fullExpr);
  assert.ok(hashMatch, 'targetHash must exist in buildPeriodicPickerExpression');
  const targetHash = JSON.parse(hashMatch[1]);
  const openCalls = [];
  win.location = { href: 'vscode-file://vscode-app/index.html', protocol: 'vscode-file:' };
  html.setAttribute('data-ag-prism-periodic-picker', '1');
  win.__agPrismPeriodicPicker = {
    __prismCodeHash: targetHash,
    getStatus: () => ({ status: 'active', mode: 'on' }),
    open: (trig) => openCalls.push(trig),
  };
  vm.runInNewContext(fullExpr, win);
  assert.equal(openCalls.length, 0, 'Short click (<260ms) must NEVER open 3D keyboard when full bundle loads');
  assert.equal(win.__agPrismPeriodicStub, undefined, 'Upgrade must destroy stub cleanly');

  // 3) Long press (>=260ms): pointerDownAt 320ms ago without early release -> opens 3D keyboard when full bundle takes over
  win.__agPeriodicPendingOpen = { trigger: neonBtn, pointerDownAt: Date.now() - 320, autoOpen: true, releasedAt: 0, releasedEarly: false };
  vm.runInNewContext(fullExpr, win);
  assert.equal(openCalls.length, 1, 'Hold >=260ms must smoothly open 3D keyboard on full bundle handoff');
  assert.equal(openCalls[0], neonBtn);
  stub.destroy();
});

test('Redteam P1 #4 & #5: sidebar/storage/usage/config.backup & worktree .git are blocked_sensitive, and multi-locale /btw + title unlock works', () => {
  // P1 #4: extra sensitive paths are 100% blocked
  const extraBlocked = [
    'C:\\Users\\Administrator\\.gemini\\config\\agy-prism-studio-sidebar.json',
    'C:\\Users\\Administrator\\.gemini\\config\\agy-prism-studio-storage-guard.json',
    'C:\\Users\\Administrator\\.gemini\\config\\agy-prism-studio-usage-rollup.json',
    'C:\\Users\\Administrator\\.gemini\\config\\agy-prism-studio-usage-rollup-cache.json',
    'C:\\Users\\Administrator\\.gemini\\config\\config.backup.json',
    'C:\\Users\\Administrator\\.gemini\\config\\skills\\demo\\config.backup.2026',
    'C:\\Users\\Administrator\\.gemini\\antigravity\\worktrees\\agy-prism-studio\\feat\\.git',
    '/home/alice/.gemini/antigravity/worktrees/proj/.git',
  ];
  for (const p of extraBlocked) {
    assert.equal(isSensitiveInlineDiffPath(p), true, `Expected sensitive path blocked: ${p}`);
  }

  // P1 #5: multi-locale /btw and title attribute unlock, while title true-disabled still locks
  const multiLocaleUnlock = [
    { attrs: { 'aria-label': 'Gemini 4 Carbon (Áp dụng cho /btw)' } },
    { attrs: { 'aria-label': 'Gemini 4 Carbon (Se aplica a /btw)' } },
    { attrs: { 'aria-label': 'Gemini 4 Carbon (S’applique à /btw)' } },
    { attrs: { 'aria-label': 'Gemini 4 Carbon (Gilt für /btw)' } },
    { attrs: { 'aria-label': 'Gemini 4 Carbon', title: 'Applies to /btw and subsequent turns' } },
  ];
  for (const tc of multiLocaleUnlock) {
    const { doc, triggerBtn } = makeMockBox({ ...tc, withCancelBtn: true });
    assert.equal(hostBridge.isModelTriggerLocked(triggerBtn, doc), false, `Multi-locale /btw or title hint must unlock: ${JSON.stringify(tc)}`);
  }
  const { doc: lockDoc, triggerBtn: lockBtn } = makeMockBox({
    attrs: { 'aria-label': 'Gemini 4 Carbon', title: 'Model cannot be changed while running' },
    withCancelBtn: true,
  });
  assert.equal(hostBridge.isModelTriggerLocked(lockBtn, lockDoc), true, 'title true-disabled signal must still lock');
});

test('Redteam P1 #6: vial-core swaps canvas on webglcontextlost so 2D fallback draws non-empty frame even when WebGL2 canvas returns null for 2d', () => {
  let draw2dOps = 0;
  const make2dCtx = () => ({
    save() { draw2dOps++; }, restore() {}, clearRect() {}, beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, arc() {}, arcTo() {}, ellipse() {}, quadraticCurveTo() {}, bezierCurveTo() {},
    roundRect() {}, rect() {}, clip() {}, setLineDash() {}, measureText: () => ({ width: 20 }),
    fill() { draw2dOps++; }, stroke() { draw2dOps++; },
    fillRect() { draw2dOps++; }, strokeRect() { draw2dOps++; }, fillText() { draw2dOps++; }, strokeText() {},
    setTransform() {}, transform() {}, resetTransform() {}, translate() {}, scale() {}, rotate() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  });

  const glListeners = new Map();
  let glLost = false;
  const mockGl = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, COLOR_BUFFER_BIT: 0x4000, TRIANGLE_STRIP: 5,
    TEXTURE0: 0x84c0, TEXTURE_2D: 0x0de1, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, NEAREST: 0x2600, LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => true, deleteShader() {},
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true, deleteProgram() {},
    createBuffer: () => ({}), bindBuffer() {}, bufferData() {}, deleteBuffer() {},
    getAttribLocation: () => 0, enableVertexAttribArray() {}, vertexAttribPointer() {}, useProgram() {},
    createTexture: () => ({}), activeTexture() {}, bindTexture() {}, texParameteri() {}, texImage2D() {}, texSubImage2D() {}, deleteTexture() {},
    getUniformLocation: () => ({}), uniform1i() {}, uniform1f() {}, uniform2f() {}, uniform3f() {}, uniform3fv() {}, uniform4fv() {}, uniform2fv() {},
    viewport() {}, clearColor() {}, clear() {}, drawArrays() {},
    isContextLost: () => glLost,
    getExtension: () => ({ loseContext() {} }),
  };

  const parent = {
    children: [],
    replaceChild(nextCv, oldCv) {
      const i = this.children.indexOf(oldCv);
      if (i >= 0) this.children[i] = nextCv;
      nextCv.parentNode = this;
      oldCv.parentNode = null;
    },
  };
  const ownerDoc = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0, height: 0, className: '', style: { cssText: '' }, parentNode: null, ownerDocument: ownerDoc,
        addEventListener() {}, removeEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 68, height: 212 }),
        getContext: (kind) => (kind === '2d' ? make2dCtx() : null),
      };
    },
  };
  const glCanvas = {
    width: 68, height: 212, className: 'vial-cv', style: { cssText: 'width:68px;height:212px' },
    parentNode: parent, ownerDocument: ownerDoc,
    addEventListener(k, fn) { glListeners.set(k, fn); },
    removeEventListener(k) { glListeners.delete(k); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 68, height: 212 }),
    // Strictly emulate HTML5 Canvas spec: calling getContext('2d') on a webgl2 canvas always returns null!
    getContext: (kind) => (kind === 'webgl2' ? mockGl : null),
  };
  parent.children.push(glCanvas);

  const vial = vialCore.mountPhysicalWaterVial(glCanvas, { cssWidth: 68, cssHeight: 212, fill: 0.45 });
  assert.equal(vial.getDebugState().rendererMode, 'webgl2');

  // Fire webglcontextlost -> must swap in a fresh 2D canvas and draw a non-empty frame!
  glLost = true;
  glListeners.get('webglcontextlost')?.({ preventDefault() {} });
  assert.equal(vial.getDebugState().rendererMode, '2d');
  assert.notEqual(parent.children[0], glCanvas, 'Must swap to a fresh 2D canvas node when WebGL2 canvas returns null for 2d');
  draw2dOps = 0;
  vial.step(0.016);
  assert.ok(draw2dOps > 10, `2D fallback must draw non-empty vial + scale marks after webglcontextlost (got ${draw2dOps} ops)`);

  // Fire webglcontextrestored -> restore WebGL2 canvas node
  glLost = false;
  glListeners.get('webglcontextrestored')?.({});
  assert.equal(vial.getDebugState().rendererMode, 'webgl2');
  assert.equal(parent.children[0], glCanvas, 'webglcontextrestored must restore original WebGL2 canvas');
  vial.dispose();
});
