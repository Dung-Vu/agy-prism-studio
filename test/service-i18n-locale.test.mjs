import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import { ThoughtTranslatorService } from '../vendor/thought-translator/translator-service.mjs';
import { SidebarStudioService, validateSparkBoxName } from '../vendor/sidebar-studio/sidebar-service.mjs';
import { handleStorageAction } from '../src/daemon/storage-guard-actions.mjs';
import { handleRestoreArchiveAction } from '../src/daemon/storage-guard-coordinator.mjs';
import { invokeRendererLsRpc } from '../src/daemon/telemetry-scope.mjs';
import * as conversationArchive from '../sidecars/daemon/conversation-archive.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const serviceLocale = require(path.join(ROOT, 'src/utils/service-locale.cjs'));
const messagesCore = require(path.join(ROOT, 'src/utils/service-messages-core.cjs'));
const messagesStorage = require(path.join(ROOT, 'src/utils/service-messages-storage.cjs'));
const installSummaryI18n = require(path.join(ROOT, 'src/utils/install-summary-i18n.cjs'));
const installPlugin = require(path.join(ROOT, 'tools/install-plugin.cjs'));

const CANONICAL_LOCALES = ['vi', 'en'];
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const FORBIDDEN_TERM_RE = /\u516b\u65b9\u65c5\u4eba|octopath/i;

