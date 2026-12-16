// Ch6 Inline Diff v1.1.0 UI regression suite: Vitesse paper-extended theme, word-level micro-pills,
// left hunk-expand rail, zero-Git LS bridge, multi-hunk inline annotations, privacy hard-gate, bilingual vi+en (0 CJK).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createSettingsMiniDom, assertCssHygiene, assertFileHygiene } from './helpers/mini-dom.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const i18nMod = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-i18n.js'));
const stylesMod = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-styles.js'));
const clientMod = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-client.js'));
const basketMod = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-annotations.js'));
const syntaxMod = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-syntax.js'));
const ch6Builder = require(path.join(ROOT, 'src', 'channels', 'builders-ch6.cjs'));
const cdp = require(path.join(ROOT, 'cdp.js'));

const CANONICAL_2_LOCALES = ['vi', 'en'];
const CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;

const OWNED_FILES = [
  ...ch6Builder.CH6_FILES,
  'src/channels/builders-ch6.cjs',
  'src/daemon/inline-diff-service.mjs',
  'src/daemon/inline-diff-filter.mjs',
];

function createDiffEnv() {
  const { doc } = createSettingsMiniDom();
  const winListeners = new Map();
  const origCreate = doc.createElement.bind(doc);
  const enhance = (el) => {
    if (!el.insertBefore) {
      el.insertBefore = (node, ref) => {
        if (!ref) return el.appendChild(node);
        const idx = el.children.indexOf(ref);
        if (idx < 0) return el.appendChild(node);
        node.parentElement = el;
        node.parentNode = el;
        el.children.splice(idx, 0, node);
        return node;
      };
    }
    if (!('nextElementSibling' in el)) {
      Object.defineProperty(el, 'nextElementSibling', {
        get() {
          if (!el.parentElement) return null;
          const idx = el.parentElement.children.indexOf(el);
          return idx >= 0 ? el.parentElement.children[idx + 1] || null : null;
        },
        configurable: true,
      });
    }
    if (!el.matches) el.matches = (sel) => el.closest(sel) === el;
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (k, v) => {
      if (k === 'class') el.className = String(v ?? '');
      return origSetAttr(k, v);
    };
    return el;
  };
  doc.createElement = (tag) => enhance(origCreate(tag));
  doc.createElementNS = (ns, tag) => {
    const el = enhance(origCreate(tag));
    el.namespaceURI = ns;
    return el;
  };
  doc.createTextNode = (txt) => ({
    nodeType: 3,
    tagName: '#TEXT',
    nodeValue: String(txt ?? ''),
    textContent: String(txt ?? ''),
    children: [],
    childNodes: [],
    parentNode: null,
    parentElement: null,
    classList: { contains: () => false },
    hasAttribute: () => false,
    getAttribute: () => null,
    closest: () => null,
    querySelectorAll: () => [],
  });
  const docListeners = new Map();
  doc.addEventListener = (t, fn) => {
    if (!docListeners.has(t)) docListeners.set(t, []);
    docListeners.get(t).push(fn);
  };
  doc.removeEventListener = (t, fn) => {
    const a = docListeners.get(t);
    if (a) docListeners.set(t, a.filter((f) => f !== fn));
  };
  doc.dispatchEvent = (ev) => {
    for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev);
  };
  enhance(doc.documentElement);
  enhance(doc.head);
  enhance(doc.body);

  const win = {
    document: doc,
    navigator: { language: 'vi-VN', clipboard: { writeText() {} } },
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    removeEventListener(t, fn) {
      const a = winListeners.get(t);
      if (a) winListeners.set(t, a.filter((f) => f !== fn));
    },
    dispatchEvent(ev) {
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
    },
  };
  return { doc, win, mk: (t) => doc.createElement(t), docListeners };
}

test('Ch6 v1.1.0 bilingual vi+en completeness, language normalization, and 0 CJK anywhere', () => {
  assert.deepEqual([...i18nMod.SUPPORTED_LOCALES], CANONICAL_2_LOCALES);
  assert.equal(i18nMod.normalizeLang('vi-VN'), 'vi');
  assert.equal(i18nMod.normalizeLang('Tieng Viet'), 'vi');
  assert.equal(i18nMod.normalizeLang('en-US'), 'en');
  assert.equal(i18nMod.normalizeLang('fr'), 'en');

  const keys = Object.keys(i18nMod.DICT.en);
  assert.ok(keys.length >= 25, 'Expected full v1.1.0 keyset');
  for (const loc of CANONICAL_2_LOCALES) {
    const tbl = i18nMod.DICT[loc];
    assert.ok(tbl, `inline-diff-i18n missing locale ${loc}`);
    for (const k of keys) {
      const val = tbl[k];
      assert.ok(typeof val === 'string' && val.length > 0, `inline-diff-i18n[${loc}].${k} empty`);
      assert.equal(CJK_RE.test(val), false, `inline-diff-i18n[${loc}].${k} leaked CJK: "${val}"`);
    }
  }
});

