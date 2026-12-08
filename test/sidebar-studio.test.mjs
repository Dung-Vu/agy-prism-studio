import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  SidebarStudioService,
  SIDEBAR_BINDING,
  SERVICE_SCHEMA_VERSION,
  ERROR_CODES,
  createStudioSandboxService,
  createSandboxHostAdapter,
  isPathInsideDir,
  validateSparkBoxName,
} from '../vendor/sidebar-studio/sidebar-service.mjs';

import {
  SCHEMA_VERSION,
  GREETING_POOLS,
  normalizeGreetingLang,
  formatGreeting,
  parseView,
  selectBackgroundBadge,
  sanitizeChatPolicy,
  cloneJsonSafe,
  applyProjectPermissionIsolation,
  restoreProjectPermissionBaseline,
} from '../vendor/sidebar-studio/state-machine.mjs';

import {
  createLiveHostAdapter,
  normalizeHostPathKey,
} from '../vendor/sidebar-studio/live-host-adapter.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SERVICE_FILE = path.resolve(__dirname, '../vendor/sidebar-studio/sidebar-service.mjs');
const STATE_MACHINE_FILE = path.resolve(__dirname, '../vendor/sidebar-studio/state-machine.mjs');
const LIVE_ADAPTER_FILE = path.resolve(__dirname, '../vendor/sidebar-studio/live-host-adapter.mjs');
const CLIENT_MODALS_FILE = path.resolve(__dirname, '../vendor/sidebar-studio/sidebar-client-modals.js');
const CLIENT_FILE = path.resolve(__dirname, '../vendor/sidebar-studio/sidebar-client.js');
const runSidebarClientWithModals = (clientSrc, ctx) => {
  vm.runInNewContext(fs.readFileSync(CLIENT_MODALS_FILE, 'utf8'), ctx);
  vm.runInNewContext(clientSrc, ctx);
};

function makeTempEnv(prefix = 'ag-prism-sbv2-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const statePath = path.join(root, 'config', 'agy-prism-studio-sidebar.json');
  const sparkRoot = path.join(root, 'spark-boxes');
  const knowledgeRoot = path.join(root, 'knowledge-space');
  return { root, statePath, sparkRoot, knowledgeRoot };
}

test('v2 SidebarStudioService initializes atomically (0600), enforces single-writer lock, and preserves corrupt/future files', async () => {
  const env = makeTempEnv('ag-prism-v2-init-');
  try {
    assert.equal(SIDEBAR_BINDING, '__agPrismSidebarCall');
    assert.equal(SERVICE_SCHEMA_VERSION, 2);
    assert.equal(SCHEMA_VERSION, 2);

    const svc = new SidebarStudioService({
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
    });
    const res = svc.getState();
    assert.equal(res.ok, true);
    assert.equal(res.snapshot.schemaVersion, 2);
    assert.equal(res.snapshot.activeMode, 'code');
    assert.deepEqual(res.snapshot.modeLastView, { code: '/', chat: '/' });
    assert.deepEqual(res.snapshot.chatDraft, { kind: 'knowledge', folderId: null, sparkProjectId: null });
    assert.deepEqual(res.snapshot.assignments, {});

    // Confirm atomic persistence, no leftover .tmp files, and POSIX mode 0600
    assert.equal(fs.existsSync(env.statePath), true);
    const siblings = fs.readdirSync(path.dirname(env.statePath));
    assert.equal(siblings.some((f) => f.endsWith('.tmp')), false);
    if (process.platform !== 'win32') {
      const mode = fs.statSync(env.statePath).mode & 0o777;
      assert.equal(mode, 0o600, 'POSIX persisted state file must have strict 0600 permissions');
    }

    // Single-writer lock guard: concurrent instance on the same path must throw BUSY
    assert.throws(
      () => new SidebarStudioService({ statePath: env.statePath, sparkRoot: env.sparkRoot }),
      (err) => err && err.code === ERROR_CODES.BUSY
    );

    await svc.dispose();
    assert.equal(fs.existsSync(`${env.statePath}.lock`), false, 'dispose must release writer lock');

    // Automatically reclaim stale orphan lock (non-existent PID)
    fs.writeFileSync(`${env.statePath}.lock`, JSON.stringify({ pid: 999999999, token: 'stale-lock' }), 'utf8');
    const svcRecovered = new SidebarStudioService({
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
    });
    assert.equal(svcRecovered.getState().ok, true);
    await svcRecovered.dispose();

    // Corrupt JSON: must preserve original corrupt bytes untouched and return diagnostic error
    const corruptBytes = '{corrupt-json-preserve-me';
    fs.writeFileSync(env.statePath, corruptBytes, 'utf8');
    const svcCorrupt = new SidebarStudioService({
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
    });
    const corruptState = svcCorrupt.getState();
    assert.equal(corruptState.ok, false);
    assert.equal(corruptState.error.code, ERROR_CODES.MIGRATION_FAILED);
    assert.equal((await svcCorrupt.updateCatalog({ health: 'ready', items: [] })).error?.code, ERROR_CODES.MIGRATION_FAILED);
    assert.equal(fs.readFileSync(env.statePath, 'utf8'), corruptBytes, 'Original corrupt JSON file must remain intact');
    await svcCorrupt.dispose();

    // Unknown future schema (schemaVersion=99): must also preserve original file and return UNSUPPORTED_SCHEMA
    const futureBytes = JSON.stringify({ schemaVersion: 99, activeMode: 'code' }, null, 2);
    fs.writeFileSync(env.statePath, futureBytes, 'utf8');
    const svcFuture = new SidebarStudioService({
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
    });
    const futureState = svcFuture.getState();
    assert.equal(futureState.ok, false);
    assert.equal(futureState.error.code, ERROR_CODES.UNSUPPORTED_SCHEMA);
    assert.equal(fs.readFileSync(env.statePath, 'utf8'), futureBytes, 'Future schema file must remain intact');
    await svcFuture.dispose();
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('v1 backup + lossless migration to v2 archives legacyV1, starts assignments empty, and rejects legacy v1 write actions', async () => {
  const env = makeTempEnv('ag-prism-v2-migrate-');
  try {
    fs.mkdirSync(path.dirname(env.statePath), { recursive: true });
    const v1Raw = {
      version: 1,
      activeSpace: 'spark',
      assignments: {
        'conv-old-know': 'knowledge',
        'conv-old-spark': 'spark',
        'conv-old-code': 'code',
      },
      pinnedIds: ['conv-old-know'],
      spaceThemes: {
        code: { palette: 'obsidian', accentTone: 'cobalt' },
        knowledge: { palette: 'claude', accentTone: 'iris', lightPreset: 'alabaster' },
        spark: { palette: 'warm', accentTone: 'amber' },
      },
      prefs: {
        hostModeSync: false,
        keepCustomizationsEntry: true,
        sparkRoot: env.sparkRoot,
        savedCodePermissionSnapshot: {
          permissionPreset: 'turbo',
          enableTerminalSandbox: false,
          nonWorkspaceFileAccessPolicy: 1,
          cascadeAutoExecutionPolicy: 3,
        },
      },
      classifiedAt: 1700000000000,
      updatedAt: 1700000001000,
    };
    const v1Text = JSON.stringify(v1Raw, null, 2) + '\n';
    fs.writeFileSync(env.statePath, v1Text, 'utf8');

    const svc = new SidebarStudioService({
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
    });

    // 1. Raw v1 bytes backed up intact before migration
    const bakPath = `${env.statePath}.v1.bak`;
    assert.equal(fs.existsSync(bakPath), true, 'Raw v1 backup must be written before migration');
    assert.equal(fs.readFileSync(bakPath, 'utf8'), v1Text);

    // 2. Verify v2 state: empty assignments, lossless prefs mapping, sanitized public snapshot
    const snapRes = svc.getState();
    assert.equal(snapRes.ok, true);
    assert.equal(snapRes.snapshot.schemaVersion, 2);
    assert.equal(snapRes.snapshot.activeMode, 'code');
    assert.deepEqual(snapRes.snapshot.assignments, {}, 'v2 assignments must start empty');
    assert.equal(snapRes.snapshot.prefs.hostModeSync, false);
    assert.equal(snapRes.snapshot.prefs.modeThemes.code.accentTone, 'cobalt');
    assert.equal(snapRes.snapshot.prefs.modeThemes.chat.palette, 'claude');
    const updatedPrefs = await svc.handleRpcAction('set-prefs', {
      patch: { hostModeSync: true, modeThemes: { chat: { palette: 'obsidian' } } },
    });
    assert.equal(updatedPrefs.result.prefs.hostModeSync, true);
    assert.deepEqual(updatedPrefs.result.prefs.modeThemes, snapRes.snapshot.prefs.modeThemes);
    assert.equal(Object.hasOwn(updatedPrefs.result.prefs, 'sparkRoot'), false);
    assert.equal(Object.hasOwn(updatedPrefs.result.prefs, 'knowledgeRoot'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(snapRes.snapshot, 'legacyV1'), false, 'Public snapshot must omit legacyV1');
    assert.equal(
      Object.prototype.hasOwnProperty.call(snapRes.snapshot.prefs, 'savedCodePermissionSnapshot'),
      false,
      'Public snapshot must omit savedCodePermissionSnapshot'
    );

    // 3. Persisted disk state retains full legacyV1 archive
    const persisted = JSON.parse(fs.readFileSync(env.statePath, 'utf8'));
    assert.equal(persisted.schemaVersion, 2);
    assert.deepEqual(persisted.legacyV1.assignments, v1Raw.assignments);
    assert.deepEqual(
      persisted.legacyV1.prefs.savedCodePermissionSnapshot,
      v1Raw.prefs.savedCodePermissionSnapshot
    );

    // 4. All legacy v1 3-space and global permission write actions return UNSUPPORTED_SCHEMA
    for (const legacyAct of ['set-active-space', 'set-assignment', 'bulk-assign', 'set-space-theme', 'classify-workspaces']) {
      const r = await svc.handleRpcAction(legacyAct, { space: 'spark' });
      assert.equal(r.ok, false, `${legacyAct} must be rejected in v2`);
      assert.equal(r.error.code, ERROR_CODES.UNSUPPORTED_SCHEMA);
    }
    const legacySnapWrite = await svc.handleRpcAction('set-prefs', {
      savedCodePermissionSnapshot: { permissionPreset: 'turbo' },
    });
    assert.equal(legacySnapWrite.ok, false);
    assert.equal(legacySnapWrite.error.code, ERROR_CODES.UNSUPPORTED_SCHEMA);

    await svc.dispose();
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('Phase 1 bipolar routing memory (/c/A -> Chat / -> /c/B -> Code /c/A), background badge priority & staleness, and atomic folder CRUD', async () => {
  const svc = createStudioSandboxService();
  try {
    const now = Date.now();
    await svc.applyFixture({
      catalog: {
        health: 'ready',
        items: [
          { cascadeId: 'code-A', title: 'Code Task A', status: 'running', statusStartedAt: now - 50000, updatedAt: now - 500 },
          { cascadeId: 'code-blocked', title: 'Approve Migration', status: 'blocked', statusStartedAt: now - 10000, updatedAt: now - 200 },
          { cascadeId: 'code-idle', title: 'Idle Code', status: 'idle', statusStartedAt: now - 80000, updatedAt: now - 1000 },
        ],
      },
    });

    const s0 = svc.getState().snapshot;
    const storeId = s0.storeId;

    // Navigate Code to /c/code-A
    const navA = await svc.handleRpc({
      version: 2,
      action: 'navigate',
      requestId: 'req-nav-a',
      storeId,
      baseRev: s0.rev,
      payload: { mode: 'code', view: '/c/code-A', navRev: s0.navRev },
    });
    assert.equal(navA.ok, true);
    assert.equal(navA.snapshot.currentView, '/c/code-A');
    assert.equal(navA.snapshot.modeLastView.code, '/c/code-A');

    // Switch to Chat -> lands on Chat '/', background badge reflects Code blocked > running (count=2, primary=code-blocked)
    const toChat = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-to-chat',
      storeId,
      baseRev: navA.rev,
      payload: { to: 'chat', navRev: navA.snapshot.navRev },
    });
    assert.equal(toChat.ok, true);
    assert.equal(toChat.snapshot.activeMode, 'chat');
    assert.equal(toChat.snapshot.currentView, '/');
    assert.equal(toChat.snapshot.modeLastView.code, '/c/code-A');
    assert.equal(toChat.snapshot.backgroundBadge.targetMode, 'code');
    assert.equal(toChat.snapshot.backgroundBadge.status, 'blocked');
    assert.equal(toChat.snapshot.backgroundBadge.count, 2);
    assert.equal(toChat.snapshot.backgroundBadge.primary.cascadeId, 'code-blocked');

    // Switching from Chat '/' back to Code and back to Chat preserves Chat '/' and Code '/c/code-A'
    const backCode = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-back-code-1',
      storeId,
      baseRev: toChat.rev,
      payload: { to: 'code', navRev: toChat.snapshot.navRev },
    });
    assert.equal(backCode.ok, true);
    assert.equal(backCode.snapshot.currentView, '/c/code-A');

    const backChat = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-back-chat-1',
      storeId,
      baseRev: backCode.rev,
      payload: { to: 'chat', navRev: backCode.snapshot.navRev },
    });
    assert.equal(backChat.ok, true);
    assert.equal(backChat.snapshot.currentView, '/');

    // Knowledge subfolder create/rename/collapse/draft-bind + first-send /c/B + atomic folder delete fallback to root
    const fCreate = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'req-kf-create',
      storeId,
      baseRev: backChat.rev,
      payload: { name: 'Architecture Notes' },
    });
    assert.equal(fCreate.ok, true);
    const folderId = fCreate.result.folder.id;

    const fRename = await svc.handleRpc({
      version: 2,
      action: 'rename-knowledge-folder',
      requestId: 'req-kf-rename',
      storeId,
      baseRev: fCreate.rev,
      payload: { folderId, name: 'Architecture & Design' },
    });
    assert.equal(fRename.ok, true);
    assert.equal(fRename.result.folder.name, 'Architecture & Design');

    const fCollapse = await svc.handleRpc({
      version: 2,
      action: 'set-knowledge-folder-collapsed',
      requestId: 'req-kf-collapse',
      storeId,
      baseRev: fRename.rev,
      payload: { folderId, collapsed: true },
    });
    assert.equal(fCollapse.ok, true);
    assert.equal(fCollapse.result.folder.collapsed, true);

    const setDraft = await svc.handleRpc({
      version: 2,
      action: 'set-chat-draft',
      requestId: 'req-draft-kf',
      storeId,
      baseRev: fCollapse.rev,
      payload: {
        draft: { kind: 'knowledge', folderId, sparkProjectId: null },
        navRev: fCollapse.snapshot.navRev,
        draftRev: fCollapse.snapshot.draftRev,
      },
    });
    assert.equal(setDraft.ok, true);
    assert.equal(setDraft.snapshot.chatDraft.folderId, folderId);

    // First send enters /c/B assigned to the Knowledge subfolder
    const firstChat = await svc.handleRpc({
      version: 2,
      action: 'send-chat-first',
      requestId: 'req-first-b',
      storeId,
      baseRev: setDraft.rev,
      payload: {
        navRev: setDraft.snapshot.navRev,
        draftRev: setDraft.snapshot.draftRev,
        message: 'Tóm tắt phương án kiến trúc hôm nay',
      },
    });
    assert.equal(firstChat.ok, true);
    assert.equal(firstChat.result.status, 'succeeded');
    const chatBId = firstChat.result.cascadeId;
    assert.equal(firstChat.snapshot.currentView, `/c/${chatBId}`);
    assert.equal(firstChat.snapshot.assignments[chatBId].placement.folderId, folderId);

    // Switch back to Code: restores /c/code-A
    const backCode2 = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-back-code-2',
      storeId,
      baseRev: firstChat.rev,
      payload: { to: 'code', navRev: firstChat.snapshot.navRev },
    });
    assert.equal(backCode2.ok, true);
    assert.equal(backCode2.snapshot.currentView, '/c/code-A');
    assert.equal(backCode2.snapshot.modeLastView.chat, `/c/${chatBId}`);

    // Switch back to Chat (/c/B), rebind draft to folderId on Chat '/', then delete folder to verify atomic root fallback & draftRev bump
    const toChat2 = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-to-chat-2',
      storeId,
      baseRev: backCode2.rev,
      payload: { to: 'chat', navRev: backCode2.snapshot.navRev },
    });
    assert.equal(toChat2.snapshot.currentView, `/c/${chatBId}`);

    const navChatHome = await svc.handleRpc({
      version: 2,
      action: 'navigate',
      requestId: 'req-chat-home',
      storeId,
      baseRev: toChat2.rev,
      payload: { mode: 'chat', view: '/', navRev: toChat2.snapshot.navRev },
    });
    const setDraftAgain = await svc.handleRpc({
      version: 2,
      action: 'set-chat-draft',
      requestId: 'req-draft-kf-2',
      storeId,
      baseRev: navChatHome.rev,
      payload: {
        draft: { kind: 'knowledge', folderId, sparkProjectId: null },
        navRev: navChatHome.snapshot.navRev,
        draftRev: navChatHome.snapshot.draftRev,
      },
    });
    const prevDraftRev = setDraftAgain.snapshot.draftRev;
    const fDelete = await svc.handleRpc({
      version: 2,
      action: 'delete-knowledge-folder',
      requestId: 'req-kf-del',
      storeId,
      baseRev: setDraftAgain.rev,
      payload: { folderId },
    });
    assert.equal(fDelete.ok, true);
    assert.equal(fDelete.result.movedSessions, 1);
    assert.equal(fDelete.result.draftUpdated, true);
    assert.equal(fDelete.snapshot.draftRev, prevDraftRev + 1);
    assert.equal(fDelete.snapshot.chatDraft.folderId, null);
    assert.equal(fDelete.snapshot.assignments[chatBId].placement.folderId, null);

    // Background badge jump: go directly from Chat to Code's blocked task code-blocked
    const jump = await svc.handleRpc({
      version: 2,
      action: 'open-background-task',
      requestId: 'req-jump-badge',
      storeId,
      baseRev: fDelete.rev,
      payload: { targetMode: 'code', cascadeId: 'code-blocked', navRev: fDelete.snapshot.navRev },
    });
    assert.equal(jump.ok, true);
    assert.equal(jump.snapshot.activeMode, 'code');
    assert.equal(jump.snapshot.currentView, '/c/code-blocked');

    // Stale badge jump: target no longer running/blocked returns BADGE_STALE
    const staleJump = await svc.handleRpc({
      version: 2,
      action: 'open-background-task',
      requestId: 'req-jump-stale',
      storeId,
      baseRev: jump.rev,
      payload: { targetMode: 'chat', cascadeId: chatBId, navRev: jump.snapshot.navRev },
    });
    assert.equal(staleJump.ok, false);
    assert.equal(staleJump.error.code, ERROR_CODES.BADGE_STALE);

    // Re-check parseView invalid path defenses
    for (const bad of ['', 'c/a', '/c/', '/c/a/b', '/c/%2e%2e', '/c/%2561', '/c/__proto__', '/c/a?x=1']) {
      assert.equal(parseView(bad).ok, false, `parseView(${bad}) must be rejected`);
    }
    assert.equal(selectBackgroundBadge(jump.snapshot, { health: 'loading', items: [] }), null);
  } finally {
    await svc.dispose();
  }
});

test('Single-writer serialization, requestId idempotency, IDEMPOTENCY_CONFLICT, and version guards (STALE_STATE/STALE_NAVIGATION/STALE_DRAFT)', async () => {
  const svc = createStudioSandboxService();
  try {
    const s0 = svc.getState().snapshot;

    // 1. Replay same requestId with identical payload: returns original receipt even after rev advances, without duplicating
    const r1 = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'idem-folder-1',
      storeId: s0.storeId,
      baseRev: s0.rev,
      payload: { name: 'Idempotent Folder' },
    });
    assert.equal(r1.ok, true);
    const createdFolderId = r1.result.folder.id;

    // Perform another write to advance rev
    const rOther = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'idem-folder-2',
      storeId: s0.storeId,
      baseRev: r1.rev,
      payload: { name: 'Another Folder' },
    });
    assert.equal(rOther.ok, true);

    // Replay idem-folder-1 with stale baseRev: checks persisted receipt before version guard and returns same folderId
    const replay = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'idem-folder-1',
      storeId: s0.storeId,
      baseRev: s0.rev,
      payload: { name: 'Idempotent Folder' },
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.result.folder.id, createdFolderId);
    assert.equal(replay.snapshot.knowledgeFolders.length, 2, 'Idempotent retry must not create duplicate folders');

    // 2. Same requestId with tampered payload or action -> IDEMPOTENCY_CONFLICT
    const conflict = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'idem-folder-1',
      storeId: s0.storeId,
      baseRev: rOther.rev,
      payload: { name: 'Tampered Name' },
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.error.code, ERROR_CODES.IDEMPOTENCY_CONFLICT);

    // 3. Version guards: wrong storeId / stale baseRev / stale navRev / stale draftRev
    const badStore = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'req-bad-store',
      storeId: 'store-wrong-id',
      baseRev: rOther.rev,
      payload: { name: 'X' },
    });
    assert.equal(badStore.ok, false);
    assert.equal(badStore.error.code, ERROR_CODES.STALE_STATE);

    const badRev = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'req-bad-rev',
      storeId: s0.storeId,
      baseRev: 0,
      payload: { name: 'X' },
    });
    assert.equal(badRev.ok, false);
    assert.equal(badRev.error.code, ERROR_CODES.STALE_STATE);

    const badNav = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-bad-nav',
      storeId: s0.storeId,
      baseRev: rOther.rev,
      payload: { to: 'chat', navRev: 999 },
    });
    assert.equal(badNav.ok, false);
    assert.equal(badNav.error.code, ERROR_CODES.STALE_NAVIGATION);

    const toChat = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-switch-chat',
      storeId: s0.storeId,
      baseRev: rOther.rev,
      payload: { to: 'chat', navRev: rOther.snapshot.navRev },
    });
    const badDraft = await svc.handleRpc({
      version: 2,
      action: 'set-chat-draft',
      requestId: 'req-bad-draft',
      storeId: s0.storeId,
      baseRev: toChat.rev,
      payload: { draft: { kind: 'spark', folderId: null, sparkProjectId: null }, navRev: toChat.snapshot.navRev, draftRev: 999 },
    });
    assert.equal(badDraft.ok, false);
    assert.equal(badDraft.error.code, ERROR_CODES.STALE_DRAFT);

    // 4. Single-writer concurrent queue: 10 concurrent writes lose zero updates
    const revBeforeBatch = toChat.rev;
    const batchResults = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        svc.handleRpcAction('create-knowledge-folder', {
          requestId: `batch-kf-${idx}`,
          name: `Concurrent Folder-${idx}`,
        })
      )
    );
    assert.equal(batchResults.every((r) => r.ok), true);
    const finalSnap = svc.getState().snapshot;
    assert.equal(finalSnap.rev, revBeforeBatch + 10);
    assert.equal(finalSnap.knowledgeFolders.length, 12);

    // 5. Prototype pollution key rejection
    const protoPayload = JSON.parse('{"name":"ok","__proto__":{"polluted":true}}');
    const protoRes = await svc.handleRpcAction('create-knowledge-folder', protoPayload);
    assert.equal(protoRes.ok, false);
    assert.equal(protoRes.error.code, ERROR_CODES.INVALID_ARGUMENT);
    assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted'), false);
  } finally {
    await svc.dispose();
  }
});

