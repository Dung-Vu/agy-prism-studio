import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

import * as arch from '../sidecars/daemon/conversation-archive.mjs';
import { PrismDaemon, REPO_BINDING } from '../sidecars/daemon/main.mjs';
import { buildStorageGuardBannerExpression } from '../sidecars/daemon/storage-guard-ui.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const settingsPanel = require(path.join(ROOT, 'settings-panel.js'));
const i18nLocales = require(path.join(ROOT, 'i18n-locales.js'));
const i18nCore = require(path.join(ROOT, 'i18n-core.js'));

const BILINGUAL_LOCALES = ['vi', 'en'];
const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;

function makeTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeSizedFile(filePath, bytes, mtimeMs) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.alloc(bytes, 0x61));
  if (Number.isFinite(mtimeMs)) {
    const t = mtimeMs / 1000;
    fs.utimesSync(filePath, t, t);
  }
}

function stripAllowedProperNouns(txt) {
  return String(txt || '').replace(/\u7b80\u4f53\u4e2d\u6587|\u7e41\u9ad4\u4e2d\u6587|\u65e5\u672c\u8a9e|\ud55c\uad6d\uc5b4|\u6708\u4e0a\u5bd2/g, '');
}

function createMiniDom() {
  const matches = (n, selList) =>
    selList.split(',').some((raw) => {
      const s = raw.trim();
      if (!s) return false;
      if (s.startsWith('#')) return n.id === s.slice(1);
      let rest = s;
      const tm = rest.match(/^[a-zA-Z0-9-]+/);
      if (tm) {
        if (n.tagName !== tm[0].toUpperCase()) return false;
        rest = rest.slice(tm[0].length);
      }
      for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
        if (!n.classList.contains(m[1])) return false;
      }
      for (const m of rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
        if (!n.hasAttribute(m[1])) return false;
        if (m[2] !== undefined && n.getAttribute(m[1]) !== m[2]) return false;
      }
      return true;
    });

  const makeEl = (tag, doc) => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      id: '',
      innerHTML: '',
      ownerDocument: doc,
      parentElement: null,
      parentNode: null,
      children: [],
      hidden: false,
      disabled: false,
      open: false,
      value: '',
      className: '',
      _text: '',
      style: { setProperty() {}, removeProperty() {} },
      classList: {
        add(c) {
          if (!el.className.split(/\s+/).includes(c)) el.className = `${el.className} ${c}`.trim();
        },
        remove(c) {
          el.className = el.className.split(/\s+/).filter((x) => x !== c).join(' ');
        },
        contains(c) {
          return el.className.split(/\s+/).includes(c);
        },
      },
      get isConnected() {
        let p = el;
        while (p) {
          if (p === doc.documentElement) return true;
          p = p.parentElement;
        }
        return false;
      },
      get textContent() {
        return el.children.length ? el._text + el.children.map((c) => c.textContent).join('') : el._text;
      },
      set textContent(v) {
        el._text = String(v ?? '');
        el.children.length = 0;
      },
      get firstChild() {
        return el.children[0] || null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') el.id = String(v);
        if (k === 'hidden') el.hidden = true;
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'hidden') el.hidden = false;
      },
      toggleAttribute(k, f) {
        const on = f === undefined ? !attrs.has(k) : Boolean(f);
        if (on) attrs.set(k, '');
        else attrs.delete(k);
        return on;
      },
      appendChild(c) {
        c.parentElement = el;
        c.parentNode = el;
        el.children.push(c);
        if (el.tagName === 'SELECT' && c.tagName === 'OPTION' && !el.value) el.value = c.value;
        return c;
      },
      removeChild(c) {
        el.children = el.children.filter((x) => x !== c);
        c.parentElement = null;
        c.parentNode = null;
        return c;
      },
      remove() {
        if (el.parentElement) el.parentElement.removeChild(el);
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener() {},
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      click() {
        if (el.disabled) return;
        for (const fn of listeners.get('click') || []) fn({ preventDefault() {}, stopPropagation() {} });
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (matches(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  const doc = {
    body: null,
    head: null,
    documentElement: null,
    createElement(tag) {
      return makeEl(tag, doc);
    },
    getElementById(id) {
      return doc.documentElement.querySelector('#' + id);
    },
    querySelectorAll(s) {
      return doc.documentElement.querySelectorAll(s);
    },
    querySelector(s) {
      return doc.documentElement.querySelector(s);
    },
  };
  doc.documentElement = makeEl('html', doc);
  doc.head = makeEl('head', doc);
  doc.body = makeEl('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const dialog = makeEl('div', doc);
  dialog.setAttribute('role', 'dialog');
  const panel = makeEl('div', doc);
  const h2 = makeEl('h2', doc);
  h2.textContent = 'Appearance';
  const anchor = makeEl('div', doc);
  anchor.className = 'space-y-2';
  panel.appendChild(h2);
  panel.appendChild(anchor);
  dialog.appendChild(panel);
  doc.body.appendChild(dialog);

  return { doc, makeEl };
}

test('conversation-archive: topConsumers Top-5 sort, strong secret redaction (ghp_/?token=/user:pass@/xai-/AIza/Bearer), and 8-locale report with 0 CJK leak', () => {
  // 1) Direct sanitizeTitleForReport redaction matrix
  const samples = [
    ['OpenAI sk-secret1234567890abcd done', 'sk-secret'],
    ['Stripe rk_live_1234567890ab & pk_test_abcdef123456', 'rk_live_'],
    ['Stripe pk_test_abcdef123456', 'pk_test_'],
    ['Key ak_prod_1234567890xy and AKIAIOSFODNN7EXAMPLE', 'ak_prod_'],
    ['AWS AKIAIOSFODNN7EXAMPLE here', 'AKIAIOSFODNN7EXAMPLE'],
    ['Google AIzaSyD1234567890abcdef token', 'AIzaSyD'],
    ['GitHub ghp_AbCdEfGhIjKlMnOpQrSt1234 leak', 'ghp_AbCd'],
    ['GitHub github_pat_11ABCDEFG_1234567890xyz leak', 'github_pat_11'],
    ['xAI xai-1234567890abcdef token', 'xai-123456'],
    ['Auth Bearer eyJhbGciOiJIUzI1NiJ9.payload', 'eyJhbGci'],
    ['URL https://api.example.com/v1?token=supersecret123&key=mykey456&secret=s789', 'supersecret123'],
    ['URL https://api.example.com/v1?key=mykey456', 'mykey456'],
    ['Git https://alice:topsecretpass@git.example.com/org/repo.git', 'topsecretpass'],
  ];
  for (const [raw, leakedNeedle] of samples) {
    const cleaned = arch.sanitizeTitleForReport(raw);
    assert.equal(cleaned.includes(leakedNeedle), false, `Must redact ${leakedNeedle} from ${raw}, got: ${cleaned}`);
  }
  // Must NOT false-positive on normal English words like acknowledgement or sparkling
  assert.equal(arch.sanitizeTitleForReport('acknowledgement for sparkling water'), 'acknowledgement for sparkling water');

  // 2) Scan report: Top-5 cap, WAL breakdown, old-main count, and redacted titles
  const tmpRoot = makeTempDir('ag-prism-wb-scan-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    const now = Date.parse('2026-11-25T08:00:00Z');
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `11111111-1111-4111-8111-00000000000${n}`);

    // Sizes descending: ids[0]=6MB, ids[1]=5MB+0.5MB WAL, ids[2]=4MB, ids[3]=3MB, ids[4]=2MB, ids[5]=1MB
    writeSizedFile(path.join(convDir, `${ids[0]}.db`), 6 * 1024 * 1024, now - 5 * 3600000);
    writeSizedFile(path.join(convDir, `${ids[1]}.db`), 5 * 1024 * 1024, now - 20 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[1]}.db-wal`), 512 * 1024, now - 20 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[2]}.db`), 4 * 1024 * 1024, now - 3 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[3]}.db`), 3 * 1024 * 1024, now - 2 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[4]}.db`), 2 * 1024 * 1024, now - 1 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[5]}.db`), 1 * 1024 * 1024, now - 1 * 3600000);

    const summaries = {
      [ids[0]]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 18,
        summary: 'Sub ghp_1234567890abcdef1234 https://bob:pw123@ex.com/a?token=tok999',
        lastModifiedTime: new Date(now - 5 * 3600000).toISOString(),
        trajectoryMetadata: { parentConversationId: ids[1] },
      },
      [ids[1]]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 40,
        summary: 'Legacy Main Session',
        lastModifiedTime: new Date(now - 20 * 86400000).toISOString(),
      },
      [ids[2]]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 10,
        summary: 'Recent Main Session',
        lastModifiedTime: new Date(now - 3 * 86400000).toISOString(),
      },
    };

    const scan = arch.scanConversationStorage({
      convDir,
      archiveDir,
      summaries,
      subagentMaxAgeHours: 2,
      mainMaxAgeDays: 14,
      keepRecentMain: 1,
      lsMemoryMb: 2048,
      now,
    });

    assert.equal(scan.topConsumers.length, 5, 'topConsumers must be strictly capped at Top 5');
    assert.deepEqual(
      scan.topConsumers.map((x) => x.id),
      ids.slice(0, 5),
      'topConsumers must be sorted by total bytes descending'
    );
    assert.equal(scan.topConsumers[0].kind, 'subagent');
    assert.equal(scan.topConsumers[0].title.includes('ghp_123456'), false);
    assert.equal(scan.topConsumers[0].title.includes('pw123'), false);
    assert.equal(scan.topConsumers[0].title.includes('tok999'), false);
    assert.equal(scan.walMb, 0.5);
    assert.equal(scan.archivableOldMainCount, 1);
    assert.equal(scan.archivableOldMainMb, 5.5);

    // 3) vi + en parity, zero yue dictionary, fallback to en (NOT vi), 0 CJK leak
    const EXPECTED_LOCALES = ['vi', 'en'];
    assert.deepEqual(arch.WORKBENCH_SUPPORTED_LANGS, EXPECTED_LOCALES);
    assert.equal(arch.WORKBENCH_SUPPORTED_LANGS.includes('yue'), false);
    assert.equal(arch.normalizeWorkbenchLang('yue'), 'en');
    assert.equal(arch.normalizeWorkbenchLang('zh-CN'), 'en');
    assert.equal(arch.normalizeWorkbenchLang('pt-BR'), 'en');
    assert.equal(arch.normalizeWorkbenchLang('unknown-xx'), 'en');

    for (const lang of EXPECTED_LOCALES) {
      const labels = arch.getStorageWorkbenchLabels(lang);
      assert.ok(labels.summary && labels.archiveOldMain && labels.restoreBtn && labels.refreshBtn && labels.oldMainReadyTpl);
      const txt = arch.formatStorageDetailReport({ ...scan, batches: [] }, lang);
      assert.ok(txt.includes('Legacy Main Session'), `Detail report (${lang}) should include top consumer title`);
      assert.ok(txt.includes(labels.topTitle), `Detail report (${lang}) should include localized Top-5 heading`);
      assert.ok(txt.includes('0.5 MB'), `Detail report (${lang}) should include WAL size`);
      for (const [k, v] of Object.entries(labels)) {
        assert.equal(CJK_RE.test(v), false, `CJK leak in STORAGE_WB_I18N[${lang}].${k}: ${v}`);
      }
      assert.equal(CJK_RE.test(txt), false, `CJK leak in formatStorageDetailReport(${lang}): ${txt}`);
    }
    const fallbackTxt = arch.formatStorageDetailReport({ ...scan, batches: [] }, 'pt-BR');
    assert.equal(CJK_RE.test(fallbackTxt), false, 'Unknown locale fallback must be en with 0 CJK');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('conversation-archive: validateBatchSelector, isolated >14d & per-batch helper script filenames (never clobber defaults), and CLI --restore <batch> --wait-exit', async () => {
  // 1) Path traversal & shell injection rejection
  assert.equal(arch.validateBatchSelector('latest'), 'latest');
  assert.equal(arch.validateBatchSelector(''), 'latest');
  const validBatch = 'batch-2026-11-25T08-00-00-a1b2c3d4';
  assert.equal(arch.validateBatchSelector(validBatch), validBatch);
  for (const bad of ['../evil', '..\\evil', 'batch-1; rm -rf /', 'batch-1 && echo hi', 'batch-1|cat', '$(id)', 'batch-2026\nfoo']) {
    assert.throws(() => arch.validateBatchSelector(bad), /Invalid archive batch/i, `Must reject ${bad}`);
  }

  const tmpRoot = makeTempDir('ag-prism-wb-scripts-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    const scriptPath = path.join(ROOT, 'sidecars', 'daemon', 'conversation-archive.mjs');

    // 2) First write default subagents + latest restore scripts
    const defaultHelpers = arch.writeHelperScripts({ scriptPath, archiveDir });
    const defaultArchiveContent = fs.readFileSync(defaultHelpers.archiveScriptPath, 'utf8');
    const defaultRestoreContent = fs.readFileSync(defaultHelpers.restoreScriptPath, 'utf8');
    assert.equal(defaultArchiveContent.includes('--include-old-main'), false);
    assert.ok(defaultRestoreContent.includes('--restore latest --wait-exit'));

    // 3) Then write subagents+old-main + specific batch restore -> MUST use isolated filenames & never clobber defaults
    const oldHelpers = arch.writeHelperScripts({
      scriptPath,
      archiveDir,
      mode: 'subagents+old-main',
      mainDays: 14,
      keepRecentMain: 20,
      restoreBatch: validBatch,
    });
    assert.notEqual(
      path.basename(oldHelpers.archiveScriptPath),
      path.basename(defaultHelpers.archiveScriptPath),
      'subagents+old-main must use a dedicated filename instead of overwriting default subagent script'
    );
    assert.ok(path.basename(oldHelpers.archiveScriptPath).startsWith('archive-old-main.'));
    assert.notEqual(
      path.basename(oldHelpers.restoreScriptPath),
      path.basename(defaultHelpers.restoreScriptPath),
      'Specific batch restore script must use a dedicated filename instead of overwriting restore-latest'
    );
    assert.ok(path.basename(oldHelpers.restoreScriptPath).startsWith(`restore-${validBatch}.`));

    // Verify default scripts remained completely untouched!
    assert.equal(fs.readFileSync(defaultHelpers.archiveScriptPath, 'utf8'), defaultArchiveContent);
    assert.equal(fs.readFileSync(defaultHelpers.restoreScriptPath, 'utf8'), defaultRestoreContent);

    const oldArchScript = fs.readFileSync(oldHelpers.archiveScriptPath, 'utf8');
    const batchRestScript = fs.readFileSync(oldHelpers.restoreScriptPath, 'utf8');
    assert.ok(oldArchScript.includes('--include-old-main'));
    assert.ok(oldArchScript.includes('--main-days=14') && oldArchScript.includes('--keep-main=20'));
    assert.ok(batchRestScript.includes(`--restore ${validBatch} --wait-exit`));
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(oldHelpers.archiveScriptPath).mode & 0o777, 0o700);
      assert.equal(fs.statSync(oldHelpers.restoreScriptPath).mode & 0o777, 0o700);
    }

    // 4) CLI --restore <batch> --wait-exit behavior (timeout abort, wait->exit->restore specific batch, and path traversal block)
    const now = Date.parse('2026-11-25T09:00:00Z');
    const sub1 = 'aaaa1111-1111-4111-8111-111111111111';
    const sub2 = 'aaaa2222-2222-4222-8222-222222222222';
    const main1 = 'bbbb1111-1111-4111-8111-111111111111';
    writeSizedFile(path.join(convDir, `${sub1}.db`), 1024, now - 5 * 3600000);
    writeSizedFile(path.join(convDir, `${main1}.db`), 1024, now - 5 * 3600000);
    const sums1 = {
      [sub1]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(now - 5 * 3600000).toISOString(), trajectoryMetadata: { parentConversationId: main1 } },
      [main1]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(now - 5 * 3600000).toISOString() },
    };
    const b1 = arch.archiveConversations({ convDir, archiveDir, summaries: sums1, subagentMaxAgeHours: 1, now: now - 60000, checkRunning: () => false });
    assert.equal(b1.ok, true);

    writeSizedFile(path.join(convDir, `${sub2}.db`), 1024, now - 5 * 3600000);
    const sums2 = {
      ...sums1,
      [sub2]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(now - 5 * 3600000).toISOString(), trajectoryMetadata: { parentConversationId: main1 } },
    };
    const b2 = arch.archiveConversations({ convDir, archiveDir, summaries: sums2, subagentMaxAgeHours: 1, now, checkRunning: () => false });
    assert.equal(b2.ok, true);
    assert.notEqual(b1.batchName, b2.batchName);

    // 4a) --restore <b1> --wait-exit aborts safely when waitExit times out
    let exitCode = 0;
    let waitCalled = 0;
    const timeoutOut = await arch.executeCli(['--restore', b1.batchName, '--wait-exit', '--json'], {
      convDir,
      archiveDir,
      isRunning: () => true,
      waitExit: async () => { waitCalled += 1; return false; },
      log: () => {},
      error: () => {},
      setExitCode: (c) => { exitCode = c; },
    });
    assert.equal(waitCalled, 1, '--restore --wait-exit must wait for language_server exit when running');
    assert.equal(timeoutOut.ok, false);
    assert.equal(timeoutOut.code, 'WAIT_EXIT_TIMEOUT');
    assert.equal(exitCode, 1);
    assert.equal(fs.existsSync(path.join(convDir, `${sub1}.db`)), false);

    // 4b) --restore <b1> --wait-exit restores chosen older batch b1 once host exits, leaving b2 archived
    let running = true;
    exitCode = 0;
    const okOut = await arch.executeCli(['--restore', b1.batchName, '--wait-exit', '--json'], {
      convDir,
      archiveDir,
      isRunning: () => running,
      waitExit: async () => { running = false; return true; },
      log: () => {},
      error: () => {},
      setExitCode: (c) => { exitCode = c; },
    });
    assert.equal(okOut.ok, true);
    assert.equal(okOut.batchName, b1.batchName);
    assert.equal(okOut.restoredCount, 1);
    assert.equal(exitCode, 0);
    assert.equal(fs.existsSync(path.join(convDir, `${sub1}.db`)), true);
    assert.equal(fs.existsSync(path.join(convDir, `${sub2}.db`)), false);

    // 4c) --restore ../evil --wait-exit rejects immediately BEFORE waiting
    let evilWaitCalled = 0;
    exitCode = 0;
    const badCliOut = await arch.executeCli(['--restore', '../evil', '--wait-exit', '--json'], {
      convDir,
      archiveDir,
      isRunning: () => true,
      waitExit: async () => { evilWaitCalled += 1; return false; },
      log: () => {},
      error: () => {},
      setExitCode: (c) => { exitCode = c; },
    });
    assert.equal(evilWaitCalled, 0, 'Invalid batch selector must be rejected before waiting for exit');
    assert.equal(badCliOut.ok, false);
    assert.equal(badCliOut.code, 'INVALID_BATCH');
    assert.equal(exitCode, 1);

    // 4d) Real CLI subprocess sanity check on path traversal rejection (never touches live user data)
    let cliFailed = false;
    try {
      execFileSync(process.execPath, [scriptPath, '--restore', '../evil', '--wait-exit', '--json'], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: 'pipe',
      });
    } catch (err) {
      cliFailed = true;
      assert.equal(err.status, 1);
      const parsed = JSON.parse(String(err.stdout || '{}'));
      assert.equal(parsed.ok, false);
      assert.equal(parsed.code, 'INVALID_BATCH');
    }
    assert.equal(cliFailed, true, 'Real CLI subprocess must exit 1 on invalid batch selector');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('PrismDaemon: storage-detail, confirmed >14d prepare-archive, multi-batch restore-archive/prepare-restore, _archiveActionInFlight lock, and REPO_BINDING param passthrough & isolation', async () => {
  const tmpRoot = makeTempDir('ag-prism-wb-daemon-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    const guardStatePath = path.join(tmpRoot, 'guard-state.json');
    const now = Date.parse('2026-11-25T09:00:00Z');
    const sub1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const sub2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const mainOld = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

    writeSizedFile(path.join(convDir, `${sub1}.db`), 2 * 1024 * 1024, now - 4 * 3600000);
    writeSizedFile(path.join(convDir, `${mainOld}.db`), 3 * 1024 * 1024, now - 30 * 86400000);
    writeSizedFile(path.join(convDir, `${mainOld}.db-wal`), 256 * 1024, now - 30 * 86400000);

    const summaries = {
      [sub1]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 5,
        summary: 'Hidden Subagent 1',
        lastModifiedTime: new Date(now - 4 * 3600000).toISOString(),
        trajectoryMetadata: { parentConversationId: mainOld },
      },
      [sub2]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 6,
        summary: 'Hidden Subagent 2',
        lastModifiedTime: new Date(now - 4 * 3600000).toISOString(),
        trajectoryMetadata: { parentConversationId: mainOld },
      },
      [mainOld]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 12,
        summary: 'Old Main Conversation ghp_1234567890abcdefghij',
        lastModifiedTime: new Date(now - 30 * 86400000).toISOString(),
      },
    };
    arch.saveCatalogIndex(archiveDir, summaries);

    // Create 2 real archived batches
    const batch1 = arch.archiveConversations({ convDir, archiveDir, summaries, mode: 'subagents', subagentMaxAgeHours: 1, now: now - 120000, checkRunning: () => false });
    assert.equal(batch1.ok, true);
    writeSizedFile(path.join(convDir, `${sub2}.db`), 1 * 1024 * 1024, now - 4 * 3600000);
    const batch2 = arch.archiveConversations({ convDir, archiveDir, summaries, mode: 'subagents', subagentMaxAgeHours: 1, now, checkRunning: () => false });
    assert.equal(batch2.ok, true);

    const daemon = new PrismDaemon({
      rootDir: ROOT,
      storageGuardStatePath: guardStatePath,
      enableStorageGuardTimer: false,
      enableAutoUpdateTimer: false,
      silent: true,
    });
    daemon.telemetrySubsystem._lazyStore = { client: { reader: { summaries } } };
    daemon.ensureLsClient = async () => ({ call: async () => ({ trajectorySummaries: summaries }) });

    // 1) storage-detail returns topConsumers (redacted), walMb, batches, localized detailText, and does NOT clobber storage-health cache
    const detail = await daemon._handleStorageAction('storage-detail', { convDir, archiveDir, lsMemoryMb: 1024, now }, { lang: 'de' });
    assert.equal(detail.ok, true);
    assert.equal(detail.batches.length, 2);
    assert.equal(detail.walMb, 0.3);
    assert.equal(detail.topConsumers[0].id, mainOld);
    assert.equal(detail.topConsumers[0].title.includes('ghp_123456'), false);
    assert.ok(detail.detailText.includes(batch1.batchName) && detail.detailText.includes(batch2.batchName));
    assert.equal(CJK_RE.test(detail.detailText), false, 'German detailText must have 0 CJK leakage');
    assert.equal(daemon.updateStorageSubsystem._storageHealthCache, null, 'storage-detail must not clobber storage-health cache');

    // 2) prepare-archive(old-main) REQUIRES confirm:true and writes isolated archive-old-main.* without clobbering default script
    const defaultPrep = await daemon._handleStorageAction('prepare-archive', { convDir, archiveDir, skipUsageSnapshot: true, now }, { lang: 'en' });
    assert.equal(defaultPrep.ok, true);
    const defaultText = fs.readFileSync(defaultPrep.archiveScriptPath, 'utf8');

    const unconfirmedOld = await daemon._handleStorageAction(
      'prepare-archive',
      { convDir, archiveDir, skipUsageSnapshot: true, now },
      { lang: 'en', mode: 'subagents+old-main', oldMain: true }
    );
    assert.equal(unconfirmedOld.ok, false);
    assert.equal(unconfirmedOld.error, 'confirmation_required');

    const confirmedOld = await daemon._handleStorageAction(
      'prepare-archive',
      { convDir, archiveDir, skipUsageSnapshot: true, now },
      { lang: 'en', mode: 'subagents+old-main', oldMain: true, confirm: true }
    );
    assert.equal(confirmedOld.ok, true);
    assert.equal(confirmedOld.mode, 'subagents+old-main');
    assert.notEqual(confirmedOld.archiveScriptPath, defaultPrep.archiveScriptPath);
    assert.ok(fs.readFileSync(confirmedOld.archiveScriptPath, 'utf8').includes('--include-old-main'));
    assert.equal(fs.readFileSync(defaultPrep.archiveScriptPath, 'utf8'), defaultText, 'Default subagent script must remain untouched');
    assert.equal(CJK_RE.test(confirmedOld.chipText || ''), false, 'EN old-main chipText must have 0 CJK');

    // 3) prepare-restore writes dedicated batch restore script & rejects missing/malicious batch
    const prepRes = await daemon._handleStorageAction(
      'prepare-restore',
      { convDir, archiveDir, now },
      { lang: 'fr', batch: batch1.batchName }
    );
    assert.equal(prepRes.ok, true);
    assert.equal(prepRes.batchName, batch1.batchName);
    assert.ok(path.basename(prepRes.restoreScriptPath).startsWith(`restore-${batch1.batchName}.`));
    assert.ok(fs.readFileSync(prepRes.restoreScriptPath, 'utf8').includes(`--restore ${batch1.batchName} --wait-exit`));
    assert.equal(CJK_RE.test(prepRes.chipText || ''), false, 'FR prepare-restore chipText must have 0 CJK');

    const badPrepRes = await daemon._handleStorageAction('prepare-restore', { convDir, archiveDir, now }, { batchName: '../escape;id' });
    assert.equal(badPrepRes.ok, false);
    assert.equal(badPrepRes.code, 'INVALID_BATCH');

    // 4) restore-archive supports selecting non-latest batch (via batch or batchName), rejects traversal, and preserves _archiveActionInFlight lock
    const badRestore = await daemon.executeRepoAction({
      action: 'restore-archive',
      confirm: true,
      batchName: '../escape',
      _testOverrides: { convDir, archiveDir, checkIdle: async () => ({ idle: true }) },
    });
    assert.equal(badRestore.ok, false);
    assert.equal(badRestore.code, 'INVALID_BATCH');

    let capturedRestorePayload = null;
    const multiRestore = await daemon.executeRepoAction({
      action: 'restore-archive',
      confirm: true,
      batch: batch1.batchName,
      _testOverrides: {
        convDir,
        archiveDir,
        checkIdle: async () => ({ idle: true }),
        detectHost: async () => ({ pid: 9001, exePath: 'C:\\Antigravity\\Antigravity.exe' }),
        spawnHook: (arg) => {
          capturedRestorePayload = arg.payload;
          return { spawned: true, method: 'mock' };
        },
      },
    });
    assert.equal(multiRestore.ok, true);
    assert.equal(multiRestore.batchName, batch1.batchName);
    assert.equal(capturedRestorePayload.batchName, batch1.batchName);

    // 5) REPO_BINDING whitelist passes through lang/mode/oldMain/batch/batchName/confirm/force and strips _testOverrides/forceBusy/convDir/archiveDir
    const capturedCalls = [];
    daemon.executeRepoAction = async (inp) => {
      capturedCalls.push(inp);
      return { ok: true };
    };
    const fakeEntry = {
      mainFrameId: 'frame-main',
      sidebarHostVerified: true,
      contextFrames: new Map([[1, { frameId: 'frame-main', isDefault: true, type: 'default' }]]),
      session: {
        closed: false,
        send: async () => ({ result: { value: null } }),
      },
    };
    await daemon.handleBindingCall(fakeEntry, {
      name: REPO_BINDING,
      executionContextId: 1,
      payload: JSON.stringify({
        id: 42,
        action: 'prepare-archive',
        lang: 'ko',
        mode: 'subagents+old-main',
        oldMain: true,
        batch: batch1.batchName,
        batchName: batch1.batchName,
        confirm: true,
        force: true,
        input: {
          _testOverrides: { convDir: '/etc' },
          forceBusy: true,
          convDir: '/etc',
          archiveDir: '/tmp/evil',
        },
      }),
    });
    assert.equal(capturedCalls.length, 1);
    const forwarded = capturedCalls[0];
    assert.equal(forwarded.action, 'prepare-archive');
    assert.equal(forwarded.lang, 'ko');
    assert.equal(forwarded.mode, 'subagents+old-main');
    assert.equal(forwarded.oldMain, true);
    assert.equal(forwarded.batch, batch1.batchName);
    assert.equal(forwarded.batchName, batch1.batchName);
    assert.equal(forwarded.confirm, true);
    assert.equal(forwarded.force, true);
    assert.equal(forwarded._testOverrides, undefined, 'REPO_BINDING must strip _testOverrides');
    assert.equal(forwarded.forceBusy, undefined, 'REPO_BINDING must strip forceBusy');
    assert.equal(forwarded.convDir, undefined, 'REPO_BINDING must strip untrusted convDir');
    assert.equal(forwarded.archiveDir, undefined, 'REPO_BINDING must strip untrusted archiveDir');

    await daemon.stop(false, { skipAutoArchive: true });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Prism Dock Storage Workbench & Ch9 lean bridge: lazy drawer, archive/restore RPCs, bilingual vi+en 0 CJK leak, 0 B into Ch1 / 0 BOM / 0 CRLF', async () => {
  // 1) Architecture & engineering gates: settings-panel.js stays in Ch9 (0 B into Ch1), pulse-vial-bridge < 36,864 B, 0 BOM / 0 CRLF
  assert.equal(cdp.RUNTIME_PARTS.includes('settings-panel.js'), false, 'settings-panel.js must remain outside Ch1 RUNTIME_PARTS');
  assert.ok(fs.statSync(path.join(ROOT, 'pulse-vial-bridge.js')).size < 36864, 'pulse-vial-bridge.js must stay < 36,864 B');
  for (const rel of [
    'sidecars/daemon/conversation-archive.mjs',
    'sidecars/daemon/main.mjs',
    'settings-panel.js',
    'vendor/prism-dock/dock-tab-system.js',
    'README.md',
    'test/storage-archive-workbench.test.mjs',
  ]) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false, `${rel} must have 0 BOM`);
    assert.equal(buf.includes(0x0d), false, `${rel} must have 0 CRLF`);
  }

  // 2) Prism Dock System tab wires storage workbench RPCs & lazy <details> drawer
  const sysSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-system.js'), 'utf8');
  for (const act of ['storage-health', 'storage-detail', 'archive-and-restart', 'restore-archive', 'prepare-archive', 'prepare-restore', 'open-archive-dir']) {
    assert.ok(sysSrc.includes(act), `dock-tab-system.js must wire ${act}`);
  }

  // 3) Bilingual (vi + en) Prism Dock storage copy has 0 CJK leakage
  const dockVi = require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-vi.js')).packs.vi;
  const dockEn = require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-en.js')).packs.en;
  for (const [lang, dict] of [['vi', dockVi], ['en', dockEn]]) {
    const joined = Object.entries(dict)
      .filter(([k]) => /^(?:sysArch|sysStorage|sysAutoArch|sysGoMem|sysRestore)/i.test(k))
      .map(([, v]) => String(v))
      .join(' ');
    assert.ok(joined.length > 40, `Expected non-empty storage workbench strings for ${lang}`);
    assert.equal(CJK_RE.test(stripAllowedProperNouns(joined)), false, `Dock storage UI (${lang}) leaked CJK: ${joined}`);
  }
});

test('Windows tray graceful quit via loopback CDP Browser.close, Antigravity target verification, timeout fallback, cdpPort sanitization, and dark-mode storage-guard banner contrast', async () => {
  const antigravityTargets = [
    {
      id: 'ag-1',
      type: 'page',
      title: 'agy-prism-studio - Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/ag-1',
    },
  ];
  const makeCdpFetch = (versionPayload = {}, listPayload = antigravityTargets, listOk = true) => async (url) => {
    if (url.endsWith('/json/version')) {
      return {
        ok: true,
        json: async () => ({
          Browser: 'Chrome/132.0.0.0',
          webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/browser/abc-123',
          ...versionPayload,
        }),
      };
    }
    if (url.endsWith('/json/list')) {
      return { ok: listOk, json: async () => listPayload };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  // 1) requestCdpBrowserClose rejects invalid ports & non-loopback / wrong-port / non-browser WS URLs
  for (const badPort of [0, -1, 65536, 99999, '7530a', NaN, null, undefined]) {
    let called = false;
    const ok = await arch.requestCdpBrowserClose(badPort, {
      fetchImpl: async () => { called = true; return { ok: true, json: async () => ({}) }; },
    });
    assert.equal(ok, false);
    assert.equal(called, false, `Invalid port ${String(badPort)} must not issue fetch`);
  }

  for (const evilUrl of [
    'ws://evil.example:7530/devtools/browser/1',
    'wss://127.0.0.1:7530/devtools/browser/1',
    'ws://127.0.0.1:9999/devtools/browser/1',
    'ws://127.0.0.1:7530/devtools/page/1',
    'http://127.0.0.1:7530/devtools/browser/1',
  ]) {
    let wsCreated = false;
    const ok = await arch.requestCdpBrowserClose(7530, {
      fetchImpl: makeCdpFetch({ webSocketDebuggerUrl: evilUrl }),
      WebSocketCtor: class { constructor() { wsCreated = true; } },
    });
    assert.equal(ok, false);
    assert.equal(wsCreated, false, `Untrusted WS URL ${evilUrl} must be rejected before opening socket`);
  }

  // 2) Non-Antigravity /json/list ports (Chrome, Edge, VS Code, generic Electron, empty/error) & mismatched expectedBrowserWsPath MUST be rejected before opening WebSocket
  const foreignListScenarios = [
    {
      label: 'Chrome browser tabs',
      targets: [{ id: 'c1', type: 'page', title: 'Google', url: 'https://www.google.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/c1' }],
    },
    {
      label: 'Edge browser UA',
      version: { Browser: 'Edg/132.0.0.0', 'User-Agent': 'Mozilla/5.0 Edg/132.0.0.0' },
      targets: [{ id: 'e1', type: 'page', title: 'New tab', url: 'edge://newtab/', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/e1' }],
    },
    {
      label: 'VS Code window (not Antigravity)',
      targets: [{ id: 'v1', type: 'page', title: 'my-project - Visual Studio Code', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/v1' }],
    },
    {
      label: 'Generic Electron app',
      targets: [{ id: 'g1', type: 'page', title: 'Discord', url: 'http://localhost:3000/app', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/g1' }],
    },
    {
      label: 'Empty /json/list',
      targets: [],
    },
    {
      label: 'Failed /json/list (HTTP 500)',
      targets: [],
      listOk: false,
    },
  ];
  for (const sc of foreignListScenarios) {
    let wsCreated = false;
    const ok = await arch.requestCdpBrowserClose(7530, {
      fetchImpl: makeCdpFetch(sc.version || {}, sc.targets, sc.listOk !== false),
      WebSocketCtor: class { constructor() { wsCreated = true; } },
    });
    assert.equal(ok, false, `${sc.label} must be rejected without closing`);
    assert.equal(wsCreated, false, `${sc.label} must not open browser WebSocket`);
  }

  {
    let wsCreated = false;
    const mismatchOk = await arch.requestCdpBrowserClose(7530, {
      expectedBrowserWsPath: '/devtools/browser/expected-guid-111',
      fetchImpl: makeCdpFetch({ webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/browser/other-guid-999' }),
      WebSocketCtor: class { constructor() { wsCreated = true; } },
    });
    assert.equal(mismatchOk, false, 'Mismatched DevToolsActivePort browser GUID must be rejected');
    assert.equal(wsCreated, false);
  }

  // 3) Happy path: loopback Browser.close returns true on JSON-RPC ACK or immediate socket close after send (including Swarm OOPIF target match)
  const sentMessages = [];
  class MockAckWs {
    constructor(url) {
      this.url = url;
      this._listeners = new Map();
      queueMicrotask(() => this._emit('open'));
    }
    addEventListener(ev, fn) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, []);
      this._listeners.get(ev).push(fn);
    }
    _emit(ev, arg) {
      for (const fn of this._listeners.get(ev) || []) fn(arg);
    }
    send(payload) {
      sentMessages.push(JSON.parse(payload));
      queueMicrotask(() => this._emit('message', { data: JSON.stringify({ id: 1, result: {} }) }));
    }
    close() {}
  }
  const ackOk = await arch.requestCdpBrowserClose(7530, {
    expectedBrowserWsPath: '/devtools/browser/abc-123',
    fetchImpl: makeCdpFetch({ webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/browser/abc-123' }),
    WebSocketCtor: MockAckWs,
  });
  assert.equal(ackOk, true);
  assert.deepEqual(sentMessages, [{ id: 1, method: 'Browser.close' }]);

  class MockCloseOnQuitWs extends MockAckWs {
    send(payload) {
      sentMessages.push(JSON.parse(payload));
      queueMicrotask(() => this._emit('close'));
    }
  }
  const closeOk = await arch.requestCdpBrowserClose(7530, {
    fetchImpl: makeCdpFetch(
      { webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/browser/abc-456' },
      [{ id: 'sw1', type: 'iframe', title: 'Swarm', url: 'plugin://swarm--swarm_board-1/', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/sw1' }]
    ),
    WebSocketCtor: MockCloseOnQuitWs,
  });
  assert.equal(closeOk, true, 'Socket closing right after Browser.close send must be treated as accepted quit');

  // 4) Timeout without ACK or close MUST return false (fail-closed) on Win32 with ZERO external script/force-kill invocations
  class MockHangingWs extends MockAckWs {
    send(payload) {
      sentMessages.push(JSON.parse(payload));
      // Intentionally neither emits {id:1} message nor closes socket
    }
  }
  let unexpectedExecCalls = 0;
  const quitOnCdpTimeout = await arch.requestGracefulHostQuit(1234, 'C:\\Antigravity\\Antigravity.exe', 'win32', {
    cdpPort: 7530,
    timeoutMs: 200,
    fetchImpl: makeCdpFetch(),
    WebSocketCtor: MockHangingWs,
    execFileSyncFn: () => { unexpectedExecCalls += 1; },
  });
  assert.equal(quitOnCdpTimeout, false, 'CDP Browser.close timeout without ACK must fail closed on win32');
  assert.equal(unexpectedExecCalls, 0, 'Win32 graceful quit must NEVER spawn powershell or taskkill fallback');

  // 5) requestGracefulHostQuit uses CDP Browser.close first and returns clear manual-quit status on Win32 when CDP is unavailable
  const cdpPortsTried = [];
  const quitViaCdp = await arch.requestGracefulHostQuit(1234, 'C:\\Antigravity\\Antigravity.exe', 'win32', {
    cdpPort: 7530,
    requestCdpClose: async (p) => { cdpPortsTried.push(p); return true; },
    execFileSyncFn: () => { unexpectedExecCalls += 1; },
  });
  assert.equal(quitViaCdp, true);
  assert.deepEqual(cdpPortsTried, [7530]);
  assert.equal(unexpectedExecCalls, 0);

  const quitFallback = await arch.requestGracefulHostQuit(1234, 'C:\\Antigravity\\Antigravity.exe', 'win32', {
    cdpPort: 7530,
    requestCdpClose: async (p) => { cdpPortsTried.push(p); return false; },
    execFileSyncFn: () => { unexpectedExecCalls += 1; },
  });
  assert.equal(quitFallback, false, 'When CDP Browser.close fails on win32, requestGracefulHostQuit returns false without spawning PowerShell');
  assert.equal(unexpectedExecCalls, 0);

  const detailedNoCdp = await arch.requestGracefulHostQuit(1234, 'C:\\Antigravity\\Antigravity.exe', 'win32', {
    cdpPort: 0,
    detailed: true,
    execFileSyncFn: () => { unexpectedExecCalls += 1; },
  });
  assert.equal(detailedNoCdp.ok, false);
  assert.equal(detailedNoCdp.manualQuitRequired, true);
  assert.equal(detailedNoCdp.code, 'MANUAL_QUIT_REQUIRED');
  assert.equal(unexpectedExecCalls, 0);

  // 6) spawnDetachedArchiveTask persists valid cdpPort/cdpBrowserWsPath & sanitizes invalid inputs, executeArchiveTaskSequence nudge behavior (Win32 retains CDP, POSIX falls back to OS), and PrismDaemon forwards cdpPort/browserPort
  const tmpRoot = makeTempDir('ag-prism-win-tray-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    let capturedValid = null;
    let capturedInvalid = null;
    arch.spawnDetachedArchiveTask(
      { action: 'archive-and-restart', convDir, archiveDir, cdpPort: 7530, cdpBrowserWsPath: '/devtools/browser/ok-guid', gracefulQuit: true, relaunch: true },
      { spawnHook: (arg) => { capturedValid = arg.payload; return { spawned: true, method: 'mock' }; } }
    );
    arch.spawnDetachedArchiveTask(
      { action: 'archive-and-restart', convDir, archiveDir, cdpPort: 'evil:99999', cdpBrowserWsPath: '/devtools/page/evil\n', gracefulQuit: true, relaunch: true },
      { spawnHook: (arg) => { capturedInvalid = arg.payload; return { spawned: true, method: 'mock' }; } }
    );
    assert.equal(capturedValid.cdpPort, 7530);
    assert.equal(capturedValid.cdpBrowserWsPath, '/devtools/browser/ok-guid');
    assert.equal(capturedInvalid.cdpPort, 0);
    assert.equal(capturedInvalid.cdpBrowserWsPath, '');

    const quitTraceWin = [];
    let checksWin = 0;
    const seqOutWin = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 555, cdpPort: 7530, cdpBrowserWsPath: '/devtools/browser/ok-guid', gracefulQuit: true, relaunch: false, waitExitTimeoutMs: 600, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      {
        platform: 'win32',
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        checkRunning: () => (++checksWin < 8),
        requestGracefulQuit: async (pid, _exe, opts) => { quitTraceWin.push({ pid, cdpPort: opts?.cdpPort, expectedBrowserWsPath: opts?.expectedBrowserWsPath, attempt: opts?.attempt }); return true; },
        archiveFn: () => ({ ok: true, movedCount: 0, movedMb: 0 }),
      }
    );
    assert.equal(seqOutWin.ok, true);
    assert.equal(quitTraceWin[0].cdpPort, 7530);
    assert.equal(quitTraceWin[0].expectedBrowserWsPath, '/devtools/browser/ok-guid');
    assert.equal(quitTraceWin[0].attempt, 1);
    if (quitTraceWin.length > 1) {
      assert.equal(quitTraceWin[1].cdpPort, 7530, 'Win32 nudge retry must keep verified loopback CDP port (zero PowerShell fallback)');
      assert.equal(quitTraceWin[1].expectedBrowserWsPath, '/devtools/browser/ok-guid');
      assert.equal(quitTraceWin[1].attempt, 2);
    }

    const quitTraceMac = [];
    let checksMac = 0;
    const seqOutMac = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 556, cdpPort: 7530, cdpBrowserWsPath: '/devtools/browser/ok-guid', gracefulQuit: true, relaunch: false, waitExitTimeoutMs: 600, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      {
        platform: 'darwin',
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        checkRunning: () => (++checksMac < 8),
        requestGracefulQuit: async (pid, _exe, opts) => { quitTraceMac.push({ pid, cdpPort: opts?.cdpPort, attempt: opts?.attempt }); return true; },
        archiveFn: () => ({ ok: true, movedCount: 0, movedMb: 0 }),
      }
    );
    assert.equal(seqOutMac.ok, true);
    if (quitTraceMac.length > 1) {
      assert.equal(quitTraceMac[1].cdpPort, 0, 'POSIX nudge retry falls back to OS-level graceful quit');
      assert.equal(quitTraceMac[1].attempt, 2);
    }

    // Win32 without CDP port returns clear MANUAL_QUIT_REQUIRED guidance when host does not exit
    const manualQuitRes = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 557, cdpPort: 0, gracefulQuit: true, relaunch: true, waitExitTimeoutMs: 500, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      {
        platform: 'win32',
        sleep: async () => {},
        checkRunning: () => true,
        requestGracefulQuit: async () => false,
        launchHost: async () => { throw new Error('must not relaunch when manual quit is required'); },
      }
    );
    assert.equal(manualQuitRes.ok, false);
    assert.equal(manualQuitRes.code, 'MANUAL_QUIT_REQUIRED');
    assert.equal(manualQuitRes.manualQuitRequired, true);
    assert.equal(manualQuitRes.relaunched, false);

    const daemon = new PrismDaemon({
      rootDir: ROOT,
      storageGuardStatePath: path.join(tmpRoot, 'guard.json'),
      enableStorageGuardTimer: false,
      enableAutoUpdateTimer: false,
      silent: true,
    });
    let daemonPayload = null;
    const schedRes = await daemon.executeRepoAction({
      action: 'archive-and-restart',
      confirm: true,
      _testOverrides: {
        convDir,
        archiveDir,
        cdpPort: 17530,
        skipUsageSnapshot: true,
        checkIdle: async () => ({ idle: true }),
        detectHost: async () => ({ pid: 8888, exePath: 'C:\\Antigravity\\Antigravity.exe' }),
        spawnHook: (arg) => { daemonPayload = arg.payload; return { spawned: true, method: 'mock' }; },
      },
    });
    assert.equal(schedRes.ok, true);
    assert.equal(daemonPayload.cdpPort, 17530);

    // Verify _resolveCdpQuitTarget uses live verified sessionRegistry.browserPort (not undefined cdpPort) when running normally
    daemon.sessionRegistry.browserPort = 27530;
    const resolvedTarget = daemon._resolveCdpQuitTarget(null);
    assert.equal(resolvedTarget.cdpPort, 27530);
    await daemon.stop(false, { skipAutoArchive: true });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 7) storage-guard-ui.mjs light-theme selectors must NOT use html:not(.dark) (which falsely matches dark Antigravity where .dark is on <body>)
  const bannerExpr = buildStorageGuardBannerExpression({ copy: {} });
  assert.equal(bannerExpr.includes('html:not(.dark)'), false, 'storage-guard-ui CSS must never use html:not(.dark)');
  const bannerSrc = fs.readFileSync(path.join(ROOT, 'sidecars', 'daemon', 'storage-guard-ui.mjs'), 'utf8');
  assert.equal(bannerSrc.includes('html:not(.dark)'), false, 'storage-guard-ui.mjs must never use html:not(.dark)');
  assert.ok(bannerSrc.includes('html[data-ag-cs-theme="light"]'), 'light title/button styles must target html[data-ag-cs-theme="light"]');
  assert.ok(bannerSrc.includes('html>body:is(.theme-light,.light-theme,.light)'), 'light styles must support body light-theme classes');
  assert.ok(bannerExpr.includes('html\\u003ebody:is(.theme-light,.light-theme,.light)'), 'serialized banner expression must preserve body light-theme selector with XSS-escaped >');
});

test('Windows AV-clean archive runtime: pure Node detached spawn (node.exe & ELECTRON_RUN_AS_NODE=1), reg.exe launchHostWithCdpFlag, atomic app_storage.json runInBackground suspend/restore with 3x retry & symlink guard, and 0 PowerShell/WMI hygiene', async () => {
  const tmpRoot = makeTempDir('ag-prism-win-nops-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    const fakeNode = path.join(tmpRoot, 'node.exe');
    const fakeElectron = path.join(tmpRoot, 'Antigravity.exe');
    const fakeScript = path.join(tmpRoot, 'conversation-archive.mjs');
    fs.mkdirSync(convDir, { recursive: true });
    fs.writeFileSync(fakeNode, 'stub', 'utf8');
    fs.writeFileSync(fakeElectron, 'stub', 'utf8');
    fs.writeFileSync(fakeScript, '// stub\n', 'utf8');

    // 1) spawnDetachedArchiveTask uses pure Node detached spawn + unref for standalone node.exe
    const spawnCalls = [];
    const makeMockSpawn = (pidStart) => {
      let nextPid = pidStart;
      return (bin, args, opts) => {
        const rec = { bin, args, opts, unrefCalled: false, errorBound: false };
        spawnCalls.push(rec);
        return {
          pid: nextPid++,
          on(ev) {
            if (ev === 'error') rec.errorBound = true;
          },
          unref() {
            rec.unrefCalled = true;
          },
        };
      };
    };

    const standaloneRes = arch.spawnDetachedArchiveTask(
      { action: 'archive-and-restart', convDir, archiveDir, cdpPort: 7530, gracefulQuit: true, relaunch: true },
      {
        platform: 'win32',
        nodeExecPath: fakeNode,
        scriptPath: fakeScript,
        env: { PATH: 'C:\\Windows\\System32', ELECTRON_RUN_AS_NODE: '1' },
        spawnFn: makeMockSpawn(4100),
      }
    );
    assert.equal(standaloneRes.spawned, true);
    assert.equal(standaloneRes.method, 'detached-spawn');
    assert.equal(standaloneRes.useElectronAsNode, false);
    assert.equal(standaloneRes.pid, 4100);
    assert.equal(spawnCalls[0].bin, path.resolve(fakeNode));
    assert.equal(spawnCalls[0].args[0], path.resolve(fakeScript));
    assert.ok(spawnCalls[0].args[1].startsWith('--run-task='));
    assert.equal(spawnCalls[0].opts.detached, true);
    assert.equal(spawnCalls[0].opts.windowsHide, true);
    assert.equal(spawnCalls[0].opts.stdio, 'ignore');
    assert.equal(spawnCalls[0].opts.cwd, os.tmpdir());
    assert.equal(spawnCalls[0].opts.env.ELECTRON_RUN_AS_NODE, undefined, 'Standalone node.exe must strip ELECTRON_RUN_AS_NODE');
    assert.equal(spawnCalls[0].unrefCalled, true);

    // 2) spawnDetachedArchiveTask falls back cleanly to Antigravity.exe + ELECTRON_RUN_AS_NODE=1 when no standalone node exists
    const electronRes = arch.spawnDetachedArchiveTask(
      { action: 'archive-and-restart', convDir, archiveDir, gracefulQuit: true, relaunch: true },
      {
        platform: 'win32',
        nodeExecPath: fakeElectron,
        scriptPath: fakeScript,
        whichSync: () => '',
        existsSync: (p) => path.resolve(p) === path.resolve(fakeElectron),
        env: { PATH: 'C:\\Windows\\System32' },
        spawnFn: makeMockSpawn(4200),
      }
    );
    assert.equal(electronRes.spawned, true);
    assert.equal(electronRes.method, 'detached-spawn');
    assert.equal(electronRes.useElectronAsNode, true);
    assert.equal(spawnCalls[1].bin, path.resolve(fakeElectron));
    assert.equal(spawnCalls[1].opts.detached, true);
    assert.equal(spawnCalls[1].opts.windowsHide, true);
    assert.equal(spawnCalls[1].opts.stdio, 'ignore');
    assert.equal(spawnCalls[1].opts.cwd, os.tmpdir());
    assert.equal(spawnCalls[1].opts.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(spawnCalls[1].unrefCalled, true);

    // 3) launchHostWithCdpFlag (win32) queries GOMEMLIMIT via reg.exe and spawns exe directly via Node spawn + unref
    const regQueries = [];
    const hostSpawns = [];
    const launchedWithGoMem = arch.launchHostWithCdpFlag(fakeElectron, 'win32', {
      env: { PATH: 'C:\\Windows\\System32', ELECTRON_RUN_AS_NODE: '1' },
      existsSync: () => true,
      execFileSyncFn: (bin, args, opts) => {
        regQueries.push({ bin, args, opts });
        return '\r\nHKEY_CURRENT_USER\\Environment\r\n    GOMEMLIMIT    REG_SZ    3GiB\r\n';
      },
      spawnFn: (bin, args, opts) => {
        const rec = { bin, args, opts, unrefCalled: false };
        hostSpawns.push(rec);
        return { pid: 5100, on() {}, unref() { rec.unrefCalled = true; } };
      },
    });
    assert.equal(launchedWithGoMem, true);
    assert.equal(regQueries[0].bin, 'reg.exe');
    assert.deepEqual(regQueries[0].args, ['query', 'HKCU\\Environment', '/v', 'GOMEMLIMIT']);
    assert.equal(hostSpawns[0].bin, fakeElectron);
    assert.deepEqual(hostSpawns[0].args, ['--remote-debugging-port=0']);
    assert.equal(hostSpawns[0].opts.detached, true);
    assert.equal(hostSpawns[0].opts.windowsHide, false);
    assert.equal(hostSpawns[0].opts.stdio, 'ignore');
    assert.equal(hostSpawns[0].opts.env.GOMEMLIMIT, '3GiB');
    assert.equal(hostSpawns[0].opts.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(hostSpawns[0].unrefCalled, true);

    // When reg.exe reports GOMEMLIMIT absent, inherited GOMEMLIMIT is stripped cleanly
    const launchedCleared = arch.launchHostWithCdpFlag(fakeElectron, 'win32', {
      env: { PATH: 'C:\\Windows\\System32', GOMEMLIMIT: '2GiB' },
      existsSync: () => true,
      execFileSyncFn: () => {
        const err = new Error('ERROR: The system was unable to find the specified registry key or value.');
        err.status = 1;
        throw err;
      },
      spawnFn: (bin, args, opts) => {
        hostSpawns.push({ bin, args, opts });
        return { pid: 5101, on() {}, unref() {} };
      },
    });
    assert.equal(launchedCleared, true);
    assert.equal(hostSpawns[1].opts.env.GOMEMLIMIT, undefined, 'Cleared HKCU GOMEMLIMIT must remove stale inherited env value');

    // 4) suspendWindowsRunInBackgroundForQuit: atomic suspend -> lossless re-read restore with 3x retry + symlink rejection
    const appStorageFile = path.join(tmpRoot, 'app_storage.json');
    fs.writeFileSync(
      appStorageFile,
      JSON.stringify({ runInBackground: 'true', keepComputerAwake: 'true', auxPaneWidth: '30' }, null, 2) + '\n',
      'utf8'
    );
    const guard = arch.suspendWindowsRunInBackgroundForQuit(appStorageFile, { platform: 'win32' });
    assert.equal(guard.suspended, true);
    const midState = JSON.parse(fs.readFileSync(appStorageFile, 'utf8'));
    assert.equal(midState.runInBackground, 'false');
    assert.equal(midState.keepComputerAwake, 'true');
    assert.equal(fs.readdirSync(tmpRoot).some((f) => f.includes('.tmp.')), false, 'Atomic write must leave 0 temp files');

    // Simulate Antigravity persisting updated layout fields right as it exits
    fs.writeFileSync(
      appStorageFile,
      JSON.stringify({ runInBackground: 'false', keepComputerAwake: 'true', auxPaneWidth: '42.5', lastTab: 'chat-9' }, null, 2) + '\n',
      'utf8'
    );
    let writeAttempts = 0;
    const retryGuard = arch.suspendWindowsRunInBackgroundForQuit(appStorageFile, { platform: 'win32' });
    assert.equal(retryGuard.suspended, false, 'Already "false" must not rewrite');
    const restoredOk = await guard.restore({ retries: 3, retryDelayMs: 0, sleepFn: async () => {} });
    assert.equal(restoredOk, true);
    const afterRestore = JSON.parse(fs.readFileSync(appStorageFile, 'utf8'));
    assert.equal(afterRestore.runInBackground, 'true', 'Restore must restore runInBackground="true"');
    assert.equal(afterRestore.auxPaneWidth, '42.5', 'Restore must re-read disk and preserve host-written fields');
    assert.equal(afterRestore.lastTab, 'chat-9');

    // Verify 3-attempt retry when first 2 restore writes throw EBUSY
    const retryStorageFile = path.join(tmpRoot, 'app_storage_retry.json');
    fs.writeFileSync(retryStorageFile, JSON.stringify({ runInBackground: 'true', keep: '1' }) + '\n', 'utf8');
    let restoreSleepCount = 0;
    const busyGuard = arch.suspendWindowsRunInBackgroundForQuit(retryStorageFile, {
      platform: 'win32',
      writeAtomicFn: (fp, txt) => {
        writeAttempts += 1;
        // 1st call is suspend; 2nd & 3rd calls (restore attempts 1 & 2) simulate transient EBUSY; 4th call succeeds
        if (writeAttempts === 2 || writeAttempts === 3) {
          const e = new Error('EBUSY: resource busy or locked');
          e.code = 'EBUSY';
          throw e;
        }
        fs.writeFileSync(fp, txt, 'utf8');
      },
    });
    assert.equal(busyGuard.suspended, true);
    const busyRestored = await busyGuard.restore({
      retries: 3,
      retryDelayMs: 10,
      sleepFn: async () => { restoreSleepCount += 1; },
    });
    assert.equal(busyRestored, true, '3rd retry attempt must succeed after 2 transient EBUSY failures');
    assert.equal(restoreSleepCount, 2);
    assert.equal(JSON.parse(fs.readFileSync(retryStorageFile, 'utf8')).runInBackground, 'true');

    // Symlink target must be rejected fail-closed without touching victim file
    const outsideDir = path.join(tmpRoot, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    const victimStorage = path.join(outsideDir, 'victim_storage.json');
    fs.writeFileSync(victimStorage, JSON.stringify({ runInBackground: 'true', secret: 'keep' }) + '\n', 'utf8');
    const linkedStorage = path.join(tmpRoot, 'linked_app_storage.json');
    let linkOk = false;
    try {
      fs.symlinkSync(victimStorage, linkedStorage, 'file');
      linkOk = true;
    } catch {}
    if (linkOk) {
      const symRes = arch.suspendWindowsRunInBackgroundForQuit(linkedStorage, { platform: 'win32' });
      assert.equal(symRes.suspended, false, 'Symlink app_storage.json must be rejected');
      assert.equal(JSON.parse(fs.readFileSync(victimStorage, 'utf8')).runInBackground, 'true');
    }

    // 5) executeArchiveTaskSequence integrates runInBackground suspend -> restore BEFORE relaunch, and ALSO restores on timeout
    const seqStorage = path.join(tmpRoot, 'seq_app_storage.json');
    fs.writeFileSync(seqStorage, JSON.stringify({ runInBackground: 'true', theme: 'obsidian' }) + '\n', 'utf8');
    let observedDuringQuit = '';
    let observedBeforeLaunch = '';
    let runningSeq = true;
    const seqWithStorage = await arch.executeArchiveTaskSequence(
      {
        action: 'archive-and-restart',
        convDir,
        archiveDir,
        appStoragePath: seqStorage,
        cdpPort: 7530,
        gracefulQuit: true,
        relaunch: true,
        settleMs: 0,
        recheckGapMs: 0,
        relaunchDelayMs: 0,
      },
      {
        platform: 'win32',
        sleep: async () => {},
        checkRunning: () => runningSeq,
        requestGracefulQuit: async () => {
          observedDuringQuit = JSON.parse(fs.readFileSync(seqStorage, 'utf8')).runInBackground;
          // Simulate host updating a key before exiting
          const cur = JSON.parse(fs.readFileSync(seqStorage, 'utf8'));
          cur.savedOnQuit = 'yes';
          fs.writeFileSync(seqStorage, JSON.stringify(cur) + '\n', 'utf8');
          runningSeq = false;
          return true;
        },
        archiveFn: () => ({ ok: true, movedCount: 0, movedMb: 0 }),
        launchHost: async () => {
          observedBeforeLaunch = JSON.parse(fs.readFileSync(seqStorage, 'utf8')).runInBackground;
          return true;
        },
      }
    );
    assert.equal(seqWithStorage.ok, true);
    assert.equal(observedDuringQuit, 'false', 'runInBackground must be suspended to "false" before graceful quit');
    assert.equal(observedBeforeLaunch, 'true', 'runInBackground must be restored to "true" BEFORE relaunching host');
    const finalSeqStorage = JSON.parse(fs.readFileSync(seqStorage, 'utf8'));
    assert.equal(finalSeqStorage.runInBackground, 'true');
    assert.equal(finalSeqStorage.savedOnQuit, 'yes');

    // Timeout path must also restore runInBackground="true" in finally
    const timeoutStorage = path.join(tmpRoot, 'timeout_app_storage.json');
    fs.writeFileSync(timeoutStorage, JSON.stringify({ runInBackground: 'true' }) + '\n', 'utf8');
    const timeoutWithStorage = await arch.executeArchiveTaskSequence(
      {
        action: 'archive-and-restart',
        convDir,
        archiveDir,
        appStoragePath: timeoutStorage,
        cdpPort: 7530,
        gracefulQuit: true,
        relaunch: false,
        waitExitTimeoutMs: 500,
        pollMs: 50,
        settleMs: 0,
        recheckGapMs: 0,
      },
      {
        platform: 'win32',
        sleep: async () => {},
        checkRunning: () => true,
        requestGracefulQuit: async () => true,
      }
    );
    assert.equal(timeoutWithStorage.ok, false);
    assert.equal(timeoutWithStorage.code, 'HOST_EXIT_TIMEOUT');
    assert.equal(JSON.parse(fs.readFileSync(timeoutStorage, 'utf8')).runInBackground, 'true', 'Timeout path must still restore runInBackground="true"');

    // 6) Verify zero BOM, zero CRLF, and zero forbidden AV/host patterns in both modified daemon modules
    const forbiddenRes = [
      /-EncodedCommand/i,
      /-WindowStyle\s+Hidden/i,
      /\bWin32_Process\b/i,
      /\bInvoke-CimMethod\b/i,
      /\bGet-CimInstance\b/i,
      /\bwmic\b/i,
      /\bpowershell(?:\.exe)?\b/i,
      /\btaskkill\b/i,
      /\bStop-Process\b/i,
      /\bSIGKILL\b/i,
      /\bTerminateProcess\b/i,
      /\bOpenProcess\b/i,
      /app\.asar/i,
      /(?:fetchTimer|timer)\.unref\s*\(/i,
    ];
    for (const rel of ['sidecars/daemon/conversation-archive.mjs', 'sidecars/daemon/gomemlimit-service.mjs']) {
      const buf = fs.readFileSync(path.join(ROOT, rel));
      assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false, `${rel} must have 0 BOM`);
      assert.equal(buf.includes(0x0d), false, `${rel} must have 0 CRLF`);
      const txt = buf.toString('utf8');
      for (const re of forbiddenRes) {
        assert.equal(re.test(txt), false, `${rel} must not contain forbidden pattern ${re}`);
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('PR #206: isWindowsHostSidecarJobObject uses path.win32.basename cross-platform and archive/restore propagate watcherRequired with 9-locale copy', async () => {
  const { isWindowsHostSidecarJobObject, scheduleOfflineArchiveTask, handleStorageAction } = await import(
    '../src/daemon/storage-guard-actions.mjs'
  );
  const { handleRestoreArchiveAction } = await import('../src/daemon/storage-guard-coordinator.mjs');
  const storageMsgs = require(path.join(ROOT, 'src/utils/service-messages-storage.cjs'));

  // Cross-platform Windows execPath basename recognition (works on POSIX & Windows)
  assert.equal(
    isWindowsHostSidecarJobObject({
      platform: 'win32',
      execPath: 'C:\\Users\\test\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe',
      execArgv: [],
    }),
    true
  );
  assert.equal(
    isWindowsHostSidecarJobObject({
      platform: 'win32',
      execPath: 'D:\\Apps\\agy.exe',
      execArgv: [],
    }),
    true
  );
  assert.equal(
    isWindowsHostSidecarJobObject({
      platform: 'win32',
      execPath: 'C:\\Program Files\\nodejs\\node.exe',
      execArgv: ['--import=file:///C:/Users/test/.gemini/antigravity/lib/node_modules/sidecar_sdk/register_loader.js'],
    }),
    true
  );
  assert.equal(
    isWindowsHostSidecarJobObject({
      platform: 'win32',
      execPath: 'C:\\Program Files\\nodejs\\node.exe',
      execArgv: [],
    }),
    false
  );
  assert.equal(
    isWindowsHostSidecarJobObject({
      platform: 'darwin',
      execPath: '/Applications/Antigravity.app/Contents/MacOS/Antigravity',
      execArgv: ['--import=sidecar_sdk/register_loader.js'],
    }),
    false
  );

  const tmpRoot = makeTempDir('prism-win32-watcher-required-');
  const convDir = path.join(tmpRoot, 'conversations');
  const archiveDir = path.join(tmpRoot, 'conversations_archive');
  const batchDir = path.join(archiveDir, 'batch-2026-11-29T00-00-00-abcd1234');
  fs.mkdirSync(convDir, { recursive: true });
  fs.mkdirSync(batchDir, { recursive: true });
  fs.writeFileSync(
    path.join(batchDir, 'manifest.json'),
    JSON.stringify({ schema: 1, batchName: 'batch-2026-11-29T00-00-00-abcd1234', moved: [] }),
    'utf8'
  );

  try {
    let spawnCalled = 0;
    const fakeArch = {
      ...arch,
      spawnDetachedArchiveTask: () => {
        spawnCalled += 1;
        return { spawned: true, method: 'detached-spawn' };
      },
    };
    for (const loc of ['vi', 'en']) {
      const res = scheduleOfflineArchiveTask(
        { rootDir: ROOT },
        fakeArch,
        { action: 'archive-and-restart', convDir, archiveDir, gracefulQuit: true, relaunch: true, lang: loc },
        { platform: 'win32', watcherAlive: false, inHostJobObject: true }
      );
      assert.equal(res.spawned, false);
      assert.equal(res.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
      assert.equal(res.method, 'watcher-required');
      assert.equal(res.watcherRequired, true);
      assert.equal(res.error, storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', loc));
    }
    assert.notEqual(
      storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', 'vi'),
      storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', 'en'),
      'watcherRequiredWin32Sidecar must have distinct vi and en messages'
    );
    assert.equal(spawnCalled, 0, 'Must not spawn doomed worker inside non-breakaway Windows Job Object');

    const resWatcher = scheduleOfflineArchiveTask(
      { rootDir: ROOT },
      fakeArch,
      { action: 'archive-and-restart', convDir, archiveDir, gracefulQuit: true, relaunch: true },
      { platform: 'win32', watcherAlive: true, inHostJobObject: true }
    );
    assert.equal(resWatcher.spawned, true);
    assert.equal(resWatcher.method, 'watcher-handoff');
    arch.clearPendingArchiveTask(archiveDir);
    arch.clearActiveArchiveTask(archiveDir);

    // Coordinator & action propagation of watcherRequired
    const fakeUpd = {
      rootDir: ROOT,
      getCdp: () => ({ readConfig: () => ({ language: 'vi' }) }),
      getBrowserPort: () => 0,
      getOverridePort: () => 0,
      getPortFile: () => '',
      invalidateStorageHealthCache: () => {},
      telemetry: { flushUsageDiskCache: () => {} },
      _storageGuardStateFile: path.join(tmpRoot, 'sg-state.json'),
    };
    const restoreRes = await handleRestoreArchiveAction(
      fakeUpd,
      { confirm: true, batchName: 'latest', lang: 'en' },
      {
        convDir,
        archiveDir,
        forceBusy: true,
        platform: 'win32',
        watcherAlive: false,
        execPath: 'C:\\Users\\test\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe',
        execArgv: [],
        detectHost: async () => ({ pid: 0, exePath: '' }),
      }
    );
    assert.equal(restoreRes.ok, false);
    assert.equal(restoreRes.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.equal(restoreRes.watcherRequired, true);
    assert.equal(restoreRes.method, 'watcher-required');
    assert.equal(restoreRes.error, storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', 'en'));

    const archiveActionRes = await handleStorageAction(
      fakeUpd,
      'archive-and-restart',
      {
        convDir,
        archiveDir,
        forceBusy: true,
        skipUsageSnapshot: true,
        summaries: new Map(),
        lsMemoryMb: 0,
        platform: 'win32',
        watcherAlive: false,
        execPath: 'C:\\Users\\test\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe',
        execArgv: [],
        detectHost: async () => ({ pid: 0, exePath: '' }),
      },
      { confirm: true, lang: 'vi' }
    );
    assert.equal(archiveActionRes.ok, false);
    assert.equal(archiveActionRes.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.equal(archiveActionRes.watcherRequired, true);
    assert.equal(archiveActionRes.method, 'watcher-required');
    assert.equal(archiveActionRes.error, storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', 'vi'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('N4 archive lock prevents Windows PID-reuse permanent deadlock via TTL and process image verification', async () => {
  const { handleStorageAction } = await import('../src/daemon/storage-guard-actions.mjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-n4-lock-'));
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });

    // 1) isArchiveOwnerProcessAlive verifies Windows image name (node/antigravity/agy vs NVIDIA Overlay.exe)
    assert.equal(
      arch.isArchiveOwnerProcessAlive(4321, {
        platform: 'win32',
        isPidAliveFn: () => true,
        queryImageNameFn: () => 'node.exe',
      }),
      true
    );
    assert.equal(
      arch.isArchiveOwnerProcessAlive(4321, {
        platform: 'win32',
        isPidAliveFn: () => true,
        queryImageNameFn: () => 'Antigravity.exe',
      }),
      true
    );
    assert.equal(
      arch.isArchiveOwnerProcessAlive(4321, {
        platform: 'win32',
        isPidAliveFn: () => true,
        queryImageNameFn: () => 'NVIDIA Overlay.exe',
      }),
      false
    );

    // 2) inspectActiveArchiveTask cleans up .archive-task-active.json when Windows PID was reused by NVIDIA Overlay.exe
    const activePath = path.join(archiveDir, '.archive-task-active.json');
    arch.writeActiveArchiveTask(archiveDir, { action: 'archive-and-restart', pid: 4321 });
    assert.equal(fs.existsSync(activePath), true);
    const reusedRes = arch.inspectActiveArchiveTask(archiveDir, {
      platform: 'win32',
      isPidAliveFn: () => true,
      queryImageNameFn: () => 'NVIDIA Overlay.exe',
    });
    assert.equal(reusedRes.active, false);
    assert.equal(reusedRes.reason, 'pid_dead_or_reused');
    assert.equal(reusedRes.cleaned, true);
    assert.equal(fs.existsSync(activePath), false);

    // 3) inspectActiveArchiveTask expires .archive-task-active.json past TTL (even if node.exe PID is alive)
    arch.writeActiveArchiveTask(archiveDir, { action: 'archive-and-restart', pid: 4321 });
    const rawActive = JSON.parse(fs.readFileSync(activePath, 'utf8'));
    rawActive.startedAt = new Date(Date.now() - arch.ARCHIVE_LOCK_TTL_MS - 5000).toISOString();
    fs.writeFileSync(activePath, JSON.stringify(rawActive), 'utf8');
    const expiredRes = arch.inspectActiveArchiveTask(archiveDir, {
      platform: 'win32',
      isPidAliveFn: () => true,
      queryImageNameFn: () => 'node.exe',
    });
    assert.equal(expiredRes.active, false);
    assert.equal(expiredRes.reason, 'ttl_expired');
    assert.equal(expiredRes.cleaned, true);
    assert.equal(fs.existsSync(activePath), false);

    // 4) Stale .archive.lock held by a reused Windows PID is automatically cleared so archiveConversations does not deadlock
    const subId = '11111111-2222-4333-8444-555555555555';
    const subDbPath = path.join(convDir, `${subId}.db`);
    fs.writeFileSync(subDbPath, 'sqlite-mock', 'utf8');
    const oldDate = new Date(Date.now() - 5 * 3600 * 1000);
    fs.utimesSync(subDbPath, oldDate, oldDate);
    arch.saveCatalogIndex(archiveDir, {
      [subId]: {
        stepCount: 1,
        lastModifiedTime: oldDate.toISOString(),
        subagent: true,
        parentId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      },
    });
    const dotLockPath = path.join(archiveDir, '.archive.lock');
    fs.writeFileSync(dotLockPath, JSON.stringify({ pid: 9876, startedAt: new Date().toISOString() }), 'utf8');
    const archiveRes = arch.archiveConversations({
      convDir,
      archiveDir,
      mode: 'subagents',
      subagentMaxAgeHours: 2,
      checkRunning: () => false,
      lockOpts: {
        platform: 'win32',
        isPidAliveFn: () => true,
        queryImageNameFn: () => 'NVIDIA Overlay.exe',
      },
    });
    assert.equal(archiveRes.ok, true);
    assert.equal(archiveRes.movedCount, 1);
    assert.equal(fs.existsSync(dotLockPath), false);

    // 5) handleStorageAction clears PID-reused .archive-task-active.json instead of returning ARCHIVE_IN_PROGRESS,
    //    while still blocking genuinely live node.exe archive task
    const fakeUpd = {
      rootDir: ROOT,
      _storageGuardStateFile: path.join(tmpRoot, 'guard.json'),
      _archiveActionInFlight: false,
      _archiveScheduledAt: 0,
      getCdp: () => ({ readConfig: () => ({}) }),
      getSessions: () => new Map(),
      telemetry: {
        getWarmReaderSummaries: () => ({}),
        getDiscoveredSubagents: () => new Map(),
        getStoreSessions: () => new Map(),
        flushUsageDiskCache: () => {},
      },
      invalidateStorageHealthCache: () => {},
    };
    arch.writeActiveArchiveTask(archiveDir, { action: 'archive-and-restart', pid: 4321 });
    const unblockedRes = await handleStorageAction(
      fakeUpd,
      'archive-and-restart',
      {
        convDir,
        archiveDir,
        forceBusy: true,
        skipUsageSnapshot: true,
        summaries: new Map(),
        lsMemoryMb: 0,
        activeLockCheckOpts: {
          platform: 'win32',
          isPidAliveFn: () => true,
          queryImageNameFn: () => 'NVIDIA Overlay.exe',
        },
        detectHost: async () => ({ pid: 0, exePath: '' }),
        spawnHook: () => ({ spawned: true, method: 'mock-spawn' }),
      },
      { confirm: true, lang: 'en' }
    );
    assert.equal(unblockedRes.ok, true);
    assert.equal(fs.existsSync(activePath), false);

    arch.writeActiveArchiveTask(archiveDir, { action: 'archive-and-restart', pid: 4321 });
    const blockedRes = await handleStorageAction(
      fakeUpd,
      'archive-and-restart',
      {
        convDir,
        archiveDir,
        activeLockCheckOpts: {
          platform: 'win32',
          isPidAliveFn: () => true,
          queryImageNameFn: () => 'node.exe',
        },
      },
      { confirm: true, lang: 'en' }
    );
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.code, 'ARCHIVE_IN_PROGRESS');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Phase 4 Wave 1.2: AG_PRISM_STANDALONE_DAEMON=1 avoids Job Object false positive, .watcher-state.json discovers custom pidFile, and Job Object mode prepares offline archive script cleanly', async () => {
  const {
    isWindowsHostSidecarJobObject,
    resolveWatcherPidFilePath,
    isLocalWatcherAlive,
    handleStorageAction,
  } = await import('../src/daemon/storage-guard-actions.mjs');
  const storageMsgs = require('../src/utils/service-messages-storage.cjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-p4-sg-'));
  try {
    // 1) AG_PRISM_STANDALONE_DAEMON=1 clears false positive for Antigravity.exe without sidecar_sdk
    const agExe = 'C:\\Users\\test\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe';
    assert.equal(
      isWindowsHostSidecarJobObject({ platform: 'win32', execPath: agExe, execArgv: [], env: { AG_PRISM_STANDALONE_DAEMON: '1' } }),
      false,
      'Standalone daemon spawned with AG_PRISM_STANDALONE_DAEMON=1 must NOT be flagged as host Job Object'
    );
    assert.equal(
      isWindowsHostSidecarJobObject({ platform: 'win32', execPath: agExe, execArgv: ['--import=file:///sidecar_sdk/register_loader.js'], env: { AG_PRISM_STANDALONE_DAEMON: '1' } }),
      true,
      'True host sidecar_sdk process must remain detected as host Job Object'
    );

    // 2) .watcher-state.json custom pidFile discovery & UNC rejection
    const pluginDir = path.join(tmpRoot, 'plugin');
    const customDir = path.join(tmpRoot, 'custom-watcher');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(customDir, { recursive: true });
    const customPidFile = path.join(customDir, '.watch.pid');
    fs.writeFileSync(customPidFile, '98765\n', 'utf8');
    fs.writeFileSync(path.join(pluginDir, '.watcher-state.json'), JSON.stringify({ pidFile: customPidFile, installDir: customDir }), 'utf8');
    assert.equal(resolveWatcherPidFilePath({ platform: 'win32', pluginDir }), path.resolve(customPidFile));
    assert.equal(
      isLocalWatcherAlive({ platform: 'win32', pluginDir, killFn: (pid, sig) => { assert.equal(pid, 98765); assert.equal(sig, 0); } }),
      true
    );
    fs.writeFileSync(path.join(pluginDir, '.watcher-state.json'), JSON.stringify({ pidFile: '\\\\evil-server\\share\\.watch.pid' }), 'utf8');
    assert.notEqual(resolveWatcherPidFilePath({ platform: 'win32', pluginDir, env: { LOCALAPPDATA: customDir } }), '\\\\evil-server\\share\\.watch.pid');

    // 3) Graceful fallback inside host Job Object without Watcher: auto-generates offline archive helper + friendly jargon-free copy
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    const fakeUpd = {
      rootDir: ROOT,
      getCdp: () => ({ readConfig: () => ({ language: 'vi' }) }),
      getBrowserPort: () => 0,
      getOverridePort: () => 0,
      getPortFile: () => '',
      invalidateStorageHealthCache: () => {},
      telemetry: { flushUsageDiskCache: () => {} },
      _storageGuardStateFile: path.join(tmpRoot, 'sg-state.json'),
    };
    const res = await handleStorageAction(
      fakeUpd,
      'archive-and-restart',
      {
        convDir,
        archiveDir,
        forceBusy: true,
        skipUsageSnapshot: true,
        summaries: new Map(),
        lsMemoryMb: 0,
        platform: 'win32',
        watcherAlive: false,
        inHostJobObject: true,
        detectHost: async () => ({ pid: 0, exePath: '' }),
      },
      { confirm: true, lang: 'vi' }
    );
    assert.equal(res.ok, false);
    assert.equal(res.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.equal(res.fallbackPrepared, true, 'Must auto-prepare offline archive script on Job Object fallback');
    assert.ok(typeof res.archiveScriptPath === 'string' && fs.existsSync(res.archiveScriptPath), 'Prepared offline archive script must exist on disk');
    assert.equal(res.clipPath, res.archiveScriptPath);
    for (const loc of ['en', 'vi']) {
      const msg = storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', loc);
      assert.equal(/Job Object/i.test(msg), false, `User-facing message (${loc}) must avoid raw Job Object jargon`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Storage Guard sibling-host pre-flight, blocker diagnostics, safe timeout relaunch & banner failure notice', async () => {
  const { handleStorageAction } = await import('../src/daemon/storage-guard-actions.mjs');
  const { handleRestoreArchiveAction, checkStorageGuardAndNotify } = await import('../src/daemon/storage-guard-coordinator.mjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-sg-sibling-'));
  try {
    // 1) Windows & macOS process parsers detect Antigravity IDE as a shared-DB blocker
    const winCsv = [
      '"explorer.exe","1000","Console","1","20,000 K"',
      '"Antigravity IDE.exe","15796","Console","1","180,000 K"',
    ].join('\r\n');
    const winDet = arch.parseWindowsTasklistCsvDetailed(winCsv, { selfPid: 99999 });
    assert.equal(winDet.running, true);
    assert.deepEqual(winDet.blockers.map((b) => b.imageName), ['Antigravity IDE.exe']);

    const macPs = [
      '  100 /sbin/launchd',
      ' 4200 /Applications/Antigravity IDE.app/Contents/MacOS/Antigravity IDE',
    ].join('\n');
    assert.equal(arch.parsePosixProcessList(macPs, { selfPid: 99999, selfPpid: 1 }), true);

    // 2) inspectExternalSiblingHosts catches Antigravity IDE + shared agy, ignores Desktop & isolated agy acp
    const winMixedCsv = [
      '"Antigravity.exe","2000","Console","1","200,000 K"',
      '"Antigravity IDE.exe","15796","Console","1","180,000 K"',
      '"agy.exe","25216","Console","1","480,000 K"',
      '"agy.exe","25217","Console","1","90,000 K"',
    ].join('\r\n');
    const winSib = arch.inspectExternalSiblingHosts({
      platform: 'win32',
      execFileSyncFn: () => winMixedCsv,
      defaultGeminiDir: 'C:\\Users\\demo\\.gemini',
      queryCommandLines: () => new Map([
        [25216, '"C:\\Users\\demo\\.gemini\\bin\\agy.exe" --hub --app_data_dir=antigravity'],
        [25217, '"C:\\Users\\demo\\.gemini\\bin\\agy.exe" acp --gemini-dir=C:\\tmp\\isolated-gemini'],
      ]),
    });
    assert.equal(winSib.blocked, true);
    assert.deepEqual(winSib.names, ['Antigravity IDE.exe', 'agy.exe']);
    assert.equal(winSib.blockers.some((b) => b.pid === 25217), false, 'Isolated agy acp must not block');
    assert.equal(winSib.blockers.some((b) => b.pid === 2000), false, 'Desktop Antigravity.exe itself is not a sibling');

    const macMixedPs = [
      '  500 /Applications/Antigravity.app/Contents/MacOS/Antigravity',
      '  501 /Applications/Antigravity IDE.app/Contents/MacOS/Antigravity IDE',
      '  502 /usr/local/bin/agy --hub --app_data_dir=antigravity',
      '  503 /usr/local/bin/agy acp --gemini-dir=/tmp/isolated-gemini',
    ].join('\n');
    const macSib = arch.inspectExternalSiblingHosts({
      platform: 'darwin',
      execFileSyncFn: () => macMixedPs,
      defaultGeminiDir: '/Users/demo/.gemini',
    });
    assert.equal(macSib.blocked, true);
    assert.deepEqual(macSib.names, ['Antigravity IDE', 'agy']);
    assert.equal(macSib.blockers.some((b) => b.pid === 503), false);

    // 3) archive-and-restart & restore-archive refuse immediately on sibling host with clear error + offline helper
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    const fakeUpd = {
      rootDir: ROOT,
      getCdp: () => ({ readConfig: () => ({ language: 'vi' }) }),
      getBrowserPort: () => 0,
      getOverridePort: () => 0,
      getPortFile: () => '',
      invalidateStorageHealthCache: () => {},
      telemetry: { flushUsageDiskCache: () => {} },
      _storageGuardStateFile: path.join(tmpRoot, 'sg-state.json'),
    };
    const sibBlockedRes = await handleStorageAction(
      fakeUpd,
      'archive-and-restart',
      {
        convDir,
        archiveDir,
        forceBusy: true,
        skipUsageSnapshot: true,
        summaries: new Map(),
        lsMemoryMb: 0,
        inspectExternalSiblingHosts: () => ({ blocked: true, names: ['Antigravity IDE.exe', 'agy.exe'], blockers: [] }),
      },
      { confirm: true, lang: 'vi' }
    );
    assert.equal(sibBlockedRes.ok, false);
    assert.equal(sibBlockedRes.code, 'EXTERNAL_HOST_RUNNING');
    assert.deepEqual(sibBlockedRes.blockers, ['Antigravity IDE.exe', 'agy.exe']);
    assert.match(sibBlockedRes.error, /Antigravity IDE\.exe, agy\.exe/);
    assert.equal(sibBlockedRes.fallbackPrepared, true);
    assert.ok(fs.existsSync(sibBlockedRes.archiveScriptPath));

    const restoreBlockedRes = await handleRestoreArchiveAction(
      fakeUpd,
      { confirm: true, lang: 'en' },
      {
        convDir,
        archiveDir,
        forceBusy: true,
        inspectExternalSiblingHosts: () => ({ blocked: true, names: ['Antigravity IDE.exe'], blockers: [] }),
      }
    );
    assert.equal(restoreBlockedRes.ok, false);
    assert.equal(restoreBlockedRes.code, 'EXTERNAL_HOST_RUNNING');
    assert.match(restoreBlockedRes.error, /Antigravity IDE\.exe/);

    // 4) executeArchiveTaskSequence on HOST_EXIT_TIMEOUT: reports blockers + safely relaunches ONLY when only sibling blockers remain
    let relaunchedArgs = null;
    const siblingTimeoutRes = await arch.executeArchiveTaskSequence(
      {
        action: 'archive-and-restart',
        convDir,
        archiveDir,
        exePath: 'C:\\Antigravity\\Antigravity.exe',
        gracefulQuit: true,
        relaunch: true,
        waitExitTimeoutMs: 120,
        pollMs: 30,
        settleMs: 0,
        recheckGapMs: 0,
        lang: 'vi',
      },
      {
        sleep: async () => {},
        requestGracefulQuit: async () => true,
        inspectProcesses: () => ({ running: true, blockers: [{ imageName: 'agy.exe', pid: 25216 }], ignoredAcp: [] }),
        launchHost: async (exe, args) => { relaunchedArgs = { exe, args }; return true; },
      }
    );
    assert.equal(siblingTimeoutRes.ok, false);
    assert.equal(siblingTimeoutRes.code, 'HOST_EXIT_TIMEOUT');
    assert.deepEqual(siblingTimeoutRes.blockers, ['agy.exe']);
    assert.match(siblingTimeoutRes.error, /agy\.exe/);
    assert.equal(siblingTimeoutRes.relaunched, true, 'Must relaunch Desktop when only external sibling kept DB busy');
    assert.deepEqual(relaunchedArgs, { exe: 'C:\\Antigravity\\Antigravity.exe', args: ['--remote-debugging-port=0'] });
    const persistedFail = arch.readLastArchiveResult(archiveDir);
    assert.deepEqual(persistedFail?.blockers, ['agy.exe']);

    let desktopStillRelaunched = false;
    const lsStillTimeoutRes = await arch.executeArchiveTaskSequence(
      {
        action: 'archive-and-restart',
        convDir,
        archiveDir,
        exePath: 'C:\\Antigravity\\Antigravity.exe',
        gracefulQuit: true,
        relaunch: true,
        waitExitTimeoutMs: 120,
        pollMs: 30,
        settleMs: 0,
        recheckGapMs: 0,
        lang: 'en',
      },
      {
        sleep: async () => {},
        requestGracefulQuit: async () => true,
        inspectProcesses: () => ({ running: true, blockers: [{ imageName: 'language_server_windows_x64.exe', pid: 888 }], ignoredAcp: [] }),
        launchHost: async () => { desktopStillRelaunched = true; return true; },
      }
    );
    assert.equal(lsStillTimeoutRes.code, 'HOST_EXIT_TIMEOUT');
    assert.equal(lsStillTimeoutRes.relaunched, false, 'Must NOT relaunch while language_server is still running');
    assert.equal(desktopStillRelaunched, false);

    // 5) Storage Guard banner end-to-end: reads persisted failed .last-archive-result.json, mounts error in status & handles timeout
    const bannerArchiveDir = path.join(tmpRoot, 'banner-archive');
    fs.mkdirSync(bannerArchiveDir, { recursive: true });
    arch.writeLastArchiveResult(bannerArchiveDir, {
      action: 'archive-and-restart',
      ok: false,
      code: 'HOST_EXIT_TIMEOUT',
      blockers: ['agy.exe'],
      error: 'Hết thời gian chờ (agy.exe)',
      relaunched: true,
    });
    let injectedExpr = '';
    const mockUpdBanner = {
      rootDir: ROOT,
      isRunning: () => true,
      getCdp: () => ({
        readConfig: () => ({ language: 'vi', autoArchiveOnExit: false }),
        resolveEffectiveLanguage: () => 'vi',
      }),
      getSessions: () => new Map([
        ['t1', {
          session: {
            closed: false,
            send: async (method, params) => {
              if (method === 'Runtime.evaluate' && String(params?.expression || '').includes('ag-sg-status')) {
                injectedExpr = params.expression;
                return { result: { value: { mounted: true } } };
              }
              return { result: { value: { busy: false } } };
            },
          },
        }],
      ]),
      telemetry: {
        ensureLsClient: async () => ({ call: async () => ({ trajectorySummaries: {} }) }),
        flushUsageDiskCache: () => {},
      },
      invalidateStorageHealthCache: () => {},
      _storageGuardStateFile: path.join(tmpRoot, 'sg-banner-state.json'),
    };
    const notifyRes = await checkStorageGuardAndNotify(mockUpdBanner, {
      now: Date.now(),
      convDir,
      archiveDir: bannerArchiveDir,
      lsMemoryMb: 5120,
      summaries: new Map(),
      config: { language: 'vi', autoArchiveOnExit: false },
    });
    assert.equal(notifyRes.shown, true);
    assert.ok(injectedExpr.includes('agy.exe'), 'Banner expression must carry recent failed archive error');

    const { doc } = createMiniDom();
    const origQsa = doc.querySelectorAll.bind(doc);
    doc.querySelectorAll = (s) => (String(s).includes('*=') ? [] : origQsa(s));
    const win = { __agPrismRepoBridge: async () => ({ ok: false, timeout: true }) };
    const runExpr = new Function('window', 'document', `return (${injectedExpr});`);
    const mounted = runExpr(win, doc);
    assert.equal(mounted.mounted, true);
    const statusEl = doc.querySelector('.ag-sg-status');
    assert.equal(statusEl.getAttribute('data-tone'), 'err');
    assert.match(statusEl.textContent, /agy\.exe/);

    doc.querySelector('[data-ag-sg-action="confirm-archive-restart"]').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(statusEl.getAttribute('data-tone'), 'err');
    assert.match(statusEl.textContent, /Hết thời gian chờ phản hồi từ daemon/);

    // 6) ch1-templates.cjs RepoBridge grants 30000ms timeout for archive-and-restart & restore-archive
    const ch1Src = fs.readFileSync(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'), 'utf8');
    assert.match(ch1Src, /archive-and-restart[\s\S]{0,60}restore-archive[\s\S]{0,40}30000/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Audit #5 & #20 regressions: archive task payload preserves lang="vi" and non-Windows helper scripts emit .command (never .sh)', () => {
  const tmpRoot = makeTempDir('ag-prism-audit5-20-');
  const convDir = path.join(tmpRoot, 'conversations');
  const archiveDir = path.join(tmpRoot, 'archive');
  fs.mkdirSync(convDir, { recursive: true });
  fs.mkdirSync(archiveDir, { recursive: true });

  const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
  try {
    // #5: writePendingArchiveTask -> buildSafeArchiveTaskPayload preserves lang="vi" and locale="vi", while normalizing retired codes to "en"
    const viTask = arch.writePendingArchiveTask(
      archiveDir,
      { action: 'archive-and-restart', convDir, archiveDir, lang: 'vi' }
    );
    assert.equal(viTask.payload.lang, 'vi', 'buildSafeArchiveTaskPayload must preserve lang="vi"');
    assert.equal(arch.readPendingArchiveTask(archiveDir)?.lang, 'vi');

    const viLocaleTask = arch.writePendingArchiveTask(
      archiveDir,
      { action: 'archive-and-restart', convDir, archiveDir, locale: 'vi-VN' }
    );
    assert.equal(viLocaleTask.payload.lang, 'vi', 'buildSafeArchiveTaskPayload must normalize locale="vi-VN" to "vi"');

    const retiredTask = arch.writePendingArchiveTask(
      archiveDir,
      { action: 'archive-and-restart', convDir, archiveDir, lang: 'zh-CN' }
    );
    assert.equal(retiredTask.payload.lang, 'en', 'Retired locale must safely fall back to "en"');
    arch.clearPendingArchiveTask(archiveDir);

    // #20: Non-Windows helper scripts use .command (never .sh)
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    const scriptsRes = arch.writeHelperScripts({
      scriptPath: path.join(ROOT, 'sidecars', 'daemon', 'conversation-archive.mjs'),
      archiveDir,
      mode: 'subagents+old-main',
      writeArchiveScript: true,
      writeRestoreScript: true,
      lang: 'vi',
    });
    assert.ok(scriptsRes.archiveScriptPath.endsWith('archive-old-main.command'), `Expected .command archive helper, got ${scriptsRes.archiveScriptPath}`);
    assert.ok(scriptsRes.restoreScriptPath.endsWith('restore-latest-archive.command'), `Expected .command restore helper, got ${scriptsRes.restoreScriptPath}`);
    assert.equal(scriptsRes.archiveScriptPath.endsWith('.sh'), false);
    assert.equal(scriptsRes.restoreScriptPath.endsWith('.sh'), false);
    const archBody = fs.readFileSync(scriptsRes.archiveScriptPath, 'utf8');
    assert.ok(archBody.startsWith('#!/bin/sh\nset -eu\n') && archBody.includes('--lang=vi'));

    const archSrc = fs.readFileSync(path.join(ROOT, 'sidecars', 'daemon', 'conversation-archive.mjs'), 'utf8');
    assert.ok(archSrc.includes("const ext = '.command';"), 'Non-Windows helper script extension must stay pinned to .command');
  } finally {
    if (origPlatformDesc) Object.defineProperty(process, 'platform', origPlatformDesc);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Wave 1 P1 Storage Guard fallback UI: EXTERNAL_HOST_RUNNING + fallbackPrepared + clipPath renders copyable path in both settings-panel and storage-guard-ui', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const clipPath = 'C:\\Users\\demo\\.gemini\\antigravity\\archive\\archive-subagents.cmd';
  const copiedValues = [];

  try {
    // 1) Prism Dock System tab handles fallbackPrepared / clipPath offline script fallback
    const sysSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-system.js'), 'utf8');
    assert.ok(sysSrc.includes('archive-and-restart') && (sysSrc.includes('clipPath') || sysSrc.includes('archiveScriptPath') || sysSrc.includes('open-archive-dir')), 'Prism Dock system tab must wire archive-and-restart & fallback path handling');

    // 2) sidecars/daemon/storage-guard-ui.mjs banner confirm error with fallbackPrepared + clipPath
    const { doc: sgDoc } = createMiniDom();
    const origQsa = sgDoc.querySelectorAll.bind(sgDoc);
    sgDoc.querySelectorAll = (s) => (String(s).includes('*=') ? [] : origQsa(s));
    const sgExpr = buildStorageGuardBannerExpression({
      lang: 'en',
      autoArchiveOnExit: false,
      totalMb: 1200,
      walMb: 20,
      lsMemoryMb: 4096,
      subagentCount: 12,
      subagentMb: 300,
    });
    const sgWin = {
      __agPrismRepoBridge: async (payload) => {
        if (payload.action === 'archive-and-restart') {
          return {
            ok: false,
            code: 'EXTERNAL_HOST_RUNNING',
            error: 'External host agy.exe is running.',
            fallbackPrepared: true,
            clipPath,
          };
        }
        return { ok: true };
      },
    };
    const fakeNav = { clipboard: { writeText: async (txt) => { copiedValues.push(txt); } } };
    const runSg = new Function('window', 'document', 'navigator', `return (${sgExpr});`);
    const mounted = runSg(sgWin, sgDoc, fakeNav);
    assert.equal(mounted.mounted, true);

    sgDoc.querySelector('[data-ag-sg-action="confirm-archive-restart"]').click();
    await new Promise((r) => setTimeout(r, 20));

    const sgFbBox = sgDoc.querySelector('[data-ag-sg-fallback-box="1"]');
    const sgFbPath = sgDoc.querySelector('[data-ag-sg-fallback-path="1"]');
    const sgFbCopy = sgDoc.querySelector('[data-ag-sg-action="copy-fallback-path"]');
    assert.ok(sgFbBox && sgFbBox.hidden === false, 'Banner must reveal [data-ag-sg-fallback-box="1"] on fallbackPrepared');
    assert.equal(sgFbPath?.textContent, clipPath, 'Banner must display exact clipPath in [data-ag-sg-fallback-path="1"]');
    assert.ok(sgFbCopy, 'Banner must render [data-ag-sg-action="copy-fallback-path"] button');
    sgFbCopy.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copiedValues.at(-1), clipPath, 'Clicking banner fallback copy button must copy clipPath');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
  }
});

test('Wave 1 Tier 1.6: macOS vm_stat RAM probe, brain/<guid>/ co-archival + restore conflict safety, and Darwin /var symlink guard', async () => {
  const omp = await import('../sidecars/daemon/os-memory-probe.mjs');
  const brainMod = await import('../sidecars/daemon/brain-archive.mjs');

  // 1) os-memory-probe: parses macOS vm_stat free + inactive + speculative and omits Linux /proc/meminfo
  const ompSrc = fs.readFileSync(path.join(ROOT, 'sidecars', 'daemon', 'os-memory-probe.mjs'), 'utf8');
  assert.equal(ompSrc.includes('/proc/meminfo'), false, 'os-memory-probe.mjs must not carry Linux /proc/meminfo branch');

  const sampleVmStat = [
    'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
    'Pages free:                               10240.',
    'Pages active:                             80000.',
    'Pages inactive:                           20480.',
    'Pages speculative:                         2048.',
  ].join('\n');
  // (10240 + 20480 + 2048) * 16384 / 1048576 = 512.0 MB
  assert.equal(omp.parseDarwinVmStatAvailableMb(sampleVmStat, 16384), 512);
  const darwinMem = await omp.getAvailableOsMemoryMbAsync({
    platform: 'darwin',
    execFileAsync: async () => sampleVmStat,
    totalmemFn: () => 16384 * 1048576,
    freememFn: () => 100 * 1048576,
  });
  assert.equal(darwinMem, 512);
  const winFallbackMem = await omp.getAvailableOsMemoryMbAsync({
    platform: 'win32',
    totalmemFn: () => 16384 * 1048576,
    freememFn: () => 4096 * 1048576,
  });
  assert.equal(winFallbackMem, 4096);

  // 2) brain-archive: Darwin /var -> private/var allowed; user symlink blocked
  const fakeDarwinFs = {
    lstatSync(p) {
      if (p === '/var') return { isSymbolicLink: () => true, uid: 0 };
      if (p === '/var/folders/evil') return { isSymbolicLink: () => true, uid: 501 };
      return { isSymbolicLink: () => false, uid: 501 };
    },
    readlinkSync(p) {
      return p === '/var' ? 'private/var' : '/tmp/elsewhere';
    },
  };
  assert.doesNotThrow(() => brainMod.assertChainNoSymlinkSync('/var/folders/ok/brain', 'brain', { platform: 'darwin', fsImpl: fakeDarwinFs }));
  assert.throws(() => brainMod.assertChainNoSymlinkSync('/var/folders/evil/brain', 'brain', { platform: 'darwin', fsImpl: fakeDarwinFs }), /symlink/i);

  // 3) brain-archive co-archival + conflict-safe restore
  const tmpRoot = makeTempDir('ag-prism-brain-');
  try {
    const brainDir = path.join(tmpRoot, 'brain');
    const batchDir = path.join(tmpRoot, 'archive', 'batch-1');
    const guidA = '11111111-2222-3333-4444-555555555555';
    const guidActive = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    fs.mkdirSync(path.join(brainDir, guidA, 'artifacts'), { recursive: true });
    fs.mkdirSync(path.join(brainDir, guidActive), { recursive: true });
    fs.mkdirSync(batchDir, { recursive: true });
    fs.writeFileSync(path.join(brainDir, guidA, 'artifacts', 'plan.md'), 'hello brain A\n', 'utf8');
    fs.writeFileSync(path.join(brainDir, guidActive, 'notes.md'), 'active\n', 'utf8');

    const movedItems = [{ id: guidA }, { id: guidActive }];
    const coRes = brainMod.archiveBrainForItems({
      movedItems,
      brainDir,
      batchDir,
      activeAllowlist: [guidActive],
    });
    assert.equal(coRes.movedBrainCount, 1);
    assert.ok(coRes.movedBrainBytes > 0);
    assert.equal(movedItems[0].brainArchived, true);
    assert.equal(movedItems[0].brainRelPath, `brain/${guidA}`);
    assert.equal(fs.existsSync(path.join(brainDir, guidA)), false);
    assert.equal(fs.existsSync(path.join(batchDir, 'brain', guidA, 'artifacts', 'plan.md')), true);
    assert.equal(fs.existsSync(path.join(brainDir, guidActive, 'notes.md')), true, 'Allowlisted brain dir must remain untouched');

    // Conflict-safe restore refuses overwrite when destination already exists
    fs.mkdirSync(path.join(brainDir, guidA), { recursive: true });
    const conflictRes = brainMod.restoreBrainForItem({ id: guidA, batchDir, brainDir });
    assert.equal(conflictRes.moved, false);
    assert.equal(conflictRes.conflict, true);

    // Clean restore moves brain back
    fs.rmSync(path.join(brainDir, guidA), { recursive: true, force: true });
    const okRestore = brainMod.restoreBrainForItem({ id: guidA, batchDir, brainDir });
    assert.equal(okRestore.moved, true);
    assert.equal(fs.readFileSync(path.join(brainDir, guidA, 'artifacts', 'plan.md'), 'utf8'), 'hello brain A\n');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Wave 1 Tier 1.6: macOS sidecar_sdk exemption, Windows 5-point gate + fast loop guard, watcher handoff claim, and banner epoch dismiss', async () => {
  const gate = await import('../sidecars/daemon/archive-process-gate.mjs');
  const brainMod = await import('../sidecars/daemon/brain-archive.mjs');
  const coord = await import('../src/daemon/storage-guard-coordinator.mjs');

  // 1) macOS sidecar_sdk plugin exemption vs main app / Electron renderer
  const sidecarCmd = '/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper --import=file:///Applications/Antigravity.app/Contents/Resources/app/node_modules/sidecar_sdk/register_loader.js /Users/demo/.gemini/config/plugins/agy-prism-studio/sidecars/daemon/main.mjs';
  const mainAppCmd = '/Applications/Antigravity.app/Contents/MacOS/Antigravity --import=file:///Applications/Antigravity.app/Contents/Resources/app/node_modules/sidecar_sdk/register_loader.js --remote-debugging-port=0';
  const rendererCmd = '/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper (Renderer).app/Contents/MacOS/Antigravity Helper (Renderer) --type=renderer --import=file:///Applications/Antigravity.app/Contents/Resources/app/node_modules/sidecar_sdk/register_loader.js';
  assert.equal(gate.isPosixPluginSidecarCommandLine(sidecarCmd), true, 'Plugin sidecar_sdk process must be exempted');
  assert.equal(gate.isPosixPluginSidecarCommandLine(mainAppCmd), false, 'Main Antigravity.app binary must never be exempted as sidecar');
  assert.equal(gate.isPosixPluginSidecarCommandLine(rendererCmd), false, 'Electron renderer (--type=renderer) must never be exempted as sidecar');

  const psOut = [
    `101 ${sidecarCmd}`,
    `202 /usr/local/bin/node /some/other.js`,
  ].join('\n');
  const posixParsed = gate.parsePosixProcessListDetailed(psOut, { selfPid: 9999 });
  assert.equal(posixParsed.blockers.length, 0, 'Only plugin sidecar running -> zero blockers');
  assert.equal(posixParsed.ignoredSidecars.length, 1);

  const psOutWithMain = `${psOut}\n303 ${mainAppCmd}`;
  const posixMainParsed = gate.parsePosixProcessListDetailed(psOutWithMain, { selfPid: 9999 });
  assert.equal(posixMainParsed.blockers.length, 1, 'Main Antigravity.app process must block archive');

  // 2) Windows 5-point host exit gate allows windowless sidecars once host PID exited + CDP refused + lockfile released
  const winVerboseCsv = [
    '"System Idle Process","0","Services","0","8 K","Unknown","N/A","0:00:00","N/A"',
    '"Antigravity.exe","7001","Console","1","82,000 K","Running","USER","0:00:01","N/A"',
  ].join('\r\n');
  const gateOpen = gate.evaluateWindowsHostExitGateSync({
    exec: () => winVerboseCsv,
    selfPid: 9999,
    hostPid: 5000,
    cdpPort: 9222,
    cdpAlreadyRefused: true,
    killFn: (pid) => { if (pid === 5000) { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; } },
    probeLockfileFn: () => ({ released: true, status: 'absent' }),
  });
  assert.equal(gateOpen.running, false, 'Windowless sidecar with dead host PID + refused CDP + released lockfile must pass 5-point gate');
  assert.equal(gateOpen.ignoredSidecars.length, 1);

  // Fast loop guard fails fast when LS is running without calling tasklist /V
  const fastGuardBusy = gate.evaluateWindowsFastLoopGuardSync({
    exec: () => '"language_server_windows_x64.exe","4100","Console","1","450,000 K"\r\n',
    selfPid: 9999,
    hostPid: 5000,
    cdpPort: 9222,
    cdpAlreadyRefused: true,
    killFn: () => { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; },
    probeLockfileFn: () => ({ released: true, status: 'absent' }),
  });
  assert.equal(fastGuardBusy.running, true);
  assert.equal(fastGuardBusy.blockers[0].imageName, 'language_server_windows_x64.exe');

  // 3) awaitWatcherHandoffClaim: unclaimed timeout cleans pending + returns WATCHER_HANDOFF_UNCLAIMED; claimed returns ok
  const tmpRoot = makeTempDir('ag-prism-handoff-');
  try {
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(archiveDir, { recursive: true });
    const pending1 = path.join(archiveDir, '.archive-task-pending.json');
    fs.writeFileSync(pending1, JSON.stringify({ id: 'task-unclaimed' }), 'utf8');
    const unclaimedRes = await brainMod.awaitWatcherHandoffClaim({
      archiveDir,
      taskId: 'task-unclaimed',
      pendingFile: pending1,
      timeoutMs: 80,
      pollMs: 20,
      lang: 'en',
    });
    assert.equal(unclaimedRes.claimed, false);
    assert.equal(unclaimedRes.code, 'WATCHER_HANDOFF_UNCLAIMED');
    assert.equal(fs.existsSync(pending1), false, 'Unclaimed pending handoff file must be cleaned up');

    const pending2 = path.join(archiveDir, '.archive-task-pending.json');
    fs.writeFileSync(pending2, JSON.stringify({ id: 'task-claimed' }), 'utf8');
    const claimedRes = await brainMod.awaitWatcherHandoffClaim({
      archiveDir,
      taskId: 'task-claimed',
      pendingFile: pending2,
      timeoutMs: 400,
      pollMs: 20,
      onPendingWritten: () => {
        fs.writeFileSync(path.join(archiveDir, '.archive-task-active.json'), JSON.stringify({ id: 'task-claimed', pid: 4242, handoff: false }), 'utf8');
      },
    });
    assert.equal(claimedRes.claimed, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 4) dismissStorageGuardBanners increments _storageGuardEpoch and evaluates dismiss expression on active sessions
  const evalCalls = [];
  const fakeUpd = {
    _storageGuardEpoch: 1,
    _storageGuardBannerShownAt: Date.now(),
    getSessions: () => new Map([
      ['s1', { session: { closed: false, evaluate: async (expr) => { evalCalls.push(expr); } } }],
      ['s2', { session: { closed: true, evaluate: async () => { throw new Error('closed'); } } }],
    ]),
  };
  const dismissedCount = await coord.dismissStorageGuardBanners(fakeUpd);
  assert.equal(dismissedCount, 1);
  assert.equal(fakeUpd._storageGuardEpoch, 2);
  assert.equal(fakeUpd._storageGuardBannerShownAt, 0);
  assert.equal(evalCalls.length, 1);

  // 5) triggerDetachedExitArchiveSync writes .archive-task-pending.json on Win32 when local watcher is alive
  const daemon = new PrismDaemon({ silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, bundleCachePath: false });
  const tmpExit = makeTempDir('ag-prism-win-exit-');
  try {
    const exitConv = path.join(tmpExit, 'conv');
    const exitArch = path.join(tmpExit, 'arch');
    fs.mkdirSync(exitConv, { recursive: true });
    fs.mkdirSync(exitArch, { recursive: true });
    daemon.updateStorageSubsystem._sawLiveHost = true;
    const written = [];
    let spawnCalled = false;
    const triggered = daemon.updateStorageSubsystem.triggerDetachedExitArchiveSync(arch, false, {
      platform: 'win32',
      autoArchiveOnExit: true,
      watcherAlive: true,
      convDir: exitConv,
      archiveDir: exitArch,
      arch: {
        ...arch,
        writePendingArchiveTask: (dir, payload) => { written.push({ dir, payload }); },
        spawnDetachedArchiveTask: () => { spawnCalled = true; },
      },
    });
    assert.equal(triggered, true);
    assert.equal(written.length, 1, 'Win32 with live watcher must hand off via writePendingArchiveTask');
    assert.equal(spawnCalled, false, 'Win32 with live watcher must not call spawnDetachedArchiveTask');
    assert.equal(written[0].payload.action, 'auto-exit-archive');
  } finally {
    await daemon.stop(false);
    fs.rmSync(tmpExit, { recursive: true, force: true });
  }
});

test('Issue #381: macOS memory_pressure + kernel pressure level + vm_stat purgeable + idle os-free-low suppression', async () => {
  const {
    parseDarwinVmStatAvailableMb,
    parseDarwinMemoryPressureFreePct,
    parseDarwinPressureLevel,
    probeOsMemoryStatusAsync,
    computeMemoryPressureReport,
  } = await import('../sidecars/daemon/brain-archive.mjs');

  const mib = 1048576;
  assert.equal(
    parseDarwinMemoryPressureFreePct('The system has 17179869184 (1048576 pages with a page size of 16384).\nSystem-wide memory free percentage: 49%\n'),
    49
  );
  assert.equal(parseDarwinMemoryPressureFreePct('malformed'), null);
  assert.equal(parseDarwinPressureLevel('1\n'), 1);
  assert.equal(parseDarwinPressureLevel('2\n'), 2);
  assert.equal(parseDarwinPressureLevel('4\n'), 4);
  assert.equal(parseDarwinPressureLevel('99\n'), null);
  assert.equal(
    parseDarwinVmStatAvailableMb('page size of 16384 bytes\nPages free: 4096.\nPages inactive: 4096.\nPages purgeable: 4096.\n'),
    192
  );

  const liveLikeMac = await probeOsMemoryStatusAsync({
    platform: 'darwin',
    totalmemFn: () => 16384 * mib,
    freememFn: () => 100 * mib,
    execFileAsync: async (file) => {
      if (file === 'memory_pressure') return 'System-wide memory free percentage: 50%\n';
      if (file === 'sysctl') return '1\n';
      throw new Error(`unexpected cmd: ${file}`);
    },
  });
  assert.equal(liveLikeMac.availableMb, 8192);
  assert.equal(liveLikeMac.osPressureLevel, 1);

  const fallbackMac = await probeOsMemoryStatusAsync({
    platform: 'darwin',
    totalmemFn: () => 16384 * mib,
    freememFn: () => 100 * mib,
    execFileAsync: async (file) => {
      if (file === 'memory_pressure') throw new Error('ENOENT');
      if (file === 'sysctl') return '1\n';
      if (file === 'vm_stat') return 'page size of 16384 bytes\nPages free: 65536.\nPages inactive: 131072.\nPages purgeable: 65536.\n';
      throw new Error(`unexpected cmd: ${file}`);
    },
  });
  assert.equal(fallbackMac.availableMb, 4096);
  assert.equal(fallbackMac.osPressureLevel, 1);

  assert.equal(computeMemoryPressureReport({ totalMb: 413, brainMb: 349, lsMemoryMb: 100, osFreeMb: 3700, osTotalMb: 16384, osPressureLevel: 1 }).memoryPressureLevel, 0);
  assert.equal(computeMemoryPressureReport({ totalMb: 413, brainMb: 349, lsMemoryMb: 100, osFreeMb: 3700, osTotalMb: 16384, osPressureLevel: 2 }).memoryPressureLevel, 2);
  assert.equal(computeMemoryPressureReport({ totalMb: 413, brainMb: 349, lsMemoryMb: 100, osFreeMb: 3700, osTotalMb: 16384, osPressureLevel: 4 }).memoryPressureLevel, 3);
  assert.equal(computeMemoryPressureReport({ totalMb: 413, brainMb: 349, lsMemoryMb: 100, osFreeMb: 3500, osTotalMb: 8192 }).memoryPressureLevel, 0);

  const tmpRoot = makeTempDir('prism-sg-mild-os-low-');
  const daemon = new PrismDaemon({
    rootDir: ROOT,
    storageGuardStatePath: path.join(tmpRoot, 'sg-state.json'),
    enableStorageGuardTimer: false,
    silent: true,
  });
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    const mainId = '11111111-2222-3333-4444-555555550912';
    fs.writeFileSync(path.join(convDir, `${mainId}.db`), 'main-ok');
    daemon.sessionRegistry.sessions.set('ws://local-mild', {
      scopeKey: 'local',
      session: {
        closed: false,
        send: async () => ({ result: { value: { mounted: true } } }),
        evaluate: async () => ({ dismissed: true }),
      },
    });
    const mildRes = await daemon._checkStorageGuardAndNotify({
      convDir, archiveDir, brainMb: 349, brainCount: 12, osFreeMb: 3700, osTotalMb: 16384,
      agyFamilyMb: 1200, lsMemoryMb: 100, gomemlimitCurrent: '',
      summaries: new Map([[mainId, { title: 'Main', status: 'IDLE', lastModifiedMs: Date.now() - 10000 }]]),
      checkIdle: async () => ({ idle: true }),
    });
    assert.equal(mildRes.shown, false);
    assert.equal(mildRes.reason, 'nothing-archivable');

    // Issue #480: macOS kernel vm_pressure_level=2 with ample free RAM (>= 2560 MB) and healthy host metrics suppresses noise banner
    const ampleOsWarnRes = await daemon._checkStorageGuardAndNotify({
      convDir, archiveDir, brainMb: 236, brainCount: 12, osFreeMb: 6100, osTotalMb: 16384, osPressureLevel: 2,
      agyFamilyMb: 1200, lsMemoryMb: 280, gomemlimitCurrent: '2GiB',
      summaries: new Map([[mainId, { title: 'Main', status: 'IDLE', lastModifiedMs: Date.now() - 10000 }]]),
      checkIdle: async () => ({ idle: true }),
    });
    assert.equal(ampleOsWarnRes.shown, false);
    assert.equal(ampleOsWarnRes.reason, 'nothing-archivable');

    const warnRes = await daemon._checkStorageGuardAndNotify({
      convDir, archiveDir, brainMb: 349, brainCount: 12, osFreeMb: 2000, osTotalMb: 16384, osPressureLevel: 2,
      agyFamilyMb: 1200, lsMemoryMb: 100, gomemlimitCurrent: '',
      summaries: new Map([[mainId, { title: 'Main', status: 'IDLE', lastModifiedMs: Date.now() - 10000 }]]),
      checkIdle: async () => ({ idle: true }),
    });
    assert.equal(warnRes.shown, true);
    assert.equal(warnRes.health.memoryPressureLevel, 2);
  } finally {
    await daemon.stop(false, { skipAutoArchive: true });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('PR #352 + PR #454 + 949004f: Windows targeted /FI /V exit gate, rescue relaunch, ETIMEDOUT fallback, post-probe throttle & combined memory stats', async () => {
  const { checkDesktopHostAbsentAfterFailure } = await import('../sidecars/daemon/archive-storage-probe.mjs');
  const gate = await import('../sidecars/daemon/archive-process-gate.mjs');
  const missingLock = path.join(os.tmpdir(), `nonexistent-lock-454-${process.pid}`);
  const deadKill = () => { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; };
  const timeoutErr = Object.assign(new Error('Command failed'), { code: null, killed: true, signal: 'SIGTERM' });
  const zhGbkNoMatch = Buffer.from([
    0xd0, 0xc5, 0xcf, 0xa2, 0x3a, 0x20, 0xc3, 0xbb, 0xd3, 0xd0, 0xd4, 0xcb,
    0xd0, 0xd0, 0xb5, 0xc4, 0xc8, 0xce, 0xce, 0xf1, 0xc6, 0xa5, 0xc5, 0xe4,
    0xd6, 0xb8, 0xb6, 0xa8, 0xb1, 0xea, 0xd7, 0xbc, 0xa1, 0xa3, 0x0d, 0x0a,
  ]);
  const baseOpts = {
    hostPid: 999999,
    cdpPort: 59999,
    cdpAlreadyRefused: true,
    lockfilePath: missingLock,
    killFn: deadKill,
    probeCdpPortFn: async () => ({ status: 'refused' }),
    probeLockfileFn: () => ({ released: true, existed: false, status: 'absent' }),
  };

  // 1) No Antigravity.exe -> 1 base non-/V call only
  const callsNoAg = [];
  const noAgRes = await gate.evaluateWindowsHostExitGateAsync({
    ...baseOpts,
    execAsync: async (bin, args) => {
      callsNoAg.push([bin, [...args]]);
      assert.equal(args.includes('/V'), false, 'Must not run /V when no Antigravity.exe exists');
      return Buffer.from('"System","4","Services","0","240 K"\r\n"explorer.exe","1200","Console","1","80,000 K"\r\n', 'utf8');
    },
  });
  assert.equal(noAgRes.running, false);
  assert.deepEqual(callsNoAg, [['tasklist.exe', ['/NH', '/FO', 'CSV']]]);

  // 2) Targeted /FI /V lookup merges 9-col titles; localized no-match passes; malformed fails closed
  const baseWithAg = Buffer.from('"System","4","Services","0","240 K"\r\n"Antigravity.exe","53001","Console","1","110,000 K"\r\n', 'utf8');
  const sidecarPass = await gate.evaluateWindowsHostExitGateAsync({
    ...baseOpts,
    execAsync: async (_bin, args) => {
      if (!args.includes('/V')) return baseWithAg;
      assert.deepEqual(args, ['/FI', 'IMAGENAME eq Antigravity.exe', '/NH', '/FO', 'CSV', '/V']);
      return Buffer.from('"Antigravity.exe","53001","Console","1","110,000 K","Unknown","HOST\\User","0:00:00","N/A"\r\n', 'utf8');
    },
  });
  assert.equal(sidecarPass.running, false);
  assert.equal(sidecarPass.ignoredSidecars.length, 1);

  const exitedMidway = gate.evaluateWindowsHostExitGateSync({
    ...baseOpts,
    exec: (_bin, args) => (args.includes('/V') ? zhGbkNoMatch : baseWithAg),
  });
  assert.equal(exitedMidway.running, false);

  const malformedStage2 = gate.evaluateWindowsHostExitGateSync({
    ...baseOpts,
    exec: (_bin, args) => (args.includes('/V') ? Buffer.from('garbage-output\r\n', 'utf8') : baseWithAg),
  });
  assert.equal(malformedStage2.running, true);
  assert.equal(malformedStage2.blockers[0].windowTitle, '<missing-title-col>');

  // 3) checkDesktopHostAbsentAfterFailure never runs unfiltered /V
  const absentDeps = {
    isPidAliveSync: gate.isPidAliveSync,
    winAntigravityExeRe: gate.WIN_ANTIGRAVITY_EXE_RE,
    isWindowlessTasklistTitle: gate.isWindowlessTasklistTitle,
    probeWindowsLockfileReleasedSync: gate.probeWindowsLockfileReleasedSync,
    resolveWindowsAntigravityLockfilePath: gate.resolveWindowsAntigravityLockfilePath,
    decodeWindowsConsoleOutput: gate.decodeWindowsConsoleOutput,
    parseCsvFields: gate.parseCsvFields,
  };
  const rescueCalls = [];
  const absentClean = await checkDesktopHostAbsentAfterFailure({
    targetPlatform: 'win32', hostPid: 999999, lastInspect: {},
    hooks: {
      execAsync: async (_bin, args) => {
        rescueCalls.push([...args]);
        assert.equal(args.includes('/V') && !args.includes('/FI'), false, 'Rescue check must NEVER run unfiltered /V');
        return Buffer.from('"System","4","Services","0","240 K"\r\n', 'utf8');
      },
    },
    killFn: deadKill, lockfilePath: missingLock,
    probeLockfileFn: () => ({ released: true, existed: false, status: 'absent' }),
    deps: absentDeps,
  });
  assert.equal(absentClean, true);
  assert.equal(rescueCalls.length, 1);

  // 4) Base tasklist ETIMEDOUT falls back to 3 targeted /FI queries (pass on no-match, block on LS, fail-closed on corrupt)
  const fallbackCalls = [];
  const fallbackClear = await gate.evaluateWindowsHostExitGateAsync({
    ...baseOpts,
    execAsync: async (_bin, args) => {
      fallbackCalls.push([...args]);
      if (!args.includes('/FI')) throw timeoutErr;
      return zhGbkNoMatch;
    },
  });
  assert.equal(fallbackClear.running, false);
  assert.equal(fallbackCalls.length, 4);

  const fallbackLsBlock = gate.evaluateWindowsHostExitGateSync({
    ...baseOpts,
    exec: (_bin, args) => {
      if (!args.includes('/FI')) throw timeoutErr;
      if (args[1] === 'IMAGENAME eq language_server*') return Buffer.from('"language_server.exe","61234","Console","1","90,000 K"\r\n', 'utf8');
      return zhGbkNoMatch;
    },
  });
  assert.equal(fallbackLsBlock.running, true);
  assert.equal(fallbackLsBlock.blockers[0].imageName, 'language_server.exe');

  const fallbackCorrupt = gate.evaluateWindowsHostExitGateSync({
    ...baseOpts,
    exec: (_bin, args) => {
      if (!args.includes('/FI')) throw timeoutErr;
      return Buffer.from('corrupted-non-csv-output\r\n', 'utf8');
    },
  });
  assert.equal(fallbackCorrupt.running, true);

  // 5) evaluateWindowsFastLoopGuardSync timestamps AFTER probe returns & reports ETIMEDOUT
  let fastNow = 80_000;
  let fastExecCalls = 0;
  const fastState = { lastCheckedAt: 0 };
  for (let i = 0; i < 20; i += 1) {
    fastNow += 5;
    const r = gate.evaluateWindowsFastLoopGuardSync({
      lockfilePath: missingLock,
      probeLockfileFn: () => ({ released: true, existed: false, status: 'absent' }),
      lsCheckState: fastState,
      lsCheckIntervalMs: 500,
      nowFn: () => fastNow,
      exec: () => {
        fastExecCalls += 1;
        fastNow += 1500;
        return zhGbkNoMatch;
      },
    });
    assert.equal(r.running, false);
  }
  assert.equal(fastExecCalls, 1, 'evaluateWindowsFastLoopGuardSync must throttle after a slow tasklist probe');

  const fastTimeout = gate.evaluateWindowsFastLoopGuardSync({
    lockfilePath: missingLock,
    probeLockfileFn: () => ({ released: true, existed: false, status: 'absent' }),
    exec: () => { throw timeoutErr; },
  });
  assert.equal(fastTimeout.running, true);
  assert.equal(fastTimeout.blockers[0].imageName, '<probe-error:ETIMEDOUT>');

  // 6) getCombinedMemoryStatsAsync combines LS and AGY-family into a single probe call
  let memExecCalls = 0;
  const combinedMem = await arch.getCombinedMemoryStatsAsync({
    platform: 'win32',
    execAsync: async () => {
      memExecCalls += 1;
      return Buffer.from(
        '"language_server_windows.exe","101","Console","1","102,400 K"\r\n"Antigravity.exe","102","Console","1","204,800 K"\r\n',
        'utf8'
      );
    },
  });
  assert.equal(memExecCalls, 1);
  assert.equal(combinedMem.ls.totalMb, 100);
  assert.equal(combinedMem.agyFamily.totalMb, 300);
});

test('Issue #453 + cca0b847: fast loop probe rejects malformed CSV without caching, and EXDEV live pre-commit check rolls back mid-triplet in archive and restore', async () => {
  const gate = await import('../sidecars/daemon/archive-process-gate.mjs');
  // 1) #453: malformed or blocked probe must never grant a cached clear interval
  const state = { lastCheckedAt: 0 };
  for (const output of ['', 'truncated', '"unexpected","0"', '"language_server.exe","42"']) {
    const result = gate.evaluateWindowsFastLoopGuardSync({
      probeLockfileFn: () => ({ released: true }),
      lsCheckState: state,
      lsCheckIntervalMs: 500,
      nowFn: () => 1234,
      exec: () => output,
    });
    assert.equal(result.running, true);
    assert.equal(state.lastCheckedAt, 0);
  }

  // 2) cca0b847: EXDEV live pre-commit check aborts mid-triplet even when throttled loop probe is within 250ms, rolling back atomically
  const tmpDir = makeTempDir('prism-archive-exdev-');
  const convDir = path.join(tmpDir, 'conversations');
  const archiveDir = path.join(tmpDir, 'archive');
  fs.mkdirSync(convDir, { recursive: true });
  fs.mkdirSync(archiveDir, { recursive: true });

  const id1 = '11111111-2222-3333-4444-555555550101';
  const id2 = '11111111-2222-3333-4444-555555550102';
  const mainId = '11111111-2222-3333-4444-555555550199';
  const now = Date.now();
  const oldMs = now - 10 * 3600 * 1000;
  for (const fn of [`${id1}.db`, `${id1}.db-wal`, `${id1}.db-shm`, `${id2}.db`, `${mainId}.db`]) {
    const p = path.join(convDir, fn);
    fs.writeFileSync(p, `payload-${fn}`, 'utf8');
    fs.utimesSync(p, new Date(oldMs), new Date(oldMs));
  }
  const summaries = {
    [id1]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(oldMs).toISOString(), trajectoryMetadata: { parentConversationId: mainId } },
    [id2]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(oldMs).toISOString(), trajectoryMetadata: { parentConversationId: mainId } },
    [mainId]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(oldMs).toISOString() },
  };

  let hostRestarted = false;
  let liveProbeCalls = 0;
  const throttledProbe = () => {
    liveProbeCalls += 1;
    return hostRestarted;
  };
  throttledProbe.__allowLoopThrottle = true;

  const origRename = fs.renameSync;
  let renameCount = 0;
  try {
    fs.renameSync = (src, dst) => {
      if (String(src).endsWith(`${id1}.db-wal`) && String(dst).includes(archiveDir)) {
        renameCount += 1;
        hostRestarted = true;
        throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
      }
      return origRename(src, dst);
    };
    const res = arch.archiveConversations({
      convDir,
      archiveDir,
      includeBrain: false,
      summaries,
      mode: 'subagents',
      subagentMaxAgeHours: 1,
      checkRunning: throttledProbe,
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'LANGUAGE_SERVER_RUNNING');
    assert.equal(renameCount, 1);
    assert.ok(liveProbeCalls >= 3, 'Live uncached pre-commit probe must fire during EXDEV commit');
    assert.equal(res.partialSplits.length, 0, 'Already-moved triplet file must roll back cleanly');
    assert.equal(fs.existsSync(path.join(convDir, `${id1}.db`)), true, 'id1.db must be rolled back to convDir');
    assert.equal(fs.existsSync(path.join(convDir, `${id1}.db-wal`)), true, 'id1.db-wal must remain intact in convDir');
    assert.equal(fs.existsSync(path.join(convDir, `${id2}.db`)), true, 'Subsequent item id2 must not be touched after abort');

    // 3) Archive cleanly, then verify restoreArchiveBatch also triggers EXDEV live pre-commit abort + rollback
    fs.renameSync = origRename;
    hostRestarted = false;
    const cleanArch = arch.archiveConversations({
      convDir,
      archiveDir,
      includeBrain: false,
      summaries,
      mode: 'subagents',
      subagentMaxAgeHours: 1,
      checkRunning: () => false,
    });
    assert.equal(cleanArch.ok, true);
    assert.equal(cleanArch.movedCount, 2);

    let restoreRestarted = false;
    const restoreProbe = () => restoreRestarted;
    restoreProbe.__allowLoopThrottle = true;
    fs.renameSync = (src, dst) => {
      if (String(src).endsWith(`${id1}.db-wal`) && String(dst).includes(convDir)) {
        restoreRestarted = true;
        throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
      }
      return origRename(src, dst);
    };
    const restRes = arch.restoreArchiveBatch({
      convDir,
      archiveDir,
      includeBrain: false,
      batchName: cleanArch.batchName,
      checkRunning: restoreProbe,
    });
    assert.equal(restRes.ok, false);
    assert.equal(restRes.partialSplits.length, 0);
    assert.equal(fs.existsSync(path.join(convDir, `${id1}.db`)), false, 'id1.db must be rolled back to archive batch');
    assert.equal(fs.existsSync(path.join(cleanArch.batchDir, `${id1}.db`)), true);
    assert.equal(fs.existsSync(path.join(cleanArch.batchDir, `${id1}.db-wal`)), true);
  } finally {
    fs.renameSync = origRename;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