test('Ch6 v1.1.0 CSS/file hygiene: pure ASCII, 0 :has, 0 CJK, 0 innerHTML, Vitesse dark+light porcelain, <=800 lines / 40KB', () => {
  const css = stylesMod.INLINE_DIFF_CSS;
  assertCssHygiene(css, 'INLINE_DIFF_CSS');
  assertCssHygiene(basketMod.ANNOTATION_BASKET_CSS, 'ANNOTATION_BASKET_CSS');
  assertFileHygiene(OWNED_FILES.map((rel) => path.join(ROOT, rel)));

  assert.equal(css.includes('rgba(164,196,255'), false, 'Must have 0 legacy cold-blue menu tint');
  assert.equal(css.includes('.ag-cs-diff-ctx-menu'), false, 'Legacy Ch6 context menu CSS must be removed');
  assert.equal(css.includes('.is-compact'), false, 'Empty is-compact topbar must be abolished');
  assert.equal(css.includes('text-shadow:0 0 9px'), false, 'Neon text-shadow glow must be removed');
  assert.ok(
    css.includes('.ag-cs-inline-diff-card.is-new-file .ag-cs-inline-diff-line.is-add{background:transparent !important;'),
    'New file must use transparent neutral background (0 green flood)'
  );
  assert.ok(css.includes('var(--ag-prism-bg-card'), 'Must consume --ag-prism-* semantic tokens with safe fallbacks');
  assert.ok(
    css.includes('border-radius:10px') && css.includes('#111216') && css.includes('box-shadow:none'),
    'Outer diff card uses Vitesse dark #111216 surface, 10px radius & box-shadow:none'
  );
  assert.ok(
    css.includes('[data-ag-cs-theme="light"] .ag-cs-inline-diff-card') && css.includes('#2B7A5B'),
    'Light porcelain Vitesse harmony theme must be defined'
  );
  assert.ok(
    css.includes('.ag-cs-inline-diff-plus{') && css.includes('&[hidden]{display:none !important;}'),
    'Annotated line must force hide + hover button to avoid + / circled-number collision'
  );
  assert.ok(
    css.includes('.ag-dt-word-add{') && css.includes('.ag-dt-word-del{'),
    'Word-level diff micro-pill CSS classes must exist'
  );
  assert.ok(
    css.includes('height:34px;min-height:34px') && css.includes('width:28px;height:28px'),
    'Topbar uses 34px precision bar & 28x28 frameless buttons'
  );
  assert.ok(
    basketMod.ANNOTATION_BASKET_CSS.includes('.ag-ab-btn.is-send{background:#F4F4F6;color:#111216;}'),
    'Annotation basket primary Send button uses pure monochrome dark'
  );

  for (const rel of OWNED_FILES) {
    const abs = path.join(ROOT, rel);
    const buf = fs.readFileSync(abs);
    const src = buf.toString('utf8');
    const lines = src.split(/\r?\n/).length;
    assert.ok(lines <= 800, `${rel} exceeds 800 lines (${lines})`);
    assert.ok(buf.length <= 40960, `${rel} exceeds 40,960 B (${buf.length})`);
    assert.equal(CJK_RE.test(src), false, `${rel} must contain 0 CJK characters`);
    assert.equal(
      /\.\s*(?:innerHTML|outerHTML)\s*[+]?=(?!=)|\.\s*insertAdjacentHTML\s*\(|\bDOMParser\b/.test(src),
      false,
      `${rel} must have 0 HTML sink`
    );
    assert.equal(/Obsidian\s+Prism/i.test(src), false, `${rel} must keep AGY Prism Studio branding`);
  }
});

test('Ch6 v1.1.0 Protobuf UnifiedDiff (type: 1/2/3) and Daemon structuredLines adapter + isNewFile detection', () => {
  const protoEdit = clientMod.adaptDiffResponse({
    unifiedDiff: {
      lines: [
        { type: 3, text: 'const a = 1;' },
        { type: 2, text: 'const b = 2;' },
        { type: 1, text: 'const b = 42;' },
        { type: 1, text: 'export { a, b };' },
      ],
    },
  });
  assert.equal(protoEdit.lines.length, 4);
  assert.equal(protoEdit.lines[0].kind, 'ctx');
  assert.equal(protoEdit.lines[1].kind, 'del');
  assert.equal(protoEdit.lines[2].kind, 'add');
  assert.equal(protoEdit.additions, 2);
  assert.equal(protoEdit.deletions, 1);
  assert.equal(protoEdit.isNewFile, false);

  const protoNew = clientMod.adaptDiffResponse({
    unifiedDiff: {
      lines: [
        { type: 1, text: 'line 1' },
        { type: 1, text: 'line 2' },
      ],
    },
  });
  assert.equal(protoNew.isNewFile, true);
  assert.equal(protoNew.additions, 2);
  assert.equal(protoNew.deletions, 0);

  const daemonRes = clientMod.adaptDiffResponse({
    structuredLines: [
      { type: 'del', oldLine: 5, newLine: null, text: 'old()' },
      { type: 'add', oldLine: null, newLine: 5, text: 'next()' },
    ],
    stats: { added: 1, removed: 1 },
    isNewFile: false,
  });
  assert.equal(daemonRes.lines[0].ln, '5');
  assert.equal(daemonRes.lines[1].kind, 'add');
  assert.equal(daemonRes.isNewFile, false);
});

test('Ch6 v1.1.0 Privacy hard-gate: sensitive path (client fast-screen & Daemon checkPath) NEVER calls ls.getCodeActionDiff', async () => {
  const { doc, win, mk } = createDiffEnv();
  let lsCalls = 0;
  let checkPathCalls = 0;

  win.__agPrismHostLsBridge = {
    getLs: () => ({ getCodeActionDiff() {} }),
    readCascadeId: () => 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    readStepMeta: (el) => ({
      uri: el.getAttribute('data-ag-diff-uri'),
      cascadeId: '11111111-2222-3333-4444-555555555555',
      stepIndex: 7,
      workspaceRoot: 'C:/non-git-proj',
    }),
    callLs: async () => {
      lsCalls += 1;
      return { unifiedDiff: { lines: [{ type: 1, text: 'SECRET=123' }] } };
    },
  };
  win.__agPrismInlineDiffCall = (raw) => {
    const req = JSON.parse(raw);
    if (req.action === 'checkPath') {
      checkPathCalls += 1;
      queueMicrotask(() =>
        win.__agPrismInlineDiffResolve?.(req.id, { ok: true, allowed: false, sensitive: true, code: 'blocked_sensitive' })
      );
    }
  };

  const client = clientMod.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  try {
    const col = mk('div');
    col.className = 'flex flex-col';
    doc.body.appendChild(col);

    // Case A: Client fast-screen blocks .env.local before hitting RPC or ls
    const envRow = mk('div');
    envRow.setAttribute('data-testid', 'tool-call-row');
    envRow.setAttribute('data-ag-diff-uri', 'file:///C:/non-git-proj/.env.local');
    const envBadge = mk('span');
    envBadge.setAttribute('data-testid', 'diff-line-count');
    envBadge.textContent = '+1 -0';
    envRow.appendChild(envBadge);
    col.appendChild(envRow);
    assert.equal(client.toggleInlineDiffPreview(envBadge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(lsCalls, 0, '.env must NEVER invoke ls.getCodeActionDiff');
    assert.ok(envRow.nextElementSibling.textContent.includes('bỏ qua xem trực tiếp'));

    // Case B: Non-obvious sensitive path caught by Daemon checkPath still blocks ls.getCodeActionDiff
    const custRow = mk('div');
    custRow.setAttribute('data-testid', 'tool-call-row');
    custRow.setAttribute('data-ag-diff-uri', 'file:///C:/non-git-proj/custom-token.txt');
    const custBadge = mk('span');
    custBadge.setAttribute('data-testid', 'diff-line-count');
    custBadge.textContent = '+1 -0';
    custRow.appendChild(custBadge);
    col.appendChild(custRow);
    assert.equal(client.toggleInlineDiffPreview(custBadge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(checkPathCalls, 1, 'Must call Daemon checkPath before ls');
    assert.equal(lsCalls, 0, 'checkPath blocked path must NEVER invoke ls.getCodeActionDiff');
    assert.ok(custRow.nextElementSibling.textContent.includes('bỏ qua xem trực tiếp'));
  } finally {
    client.destroy();
  }
});

test('Ch6 v1.1.0 Non-Git ls.getCodeActionDiff + 34px topbar + 0 green flood + inline "+" annotation basket & live vi/en sync', async () => {
  const { doc, win, mk } = createDiffEnv();
  const basket = basketMod.createAnnotationBasket({ win, doc, getLang: () => 'vi' });
  win.__agPrismAnnotationBasket = basket;

  const lsArgs = [];
  win.__agPrismHostLsBridge = {
    getLs: () => ({ getCodeActionDiff() {} }),
    readCascadeId: () => 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    readStepMeta: (el) => ({
      uri: el.getAttribute('data-ag-diff-uri') || el.parentElement?.getAttribute('data-ag-diff-uri'),
      cascadeId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      stepIndex: 12,
      workspaceRoot: 'C:/non-git-proj',
    }),
    callLs: async (method, payload) => {
      lsArgs.push({ method, payload });
      return {
        unifiedDiff: {
          lines: [
            { type: 1, text: 'export function greet() {' },
            { type: 1, text: '  return "hi";' },
            { type: 1, text: '}' },
          ],
        },
      };
    },
  };
  win.__agPrismInlineDiffCall = (raw) => {
    const req = JSON.parse(raw);
    if (req.action === 'checkPath') {
      queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, { ok: true, allowed: true, sensitive: false }));
    }
  };

  const client = clientMod.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  try {
    assert.equal(basket.getOwnerCount(), 1, 'Ch6 client must acquire inline-diff basket ref');
    const col = mk('div');
    col.className = 'flex flex-col';
    const row = mk('div');
    row.setAttribute('data-testid', 'tool-call-row');
    row.setAttribute('data-ag-diff-uri', 'file:///C:/non-git-proj/hello.js');
    const badge = mk('span');
    badge.setAttribute('data-testid', 'diff-line-count');
    badge.textContent = '+3 -0';
    row.appendChild(badge);
    col.appendChild(row);
    doc.body.appendChild(col);

    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(lsArgs.length, 1);
    assert.equal(lsArgs[0].method, 'getCodeActionDiff');
    assert.deepEqual(lsArgs[0].payload, { cascadeId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', stepIndex: 12 });

    const box = row.nextElementSibling;
    const card = box.querySelector('.ag-cs-inline-diff-card');
    assert.equal(card.classList.contains('is-new-file'), true, 'All-additions file must carry is-new-file (0 green flood)');
    assert.equal(box.textContent.includes('┆'), false, 'Jagged continuation dashes must be eliminated');

    // Precision 34px topbar has Wrap + Copy + Sidebar + Collapse buttons
    assert.ok(box.querySelector('[data-ag-diff-act="wrap"]'));
    assert.ok(box.querySelector('[data-ag-diff-act="copy"]'));
    assert.ok(box.querySelector('[data-ag-diff-act="sidebar"]'));
    assert.ok(box.querySelector('[data-ag-diff-act="collapse"]'));

    // Lines carry Ch16 context-menu data attributes
    const lines = box.querySelectorAll('.ag-cs-inline-diff-line');
    assert.equal(lines.length, 3);
    assert.equal(lines[0].getAttribute('data-ag-diff-uri'), 'file:///C:/non-git-proj/hello.js');
    assert.equal(lines[0].getAttribute('data-ag-diff-line'), '1');
    assert.equal(lines[0].getAttribute('data-ag-diff-side'), 'add');

    // Click line '+' -> submit inline annotation -> writes to shared basket & renders circled-1 badge
    const plusBtn = lines[1].querySelector('[data-ag-diff-ann-plus="1"]');
    assert.ok(plusBtn);
    plusBtn.click();
    const ta = box.querySelector('.ag-cs-inline-diff-ann-input');
    assert.ok(ta, 'Inline annotation editor must open below line');
    ta.value = 'Doi thanh tra ve hello';
    box.querySelector('.ag-cs-inline-diff-ann-btn.is-save').click();

    const items = basket.list('c:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    assert.equal(items.length, 1);
    assert.equal(items[0].kind, 'diff-line');
    assert.equal(items[0].sourceLabel, 'hello.js:2');
    assert.equal(items[0].note, 'Doi thanh tra ve hello');
    assert.equal(lines[1].querySelector('.ag-cs-inline-diff-ann-badge')?.textContent, '①');

    // Live language sync refreshes dock labels & switching to a 0-annotation session hides .ag-ab-dock
    const dock = doc.querySelector('.ag-ab-dock');
    assert.ok(dock && dock.hidden === false, 'dock must be visible on annotated session');
    assert.equal(dock.querySelector('[data-ag-ab-act="fill"]')?.textContent, 'Điền vào ô nhập');
    client.sync({ language: 'en' }, { getLang: () => 'en' });
    assert.equal(dock.querySelector('[data-ag-ab-act="fill"]')?.textContent, 'Fill composer', 'sync(lang) must refresh basket dock copy');

    win.__agPrismHostLsBridge.readCascadeId = () => 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
    win.dispatchEvent(new win.Event('popstate'));
    assert.equal(dock.hidden, true, 'Switching to 0-annotation conversation must immediately hide .ag-ab-dock');
  } finally {
    client.destroy();
  }
  assert.equal(basket.getOwnerCount(), 0, 'destroy() must release inline-diff basket ref');
});

test('Ch6 v1.1.0 Multi-hunk 8900L jump (L5152), fold gap, 3-hunk cap, pure post-edit copy, Vitesse syntax, drag-select & in-place badge edit/delete', async () => {
  const { doc, win, mk } = createDiffEnv();
  const copied = [];
  win.navigator.clipboard.writeText = (t) => {
    copied.push(t);
  };
  win.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  const basket = basketMod.createAnnotationBasket({ win, doc, getLang: () => 'vi' });
  win.__agPrismAnnotationBasket = basket;

  const longCode = `const veryLongConfigString = "${'A'.repeat(280)}"; // tail comment 42`;
  const bigLines = [];
  for (let i = 1; i <= 8902; i++) {
    if (i === 5152) bigLines.push({ type: 'del', oldLine: 5152, newLine: null, text: 'const oldLimit = 10;' });
    else if (i === 5153) bigLines.push({ type: 'add', oldLine: null, newLine: 5152, text: longCode });
    else if (i === 6200) bigLines.push({ type: 'add', oldLine: null, newLine: 6199, text: 'export function hunkTwo() { return 2; }' });
    else if (i === 7100) bigLines.push({ type: 'add', oldLine: null, newLine: 7099, text: 'export function hunkThree() { return 3; }' });
    else if (i === 8100) bigLines.push({ type: 'add', oldLine: null, newLine: 8099, text: 'export function hunkFour() { return 4; }' });
    else bigLines.push({ type: 'ctx', oldLine: i, newLine: i, text: `// line ${i}` });
  }
  win.__agPrismHostLsBridge = {
    getLs: () => ({ ok: true }),
    callLs: async () => ({ structuredLines: bigLines, fileName: 'huge.ts' }),
    readStepMeta: () => ({ cascadeId: '11111111-2222-3333-4444-555555555555', stepIndex: 7, uri: 'file:///C:/repo/huge.ts' }),
    readCascadeId: () => '11111111-2222-3333-4444-555555555555',
  };

  const col = mk('div');
  col.className = 'flex flex-col';
  const row = mk('div');
  row.className = 'group flex w-full';
  row.setAttribute('data-ag-tool-row', '1');
  const badge = mk('span');
  badge.setAttribute('data-testid', 'diff-line-count');
  badge.textContent = '+4 -1';
  row.appendChild(badge);
  col.appendChild(row);
  doc.body.appendChild(col);

  const client = clientMod.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  try {
    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 30));

    const box = row.nextElementSibling;
    assert.equal(box.querySelector('.ag-cs-inline-diff-pill')?.hidden, true, 'ls-step-diff must omit redundant step badge pill');
    const foldRows = box.querySelectorAll('.ag-cs-inline-diff-fold-row');
    assert.ok(foldRows.length >= 3, 'Unedited gaps between distant hunks must fold');
    assert.ok(foldRows[0].textContent.includes('5148'), 'First gap fold before L5152 must show exact skipped line count');

    const codeLines = box.querySelectorAll('.ag-cs-inline-diff-line');
    assert.ok(codeLines.some((el) => el.textContent.includes('veryLongConfigString')), 'First paint must jump straight to L5152 hunk (beyond 1200L)');
    assert.equal(codeLines.some((el) => el.textContent.includes('hunkFour')), false, 'First paint expands max 3 hunks');
    const moreBtn = box.querySelector('[data-ag-diff-act="expand-all"]');
    assert.ok(moreBtn && moreBtn.textContent.includes('1'), 'Bottom bar shows 1 remaining hunk');

    // Lexical Vitesse syntax highlighting (0 innerHTML)
    const addRow = codeLines.find((el) => el.classList.contains('is-add') && el.textContent.includes('veryLongConfigString'));
    const codeSpan = addRow.querySelector('.ag-cs-inline-diff-code');
    assert.ok(
      codeSpan.querySelector('.ag-dt-kw') &&
        codeSpan.querySelector('.ag-dt-str') &&
        box.querySelector('.ag-dt-cmt') &&
        box.querySelector('.ag-dt-fn') &&
        box.querySelector('.ag-dt-num'),
      'Lexical syntax spans must render without innerHTML'
    );

    // Pure post-edit Copy: excludes del lines, excludes line numbers/signs, preserves full >280 char string
    box.querySelector('[data-ag-diff-act="copy"]').click();
    assert.equal(copied.length, 1);
    assert.equal(copied[0].includes('oldLimit'), false, 'Copy must exclude deleted lines');
    assert.ok(copied[0].includes(longCode), 'Copy must preserve full untruncated rawText');

    // Drag-select L5150..L5152 -> multi-line annotation & in-place Edit + Delete
    const r0 = codeLines.find((el) => el.getAttribute('data-ag-diff-line') === '5150');
    const r2 = codeLines.find((el) => el.getAttribute('data-ag-diff-line') === '5152' && el.classList.contains('is-add'));
    r0.querySelector('.ag-cs-inline-diff-ln').dispatchEvent(Object.assign(new win.Event('pointerdown'), { button: 0 }));
    r2.dispatchEvent(new win.Event('pointerenter'));
    assert.equal(r2.classList.contains('is-ann-range'), true, 'Pointer drag must highlight .is-ann-range live');
    doc.dispatchEvent(new win.Event('pointerup'));
    const ta = box.querySelector('.ag-cs-inline-diff-ann-input');
    assert.ok(ta, 'Releasing multi-line drag must open inline annotation editor');
    ta.value = 'Gop y vong 1';
    box.querySelector('.ag-cs-inline-diff-ann-btn.is-save').click();
    assert.equal(basket.list('c:11111111-2222-3333-4444-555555555555').length, 1);
    assert.equal(basket.list('c:11111111-2222-3333-4444-555555555555')[0].sourceLabel, 'huge.ts:5150-5152');

    // Click badge -> opens prefilled editor -> update in place (no duplicate) -> delete
    const badgeBtn = r0.querySelector('.ag-cs-inline-diff-ann-badge');
    badgeBtn.click();
    const taEdit = box.querySelector('.ag-cs-inline-diff-ann-input');
    assert.equal(taEdit.value, 'Gop y vong 1', 'Clicking badge must prefill existing note');
    taEdit.value = 'Gop y da cap nhat';
    box.querySelector('.ag-cs-inline-diff-ann-btn.is-save').click();
    const updated = basket.list('c:11111111-2222-3333-4444-555555555555');
    assert.equal(updated.length, 1, 'Editing via badge must update in place without duplicates');
    assert.equal(updated[0].note, 'Gop y da cap nhat');

    r0.querySelector('.ag-cs-inline-diff-ann-badge').click();
    box.querySelector('.ag-cs-inline-diff-ann-btn.is-del').click();
    assert.equal(basket.list('c:11111111-2222-3333-4444-555555555555').length, 0, 'Delete button removes annotation');
  } finally {
    client.destroy();
  }
});

test('Ch6 v1.1.0 Word-level micro-pills (>75% & 320B/160tok guards), dual line numbers, +/badge mutex, and left hunk-expand SVG rail', async () => {
  // 1) computeInlineWordDiff surgical spans + guards
  const wOk = syntaxMod.computeInlineWordDiff(
    'const opts = { mode: "raw", pollMs: 120, keepAlive: false };',
    'const opts = { mode: "raw", pollMs: 16, warmPool: true };'
  );
  assert.equal(wOk.ok, true);
  assert.ok(wOk.delSpans.length >= 2 && wOk.addSpans.length >= 2);
  assert.equal(wOk.delSpans.some((sp) => 'const opts = { mode: "raw", pollMs: 120, keepAlive: false };'.slice(sp.start, sp.end).includes('120')), true);
  assert.equal(wOk.addSpans.some((sp) => 'const opts = { mode: "raw", pollMs: 16, warmPool: true };'.slice(sp.start, sp.end).includes('16')), true);

  const wRewrite = syntaxMod.computeInlineWordDiff(
    'const alphaOldName = computeLegacyValue(x, y);',
    'return await fetchModernPayload(endpointUrl);'
  );
  assert.equal(wRewrite.ok, false, '>75% line rewrite must fall back to full-row mist without word pills');

  assert.equal(syntaxMod.computeInlineWordDiff('a'.repeat(325), 'b'.repeat(325)).ok, false, '>320 chars must fall back safely');
  const manyTokA = Array.from({ length: 165 }, (_, i) => 'x' + i).join(' ');
  const manyTokB = Array.from({ length: 165 }, (_, i) => 'y' + i).join(' ');
  assert.equal(syntaxMod.computeInlineWordDiff(manyTokA, manyTokB).ok, false, '>160 tokens must fall back safely');

  // 2) Full DOM render check: word pills preserve Vitesse syntax, dual line nums, SVG expand rail, + hidden attr, borderless chip Delete
  const { doc, win, mk } = createDiffEnv();
  const basket = basketMod.createAnnotationBasket({ win, doc, getLang: () => 'vi' });
  win.__agPrismAnnotationBasket = basket;
  win.__agPrismHostLsBridge = {
    getLs: () => ({ ok: true }),
    callLs: async () => ({
      structuredLines: [
        { type: 'ctx', oldLine: 10, newLine: 10, text: '// gap anchor top' },
        { type: 'ctx', oldLine: 11, newLine: 11, text: 'export const base = 1;' },
        ...Array.from({ length: 12 }, (_, i) => ({ type: 'ctx', oldLine: 12 + i, newLine: 12 + i, text: `// ctx ${12 + i}` })),
        { type: 'del', oldLine: 24, newLine: null, text: 'const opts = { pollMs: 120, keepAlive: false };' },
        { type: 'add', oldLine: null, newLine: 24, text: 'const opts = { pollMs: 16, warmPool: true };' },
        { type: 'ctx', oldLine: 25, newLine: 25, text: 'return opts;' },
      ],
      fileName: 'term.ts',
    }),
    readStepMeta: () => ({ cascadeId: '11111111-2222-3333-4444-555555555555', stepIndex: 2, uri: 'file:///C:/repo/term.ts' }),
    readCascadeId: () => '11111111-2222-3333-4444-555555555555',
  };

  const col = mk('div');
  col.className = 'flex flex-col';
  const row = mk('div');
  row.setAttribute('data-ag-tool-row', '1');
  const badge = mk('span');
  badge.setAttribute('data-testid', 'diff-line-count');
  badge.textContent = '+1 -1';
  row.appendChild(badge);
  col.appendChild(row);
  doc.body.appendChild(col);

  const client = clientMod.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  try {
    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 30));
    const box = row.nextElementSibling;

    // Left SVG fold rail without centered dots
    const foldRow = box.querySelector('.ag-cs-inline-diff-fold-row');
    assert.ok(foldRow, 'Must render fold rail for skipped context lines');
    assert.equal(foldRow.textContent.includes('···'), false, 'Centered dots must be abolished');
    assert.equal(foldRow.querySelector('.ag-cs-inline-diff-fold-ico')?.tagName?.toLowerCase(), 'svg', 'Fold rail must contain expand SVG');
    assert.equal(foldRow.querySelector('.ag-cs-inline-diff-fold-lbl')?.textContent, 'Mở rộng 11 dòng');

    // Dual line number columns on edit diff
    const delRow = box.querySelector('.ag-cs-inline-diff-line.is-del');
    const addRow = box.querySelector('.ag-cs-inline-diff-line.is-add');
    const ctxRows = box.querySelectorAll('.ag-cs-inline-diff-line.is-ctx');
    const ctxRow = ctxRows[ctxRows.length - 1];
    assert.equal(delRow.querySelector('.ag-cs-inline-diff-ln.is-old')?.textContent, '24');
    assert.equal(delRow.querySelector('.ag-cs-inline-diff-ln.is-new')?.textContent, '');
    assert.equal(addRow.querySelector('.ag-cs-inline-diff-ln.is-old')?.textContent, '');
    assert.equal(addRow.querySelector('.ag-cs-inline-diff-ln.is-new')?.textContent, '24');
    assert.equal(ctxRow.querySelector('.ag-cs-inline-diff-ln.is-old')?.textContent, '25');
    assert.equal(ctxRow.querySelector('.ag-cs-inline-diff-ln.is-new')?.textContent, '25');

    // Word-level micro-pills preserve nested Vitesse syntax & full text equality
    assert.ok(delRow.querySelector('.ag-dt-word-del')?.querySelector('.ag-dt-num'), 'Word del micro-pill must wrap numeric token cleanly');
    assert.ok(addRow.querySelector('.ag-dt-word-add')?.querySelector('.ag-dt-num'), 'Word add micro-pill must wrap numeric token cleanly');
    assert.equal(addRow.querySelector('.ag-cs-inline-diff-code')?.textContent, 'const opts = { pollMs: 16, warmPool: true };');

    // + / circled-1 mutex: adding annotation sets hidden attribute on plusBtn & renders chip Delete text
    const plusBtn = addRow.querySelector('[data-ag-diff-ann-plus="1"]');
    plusBtn.click();
    const ta = box.querySelector('.ag-cs-inline-diff-ann-input');
    ta.value = 'Kiem tra gioi han 16ms';
    box.querySelector('.ag-cs-inline-diff-ann-btn.is-save').click();
    assert.equal(plusBtn.hidden, true);
    assert.equal(plusBtn.hasAttribute('hidden'), true, 'Annotated row must carry hidden attr so + never collides with circled badge');
    assert.equal(box.querySelector('.ag-cs-inline-diff-ann-chip-rm')?.textContent, 'Xóa');
  } finally {
    client.destroy();
  }
});

test('Ch6 v1.1.0 listener cleanup: toggle open->close (noAnim & animated) and destroy() leave 0 leaked pointerup listeners', async () => {
  const { doc, win, mk, docListeners } = createDiffEnv();
  win.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  win.cancelAnimationFrame = () => {};

  const col = mk('div');
  col.className = 'flex flex-col';
  const row = mk('div');
  row.setAttribute('data-testid', 'tool-call-row');
  const badge = mk('span');
  badge.setAttribute('data-testid', 'diff-line-count');
  badge.setAttribute(
    'data-ag-diff-json',
    JSON.stringify({
      file: 'leak-check.js',
      startLine: 1,
      oldText: 'const a = 1;\nconst b = 2;',
      newText: 'const a = 10;\nconst b = 20;',
    })
  );
  badge.textContent = '+2 -2';
  row.appendChild(badge);
  col.appendChild(row);
  doc.body.appendChild(col);

  const client = clientMod.createInlineDiffClient({ win, doc, getLang: () => 'vi' });
  try {
    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    assert.equal(docListeners.get('pointerup')?.length || 0, 1, 'Open diff box attaches exactly 1 document pointerup listener');

    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    assert.equal(docListeners.get('pointerup')?.length || 0, 0, 'Closing diff box must detach document pointerup listener');

    assert.equal(client.toggleInlineDiffPreview(badge), true);
    assert.equal(docListeners.get('pointerup')?.length || 0, 1);
    assert.equal(client.toggleInlineDiffPreview(badge), true);
    assert.equal(docListeners.get('pointerup')?.length || 0, 0, 'Animated close must immediately detach document pointerup listener');
    await new Promise((r) => setTimeout(r, 150));

    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    assert.equal(docListeners.get('pointerup')?.length || 0, 1);
  } finally {
    client.destroy();
  }
  assert.equal(docListeners.get('pointerup')?.length || 0, 0, 'destroy() must detach all document pointerup listeners');
});

test('Ch6 builders-ch6.cjs contract: 7 modular files, <=112 KB, 0 B when off, Law 8 .addEventListener(, and liveCfg skip guard', () => {
  assert.equal(ch6Builder.CH6_FILES.length, 7);
  assert.equal(ch6Builder.CH6_BUDGET_BYTES, 112 * 1024);

  const expr = cdp.buildInlineDiffInjectExpression(cdp.DEFAULT_CONFIG, { noDiskCache: true });
  const bytes = Buffer.byteLength(expr, 'utf8');
  assert.ok(bytes > 20000 && bytes <= ch6Builder.CH6_BUDGET_BYTES, `Ch6 compiled size ${bytes} B out of bounds`);
  assert.equal(expr.includes('.addEventListener('), true, 'Law 8 V8 IC: compiled Ch6 payload must preserve .addEventListener(');

  assert.equal(cdp.buildInlineDiffInjectExpression({ ...cdp.DEFAULT_CONFIG, inlineDiffModule: 'off' }, { noDiskCache: true }), '');
  assert.equal(ch6Builder.buildInlineDiffInjectExpression({ inlineDiff: 'off' }, { noDiskCache: true }), '');
  assert.equal(ch6Builder.shouldEnableInlineDiff({ inlineDiffModule: 'off' }), false);
  assert.equal(ch6Builder.shouldEnableInlineDiff({ inlineDiff: 'off' }), false);
  assert.equal(ch6Builder.shouldEnableInlineDiff({ inlineDiffModule: 'on' }), true);

  // Runtime liveCfg skip guard: when window.__agPrism reports inlineDiffModule === 'off', expression skips cleanly
  const { doc } = createDiffEnv();
  const sandbox = {
    window: null,
    globalThis: null,
    self: null,
    top: null,
    document: doc,
    location: { href: 'vscode-file://vscode-app/workbench.html' },
    __agPrism: { getState: () => ({ cfg: { inlineDiffModule: 'off' } }) },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, RegExp, Error,
  };
  sandbox.window = sandbox.globalThis = sandbox.self = sandbox.top = sandbox;
  const skipped = vm.runInNewContext(expr, sandbox);
  assert.equal(skipped.ok, true);
  assert.equal(skipped.status, 'off');
  assert.equal(skipped.skippedByLiveCfg, true);
  assert.equal(sandbox.__agPrismInlineDiff, undefined);
});
