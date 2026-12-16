// Inline Diff UX regression tests: fixed header outside scroll body, ascending line numbers, focus highlight & smooth scroll, #ag-prism-overlay-portal isolation, 0 visual regressions
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

import { parseInlineUnifiedDiff } from '../src/daemon/inline-diff-filter.mjs';
import { readSafeInlineDiff } from '../src/daemon/inline-diff-service.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const inlineDiff = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-client.js'));
const inlineDiffI18n = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-i18n.js'));
const ch6Builder = require(path.join(ROOT, 'src', 'channels', 'builders-ch6.cjs'));
const cdp = require(path.join(ROOT, 'cdp.js'));

function createInlineDiffTestDom(lang = 'vi', { deferRaf = false } = {}) {
  const winListeners = new Map();
  const rafQueue = [];
  let rafSeq = 1;

  const makeNode = (tag, attrs = {}) => {
    const am = new Map(Object.entries(attrs));
    const kids = [];
    const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    const elListeners = new Map();
    const scrollCalls = [];
    const n = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: kids,
      childNodes: kids,
      parentNode: null,
      parentElement: null,
      isConnected: true,
      scrollTop: 0,
      _scrollCalls: scrollCalls,
      _txt: '',
      style: {
        cssText: '',
        setProperty(k, v) { this[k] = String(v); },
        removeProperty(k) { delete this[k]; },
        getPropertyValue(k) { return this[k] || ''; },
      },
      get id() { return am.get('id') || ''; },
      set id(v) { if (v) am.set('id', String(v)); else am.delete('id'); },
      get className() { return [...cls].join(' '); },
      set className(v) {
        cls.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c));
        if (cls.size) am.set('class', [...cls].join(' '));
        else am.delete('class');
      },
      classList: {
        add: (...c) => { c.forEach((x) => cls.add(x)); am.set('class', [...cls].join(' ')); },
        remove: (...c) => { c.forEach((x) => cls.delete(x)); if (cls.size) am.set('class', [...cls].join(' ')); else am.delete('class'); },
        contains: (c) => cls.has(c),
      },
      get firstChild() { return kids[0] || null; },
      get textContent() { return kids.length && !n._txt ? kids.map((c) => c.textContent).join('') : n._txt; },
      set textContent(v) { kids.length = 0; n._txt = String(v ?? ''); },
      get offsetParent() { return n.parentElement; },
      get offsetTop() {
        if (!n.parentElement) return 0;
        const idx = n.parentElement.children.indexOf(n);
        return idx >= 0 ? idx * 24 : 0;
      },
      scrollTo(arg) {
        scrollCalls.push(arg);
        if (arg && typeof arg === 'object' && Number.isFinite(arg.top)) n.scrollTop = arg.top;
      },
      setAttribute(k, v) { am.set(k, String(v)); if (k === 'class') n.className = v; },
      getAttribute(k) { return am.has(k) ? am.get(k) : null; },
      hasAttribute(k) { return am.has(k); },
      removeAttribute(k) { am.delete(k); if (k === 'class') cls.clear(); },
      appendChild(c) {
        if (c.parentNode && Array.isArray(c.parentNode.children)) {
          const i = c.parentNode.children.indexOf(c);
          if (i >= 0) c.parentNode.children.splice(i, 1);
        }
        c.parentNode = c.parentElement = n;
        kids.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentNode && Array.isArray(c.parentNode.children)) {
          const prev = c.parentNode.children.indexOf(c);
          if (prev >= 0) c.parentNode.children.splice(prev, 1);
        }
        c.parentNode = c.parentElement = n;
        const i = ref ? kids.indexOf(ref) : -1;
        if (i >= 0) kids.splice(i, 0, c);
        else kids.push(c);
        return c;
      },
      removeChild(c) {
        const i = kids.indexOf(c);
        if (i >= 0) kids.splice(i, 1);
        c.parentNode = c.parentElement = null;
        return c;
      },
      remove() { n.parentNode?.removeChild(n); },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === n) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      addEventListener(t, fn) { if (!elListeners.has(t)) elListeners.set(t, new Set()); elListeners.get(t).add(fn); },
      removeEventListener(t, fn) { elListeners.get(t)?.delete(fn); },
      dispatchEvent(ev) {
        const e = { target: n, preventDefault() {}, stopPropagation() {}, ...ev };
        for (const fn of elListeners.get(e.type) || []) fn(e);
      },
      click() { n.dispatchEvent({ type: 'click' }); },
      get nextElementSibling() {
        if (!n.parentNode) return null;
        const i = n.parentNode.children.indexOf(n);
        return i >= 0 ? n.parentNode.children[i + 1] || null : null;
      },
      matches(sel) {
        return String(sel || '').split(',').map((p) => p.trim()).some((part) => {
          if (!part) return false;
          if (part.startsWith('.')) return part.slice(1).split('.').every((c) => cls.has(c));
          if (part.startsWith('#')) return am.get('id') === part.slice(1);
          const m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(part);
          if (m) return m[2] === undefined ? am.has(m[1]) : am.get(m[1]) === m[2];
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
      getBoundingClientRect: () => ({ left: 0, top: n.offsetTop, width: 720, height: 24 }),
    };
    return n;
  };

  const html = makeNode('html', { 'data-ag-cs-lang': lang, 'data-ag-cs-style': '1' });
  const head = makeNode('head');
  const body = makeNode('body');
  html.appendChild(head);
  html.appendChild(body);
  const doc = {
    documentElement: html,
    head,
    body,
    readyState: 'complete',
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: (el) => ({ display: 'flex', flexDirection: el?.className?.includes('flex-col') ? 'column' : 'row' }),
    addEventListener(t, fn) { if (!winListeners.has(t)) winListeners.set(t, new Set()); winListeners.get(t).add(fn); },
    removeEventListener(t, fn) { winListeners.get(t)?.delete(fn); },
    dispatchEvent(ev) {
      const e = { preventDefault() {}, stopPropagation() {}, ...ev };
      for (const fn of winListeners.get(e.type) || []) fn(e);
    },
    requestAnimationFrame(fn) {
      const id = rafSeq++;
      if (deferRaf) rafQueue.push({ id, fn });
      else fn(16);
      return id;
    },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex((r) => r.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    setTimeout,
    clearTimeout,
  };
  const flushRaf = () => { while (rafQueue.length) { const item = rafQueue.shift(); item.fn(16); } };
  return { win, doc, html, body, makeNode, flushRaf };
}

test('Inline Diff UX 1: fixed 34px top header sits outside scrollable body with non-overlapping right-aligned actions (notice & step-patch modes)', async () => {
  const { win, doc, body, makeNode } = createInlineDiffTestDom('vi');
  const col = makeNode('div', { class: 'flex flex-col' });
  const cumRow = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/repo/demo.js' });
  const cumBadge = makeNode('span', { 'data-testid': 'diff-line-count' });
  cumBadge.textContent = '+1 -0';
  cumRow.appendChild(cumBadge);
  col.appendChild(cumRow);

  const exactRow = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row' });
  const exactBadge = makeNode('span', {
    'data-testid': 'diff-line-count',
    'data-ag-diff-json': JSON.stringify({ file: 'exact.js', startLine: 11, oldText: 'const a = 1;', newText: 'const a = 2;' }),
  });
  exactBadge.textContent = '+1 -1';
  exactRow.appendChild(exactBadge);
  col.appendChild(exactRow);
  body.appendChild(col);

  win.__agPrismInlineDiffCall = (raw) => {
    const req = JSON.parse(raw);
    queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, {
      ok: true,
      mode: 'git-diff',
      fileName: 'demo.js',
      additions: 4,
      deletions: 3,
      cumulativeDiff: true,
      focused: true,
      focusHunk: 1,
      truncated: false,
      totalLines: 10,
      lines: [
        { kind: 'hunk', ln: '', sign: '@@', text: '@@ -3,4 +3,4 @@' },
        { kind: 'del', ln: '3', sign: '-', text: 'const old3 = 1;' },
        { kind: 'del', ln: '4', sign: '-', text: 'const old4 = 2;' },
        { kind: 'del', ln: '5', sign: '-', text: 'const old5 = 3;' },
        { kind: 'add', ln: '3', sign: '+', text: 'const new3 = 10;' },
        { kind: 'add', ln: '4', sign: '+', text: 'const new4 = 20;' },
        { kind: 'add', ln: '5', sign: '+', text: 'const new5 = 30;' },
        { kind: 'hunk', ln: '', sign: '@@', text: '@@ -11,2 +11,3 @@' },
        { kind: 'ctx', ln: '11', sign: ' ', text: 'function keep() {' },
        { kind: 'add', ln: '12', sign: '+', text: '  return 42;' },
      ],
    }));
  };

  const client = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  try {
    assert.equal(client.toggleInlineDiffPreview(cumBadge, { noAnim: true }), true);
    assert.equal(client.toggleInlineDiffPreview(exactBadge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));

    // Cumulative diff card: fixed 34px .ag-cs-inline-diff-top + .ag-cs-inline-diff-note outside scrollable .ag-cs-inline-diff-body
    const cumBox = cumRow.nextElementSibling;
    const cumCard = cumBox.querySelector('.ag-cs-inline-diff-card');
    const cumTop = cumCard.querySelector('.ag-cs-inline-diff-top');
    const cumBody = cumCard.querySelector('.ag-cs-inline-diff-body');
    const cumNote = cumCard.querySelector('.ag-cs-inline-diff-note');
    const cumActs = cumTop?.querySelector('.ag-cs-inline-diff-float-acts');
    assert.ok(cumTop && cumBody, 'Card must contain dedicated top bar and separate scroll body');
    assert.equal(cumCard.children[0], cumTop, 'Fixed top header must sit above note & scrollable body');
    assert.ok(cumNote && cumNote.parentElement === cumCard && cumNote.textContent.includes('+4 -3'), 'Card must display cumulative diff notice outside scrollable body');
    assert.equal(cumBody.querySelector('.ag-cs-inline-diff-note'), null, '.ag-cs-inline-diff-note must NEVER sit inside scrollable .ag-cs-inline-diff-body');
    assert.ok(cumActs, 'Action buttons must align inside fixed top header');
    assert.equal(cumBody.querySelector('.ag-cs-inline-diff-float-acts'), null, 'Action buttons must never overlap code body');
    assert.equal(cumBox.querySelector('.ag-cs-inline-diff-head'), null, 'Preserves D12 compatibility (no legacy .ag-cs-inline-diff-head)');
    assert.equal(cumBox.querySelector('.ag-cs-inline-diff-bar'), null, 'Must never restore legacy .ag-cs-inline-diff-bar');

    // Exact step-patch card: unified 34px top bar with 0 redundant cumulative note & 0 focus badge
    const exactBox = exactRow.nextElementSibling;
    const exactTop = exactBox.querySelector('.ag-cs-inline-diff-top');
    const exactBody = exactBox.querySelector('.ag-cs-inline-diff-body');
    assert.ok(exactTop && !exactTop.classList.contains('is-compact'), 'v1.1.0 uses unified 34px .ag-cs-inline-diff-top without legacy .is-compact');
    assert.equal(exactBox.querySelector('.ag-cs-inline-diff-note'), null, 'Exact step diff must have 0 cumulative notice');
    assert.ok(exactTop.querySelector('.ag-cs-inline-diff-float-acts'), 'Top bar hosts top-right actions outside code rows');
    assert.equal(exactBody.querySelector('[data-ag-diff-focus="1"]'), null, 'Exact step diff must not add redundant focus badge');

    // CSS contract: .ag-cs-inline-diff-float-acts uses position:static inside flex header, never position:absolute overlapping line 11
    assert.ok(inlineDiff.INLINE_DIFF_CSS.includes('.ag-cs-inline-diff-top{display:flex;'), 'CSS must define flex fixed top header');
    assert.ok(inlineDiff.INLINE_DIFF_CSS.includes('.ag-cs-inline-diff-float-acts{position:static;'), 'Action group must be position:static inside top header');

    // Snapshot mode mounts notice outside .ag-cs-inline-diff-body with 0 focus tags
    const snapRow = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/non-git/readme.md' });
    const snapBadge = makeNode('span', { 'data-testid': 'diff-line-count' });
    snapBadge.textContent = '+2 -0';
    snapRow.appendChild(snapBadge);
    col.appendChild(snapRow);
    win.__agPrismInlineDiffCall = (raw) => {
      const req = JSON.parse(raw);
      queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, {
        ok: true,
        mode: 'snapshot',
        fileName: 'readme.md',
        additions: 0,
        deletions: 0,
        truncated: false,
        totalLines: 2,
        lines: [
          { kind: 'ctx', ln: '1', sign: ' ', text: '# Doc' },
          { kind: 'ctx', ln: '2', sign: ' ', text: 'Hello' },
        ],
      }));
    };
    assert.equal(client.toggleInlineDiffPreview(snapBadge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));
    const snapBox = snapRow.nextElementSibling;
    const snapCard = snapBox.querySelector('.ag-cs-inline-diff-card');
    const snapTop = snapCard.querySelector('.ag-cs-inline-diff-top');
    const snapBody = snapCard.querySelector('.ag-cs-inline-diff-body');
    const snapNote = snapCard.querySelector('.ag-cs-inline-diff-note');
    assert.ok(snapTop && snapNote && snapNote.parentElement === snapCard, 'Snapshot notice must live above scrollable body in card');
    assert.equal(snapBody.querySelector('.ag-cs-inline-diff-note'), null, 'Snapshot notice must NOT sit inside scrollable body');
    assert.equal(snapBody.querySelector('[data-ag-diff-focus="1"]'), null, 'Snapshot mode must not show step focus badge');
  } finally {
    client.destroy();
  }
});