test('Phase 2 Spark lifecycle, create-spark-box traversal/symlink defense, ZERO global Code permission writes, sandbox degradation & unlink restore', async () => {
  const svc = createStudioSandboxService();
  try {
    // 1. create-spark-box valid name creation + reuse + traversal and symlink defense
    const okBox1 = await svc.handleRpcAction('create-spark-box', { name: 'Ý tưởng nháp 01_alpha-v2' });
    assert.equal(okBox1.ok, true);
    assert.equal(okBox1.result.created, true);
    assert.equal(typeof okBox1.result.selectionToken, 'string');
    assert.equal(Object.prototype.hasOwnProperty.call(okBox1.result, 'path'), false, 'v2 public receipt must not leak internal real path');

    const realBoxPath = path.join(svc.defaultSparkRoot, 'Ý tưởng nháp 01_alpha-v2');
    assert.equal(fs.existsSync(realBoxPath), true);
    assert.equal(isPathInsideDir(fs.realpathSync(svc.defaultSparkRoot), fs.realpathSync(realBoxPath), false), true);

    const okBox2 = await svc.handleRpcAction('create-spark-box', { name: 'Ý tưởng nháp 01_alpha-v2' });
    assert.equal(okBox2.ok, true);
    assert.equal(okBox2.result.created, false);

    for (const evil of ['', '   ', '.', '..', '../escape', '..\\escape', 'a/b', 'a\\b', 'C:evil', '.hidden', 'trailing.', 'foo..bar', 'CON', 'nul.txt', 'bad\0name', 'bad<name>', 'a'.repeat(81)]) {
      assert.equal(validateSparkBoxName(evil).ok, false);
      const r = await svc.handleRpcAction('create-spark-box', { name: evil });
      assert.equal(r.ok, false, `Malicious name ${JSON.stringify(evil)} must be blocked`);
    }

    // Symlink/junction escape defense
    const outsideDir = path.join(svc.sandboxRoot, 'outside-secret');
    fs.mkdirSync(outsideDir, { recursive: true });
    const escapeLink = path.join(svc.defaultSparkRoot, 'escape-link');
    let linkMade = false;
    try {
      fs.symlinkSync(outsideDir, escapeLink, process.platform === 'win32' ? 'junction' : 'dir');
      linkMade = true;
    } catch {
      linkMade = false;
    }
    if (linkMade) {
      const symRes = await svc.handleRpcAction('create-spark-box', { name: 'escape-link' });
      assert.equal(symRes.ok, false, 'Symlink/junction escape must be blocked');
    }

    // 2. pick-project-directory (cancel & select) + select-spark-project
    const pickCancel = await svc.handleRpcAction('pick-project-directory', { cancel: true });
    assert.equal(pickCancel.ok, true);
    assert.equal(pickCancel.result.cancelled, true);

    const s0 = svc.getState().snapshot;
    const toChat = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-sp-chat',
      storeId: s0.storeId,
      baseRev: s0.rev,
      payload: { to: 'chat', navRev: s0.navRev },
    });

    const selected = await svc.handleRpc({
      version: 2,
      action: 'select-spark-project',
      requestId: 'req-sp-select',
      storeId: s0.storeId,
      baseRev: toChat.rev,
      payload: {
        selectionToken: okBox2.result.selectionToken,
        navRev: toChat.snapshot.navRev,
        draftRev: toChat.snapshot.draftRev,
      },
    });
    assert.equal(selected.ok, true);
    assert.equal(selected.result.created, true);
    const sparkProjectId = selected.result.project.id;
    assert.equal(selected.snapshot.chatDraft.kind, 'spark');
    assert.equal(selected.snapshot.chatDraft.sparkProjectId, sparkProjectId);

    // Collapse Spark project
    const collapsed = await svc.handleRpc({
      version: 2,
      action: 'set-spark-project-collapsed',
      requestId: 'req-sp-collapse',
      storeId: s0.storeId,
      baseRev: selected.rev,
      payload: { sparkProjectId, collapsed: true },
    });
    assert.equal(collapsed.ok, true);
    assert.equal(collapsed.result.project.collapsed, true);

    // 3. When scope is not isolated (scopeIsolated=false), refuse permission writes and return PROJECT_SCOPE_CONFLICT
    await svc.applyFixture({ faults: { scopeIsolated: false } });
    const conflictSend = await svc.handleRpc({
      version: 2,
      action: 'send-chat-first',
      requestId: 'req-sp-scope-conflict',
      storeId: s0.storeId,
      baseRev: collapsed.rev,
      payload: {
        navRev: collapsed.snapshot.navRev,
        draftRev: collapsed.snapshot.draftRev,
        message: 'Should not write permissions',
      },
    });
    assert.equal(conflictSend.ok, false);
    assert.equal(conflictSend.error.code, ERROR_CODES.PROJECT_SCOPE_CONFLICT);
    assert.equal(svc.getPermissionAudit().projectPermissionWrites, 0, 'Must perform 0 writes on conflict');
    assert.equal(svc.getPermissionAudit().globalPermissionWrites, 0, 'Global permission writes must always be 0');

    // 4. Restore isolation with sandboxAvailable=false: Spark degrades safely while still applying execution and file policies
    await svc.applyFixture({
      faults: { scopeIsolated: true },
      capabilities: { sandboxAvailable: false },
    });
    const sendSpark = await svc.handleRpc({
      version: 2,
      action: 'send-chat-first',
      requestId: 'req-sp-send-degraded',
      storeId: s0.storeId,
      baseRev: svc.getState().rev,
      payload: {
        navRev: svc.getState().snapshot.navRev,
        draftRev: svc.getState().snapshot.draftRev,
        message: 'Giúp tôi lên kế hoạch một nguyên mẫu ý tưởng',
      },
    });
    assert.equal(sendSpark.ok, true);
    assert.equal(sendSpark.result.status, 'succeeded');
    assert.equal(sendSpark.result.degraded, true);
    const sparkChatId = sendSpark.result.cascadeId;

    // Zero-interference invariants: 0 global Code permission writes, global TURBO untouched, background TURBO session still running
    const audit = svc.getPermissionAudit();
    assert.equal(audit.globalPermissionWrites, 0, 'Must never modify global Code permissions (must be 0)');
    assert.equal(audit.globalCodeSettings.autoExecutionPolicy, 'turbo');
    assert.ok(audit.projectPermissionWrites >= 2, 'Only project-level setters may be written');
    assert.equal(audit.permissionAuditLog.every((e) => e.scope === 'project-only' && e.globalTouched === false), true);
    const codeRunning = svc.hostAdapter.getCatalog().items.find((it) => it.cascadeId === 'code-turbo-build');
    assert.equal(codeRunning.status, 'running', 'Background TURBO Code session must keep running undisturbed');

    // 5. Strict Code/Chat non-interop: any cross-mode migration (move-session-to-chat) is rejected without polluting assignments
    const moveCodeToChat = await svc.handleRpc({
      version: 2,
      action: 'move-session-to-chat',
      requestId: 'req-cross-forbid-1',
      storeId: s0.storeId,
      baseRev: sendSpark.rev,
      payload: { cascadeId: 'code-ci-review', placement: { kind: 'knowledge', folderId: null } },
    });
    assert.equal(moveCodeToChat.ok, false);
    assert.equal(moveCodeToChat.error.code, ERROR_CODES.INVALID_ARGUMENT);
    assert.equal(Object.prototype.hasOwnProperty.call(svc.getState().snapshot.assignments, 'code-ci-review'), false);

    // 6. unlink-spark-project: restores project baseline, keeps directory, moves session to Knowledge root with needs-rebind, then resume-chat-session restores ready
    const unlinkRes = await svc.handleRpc({
      version: 2,
      action: 'unlink-spark-project',
      requestId: 'req-sp-unlink',
      storeId: s0.storeId,
      baseRev: sendSpark.rev,
      payload: { sparkProjectId },
    });
    assert.equal(unlinkRes.ok, true);
    assert.equal(unlinkRes.result.status, 'succeeded');
    assert.equal(unlinkRes.result.permissionRestoreStatus, 'restored');
    assert.equal(fs.existsSync(realBoxPath), true, 'Unlink must never delete the physical directory');
    assert.equal(unlinkRes.snapshot.assignments[sparkChatId].placement.kind, 'knowledge');
    assert.equal(unlinkRes.snapshot.assignments[sparkChatId].placement.folderId, null);
    assert.equal(unlinkRes.snapshot.assignments[sparkChatId].continuation, 'needs-rebind');

    const resumeRes = await svc.handleRpc({
      version: 2,
      action: 'resume-chat-session',
      requestId: 'req-sp-resume',
      storeId: s0.storeId,
      baseRev: unlinkRes.rev,
      payload: { cascadeId: sparkChatId },
    });
    assert.equal(resumeRes.ok, true);
    assert.equal(resumeRes.snapshot.assignments[sparkChatId].continuation, 'ready');
    assert.equal(svc.hostAdapter.getCatalog().items.find((row) => row.cascadeId === sparkChatId).workspace, 'scope-knowledge-default');
    assert.equal(svc.getPermissionAudit().globalPermissionWrites, 0);
  } finally {
    await svc.dispose();
  }
});

test('WSL challenge explicit confirmation, operation sanitization, and crash-recovery (needs-input & needs-reconciliation & message-confirmed)', async () => {
  const env = makeTempEnv('ag-prism-v2-wsl-crash-');
  const hostAdapter = createSandboxHostAdapter(env.root);
  try {
    // 1. WSL explicit confirmation flow and forgery/replay blocking
    hostAdapter.setFaults({ requireWslConfirmation: true });
    const svc = new SidebarStudioService({
      sandboxMode: true,
      sandboxRoot: env.root,
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
      hostAdapter,
    });

    const s0 = svc.getState().snapshot;
    const toChat = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-wsl-chat',
      storeId: s0.storeId,
      baseRev: s0.rev,
      payload: { to: 'chat', navRev: s0.navRev },
    });

    const sendPaused = await svc.handleRpc({
      version: 2,
      action: 'send-chat-first',
      requestId: 'req-wsl-send',
      storeId: s0.storeId,
      baseRev: toChat.rev,
      payload: {
        navRev: toChat.snapshot.navRev,
        draftRev: toChat.snapshot.draftRev,
        message: 'First message requiring WSL confirmation',
      },
    });
    assert.equal(sendPaused.ok, true);
    assert.equal(sendPaused.result.status, 'awaiting-confirmation');
    const opId = sendPaused.result.operationId;

    const trusted = svc.getTrustedWslChallenge(opId);
    assert.ok(trusted && trusted.challenge);

    // Public snapshot and get-operation must never leak challenge, internal paths, or baseline
    const opView = await svc.handleRpcAction('get-operation', { operationId: opId });
    assert.equal(opView.ok, true);
    assert.equal(opView.result.status, 'awaiting-confirmation');
    assert.equal(JSON.stringify(opView).includes(trusted.challenge), false, 'get-operation must never leak WSL challenge');
    assert.equal(JSON.stringify(svc.getState()).includes(trusted.challenge), false, 'get-state must never leak WSL challenge');

    // Forged challenge must be rejected
    const badConfirm = await svc.handleRpc({
      version: 2,
      action: 'confirm-wsl',
      requestId: 'req-wsl-bad',
      storeId: s0.storeId,
      baseRev: sendPaused.rev,
      payload: { operationId: opId, challenge: 'forged-challenge' },
    });
    assert.equal(badConfirm.ok, false);
    assert.equal(badConfirm.error.code, ERROR_CODES.INVALID_ARGUMENT);

    // Valid challenge resumes execution and succeeds
    const okConfirm = await svc.handleRpc({
      version: 2,
      action: 'confirm-wsl',
      requestId: 'req-wsl-ok',
      storeId: s0.storeId,
      baseRev: sendPaused.rev,
      payload: { operationId: opId, challenge: trusted.challenge },
    });
    assert.equal(okConfirm.ok, true);
    assert.equal(okConfirm.result.status, 'succeeded');
    assert.ok(okConfirm.result.cascadeId);

    // One-time challenge cannot be replayed after consumption
    const replayConfirm = await svc.handleRpc({
      version: 2,
      action: 'confirm-wsl',
      requestId: 'req-wsl-replay',
      storeId: s0.storeId,
      baseRev: okConfirm.rev,
      payload: { operationId: opId, challenge: trusted.challenge },
    });
    assert.equal(replayConfirm.ok, false);

    // 2. Crash recovery: restart after session-created -> needs-input -> resubmit original message reusing same op
    hostAdapter.setFaults({ requireWslConfirmation: false, crashAfter: 'session-created' });
    const navHome = await svc.handleRpc({
      version: 2,
      action: 'navigate',
      requestId: 'req-nav-home-crash',
      storeId: s0.storeId,
      baseRev: okConfirm.rev,
      payload: { mode: 'chat', view: '/', navRev: okConfirm.snapshot.navRev },
    });
    const origMsg = 'Original message resubmitted after crash recovery';
    const crashedSend = await svc.handleRpc({
      version: 2,
      action: 'send-chat-first',
      requestId: 'req-crash-1',
      storeId: s0.storeId,
      baseRev: navHome.rev,
      payload: { navRev: navHome.snapshot.navRev, draftRev: navHome.snapshot.draftRev, message: origMsg },
    });
    assert.equal(crashedSend.ok, true);
    assert.equal(crashedSend.result.status, 'pending');
    const crashOpId = crashedSend.result.operationId;
    const reservedCid = crashedSend.result.cascadeId;
    await svc.dispose();

    // Simulate process restart with crash fault disabled
    hostAdapter.setFaults({ crashAfter: null });
    const svcRebooted = new SidebarStudioService({
      sandboxMode: true,
      sandboxRoot: env.root,
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
      hostAdapter,
    });
    const opAfterBoot = await svcRebooted.handleRpcAction('get-operation', { operationId: crashOpId });
    assert.equal(opAfterBoot.ok, true);
    assert.equal(opAfterBoot.result.status, 'needs-input');

    // Resubmitting a tampered message -> IDEMPOTENCY_CONFLICT
    const wrongMsg = await svcRebooted.handleRpcAction('send-chat-first', {
      resumeOperationId: crashOpId,
      message: 'Tampered different message',
    });
    assert.equal(wrongMsg.ok, false);
    assert.equal(wrongMsg.error.code, ERROR_CODES.IDEMPOTENCY_CONFLICT);

    // Resubmitting original message -> reuses same operation and cascadeId and succeeds
    const resumed = await svcRebooted.handleRpcAction('send-chat-first', {
      requestId: 'req-crash-resume',
      resumeOperationId: crashOpId,
      message: origMsg,
    });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.result.status, 'succeeded');
    assert.equal(resumed.result.cascadeId, reservedCid);

    // 3. Crash recovery: restart after delivering-message -> needs-reconciliation (blocks blind replay)
    hostAdapter.setFaults({ crashAfter: 'delivering-message' });
    const navHome2 = await svcRebooted.handleRpcAction('navigate', {
      mode: 'chat',
      view: '/',
      navRev: resumed.snapshot.navRev,
    });
    const ambSend = await svcRebooted.handleRpcAction('send-chat-first', {
      navRev: navHome2.snapshot.navRev,
      draftRev: navHome2.snapshot.draftRev,
      message: 'Crash mid-delivery test',
    });
    const ambOpId = ambSend.result.operationId;
    await svcRebooted.dispose();

    hostAdapter.setFaults({ crashAfter: null });
    const svcRebooted2 = new SidebarStudioService({
      sandboxMode: true,
      sandboxRoot: env.root,
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
      hostAdapter,
    });
    const ambOp = await svcRebooted2.handleRpcAction('get-operation', { operationId: ambOpId });
    assert.equal(ambOp.result.status, 'needs-reconciliation');
    await svcRebooted2.dispose();

    // 4. After external project permission change, restoreProjectPermissionBaseline refuses blind overwrite with NEEDS_RECONCILIATION
    const psp = hostAdapter.getProjectSettingsProvider();
    const applyRes = await applyProjectPermissionIsolation({
      kind: 'spark',
      scopeRef: 'scope-ext-test',
      projectSettingsProvider: psp,
      scopeIsolated: true,
      sandboxAvailable: true,
    });
    assert.equal(applyRes.ok, true);
    hostAdapter.mutateProjectSettingExternally('scope-ext-test', 'autoExecutionPolicy', 'turbo');
    const restoreBlocked = await restoreProjectPermissionBaseline({
      scopeRef: 'scope-ext-test',
      projectSettingsProvider: psp,
      baseline: applyRes.baseline,
      applied: applyRes.applied,
      scopeControlled: true,
    });
    assert.equal(restoreBlocked.ok, false);
    assert.equal(restoreBlocked.status, 'needs-reconciliation');
    assert.equal(restoreBlocked.error.code, ERROR_CODES.NEEDS_RECONCILIATION);
    assert.equal(hostAdapter.getAuditReport().globalPermissionWrites, 0);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('sandboxMode strictly isolates from real ~/.gemini/config and env overrides, disables native OS commands, and supports resetSandbox storeId rotation', async () => {
  const decoyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-decoy-cfg-'));
  const prevEnv = process.env.AG_PRISM_GEMINI_CONFIG_DIR;
  process.env.AG_PRISM_GEMINI_CONFIG_DIR = decoyDir;
  let execCalls = 0;
  const svc = createStudioSandboxService({
    execFile: async () => {
      execCalls += 1;
      return { stdout: '', stderr: '' };
    },
  });
  try {
    // Decoy real config directory must remain completely untouched
    assert.equal(fs.readdirSync(decoyDir).length, 0, 'sandboxMode must never read or write AG_PRISM_GEMINI_CONFIG_DIR');
    assert.equal(isPathInsideDir(os.tmpdir(), svc.statePath, false), true, 'sandboxMode state file must reside in temp dir');

    // Native pick-folder / reveal-folder processes are forbidden in sandboxMode
    const pf = await svc.handleRpcAction('pick-folder', {});
    assert.equal(pf.ok, false);
    assert.equal(pf.error.code, ERROR_CODES.CAPABILITY_UNAVAILABLE);
    const rf = await svc.handleRpcAction('reveal-folder', { path: svc.sandboxRoot });
    assert.equal(rf.ok, false);
    assert.equal(rf.error.code, ERROR_CODES.CAPABILITY_UNAVAILABLE);
    assert.equal(execCalls, 0);

    // resetSandbox rotates storeId so requests with the old storeId fail with STALE_STATE
    const oldStoreId = svc.getState().snapshot.storeId;
    const resetRes = await svc.resetSandbox();
    assert.equal(resetRes.ok, true);
    assert.notEqual(resetRes.snapshot.storeId, oldStoreId);

    const staleAfterReset = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'req-after-reset',
      storeId: oldStoreId,
      baseRev: 0,
      payload: { name: 'Stale' },
    });
    assert.equal(staleAfterReset.ok, false);
    assert.equal(staleAfterReset.error.code, ERROR_CODES.STALE_STATE);
  } finally {
    const ownedRoot = svc.sandboxRoot;
    await svc.dispose();
    assert.equal(fs.existsSync(ownedRoot), false, 'dispose must clean up sandboxMode owned temp root');
    if (prevEnv === undefined) delete process.env.AG_PRISM_GEMINI_CONFIG_DIR;
    else process.env.AG_PRISM_GEMINI_CONFIG_DIR = prevEnv;
    fs.rmSync(decoyDir, { recursive: true, force: true });
  }
});

test('non-sandbox pick-folder and reveal-folder invoke execFile safely with strict argument arrays and directory verification', async () => {
  const env = makeTempEnv('ag-prism-v2-cmd-');
  try {
    const validDir = path.join(env.root, 'Không gian làm việc Việt');
    fs.mkdirSync(validDir, { recursive: true });
    const sampleFile = path.join(validDir, 'a.txt');
    fs.writeFileSync(sampleFile, 'hi', 'utf8');

    const fakeWatcherExe = path.join(env.root, 'agy-prism-studio-watcher.exe');
    fs.writeFileSync(fakeWatcherExe, 'stub-exe', 'utf8');
    const calls = [];
    const mockExecFile = async (file, args, options) => {
      calls.push({ file, args, options });
      if (file === fakeWatcherExe) {
        return { stdout: Buffer.from(validDir, 'utf8').toString('base64'), stderr: '' };
      }
      if (file === '/usr/bin/osascript') {
        return { stdout: `${validDir}\n`, stderr: '' };
      }
      return { stdout: '', stderr: '' };
    };

    const svc = new SidebarStudioService({
      statePath: env.statePath,
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
      execFile: mockExecFile,
      watcherExePath: fakeWatcherExe,
    });

    const picked = await svc.handleRpcAction('pick-folder', { title: 'Chọn thư mục Spark', initialDir: validDir });
    assert.equal(picked.ok, true);
    assert.equal(picked.canceled, false);
    assert.equal(picked.path, validDir);
    assert.equal(calls.length, 1);
    if (process.platform === 'win32') {
      assert.equal(calls[0].file, fakeWatcherExe);
      assert.ok(calls[0].args.includes('--pick-folder'));
      assert.ok(calls[0].args.includes('--base64'));
    }

    // Windows dev fallback without installed watcher exe returns manualRequired cleanly with 0 PowerShell
    const noExeSvc = new SidebarStudioService({
      statePath: path.join(env.root, 'no-exe-state.json'),
      sparkRoot: env.sparkRoot,
      knowledgeRoot: env.knowledgeRoot,
      platform: 'win32',
      watcherExePath: null,
      execFile: async () => { throw new Error('must not spawn subprocess'); },
    });
    const noExeRes = await noExeSvc.handleRpcAction('pick-folder', { title: 'No exe fallback' });
    assert.equal(noExeRes.ok, false);
    assert.equal(noExeRes.manualRequired, true);
    assert.equal(noExeRes.code, 'manual-input-required');
    await noExeSvc.dispose();

    const revOk = await svc.handleRpcAction('reveal-folder', { path: validDir });
    assert.equal(revOk.ok, true);
    assert.equal(revOk.path, fs.realpathSync(validDir));
    assert.equal(calls.length, 2);

    const revMissing = await svc.handleRpcAction('reveal-folder', { path: path.join(env.root, 'no-such-dir') });
    assert.equal(revMissing.ok, false);
    const revFile = await svc.handleRpcAction('reveal-folder', { path: sampleFile });
    assert.equal(revFile.ok, false);
    assert.equal(calls.length, 2, 'Invalid directories or regular files must never spawn external processes');

    await svc.dispose();
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('Shared-with-code Spark project non-destructive protection (0 global & 0 project writes), audit logging, and safe unlink', async () => {
  const svc = createStudioSandboxService();
  try {
    const s0 = svc.getState().snapshot;
    const storeId = s0.storeId;

    // 1. Switch to Chat '/' and pick a sandbox preset directory shared with Code (agy-prism-studio)
    const toChat = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-sh-chat',
      storeId,
      baseRev: s0.rev,
      payload: { to: 'chat', navRev: s0.navRev },
    });
    assert.equal(toChat.ok, true);

    const pickedShared = await svc.handleRpcAction('pick-project-directory', { preset: 'shared-code-repo' });
    assert.equal(pickedShared.ok, true);
    assert.equal(pickedShared.result.cancelled, false);
    assert.equal(pickedShared.result.displayName, 'agy-prism-studio');
    assert.equal(pickedShared.result.sharedWithCode, true);
    assert.ok(pickedShared.result.selectionToken);

    const selected = await svc.handleRpc({
      version: 2,
      action: 'select-spark-project',
      requestId: 'req-sh-select',
      storeId,
      baseRev: toChat.rev,
      payload: {
        selectionToken: pickedShared.result.selectionToken,
        navRev: toChat.snapshot.navRev,
        draftRev: toChat.snapshot.draftRev,
      },
    });
    assert.equal(selected.ok, true);
    assert.equal(selected.result.sharedWithCode, true);
    assert.equal(selected.result.nonDestructive, true);
    const sharedProjId = selected.result.project.id;
    const projSnap = selected.snapshot.sparkProjects.find((p) => p.id === sharedProjId);
    assert.equal(projSnap.sharedWithCode, true);
    assert.equal(projSnap.nonDestructive, true);
    assert.equal(projSnap.permissionStatus, 'non-destructive-shared');

    // 2. First send in shared Spark project: succeeds without overwriting Code permissions (0 global, 0 project writes)
    const sent = await svc.handleRpc({
      version: 2,
      action: 'send-chat-first',
      requestId: 'req-sh-send',
      storeId,
      baseRev: selected.rev,
      payload: {
        navRev: selected.snapshot.navRev,
        draftRev: selected.snapshot.draftRev,
        message: 'Discuss architecture safely in shared repo',
      },
    });
    assert.equal(sent.ok, true);
    assert.equal(sent.result.status, 'succeeded');
    assert.equal(sent.result.sharedWithCode, true);
    assert.equal(sent.result.nonDestructive, true);
    assert.equal(sent.result.permissionStatus, 'non-destructive-shared');
    const sharedChatId = sent.result.cascadeId;

    const audit = svc.getPermissionAudit();
    assert.equal(audit.globalPermissionWrites, 0, 'Global permission writes on shared directory must always be 0');
    assert.equal(audit.projectPermissionWrites, 0, 'Non-destructive shared protection must not overwrite project permissions');
    assert.ok(audit.nonDestructiveGuardCount >= 2, 'Non-destructive shared guard must be recorded in permissionAuditLog');
    assert.equal(
      audit.permissionAuditLog.some((e) => e.scope === 'shared-non-destructive' && e.globalTouched === false && e.nonDestructive === true),
      true
    );
    assert.equal(audit.globalCodeSettings.autoExecutionPolicy, 'turbo');
    const codeRunning = svc.hostAdapter.getCatalog().items.find((it) => it.cascadeId === 'code-turbo-build');
    assert.equal(codeRunning.status, 'running', 'Background TURBO Code session must stay undisturbed during shared-repo first send');

    // 3. Unlink shared project: skips baseline restore (never overwrites Code permissions), moves session to Knowledge root with needs-rebind
    const unlinked = await svc.handleRpc({
      version: 2,
      action: 'unlink-spark-project',
      requestId: 'req-sh-unlink',
      storeId,
      baseRev: sent.rev,
      payload: { sparkProjectId: sharedProjId },
    });
    assert.equal(unlinked.ok, true);
    assert.equal(unlinked.result.permissionRestoreStatus, 'skipped-non-destructive');
    assert.equal(unlinked.snapshot.assignments[sharedChatId].placement.kind, 'knowledge');
    assert.equal(unlinked.snapshot.assignments[sharedChatId].continuation, 'needs-rebind');
    assert.equal(svc.getPermissionAudit().globalPermissionWrites, 0);
    assert.equal(svc.getPermissionAudit().projectPermissionWrites, 0);

    // 4. P1 fail-open regression guard: even if host isScopeIsolated() falsely reports true, shared dir short-circuits to 0 writes & 0 restores
    const envMisreport = makeTempEnv('ag-prism-p1-shared-');
    try {
      const misreportAdapter = createSandboxHostAdapter(envMisreport.root);
      misreportAdapter.isScopeIsolated = () => true;
      const svcMisreport = new SidebarStudioService({
        sandboxMode: true,
        sandboxRoot: envMisreport.root,
        statePath: envMisreport.statePath,
        sparkRoot: envMisreport.sparkRoot,
        knowledgeRoot: envMisreport.knowledgeRoot,
        hostAdapter: misreportAdapter,
      });
      try {
        const ms0 = svcMisreport.getState().snapshot;
        const mChat = await svcMisreport.handleRpc({
          version: 2,
          action: 'switch-mode',
          requestId: 'req-p1-chat',
          storeId: ms0.storeId,
          baseRev: ms0.rev,
          payload: { to: 'chat', navRev: ms0.navRev },
        });
        const mPick = await svcMisreport.handleRpcAction('pick-project-directory', { preset: 'shared-code-repo' });
        assert.equal(mPick.ok, true);
        assert.equal(mPick.result.sharedWithCode, true);

        const mSel = await svcMisreport.handleRpc({
          version: 2,
          action: 'select-spark-project',
          requestId: 'req-p1-sel',
          storeId: ms0.storeId,
          baseRev: mChat.rev,
          payload: {
            selectionToken: mPick.result.selectionToken,
            navRev: mChat.snapshot.navRev,
            draftRev: mChat.snapshot.draftRev,
          },
        });
        assert.equal(mSel.ok, true);
        const mProjId = mSel.result.project.id;

        const mSend = await svcMisreport.handleRpc({
          version: 2,
          action: 'send-chat-first',
          requestId: 'req-p1-send',
          storeId: ms0.storeId,
          baseRev: mSel.rev,
          payload: {
            navRev: mSel.snapshot.navRev,
            draftRev: mSel.snapshot.draftRev,
            message: 'Verify zero writes on shared dir when host misreports isScopeIsolated=true',
          },
        });
        assert.equal(mSend.ok, true);
        assert.equal(mSend.result.permissionStatus, 'non-destructive-shared');
        assert.equal(mSend.result.sharedWithCode, true);
        assert.equal(mSend.result.nonDestructive, true);
        assert.equal(svcMisreport.getPermissionAudit().projectPermissionWrites, 0, 'Shared dir must still perform 0 writes when isScopeIsolated misreports true');
        assert.equal(svcMisreport.getPermissionAudit().globalPermissionWrites, 0);

        const mUnlink = await svcMisreport.handleRpc({
          version: 2,
          action: 'unlink-spark-project',
          requestId: 'req-p1-unlink',
          storeId: ms0.storeId,
          baseRev: mSend.rev,
          payload: { sparkProjectId: mProjId },
        });
        assert.equal(mUnlink.ok, true);
        assert.equal(mUnlink.result.permissionRestoreStatus, 'skipped-non-destructive', 'Shared dir unlink must perform 0 restores');
        assert.equal(svcMisreport.getPermissionAudit().projectPermissionWrites, 0);
        assert.equal(svcMisreport.getPermissionAudit().globalPermissionWrites, 0);
      } finally {
        await svcMisreport.dispose();
      }
    } finally {
      fs.rmSync(envMisreport.root, { recursive: true, force: true });
    }
  } finally {
    await svc.dispose();
  }
});

test('Chat-only move-chat-session (drag/drop into folders, running Knowledge move allowed, cross-project BUSY), strict Code<->Chat non-interop, and vi + en GREETING_POOLS', async () => {
  const svc = createStudioSandboxService();
  try {
    const s0 = svc.getState().snapshot;
    const storeId = s0.storeId;

    // 1. vi + en GREETING_POOLS validation (0 CJK, 0 yue, retired locales normalize to en)
    const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
    for (const lang of ['vi', 'en']) {
      assert.ok(Array.isArray(GREETING_POOLS[lang].withUser) && GREETING_POOLS[lang].withUser.length > 0);
      assert.ok(Array.isArray(GREETING_POOLS[lang].anonymous) && GREETING_POOLS[lang].anonymous.length > 0);
      const named = formatGreeting(lang, 'Alex', 0);
      assert.equal(named.includes('Alex'), true, `${lang} named greeting must replace {user}`);
      assert.equal(CJK_RE.test(named), false, `${lang} named greeting must have 0 CJK`);
      const anon = formatGreeting(lang, '', 0);
      assert.equal(anon.includes('{user}'), false, `${lang} anonymous greeting must not leak placeholder`);
      assert.equal(CJK_RE.test(anon), false, `${lang} anonymous greeting must have 0 CJK`);
    }
    assert.equal(GREETING_POOLS.yue, undefined, 'Legacy yue greeting pool must be removed');
    assert.equal(normalizeGreetingLang('vi-VN'), 'vi');
    assert.equal(normalizeGreetingLang('vi'), 'vi');
    assert.equal(normalizeGreetingLang('en-US'), 'en');
    assert.equal(normalizeGreetingLang('zh-HK'), 'en');
    assert.equal(normalizeGreetingLang('yue'), 'en');
    assert.equal(normalizeGreetingLang('zh-yue'), 'en');
    assert.equal(normalizeGreetingLang('zh-CN'), 'en');
    assert.equal(normalizeGreetingLang('ja-JP'), 'en');
    assert.equal(normalizeGreetingLang('ko-KR'), 'en');
    assert.equal(normalizeGreetingLang('es-ES'), 'en');
    assert.equal(normalizeGreetingLang('fr-FR'), 'en');
    assert.equal(normalizeGreetingLang('de-DE'), 'en');

    // 2. Create 2 Knowledge folders + 1 standalone Spark project in Chat, and send first message at Knowledge root
    const toChat = await svc.handleRpc({
      version: 2,
      action: 'switch-mode',
      requestId: 'req-mv-chat',
      storeId,
      baseRev: s0.rev,
      payload: { to: 'chat', navRev: s0.navRev },
    });
    const f1 = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'req-mv-f1',
      storeId,
      baseRev: toChat.rev,
      payload: { name: 'Research Notes' },
    });
    const f2 = await svc.handleRpc({
      version: 2,
      action: 'create-knowledge-folder',
      requestId: 'req-mv-f2',
      storeId,
      baseRev: f1.rev,
      payload: { name: 'Spark Archive' },
    });
    const folder1Id = f1.result.folder.id;
    const folder2Id = f2.result.folder.id;

    const sent = await svc.handleRpc({
      version: 2,
      action: 'send-chat-first',
      requestId: 'req-mv-send',
      storeId,
      baseRev: f2.rev,
      payload: {
        navRev: f2.snapshot.navRev,
        draftRev: f2.snapshot.draftRev,
        message: 'Session for drag-organize and non-interop checks',
      },
    });
    assert.equal(sent.ok, true);
    const chatId = sent.result.cascadeId;
    assert.equal(sent.snapshot.currentView, `/c/${chatId}`);

    // Create and register a standalone Spark project (must return to Chat '/' first)
    const navHome = await svc.handleRpc({
      version: 2,
      action: 'navigate',
      requestId: 'req-mv-home',
      storeId,
      baseRev: sent.rev,
      payload: { mode: 'chat', view: '/', navRev: sent.snapshot.navRev },
    });
    const box = await svc.handleRpcAction('create-spark-box', { name: 'DragTargetBox' });
    const selProj = await svc.handleRpc({
      version: 2,
      action: 'select-spark-project',
      requestId: 'req-mv-sel-proj',
      storeId,
      baseRev: navHome.rev,
      payload: {
        selectionToken: box.result.selectionToken,
        navRev: navHome.snapshot.navRev,
        draftRev: navHome.snapshot.draftRev,
      },
    });
    const sparkProjId = selProj.result.project.id;

    // Mark session as running: dragging within Knowledge between folder1 and folder2 must succeed without blocking
    const liveItems = svc.hostAdapter.getCatalog().items.map((it) =>
      it.cascadeId === chatId ? { ...it, status: 'running' } : it
    );
    await svc.applyFixture({ catalog: { health: 'ready', items: liveItems } });

    const dragF1 = await svc.handleRpc({
      version: 2,
      action: 'move-chat-session',
      requestId: 'req-mv-drag-f1',
      storeId,
      baseRev: svc.getState().rev,
      payload: { cascadeId: chatId, folderId: folder1Id },
    });
    assert.equal(dragF1.ok, true);
    assert.equal(dragF1.result.moved, true);
    assert.equal(dragF1.snapshot.assignments[chatId].placement.folderId, folder1Id);

    const dragF2 = await svc.handleRpc({
      version: 2,
      action: 'move-chat-session',
      requestId: 'req-mv-drag-f2',
      storeId,
      baseRev: dragF1.rev,
      payload: { cascadeId: chatId, placement: { kind: 'knowledge', folderId: folder2Id } },
    });
    assert.equal(dragF2.ok, true);
    assert.equal(dragF2.snapshot.assignments[chatId].placement.folderId, folder2Id);

    // Moving a running session across projects into Spark returns BUSY; cross-mode move to Code is always INVALID_ARGUMENT
    const crossBusy = await svc.handleRpc({
      version: 2,
      action: 'move-chat-session',
      requestId: 'req-mv-cross-busy',
      storeId,
      baseRev: dragF2.rev,
      payload: { cascadeId: chatId, sparkProjectId: sparkProjId },
    });
    assert.equal(crossBusy.ok, false);
    assert.equal(crossBusy.error.code, ERROR_CODES.BUSY);

    const toCodeForbiddenRunning = await svc.handleRpc({
      version: 2,
      action: 'move-session-to-code',
      requestId: 'req-mv-code-forbid-1',
      storeId,
      baseRev: dragF2.rev,
      payload: { cascadeId: chatId },
    });
    assert.equal(toCodeForbiddenRunning.ok, false);
    assert.equal(toCodeForbiddenRunning.error.code, ERROR_CODES.INVALID_ARGUMENT);

    // Back to idle: cross-project move within Chat (to Spark and back to Knowledge root) succeeds, while Code<->Chat stays forbidden
    const idleItems = svc.hostAdapter.getCatalog().items.map((it) =>
      it.cascadeId === chatId ? { ...it, status: 'idle' } : it
    );
    await svc.applyFixture({ catalog: { health: 'ready', items: idleItems } });

    const crossOk = await svc.handleRpc({
      version: 2,
      action: 'move-chat-session',
      requestId: 'req-mv-cross-ok',
      storeId,
      baseRev: svc.getState().rev,
      payload: { cascadeId: chatId, sparkProjectId: sparkProjId },
    });
    assert.equal(crossOk.ok, true);
    assert.equal(crossOk.snapshot.assignments[chatId].placement.kind, 'spark');
    assert.equal(crossOk.snapshot.assignments[chatId].placement.sparkProjectId, sparkProjId);
    assert.equal(crossOk.snapshot.assignments[chatId].continuation, 'needs-rebind');

    const backToKnowRoot = await svc.handleRpc({
      version: 2,
      action: 'move-chat-session',
      requestId: 'req-mv-know-root',
      storeId,
      baseRev: crossOk.rev,
      payload: { cascadeId: chatId, placement: { kind: 'knowledge', folderId: null } },
    });
    assert.equal(backToKnowRoot.ok, true);
    assert.equal(backToKnowRoot.snapshot.assignments[chatId].placement.kind, 'knowledge');
    assert.equal(backToKnowRoot.snapshot.assignments[chatId].placement.folderId, null);

    const openInChat = await svc.handleRpc({
      version: 2,
      action: 'navigate',
      requestId: 'req-mv-open-chat',
      storeId,
      baseRev: backToKnowRoot.rev,
      payload: { mode: 'chat', view: `/c/${chatId}`, navRev: backToKnowRoot.snapshot.navRev },
    });
    assert.equal(openInChat.ok, true);
    assert.equal(openInChat.snapshot.currentView, `/c/${chatId}`);

    // Strict Code/Chat non-interop: calling move-session-to-code while idle is also rejected without altering Chat ownership or view
    const toCodeForbiddenIdle = await svc.handleRpc({
      version: 2,
      action: 'move-session-to-code',
      requestId: 'req-mv-code-forbid-2',
      storeId,
      baseRev: openInChat.rev,
      payload: { cascadeId: chatId },
    });
    assert.equal(toCodeForbiddenIdle.ok, false);
    assert.equal(toCodeForbiddenIdle.error.code, ERROR_CODES.INVALID_ARGUMENT);
    assert.equal(Object.prototype.hasOwnProperty.call(svc.getState().snapshot.assignments, chatId), true);
    assert.equal(svc.getState().snapshot.modeLastView.chat, `/c/${chatId}`);

    const toChatForbiddenIdle = await svc.handleRpc({
      version: 2,
      action: 'move-session-to-chat',
      requestId: 'req-mv-chat-forbid-2',
      storeId,
      baseRev: openInChat.rev,
      payload: { cascadeId: 'code-ci-review', placement: { kind: 'knowledge', folderId: null } },
    });
    assert.equal(toChatForbiddenIdle.ok, false);
    assert.equal(toChatForbiddenIdle.error.code, ERROR_CODES.INVALID_ARGUMENT);
    assert.equal(Object.prototype.hasOwnProperty.call(svc.getState().snapshot.assignments, 'code-ci-review'), false);
    assert.equal(svc.getPermissionAudit().globalPermissionWrites, 0);
  } finally {
    await svc.dispose();
  }
});