function mkTmp(prefix = 'ag-svc-i18n-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('service-locale.cjs: vi + en normalization, config priority, auto detection & default English fallback', () => {
  assert.deepEqual([...serviceLocale.SUPPORTED_SERVICE_LOCALES], CANONICAL_LOCALES);
  assert.equal(serviceLocale.normalizeServiceLocale('vi_VN.UTF-8'), 'vi');
  assert.equal(serviceLocale.normalizeServiceLocale('tieng viet'), 'vi');
  assert.equal(serviceLocale.normalizeServiceLocale('en-US'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('zh_CN.UTF-8'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('zh-Hant-TW'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('zh-HK'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('yue'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('zh-yue'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('ja_JP.UTF-8'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('ko-KR'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('es-MX'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('fr-CA'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('de-DE'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('tr_TR.UTF-8'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('türkçe'), 'en');
  assert.equal(serviceLocale.normalizeServiceLocale('unknown-xx'), 'en');
  assert.equal(serviceLocale.resolveServiceLocale(null), 'en');
  assert.equal(serviceLocale.resolveServiceLocale({}), 'en');
  assert.equal(serviceLocale.resolveServiceLocale({ lang: 'vi', config: { language: 'en' } }), 'vi');
  assert.equal(serviceLocale.resolveServiceLocale({ config: { language: 'vi' } }), 'vi');
  assert.equal(serviceLocale.resolveServiceLocale({ config: { language: 'zh-CN' } }), 'en');
  assert.equal(
    serviceLocale.resolveServiceLocale({
      config: { language: 'auto' },
      env: { LANG: 'vi_VN.UTF-8' },
      skipIntl: true,
    }),
    'vi'
  );
  assert.equal(
    serviceLocale.resolveServiceLocale({
      config: { language: 'auto' },
      env: { LANG: 'tr_TR.UTF-8' },
      skipIntl: true,
    }),
    'en'
  );
  assert.equal(
    serviceLocale.resolveServiceLocale({
      config: { language: 'auto' },
      env: { LC_ALL: 'C', LANG: 'en_US.UTF-8' },
      skipIntl: true,
    }),
    'en'
  );
});

test('All backend service i18n catalogs cover vi + en cleanly (0 CJK, 0 yue, 0 forbidden terms, cmd-safe banners)', () => {
  const catalogs = [
    ['TRANSLATOR_MESSAGES', messagesCore.TRANSLATOR_MESSAGES],
    ['SIDEBAR_MESSAGES', messagesCore.SIDEBAR_MESSAGES],
    ['STORAGE_MESSAGES', messagesStorage.STORAGE_MESSAGES],
    ['INSTALL_SUMMARY_I18N', installSummaryI18n.INSTALL_SUMMARY_I18N],
  ];
  for (const [name, cat] of catalogs) {
    assert.equal(cat.yue, undefined, `${name} must not define standalone yue`);
    assert.deepEqual(Object.keys(cat).sort(), [...CANONICAL_LOCALES].sort(), `${name} must cover exactly vi + en`);
    const enKeys = Object.keys(cat.en).sort();
    for (const loc of CANONICAL_LOCALES) {
      assert.deepEqual(Object.keys(cat[loc]).sort(), enKeys, `${name}[${loc}] keys must match en`);
      for (const k of enKeys) {
        const val = cat[loc][k];
        assert.ok(typeof val === 'string' && val.length > 0, `${name}[${loc}].${k} must be non-empty`);
        assert.equal(FORBIDDEN_TERM_RE.test(val), false, `${name}[${loc}].${k} contains forbidden term`);
        assert.equal(CJK_RE.test(val), false, `${name}[${loc}].${k} leaked CJK: "${val}"`);
      }
    }
  }
  const cmdKeys = ['cmdQuitReminder', 'cmdArchiveOldMainTitle', 'cmdArchiveTitle', 'cmdRestoreTitle'];
  for (const loc of CANONICAL_LOCALES) {
    for (const k of cmdKeys) {
      const val = messagesStorage.STORAGE_MESSAGES[loc][k];
      assert.equal(/[&|<>^%!"]/.test(val), false, `STORAGE_MESSAGES[${loc}].${k} contains unsafe cmd char: "${val}"`);
    }
  }
});

test('ThoughtTranslatorService localizes default profile names and testConnection errors across vi/en', async () => {
  const tmp = mkTmp('ag-thought-i18n-');
  try {
    let seenPrompt = '';
    const mkSvc = (lang, fetchImpl) =>
      new ThoughtTranslatorService({
        configDir: path.join(tmp, lang || 'default'),
        language: lang,
        fetchImpl,
      });

    for (const loc of CANONICAL_LOCALES) {
      const svc = mkSvc(loc, async (_url, init) => {
        const body = JSON.parse(init.body);
        seenPrompt = body?.messages?.[0]?.content || '';
        return { ok: true, status: 200, text: async () => 'not-json' };
      });
      const defStore = svc.loadStore();
      assert.equal(CJK_RE.test(defStore.profiles[0].name), false, `${loc} default profile name leaked CJK`);
      const norm = svc._normalizeStore({
        profiles: [{ id: 'p1', name: '', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }],
      });
      assert.equal(CJK_RE.test(norm.profiles[0].name), false, `${loc} fallback profile name leaked CJK`);

      const noKey = await svc.testConnection({ model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', apiKey: '' });
      assert.equal(noKey.ok, false);
      assert.equal(noKey.code, 'MISSING_API_KEY');
      assert.equal(CJK_RE.test(noKey.error), false, `${loc} missingApiKey leaked CJK: ${noKey.error}`);

      const badJson = await svc.testConnection({ model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' });
      assert.equal(badJson.ok, false);
      assert.equal(badJson.code, 'INVALID_JSON');
      assert.equal(CJK_RE.test(badJson.error), false, `${loc} invalidJson leaked CJK: ${badJson.error}`);
      assert.equal(CJK_RE.test(seenPrompt), false, `${loc} test probe leaked CJK: ${seenPrompt}`);

      svc.saveConfig({
        activeProfileId: 'empty-model',
        profiles: [{ id: 'empty-model', name: 'Empty', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test', model: '' }],
      });
      const noModel = await svc.testConnection({});
      assert.equal(noModel.ok, false);
      assert.equal(noModel.code, 'MISSING_MODEL');
      assert.equal(CJK_RE.test(noModel.error), false, `${loc} missingModel leaked CJK: ${noModel.error}`);
    }

    // vi and empty reply (length + normal) — use distinct subdir from loop above
    let finishReason = 'length';
    const viSvc = new ThoughtTranslatorService({
      configDir: path.join(tmp, 'vi-empty-reply'),
      language: 'vi',
      fetchImpl: async (_url, init) => {
        seenPrompt = JSON.parse(init.body)?.messages?.[0]?.content || '';
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ choices: [{ finish_reason: finishReason, message: { content: '' } }] }),
        };
      },
    });
    assert.equal(viSvc.loadStore().profiles[0].name, 'Hồ sơ chính tương thích OpenAI');
    const viEmptyLen = await viSvc.testConnection({ model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' });
    assert.equal(viEmptyLen.ok, false);
    assert.equal(viEmptyLen.code, 'EMPTY_REPLY_LENGTH');
    assert.ok(viEmptyLen.error.includes('token đầu ra'));
    assert.ok(seenPrompt.includes('Chỉ trả lời'));

    finishReason = 'stop';
    const viEmpty = await viSvc.testConnection({ model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' });
    assert.equal(viEmpty.ok, false);
    assert.equal(viEmpty.code, 'EMPTY_REPLY');
    assert.ok(viEmpty.error.includes('không trả về nội dung'));

    viSvc.saveConfig({
      activeProfileId: 'empty-model',
      profiles: [{ id: 'empty-model', name: 'Empty', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test', model: '' }],
    });
    const viMissing = await viSvc.testConnection({});
    assert.equal(viMissing.ok, false);
    assert.equal(viMissing.code, 'MISSING_MODEL');
    assert.ok(viMissing.error.includes('Model ID'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('SidebarStudioService localizes validation, sandbox, pickFolder, revealFolder and RPC errors across vi/en', async () => {
  const tmp = mkTmp('ag-sidebar-i18n-');
  try {
    // 1) validateSparkBoxName across locales
    const cases = [123, '', 'a'.repeat(81), '../bad', '.dot', 'bad<name>', 'CON'];
    for (const loc of CANONICAL_LOCALES) {
      for (const sample of cases) {
        const res = validateSparkBoxName(sample, loc);
        assert.equal(res.ok, false);
        assert.equal(CJK_RE.test(res.error), false, `validateSparkBoxName(${loc}) leaked CJK: ${res.error}`);
      }
    }
    assert.ok(validateSparkBoxName('', 'vi').error.includes('Tên thư mục'));
    assert.ok(validateSparkBoxName('', 'en').error.includes('Folder name'));

    // 2) SidebarStudioService instance in vi & en
    for (const loc of CANONICAL_LOCALES) {
      const dir = path.join(tmp, `sb-${loc}`);
      const sparkRoot = path.join(dir, 'spark');
      const knowledgeRoot = path.join(dir, 'knowledge');
      fs.mkdirSync(sparkRoot, { recursive: true });
      fs.writeFileSync(path.join(sparkRoot, 'occupied-file'), 'x', 'utf8');
      const svc = new SidebarStudioService({
        statePath: path.join(dir, 'state.json'),
        sparkRoot,
        knowledgeRoot,
        language: loc,
        platform: 'darwin',
        execFile: async () => {
          throw new Error('picker boom');
        },
      });
      try {
        const sameFile = await svc.handleRpcAction('create-spark-box', { name: 'occupied-file' });
        assert.equal(sameFile.ok, false);
        const unk = await svc.handleRpcAction('no-such-action', {});
        assert.equal(unk.ok, false);
        const badRev = await svc.revealFolder({ path: '' });
        assert.equal(badRev.ok, false);
        const notDir = await svc.revealFolder({ path: path.join(sparkRoot, 'occupied-file') });
        assert.equal(notDir.ok, false);
        const missing = await svc.revealFolder({ path: path.join(dir, 'nope') });
        assert.equal(missing.ok, false);
        const pickErr = await svc.pickFolder({});
        assert.equal(pickErr.ok, false);

        const msgs = [sameFile.error.message, unk.error.message, badRev.error, notDir.error, missing.error, pickErr.error];
        for (const m of msgs) assert.equal(CJK_RE.test(m), false, `sidebar(${loc}) leaked CJK: ${m}`);
        if (loc === 'vi') {
          assert.ok(sameFile.error.message.includes('tệp cùng tên'));
          assert.ok(unk.error.message.includes('không xác định'));
          assert.ok(badRev.error.includes('không hợp lệ'));
        }
      } finally {
        await svc.dispose();
      }
      const afterDispose = await svc.handleRpcAction('get-state', {});
      assert.equal(afterDispose.ok, false);
      assert.equal(CJK_RE.test(afterDispose.error.message), false, `disposed(${loc}) leaked CJK`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Storage guard actions, restore coordinator, telemetry-scope and conversation-archive localize errors & ASCII helper names', async () => {
  const tmp = mkTmp('ag-storage-i18n-');
  try {
    const convDir = path.join(tmp, 'conversations');
    const archiveDir = path.join(tmp, 'archives');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });

    // 1) storage-guard-actions & storage-guard-coordinator
    const mkUpd = (lang) => ({
      rootDir: ROOT,
      _archiveActionInFlight: false,
      _archiveScheduledAt: 0,
      getCdp: () => ({ readConfig: () => ({ language: lang }) }),
      getSessions: () => new Map(),
      invalidateStorageHealthCache: () => {},
    });

    for (const loc of CANONICAL_LOCALES) {
      const upd = mkUpd(loc);
      upd._archiveActionInFlight = true;
      const inProg = await handleStorageAction(upd, 'archive-and-restart', {}, { confirm: true });
      assert.equal(inProg.code, 'ARCHIVE_IN_PROGRESS');
      assert.equal(CJK_RE.test(inProg.error), false, `storage inProg(${loc}) leaked CJK: ${inProg.error}`);

      const restInProg = await handleRestoreArchiveAction(upd, { confirm: true }, { convDir, archiveDir });
      assert.equal(restInProg.code, 'ARCHIVE_IN_PROGRESS');
      assert.equal(CJK_RE.test(restInProg.error), false, `restore inProg(${loc}) leaked CJK: ${restInProg.error}`);

      upd._archiveActionInFlight = false;
      const restNoBatch = await handleRestoreArchiveAction(
        upd,
        { confirm: true },
        { convDir, archiveDir, forceBusy: true }
      );
      assert.equal(restNoBatch.code, 'NO_BATCH');
      assert.equal(CJK_RE.test(restNoBatch.error), false, `restore noBatch(${loc}) leaked CJK: ${restNoBatch.error}`);
    }

    const viUpd = mkUpd('vi');
    viUpd._archiveActionInFlight = true;
    const viInProg = await handleStorageAction(viUpd, 'archive-and-restart', {}, { confirm: true });
    assert.ok(viInProg.error.includes('lưu trữ hoặc khôi phục'));

    // 2) telemetry-scope.mjs (vi localized + retired locales fall back to en)
    for (const loc of ['en', 'vi', 'tr', 'ja', 'zh-CN']) {
      const fakeTel = {
        _getCdp: () => ({ readConfig: () => ({ language: loc }) }),
        getRendererRpcCandidates: () => [],
      };
      await assert.rejects(
        () => invokeRendererLsRpc(fakeTel, 'GetUserStatus', {}),
        (err) => {
          assert.equal(CJK_RE.test(err.message), false, `telemetry(${loc}) leaked CJK: ${err.message}`);
          if (loc === 'vi') assert.ok(err.message.includes('cửa sổ chính'));
          else assert.ok(err.message.includes('Waiting for Antigravity main window'));
          return true;
        }
      );
    }

    // 3) conversation-archive.mjs API + helper scripts (pure ASCII filenames & localized copy)
    const scriptPath = path.join(ROOT, 'sidecars', 'daemon', 'conversation-archive.mjs');
    const helpersEn = conversationArchive.writeHelperScripts({
      scriptPath,
      archiveDir,
      lang: 'en',
    });
    const archBase = path.basename(helpersEn.archiveScriptPath);
    const restBase = path.basename(helpersEn.restoreScriptPath);
    assert.equal(CJK_RE.test(archBase), false, `archive helper filename must be pure ASCII: ${archBase}`);
    assert.equal(CJK_RE.test(restBase), false, `restore helper filename must be pure ASCII: ${restBase}`);
    if (process.platform === 'win32') {
      assert.equal(archBase, 'archive-subagents.cmd');
      assert.equal(restBase, 'restore-latest-archive.cmd');
      const cmdContent = fs.readFileSync(helpersEn.archiveScriptPath, 'utf8');
      assert.equal(CJK_RE.test(cmdContent), false, 'English .cmd helper must contain 0 CJK chars');
      assert.ok(cmdContent.includes('--lang=en'));
    }

    for (const loc of CANONICAL_LOCALES) {
      const noIdx = conversationArchive.archiveConversations({ convDir, archiveDir, lang: loc, checkRunning: () => false });
      assert.equal(noIdx.code, 'NO_CATALOG_INDEX');
      assert.equal(CJK_RE.test(noIdx.error), false, `archiveConversations(${loc}) leaked CJK: ${noIdx.error}`);

      const restRun = conversationArchive.restoreArchiveBatch({ convDir, archiveDir, lang: loc, checkRunning: () => true });
      assert.equal(restRun.code, 'LANGUAGE_SERVER_RUNNING');
      assert.equal(CJK_RE.test(restRun.error), false, `restoreArchiveBatch(${loc}) leaked CJK: ${restRun.error}`);

      const quitRes = await conversationArchive.requestGracefulHostQuit(0, '', 'win32', { detailed: true, lang: loc });
      assert.equal(quitRes.code, 'MANUAL_QUIT_REQUIRED');
      assert.equal(CJK_RE.test(quitRes.message), false, `requestGracefulHostQuit(${loc}) leaked CJK: ${quitRes.message}`);

      const logs = [];
      const errs = [];
      await conversationArchive.executeCli(['--list-batches', `--lang=${loc}`], {
        convDir,
        archiveDir,
        log: (s) => logs.push(String(s)),
        error: (s) => errs.push(String(s)),
      });
      assert.equal(logs.length > 0, true);
      assert.equal(CJK_RE.test(logs.join('\n')), false, `CLI --list-batches(${loc}) leaked CJK: ${logs.join('\n')}`);
    }

    // CLI auto env detection (LANG=en_US.UTF-8 -> pure English)
    const envLogs = [];
    await conversationArchive.executeCli(['--list-batches'], {
      convDir,
      archiveDir,
      env: { LANG: 'en_US.UTF-8' },
      log: (s) => envLogs.push(String(s)),
    });
    assert.equal(CJK_RE.test(envLogs.join('\n')), false, `CLI env LANG=en_US leaked CJK: ${envLogs.join('\n')}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('tools/install-plugin.cjs self-check summary switches cleanly per locale and keeps vi+en bilingual fallback parity', () => {
  const sampleRes = {
    targetDir: '/tmp/agy-prism-studio',
    registrySynced: false,
    daemon: { pidVerified: true, pid: 1234 },
    live: { attachedPages: ['p1'] },
    shortcuts: { patched: ['a'], alreadySet: ['b'], skipped: ['c'], error: 'warn-msg' },
    launcher: { created: true, appPath: '/tmp/AGY Prism Studio.app' },
    selfCheck: {
      hasThoughtTranslator: true,
      hasWallpaperChannel: true,
      watcherInstalled: false,
      thoughtTranslateMode: 'off',
      bareAntigravityRunning: true,
    },
  };

  for (const loc of CANONICAL_LOCALES) {
    const out = installPlugin.formatInstallSelfCheckSummary(sampleRes, { lang: loc });
    assert.equal(CJK_RE.test(out), false, `install summary(${loc}) must contain 0 CJK chars:\n${out}`);
    assert.ok(out.includes('/tmp/agy-prism-studio'));
    assert.ok(out.includes('config.json'));
    assert.ok(out.includes('warn-msg'));
  }

  const enByEnv = installPlugin.formatInstallSelfCheckSummary(sampleRes, { env: { LANG: 'en_US.UTF-8' } });
  assert.equal(CJK_RE.test(enByEnv), false, `install summary(LANG=en_US) must contain 0 CJK chars:\n${enByEnv}`);
  assert.ok(enByEnv.includes('Self-Check Summary'));
  assert.ok(enByEnv.includes('skipped 1'));

  const viByEnv = installPlugin.formatInstallSelfCheckSummary(sampleRes, { env: { LANG: 'vi_VN.UTF-8' } });
  assert.ok(viByEnv.includes('Tóm tắt tự kiểm tra AGY Prism Studio'));
  assert.ok(viByEnv.includes('bỏ qua 1 mục do thiếu quyền'));
  assert.equal(viByEnv.includes('[EN]'), false, 'Single-locale vi summary should not dump [EN] block');

  // Legacy/retired locales fall back cleanly to English
  const zhFallback = installPlugin.formatInstallSelfCheckSummary(sampleRes, { lang: 'zh-CN' });
  assert.ok(zhFallback.includes('Self-Check Summary'));
  assert.equal(CJK_RE.test(zhFallback), false);

  // Legacy 1-arg call keeps vi + en bilingual compatibility
  const bilingual = installPlugin.formatInstallSelfCheckSummary(sampleRes);
  assert.ok(bilingual.includes('[VI]'));
  assert.ok(bilingual.includes('[EN]'));
  assert.ok(bilingual.includes('bỏ qua 1 mục do thiếu quyền'));
  assert.ok(bilingual.includes('skipped 1 due to permissions'));
  assert.ok(bilingual.includes('Could not update ~/.gemini/config/config.json'));
  assert.equal(CJK_RE.test(bilingual), false);

  // macOS launcher script branches NOT_FOUND_MSG by LOCALE_HINT instead of mixing languages into English alerts
  const macScript = installPlugin.generateMacosLauncherScript({ antigravityAppPath: '/Applications/Antigravity.app' });
  assert.equal(
    macScript.includes('Antigravity.app was not found in /Applications or ~/Applications.\\n\\n\u672a\u5728'),
    false,
    'macOS launcher NOT_FOUND_MSG must switch by LOCALE_HINT instead of hardcoding bilingual string'
  );
});