test('Inline Diff UX 2: strict ascending line numbers (no hunk inversion) + matching step focus highlight & auto smooth scroll inside body', async () => {
  // 2a) Pure parser test: lines 3-6 (+3 -3) stay ABOVE lines 11-15 (+1 -0), while focusHunk points to hunk 1
  const rawDiff = [
    'diff --git a/demo.js b/demo.js',
    '--- a/demo.js',
    '+++ b/demo.js',
    '@@ -3,4 +3,4 @@',
    '-const a = 1;',
    '-const b = 2;',
    '-const c = 3;',
    '+const a = 10;',
    '+const b = 20;',
    '+const c = 30;',
    ' const keep = true;',
    '@@ -11,4 +11,5 @@',
    ' function tail() {',
    '   const x = 1;',
    '+  const addedInThisStep = 2;',
    '   return x;',
    ' }',
  ].join('\n');

  const parsed = parseInlineUnifiedDiff(rawDiff, { hints: { additions: 1, deletions: 0 } });
  assert.equal(parsed.cumulativeDiff, true, 'Cumulative (+4 -3) vs step (+1 -0) must flag cumulativeDiff=true');
  assert.equal(parsed.focusedByHint, true);
  assert.equal(parsed.focusHunk, 1, 'focusHunk must point to matching second hunk (index 1)');
  const lnSeq = parsed.lines.filter((l) => l.kind !== 'hunk').map((l) => Number(l.ln));
  assert.equal(lnSeq[0], 3, 'First hunk (line 3) must remain first');
  assert.ok(lnSeq.indexOf(3) < lnSeq.indexOf(11), 'Lines 3-6 must stay strictly ABOVE lines 11-15 (never inverted)');
  assert.ok(lnSeq.indexOf(11) < lnSeq.indexOf(13), 'Trailing hunk lines must stay strictly ascending');

  // 2b) Truncated multi-hunk git repo test: picked hunks still output in strict ascending order
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-idiff-ux-order-'));
  try {
    const gitEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Prism Test',
      GIT_AUTHOR_EMAIL: 'prism-test@example.invalid',
      GIT_COMMITTER_NAME: 'Prism Test',
      GIT_COMMITTER_EMAIL: 'prism-test@example.invalid',
    };
    const runGit = (args) => execFileSync('git', ['-C', repoDir, ...args], { encoding: 'utf8', windowsHide: true, env: gitEnv });
    runGit(['init']);
    runGit(['config', 'user.name', 'Prism Test']);
    runGit(['config', 'user.email', 'prism-test@example.invalid']);
    runGit(['config', 'core.autocrlf', 'false']);
    const fp = path.join(repoDir, 'order.js');
    const base = Array.from({ length: 140 }, (_, i) => `const r_${i + 1} = ${i + 1};`);
    fs.writeFileSync(fp, base.join('\n') + '\n', 'utf8');
    runGit(['add', 'order.js']);
    runGit(['commit', '-m', 'init']);
    const mod = base.map((l, i) => {
      if (i >= 2 && i < 6) return `const early_${i + 1} = ${i + 100};`;
      if (i === 120) return `${l}\nconst single_step_add = true;`;
      return l;
    });
    fs.writeFileSync(fp, mod.join('\n') + '\n', 'utf8');
    const res = await readSafeInlineDiff(fp, { hints: { additions: 1, deletions: 0 }, maxDiffLines: 120 });
    assert.equal(res.ok, true);
    assert.equal(res.cumulativeDiff, true);
    assert.equal(res.focusHunk, 1);
    const earlyPos = res.lines.findIndex((l) => l.text.includes('early_3'));
    const latePos = res.lines.findIndex((l) => l.text.includes('single_step_add'));
    assert.ok(earlyPos >= 0 && latePos > earlyPos, `Real git diff must preserve natural order (early=${earlyPos}, late=${latePos})`);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }

  // 2c) Client UI: highlights matching hunk with 9-locale badge & smoothly scrolls .ag-cs-inline-diff-body on first frame
  const { win, doc, body, makeNode, flushRaf } = createInlineDiffTestDom('en', { deferRaf: true });
  const col = makeNode('div', { class: 'flex flex-col' });
  const row = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/repo/demo.js' });
  const badge = makeNode('span', { 'data-testid': 'diff-line-count' });
  badge.textContent = '+1 -0';
  row.appendChild(badge);
  col.appendChild(row);
  body.appendChild(col);

  // Also verify client-side fallback matching when server omits focusHunk but sets cumulativeDiff:true
  win.__agPrismInlineDiffCall = (raw) => {
    const req = JSON.parse(raw);
    queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, {
      ok: true,
      mode: 'git-diff',
      fileName: 'demo.js',
      additions: 4,
      deletions: 3,
      cumulativeDiff: true,
      truncated: false,
      totalLines: parsed.lines.length,
      lines: parsed.lines,
    }));
  };

  const client = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'en' });
  try {
    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));

    const box = row.nextElementSibling;
    const diffBody = box.querySelector('.ag-cs-inline-diff-body');
    const codeRows = diffBody.querySelectorAll('.ag-cs-inline-diff-line').filter((el) => !el.classList.contains('is-hunk'));
    const renderedLns = codeRows.map((el) => Number(el.querySelector('.ag-cs-inline-diff-ln')?.textContent));
    assert.equal(renderedLns[0], 3, 'Rendered UI must start at line 3 (natural ascending order)');
    assert.ok(renderedLns.indexOf(3) < renderedLns.indexOf(11), 'Rendered UI must place line 3-6 above line 11-15');

    const stepTag = diffBody.querySelector('.ag-cs-inline-diff-step-tag');
    assert.ok(stepTag, 'Matching hunk must display concise step badge');
    assert.equal(stepTag.textContent, 'This step', 'English locale must render "This step" badge');
    const focusLines = diffBody.querySelectorAll('.ag-cs-inline-diff-line.is-focus');
    assert.ok(focusLines.length >= 4, 'All lines in matching hunk must receive .is-focus marker');
    assert.equal(focusLines[0].classList.contains('is-focus-start'), true);
    assert.equal(focusLines[focusLines.length - 1].classList.contains('is-focus-end'), true);
    assert.ok(focusLines.some((el) => el.textContent.includes('addedInThisStep')), 'Focused lines must correspond to matching +1 -0 hunk');

    // Before rAF fires, scroll has not yet moved; flushing rAF scrolls .ag-cs-inline-diff-body smoothly to matching hunk
    assert.equal(diffBody._scrollCalls.length, 0, 'Focus scroll must wait for post-render rAF frame');
    flushRaf();
    assert.equal(diffBody._scrollCalls.length, 1, 'Post-render rAF must auto-scroll .ag-cs-inline-diff-body to matching hunk');
    assert.ok(diffBody._scrollCalls[0].top > 0, `Expected scrollTop > 0 to focus hunk 1, got ${diffBody._scrollCalls[0].top}`);
    assert.equal(diffBody._scrollCalls[0].behavior, 'smooth', 'Auto-focus scroll must use smooth behavior when motion is enabled');

    // 2d) Leading focusHunk === 0 renders dedicated .ag-cs-inline-diff-focus-sep banner while keeping ascending order
    const leadRow = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/repo/lead.js' });
    const leadBadge = makeNode('span', { 'data-testid': 'diff-line-count' });
    leadBadge.textContent = '+3 -3';
    leadRow.appendChild(leadBadge);
    col.appendChild(leadRow);
    win.__agPrismInlineDiffCall = (raw) => {
      const req = JSON.parse(raw);
      queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, {
        ok: true,
        mode: 'git-diff',
        fileName: 'lead.js',
        additions: 4,
        deletions: 3,
        cumulativeDiff: true,
        focused: true,
        focusHunk: 0,
        truncated: false,
        totalLines: parsed.lines.length,
        lines: parsed.lines,
      }));
    };
    assert.equal(client.toggleInlineDiffPreview(leadBadge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));
    const leadBody = leadRow.nextElementSibling.querySelector('.ag-cs-inline-diff-body');
    const leadSep = leadBody.querySelector('.ag-cs-inline-diff-focus-sep');
    assert.ok(leadSep && leadSep.querySelector('.ag-cs-inline-diff-step-tag')?.textContent === 'This step', 'focusHunk=0 must render leading focus banner');
    assert.equal(leadBody.children[0], leadSep, 'Leading focus banner sits cleanly above first hunk');
    flushRaf();
  } finally {
    client.destroy();
  }
});