test('failed atomic replace preserves committed bytes and the queue accepts the next request', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  const before = fs.readFileSync(svc.statePath);
  const fault = t.mock.method(fs, 'renameSync', () => {
    throw Object.assign(new Error('simulated filesystem failure'), { code: 'EIO' });
  });
  try {
    const result = await svc.handleRpcAction('switch-mode', { to: 'chat' });
    assert.equal(result.error?.code, ERROR_CODES.PERSISTENCE_FAILED);
    assert.equal(svc.getSnapshot().activeMode, 'code');
    assert.deepEqual(fs.readFileSync(svc.statePath), before);
    assert.equal(fs.readdirSync(path.dirname(svc.statePath)).some((p) => p.endsWith('.tmp')), false);
  } finally {
    fault.mock.restore();
  }
  assert.equal((await svc.handleRpcAction('switch-mode', { to: 'chat' })).ok, true);
});

test('constructor releases writer lock when the initial save fails', (t) => {
  const env = makeTempEnv();
  t.after(() => fs.rmSync(env.root, { recursive: true, force: true }));
  const fsync = fs.fsyncSync;
  let calls = 0;
  const fail = t.mock.method(fs, 'fsyncSync', (fd) => {
    if (++calls === 2) throw new Error('simulated disk full');
    fsync(fd);
  });
  try {
    assert.throws(() => new SidebarStudioService(env), /simulated disk full/);
  } finally {
    fail.mock.restore();
  }
  assert.equal(fs.existsSync(`${env.statePath}.lock`), false);
});

test('expired WSL confirmation frees the draft without dispatching the old message', async (t) => {
  let now = 1000;
  const svc = createStudioSandboxService({ now: () => now });
  t.after(() => svc.dispose());
  svc.hostAdapter.setFaults({ requireWslConfirmation: true });
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const first = await svc.handleRpcAction('send-chat-first', { message: 'Awaiting confirmation' });
  assert.equal(first.result.status, 'awaiting-confirmation');
  now += 6 * 60 * 1000;
  const next = await svc.handleRpcAction('send-chat-first', { message: 'A fresh draft' });
  assert.equal(next.result?.status, 'awaiting-confirmation');
  assert.notEqual(next.result.operationId, first.result.operationId);
  const old = await svc.handleRpcAction('get-operation', { operationId: first.result.operationId });
  assert.equal(old.result.status, 'failed');
  assert.ok(old.rev > first.rev);
  assert.equal(svc.getPermissionAudit().projectPermissionWrites, 0);
});

test('restarting during WSL confirmation releases the draft and requires a fresh confirmation', async (t) => {
  const env = makeTempEnv();
  t.after(() => fs.rmSync(env.root, { recursive: true, force: true }));
  const options = { sandboxMode: true, sandboxRoot: env.root, ...env };
  const svc = new SidebarStudioService(options);
  let first;
  try {
    svc.hostAdapter.setFaults({ requireWslConfirmation: true });
    await svc.handleRpcAction('switch-mode', { to: 'chat' });
    first = await svc.handleRpcAction('send-chat-first', { requestId: 'confirmed-once', message: 'Awaiting confirmation' });
    assert.equal(first.result.status, 'awaiting-confirmation');
  } finally {
    await svc.dispose();
  }
  const reopened = new SidebarStudioService(options);
  t.after(() => reopened.dispose());
  reopened.hostAdapter.setFaults({ requireWslConfirmation: true });
  const old = await reopened.handleRpcAction('get-operation', { operationId: first.result.operationId });
  assert.equal(old.result.status, 'failed');
  const replay = await reopened.handleRpcAction('send-chat-first', { requestId: 'confirmed-once', message: 'Awaiting confirmation' });
  assert.equal(replay.ok, false);
  const next = await reopened.handleRpcAction('send-chat-first', { requestId: 'confirmed-fresh', message: 'Awaiting confirmation' });
  assert.equal(next.result?.status, 'awaiting-confirmation');
  assert.equal(reopened.getPermissionAudit().projectPermissionWrites, 0);
});

test('permission changes require a usable baseline and restoration preflights every field before writing', async () => {
  const baseline = { autoExecutionPolicy: 'ask', fileAccessPolicy: 'allow-all' };
  const applied = { autoExecutionPolicy: 'off', fileAccessPolicy: 'ask-outside' };
  const writes = [];
  const setters = {
    setProjectAutoExecutionPolicy: async (_scope, value) => writes.push(value),
    setProjectFileAccessPolicy: async (_scope, value) => writes.push(value),
  };
  const scopeRef = 'scope-fixture';
  for (const snapshot of [null, {}, { ...baseline, fileAccessPolicy: null }]) {
    const res = await applyProjectPermissionIsolation({ kind: 'spark', scopeRef, scopeIsolated: true,
      projectSettingsProvider: { ...setters, getProjectSettings: async () => snapshot } });
    assert.equal(res.status, 'needs-reconciliation');
  }
  for (const args of [
    { baseline: { autoExecutionPolicy: 'ask' }, projectSettingsProvider: { ...setters, getProjectSettings: async () => applied } },
    { baseline, projectSettingsProvider: setters },
    { baseline, projectSettingsProvider: { ...setters, getProjectSettings: async () => ({ autoExecutionPolicy: 'off' }) } },
  ]) {
    const res = await restoreProjectPermissionBaseline({ scopeRef, applied, scopeControlled: true, ...args });
    assert.equal(res.status, 'needs-reconciliation');
  }
  assert.deepEqual(writes, []);
  assert.equal((await restoreProjectPermissionBaseline({ scopeRef, baseline, applied, scopeControlled: true,
    projectSettingsProvider: { ...setters, getProjectSettings: async () => applied } })).status, 'restored');
  assert.deepEqual(writes, ['ask', 'allow-all']);
});

test('Spark directory creation replays the original outcome without allocating another token', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  const request = { requestId: 'spark-box-retry', payload: { name: 'Retry fixture' } };
  const created = await svc.handleRpcAction('create-spark-box', request);
  const replay = await svc.handleRpcAction('create-spark-box', request);
  assert.equal(created.result.created, true);
  assert.deepEqual(replay.result, created.result);
  const conflict = await svc.handleRpcAction('create-spark-box', { ...request, payload: { name: 'Other fixture' } });
  assert.equal(conflict.error?.code, ERROR_CODES.IDEMPOTENCY_CONFLICT);
});

test('reserved conversation IDs that already belong to a visible session are not delivered to', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  await svc.updateCatalog({ health: 'ready', items: [{ cascadeId: 'existing-session', title: 'Existing' }] });
  svc.hostAdapter.reserveSession = async () => ({ cascadeId: 'existing-session' });
  let deliveries = 0;
  svc.hostAdapter.deliverFirstMessage = async () => { deliveries++; return { status: 'received' }; };
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const res = await svc.handleRpcAction('send-chat-first', { message: 'New conversation' });
  assert.equal(res.ok, false);
  assert.equal(deliveries, 0);
  assert.deepEqual(svc.getSnapshot().assignments, {});
});

test('unlink preserves Code settings when the host reports the project is now shared', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const box = await svc.handleRpcAction('create-spark-box', { name: 'Later shared' });
  await svc.handleRpcAction('select-spark-project', { selectionToken: box.result.selectionToken });
  const projectId = svc.getSnapshot().chatDraft.sparkProjectId;
  assert.equal((await svc.handleRpcAction('send-chat-first', { message: 'Before sharing' })).ok, true);
  const before = svc.getPermissionAudit().projectPermissionWrites;
  svc.hostAdapter.isPathSharedWithCode = () => true;
  const result = await svc.handleRpcAction('unlink-spark-project', { sparkProjectId: projectId });
  assert.equal(result.result?.permissionRestoreStatus, 'skipped-non-destructive');
  assert.equal(svc.getPermissionAudit().projectPermissionWrites, before);
});

test('unrecognized host delivery outcomes never commit a conversation to Chat', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  svc.hostAdapter.deliverFirstMessage = async ({ cascadeId }) => ({ status: 'unrecognized', cascadeId });
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const result = await svc.handleRpcAction('send-chat-first', { message: 'Await delivery' });
  assert.equal(result.error?.code, ERROR_CODES.NEEDS_RECONCILIATION);
  assert.deepEqual(svc.getSnapshot().assignments, {});
});

test('healthy daemon Sidebar RPC preserves transport IDs and passes a single v2 envelope', async () => {
  const { PrismDaemon } = await import('../sidecars/daemon/main.mjs');
  const daemon = new PrismDaemon({ rootDir: ROOT_DIR, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, bundleCachePath: false });
  const calls = [];
  daemon._cdp = { readConfig: () => ({ sidebarStudio: 'on' }) };
  daemon.ensureSidebarService = async () => ({ handleRpc: async (request) => { calls.push(request); return { ok: true }; } });
  const responses = [];
  const entry = {
    sidebarHostVerified: true, mainFrameId: 'root-frame', hasFrameTree: true,
    contextFrames: new Map([[1, { isDefault: true, type: 'default', frameId: 'root-frame' }]]),
    session: { closed: false, send: async (_command, params) => { responses.push(params); } },
  };
  const id = 2 ** 32 + 10;
  const envelope = { version: 2, action: 'get-state', payload: {} };
  await daemon.handleBindingCall(entry, {
    name: SIDEBAR_BINDING, executionContextId: 1,
    payload: JSON.stringify({ id, ...envelope, input: envelope }),
  });
  assert.deepEqual(calls, [envelope]);
  assert.equal(responses[0].contextId, 1);
  assert.ok(responses[0].expression.includes(`b.resolve(${id}, r)`));
});

test('a transient ready catalog omission does not change permanent Chat ownership', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const sent = await svc.handleRpcAction('send-chat-first', { message: 'Retain ownership' });
  const { cascadeId } = sent.result;
  const original = svc.hostAdapter.getCatalog();
  await svc.updateCatalog({ health: 'ready', items: [] });
  assert.equal(svc.getSnapshot().currentView, '/');
  assert.equal(svc.getSnapshot().assignments[cascadeId]?.mode, 'chat');
  await svc.updateCatalog(original);
  assert.ok(svc.getSnapshot().chatAssignedIds.includes(cascadeId));
});

test('daemon mounts safe v2 Sidebar client and still refuses any legacy client containing global permission writers', async () => {
  const { PrismDaemon } = await import('../sidecars/daemon/main.mjs');
  const daemon = new PrismDaemon({ rootDir: ROOT_DIR, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, bundleCachePath: false });
  daemon._readCdpFileSig = () => null;
  daemon._cdp = {
    buildInjectExpression: () => 'main',
    buildSidebarStudioExpression: (meta, client) => ({ meta, client }),
  };
  daemon.rebuildBundle();
  // Real repo v2 sidebar-client.js passes safety guard (client === undefined means load default v2 client)
  assert.equal(daemon._hasSafeV2SidebarClientFile(), true);
  assert.equal(daemon.channelOrchestrator.getChannelExpr('sidebar').client, undefined);
  assert.equal(daemon.channelOrchestrator.getChannelExpr('sidebar').meta.serviceReady, false);

  // Daemon must hard-reject client files lacking v2 marker or calling legacy setPrefValues( (fall back to bridge-only client: '')
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-legacy-sb-'));
  try {
    const sbDir = path.join(legacyDir, 'vendor', 'sidebar-studio');
    fs.mkdirSync(sbDir, { recursive: true });
    fs.writeFileSync(
      path.join(sbDir, 'sidebar-client.js'),
      'const SIDEBAR_STUDIO_CLIENT_V2 = "2.0.0"; host.setPrefValues({ global: 1 });',
      'utf8'
    );
    daemon.channelOrchestrator.setRootDir(legacyDir);
    daemon.rebuildBundle();
    assert.equal(daemon._hasSafeV2SidebarClientFile(), false);
    assert.equal(daemon.channelOrchestrator.getChannelExpr('sidebar').client, '');

    fs.writeFileSync(path.join(sbDir, 'sidebar-client.js'), '// legacy v1 without marker', 'utf8');
    daemon.rebuildBundle();
    assert.equal(daemon._hasSafeV2SidebarClientFile(), false);
    assert.equal(daemon.channelOrchestrator.getChannelExpr('sidebar').client, '');
  } finally {
    fs.rmSync(legacyDir, { recursive: true, force: true });
  }
});

test('Sidebar daemon stop waits for initialization and disposes its service once', async () => {
  const { PrismDaemon } = await import('../sidecars/daemon/main.mjs');
  const daemon = new PrismDaemon({ rootDir: ROOT_DIR, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, bundleCachePath: false });
  daemon.detachAll = async () => {};
  daemon.releaseOwnership = () => {};
  let finish;
  let disposed = 0;
  daemon.channelOrchestrator.services._sidebarServicePromise = new Promise((resolve) => { finish = resolve; });
  const stopped = daemon.stop();
  await new Promise(setImmediate);
  daemon.channelOrchestrator.services.sidebarService = { dispose: async () => { disposed++; } };
  finish(daemon.channelOrchestrator.services.sidebarService);
  await stopped;
  assert.equal(disposed, 1);
  assert.equal(await daemon.ensureSidebarService(), null);
});

test('a confirmed first message survives restart and replays without redelivery', async () => {
  const env = makeTempEnv();
  const hostAdapter = createSandboxHostAdapter(env.root);
  const options = { ...env, sandboxMode: true, sandboxRoot: env.root, hostAdapter };
  let svc;
  try {
    svc = new SidebarStudioService(options);
    await svc.handleRpcAction('switch-mode', { to: 'chat' });
    hostAdapter.setFaults({ crashAfter: 'message-confirmed' });
    const request = { requestId: 'confirmed-recovery', message: 'Once only' };
    const pending = await svc.handleRpcAction('send-chat-first', request);
    assert.equal(pending.result.phase, 'message-confirmed');
    await svc.dispose();
    hostAdapter.setFaults({ crashAfter: null });
    svc = new SidebarStudioService(options);
    const replay = await svc.handleRpcAction('send-chat-first', request);
    assert.equal(replay.result?.status, 'succeeded');
    assert.equal(replay.result.cascadeId, pending.result.cascadeId);
    assert.equal(svc.getSnapshot().assignments[pending.result.cascadeId].mode, 'chat');
    assert.equal(svc.getPermissionAudit().projectPermissionWrites, 3);
  } finally {
    await svc?.dispose();
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('first-send records the original permission baseline before the first host write', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  const provider = svc.hostAdapter.getProjectSettingsProvider();
  const original = provider.setProjectAutoExecutionPolicy;
  let beforeWrite;
  provider.setProjectAutoExecutionPolicy = (scope, value) => {
    beforeWrite = JSON.parse(fs.readFileSync(svc.statePath, 'utf8'));
    return original(scope, value);
  };
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  assert.equal((await svc.handleRpcAction('send-chat-first', { message: 'Journal the baseline' })).ok, true);
  assert.equal(Object.values(beforeWrite.operations)[0].phase, 'applying-permissions');
  assert.equal(beforeWrite.projectScopes['scope-knowledge-default'].baseline.autoExecutionPolicy, 'ask');
});

test('a hidden or outdated catalog row cannot be opened as a background task', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  await svc.updateCatalog({ health: 'ready', items: [
    { cascadeId: 'code-task', status: 'idle', hidden: true, updatedAt: 20 },
    { cascadeId: 'code-task', status: 'running', updatedAt: 10 },
  ] });
  assert.equal(svc.getSnapshot().backgroundBadge, null);
  const result = await svc.handleRpcAction('open-background-task', { targetMode: 'code', cascadeId: 'code-task' });
  assert.equal(result.error?.code, ERROR_CODES.BADGE_STALE);
});

test('a rejected host reservation is resumable without wedging the service queue', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  const reserve = svc.hostAdapter.reserveSession;
  svc.hostAdapter.reserveSession = async () => { throw new Error('temporary host outage'); };
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const result = await svc.handleRpcAction('send-chat-first', { requestId: 'reserve-retry', message: 'Same message' });
  assert.equal(result.error?.code, ERROR_CODES.CAPABILITY_UNAVAILABLE);
  const [op] = svc.getSnapshot().pendingOperations;
  assert.equal(op.status, 'needs-input');
  svc.hostAdapter.reserveSession = reserve;
  const retried = await svc.handleRpcAction('send-chat-first', { resumeOperationId: op.operationId, message: 'Same message' });
  assert.equal(retried.result?.status, 'succeeded');
});