test('Inline Diff UX 3: v1.1.0 removes legacy .ag-cs-diff-ctx-menu and cleans up boxes/styles on destroy()', () => {
  const { win, doc, body, makeNode } = createInlineDiffTestDom('vi');
  const col = makeNode('div', { class: 'flex flex-col' });
  const row = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row' });
  const badge = makeNode('span', {
    'data-testid': 'diff-line-count',
    'data-ag-diff-json': JSON.stringify({ file: 'portal.js', uri: 'file:///C:/repo/portal.js', oldText: 'a', newText: 'b' }),
  });
  badge.textContent = '+1 -1';
  row.appendChild(badge);
  col.appendChild(row);
  body.appendChild(col);

  const client = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  try {
    // 1) Legacy Ch6 context menu is removed in v1.1.0 (handled by Ch16 contextMenu)
    let prevented = false;
    win.dispatchEvent({
      type: 'contextmenu',
      target: badge,
      clientX: 180,
      clientY: 220,
      preventDefault() { prevented = true; },
      stopPropagation() {},
    });
    assert.equal(prevented, false);
    assert.equal(doc.querySelector('.ag-cs-diff-ctx-menu'), null);
    assert.equal(client.closeMenuIfOpen(), false);

    // 2) Toggling inline diff mounts card and destroy() cleans up boxes + style
    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    assert.ok(col.querySelector('.ag-cs-inline-diff-box'), 'Inline diff box must mount');
    assert.ok(doc.getElementById('ag-prism-inline-diff-css'), 'Inline diff style must mount');
    client.destroy();
    assert.equal(col.querySelector('.ag-cs-inline-diff-box'), null, 'destroy() must remove inline-diff boxes');
    assert.equal(doc.getElementById('ag-prism-inline-diff-css'), null, 'destroy() must remove inline-diff style');
  } finally {
    client.destroy();
  }
});

test('Inline Diff UX 4: 300Hz anti-degradation redline, bilingual vi+en step badge 0-CJK, and v1.1.0 budgets', () => {
  const css = inlineDiff.INLINE_DIFF_CSS;
  // Zero win-blur / pp-open / resizing / scroll stripping & zero backdrop-filter blur overhead on diff rows
  assert.equal(css.includes('data-ag-cs-win-blur'), false);
  assert.equal(css.includes('data-ag-pp-open'), false);
  assert.equal(css.includes('data-ag-cs-resizing'), false);
  assert.equal(css.includes('data-ag-scrolling'), false);
  assert.ok(css.includes('prefers-reduced-motion:reduce') && css.includes('data-ag-cs-motion="off"'));

  // Bilingual vi + en completeness & 0 CJK for stepBadge in vendor/inline-diff/inline-diff-i18n.js
  const CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
  assert.deepEqual([...inlineDiffI18n.SUPPORTED_LOCALES], ['vi', 'en']);
  for (const loc of ['vi', 'en']) {
    const val = inlineDiffI18n.DICT?.[loc]?.stepBadge;
    assert.ok(typeof val === 'string' && val.length > 0, `stepBadge[${loc}] missing`);
    assert.equal(CJK_RE.test(val), false, `stepBadge[${loc}] leaked CJK: ${val}`);
  }

  // Channel 6 compiled budget <= 114,688 B & source file <= 40,960 B (Law 2)
  const srcBytes = fs.statSync(path.join(ROOT, 'vendor/inline-diff/inline-diff-client.js')).size;
  assert.ok(srcBytes <= 40960, `inline-diff-client.js ${srcBytes} B exceeds Law 2 40,960 B limit`);
  const ch6Bytes = Buffer.byteLength(ch6Builder.buildInlineDiffInjectExpression(cdp.DEFAULT_CONFIG, { noDiskCache: true }), 'utf8');
  assert.ok(ch6Bytes > 0 && ch6Bytes <= 114688, `Channel 6 inlineDiff ${ch6Bytes} B exceeds 114,688 B budget`);
});