test('sidebar-studio modules enforce local source hygiene, zero global writes, and 7 performance CSS laws', () => {
  const files = [SERVICE_FILE, STATE_MACHINE_FILE, LIVE_ADAPTER_FILE, CLIENT_FILE];
  const banned = [
    new RegExp(['work', 'space_', 'program'].join(''), 'i'),
    new RegExp(['Users', 'Administrator'].join('\\\\'), 'i'),
    new RegExp(['AIza', 'Sy'].join('')),
    new RegExp(['\\bsk-', 'ant'].join('')),
    new RegExp(['\\bgh', 'p_'].join('')),
  ];
  for (const filePath of files) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(/\bexec\s*\(|\bexecSync\s*\(/.test(src), false, `${path.basename(filePath)} must not use exec/execSync`);
    assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(src), false, `${path.basename(filePath)} must not use eval/new Function`);
    assert.equal(/\.innerHTML\s*=|\.outerHTML\s*=/.test(src), false, `${path.basename(filePath)} must not use innerHTML/outerHTML`);
    for (const re of banned) {
      assert.equal(re.test(src), false, `${path.basename(filePath)} must not contain private paths or credentials (${re})`);
    }
  }
  const clientSrc = fs.readFileSync(CLIENT_FILE, 'utf8');
  assert.ok(clientSrc.includes('SIDEBAR_STUDIO_CLIENT_V2'), 'v2 client must carry SIDEBAR_STUDIO_CLIENT_V2 marker');
  assert.equal(/\bsetPrefValues?\s*\(/.test(clientSrc), false, 'v2 client must never call setPrefValue/setPrefValues');
  assert.equal(/:has\s*\(/.test(clientSrc), false, 'v2 client CSS must not use :has()');
  assert.equal(/\.isCollapsed\b/.test(clientSrc), false, 'v2 client must not access Selection.isCollapsed');
  assert.equal(/contain:\s*strict|contain:\s*content|contain:\s*layout/.test(clientSrc), false, 'Sidebar must not use contain: layout/strict/content');
  assert.ok(clientSrc.includes('contain:style'), 'Sidebar container must explicitly use contain:style');
  assert.ok(clientSrc.includes('content-visibility:hidden'), 'Hidden Chat home must use content-visibility:hidden');
  // Zero Emoji rule
  assert.equal(/\p{Extended_Pictographic}/u.test(clientSrc), false, 'v2 client source must not contain Emoji');
});

test('live-host-adapter normalizes Win32/WSL paths, matches real File ID, enforces project-only setters & 0 global writes', async () => {
  assert.equal(normalizeHostPathKey('C:\\Projects\\Demo\\'), 'c:/projects/demo');
  assert.equal(normalizeHostPathKey('/mnt/c/Projects/Demo/'), 'c:/projects/demo');
  assert.equal(normalizeHostPathKey('\\\\?\\D:\\Code\\App\\'), 'd:/code/app');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-live-adp-'));
  const codeDir = path.join(tmpDir, 'CodeRepo');
  const sparkOnlyDir = path.join(tmpDir, 'SparkOnly');
  fs.mkdirSync(codeDir, { recursive: true });
  fs.mkdirSync(sparkOnlyDir, { recursive: true });

  try {
    const pspWrites = [];
    const mockHostOps = {
      psp: {
        getProjectPermissionGrants: async ({ scopeRef }) => ({
          ok: true,
          grants: {
            autoExecutionPolicy: 'ask',
            fileAccessPolicy: 'ask-outside',
            internetPolicy: 'ask',
            sandboxMode: 'off',
            scopeRef,
          },
        }),
        setProjectAutoExecutionPolicy: async (args) => {
          pspWrites.push(['auto', args]);
          return { ok: true };
        },
        setProjectFileAccessPolicy: async (args) => {
          pspWrites.push(['file', args]);
          return { ok: true };
        },
        setProjectInternetPolicy: async (args) => {
          pspWrites.push(['net', args]);
          return { ok: true };
        },
        setProjectSandboxMode: async (args) => {
          pspWrites.push(['sandbox', args]);
          return { ok: true };
        },
      },
      deliverFirstMessage: async () => ({ status: 'weird-status' }),
      rebindSession: async ({ cascadeId, scopeRef }) => ({ ok: true, cascadeId: 'wrong-id', scopeRef }),
    };

    const adapter = createLiveHostAdapter({
      evaluateInHost: async (expr) => {
        const sandbox = { window: { __agPrismSidebarHostOps: mockHostOps } };
        return await vm.runInNewContext(expr, sandbox);
      },
    });

    assert.equal(adapter.getProjectSettingsProvider(), null, 'Must not expose PSP before projectPermissions=true is synced');
    adapter.syncFromRenderer({
      catalog: { health: 'ready', items: [{ cascadeId: 'c1', title: 'Code 1', status: 'idle', workspacePath: codeDir }] },
      codeWorkspacePaths: [codeDir],
      capabilities: { projectPermissions: true, sessionRebind: true, sandboxAvailable: true, wslAvailable: false },
    });

    assert.equal(adapter.isPathSharedWithCode(codeDir), true);
    const upperCodeDir = codeDir.toUpperCase();
    let isCaseInsensitiveFs = process.platform === 'win32';
    if (!isCaseInsensitiveFs) {
      try {
        const stOrig = fs.statSync(codeDir);
        const stUpper = fs.statSync(upperCodeDir);
        isCaseInsensitiveFs = stOrig.dev === stUpper.dev && stOrig.ino === stUpper.ino;
      } catch {
        isCaseInsensitiveFs = false;
      }
    }
    assert.equal(adapter.isPathSharedWithCode(upperCodeDir), isCaseInsensitiveFs);
    assert.equal(adapter.isPathSharedWithCode(sparkOnlyDir), false);

    // After syncing a Win32 drive path, its equivalent WSL /mnt/<drive>/... path must also be recognized as shared
    if (process.platform === 'win32') {
      const m = /^([a-zA-Z]):[\\/](.*)$/.exec(codeDir);
      if (m) {
        const wslEquivalent = `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
        assert.equal(adapter.isPathSharedWithCode(wslEquivalent), true, 'Equivalent WSL path must be detected as shared with Code');
      }
    }

    const psp = adapter.getProjectSettingsProvider();
    assert.ok(psp);
    const grants = await psp.getProjectPermissionGrants('scope-spark-1');
    assert.equal(grants.autoExecutionPolicy, 'ask');
    await psp.setProjectAutoExecutionPolicy('scope-spark-1', 'off');
    await psp.setProjectFileAccessPolicy('scope-spark-1', 'ask-outside');
    await assert.rejects(() => psp.setProjectAutoExecutionPolicy('scope-spark-1', 'dangerous-value'), /Disallowed policy value/);
    await assert.rejects(() => psp.setProjectAutoExecutionPolicy('global', 'off'), /reserved global scopeRef/);

    // Nested subdirectories under a Code project must also be conservatively detected as shared
    assert.equal(adapter.isPathSharedWithCode(path.join(codeDir, 'packages', 'sub')), true);

    // Unknown delivery receipts degrade to ambiguous; mismatched rebind IDs reject; contradictory checkDeliveryStatus stays undecided
    const deliv = await adapter.deliverFirstMessage({ idempotencyKey: 'k1', cascadeId: 'c-new', message: 'hi' });
    assert.equal(deliv.status, 'ambiguous');
    mockHostOps.deliverFirstMessage = async () => ({ status: 'not-received', cascadeId: 'other-cid' });
    const delivMismatch = await adapter.deliverFirstMessage({ idempotencyKey: 'k2', cascadeId: 'c-new', message: 'hi' });
    assert.equal(delivMismatch.status, 'ambiguous');
    mockHostOps.checkDeliveryStatus = async ({ cascadeId }) => ({ ok: true, cascadeId, delivered: true, confirmedNotReceived: true });
    const chkConflict = await adapter.checkDeliveryStatus({ idempotencyKey: 'k2', cascadeId: 'c-new' });
    assert.equal(chkConflict.delivered, false);
    assert.equal(chkConflict.confirmedNotReceived, false);
    const rebind = await adapter.rebindSession({ cascadeId: 'c1', scopeRef: 'scope-spark-1', placement: {} });
    assert.equal(rebind.ok, false);

    const audit = adapter.getAuditReport();
    assert.equal(audit.globalPermissionWrites, 0);
    assert.equal(audit.projectPermissionWrites, 2);
    assert.equal(pspWrites.length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sidebar-service rejects v2-shaped persisted JSON missing explicit schemaVersion and supports non-sandbox sync-catalog', async () => {
  const env = makeTempEnv('ag-prism-noschema-');
  try {
    fs.mkdirSync(path.dirname(env.statePath), { recursive: true });
    for (const badPayload of [
      { activeMode: 'chat', modeLastView: { code: '/', chat: '/' }, knowledgeFolders: [{ id: 'f1', name: 'Notes' }] },
      { version: 2, activeMode: 'chat', knowledgeFolders: [] },
      { schemaVersion: '2', activeMode: 'chat', knowledgeFolders: [] },
      { schemaVersion: '3', activeMode: 'chat' },
    ]) {
      const rawBad = JSON.stringify(badPayload);
      fs.writeFileSync(env.statePath, rawBad, 'utf8');
      const svc = new SidebarStudioService(env);
      try {
        const diag = svc.getBootDiagnostic();
        assert.ok(diag && diag.code === ERROR_CODES.INVALID_ARGUMENT, `Invalid or missing schemaVersion must be rejected: ${rawBad}`);
        assert.equal(fs.readFileSync(env.statePath, 'utf8'), rawBad, 'Original file bytes must remain intact without overwrite');
      } finally {
        await svc.dispose();
      }
    }
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }

  // Non-sandbox sync-catalog updates liveHostAdapter; sandboxMode ignores sync-catalog
  const env2 = makeTempEnv('ag-prism-synccat-');
  try {
    const adapter = createLiveHostAdapter();
    const svcLive = new SidebarStudioService({ ...env2, hostAdapter: adapter });
    try {
      const res = await svcLive.handleRpc({
        version: 2,
        action: 'sync-catalog',
        payload: {
          catalog: { health: 'ready', items: [{ cascadeId: 'live-1', title: 'Live Task', status: 'running' }] },
          capabilities: { projectPermissions: true },
        },
      });
      assert.equal(res.ok, true);
      assert.equal(adapter.getCatalog().items.length, 1);
      assert.equal(adapter.getCapabilities().projectPermissions, true);
    } finally {
      await svcLive.dispose();
    }

    const sandboxSvc = createStudioSandboxService();
    try {
      const beforeItems = sandboxSvc.hostAdapter.getCatalog().items.length;
      assert.ok(beforeItems > 0);
      const ignored = await sandboxSvc.handleRpcAction('sync-catalog', {
        catalog: { health: 'ready', items: [] },
      });
      assert.equal(ignored.ok, true);
      assert.equal(sandboxSvc.hostAdapter.getCatalog().items.length, beforeItems, 'sandboxMode must ignore sync-catalog');
    } finally {
      await sandboxSvc.dispose();
    }
  } finally {
    fs.rmSync(env2.root, { recursive: true, force: true });
  }
});

test('v2 sidebar-client enforces zero-empty-screen circuit breaker, honest non-fake session reservation, PSP proxy, and clean destroy', async () => {
  const clientSrc = fs.readFileSync(CLIENT_FILE, 'utf8');
  assert.doesNotThrow(() => new vm.Script(clientSrc));

  // Minimal DOM mock to verify circuit breaker, PSP proxy, and atomic destroy()
  function makeEl(tag) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeName: String(tag).toUpperCase(),
      id: '',
      textContent: '',
      value: '',
      style: {},
      children: [],
      parentElement: null,
      get firstChild() { return this.children[0] || null; },
      get firstElementChild() { return this.children[0] || null; },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(child) {
        if (child.parentElement) child.parentElement.removeChild(child);
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentElement) child.parentElement.removeChild(child);
        child.parentElement = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        child.parentElement = null;
        return child;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      click() {
        const arr = listeners.get('click') || [];
        for (const fn of arr) fn({ stopPropagation() {}, preventDefault() {}, target: this });
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (!arr) return;
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      },
      contains(target) {
        let cur = target;
        while (cur) { if (cur === this) return true; cur = cur.parentElement; }
        return false;
      },
      getBoundingClientRect() { return { left: 0, top: 0, right: 256, bottom: 720, width: 256, height: 720 }; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (sel.includes('conversation-row-sidebar') && c.getAttribute('data-testid') === 'conversation-row-sidebar') out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  }

  const head = makeEl('head');
  const body = makeEl('body');
  const rootEl = makeEl('div');
  rootEl.setAttribute('id', 'root');
  const layout = makeEl('div');
  const nativeSb = makeEl('aside');
  nativeSb.setAttribute('data-testid', 'conversation-list-sidebar');
  const nativeRow = makeEl('button');
  nativeRow.setAttribute('data-testid', 'conversation-row-sidebar');
  nativeSb.appendChild(nativeRow);
  layout.appendChild(nativeSb);
  const mainEl = makeEl('main');
  layout.appendChild(mainEl);
  rootEl.appendChild(layout);
  body.appendChild(rootEl);

  const pspCalls = [];
  const routerNavCalls = [];
  const fakeSummaries = {};
  const fakeStore = {
    getState: () => ({
      trajectorySummaries: { summaries: fakeSummaries },
      models: {
        visibleModelConfigs: [
          { label: 'Gemini 4 Neon (High)', tagDescription: 'For most deep reasoning and complex problems' },
          { label: 'Gemini 4 Neon (XHigh)', tagDescription: 'For most deep reasoning and complex problems' },
          { label: 'Gemini 4 Carbon (High)', tagDescription: 'For your hardest, long-horizon tasks' },
          { label: 'Gemini 4 Argon (High)', tagDescription: 'The original Gemini 4 model for advanced workflows' },
          { label: 'Gemini 4 Hydrogen (XHigh)', tagDescription: 'For speed and efficiency in execution tasks' },
          { label: 'Gemini 3.8 Flash (Medium)', tagDescription: '' },
          { label: 'Orchestrator (Neon)', tagDescription: 'Should be excluded' },
          { label: 'Claude Opus 5.5 (High)', tagDescription: 'Should be excluded' },
          { label: 'GPT-OSS 120B (Medium)', tagDescription: 'Should be excluded' },
        ],
      },
    }),
    subscribe: () => () => {},
  };
  const fakeRouter = {
    state: { location: { pathname: '/' } },
    navigate: (arg) => { routerNavCalls.push(arg); },
    subscribe: () => () => {},
  };
  const fakePsp = {
    getProjectPermissionGrants: async () => ({ autoExecutionPolicy: 'ask', fileAccessPolicy: 'ask-outside' }),
    setProjectAutoExecutionPolicy: async (s, v) => { pspCalls.push(['auto', s, v]); },
    setProjectFileAccessPolicy: async (s, v) => { pspCalls.push(['file', s, v]); },
  };
  // Mount React Fiber chain for read-only discovery
  rootEl.__reactFiber$test = {
    tag: 10,
    memoizedProps: { value: { store: fakeStore } },
    child: {
      tag: 10,
      memoizedProps: { value: { getState: () => ({ projectSettingsProvider: fakePsp }), onDidChange: () => () => {} } },
      child: {
        tag: 10,
        memoizedProps: { value: fakeRouter },
      },
    },
  };

  const docEl = makeEl('html');
  const doc = {
    head,
    body,
    documentElement: docEl,
    hidden: false,
    activeElement: null,
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    importNode: (n) => n,
    getElementById: (id) => {
      const find = (n) => {
        if (n.id === id) return n;
        for (const c of n.children) { const r = find(c); if (r) return r; }
        return null;
      };
      return find(head) || find(body);
    },
    querySelector: (sel) => {
      if (sel === '[data-testid="conversation-list-sidebar"]') return nativeSb;
      if (sel === 'main') return mainEl;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let activeSnap = {
    schemaVersion: 2,
    storeId: 'store-vm',
    rev: 1,
    navRev: 1,
    draftRev: 1,
    activeMode: 'code',
    currentView: '/',
    chatDraft: { kind: 'knowledge', folderId: null, sparkProjectId: null },
    assignments: {},
    knowledgeFolders: [],
    sparkProjects: [],
    chatSidebar: {
      knowledge: { rootItems: [{ cascadeId: 'chat-demo-1', title: 'Chat Demo', status: 'idle' }], folders: [] },
      spark: { projects: [] },
    },
  };

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    document: doc,
    navigator: { language: 'zh-CN' },
    getComputedStyle: () => ({ position: 'static' }),
    __agPrismSidebarBridge: {
      isOnline: () => true,
      call: async (req) => {
        if (req.action === 'switch-mode') {
          activeSnap = { ...activeSnap, activeMode: req.payload.to, rev: activeSnap.rev + 1 };
          return { ok: true, result: { view: req.payload.to === 'chat' ? '/c/chat-demo-1' : '/' }, snapshot: activeSnap };
        }
        return { ok: true, snapshot: activeSnap };
      },
    },
    setTimeout,
    clearTimeout,
  };
  win.window = win;
  win.globalThis = win;

  runSidebarClientWithModals(clientSrc, {
    window: win,
    globalThis: win,
    document: doc,
    navigator: win.navigator,
    getComputedStyle: win.getComputedStyle,
    setTimeout,
    clearTimeout,
  });

  // When Beta toggle is off by default: do not engage, mount top Code/Chat dock, or hide native sidebar
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(win.__agPrismSidebar.getState().engaged, false, 'Must not engage sidebar when Beta toggle is off');
  assert.equal(nativeSb.classList.contains('ag-prism-sb-native-hidden'), false, 'Must not hide native sidebar when off');
  assert.equal(layout.children.find((c) => c.getAttribute('data-testid') === 'prism-bipolar-mode-dock'), undefined, 'Must not mount top Code/Chat dock when off');

  // Enable Beta toggle while native sidebar has 1 row and fakeSummaries is empty -> circuit breaker trips and never hides native sidebar
  win.__agPrismSidebar.sync({ sidebarStudio: 'on' });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(win.__agPrismSidebar.getState().circuitTripped, true, 'Circuit breaker must trip when catalog is empty while native rows exist');
  assert.equal(win.__agPrismSidebar.getState().engaged, false);
  assert.equal(nativeSb.classList.contains('ag-prism-sb-native-hidden'), false, 'Must not hide native sidebar while circuit breaker is tripped');

  // Dynamic model catalog: includes the 5 pure Gemini models (including Neon & 3.8 Flash), excluding Orchestrator / Claude / GPT-OSS
  assert.deepEqual(Array.from(win.__agPrismSidebar.getState().models), [
    'Gemini 4 Neon',
    'Gemini 4 Carbon',
    'Gemini 4 Argon',
    'Gemini 4 Hydrogen',
    'Gemini 3.8 Flash',
  ]);

  // Without real host reservation API, reserveSession must fail honestly instead of faking a chat-... ID
  const resv = await win.__agPrismSidebarHostOps.reserveSession({ idempotencyKey: 'k1', scopeRef: 's1', kind: 'knowledge' });
  assert.equal(resv.ok, false);

  // PSP proxy operates strictly through project-level setters
  const pspRes = await win.__agPrismSidebarHostOps.psp.setProjectAutoExecutionPolicy({ scopeRef: 'scope-1', value: 'off' });
  assert.equal(pspRes.ok, true);
  assert.deepEqual(pspCalls, [['auto', 'scope-1', 'off']]);

  // Populate real catalog data with Beta on -> circuit recovers, Code mode preserves native sidebar and mounts persistent mode dock with Beta badge
  fakeSummaries['code-real-1'] = { summary: 'Real Code Task', lastModifiedTime: Date.now() };
  win.__agPrismSidebar.sync({ sidebarStudio: 'on' });
  await new Promise((r) => setTimeout(r, 180));
  assert.equal(win.__agPrismSidebar.getState().circuitTripped, false);
  assert.equal(win.__agPrismSidebar.getState().engaged, true);
  assert.equal(nativeSb.classList.contains('ag-prism-sb-native-hidden'), false, 'Code mode must keep native sidebar visible');
  const modeDockBefore = layout.children.find((c) => c.getAttribute('data-testid') === 'prism-bipolar-mode-dock');
  assert.ok(modeDockBefore, 'Persistent top mode switch dock must be mounted');

  // Switch to Chat mode via top Chat button: verify Beta badge, RPC, TanStack Router object signature, and Chat pane activation
  const chatBtn = modeDockBefore.children[0].children[2];
  assert.equal(chatBtn.getAttribute('data-mode-btn'), 'chat');
  const betaPill = chatBtn.children.find((c) => c.className && c.className.includes('ag-prism-sb-beta-pill'));
  assert.ok(betaPill && /Beta/i.test(betaPill.textContent), 'Chat dock button must display Beta badge');
  chatBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  const modeDockAfter = layout.children.find((c) => c.getAttribute('data-testid') === 'prism-bipolar-mode-dock');
  assert.equal(modeDockAfter, modeDockBefore, 'Mode switch dock DOM must persist across switches for spring transition');
  assert.equal(nativeSb.classList.contains('ag-prism-sb-native-hidden'), true, 'Chat mode should hide native list area');
  assert.deepEqual(
    JSON.parse(JSON.stringify(routerNavCalls[routerNavCalls.length - 1])),
    { to: '/c/$cascadeId', params: { cascadeId: 'chat-demo-1' } },
    'Session navigation must use TanStack Router object signature instead of bare string'
  );

  // Confirm Chat sidebar pane is active, then click Code button to switch back -> native sidebar restores immediately
  const chatPane = layout.children.find((c) => c.getAttribute('data-testid') === 'prism-bipolar-chat-pane');
  assert.equal(chatPane.getAttribute('data-active'), '1');
  const codeBtn = modeDockBefore.children[0].children[1];
  codeBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(nativeSb.classList.contains('ag-prism-sb-native-hidden'), false, 'Native sidebar must restore immediately on return to Code');
  assert.deepEqual(JSON.parse(JSON.stringify(routerNavCalls[routerNavCalls.length - 1])), { to: '/' });

  // Hot toggle on -> off -> on cleanly unmounts and restores mode dock without permanently disabling via destroy
  win.__agPrismSidebar.sync({ sidebarStudio: 'off' });
  assert.equal(win.__agPrismSidebar.getState().engaged, false);
  assert.equal(nativeSb.classList.contains('ag-prism-sb-native-hidden'), false);
  assert.equal(layout.children.find((c) => c.getAttribute('data-testid') === 'prism-bipolar-mode-dock'), undefined, 'Turning off Beta toggle must remove top Code/Chat dock');
  win.__agPrismSidebar.sync({ sidebarStudio: 'on' });
  assert.equal(win.__agPrismSidebar.getState().engaged, true);
  assert.ok(layout.children.find((c) => c.getAttribute('data-testid') === 'prism-bipolar-mode-dock'), 'Re-enabling Beta toggle must restore top Code/Chat dock');

  // destroy() atomically restores native sidebar and removes styles, hostOps, and global handle
  win.__agPrismSidebar.destroy();
  assert.equal(nativeSb.classList.contains('ag-prism-sb-native-hidden'), false);
  assert.equal(doc.getElementById('ag-prism-sidebar-studio-css'), null);
  assert.equal(win.__agPrismSidebarHostOps, undefined);
  assert.equal(win.__agPrismSidebar, undefined);
});

test('cdp.buildSidebarStudioExpression builds clean v2 bridge without legacy v1 write shortcuts and rejects unsafe client sources', () => {
  const cdp = require('../cdp.js');
  const expr = cdp.buildSidebarStudioExpression({ binding: SIDEBAR_BINDING, schemaVersion: 2, serviceReady: true });
  assert.doesNotThrow(() => new vm.Script(expr));
  assert.ok(expr.includes('SIDEBAR_STUDIO_CLIENT_V2'));
  assert.ok(expr.includes('delete window.__agPrismSidebar'));
  assert.ok(expr.includes('!existing.destroyed'));
  assert.equal(expr.includes('setActiveSpace'), false);
  assert.equal(expr.includes('setAssignment'), false);
  assert.equal(expr.includes('bulkAssign'), false);
  assert.equal(expr.includes('setSpaceTheme'), false);
  assert.equal(/setPrefValues?/i.test(expr), false);

  // Disguised v2 client using bracket access ops["setPrefValue"] must be blocked by the shared gate
  const sneakyExpr = cdp.buildSidebarStudioExpression(
    { binding: SIDEBAR_BINDING, schemaVersion: 2, serviceReady: true },
    'const SIDEBAR_STUDIO_CLIENT_V2 = "2.0.0"; ops["setPrefValue"]("global", 1);'
  );
  assert.equal(sneakyExpr.includes('SIDEBAR_STUDIO_CLIENT_V2'), false);
  assert.equal(/setPrefValues?/i.test(sneakyExpr), false);
});

test('v2 sidebar-client bridges real native 4-getter PSP protobuf enums and lsClient startCascade/sendUserCascadeMessage', async () => {
  const clientCode = fs.readFileSync(CLIENT_FILE, 'utf8');
  const startCalls = [];
  const sendCalls = [];
  const dispatched = [];
  const pspState = {
    'proj-uuid-spark': { auto: 2, file: 1, net: 1, sandbox: false },
  };
  const fakePsp = {
    getProjectAutoExecutionPolicy: async (pid) => pspState[pid]?.auto ?? 0,
    getProjectFileAccessPolicy: async (pid) => pspState[pid]?.file ?? 0,
    getProjectInternetPolicy: async (pid) => pspState[pid]?.net ?? 0,
    getProjectSandboxMode: async (pid) => Boolean(pspState[pid]?.sandbox),
    setProjectAutoExecutionPolicy: async (pid, v) => { pspState[pid].auto = v; },
    setProjectFileAccessPolicy: async (pid, v) => { pspState[pid].file = v; },
    setProjectInternetPolicy: async (pid, v) => { pspState[pid].net = v; },
    setProjectSandboxMode: async (pid, v) => { pspState[pid].sandbox = v; },
  };
  const fakeLsClient = {
    startCascade: async (req) => {
      startCalls.push(req);
      return { cascadeId: req.cascadeId };
    },
    sendUserCascadeMessage: async (req) => {
      sendCalls.push(req);
      return {};
    },
  };
  const fakeProjects = [
    {
      project: {
        id: 'proj-uuid-spark',
        name: 'SparkDemo',
        projectResources: {
          resources: [{ type: { case: 'gitFolder', value: { folderUri: 'file:///c%3A/temp/SparkDemo' } } }],
        },
      },
    },
  ];
  const makeNode = (tag) => {
    const attrs = new Map();
    const n = {
      tagName: String(tag || 'DIV').toUpperCase(),
      nodeName: String(tag || 'DIV').toUpperCase(),
      children: [],
      style: {},
      classList: { add() {}, remove() {}, contains() { return false; } },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { c.parentElement = n; n.children.push(c); return c; },
      insertBefore(c) { c.parentElement = n; n.children.push(c); return c; },
      remove() {},
      addEventListener() {},
      removeEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { width: 240, height: 600, top: 0, left: 0, bottom: 600, right: 240 }; },
      get firstChild() { return n.children[0] || null; },
    };
    return n;
  };
  const rootEl = makeNode('div');
  rootEl.id = 'root';
  rootEl.__reactFiber$native = {
    tag: 10,
    memoizedProps: {
      value: {
        store: {
          getState: () => ({
            trajectorySummaries: { summaries: {} },
            userStatus: {
              cascadeModelConfigData: {
                clientModelConfigs: [
                  { label: 'Gemini 4 Neon (High)', modelOrAlias: { choice: { case: 'model', value: 1532 } } },
                  { label: 'Gemini 4 Hydrogen (XHigh)', modelOrAlias: { choice: { case: 'model', value: 1528 } } },
                  { label: 'Gemini 3.8 Flash (Medium)', modelOrAlias: { choice: { case: 'model', value: 1602 } } },
                ],
              },
            },
          }),
          subscribe: () => () => {},
          dispatch: (act) => dispatched.push(act),
        },
      },
    },
    sibling: {
      tag: 10,
      memoizedProps: { value: { getState: () => ({ projectSettingsProvider: fakePsp }), onDidChange: () => () => {} } },
      sibling: {
        tag: 10,
        memoizedProps: {
          value: {
            core: {
              projectManagementService: {
                projectsStateProvider: { getState: () => fakeProjects },
                lsClient: fakeLsClient,
              },
            },
          },
        },
      },
    },
  };
  const doc = {
    head: makeNode('head'),
    body: makeNode('body'),
    documentElement: makeNode('html'),
    hidden: false,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    getElementById: (id) => (id === 'root' ? rootEl : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    document: doc,
    innerWidth: 1440,
    innerHeight: 900,
    location: { pathname: '/' },
    getComputedStyle: () => ({ position: 'relative' }),
    __agPrismSidebarBridge: { isOnline: () => false, call: async () => ({ ok: false }) },
  };
  runSidebarClientWithModals(clientCode, {
    window: win,
    globalThis: win,
    document: doc,
    crypto: globalThis.crypto,
    getComputedStyle: win.getComputedStyle,
    setTimeout,
    clearTimeout,
  });

  win.__agPrismSidebar.sync({ sidebarStudio: 'on' });
  const ops = win.__agPrismSidebarHostOps;
  assert.equal(ops.getCapabilities().projectPermissions, true);
  assert.equal(ops.getCapabilities().perCascadeIsolation, true);

  // 1) Host 4-getter/setter enum encode/decode (matches real UUID by dirPath instead of fake scopeRef)
  const grants = await ops.psp.getProjectPermissionGrants({ scopeRef: 'spark-scope-1', dirPath: 'C:\\temp\\SparkDemo' });
  assert.equal(grants.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(grants.grants)), {
    autoExecutionPolicy: 'auto',
    fileAccessPolicy: 'allow-all',
    internetPolicy: 'allow',
    sandboxMode: 'off',
  });
  assert.equal((await ops.psp.setProjectAutoExecutionPolicy({ scopeRef: 'spark-scope-1', dirPath: 'C:\\temp\\SparkDemo', value: 'off' })).ok, true);
  assert.equal((await ops.psp.setProjectFileAccessPolicy({ scopeRef: 'spark-scope-1', dirPath: 'C:\\temp\\SparkDemo', value: 'ask-outside' })).ok, true);
  assert.equal((await ops.psp.setProjectSandboxMode({ scopeRef: 'spark-scope-1', dirPath: 'C:\\temp\\SparkDemo', value: 'enabled' })).ok, true);
  assert.deepEqual(pspState['proj-uuid-spark'], { auto: 1, file: 2, net: 1, sandbox: true });

  // 2) Knowledge session sends via lsClient.startCascade + sendUserCascadeMessage (workspaceUris: [], planModel: 1528, autoExecutionPolicy: 1)
  const resv = await ops.reserveSession({
    idempotencyKey: 'idem-live-1:reserve',
    scopeRef: 'scope-knowledge-default',
    kind: 'knowledge',
    title: 'Xin chào',
    dirPath: '',
    modelId: 'Gemini 4 Hydrogen',
    effort: 'XHigh',
  });
  assert.equal(resv.ok, true);
  assert.equal(startCalls.length, 1);
  assert.equal(startCalls[0].source, 1);
  assert.deepEqual(Array.from(startCalls[0].workspaceUris), []);
  assert.equal(startCalls[0].requestedModel, 1528);

  const deliv = await ops.deliverFirstMessage({
    idempotencyKey: 'idem-live-1:send',
    cascadeId: resv.cascadeId,
    message: 'Xin chào',
    scopeRef: 'scope-knowledge-default',
    kind: 'knowledge',
    dirPath: '',
    modelId: 'Gemini 4 Hydrogen',
    effort: 'XHigh',
  });
  assert.equal(deliv.status, 'delivered');
  assert.equal(sendCalls.length, 1);
  assert.equal(sendCalls[0].cascadeId, resv.cascadeId);
  assert.deepEqual(JSON.parse(JSON.stringify(sendCalls[0].items)), [{ chunk: { case: 'text', value: 'Xin chào' } }]);
  assert.equal(sendCalls[0].cascadeConfig.plannerConfig.planModel, 1528);
  assert.equal(sendCalls[0].cascadeConfig.plannerConfig.toolConfig.runCommand.autoCommandConfig.autoExecutionPolicy, 1);
  assert.equal(dispatched.some((a) => a.type === 'modelSelection/modelPicked' && a.payload?.model === 1528), true);

  win.__agPrismSidebar.destroy();
});

test('non-sandbox boot self-heals zero-write needs-reconciliation and sends Knowledge via per-cascade isolation while keeping written scopes locked', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-live-heal-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const knowledgeDir = path.join(tmpDir, 'knowledge-space');
  const sparkDir = path.join(tmpDir, 'spark-locked');
  fs.mkdirSync(knowledgeDir, { recursive: true });
  fs.mkdirSync(sparkDir, { recursive: true });
  const statePath = path.join(tmpDir, 'agy-prism-studio-sidebar.json');

  // Seed a stale zero-write Knowledge needs-reconciliation (legacy failure) + a written Spark needs-reconciliation
  const { createDefaultStateV2 } = await import('../vendor/sidebar-studio/state-machine.mjs');
  const seeded = createDefaultStateV2({ storeId: 'store-live-heal', sparkRoot: tmpDir, knowledgeRoot: knowledgeDir });
  seeded.activeMode = 'chat';
  seeded.sparkProjects = [{ id: 'sp-locked', name: 'LockedSpark', scopeRef: 'scope-spark-locked', collapsed: false }];
  seeded.projectScopes = {
    'scope-knowledge-default': {
      scopeRef: 'scope-knowledge-default',
      kind: 'knowledge',
      displayName: 'Knowledge Space',
      realPath: fs.realpathSync(knowledgeDir),
      scopeGeneration: 1,
      permissionStatus: 'needs-reconciliation',
      degraded: false,
      baseline: null,
      applied: null,
    },
    'scope-spark-locked': {
      scopeRef: 'scope-spark-locked',
      kind: 'spark',
      displayName: 'LockedSpark',
      realPath: fs.realpathSync(sparkDir),
      scopeGeneration: 1,
      permissionStatus: 'needs-reconciliation',
      degraded: false,
      baseline: { autoExecutionPolicy: 'auto', fileAccessPolicy: 'allow-all' },
      applied: { autoExecutionPolicy: 'off' },
    },
  };
  seeded.operations = {
    'op-stale-zero-write': {
      operationId: 'op-stale-zero-write',
      kind: 'send-chat-first',
      status: 'needs-reconciliation',
      phase: 'created',
      scopeRef: 'scope-knowledge-default',
      cascadeId: null,
      createdAt: 1000,
      updatedAt: 1000,
    },
  };
  fs.writeFileSync(statePath, JSON.stringify(seeded), 'utf8');

  const liveCalls = [];
  const adapter = createLiveHostAdapter({
    evaluateInHost: async (expr) => {
      if (expr.includes('"reserveSession"')) {
        liveCalls.push('reserve');
        return { ok: true, cascadeId: 'live-uuid-001', hidden: true, replayed: false };
      }
      if (expr.includes('"deliverFirstMessage"')) {
        liveCalls.push('deliver');
        return { status: 'delivered', cascadeId: 'live-uuid-001', replayed: false };
      }
      return { ok: false, error: 'unexpected-op' };
    },
  });
  adapter.syncFromRenderer({
    catalog: { health: 'ready', items: [{ cascadeId: 'code-1', title: 'Code Task', status: 'idle', updatedAt: Date.now() }] },
    codeWorkspacePaths: [],
    hostProjects: [{ id: 'proj-locked', name: 'LockedSpark', path: fs.realpathSync(sparkDir) }],
    capabilities: { projectPermissions: true, perCascadeIsolation: true, sessionRebind: false, sandboxAvailable: false, wslAvailable: false, artifactsAvailable: true },
  });

  const svc = new SidebarStudioService({
    sandboxMode: false,
    statePath,
    sparkRoot: tmpDir,
    knowledgeRoot: knowledgeDir,
    hostAdapter: adapter,
  });
  t.after(() => svc.dispose());

  // 1) Zero-write Knowledge scope self-heals; first message succeeds via per-cascade isolation and keeps optimistic view (0 global, 0 project writes)
  const sent = await svc.handleRpcAction('send-chat-first', {
    message: 'Xin chào',
    modelId: 'Gemini 4 Hydrogen',
    effort: 'XHigh',
  });
  assert.equal(sent.ok, true);
  assert.equal(sent.result.status, 'succeeded');
  assert.equal(sent.result.cascadeId, 'live-uuid-001');
  assert.equal(sent.snapshot.currentView, '/c/live-uuid-001', 'Newly delivered session must remain on optimistic view instead of bouncing to /');
  assert.deepEqual(liveCalls, ['reserve', 'deliver']);
  assert.equal(adapter.getAuditReport().globalPermissionWrites, 0);
  assert.equal(adapter.getAuditReport().projectPermissionWrites, 0);

  // 2) Spark scope with written permissions (non-null applied) never self-heals and remains blocked with NEEDS_RECONCILIATION
  await svc.handleRpcAction('navigate', { mode: 'chat', view: '/' });
  await svc.handleRpcAction('set-chat-draft', { draft: { kind: 'spark', folderId: null, sparkProjectId: 'sp-locked' } });
  const blocked = await svc.handleRpcAction('send-chat-first', { message: 'Should remain locked' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error?.code, ERROR_CODES.NEEDS_RECONCILIATION);
});

test('Chat sidebar full CRUD: pin/rename/archive/restore/delete sessions and folder/Spark deletion with archive or delete childAction', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());
  await svc.handleRpcAction('switch-mode', { to: 'chat' });

  // 1) Create a folder, send 2 messages, then verify pin sorting, rename, archive, and restore
  const f1 = await svc.handleRpcAction('create-knowledge-folder', { name: 'Reading Notes' });
  assert.equal(f1.ok, true);
  const fid = f1.result.folder.id;
  await svc.handleRpcAction('set-chat-draft', { draft: { kind: 'knowledge', folderId: fid, sparkProjectId: null } });
  const m1 = await svc.handleRpcAction('send-chat-first', { message: 'First note' });
  assert.equal(m1.ok, true);
  const cid1 = m1.result.cascadeId;

  await svc.handleRpcAction('navigate', { mode: 'chat', view: '/' });
  await svc.handleRpcAction('set-chat-draft', { draft: { kind: 'knowledge', folderId: fid, sparkProjectId: null } });
  const m2 = await svc.handleRpcAction('send-chat-first', { message: 'Second note' });
  assert.equal(m2.ok, true);
  const cid2 = m2.result.cascadeId;

  // Pinning older session cid1 sorts it ahead of cid2, and rename applies immediately
  assert.equal((await svc.handleRpcAction('pin-chat-session', { cascadeId: cid1, pinned: true })).ok, true);
  assert.equal((await svc.handleRpcAction('rename-chat-session', { cascadeId: cid1, title: 'Pinned Note' })).ok, true);
  const folderView = svc.getSnapshot().chatSidebar.knowledge.folders.find((f) => f.id === fid);
  assert.equal(folderView.items[0].cascadeId, cid1);
  assert.equal(folderView.items[0].pinned, true);
  assert.equal(folderView.items[0].title, 'Pinned Note');

  // Archiving active session cid2 moves it to archived drawer and falls back view to /
  const archRes = await svc.handleRpcAction('archive-chat-session', { cascadeId: cid2, archived: true });
  assert.equal(archRes.ok, true);
  assert.equal(archRes.result.navigatedFallback, true);
  assert.equal(archRes.snapshot.currentView, '/');
  assert.equal(archRes.snapshot.chatSidebar.archived.items.some((x) => x.cascadeId === cid2), true);

  // Restore cid2, then delete folder with childAction: 'archive'
  assert.equal((await svc.handleRpcAction('archive-chat-session', { cascadeId: cid2, archived: false })).ok, true);
  const delFoldArch = await svc.handleRpcAction('delete-knowledge-folder', { folderId: fid, childAction: 'archive' });
  assert.equal(delFoldArch.ok, true);
  assert.equal(delFoldArch.result.archivedSessionIds.length, 2);
  assert.equal(delFoldArch.snapshot.chatSidebar.archived.totalCount, 2);

  // Permanently delete single archived session cid1
  const delOne = await svc.handleRpcAction('delete-chat-session', { cascadeId: cid1 });
  assert.equal(delOne.ok, true);
  assert.equal(delOne.snapshot.chatSidebar.archived.totalCount, 1);

  // Create a Spark workspace, send 1 message, then unlink with childAction: 'delete'
  const box = await svc.handleRpcAction('create-spark-box', { name: 'ScratchBox' });
  await svc.handleRpcAction('select-spark-project', { selectionToken: box.result.selectionToken });
  const spId = svc.getSnapshot().chatDraft.sparkProjectId;
  const sm = await svc.handleRpcAction('send-chat-first', { message: 'Spark task' });
  assert.equal(sm.ok, true);
  const spCid = sm.result.cascadeId;

  const delSp = await svc.handleRpcAction('unlink-spark-project', { sparkProjectId: spId, childAction: 'delete' });
  assert.equal(delSp.ok, true);
  assert.deepEqual(delSp.result.deletedSessionIds, [spCid]);
  assert.equal(delSp.snapshot.assignments[spCid], undefined);
  assert.equal(delSp.snapshot.currentView, '/');
  assert.equal(svc.getPermissionAudit().globalPermissionWrites, 0);
});

test('v2 sidebar-client enforces web-like Knowledge/Spark MCP+hooks+tools isolation and guards follow-up Chat sends without touching Code', async () => {
  const clientCode = fs.readFileSync(CLIENT_FILE, 'utf8');
  const startCalls = [];
  const rawSendCalls = [];
  const wrapperSendCalls = [];
  const fakeLsClient = {
    startCascade: async (req) => { startCalls.push(req); return { cascadeId: req.cascadeId }; },
    sendUserCascadeMessage: async (req) => { rawSendCalls.push(req); return {}; },
    updateConversationAnnotations: async () => ({}),
    deleteCascadeTrajectory: async () => ({}),
  };
  const fakeLsWrapper = {
    startCascade: async (req) => ({ cascadeId: req.cascadeId }),
    sendUserCascadeMessage: async (req) => { wrapperSendCalls.push(req); return {}; },
    deleteCascadeTrajectory: async () => ({}),
    updateConversationAnnotations: async () => ({}),
  };
  const makeNode = (tag) => ({
    tagName: String(tag || 'DIV').toUpperCase(),
    nodeName: String(tag || 'DIV').toUpperCase(),
    children: [],
    style: {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.push(c); return c; },
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { width: 240, height: 600, top: 0, left: 0, bottom: 600, right: 240 }; },
    get firstChild() { return this.children[0] || null; },
  });
  const rootEl = makeNode('div');
  rootEl.id = 'root';
  rootEl.__reactFiber$iso = {
    tag: 10,
    memoizedProps: {
      value: {
        store: {
          getState: () => ({ trajectorySummaries: { summaries: {} }, userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } }),
          subscribe: () => () => {},
          dispatch: () => {},
        },
      },
    },
    sibling: {
      tag: 10,
      memoizedProps: { value: fakeLsWrapper },
      sibling: {
        tag: 10,
        memoizedProps: {
          value: { core: { projectManagementService: { projectsStateProvider: { getState: () => [] }, lsClient: fakeLsClient } } },
        },
      },
    },
  };
  const doc = {
    head: makeNode('head'),
    body: makeNode('body'),
    documentElement: makeNode('html'),
    hidden: false,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    getElementById: (id) => (id === 'root' ? rootEl : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    document: doc,
    innerWidth: 1440,
    innerHeight: 900,
    location: { pathname: '/' },
    getComputedStyle: () => ({ position: 'relative' }),
    __agPrismSidebarBridge: {
      isOnline: () => true,
      call: async () => ({
        ok: true,
        snapshot: {
          storeId: 's1',
          rev: 1,
          navRev: 1,
          draftRev: 1,
          activeMode: 'chat',
          currentView: '/',
          chatDraft: { kind: 'knowledge', folderId: null, sparkProjectId: null },
          assignments: {
            'chat-know-1': { mode: 'chat', placement: { kind: 'knowledge', folderId: null }, continuation: 'ready', instructionSnapshot: 'Frozen Pure persona' },
            'chat-spark-1': { mode: 'chat', placement: { kind: 'spark', sparkProjectId: 'sp1' }, continuation: 'ready' },
          },
          prefs: {
            chatPolicy: {
              pure: { instructionsEnabled: true, instructions: 'New Pure persona' },
              spark: { instructionsEnabled: true, instructions: 'New Spark persona' },
            },
          },
          knowledgeFolders: [],
          sparkProjects: [],
          chatSidebar: { knowledge: { rootItems: [], folders: [] }, spark: { projects: [] }, archived: { items: [], totalCount: 0 } },
          catalogHealth: 'ready',
          capabilities: { projectPermissions: true, perCascadeIsolation: true },
        },
      }),
    },
  };
  runSidebarClientWithModals(clientCode, {
    window: win,
    globalThis: win,
    document: doc,
    crypto: globalThis.crypto,
    getComputedStyle: win.getComputedStyle,
    setTimeout,
    clearTimeout,
  });
  win.__agPrismSidebar.sync({ sidebarStudio: 'on' });
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(win.__agPrismSidebar.getState().hasSendGuard, true);

  // 1) First Pure(knowledge) startCascade + sendUserCascadeMessage carries CustomAgentSpec(customAgent), disables MCP/Hooks/plugins/code/cmd tools, keeps web search
  const resv = await win.__agPrismSidebarHostOps.reserveSession({
    idempotencyKey: 'iso-k1:r', scopeRef: 'scope-knowledge-default', kind: 'knowledge', title: 'Hi', dirPath: '',
  });
  assert.equal(resv.ok, true);
  assert.equal(startCalls[0].customAgentSpec.config.case, 'customAgent');
  assert.equal(startCalls[0].customAgentSpec.config.value.excludeDefaultComponents, true);
  assert.ok(startCalls[0].customAgentSpec.config.value.toolNames.includes('search_web'));
  const identity = (config) => config.systemPromptSections.find((section) => section.title === 'identity').content;
  assert.match(identity(startCalls[0].customAgentSpec.config.value), /^Persona and tone[^\n]*\nNew Pure persona\n\n/);
  await win.__agPrismSidebarHostOps.deliverFirstMessage({ idempotencyKey: 'iso-k1:s', cascadeId: resv.cascadeId, kind: 'knowledge', message: 'Hi' });
  assert.equal(identity(rawSendCalls[0].cascadeConfig.plannerConfig.plannerTypeConfig.value), identity(startCalls[0].customAgentSpec.config.value));
  assert.ok(!startCalls[0].customAgentSpec.config.value.toolNames.includes('write_file'));
  assert.equal(startCalls[0].customAgentSpec.customizationConfig.enableJsonHooks, false);
  assert.equal(startCalls[0].customAgentSpec.cascadeConfig.plannerConfig.customizationDiscoveryConfig.hooks.inheritUser, false);
  assert.equal(startCalls[0].customAgentSpec.cascadeConfig.plannerConfig.customizationDiscoveryConfig.mcp.inheritUser, false);
  assert.equal(startCalls[0].customAgentSpec.cascadeConfig.plannerConfig.customizationDiscoveryConfig.plugins.inheritUser, false);
  assert.equal(startCalls[0].customAgentSpec.cascadeConfig.plannerConfig.toolConfig.runCommand.forceDisable, true);
  assert.equal(startCalls[0].customAgentSpec.cascadeConfig.plannerConfig.toolConfig.writeToFile.forceDisable, true);
  assert.equal(startCalls[0].customAgentSpec.cascadeConfig.plannerConfig.toolConfig.searchWeb.forceDisable, false);

  // 2) Follow-up turns: Code passes through untouched; Chat Pure injects isolation; Chat Spark disables MCP/Hooks/subagent while keeping controlled file + schedule
  const codeReq = { cascadeId: 'code-session-99', cascadeConfig: { $typeName: 'exa.cortex_pb.CascadeConfig', plannerConfig: { supportsLatexRendering: true } } };
  await fakeLsWrapper.sendUserCascadeMessage(codeReq);
  assert.equal(wrapperSendCalls[0], codeReq, 'Code sessions must pass through 100% untouched');

  await fakeLsWrapper.sendUserCascadeMessage({
    cascadeId: 'chat-know-1',
    cascadeConfig: { $typeName: 'exa.cortex_pb.CascadeConfig', plannerConfig: { $typeName: 'exa.cortex_pb.CascadePlannerConfig', planModel: 1528 } },
  });
  const patchedKnow = wrapperSendCalls[1];
  assert.equal(patchedKnow.cascadeConfig.$typeName, undefined, 'Must strip $typeName so official schema re-serializes cleanly');
  assert.equal(patchedKnow.cascadeConfig.plannerConfig.planModel, 1528);
  assert.equal(patchedKnow.cascadeConfig.plannerConfig.plannerTypeConfig.case, 'customAgent');
  assert.equal(patchedKnow.cascadeConfig.plannerConfig.plannerTypeConfig.value.excludeDefaultComponents, true);
  assert.match(identity(patchedKnow.cascadeConfig.plannerConfig.plannerTypeConfig.value), /\nFrozen Pure persona\n\n/);
  assert.doesNotMatch(identity(patchedKnow.cascadeConfig.plannerConfig.plannerTypeConfig.value), /New Pure persona/);
  assert.equal(patchedKnow.cascadeConfig.plannerConfig.toolConfig.mcp.forceDisable, true);
  assert.equal(patchedKnow.cascadeConfig.plannerConfig.toolConfig.writeToFile.forceDisable, true);
  assert.equal(patchedKnow.cascadeConfig.plannerConfig.customizationDiscoveryConfig.hooks.inheritUser, false);

  await fakeLsWrapper.sendUserCascadeMessage({
    cascadeId: 'chat-spark-1',
    cascadeConfig: { plannerConfig: { planModel: 1532 } },
  });
  const patchedSpark = wrapperSendCalls[2];
  assert.doesNotMatch(identity(patchedSpark.cascadeConfig.plannerConfig.plannerTypeConfig.value), /New Spark persona/);
  assert.equal(patchedSpark.cascadeConfig.plannerConfig.toolConfig.mcp.forceDisable, true);
  assert.equal(patchedSpark.cascadeConfig.plannerConfig.toolConfig.invokeSubagent.enabled, false);
  assert.equal(patchedSpark.cascadeConfig.plannerConfig.toolConfig.writeToFile.forceDisable, false, 'Spark keeps controlled file writing by default');
  assert.equal(patchedSpark.cascadeConfig.plannerConfig.toolConfig.schedule.enabled, true, 'Spark enables schedule tool by default');
  assert.equal(patchedSpark.cascadeConfig.plannerConfig.toolConfig.runCommand.forceDisable, undefined, 'Spark sets runCommand approval to OFF without forceDisable');
  assert.equal(patchedSpark.cascadeConfig.plannerConfig.toolConfig.runCommand.autoCommandConfig.autoExecutionPolicy, 1);

  rootEl.__reactFiber$iso.sibling.sibling.memoizedProps.value.core.conversationService = {
    reserveConversation: async ({ customInstructions }) => ({ cascadeId: customInstructions === 'New Spark persona' ? 'conv-spark' : '' }),
    sendMessage: async ({ cascadeId, customInstructions }) => ({ cascadeId, status: customInstructions === 'New Spark persona' ? 'delivered' : 'not-received' }),
  };
  assert.equal((await win.__agPrismSidebarHostOps.reserveSession({ kind: 'spark', idempotencyKey: 'iso-spark:r' })).cascadeId, 'conv-spark');
  assert.equal((await win.__agPrismSidebarHostOps.deliverFirstMessage({ kind: 'spark', idempotencyKey: 'iso-spark:s', cascadeId: 'conv-spark' })).status, 'delivered');

  // 3) destroy() cleanly uninstalls send guard
  const origFnBeforeDestroy = fakeLsWrapper.sendUserCascadeMessage;
  win.__agPrismSidebar.destroy();
  assert.notEqual(fakeLsWrapper.sendUserCascadeMessage, origFnBeforeDestroy, 'destroy must restore original sendUserCascadeMessage');
});

test('prefs.chatPolicy persists Pure/Spark whitelist toggles atomically with sanitization and backward compatibility', async (t) => {
  const env = makeTempEnv();
  t.after(() => fs.rmSync(env.root, { recursive: true, force: true }));
  const svc = new SidebarStudioService({ sandboxMode: true, sandboxRoot: env.root, ...env });
  t.after(() => svc.dispose());

  // Default policy fields are populated automatically
  const initialPolicy = svc.getSnapshot().prefs.chatPolicy;
  const expectedInstructions = 'A\nB\n\t' + '😀'.repeat(3997) + 'Z';
  assert.equal(initialPolicy.pure.webSearch, true);
  assert.equal(initialPolicy.pure.zeroTools, false);
  assert.deepEqual(initialPolicy.pure.allowedPlugins, []);
  assert.equal(initialPolicy.spark.schedule, true);
  assert.equal(initialPolicy.spark.sandbox, true);
  assert.equal(initialPolicy.showTelemetryAboveComposer, true);

  // Incremental Pure whitelist patch deduplicates entries and strips control characters
  const res1 = await svc.handleRpcAction('set-prefs', {
    patch: {
      chatPolicy: {
        pure: {
          zeroTools: false,
          instructionsEnabled: true,
          instructions: 'A\r\nB\r\t\x00\x08\x0b\x0c\x1f\x7f' + '😀'.repeat(3997) + 'Zextra',
          allowedPlugins: ['companion-pack', 'COMPANION-PACK', 'bad\nname', '   '],
          allowedMcps: ['docs-mcp'],
        },
        spark: { instructionsEnabled: false, instructions: 'Spark persona' },
        showTelemetryAboveComposer: false,
      },
    },
  });
  assert.equal(res1.ok, true);
  assert.deepEqual(res1.snapshot.prefs.chatPolicy.pure.allowedPlugins, ['companion-pack']);
  assert.deepEqual(res1.snapshot.prefs.chatPolicy.pure.allowedMcps, ['docs-mcp']);
  assert.equal(res1.snapshot.prefs.chatPolicy.spark.schedule, true, 'Updating Pure must not affect existing Spark settings');
  assert.equal(res1.snapshot.prefs.chatPolicy.showTelemetryAboveComposer, false);
  assert.equal(res1.snapshot.prefs.chatPolicy.pure.instructions, expectedInstructions);
  assert.equal(expectedInstructions.length, 8000);
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const first = await svc.handleRpcAction('send-chat-first', { message: 'Pure persona test' });
  assert.equal(first.ok, true);
  const cid = first.result.cascadeId;
  assert.equal(first.snapshot.assignments[cid].instructionSnapshot, expectedInstructions);
  const disabled = await svc.handleRpcAction('set-prefs', { patch: { chatPolicy: { pure: { instructionsEnabled: false }, spark: { instructionsEnabled: true } } } });
  assert.equal(disabled.snapshot.prefs.chatPolicy.pure.instructions, expectedInstructions);
  const folder = await svc.handleRpcAction('create-knowledge-folder', { name: 'Persona tests' });
  const moved = await svc.handleRpcAction('move-chat-session', { cascadeId: cid, folderId: folder.result.folder.id });
  assert.equal(moved.snapshot.assignments[cid].instructionSnapshot, expectedInstructions);

  // Persistence survives restart with 0 global permission writes
  await svc.dispose();
  const reopened = new SidebarStudioService({ sandboxMode: true, sandboxRoot: env.root, ...env });
  t.after(() => reopened.dispose());
  assert.deepEqual(reopened.getSnapshot().prefs.chatPolicy.pure.allowedPlugins, ['companion-pack']);
  assert.deepEqual(reopened.getSnapshot().prefs.chatPolicy.pure.allowedMcps, ['docs-mcp']);
  assert.equal(reopened.getSnapshot().prefs.chatPolicy.showTelemetryAboveComposer, false);
  const persisted = reopened.getSnapshot();
  assert.equal(persisted.prefs.chatPolicy.pure.instructionsEnabled, false);
  assert.equal(persisted.prefs.chatPolicy.pure.instructions, expectedInstructions);
  assert.equal(persisted.prefs.chatPolicy.spark.instructionsEnabled, true);
  assert.equal(persisted.prefs.chatPolicy.spark.instructions, 'Spark persona');
  const reset = await reopened.handleRpcAction('set-prefs', { patch: { chatPolicy: sanitizeChatPolicy() } });
  for (const mode of ['pure', 'spark']) {
    assert.equal(reset.snapshot.prefs.chatPolicy[mode].instructionsEnabled, false);
    assert.equal(reset.snapshot.prefs.chatPolicy[mode].instructions, '');
  }
  assert.equal(reset.snapshot.assignments[cid].instructionSnapshot, expectedInstructions);
  assert.equal(reopened.getPermissionAudit().globalPermissionWrites, 0);
});

test('v2 sidebar-client dynamically resolves plugin/MCP whitelists and honors Pure zeroTools without hardcoded private names', async () => {
  const clientCode = fs.readFileSync(CLIENT_FILE, 'utf8');
  const startCalls = [];
  const fakeLsClient = {
    getAllPlugins: async () => ({
      plugins: [
        { name: 'companion-plugin', displayName: 'Companion', path: 'file:///C:/plugins/companion', isBuiltin: false, rules: ['a.md'] },
        { name: 'dev-hooks-plugin', displayName: 'Dev Hooks', path: 'file:///C:/plugins/dev-hooks', isBuiltin: false, hooksJson: '{}' },
        { name: 'swarm', displayName: 'Swarm', path: '', isBuiltin: true },
      ],
    }),
    getMcpServerStates: async () => ({
      states: [
        { status: 2, tools: [{ name: 'search_notes' }], spec: { $typeName: 'McpServerSpec', serverName: 'notes-mcp', command: 'node' } },
        { status: 2, tools: [{ name: 'deploy_prod' }], spec: { $typeName: 'McpServerSpec', serverName: 'ops-mcp', command: 'node' } },
      ],
    }),
    startCascade: async (req) => { startCalls.push(req); return { cascadeId: req.cascadeId }; },
    sendUserCascadeMessage: async () => ({}),
  };

  let activePolicy = {
    pure: {
      webSearch: true,
      imageAndFiles: false,
      keepUserRules: true,
      zeroTools: false,
      allowedPlugins: ['companion-plugin'],
      allowedMcps: ['notes-mcp'],
    },
    spark: {
      fileAccess: true,
      schedule: true,
      webSearch: true,
      imageAndFiles: true,
      keepUserRules: true,
      sandbox: true,
      allowedPlugins: [],
      allowedMcps: [],
    },
    showTelemetryAboveComposer: true,
  };

  const makeNode = (tag) => ({
    tagName: String(tag || 'DIV').toUpperCase(),
    nodeName: String(tag || 'DIV').toUpperCase(),
    children: [],
    style: {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.push(c); return c; },
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { width: 240, height: 600, top: 0, left: 0, bottom: 600, right: 240 }; },
    get firstChild() { return this.children[0] || null; },
  });
  const rootEl = makeNode('div');
  rootEl.id = 'root';
  rootEl.__reactFiber$wl = {
    tag: 10,
    memoizedProps: {
      value: {
        store: {
          getState: () => ({ trajectorySummaries: { summaries: {} }, userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } }),
          subscribe: () => () => {},
          dispatch: () => {},
        },
      },
    },
    sibling: {
      tag: 10,
      memoizedProps: {
        value: { core: { projectManagementService: { projectsStateProvider: { getState: () => [] }, lsClient: fakeLsClient } } },
      },
    },
  };
  const doc = {
    head: makeNode('head'),
    body: makeNode('body'),
    documentElement: makeNode('html'),
    hidden: false,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    getElementById: (id) => (id === 'root' ? rootEl : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    document: doc,
    innerWidth: 1440,
    innerHeight: 900,
    location: { pathname: '/' },
    getComputedStyle: () => ({ position: 'relative' }),
    __agPrismSidebarBridge: {
      isOnline: () => true,
      call: async () => ({
        ok: true,
        snapshot: {
          storeId: 's-wl',
          rev: 1,
          navRev: 1,
          draftRev: 1,
          activeMode: 'chat',
          currentView: '/',
          chatDraft: { kind: 'knowledge', folderId: null, sparkProjectId: null },
          assignments: {},
          knowledgeFolders: [],
          sparkProjects: [],
          chatSidebar: { knowledge: { rootItems: [], folders: [] }, spark: { projects: [] }, archived: { items: [], totalCount: 0 } },
          catalogHealth: 'ready',
          capabilities: { projectPermissions: true, perCascadeIsolation: true },
          prefs: { chatPolicy: activePolicy },
        },
      }),
    },
  };
  runSidebarClientWithModals(clientCode, {
    window: win,
    globalThis: win,
    document: doc,
    crypto: globalThis.crypto,
    getComputedStyle: win.getComputedStyle,
    setTimeout,
    clearTimeout,
  });
  win.__agPrismSidebar.sync({ sidebarStudio: 'on' });
  await new Promise((r) => setTimeout(r, 50));

  // 1) Whitelist allows only companion-plugin and notes-mcp, isolating dev-hooks-plugin / swarm / ops-mcp
  await win.__agPrismSidebarHostOps.reserveSession({
    idempotencyKey: 'wl-1:r', scopeRef: 'scope-knowledge-default', kind: 'knowledge', title: 'WL', dirPath: '',
  });
  const spec1 = JSON.parse(JSON.stringify(startCalls[0].customAgentSpec));
  const disc1 = spec1.cascadeConfig.plannerConfig.customizationDiscoveryConfig;
  assert.deepEqual(disc1.plugins.pluginsPaths, [{ path: { case: 'absolute', value: 'C:/plugins/companion' } }]);
  assert.deepEqual(disc1.plugins.builtinPluginNames, []);
  assert.equal(disc1.hooks.inheritUser, false);
  assert.equal(disc1.mcp.servers.length, 1);
  assert.equal(disc1.mcp.servers[0].serverName, 'notes-mcp');
  assert.equal(disc1.mcp.servers[0].$typeName, undefined);
  assert.equal(spec1.cascadeConfig.plannerConfig.toolConfig.mcp.forceDisable, false);
  assert.equal(spec1.cascadeConfig.plannerConfig.toolConfig.generateImage.forceDisable, true);
  assert.equal(spec1.config.value.toolNames.includes('call_mcp_tool'), false);
  assert.equal(spec1.config.value.toolNames.includes('list_resources'), false);
  assert.equal(spec1.config.value.toolNames.includes('read_resource'), false);
  assert.equal(spec1.config.value.toolNames.includes('mcp_notes-mcp_search_notes'), false);
  assert.equal(spec1.config.value.toolNames.includes('search_notes'), false);
  assert.equal(spec1.config.value.toolNames.includes('read_url_content'), false);
  assert.equal(spec1.config.value.toolNames.includes('view_file'), false);
  assert.equal(spec1.config.value.toolNames.includes('write_to_file'), false);
  assert.equal(spec1.config.value.toolNames.includes('list_dir'), false);

  // 1b) In Spark mode with webSearch + fileAccess + allowedMcps enabled, toolNames retains only valid host registry tool names
  activePolicy.spark.webSearch = true;
  activePolicy.spark.fileAccess = true;
  activePolicy.spark.allowedMcps = ['notes-mcp'];
  await win.__agPrismSidebarHostOps.reserveSession({
    idempotencyKey: 'wl-spark:r', scopeRef: 'scope-spark-1', kind: 'spark', title: 'WL-Spark', dirPath: 'C:/proj',
  });
  const specSpark = JSON.parse(JSON.stringify(startCalls[1].customAgentSpec));
  assert.equal(specSpark.cascadeConfig.plannerConfig.toolConfig.mcp.forceDisable, false);
  assert.equal(specSpark.cascadeConfig.plannerConfig.customizationDiscoveryConfig.mcp.servers[0].serverName, 'notes-mcp');
  assert.deepEqual(specSpark.config.value.toolNames, ['search_web', 'generate_image', 'read_file', 'write_file', 'edit_file', 'schedule']);

  // 2) Enabling Pure zeroTools clears whitelists and toolNames and sets forceDisableToolCalling
  activePolicy.pure.zeroTools = true;
  await win.__agPrismSidebarHostOps.reserveSession({
    idempotencyKey: 'wl-2:r', scopeRef: 'scope-knowledge-default', kind: 'knowledge', title: 'Zero', dirPath: '',
  });
  const spec2 = JSON.parse(JSON.stringify(startCalls[2].customAgentSpec));
  assert.equal(spec2.cascadeConfig.plannerConfig.toolConfig.forceDisableToolCalling, true);
  assert.equal(spec2.cascadeConfig.plannerConfig.toolConfig.mcp.forceDisable, true);
  assert.deepEqual(spec2.config.value.toolNames, []);
  assert.deepEqual(spec2.cascadeConfig.plannerConfig.customizationDiscoveryConfig.plugins.pluginsPaths, []);

  win.__agPrismSidebar.destroy();
});

test('batch-chat-sessions atomically moves/archives/deletes Chat sessions while skipping running items and never touching Code', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());

  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const fRes = await svc.handleRpcAction('create-knowledge-folder', { name: 'Sorted Folder' });
  const folderId = fRes.result.folder.id;

  const s1 = await svc.handleRpcAction('send-chat-first', { message: 'Session One' });
  await svc.handleRpcAction('navigate', { mode: 'chat', view: '/' });
  const s2 = await svc.handleRpcAction('send-chat-first', { message: 'Session Two' });
  await svc.handleRpcAction('navigate', { mode: 'chat', view: '/' });
  const s3 = await svc.handleRpcAction('send-chat-first', { message: 'Session Three' });
  const c1 = s1.result.cascadeId;
  const c2 = s2.result.cascadeId;
  const c3 = s3.result.cascadeId;

  // Mark c3 as running and confirm batch archive/delete safely skips c3 and non-Chat code-ci-review
  const origGetCatalog = svc.hostAdapter.getCatalog.bind(svc.hostAdapter);
  svc.hostAdapter.getCatalog = () => {
    const base = origGetCatalog();
    return {
      ...base,
      items: (base.items || []).map((it) => (it.cascadeId === c3 ? { ...it, status: 'running' } : it)),
    };
  };

  const mv = await svc.handleRpcAction('batch-chat-sessions', {
    op: 'move',
    cascadeIds: [c1, c2, 'code-ci-review'],
    folderId,
  });
  assert.equal(mv.ok, true);
  assert.deepEqual(mv.result.succeededIds, [c1, c2]);
  assert.deepEqual(mv.result.skippedIds, ['code-ci-review']);
  assert.equal(svc.getSnapshot().assignments[c1].placement.folderId, folderId);

  const arch = await svc.handleRpcAction('batch-chat-sessions', {
    op: 'archive',
    cascadeIds: [c1, c3],
    archived: true,
  });
  assert.equal(arch.ok, true);
  assert.deepEqual(arch.result.succeededIds, [c1]);
  assert.deepEqual(arch.result.skippedIds, [c3]);
  assert.equal(svc.getSnapshot().assignments[c1].archived, true);

  const del = await svc.handleRpcAction('batch-chat-sessions', {
    op: 'delete',
    cascadeIds: [c2, c3],
  });
  assert.equal(del.ok, true);
  assert.deepEqual(del.result.succeededIds, [c2]);
  assert.deepEqual(del.result.skippedIds, [c3]);
  assert.equal(svc.getSnapshot().assignments[c2], undefined);
  assert.ok(svc.getSnapshot().assignments[c3], 'Running session must be protected and retained');
  assert.equal(svc.getPermissionAudit().globalPermissionWrites, 0);
});

test('Spark list-spark-files and import-spark-file enforce traversal/extension guards, non-overwrite naming, and showStarterChips pref', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());

  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const box = await svc.handleRpcAction('create-spark-box', { name: 'Hộp cát tài liệu' });
  await svc.handleRpcAction('select-spark-project', { selectionToken: box.result.selectionToken });
  const pid = svc.getSnapshot().chatDraft.sparkProjectId;

  // Importing two files with the same name auto-renames the second with -2 suffix without overwriting
  const imp1 = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'notes.md',
    base64Data: Buffer.from('# Hello Spark', 'utf8').toString('base64'),
  });
  assert.equal(imp1.ok, true);
  assert.equal(imp1.result.fileName, 'notes.md');

  const imp2 = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'notes.md',
    base64Data: Buffer.from('# Second Copy', 'utf8').toString('base64'),
  });
  assert.equal(imp2.ok, true);
  assert.equal(imp2.result.fileName, 'notes-2.md');

  // Path traversal, executables, and secret files are always rejected
  for (const badName of ['../escape.txt', 'run.exe', 'secret.pem', 'script.ps1', '.env']) {
    const rej = await svc.handleRpcAction('import-spark-file', {
      sparkProjectId: pid,
      fileName: badName,
      base64Data: Buffer.from('bad', 'utf8').toString('base64'),
    });
    assert.equal(rej.ok, false, `Must reject dangerous file name: ${badName}`);
  }

  // list-spark-files lists non-sensitive files cleanly
  const listed = await svc.handleRpcAction('list-spark-files', { sparkProjectId: pid });
  assert.equal(listed.ok, true);
  const names = listed.result.files.map((f) => f.name).sort();
  assert.deepEqual(names, ['notes-2.md', 'notes.md']);

  // showStarterChips toggle updates atomically and persists
  assert.equal(svc.getSnapshot().prefs.chatPolicy.showStarterChips, true);
  const prefRes = await svc.handleRpcAction('set-prefs', { patch: { chatPolicy: { showStarterChips: false } } });
  assert.equal(prefRes.ok, true);
  assert.equal(prefRes.snapshot.prefs.chatPolicy.showStarterChips, false);
  assert.equal(svc.getPermissionAudit().globalPermissionWrites, 0);
});

test('RPC envelope enforces payload limit strictly by normalized action (blocks src.action spoofing)', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());

  // 1) Spoofing src.action='import-spark-file' to bypass the standard 128KB RPC limit must be rejected
  const spoofed = await svc.handleRpcAction('set-prefs', {
    action: 'import-spark-file',
    patch: { padding: 'A'.repeat(200 * 1024) },
  });
  assert.equal(spoofed.ok, false);
  assert.equal(spoofed.error?.code, ERROR_CODES.LIMIT_EXCEEDED);

  // 2) Legitimate import-spark-file (>128KB) without src.action succeeds
  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const box = await svc.handleRpcAction('create-spark-box', { name: 'PayloadCheckBox' });
  await svc.handleRpcAction('select-spark-project', { selectionToken: box.result.selectionToken });
  const pid = svc.getSnapshot().chatDraft.sparkProjectId;
  const bigBuf = Buffer.alloc(180 * 1024, 0x41);
  const imp = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'large-note.txt',
    base64Data: bigBuf.toString('base64'),
  });
  assert.equal(imp.ok, true);
  assert.equal(imp.result.fileName, 'large-note.txt');
  assert.equal(imp.result.size, bigBuf.length);
});

test('Spark file import & listing enforce blocked extensions, Base64 precheck, -2 naming, atomic cleanup, and scope directory identity', async (t) => {
  const env = makeTempEnv('ag-prism-spark-sec-');
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-spark-outside-'));
  t.after(() => {
    fs.rmSync(env.root, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });
  const svc = new SidebarStudioService({ sandboxMode: true, sandboxRoot: env.root, ...env });
  t.after(() => svc.dispose());

  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const box = await svc.handleRpcAction('create-spark-box', { name: 'SecBox' });
  await svc.handleRpcAction('select-spark-project', { selectionToken: box.result.selectionToken });
  const pid = svc.getSnapshot().chatDraft.sparkProjectId;

  // 1) High-risk executable/active script extensions are all blocked
  const blockedExts = [
    '.lnk', '.url', '.reg', '.wsf', '.wsh', '.jse', '.vbe', '.scf', '.hta',
    '.svg', '.html', '.htm', '.js', '.mjs', '.cjs', '.py', '.rb', '.php',
  ];
  for (const ext of blockedExts) {
    const res = await svc.handleRpcAction('import-spark-file', {
      sparkProjectId: pid,
      fileName: `evil${ext}`,
      base64Data: Buffer.from('payload', 'utf8').toString('base64'),
    });
    assert.equal(res.ok, false, `Must block high-risk extension: ${ext}`);
    assert.equal(res.error?.code, ERROR_CODES.INVALID_ARGUMENT);
  }

  // 2) Standard document/image/data extensions are all allowed
  const allowedExts = [
    '.md', '.txt', '.json', '.csv', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.docx', '.xlsx', '.pptx',
  ];
  for (const ext of allowedExts) {
    const res = await svc.handleRpcAction('import-spark-file', {
      sparkProjectId: pid,
      fileName: `doc${ext}`,
      base64Data: Buffer.from('ok', 'utf8').toString('base64'),
    });
    assert.equal(res.ok, true, `Common file extension must be allowed: ${ext}`);
  }

  // 3) Base64 precheck rejects invalid characters, bad lengths, misplaced padding, and oversized payloads before writing
  for (const badB64 of ['not-base64!!!', 'abc', 'AA=A', '====', 'SGVs bG8=']) {
    const res = await svc.handleRpcAction('import-spark-file', {
      sparkProjectId: pid,
      fileName: 'bad-b64.txt',
      base64Data: badB64,
    });
    assert.equal(res.ok, false, `Must reject invalid Base64: ${badB64}`);
    assert.equal(res.error?.code, ERROR_CODES.INVALID_ARGUMENT);
  }
  const overLimitB64 = 'A'.repeat(Math.ceil((8 * 1024 * 1024) / 3) * 4 + 4);
  const overLimitRes = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'too-big.txt',
    base64Data: overLimitB64,
  });
  assert.equal(overLimitRes.ok, false);
  assert.equal(overLimitRes.error?.code, ERROR_CODES.LIMIT_EXCEEDED);

  // 4) Duplicate names generate sequential -2, -3 suffixes without parens or leftover .tmp files
  const c1 = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'report.md',
    base64Data: Buffer.from('v1', 'utf8').toString('base64'),
  });
  const c2 = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'report.md',
    base64Data: Buffer.from('v2', 'utf8').toString('base64'),
  });
  const c3 = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'report.md',
    base64Data: Buffer.from('v3', 'utf8').toString('base64'),
  });
  assert.equal(c1.result.fileName, 'report.md');
  assert.equal(c2.result.fileName, 'report-2.md');
  assert.equal(c3.result.fileName, 'report-3.md');
  assert.equal(validateSparkBoxName(c2.result.fileName).ok, true);

  const proj = svc._state.sparkProjects.find((p) => p.id === pid);
  const scopeRec = svc._state.projectScopes[proj.scopeRef];
  const entries = fs.readdirSync(scopeRec.realPath);
  assert.equal(entries.some((name) => name.includes('.ag-spark-import-')), false, 'Must not leave temporary import files behind');

  // 4.5) Directory identity change before commit aborts cleanly, removing temp files without leaving an empty target file
  const origCheckDir = svc._isScopeDirectoryCurrent.bind(svc);
  let dirCheckCount = 0;
  svc._isScopeDirectoryCurrent = (sc) => {
    dirCheckCount += 1;
    return dirCheckCount === 1 ? origCheckDir(sc) : false;
  };
  const abortedImport = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'aborted.md',
    base64Data: Buffer.from('should-clean-up', 'utf8').toString('base64'),
  });
  svc._isScopeDirectoryCurrent = origCheckDir;
  assert.equal(abortedImport.ok, false);
  assert.equal(abortedImport.error?.code, ERROR_CODES.PROJECT_SCOPE_CONFLICT);
  assert.equal(fs.existsSync(path.join(scopeRec.realPath, 'aborted.md')), false, 'Aborted import must not leave an empty file');
  assert.equal(
    fs.readdirSync(scopeRec.realPath).some((name) => name.includes('.ag-spark-import-')),
    false,
    'Aborted write must automatically clean up temporary files'
  );

  // 5) Sandbox escape & directory identity check: tampering realPath outside sandboxRoot causes list/import rejection
  const origRealPath = scopeRec.realPath;
  scopeRec.realPath = fs.realpathSync(outsideDir);
  const listEscaped = await svc.handleRpcAction('list-spark-files', { sparkProjectId: pid });
  assert.equal(listEscaped.ok, false);
  assert.equal(listEscaped.error?.code, ERROR_CODES.PROJECT_SCOPE_CONFLICT);
  const importEscaped = await svc.handleRpcAction('import-spark-file', {
    sparkProjectId: pid,
    fileName: 'escape.txt',
    base64Data: Buffer.from('x', 'utf8').toString('base64'),
  });
  assert.equal(importEscaped.ok, false);
  assert.equal(importEscaped.error?.code, ERROR_CODES.PROJECT_SCOPE_CONFLICT);
  assert.equal(fs.existsSync(path.join(outsideDir, 'escape.txt')), false);
  scopeRec.realPath = origRealPath;
});

test('batch-chat-sessions reports host errors in failedIds without swallowing, guards missing catalog items, and records skipped-all receipts', async (t) => {
  const svc = createStudioSandboxService();
  t.after(() => svc.dispose());

  await svc.handleRpcAction('switch-mode', { to: 'chat' });
  const s1 = await svc.handleRpcAction('send-chat-first', { message: 'Batch One' });
  await svc.handleRpcAction('navigate', { mode: 'chat', view: '/' });
  const s2 = await svc.handleRpcAction('send-chat-first', { message: 'Batch Two' });
  await svc.handleRpcAction('navigate', { mode: 'chat', view: '/' });
  const s3 = await svc.handleRpcAction('send-chat-first', { message: 'Batch Three' });
  const c1 = s1.result.cascadeId;
  const c2 = s2.result.cascadeId;
  const c3 = s3.result.cascadeId;

  // 1) Host throwing or returning ok:false on archive goes to failedIds rather than succeededIds
  const origAnnot = svc.hostAdapter.updateConversationAnnotations.bind(svc.hostAdapter);
  svc.hostAdapter.updateConversationAnnotations = async (args) => {
    if (args.cascadeId === c2) throw new Error('host annotation rpc error');
    return origAnnot(args);
  };
  const archPartial = await svc.handleRpcAction('batch-chat-sessions', {
    op: 'archive',
    cascadeIds: [c1, c2],
    archived: true,
  });
  assert.equal(archPartial.ok, true);
  assert.deepEqual(archPartial.result.succeededIds, [c1]);
  assert.deepEqual(archPartial.result.failedIds, [c2]);
  assert.equal(svc.getSnapshot().assignments[c1].archived, true);
  assert.notEqual(svc.getSnapshot().assignments[c2].archived, true, 'Host archive error must not mutate local state');

  // Returns ok:false with failedIds when all items fail
  const archAllFail = await svc.handleRpcAction('batch-chat-sessions', {
    op: 'archive',
    cascadeIds: [c2],
    archived: true,
  });
  assert.equal(archAllFail.ok, false);
  assert.deepEqual(archAllFail.result.failedIds, [c2]);
  svc.hostAdapter.updateConversationAnnotations = origAnnot;

  // 2) Host failure/throw on delete goes to failedIds (not skippedIds or succeededIds)
  const origDel = svc.hostAdapter.deleteConversation.bind(svc.hostAdapter);
  svc.hostAdapter.deleteConversation = async (args) => {
    if (args.cascadeId === c2) return { ok: false, error: 'disk locked' };
    return origDel(args);
  };
  const delPartial = await svc.handleRpcAction('batch-chat-sessions', {
    op: 'delete',
    cascadeIds: [c1, c2],
  });
  assert.equal(delPartial.ok, true);
  assert.deepEqual(delPartial.result.succeededIds, [c1]);
  assert.deepEqual(delPartial.result.failedIds, [c2]);
  assert.deepEqual(delPartial.result.skippedIds, []);
  assert.equal(svc.getSnapshot().assignments[c1], undefined);
  assert.ok(svc.getSnapshot().assignments[c2], 'Failed delete must retain local assignment');
  svc.hostAdapter.deleteConversation = origDel;

  // 3) Missing catalog items are conservatively skipped during archive/delete, and all-skipped requests record idempotency receipts
  const origGetCatalog = svc.hostAdapter.getCatalog.bind(svc.hostAdapter);
  svc.hostAdapter.getCatalog = () => {
    const base = origGetCatalog();
    return {
      ...base,
      items: (base.items || []).filter((it) => it.cascadeId !== c3),
    };
  };
  const skippedReq = {
    requestId: 'batch-all-skipped-1',
    payload: { op: 'delete', cascadeIds: [c3] },
  };
  const skippedRes = await svc.handleRpcAction('batch-chat-sessions', skippedReq);
  assert.equal(skippedRes.ok, true);
  assert.deepEqual(skippedRes.result.succeededIds, []);
  assert.deepEqual(skippedRes.result.skippedIds, [c3]);
  assert.deepEqual(skippedRes.result.failedIds, []);
  assert.ok(svc.getSnapshot().assignments[c3], 'Missing catalog item must be conservatively preserved on batch delete');

  // Replaying the same requestId after catalog recovers hits the idempotent receipt; different payload returns IDEMPOTENCY_CONFLICT
  svc.hostAdapter.getCatalog = origGetCatalog;
  const replaySkipped = await svc.handleRpcAction('batch-chat-sessions', skippedReq);
  assert.equal(replaySkipped.ok, true);
  assert.deepEqual(replaySkipped.result.skippedIds, [c3]);
  assert.ok(svc.getSnapshot().assignments[c3], 'Replaying an all-skipped receipt must not delete the session');
  const conflictSkipped = await svc.handleRpcAction('batch-chat-sessions', {
    requestId: 'batch-all-skipped-1',
    payload: { op: 'delete', cascadeIds: [c2] },
  });
  assert.equal(conflictSkipped.ok, false);
  assert.equal(conflictSkipped.error?.code, ERROR_CODES.IDEMPOTENCY_CONFLICT);
});

test('writer lock self-heals stale .lock.recovery directory while keeping fresh recovery guarded as BUSY', async (t) => {
  const env = makeTempEnv('ag-prism-lock-heal-');
  t.after(() => fs.rmSync(env.root, { recursive: true, force: true }));
  fs.mkdirSync(path.dirname(env.statePath), { recursive: true });
  const lockPath = `${env.statePath}.lock`;
  const recoveryPath = `${lockPath}.recovery`;
  fs.writeFileSync(lockPath, JSON.stringify({ pid: 99999999, token: 'dead-lock', createdAt: Date.now() - 120000 }), 'utf8');
  fs.mkdirSync(recoveryPath, { mode: 0o700 });

  // Fresh .lock.recovery within active window must conservatively throw BUSY
  assert.throws(
    () => new SidebarStudioService({ statePath: env.statePath, sparkRoot: env.sparkRoot, knowledgeRoot: env.knowledgeRoot }),
    (err) => err && err.code === ERROR_CODES.BUSY
  );

  // Backdating .lock.recovery mtime by 60s simulates crash remnant -> auto-reclaimed and initialized cleanly
  const staleSec = (Date.now() - 60_000) / 1000;
  fs.utimesSync(recoveryPath, staleSec, staleSec);
  const svc = new SidebarStudioService({ statePath: env.statePath, sparkRoot: env.sparkRoot, knowledgeRoot: env.knowledgeRoot });
  t.after(() => svc.dispose());
  assert.equal(fs.existsSync(recoveryPath), false, 'Stale .lock.recovery directory must be removed after recovery');
  assert.equal(svc.getSnapshot().schemaVersion, 2);
});

test('state-machine permission isolation validates scopeRef/policyValues enums and supports partial-write rollback', async () => {
  const writes = [];
  const state = {
    autoExecutionPolicy: 'ask',
    fileAccessPolicy: 'allow-all',
    internetPolicy: 'allow',
    sandboxMode: 'off',
  };
  let failFileSetter = false;
  const psp = {
    getProjectPermissionGrants: async (scopeRef) => ({ ...state, scopeRef }),
    setProjectAutoExecutionPolicy: async (scopeRef, v) => { writes.push(['auto', scopeRef, v]); state.autoExecutionPolicy = v; },
    setProjectFileAccessPolicy: async (scopeRef, v) => {
      if (failFileSetter) throw new Error('injected setter failure');
      writes.push(['file', scopeRef, v]);
      state.fileAccessPolicy = v;
    },
    setProjectInternetPolicy: async (scopeRef, v) => { writes.push(['net', scopeRef, v]); state.internetPolicy = v; },
    setProjectSandboxMode: async (scopeRef, v) => { writes.push(['sandbox', scopeRef, v]); state.sandboxMode = v; },
  };

  // 1) Reject reserved global scopeRef and invalid policyValues enums (0 writes)
  const badScope = await applyProjectPermissionIsolation({
    kind: 'spark', scopeRef: 'global', scopeIsolated: true, projectSettingsProvider: psp,
  });
  assert.equal(badScope.ok, false);
  assert.equal(badScope.error.code, ERROR_CODES.INVALID_ARGUMENT);

  const badEnum = await applyProjectPermissionIsolation({
    kind: 'spark', scopeRef: 'scope-valid-1', scopeIsolated: true, projectSettingsProvider: psp,
    policyValues: { autoExecutionPolicy: 'evil-policy' },
  });
  assert.equal(badEnum.ok, false);
  assert.equal(badEnum.error.code, ERROR_CODES.INVALID_ARGUMENT);

  const badField = await applyProjectPermissionIsolation({
    kind: 'spark', scopeRef: 'scope-valid-1', scopeIsolated: true, projectSettingsProvider: psp,
    policyValues: { unknownField: 'off' },
  });
  assert.equal(badField.ok, false);
  assert.equal(badField.error.code, ERROR_CODES.INVALID_ARGUMENT);
  assert.equal(writes.length, 0);

  // 2) Detect mismatched baseline scopeRef (0 writes)
  const mismatchedBaseline = await applyProjectPermissionIsolation({
    kind: 'spark',
    scopeRef: 'scope-valid-1',
    scopeIsolated: true,
    projectSettingsProvider: {
      ...psp,
      getProjectPermissionGrants: async () => ({ ...state, scopeRef: 'other-project-scope' }),
    },
  });
  assert.equal(mismatchedBaseline.ok, false);
  assert.equal(mismatchedBaseline.status, 'needs-reconciliation');
  assert.equal(writes.length, 0);

  // 3) Failure on 2nd setter records applied field from 1st setter and rolls back cleanly via restoreProjectPermissionBaseline
  failFileSetter = true;
  const partial = await applyProjectPermissionIsolation({
    kind: 'spark', scopeRef: 'scope-valid-1', scopeIsolated: true, projectSettingsProvider: psp,
  });
  assert.equal(partial.ok, false);
  assert.equal(partial.status, 'needs-reconciliation');
  assert.deepEqual(partial.applied, { autoExecutionPolicy: 'off' });
  assert.equal(state.autoExecutionPolicy, 'off');

  failFileSetter = false;
  const rolledBack = await restoreProjectPermissionBaseline({
    scopeRef: 'scope-valid-1',
    projectSettingsProvider: psp,
    baseline: partial.baseline,
    applied: partial.applied,
    scopeControlled: true,
  });
  assert.equal(rolledBack.ok, true);
  assert.equal(rolledBack.status, 'restored');
  assert.equal(state.autoExecutionPolicy, 'ask', 'Partially written field must roll back to original baseline');
});

test('state-machine cloneJsonSafe blocks deep reference leaks and sanitizeChatPolicy enforces strict booleans', () => {
  // 1) Build 16-level nested object; verify depth > 12 returns an empty plain object without leaking references
  const leaf = { secret: 'mutable' };
  let deep = leaf;
  for (let i = 0; i < 16; i++) deep = { child: deep };
  const cloned = cloneJsonSafe(deep);
  let cursor = cloned;
  let origCursor = deep;
  for (let i = 0; i < 13; i++) {
    assert.notEqual(cursor, origCursor);
    cursor = cursor.child;
    origCursor = origCursor.child;
  }
  assert.notEqual(cursor, origCursor, 'Exceeding max depth must never return original object reference');
  assert.deepEqual(cursor, {});
  cursor.injected = true;
  assert.equal(origCursor.injected, undefined);

  // 2) Non-plain objects (Date / custom classes) are nulled; null-prototype objects clone cleanly
  class CustomBox { constructor() { this.a = 1; } }
  const nullProto = Object.assign(Object.create(null), { ok: true });
  const mixed = cloneJsonSafe({ d: new Date(), box: new CustomBox(), clean: nullProto });
  assert.equal(mixed.d, null);
  assert.equal(mixed.box, null);
  assert.deepEqual(mixed.clean, { ok: true });

  // 3) sanitizeChatPolicy falls back strictly to defaultVal on non-boolean inputs and fallbacks
  const policy = sanitizeChatPolicy(
    {
      pure: { webSearch: 0, zeroTools: 'false', imageAndFiles: 'yes' },
      spark: { sandbox: 0, schedule: null },
      showTelemetryAboveComposer: 'false',
      showStarterChips: 0,
    },
    {
      pure: { webSearch: 'nope', zeroTools: 'true' },
      spark: { sandbox: 'off' },
      showTelemetryAboveComposer: 0,
      showStarterChips: 'no',
    }
  );
  assert.equal(policy.pure.webSearch, true);
  assert.equal(policy.pure.zeroTools, false);
  assert.equal(policy.pure.imageAndFiles, true);
  assert.equal(policy.spark.sandbox, true);
  assert.equal(policy.spark.schedule, true);
  assert.equal(policy.showTelemetryAboveComposer, true);
  assert.equal(policy.showStarterChips, true);
});

test('live-host-adapter enforces isScopeIsolated shared-path linkage, UNC/drive-root matching, and deleted session tombstones', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-live-hard-'));
  const codeDir = path.join(tmpDir, 'CodeDir');
  const sparkDir = path.join(tmpDir, 'SparkDir');
  fs.mkdirSync(codeDir, { recursive: true });
  fs.mkdirSync(sparkDir, { recursive: true });
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // 1) Extended UNC and standard UNC paths normalize identically
  assert.equal(normalizeHostPathKey('\\\\?\\UNC\\FileSrv\\Share\\Repo\\'), '//filesrv/share/repo');
  assert.equal(normalizeHostPathKey('\\\\FileSrv\\Share\\Repo\\'), '//filesrv/share/repo');
  assert.equal(normalizeHostPathKey('C:\\'), 'c:/');

  const adapter = createLiveHostAdapter({
    evaluateInHost: async (expr) => {
      if (expr.includes('"deleteConversation"')) return { ok: true };
      return { ok: false, error: 'unexpected' };
    },
  });
  adapter.syncFromRenderer({
    catalog: {
      health: 'ready',
      items: [
        { cascadeId: 'chat-to-del', title: 'Delete Me', status: 'idle', updatedAt: 1000 },
        { cascadeId: 'code-keep', title: 'Keep Me', status: 'idle', updatedAt: 1000, workspacePath: codeDir },
      ],
    },
    codeWorkspacePaths: [codeDir, '\\\\?\\UNC\\127.0.0.1\\Share\\Repo', 'C:\\'],
    capabilities: { projectPermissions: true, perCascadeIsolation: true },
  });

  // 2) UNC and drive-root containment checks
  assert.equal(adapter.isPathSharedWithCode('\\\\127.0.0.1\\share\\repo\\sub'), true);
  assert.equal(adapter.isPathSharedWithCode('C:\\Projects\\AnySubDir'), true);
  assert.equal(adapter.isPathSharedWithCode('D:\\Projects\\OtherDrive'), false);

  // 3) When scopeMeta.sharedWithCode is absent, isScopeIsolated re-checks registered paths instead of assuming isolation
  const isolatedAdapter = createLiveHostAdapter({ evaluateInHost: async () => ({ ok: true }) });
  isolatedAdapter.syncFromRenderer({
    catalog: { health: 'ready', items: [] },
    codeWorkspacePaths: [codeDir],
    capabilities: { projectPermissions: true },
  });
  isolatedAdapter.registerScopePath('scope-shared', codeDir);
  isolatedAdapter.registerScopePath('scope-clean', sparkDir);
  assert.equal(isolatedAdapter.isScopeIsolated('scope-shared'), false, 'Must re-check shared directory when scopeMeta is omitted');
  assert.equal(isolatedAdapter.isScopeIsolated('scope-shared', {}), false, 'Must re-check shared directory when sharedWithCode is omitted');
  assert.equal(isolatedAdapter.isScopeIsolated('scope-shared', { sharedWithCode: false }), false, 'Registered shared path must not be falsely treated as isolated');
  assert.equal(isolatedAdapter.isScopeIsolated('scope-clean'), true, 'Standalone registered directory should be treated as isolated');
  assert.equal(isolatedAdapter.isScopeIsolated('scope-unregistered'), false, 'Unregistered scope without explicit flag must not assume isolation');
  assert.equal(isolatedAdapter.isScopeIsolated('scope-shared', { sharedWithCode: true, wslIsolated: true }), true);

  // 4) Deleted-session tombstones prevent stale renderer snapshots from resurrecting deleted sessions
  const delRes = await adapter.deleteConversation({ cascadeId: 'chat-to-del' });
  assert.equal(delRes.ok, true);
  assert.equal(adapter.getCatalog().items.some((x) => x.cascadeId === 'chat-to-del'), false);

  // Simulate stale renderer snapshot still containing chat-to-del
  adapter.syncFromRenderer({
    catalog: {
      health: 'ready',
      items: [
        { cascadeId: 'chat-to-del', title: 'Stale Ghost', status: 'idle', updatedAt: 2000 },
        { cascadeId: 'code-keep', title: 'Keep Me', status: 'idle', updatedAt: 2000 },
      ],
    },
  });
  const afterSync = adapter.getCatalog();
  assert.equal(afterSync.items.some((x) => x.cascadeId === 'chat-to-del'), false, 'Tombstone must stop stale snapshots from resurrecting deleted sessions');
  assert.equal(afterSync.lastKnownById['chat-to-del'], undefined);
  assert.equal(afterSync.items.some((x) => x.cascadeId === 'code-keep'), true);
});

test('Issue #78 + PR #77: sidebar-client matches data-ag-cs-theme=light, body.theme-light, alabaster lightPreset & offloads heavy GPU blur', async () => {
  const clientSrc = fs.readFileSync(CLIENT_FILE, 'utf8');

  // 1) PR #77 GPU blur offload invariants
  assert.equal(clientSrc.includes('feGaussianBlur'), false, 'sidebar-client.js must not ship 11-filter feGaussianBlur SVG');
  assert.ok(clientSrc.includes('id="agy-brand-g0"') && clientSrc.includes('id="agy-brand-g2"'), 'brand SVG must use lightweight radialGradient fills');
  assert.equal(clientSrc.includes('blur(96px)'), false, 'aura orbs must not use blur(96px)');
  assert.equal(clientSrc.includes('filter:blur(24px)'), false, 'aura orbs must purge GPU blur(24px) in favor of soft multi-stop radial-gradient');
  assert.ok(clientSrc.includes('.ag-prism-vessel{position:relative;border-radius:26px;background:color-mix(in srgb,var(--ag-sb-container) 93%,transparent);box-shadow:'), 'vessel must raise opacity to ~93% and remove redundant backdrop-filter');

  // 2) Extract CLIENT_CSS array rules and verify zero dark-fallback leaks on host light DOM (body.theme-light + html[data-ag-cs-theme="light"])
  const cssBlockMatch = clientSrc.match(/const CLIENT_CSS = \[\s*([\s\S]*?)\s*\]\.join\(''\);/);
  assert.ok(cssBlockMatch, 'CLIENT_CSS must exist in sidebar-client.js');
  const rules = vm.runInNewContext(`[${cssBlockMatch[1]}]`);
  const cssText = rules.join('\n');

  assert.equal(/:has\s*\(/.test(cssText), false, 'CLIENT_CSS must contain 0 :has() selectors');
  assert.equal(/[^\x00-\x7F]/.test(cssText.replace(/\/\*[\s\S]*?\*\//g, '').replace(/content:"[^"]*"/g, '')), false, 'CLIENT_CSS selectors/props must remain pure ASCII');

  const baseLightRule = rules.find((r) => r.includes('--ag-sb-canvas:#ffffff'));
  assert.ok(baseLightRule, 'light base token rule must exist');
  for (const sel of ['html.light', 'html[data-theme="light"]', 'html[data-ag-cs-theme="light"]', 'body:is(.theme-light,.light-theme,.light)']) {
    assert.ok(baseLightRule.includes(sel), `light base tokens must match ${sel}`);
  }
  assert.ok(baseLightRule.includes('--ag-sb-focus-shadow:'), 'light base tokens must override focus shadow');

  const warmLightRule = rules.find((r) => r.includes('--ag-sb-canvas:#faf8f5'));
  assert.ok(warmLightRule, 'warm/alabaster light token rule must exist');
  assert.ok(warmLightRule.includes('[data-ag-cs-theme="light"]'), 'warm/alabaster rule must match data-ag-cs-theme="light"');
  assert.ok(warmLightRule.includes('[data-ag-cs-palette="obsidian"][data-ag-cs-light-preset="alabaster"]'), 'warm/alabaster rule must cover obsidian + alabaster lightPreset');
  assert.ok(warmLightRule.includes('body:is(.theme-light,.light-theme,.light)'), 'warm/alabaster rule must also cover body.theme-light');

  const lightOnlyFragments = [
    '.ag-prism-chat-aura[data-kind="knowledge"] .ag-prism-orb-a',
    '.ag-prism-chat-aura[data-kind="knowledge"] .ag-prism-orb-b',
    '.ag-prism-chat-aura[data-kind="spark"] .ag-prism-orb-a',
    '.ag-prism-chat-aura[data-kind="spark"] .ag-prism-orb-b',
    '.ag-prism-menu-btn[data-danger="1"]',
    '.ag-prism-menu-btn[data-danger="1"]:hover',
    '.ag-prism-modal-btn[data-variant="danger"]',
    '.ag-prism-sb-check[data-checked="1"]',
    '.ag-prism-switch[data-checked="1"]::after',
  ];
  for (const frag of lightOnlyFragments) {
    const line = rules.find((r) => r.includes(frag) && (r.includes('html.light') || r.includes('[data-ag-cs-theme="light"]')));
    assert.ok(line, `light override rule for ${frag} must exist`);
    assert.ok(line.includes('html[data-ag-cs-theme="light"]'), `${frag} light rule must match html[data-ag-cs-theme="light"]`);
    assert.ok(line.includes('body:is(.theme-light,.light-theme,.light)'), `${frag} light rule must match body.theme-light`);
  }

  const focusRule = rules.find((r) => r.includes('.surface-composer-card:focus-within'));
  assert.ok(focusRule && focusRule.includes('var(--ag-sb-focus-shadow)'), 'focus-within must use theme-aware --ag-sb-focus-shadow');

  // 3) Live runtime check: host sets body.theme-light + html[data-ag-cs-theme="light"] (NO html.light / data-theme)
  const makeMiniNode = (tagName = 'DIV') => {
    const attrs = new Map();
    const styleProps = new Map();
    const classes = new Set();
    const node = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      nodeName: tagName.toUpperCase(),
      id: '',
      textContent: '',
      children: [],
      parentElement: null,
      get firstChild() { return this.children[0] || null; },
      get firstElementChild() { return this.children[0] || null; },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      classList: {
        add: (...xs) => xs.forEach((x) => classes.add(x)),
        remove: (...xs) => xs.forEach((x) => classes.delete(x)),
        contains: (x) => classes.has(x),
      },
      style: {
        setProperty: (k, v) => styleProps.set(k, String(v)),
        removeProperty: (k) => styleProps.delete(k),
        getPropertyValue: (k) => styleProps.get(k) || '',
      },
      setAttribute: (k, v) => {
        attrs.set(String(k), String(v));
        if (k === 'id') node.id = String(v);
      },
      getAttribute: (k) => (attrs.has(String(k)) ? attrs.get(String(k)) : null),
      hasAttribute: (k) => attrs.has(String(k)),
      removeAttribute: (k) => attrs.delete(String(k)),
      appendChild: (ch) => {
        if (ch.parentElement) ch.parentElement.removeChild(ch);
        ch.parentElement = node;
        node.children.push(ch);
        return ch;
      },
      insertBefore: (ch, ref) => {
        if (ch.parentElement) ch.parentElement.removeChild(ch);
        ch.parentElement = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, ch);
        else node.children.push(ch);
        return ch;
      },
      removeChild: (ch) => {
        const idx = node.children.indexOf(ch);
        if (idx >= 0) node.children.splice(idx, 1);
        ch.parentElement = null;
        return ch;
      },
      remove: () => { if (node.parentElement) node.parentElement.removeChild(node); },
      addEventListener: () => {},
      removeEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 256, bottom: 720, right: 256, height: 720 }),
    };
    return node;
  };

  const pulseEl = makeMiniNode('DIV');
  pulseEl.id = 'ag-prism-pulse-bar';
  const htmlEl = makeMiniNode('HTML');
  htmlEl.setAttribute('data-ag-cs-style', '1');
  htmlEl.setAttribute('data-ag-cs-theme', 'light');
  htmlEl.classList.add('overlay-scrollbars');
  const bodyEl = makeMiniNode('BODY');
  bodyEl.classList.add('theme-standalone', 'theme-light');
  const headEl = makeMiniNode('HEAD');
  const rootEl = makeMiniNode('DIV');
  rootEl.id = 'root';
  const layoutEl = makeMiniNode('DIV');
  const nativeSb = makeMiniNode('ASIDE');
  nativeSb.setAttribute('data-testid', 'conversation-list-sidebar');
  const mainEl = makeMiniNode('MAIN');
  layoutEl.appendChild(nativeSb);
  layoutEl.appendChild(mainEl);
  rootEl.appendChild(layoutEl);
  bodyEl.appendChild(rootEl);
  bodyEl.appendChild(pulseEl);

  const fakeStore = {
    getState: () => ({
      trajectorySummaries: { summaries: { 'chat-demo-light': { summary: 'Light Test', lastModifiedTime: Date.now() } } },
      models: { visibleModelConfigs: [] },
    }),
    subscribe: () => () => {},
  };
  const fakeRouter = {
    state: { location: { pathname: '/c/chat-demo-light' } },
    navigate: () => {},
    subscribe: () => () => {},
  };
  rootEl.__reactFiber$test = {
    tag: 10,
    memoizedProps: { value: { store: fakeStore } },
    child: {
      tag: 10,
      memoizedProps: { value: fakeRouter },
    },
  };

  const doc = {
    hidden: false,
    documentElement: htmlEl,
    body: bodyEl,
    head: headEl,
    activeElement: null,
    createElement: (tag) => makeMiniNode(tag),
    createElementNS: (_ns, tag) => makeMiniNode(tag),
    importNode: (n) => n,
    getElementById: (id) => (id === 'ag-prism-pulse-bar' ? pulseEl : id === 'root' ? rootEl : null),
    querySelector: (sel) => {
      if (sel === '[data-testid="conversation-list-sidebar"]') return nativeSb;
      if (sel === 'main') return mainEl;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const snap = {
    schemaVersion: 2,
    storeId: 'store-light-test',
    rev: 1,
    activeMode: 'chat',
    currentView: '/c/chat-demo-light',
    chatDraft: { kind: 'knowledge', folderId: null, sparkProjectId: null },
    chatPolicy: {},
    knowledgeFolders: [],
    sparkProjects: [],
    assignments: { 'chat-demo-light': { kind: 'knowledge' } },
    chatSidebar: {
      knowledge: { rootItems: [{ cascadeId: 'chat-demo-light', title: 'Light Test', updatedAt: Date.now() }], folders: [] },
      spark: { projects: [] },
      archived: [],
    },
    navRev: 1,
    draftRev: 1,
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { href: 'https://127.0.0.1:8686/c/chat-demo-light', pathname: '/c/chat-demo-light' },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (t) => clearTimeout(t),
    getComputedStyle: () => ({ position: 'static' }),
    __agPrismSidebarBridge: {
      isOnline: () => true,
      call: async () => ({ ok: true, snapshot: snap }),
    },
    __agPrism: { getState: () => ({ cfg: { sidebarStudio: 'on' } }) },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  runSidebarClientWithModals(clientSrc, sandbox);
  await new Promise((r) => setTimeout(r, 120));

  assert.equal(sandbox.__agPrismSidebar.getState().engaged, true, 'sidebar studio must engage in mock host');
  assert.equal(pulseEl.getAttribute('data-ag-chat-minimal'), '1');
  assert.equal(pulseEl.style.getPropertyValue('--ag-chat-pulse-bg'), '#ffffff', 'Chat pulse pill must switch to light bg on data-ag-cs-theme="light"');
  assert.equal(pulseEl.style.getPropertyValue('--ag-chat-pulse-fg'), '#1f1f1f');

  // Even when data-ag-cs-theme is absent and only body.theme-light is set, syncChatPulseMinimalStyle must detect light mode
  htmlEl.removeAttribute('data-ag-cs-theme');
  pulseEl.style.setProperty('--ag-chat-pulse-bg', '#000000');
  sandbox.__agPrismSidebar.sync({ sidebarStudio: 'on' });
  assert.equal(pulseEl.style.getPropertyValue('--ag-chat-pulse-bg'), '#ffffff', 'body.theme-light fallback must keep Chat pulse pill in light mode');

  sandbox.__agPrismSidebar.destroy();
});

test('PR #154: lock unavailable/zero-quota models, auto-pick first available, toggle model menu closed on second click, locale toast & stopPropagation on sidebar contextmenu', async () => {
  const clientSrc = fs.readFileSync(CLIENT_FILE, 'utf8');

  const makeInteractiveNode = (tagName = 'DIV') => {
    const attrs = new Map();
    const styleProps = new Map();
    const classes = new Set();
    const listeners = new Map();
    const styleObj = new Proxy(
      {
        setProperty: (k, v) => styleProps.set(k, String(v)),
        removeProperty: (k) => styleProps.delete(k),
        getPropertyValue: (k) => styleProps.get(k) || '',
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return styleProps.get(String(prop)) || '';
        },
        set(_target, prop, val) {
          styleProps.set(String(prop), String(val ?? ''));
          return true;
        },
      }
    );
    const matchSel = (el, sel) => {
      const s = String(sel || '').trim();
      if (!s) return false;
      if (s.includes(',')) return s.split(',').some((p) => matchSel(el, p));
      if (/\s+/.test(s)) {
        const parts = s.split(/\s+/);
        if (!matchSel(el, parts[parts.length - 1])) return false;
        let cur = el.parentElement;
        for (let i = parts.length - 2; i >= 0; i--) {
          let ok = false;
          while (cur) {
            if (matchSel(cur, parts[i])) { ok = true; cur = cur.parentElement; break; }
            cur = cur.parentElement;
          }
          if (!ok) return false;
        }
        return true;
      }
      if (s.startsWith('#')) return el.id === s.slice(1).replace(/\\\./g, '.');
      if (s.startsWith('.')) return el.classList.contains(s.slice(1));
      const attrM = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(s);
      if (attrM) return attrM[2] === undefined ? el.hasAttribute(attrM[1]) : el.getAttribute(attrM[1]) === attrM[2];
      return el.tagName === s.toUpperCase();
    };
    const node = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      nodeName: tagName.toUpperCase(),
      id: '',
      type: '',
      disabled: false,
      textContent: '',
      children: [],
      parentElement: null,
      get childElementCount() { return this.children.length; },
      get firstChild() { return this.children[0] || null; },
      get firstElementChild() { return this.children[0] || null; },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      classList: {
        add: (...xs) => xs.forEach((x) => classes.add(x)),
        remove: (...xs) => xs.forEach((x) => classes.delete(x)),
        contains: (x) => classes.has(x),
      },
      style: styleObj,
      setAttribute: (k, v) => {
        attrs.set(String(k), String(v));
        if (k === 'id') node.id = String(v);
      },
      getAttribute: (k) => (attrs.has(String(k)) ? attrs.get(String(k)) : null),
      hasAttribute: (k) => attrs.has(String(k)),
      removeAttribute: (k) => attrs.delete(String(k)),
      appendChild: (ch) => {
        if (ch.parentElement) ch.parentElement.removeChild(ch);
        ch.parentElement = node;
        node.children.push(ch);
        return ch;
      },
      insertBefore: (ch, ref) => {
        if (ch.parentElement) ch.parentElement.removeChild(ch);
        ch.parentElement = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, ch);
        else node.children.push(ch);
        return ch;
      },
      removeChild: (ch) => {
        const idx = node.children.indexOf(ch);
        if (idx >= 0) node.children.splice(idx, 1);
        ch.parentElement = null;
        return ch;
      },
      remove: () => { if (node.parentElement) node.parentElement.removeChild(node); },
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, new Set());
        listeners.get(t).add(fn);
      },
      removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
      dispatch: (t, ev = {}) => {
        const evt = {
          type: t,
          target: node,
          prevented: false,
          stopped: false,
          preventDefault() { this.prevented = true; },
          stopPropagation() { this.stopped = true; },
          stopImmediatePropagation() { this.stopped = true; },
          ...ev,
        };
        for (const fn of [...(listeners.get(t) || [])]) fn(evt);
        return evt;
      },
      contains: (other) => {
        for (let c = other; c; c = c.parentElement) if (c === node) return true;
        return false;
      },
      closest: (sel) => {
        for (let c = node; c; c = c.parentElement) if (matchSel(c, sel)) return c;
        return null;
      },
      querySelectorAll: (sel) => {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (matchSel(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
      querySelector: (sel) => node.querySelectorAll(sel)[0] || null,
      getBoundingClientRect: () => ({ left: 20, top: 40, width: 256, bottom: 720, right: 276, height: 680 }),
    };
    return node;
  };

  const docListeners = new Map();
  const htmlEl = makeInteractiveNode('HTML');
  htmlEl.setAttribute('data-ag-cs-style', '1');
  htmlEl.setAttribute('data-ag-cs-lang', 'zh-CN');
  const headEl = makeInteractiveNode('HEAD');
  const bodyEl = makeInteractiveNode('BODY');
  const rootEl = makeInteractiveNode('DIV');
  rootEl.id = 'root';
  const layoutEl = makeInteractiveNode('DIV');
  const nativeSb = makeInteractiveNode('ASIDE');
  nativeSb.setAttribute('data-testid', 'conversation-list-sidebar');
  const mainEl = makeInteractiveNode('MAIN');
  const inputBox = makeInteractiveNode('DIV');
  inputBox.id = 'antigravity.agentSidePanelInputBox';
  const runningTrig = makeInteractiveNode('BUTTON');
  runningTrig.setAttribute('data-testid', 'model-selector-trigger');
  inputBox.appendChild(runningTrig);
  mainEl.appendChild(inputBox);
  layoutEl.appendChild(nativeSb);
  layoutEl.appendChild(mainEl);
  rootEl.appendChild(layoutEl);
  bodyEl.appendChild(rootEl);

  const dispatched = [];
  const fakeStore = {
    getState: () => ({
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini 4 Neon (High)', disabled: true, modelOrAlias: { choice: { case: 'model', value: 101 } } },
            { label: 'Gemini 4 Carbon (High)', quotaInfo: { remainingFraction: 0 }, modelOrAlias: { choice: { case: 'model', value: 102 } } },
            { label: 'Gemini 4 Argon (High)', tagDescription: 'Not included in your plan', modelOrAlias: { choice: { case: 'model', value: 103 } } },
            { label: 'Gemini 4 Hydrogen (High)', quotaInfo: { remainingFraction: null }, modelOrAlias: { choice: { case: 'model', value: 104 } } },
            { label: 'Gemini 3.8 Flash (Medium)', quotaInfo: { remainingFraction: 0.7 }, modelOrAlias: { choice: { case: 'model', value: 105 } } },
          ],
        },
      },
      trajectorySummaries: { summaries: {} },
    }),
    dispatch: (action) => dispatched.push(action),
    subscribe: () => () => {},
  };
  const fakeRouter = {
    state: { location: { pathname: '/' } },
    navigate: () => {},
    subscribe: () => () => {},
  };
  rootEl.__reactFiber$test = {
    tag: 10,
    memoizedProps: { value: { store: fakeStore } },
    child: { tag: 10, memoizedProps: { value: fakeRouter } },
  };

  const doc = {
    hidden: false,
    documentElement: htmlEl,
    body: bodyEl,
    head: headEl,
    activeElement: null,
    createElement: (tag) => makeInteractiveNode(tag),
    createElementNS: (_ns, tag) => makeInteractiveNode(tag),
    importNode: (n) => n,
    getElementById: (id) => (id === 'root' ? rootEl : bodyEl.querySelector('#' + id)),
    querySelector: (sel) => {
      if (sel === '[data-testid="conversation-list-sidebar"]') return nativeSb;
      if (sel === 'main') return mainEl;
      if (sel.includes('model-selector-trigger')) return runningTrig;
      return bodyEl.querySelector(sel);
    },
    querySelectorAll: (sel) => bodyEl.querySelectorAll(sel),
    addEventListener: (t, fn, cap) => {
      if (!docListeners.has(t)) docListeners.set(t, []);
      docListeners.get(t).push({ fn, cap: Boolean(cap && (cap === true || cap.capture)) });
    },
    removeEventListener: (t, fn) => {
      const list = docListeners.get(t);
      if (list) docListeners.set(t, list.filter((x) => x.fn !== fn));
    },
    dispatch: (t, ev = {}) => {
      const evt = { type: t, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; }, ...ev };
      const list = [...(docListeners.get(t) || [])];
      const ordered = [...list.filter((x) => x.cap), ...list.filter((x) => !x.cap)];
      for (const item of ordered) {
        item.fn(evt);
        if (evt.stopped) break;
      }
      return evt;
    },
  };

  const snap = {
    schemaVersion: 2,
    storeId: 'store-pr154-test',
    rev: 1,
    activeMode: 'chat',
    currentView: '/',
    chatDraft: { kind: 'knowledge', folderId: null, sparkProjectId: null },
    chatPolicy: {},
    knowledgeFolders: [{ id: 'kf-1', name: 'Notes', collapsed: false }],
    sparkProjects: [{ id: 'sp-1', name: 'Workspace', collapsed: false }],
    assignments: {},
    chatSidebar: {
      knowledge: {
        rootItems: [{ cascadeId: 'chat-1', title: 'Chat One', updatedAt: Date.now() }],
        folders: [{ id: 'kf-1', name: 'Notes', collapsed: false, items: [] }],
      },
      spark: {
        projects: [{ id: 'sp-1', name: 'Workspace', collapsed: false, items: [] }],
      },
      archived: { items: [], totalCount: 0 },
    },
    navRev: 1,
    draftRev: 1,
  };

  const sidebarI18n = require(path.join(ROOT_DIR, 'vendor', 'sidebar-studio', 'sidebar-i18n.json'));
  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'vi-VN' },
    location: { href: 'https://127.0.0.1:8686/', pathname: '/' },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (t) => clearTimeout(t),
    getComputedStyle: () => ({ position: 'static' }),
    __agPrismSidebarI18n: sidebarI18n,
    __agPrismSidebarBridge: {
      isOnline: () => true,
      call: async () => ({ ok: true, snapshot: snap }),
    },
    __agPrism: { getState: () => ({ cfg: { sidebarStudio: 'on', language: 'vi' } }) },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  runSidebarClientWithModals(clientSrc, sandbox);
  await new Promise((r) => setTimeout(r, 120));

  try {
    // 1) Auto-select first available model (skip disabled/zero-quota/plan-locked; keep remainingFraction=null available)
    const ghostBtns = bodyEl.querySelectorAll('.ag-prism-ghost-btn');
    const modelBtn = ghostBtns.find((b) => b.children.some((c) => c.textContent && c.textContent.includes('Gemini')));
    assert.ok(modelBtn, 'Chat Home model selector button must be mounted');
    const modelLbl = modelBtn.children.find((c) => c.tagName === 'SPAN');
    assert.ok(modelLbl.textContent.includes('Gemini 4 Hydrogen'), `Auto-select must skip unavailable models and pick Gemini 4 Hydrogen, got: ${modelLbl.textContent}`);

    // 2) Open model menu: unavailable models grayed/locked with lock icon and unclickable
    modelBtn.dispatch('click');
    const pop1 = bodyEl.querySelector('[data-testid="prism-chat-home-model-menu"]');
    assert.ok(pop1, 'Clicking model trigger must open prism-chat-home-model-menu');
    const opts = pop1.querySelectorAll('.ag-prism-model-opt');
    assert.equal(opts.length, 5);
    for (const lockedId of ['Gemini 4 Neon', 'Gemini 4 Carbon', 'Gemini 4 Argon']) {
      const opt = opts.find((o) => o.getAttribute('data-model-id') === lockedId);
      assert.equal(opt.disabled, true, `${lockedId} must be disabled`);
      assert.equal(opt.getAttribute('aria-disabled'), 'true');
      assert.equal(opt.style.opacity, '0.45');
      assert.equal(opt.style.cursor, 'not-allowed');
      const lockPaths = opt.querySelectorAll('path').map((p) => p.getAttribute('d'));
      assert.ok(lockPaths.includes('M7 11V7A5 5 0 0 1 17 7V11'), `${lockedId} must render lock SVG path instead of info fallback`);
      opt.dispatch('click');
    }
    // Menu stays open after clicking locked options and selection stays Gemini 4 Hydrogen
    assert.ok(bodyEl.querySelector('[data-testid="prism-chat-home-model-menu"]'), 'Clicking locked models must not close menu');
    assert.ok(modelLbl.textContent.includes('Gemini 4 Hydrogen'));

    // 3) Second click on model trigger toggles menu closed
    modelBtn.dispatch('click');
    assert.equal(bodyEl.querySelector('[data-testid="prism-chat-home-model-menu"]'), null, 'Second click on model button must toggle popover closed');

    // 4) Re-open and pick available model Gemini 3.8 Flash
    modelBtn.dispatch('click');
    const pop2 = bodyEl.querySelector('[data-testid="prism-chat-home-model-menu"]');
    const flashOpt = pop2.querySelectorAll('.ag-prism-model-opt').find((o) => o.getAttribute('data-model-id') === 'Gemini 3.8 Flash');
    assert.equal(flashOpt.disabled, false);
    flashOpt.dispatch('click');
    assert.equal(bodyEl.querySelector('[data-testid="prism-chat-home-model-menu"]'), null);
    assert.ok(modelLbl.textContent.includes('Gemini 3.8 Flash'));

    // 5) Running session model switch respects vi vs en toast copy
    snap.currentView = '/c/chat-1';
    fakeRouter.state.location.pathname = '/c/chat-1';
    doc.dispatch('click', { target: runningTrig });
    const runPopVi = bodyEl.querySelector('[data-testid="prism-chat-running-model-menu"]');
    assert.ok(runPopVi, 'Clicking running model trigger must open prism-chat-running-model-menu');
    runPopVi.querySelectorAll('.ag-prism-model-opt').find((o) => o.getAttribute('data-model-id') === 'Gemini 4 Hydrogen').dispatch('click');
    const toastVi = bodyEl.querySelector('.ag-prism-sb-toast');
    assert.ok(toastVi && toastVi.textContent === 'Đã chuyển sang Gemini 4 Hydrogen', `vi toast must stay Vietnamese, got: ${toastVi?.textContent}`);
    assert.ok(dispatched.some((a) => a.type === 'modelSelection/modelPicked' && a.payload.model === 104));

    sandbox.__agPrismSidebar.sync({ sidebarStudio: 'on', language: 'en' });
    doc.dispatch('click', { target: runningTrig });
    const runPopEn = bodyEl.querySelector('[data-testid="prism-chat-running-model-menu"]');
    runPopEn.querySelectorAll('.ag-prism-model-opt').find((o) => o.getAttribute('data-model-id') === 'Gemini 3.8 Flash').dispatch('click');
    const toastEn = bodyEl.querySelector('.ag-prism-sb-toast');
    assert.ok(toastEn && toastEn.textContent === 'Switched to Gemini 3.8 Flash', `en toast must be English, got: ${toastEn?.textContent}`);

    // 6) Sidebar contextmenu handlers call both preventDefault() and stopPropagation()
    const chatRowBtn = bodyEl.querySelector('.ag-prism-sb-row');
    const groupHeads = bodyEl.querySelectorAll('.ag-prism-sb-group-head');
    assert.ok(chatRowBtn, 'Chat session row must exist');
    assert.equal(groupHeads.length, 2, 'Both Knowledge folder header and Spark workspace header must exist');
    for (const target of [chatRowBtn, groupHeads[0], groupHeads[1]]) {
      const ev = target.dispatch('contextmenu');
      assert.equal(ev.prevented, true, 'Sidebar contextmenu must call preventDefault()');
      assert.equal(ev.stopped, true, 'Sidebar contextmenu must call stopPropagation() to suppress host native menu');
    }
  } finally {
    sandbox.__agPrismSidebar.destroy();
  }
});

test('Wave 2+3 macOS parity: SidebarStudioService pickFolder passes AG_PRISM_PICK_INIT_DIR to osascript and preserves -128 cancel', async () => {
  const src = fs.readFileSync(SERVICE_FILE, 'utf8');
  assert.ok(src.includes('AG_PRISM_PICK_INIT_DIR'), 'MAC_PICK_FOLDER_AS must read AG_PRISM_PICK_INIT_DIR');
  assert.ok(src.includes('default location (POSIX file pInit)'), 'MAC_PICK_FOLDER_AS must pass default location (POSIX file pInit)');
  assert.ok(src.includes('if errNum is -128 then error errMsg number errNum'), 'MAC_PICK_FOLDER_AS must rethrow -128 user cancel');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-sb-mac-pick-'));
  const realInitDir = fs.realpathSync(tmpDir);
  const calls = [];
  try {
    const svc = new SidebarStudioService({
      configDir: tmpDir,
      statePath: path.join(tmpDir, 'sidebar.json'),
      sparkRoot: path.join(tmpDir, 'spark'),
      knowledgeRoot: path.join(tmpDir, 'knowledge'),
      platform: 'darwin',
      execFile: async (bin, args, opts) => {
        calls.push({ bin, args, opts });
        if (calls.length === 1) return { stdout: `${realInitDir}\n` };
        const err = new Error('User canceled. (-128)');
        err.stderr = 'execution error: User canceled. (-128)';
        throw err;
      },
    });

    const okRes = await svc.pickFolder({ title: 'Pick Workspace', initialDir: tmpDir }, 'en');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.canceled, false);
    assert.equal(okRes.path, realInitDir);
    assert.equal(calls[0].bin, '/usr/bin/osascript');
    assert.equal(calls[0].opts.env.AG_PRISM_PICK_TITLE, 'Pick Workspace');
    assert.equal(calls[0].opts.env.AG_PRISM_PICK_INIT_DIR, realInitDir);

    const cancelRes = await svc.pickFolder({ title: 'Pick Workspace', initialDir: tmpDir }, 'en');
    assert.deepEqual(cancelRes, { ok: true, canceled: true, path: null }, 'macOS -128 error must resolve cleanly to canceled: true');
    svc.dispose?.();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sidebar-client-modals.js: all 6 modal/export workflows (policy Reset/Save, rename, delete session/folder/spark navigatedFallback, markdown export) + compiled Ch3 bundle & teardown', async () => {
  const modalsMod = require(CLIENT_MODALS_FILE);
  assert.equal(typeof modalsMod.createModals, 'function', 'sidebar-client-modals.js must export createModals');

  const makeEl = (tag, cls = '', text = '') => {
    const attrs = new Map();
    const classes = new Set(String(cls || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const node = {
      tagName: String(tag).toUpperCase(),
      type: '',
      value: '',
      placeholder: '',
      disabled: false,
      href: '',
      download: '',
      isConnected: true,
      textContent: String(text || ''),
      children: [],
      parentElement: null,
      clicked: false,
      focused: false,
      selected: false,
      classList: {
        add: (...xs) => xs.forEach((x) => classes.add(x)),
        remove: (...xs) => xs.forEach((x) => classes.delete(x)),
        contains: (x) => classes.has(x),
      },
      setAttribute: (k, v) => attrs.set(String(k), String(v)),
      getAttribute: (k) => (attrs.has(String(k)) ? attrs.get(String(k)) : null),
      appendChild: (ch) => { ch.parentElement = node; node.children.push(ch); return ch; },
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      dispatch: async (t, ev = {}) => {
        const evt = { type: t, target: node, prevented: false, preventDefault() { this.prevented = true; }, ...ev };
        for (const fn of [...(listeners.get(t) || [])]) await fn(evt);
        return evt;
      },
      click: () => { node.clicked = true; return node.dispatch('click'); },
      focus: () => { node.focused = true; },
      select: () => { node.selected = true; },
      querySelectorAll: (sel) => {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (
              (sel.startsWith('.') && ch.classList.contains(sel.slice(1))) ||
              ch.tagName === sel.toUpperCase()
            ) out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
    };
    return node;
  };
  const clearNode = (n) => { n.children.length = 0; };

  const rpcCalls = [];
  const toasts = [];
  const navCalls = [];
  let syncChromeCalls = 0;
  let catalogSyncCalls = 0;
  let activeModal = null;
  let modalClosedCount = 0;

  const DEFAULT_CHAT_POLICY = {
    pure: { webSearch: true, imageAndFiles: true, keepUserRules: true, zeroTools: false, instructionsEnabled: false, instructions: '', allowedPlugins: [], allowedMcps: [] },
    spark: { fileAccess: true, schedule: false, webSearch: true, imageAndFiles: true, keepUserRules: true, sandbox: false, instructionsEnabled: false, instructions: '', allowedPlugins: [], allowedMcps: [] },
    showTelemetryAboveComposer: true,
    showStarterChips: true,
  };
  let curPolicy = {
    pure: { webSearch: false, imageAndFiles: false, keepUserRules: false, zeroTools: true, instructionsEnabled: true, instructions: 'Keep Pure concise', allowedPlugins: ['p1'], allowedMcps: ['m1'] },
    spark: { fileAccess: false, schedule: true, webSearch: false, imageAndFiles: false, keepUserRules: false, sandbox: true, instructionsEnabled: false, instructions: 'Spark draft', allowedPlugins: ['p1'], allowedMcps: ['m1'] },
    showTelemetryAboveComposer: false,
    showStarterChips: false,
  };
  const hostCaps = {
    loaded: true,
    plugins: [{ name: 'p1', displayName: 'Plugin One', description: 'Desc', isBuiltin: true, hasMcp: true, hasHooks: true }],
    mcps: [{ serverName: 'm1', toolCount: 3, status: 2, pluginName: 'p1' }],
  };
  let lsWrapRes = { markdown: '# Exported Chat\nHello' };
  let lsClientRes = null;
  const modals = modalsMod.createModals({
    T: (k, ...args) => (args.length ? `${k}:${args.join(',')}` : k),
    el: makeEl,
    clearNode,
    makeMonoSvg: (name) => makeEl('svg', `ico-${name}`),
    openModal: (builder) => {
      const box = makeEl('div', 'ag-prism-modal');
      activeModal = box;
      const close = () => { modalClosedCount += 1; box.isConnected = false; activeModal = null; };
      builder(box, close);
    },
    callDaemonRpc: async (action, payload) => {
      rpcCalls.push({ action, payload });
      return { ok: true, result: { navigatedFallback: true } };
    },
    showToast: (msg) => toasts.push(msg),
    DEFAULT_CHAT_POLICY,
    navigateHostRoute: (route) => navCalls.push(route),
    getEffectiveChatPolicy: () => curPolicy,
    getHostLsClient: () => (lsClientRes !== null ? { convertTrajectoryToMarkdown: async () => lsClientRes } : null),
    getHost: () => ({ lsWrapper: lsWrapRes !== null ? { convertTrajectoryToMarkdown: async () => { if (lsWrapRes instanceof Error) throw lsWrapRes; return lsWrapRes; } } : null }),
    getHostCapabilities: () => hostCaps,
    getActiveModal: () => activeModal,
    refreshHostCapabilities: async () => hostCaps,
    scheduleCatalogSync: () => { catalogSyncCalls += 1; },
    syncChatComposerChrome: () => { syncChromeCalls += 1; },
  });

  // 1) openChatPolicyModal: tab switch, custom instructions textarea + toggle + reset + Save RPC
  modals.openChatPolicyModal('pure');
  assert.ok(activeModal, 'openChatPolicyModal must mount modal box');
  const pureTextarea = activeModal.querySelectorAll('textarea')[0];
  assert.ok(pureTextarea, 'openChatPolicyModal must render custom instructions textarea');
  assert.equal(pureTextarea.value, 'Keep Pure concise');
  assert.equal(pureTextarea.disabled, false);
  const policyBtns = activeModal.querySelectorAll('.ag-prism-modal-btn');
  const resetBtn = policyBtns.find((b) => b.textContent === 'resetDefault');
  const savePolicyBtn = policyBtns.find((b) => b.textContent === 'saveAndApply');
  const tabs = activeModal.querySelectorAll('.ag-prism-policy-tab');
  assert.equal(tabs.length, 2);
  await tabs[1].click(); // switch to spark tab
  assert.equal(tabs[1].getAttribute('data-active'), '1');
  const sparkTextarea = activeModal.querySelectorAll('textarea')[0];
  assert.equal(sparkTextarea.value, 'Spark draft');
  assert.equal(sparkTextarea.disabled, true);
  await resetBtn.click(); // P0-2 regression: must use DEFAULT_CHAT_POLICY without ReferenceError
  await savePolicyBtn.click();
  assert.equal(rpcCalls[0].action, 'set-prefs');
  assert.deepEqual(rpcCalls[0].payload.patch.chatPolicy.pure, DEFAULT_CHAT_POLICY.pure);
  assert.deepEqual(rpcCalls[0].payload.patch.chatPolicy.spark, DEFAULT_CHAT_POLICY.spark);
  assert.equal(rpcCalls[0].payload.patch.chatPolicy.showTelemetryAboveComposer, true);
  assert.equal(syncChromeCalls, 1);
  assert.ok(toasts.includes('savedToast'));

  // 2) openRenameModal: ignores blank input, trims valid input on Enter/click, closes on Escape
  const submittedNames = [];
  modals.openRenameModal('Rename', '  Old  ', 'Placeholder', (v) => submittedNames.push(v));
  const renInp = activeModal.querySelectorAll('input')[0];
  renInp.value = '   ';
  await renInp.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(submittedNames, [], 'Blank rename input must not submit');
  renInp.value = '  Renamed Session  ';
  await renInp.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(submittedNames, ['Renamed Session']);
  modals.openRenameModal('Rename', 'Keep', '', (v) => submittedNames.push(v));
  await activeModal.querySelectorAll('input')[0].dispatch('keydown', { key: 'Escape' });
  assert.equal(activeModal, null, 'Escape must close rename modal');

  // 3) openDeleteSessionModal: archive & delete both trigger navigateHostRoute('/') on navigatedFallback (P0-3)
  modals.openDeleteSessionModal({ cascadeId: 'c-1', title: 'Chat 1', archived: false });
  const archBtn = activeModal.querySelectorAll('.ag-prism-modal-btn').find((b) => b.getAttribute('data-variant') === 'primary');
  await archBtn.click();
  assert.equal(rpcCalls[rpcCalls.length - 1].action, 'archive-chat-session');
  assert.equal(navCalls.length, 1);
  assert.equal(navCalls[0], '/');

  modals.openDeleteSessionModal({ cascadeId: 'c-2', title: 'Chat 2', archived: true });
  const delBtn = activeModal.querySelectorAll('.ag-prism-modal-btn').find((b) => b.getAttribute('data-variant') === 'danger');
  await delBtn.click();
  assert.equal(rpcCalls[rpcCalls.length - 1].action, 'delete-chat-session');
  assert.equal(navCalls.length, 2);
  assert.equal(catalogSyncCalls, 1);

  // 4) openDeleteFolderModal (empty + non-empty) & 5) openDeleteSparkModal (empty + non-empty)
  modals.openDeleteFolderModal({ id: 'kf-empty', name: 'Empty', items: [] });
  await activeModal.querySelectorAll('.ag-prism-modal-btn').find((b) => b.getAttribute('data-variant') === 'danger').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rpcCalls[rpcCalls.length - 1].action, 'delete-knowledge-folder');
  assert.equal(rpcCalls[rpcCalls.length - 1].payload.childAction, 'move-to-root');
  assert.equal(navCalls.length, 3);

  modals.openDeleteFolderModal({ id: 'kf-full', name: 'Full', items: [{ cascadeId: 'a' }] });
  await activeModal.querySelectorAll('.ag-prism-modal-btn').find((b) => b.getAttribute('data-variant') === 'danger').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rpcCalls[rpcCalls.length - 1].payload.childAction, 'delete');
  assert.equal(navCalls.length, 4);

  modals.openDeleteSparkModal({ id: 'sp-empty', name: 'EmptyWS', items: [] });
  await activeModal.querySelectorAll('.ag-prism-modal-btn').find((b) => b.getAttribute('data-variant') === 'danger').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rpcCalls[rpcCalls.length - 1].action, 'unlink-spark-project');
  assert.equal(rpcCalls[rpcCalls.length - 1].payload.childAction, 'unbind');
  assert.equal(navCalls.length, 5);

  modals.openDeleteSparkModal({ id: 'sp-full', name: 'FullWS', items: [{ cascadeId: 'b' }] });
  await activeModal.querySelectorAll('.ag-prism-modal-btn').find((b) => b.getAttribute('data-variant') === 'danger').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rpcCalls[rpcCalls.length - 1].payload.childAction, 'delete');
  assert.equal(navCalls.length, 6);

  // 6) exportChatMarkdown: success (clipboard + Blob download), empty fallback, and error handling
  const prevDoc = globalThis.document;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevUrl = globalThis.URL;
  const prevBlob = globalThis.Blob;
  let copiedMd = '';
  let downloadedAnchor = null;
  let createdBlobUrls = 0;
  try {
    globalThis.document = { createElement: (t) => { downloadedAnchor = makeEl(t); return downloadedAnchor; } };
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async (s) => { copiedMd = s; } } },
    });
    globalThis.Blob = class MockBlob { constructor(parts, opts) { this.parts = parts; this.opts = opts; } };
    globalThis.URL = { createObjectURL: () => { createdBlobUrls += 1; return 'blob:md-1'; }, revokeObjectURL: () => {} };

    await modals.exportChatMarkdown({ cascadeId: 'c-exp', title: 'Report: A/B*?' });
    assert.equal(copiedMd, '# Exported Chat\nHello');
    assert.equal(createdBlobUrls, 1);
    assert.equal(downloadedAnchor.clicked, true);
    assert.equal(downloadedAnchor.download, 'Report_ A_B__.md');
    assert.equal(toasts[toasts.length - 1], 'exportOk');

    lsWrapRes = null;
    lsClientRes = '';
    await modals.exportChatMarkdown({ cascadeId: 'c-empty', title: 'Empty' });
    assert.equal(toasts[toasts.length - 1], 'exportEmpty');

    lsWrapRes = new Error('ls offline');
    await modals.exportChatMarkdown({ cascadeId: 'c-err', title: 'Err' });
    assert.equal(toasts[toasts.length - 1], 'exportFail');
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav); else delete globalThis.navigator;
    globalThis.URL = prevUrl;
    globalThis.Blob = prevBlob;
  }
  assert.ok(modalClosedCount >= 7);

  // 7) Compiled Ch3 bundle (separate minification of modals + client) & SIDEBAR_REMOVE_EXPRESSION teardown
  const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
  const ch3Expr = cdp.buildSidebarStudioExpression({ ...cdp.DEFAULT_CONFIG, sidebarStudio: 'on', language: 'en' }, { noDiskCache: true });
  assert.ok(ch3Expr.includes('__agPrismSidebarModals'), 'Compiled Ch3 bundle must embed sidebar-client-modals.js');
  assert.doesNotThrow(() => new vm.Script(ch3Expr), 'Compiled Ch3 bundle must parse cleanly');
  const teardownSb = {
    document: { documentElement: { removeAttribute() {} }, getElementById: () => null, querySelectorAll: () => [] },
    __agPrismSidebarModals: modalsMod,
    __agPrismSidebar: { destroy() {} },
  };
  teardownSb.window = teardownSb;
  teardownSb.globalThis = teardownSb;
  vm.runInNewContext(cdp.SIDEBAR_REMOVE_EXPRESSION, teardownSb);
  assert.equal(teardownSb.__agPrismSidebarModals, undefined, 'SIDEBAR_REMOVE_EXPRESSION must delete __agPrismSidebarModals');
});