test('Inline Diff UX 5: window pointerover executes strictly 0 getComputedStyle and 0 getBoundingClientRect while prefetching conversation diff badges', async () => {
  const { win, doc, body, makeNode } = createInlineDiffTestDom('vi');
  let gcsCalls = 0;
  let rectCalls = 0;
  let prefetchCalls = 0;

  const origGcs = win.getComputedStyle;
  win.getComputedStyle = (el) => {
    gcsCalls++;
    return origGcs(el);
  };
  const wrapRect = (el) => {
    const orig = el.getBoundingClientRect;
    el.getBoundingClientRect = () => {
      rectCalls++;
      return orig();
    };
    return el;
  };

  // Build 20-level deep ordinary prose outside diff rows
  let cur = wrapRect(makeNode('div', { class: 'prose-root' }));
  body.appendChild(cur);
  for (let i = 0; i < 20; i++) {
    const next = wrapRect(makeNode('div', { class: `nested-lvl-${i}` }));
    cur.appendChild(next);
    cur = next;
  }
  const deepSpan = wrapRect(makeNode('span'));
  deepSpan.textContent = 'ordinary text';
  cur.appendChild(deepSpan);

  // Build real conversation diff row + diff-line-count badge
  const conv = wrapRect(makeNode('div', { 'data-testid': 'conversation-view' }));
  const row = wrapRect(makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/repo/fast.js' }));
  const badge = wrapRect(makeNode('span', { 'data-testid': 'diff-line-count' }));
  badge.textContent = '+3 -1';
  row.appendChild(badge);
  conv.appendChild(row);
  body.appendChild(conv);

  win.__agPrismInlineDiffCall = (raw) => {
    prefetchCalls++;
    const req = JSON.parse(raw);
    queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, { ok: true, mode: 'git-diff', fileName: 'fast.js', additions: 3, deletions: 1, totalLines: 1, lines: [] }));
  };

  const client = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  try {
    // Hover over 20-level deep ordinary prose repeatedly -> 0 getComputedStyle, 0 getBoundingClientRect, 0 prefetch
    for (let i = 0; i < 10; i++) {
      win.dispatchEvent({ type: 'pointerover', target: deepSpan });
    }
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(gcsCalls, 0, 'pointerover on deep prose must perform strictly 0 getComputedStyle calls');
    assert.equal(rectCalls, 0, 'pointerover on deep prose must perform strictly 0 getBoundingClientRect calls');
    assert.equal(prefetchCalls, 0, 'pointerover on ordinary prose must never trigger diff prefetch');

    // Hover over genuine diff-line-count badge inside conversation -> still 0 getComputedStyle & 0 getBoundingClientRect, triggers prefetch
    win.dispatchEvent({ type: 'pointerover', target: badge });
    await new Promise((r) => setTimeout(r, 140));
    assert.equal(gcsCalls, 0, 'pointerover on diff badge must perform strictly 0 getComputedStyle calls');
    assert.equal(rectCalls, 0, 'pointerover on diff badge must perform strictly 0 getBoundingClientRect calls');
    assert.equal(prefetchCalls, 1, 'pointerover on diff badge inside conversation must still prefetch diff payload');
  } finally {
    client.destroy();
  }
});

test('inline-diff merged chip avoids negative horizontal margin self-clamping and zeroes inner entity-pill border width', () => {
  const chipLine = inlineDiff.INLINE_DIFF_CSS.split('\n').find((l) => l.includes('[data-ag-diff-chip="1"]{')) || '';
  assert.ok(chipLine, 'INLINE_DIFF_CSS must define [data-ag-diff-chip="1"]');
  assert.ok(
    chipLine.includes('min-width:0 !important;max-width:100% !important;flex:0 1 auto;'),
    'Merged diff chip must preserve narrow-pane shrinking contract'
  );
  assert.ok(
    chipLine.includes('margin:0 !important;') && !/margin\s*:\s*0\s+-/.test(chipLine),
    'Merged diff chip must not combine negative horizontal margin with max-width:100% (prevents 4px right-edge filename clipping inside shrink-to-fit wrappers)'
  );
  assert.ok(
    chipLine.includes('[data-ag-diff-chip-file="1"] :is([data-testid="entity-pill"],.inline-pill){background:transparent !important;border-color:transparent !important;border-width:0 !important;'),
    'Merged diff chip file pill must zero inherited 1px entity-pill border width alongside transparent border-color'
  );
});
