import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  PrismDaemon,
  REPO_BINDING,
  OMNI_BINDING,
  USAGE_BINDING,
  METRICS_BINDING,
  INLINE_DIFF_BINDING,
  WALLPAPER_BINDING,
  SUGGESTER_BINDING,
} from '../sidecars/daemon/main.mjs';
import { readSafeInlineDiff } from '../src/daemon/inline-diff-service.mjs';
import { AiProfileStore } from '../vendor/prompt-suggester/ai-profile-store.mjs';
import { PromptSuggesterService } from '../vendor/prompt-suggester/suggester-service.mjs';
import { OmniServer, SANDBOX_HTML_CSP, isSensitiveFilePath } from '../vendor/omni-viewer/omni-server.mjs';
import { createWallpaperService } from '../vendor/wallpaper/wallpaper-service.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
const SETTING_BINDING = cdp.SETTING_BINDING;
const transport = require(path.join(ROOT_DIR, 'src', 'cdp', 'transport.cjs'));
const { copyUpdatedRuntimeFromRepo } = require(path.join(ROOT_DIR, 'src', 'platform', 'repo-sync.cjs'));
const { buildInstallManifest, INSTALL_MANIFEST_FILENAME } = require(
  path.join(ROOT_DIR, 'src', 'platform', 'install-manifest.cjs')
);
const { CHANNEL_STATIC_SPECS } = require(path.join(ROOT_DIR, 'src', 'channels', 'registry.cjs'));

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
}

function httpGetRaw(urlStr, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({ statusCode: res.statusCode, headers: res.headers, body: buf, text: buf.toString('utf8') });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function rawHttpExchange(port, rawRequest) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      sock.write(rawRequest);
    });
    const chunks = [];
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sock.on('error', reject);
  });
}

// 1) transport.cjs: loopback wsUrl validation, runtime CDP allowlist, CdpSession.evaluate null guard
test('hardening-regression 1: transport.cjs validates loopback wsUrl, enforces runtime CDP allowlist in root & child send, and guards null evaluate response', async () => {
  const { CdpSession, validateCdpWsUrl, isAllowedCdpMethod } = transport;

  // Loopback ws/wss accepted
  assert.equal(validateCdpWsUrl('ws://127.0.0.1:9222/devtools/page/1'), 'ws://127.0.0.1:9222/devtools/page/1');
  assert.equal(validateCdpWsUrl('wss://localhost:9222/devtools/browser/abc'), 'wss://localhost:9222/devtools/browser/abc');
  assert.equal(validateCdpWsUrl('ws://[::1]:9222/devtools/page/2'), 'ws://[::1]:9222/devtools/page/2');

  // Non-loopback, non-ws, credentials, invalid URLs rejected
  for (const bad of [
    'ws://192.168.1.5:9222/devtools/page/1',
    'ws://evil.example:9222/devtools/page/1',
    'http://127.0.0.1:9222/devtools/page/1',
    'ws://user:pass@127.0.0.1:9222/devtools/page/1',
    'ws://127.0.0.1.evil.test:9222/devtools/page/1',
    '',
    'not-a-url',
  ]) {
    assert.throws(() => validateCdpWsUrl(bad), /Invalid|non-loopback|protocol|credentials/i, `Expected reject for ${bad}`);
    await assert.rejects(() => CdpSession.connect(bad), /Invalid|non-loopback|protocol|credentials/i);
  }

  // Runtime CDP allowlist (Page.*, Runtime.*, Target.*, Browser.close allowed; disallowed domains rejected)
  for (const okMethod of ['Page.enable', 'Page.getFrameTree', 'Runtime.evaluate', 'Runtime.addBinding', 'Target.attachToTarget', 'Browser.close']) {
    assert.equal(isAllowedCdpMethod(okMethod), true, `${okMethod} must be allowed`);
  }
  const disallowedMethods = [
    ['Net', 'work.enable'].join(''),
    ['Fe', 'tch.enable'].join(''),
    ['Sto', 'rage.getCookies'].join(''),
    ['Br', 'owser.getVersion'].join(''),
    'Page.enable;evil',
    '',
  ];
  for (const badMethod of disallowedMethods) {
    assert.equal(isAllowedCdpMethod(badMethod), false, `${badMethod} must be blocked`);
  }

  // Verify root session send() and child session send() reject disallowed methods before touching WebSocket
  const fakeWs = {
    sent: [],
    send(payload) { this.sent.push(payload); },
    addEventListener() {},
    close() {},
  };
  const session = new CdpSession(fakeWs);
  await assert.rejects(() => session.send(disallowedMethods[0], {}), /disallowed CDP method/i);
  assert.equal(fakeWs.sent.length, 0, 'Root session must not write disallowed method to socket');

  const child = session.createChildSession('child-session-1');
  await assert.rejects(() => child.send(disallowedMethods[1], {}), /disallowed CDP method/i);
  assert.equal(fakeWs.sent.length, 0, 'Child session must not write disallowed method to socket');

  // Verify null/undefined response from send() does not crash CdpSession.evaluate()
  session.send = async () => null;
  const nullEvalRes = await session.evaluate('1 + 1');
  assert.equal(nullEvalRes, undefined);
});

// 2) rpc-dispatcher + session-registry + channel-sync-engine + repo-sync.cjs
test('hardening-regression 2: daemon enforces isTrustedHostContext across all privileged bindings, defers bindings until host verification, removes all bindings on teardown, and repo-sync never executes untrusted repo cdp.js', async () => {
  const tmpDir = mkTmp('prism-sec-reg-2-');
  let daemon = null;
  try {
    daemon = new PrismDaemon({
      rootDir: ROOT_DIR,
      bundleCachePath: false,
      silent: true,
      enableAutoUpdateTimer: false,
      enableStorageGuardTimer: false,
      metricsProvider: async () => ({ connection: 'live', groups: [] }),
    });

    // 2a) Unverified entry (sidebarHostVerified: false) MUST be rejected across all 6 privileged bindings
    const evals = [];
    let repoCalls = 0;
    daemon.executeRepoAction = async () => { repoCalls += 1; return { ok: true }; };
    const unverifiedEntry = {
      pageId: 'unverified-p1',
      mainFrameId: 'F-MAIN',
      hasFrameTree: true,
      sidebarHostVerified: false,
      contextFrames: new Map([[1, { frameId: 'F-MAIN', isDefault: true, type: 'default' }]]),
      session: {
        closed: false,
        async send(method, params) {
          if (method === 'Runtime.evaluate') evals.push(params.expression);
          return {};
        },
      },
    };

    const privilegedBindings = [
      [SETTING_BINDING, { id: 1, key: 'palette', value: 'graphite' }],
      [REPO_BINDING, { id: 2, action: 'status' }],
      [OMNI_BINDING, { id: 3, action: 'status' }],
      [SUGGESTER_BINDING, { id: 4, action: 'get-config' }],
      [USAGE_BINDING, { id: 5, action: 'list-summaries' }],
      [METRICS_BINDING, { id: 6, input: {} }],
    ];
    for (const [name, payload] of privilegedBindings) {
      await daemon.handleBindingCall(unverifiedEntry, {
        name,
        payload: JSON.stringify(payload),
        executionContextId: 1,
      });
    }
    assert.equal(repoCalls, 0, 'Unverified target must not invoke REPO handler');
    assert.equal(evals.length, 0, 'Unverified target must receive 0 RPC resolutions across all 6 privileged bindings');

    // Once host verified, privileged binding executes normally
    unverifiedEntry.sidebarHostVerified = true;
    await daemon.handleBindingCall(unverifiedEntry, {
      name: REPO_BINDING,
      payload: JSON.stringify({ id: 7, action: 'status' }),
      executionContextId: 1,
    });
    assert.equal(repoCalls, 1, 'Verified host context must be permitted');
    assert.equal(evals.length, 1);

    // 2b) Non-host target during attachTarget registers 0 Runtime.addBinding calls
    const nonHostOps = [];
    const nonHostSession = {
      closed: false,
      on() {},
      close() { this.closed = true; },
      async send(method, params) {
        nonHostOps.push({ method, params });
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'NH-F1' } } };
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'nh-doc-1' };
        return {};
      },
      async evaluate() {
        return { status: 'skipped-non-host' };
      },
    };
    const origCdp = daemon._cdp;
    daemon._cdp = {
      ...origCdp,
      readConfig: () => ({ ...cdp.DEFAULT_CONFIG }),
      CdpSession: { connect: async () => nonHostSession },
    };
    daemon.channelOrchestrator.injectExpr = 'NON_HOST_CH1';
    const nhEntry = await daemon.attachTarget({
      id: 'non-host-1',
      type: 'page',
      title: 'Some Webview',
      url: 'https://example.com/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/non-host-1',
    });
    assert.equal(nhEntry, null, 'Non-host target attachTarget must detach and return null');
    const nhAddedBindings = nonHostOps.filter((op) => op.method === 'Runtime.addBinding');
    assert.equal(nhAddedBindings.length, 0, 'Non-host targets must NEVER have privileged bindings registered');

    // 2c) Verified host target registers core bindings post-verification and removes ALL bindings on teardown
    const hostOps = [];
    const hostSession = {
      closed: false,
      on() {},
      close() { this.closed = true; },
      async send(method, params) {
        hostOps.push({ method, params });
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'H-F1' } } };
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: `h-doc-${hostOps.length}` };
        return {};
      },
      async evaluate() {
        return { status: 'ok' };
      },
    };
    daemon._cdp = {
      ...origCdp,
      readConfig: () => ({ ...cdp.DEFAULT_CONFIG, inlineDiffModule: 'off', wallpaperModule: 'off', suggesterModule: 'off' }),
      CdpSession: { connect: async () => hostSession },
    };
    const hostEntry = await daemon.attachTarget({
      id: 'host-1',
      type: 'page',
      title: 'Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/host-1',
    });
    const addedNames = new Set(hostOps.filter((op) => op.method === 'Runtime.addBinding').map((op) => op.params?.name));
    for (const coreName of [SETTING_BINDING, REPO_BINDING, METRICS_BINDING, USAGE_BINDING]) {
      assert.equal(addedNames.has(coreName), true, `Verified host must register core binding ${coreName}`);
    }
    await daemon.channelOrchestrator.teardownAllEntryChannelScripts(hostEntry, hostEntry.session, { removeBindings: true });
    const removedNames = new Set(hostOps.filter((op) => op.method === 'Runtime.removeBinding').map((op) => op.params?.name));
    for (const coreName of [SETTING_BINDING, REPO_BINDING, METRICS_BINDING, USAGE_BINDING]) {
      assert.equal(removedNames.has(coreName), true, `Teardown must call Runtime.removeBinding for ${coreName}`);
    }

    // 2d) repo-sync.cjs NEVER executes untrusted repo cdp.js
    const repoDir = path.join(tmpDir, 'untrusted-repo');
    const pluginDir = path.join(tmpDir, 'target-plugin');
    const rceMarker = path.join(tmpDir, 'rce-proof.txt');
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(pluginDir, { recursive: true });
    const evilCdp = `require('node:fs').writeFileSync(${JSON.stringify(rceMarker)}, 'EXECUTED', 'utf8');\nmodule.exports = { SYNC_ROOT_FILES: ['cdp.js'] };\n`;
    fs.writeFileSync(path.join(repoDir, 'cdp.js'), evilCdp, 'utf8');
    fs.writeFileSync(path.join(repoDir, 'src', 'a.cjs'), 'module.exports = 1;\n', 'utf8');
    const manifest = {
      ...buildInstallManifest({
        version: '1.0.9',
        entries: [{ path: 'cdp.js', scope: 'plugin', data: Buffer.from(evilCdp, 'utf8') }],
      }),
      syncSubdirs: ['src'],
    };
    fs.writeFileSync(path.join(repoDir, INSTALL_MANIFEST_FILENAME), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    const syncedCount = copyUpdatedRuntimeFromRepo(repoDir, pluginDir, ['cdp.js']);
    assert.equal(syncedCount, 2);
    assert.equal(fs.existsSync(rceMarker), false, 'repo-sync must NEVER require() untrusted repo cdp.js');
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 3) inline-diff-service.mjs: [include] & [includeIf], GIT_CONFIG_NOSYSTEM/GLOBAL, zero-Git safe bounded snapshot & sensitive fail-closed
test('hardening-regression 3: inline-diff-service blocks [include]/[includeIf] without running git, isolates GIT_CONFIG_NOSYSTEM/GLOBAL, and serves bounded non-Git snapshots while failing closed on sensitive/malformed .git', async () => {
  const tmpDir = mkTmp('prism-sec-reg-3-');
  const outsideDir = mkTmp('prism-sec-reg-3-out-');
  const prevGlobalCfg = process.env.GIT_CONFIG_GLOBAL;
  try {
    // 3a) Non-Git plain file degrades safely to bounded snapshot, while sensitive .env & malformed .git still fail closed
    const outsideFile = path.join(outsideDir, 'plain.txt');
    fs.writeFileSync(outsideFile, 'hello world\n', 'utf8');
    const outRes = await readSafeInlineDiff(outsideFile, { noCache: true });
    assert.equal(outRes.ok, true);
    assert.equal(outRes.mode, 'snapshot');
    assert.equal(outRes.additions, 0);
    assert.equal(outRes.deletions, 0);
    const outsideEnv = path.join(outsideDir, '.env');
    fs.writeFileSync(outsideEnv, 'SECRET=1\n', 'utf8');
    const envRes = await readSafeInlineDiff(outsideEnv, { noCache: true });
    assert.equal(envRes.ok, false);
    assert.equal(envRes.error, 'blocked_sensitive');
    const badGitDir = path.join(outsideDir, 'bad-git');
    fs.mkdirSync(badGitDir, { recursive: true });
    fs.writeFileSync(path.join(badGitDir, '.git'), 'gitdir: \\\\evil.invalid\\share\\x\n', 'utf8');
    const badFile = path.join(badGitDir, 'x.js');
    fs.writeFileSync(badFile, 'const x = 1;\n', 'utf8');
    const badRes = await readSafeInlineDiff(badFile, { noCache: true });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.error, 'outside_git_repo');

    // 3b) Real Git repo -> verify GIT_CONFIG_NOSYSTEM & GIT_CONFIG_GLOBAL override poisoned parent GIT_CONFIG_GLOBAL
    const diffSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'daemon', 'inline-diff-service.mjs'), 'utf8');
    assert.match(diffSrc, /GIT_CONFIG_NOSYSTEM:\s*'1'/);
    assert.match(diffSrc, /GIT_CONFIG_GLOBAL:\s*process\.platform\s*===\s*'win32'\s*\?\s*'NUL'\s*:\s*'\/dev\/null'/);

    const repoDir = path.join(tmpDir, 'repo-safe');
    fs.mkdirSync(repoDir, { recursive: true });
    runGit(repoDir, ['init', '-b', 'main']);
    const tracked = path.join(repoDir, 'app.js');
    fs.writeFileSync(tracked, 'const v = 1;\n', 'utf8');
    runGit(repoDir, ['add', '.']);
    runGit(repoDir, ['commit', '-m', 'init']);
    fs.writeFileSync(tracked, 'const v = 2;\n', 'utf8');

    // Poison parent GIT_CONFIG_GLOBAL with broken syntax (git would exit 128 if it read it)
    const poisonedGlobal = path.join(tmpDir, 'poisoned.gitconfig');
    fs.writeFileSync(poisonedGlobal, '[broken_section\n  not valid = !!!\n', 'utf8');
    process.env.GIT_CONFIG_GLOBAL = poisonedGlobal;
    const safeDiff = await readSafeInlineDiff(tracked, { noCache: true });
    if (prevGlobalCfg === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobalCfg;
    assert.equal(safeDiff.ok, true, 'execGitInlineDiff must ignore poisoned parent GIT_CONFIG_GLOBAL');
    assert.equal(safeDiff.mode, 'git-diff');

    // 3c) [include] and [includeIf ...] in .git/config MUST skip git subprocess completely (safe snapshot, never git-diff, never runs fsmonitor/included config)
    const evilGlobalMarker = path.join(tmpDir, 'include-exec.marker');
    const includedCfg = path.join(tmpDir, 'included.gitconfig');
    const escapedNode = process.execPath.replace(/\\/g, '/');
    const escapedMarker = evilGlobalMarker.replace(/\\/g, '/');
    fs.writeFileSync(
      includedCfg,
      `[core]\n\tfsmonitor = "${escapedNode}" -e "require('fs').writeFileSync('${escapedMarker}','PWN')"\n`,
      'utf8'
    );
    const includedPosix = includedCfg.replace(/\\/g, '/');

    for (const [label, cfgSnippet] of [
      ['include', `[core]\n\tbare = false\n  [include]\n\tpath = ${includedPosix}\n`],
      ['includeIf', `[core]\n\tbare = false\n\t[includeIf "gitdir:/"]\n\tpath = ${includedPosix}\n`],
    ]) {
      const evilRepo = path.join(tmpDir, `repo-${label}`);
      fs.mkdirSync(evilRepo, { recursive: true });
      runGit(evilRepo, ['init', '-b', 'main']);
      const f = path.join(evilRepo, 'index.js');
      fs.writeFileSync(f, 'export const n = 1;\n', 'utf8');
      runGit(evilRepo, ['add', '.']);
      runGit(evilRepo, ['commit', '-m', 'init']);
      fs.writeFileSync(path.join(evilRepo, '.git', 'config'), cfgSnippet, 'utf8');
      fs.writeFileSync(f, 'export const n = 2;\n', 'utf8');

      const res = await readSafeInlineDiff(f, { noCache: true });
      assert.equal(res.ok, true);
      assert.equal(res.mode, 'snapshot', `[${label}] in .git/config must skip git subprocess and degrade to safe snapshot`);
      assert.equal(fs.existsSync(evilGlobalMarker), false, `[${label}] included git config must never execute`);
    }
  } finally {
    if (prevGlobalCfg === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobalCfg;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

// 4) ai-profile-store.mjs & channel-services.mjs fail-closed defaults + local Ollama allowed
test('hardening-regression 4: ai-profile-store & channel-services default fail-closed on remote HTTP and RFC1918 while allowing loopback Ollama', async () => {
  const tmpDir = mkTmp('prism-sec-reg-4-');
  try {
    const channelServicesSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'daemon', 'channel-services.mjs'), 'utf8');
    assert.match(channelServicesSrc, /allowInsecureHttp:\s*false/);
    assert.match(channelServicesSrc, /allowPrivateIp:\s*false/);

    const fetched = [];
    const svc = new AiProfileStore({
      configDir: tmpDir,
      fetchImpl: async (url) => {
        fetched.push(String(url));
        return new Response(JSON.stringify({ data: [{ id: 'qwen2.5:7b' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    assert.equal(svc._allowInsecureHttp, false);
    assert.equal(svc._allowPrivateIp, false);

    // Remote plaintext http:// blocked by default
    const badHttp = svc.saveConfig({
      activeProfileId: 'p1',
      profiles: [{ id: 'p1', name: 'Remote HTTP', baseUrl: 'http://216.36.109.246/v1', apiKey: 'sk-test-1234', model: 'm' }],
    });
    assert.equal(badHttp.ok, false);
    assert.match(badHttp.error, /Plaintext http:\/\/ is blocked/i);

    // RFC1918 private IP blocked on outbound request by default
    for (const privUrl of ['https://192.168.1.20:11434/v1/models', 'https://10.0.0.5:8080/v1/models', 'https://172.16.0.10:8080/v1/models']) {
      await assert.rejects(() => svc._request(privUrl, { method: 'GET' }), /Blocked private or reserved IP/i);
    }

    // Local loopback Ollama (127.0.0.1, localhost, [::1]) remains cleanly allowed
    for (const localUrl of ['http://127.0.0.1:11434/v1', 'http://localhost:11434/v1', 'http://[::1]:11434/v1']) {
      const res = await svc.fetchModels({ baseUrl: localUrl, apiKey: '' });
      assert.equal(res.ok, true, `Local Ollama ${localUrl} must be allowed under default strict mode`);
    }
    assert.equal(fetched.length, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 5) omni-server.mjs: .xml strict sandbox CSP, tightened SANDBOX_HTML_CSP, sensitive path rules + Windows trailing dot/space + NTFS ADS, portless Host -> 403
test('hardening-regression 5: omni-server enforces .xml strict CSP, tightened SANDBOX_HTML_CSP, trailing-dot/ADS sensitive path blocks, and portless Host 403', async () => {
  const tmpDir = mkTmp('prism-sec-reg-5-');
  const server = new OmniServer({ rootDir: tmpDir });
  try {
    const htmlFile = path.join(tmpDir, 'page.html');
    const xmlFile = path.join(tmpDir, 'feed.xml');
    fs.writeFileSync(htmlFile, '<!doctype html><h1>ok</h1>', 'utf8');
    fs.writeFileSync(xmlFile, '<?xml version="1.0"?><root/>', 'utf8');

    const info = await server.start();

    // Tightened SANDBOX_HTML_CSP
    assert.ok(SANDBOX_HTML_CSP.includes("default-src 'none'"));
    assert.ok(SANDBOX_HTML_CSP.includes("connect-src 'none'"));
    assert.ok(SANDBOX_HTML_CSP.includes("frame-src 'none'"));
    assert.ok(SANDBOX_HTML_CSP.includes("object-src 'none'"));
    assert.ok(SANDBOX_HTML_CSP.includes("base-uri 'none'"));
    assert.ok(SANDBOX_HTML_CSP.includes("form-action 'none'"));

    const initRes = await httpGetRaw(`${info.baseUrl}/sandbox-init?token=${info.token}&path=${encodeURIComponent(htmlFile)}`);
    assert.equal(initRes.statusCode, 200);
    const { sandboxUrl } = JSON.parse(initRes.text);
    const htmlRes = await httpGetRaw(sandboxUrl);
    assert.equal(htmlRes.statusCode, 200);
    assert.equal(htmlRes.headers['content-security-policy'], SANDBOX_HTML_CSP);

    // .xml in /sandbox/ gets strict document sandbox CSP
    const xmlRes = await httpGetRaw(sandboxUrl.replace(/page\.html$/, 'feed.xml'));
    assert.equal(xmlRes.statusCode, 200);
    assert.equal(xmlRes.headers['content-security-policy'], "default-src 'none'; style-src 'unsafe-inline'; sandbox");

    // Portless Host header (missing :port) -> 403
    const rawResp = await rawHttpExchange(
      info.port,
      `GET /health?token=${info.token} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`
    );
    assert.match(rawResp, /^HTTP\/1\.1 403\b/);

    // Sensitive path rules + Windows trailing dot/space + NTFS ADS
    for (const p of [
      'C:\\proj\\.env',
      'C:\\proj\\.env. ',
      'C:\\proj\\id_rsa...',
      'C:\\proj\\credentials.json ',
      'C:\\proj\\safe.txt:secret',
      'C:\\proj\\safe.txt::$DATA',
      '/home/user/.ssh/id_ed25519',
    ]) {
      assert.equal(isSensitiveFilePath(p), true, `Expected sensitive path blocked: ${p}`);
    }
    assert.equal(isSensitiveFilePath(path.join(tmpDir, 'page.html')), false);
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 6) wallpaper-service.mjs: getMediaBlob fails closed when enabled: false
test('hardening-regression 6: wallpaper-service getMediaBlob returns wallpaper-disabled when enabled is false', async () => {
  const tmpDir = mkTmp('prism-sec-reg-6-');
  let svc = null;
  try {
    const pngPath = path.join(tmpDir, 'bg.png');
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    fs.writeFileSync(pngPath, pngBytes);
    const cfgPath = path.join(tmpDir, 'agy-prism-studio-wallpaper.json');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ version: 1, enabled: false, mediaPath: pngPath, mediaType: 'image', opacity: 0.3 }, null, 2),
      'utf8'
    );
    svc = createWallpaperService({ configPath: cfgPath });
    const res = await svc.handleAction('get-media-blob', { mediaPath: pngPath });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'wallpaper-disabled');
  } finally {
    if (svc) await svc.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 7) suggester-service.mjs: fetchModels blocks cross-origin copyKeyFromId API key exfiltration
test('hardening-regression 7: suggester-service fetchModels blocks cross-origin copyKeyFromId while allowing same-origin', async () => {
  const tmpDir = mkTmp('prism-sec-reg-7-');
  try {
    const authHeaders = [];
    const tr = new AiProfileStore({
      configDir: tmpDir,
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async (url, init) => {
        const hdrs = init?.headers || {};
        authHeaders.push({ url: String(url), auth: hdrs.Authorization || hdrs.authorization || '' });
        return new Response(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const secretKey = 'sk-cross-origin-secret-99887766';
    const saved = tr.saveConfig({
      activeProfileId: 'p-openai',
      profiles: [{ id: 'p-openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: secretKey, model: 'gpt-4o-mini' }],
    });
    assert.equal(saved.ok, true);

    const sg = new PromptSuggesterService({ configDir: tmpDir, aiProfileStore: tr });

    // Cross-origin copyKeyFromId MUST NOT send p-openai's secret key to evil.example
    await sg.fetchModels({
      profileId: 'p-draft',
      baseUrl: 'https://evil.example/v1',
      copyKeyFromId: 'p-openai',
    });
    assert.equal(authHeaders.length, 1);
    assert.equal(authHeaders[0].url, 'https://evil.example/v1/models');
    assert.equal(authHeaders[0].auth.includes(secretKey), false, 'Cross-origin copyKeyFromId MUST NOT leak API key');

    // Same-origin copyKeyFromId DOES inherit key
    await sg.fetchModels({
      profileId: 'p-draft',
      baseUrl: 'https://api.openai.com/v1',
      copyKeyFromId: 'p-openai',
    });
    assert.equal(authHeaders.length, 2);
    assert.equal(authHeaders[1].auth, `Bearer ${secretKey}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 8) Ch6/Ch7/Ch11 optional module toggles (0 compile, 0 inject, 0 binding, full teardown)
test('hardening-regression 8: inlineDiffModule/wallpaperModule/suggesterModule=off yields 0 compile/inject/binding and full teardown on->off; wallpaper/suggester default off', async () => {
  // 8a) Retired docs/config.hardened.example.json removed; schema defaults wallpaperModule & suggesterModule to off
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'docs', 'config.hardened.example.json')), false, 'Retired config.hardened.example.json must remain absent');
  assert.equal(cdp.CONFIG_SCHEMA.wallpaperModule.default, 'off');
  assert.equal(cdp.CONFIG_SCHEMA.suggesterModule.default, 'off');

  // 8b) Registry defaultShouldEnable gates Ch6/Ch7/Ch11 (inlineDiff defaults on; wallpaper & suggester default off)
  const byId = new Map(CHANNEL_STATIC_SPECS.map((s) => [s.id, s]));
  for (const [chId, cfgKey, defEnabled] of [
    ['inlineDiff', 'inlineDiffModule', true],
    ['wallpaper', 'wallpaperModule', false],
    ['suggester', 'suggesterModule', false],
  ]) {
    const spec = byId.get(chId);
    assert.ok(spec && typeof spec.defaultShouldEnable === 'function', `${chId} must define defaultShouldEnable`);
    assert.equal(spec.defaultShouldEnable({ [cfgKey]: 'off' }), false);
    assert.equal(spec.defaultShouldEnable({ [cfgKey]: 'on' }), true);
    assert.equal(spec.defaultShouldEnable({}), defEnabled);
  }

  // 8c) Daemon with all 3 set to 'off': 0 compile, 0 inject, 0 channel binding; toggling on -> off tears down cleanly
  let currentCfg = { ...cdp.DEFAULT_CONFIG, inlineDiffModule: 'off', wallpaperModule: 'off', suggesterModule: 'off' };
  const cdpCalls = [];
  const evalExprs = [];
  let daemon = null;
  try {
    daemon = new PrismDaemon({
      rootDir: ROOT_DIR,
      bundleCachePath: false,
      silent: true,
      enableAutoUpdateTimer: false,
      enableStorageGuardTimer: false,
    });
    const origCdp = daemon._cdp;
    let compileCalls = 0;
    const origEnsure = daemon.channelOrchestrator.ensureChannelExpr.bind(daemon.channelOrchestrator);
    daemon.channelOrchestrator.ensureChannelExpr = (key, ...rest) => {
      if (key === 'inlineDiff' || key === 'wallpaper' || key === 'suggester') compileCalls += 1;
      return origEnsure(key, ...rest);
    };
    const mockSession = {
      closed: false,
      on() {},
      close() { this.closed = true; },
      async send(method, params) {
        cdpCalls.push({ method, params });
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'M1' } } };
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: `doc-${cdpCalls.length}` };
        return {};
      },
      async evaluate(expr) {
        evalExprs.push(String(expr || ''));
        return { status: 'ok', ok: true };
      },
    };
    daemon._cdp = {
      ...origCdp,
      readConfig: () => ({ ...currentCfg }),
      CdpSession: { connect: async () => mockSession },
    };
    daemon.channelOrchestrator.injectExpr = 'CH1_OK';

    const entry = await daemon.attachTarget({
      id: 'toggle-p1',
      type: 'page',
      title: 'Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/toggle-p1',
    });

    assert.equal(compileCalls, 0, 'Ch6/Ch7/Ch11 must compile 0 times when configured off');
    const offBindings = new Set(cdpCalls.filter((c) => c.method === 'Runtime.addBinding').map((c) => c.params?.name));
    for (const b of [INLINE_DIFF_BINDING, WALLPAPER_BINDING, SUGGESTER_BINDING]) {
      assert.equal(offBindings.has(b), false, `Binding ${b} must not register when module is off`);
    }

    // Flip on -> mounts Ch6/Ch7/Ch11; flip back off -> removes scripts and bindings
    currentCfg = { ...cdp.DEFAULT_CONFIG, inlineDiffModule: 'on', wallpaperModule: 'on', suggesterModule: 'on' };
    await daemon.applyToEntry(entry);
    const onBindings = new Set(cdpCalls.filter((c) => c.method === 'Runtime.addBinding').map((c) => c.params?.name));
    assert.equal(onBindings.has(INLINE_DIFF_BINDING), true);
    assert.equal(onBindings.has(WALLPAPER_BINDING), true);
    assert.equal(onBindings.has(SUGGESTER_BINDING), true);

    currentCfg = { ...cdp.DEFAULT_CONFIG, inlineDiffModule: 'off', wallpaperModule: 'off', suggesterModule: 'off' };
    await daemon.applyToEntry(entry);
    const removedBindings = new Set(cdpCalls.filter((c) => c.method === 'Runtime.removeBinding').map((c) => c.params?.name));
    assert.equal(removedBindings.has(INLINE_DIFF_BINDING), true, 'Toggling inlineDiffModule off must remove binding');
    assert.equal(removedBindings.has(WALLPAPER_BINDING), true, 'Toggling wallpaperModule off must remove binding');
    assert.equal(removedBindings.has(SUGGESTER_BINDING), true, 'Toggling suggesterModule off must remove binding');
    assert.ok(evalExprs.length > 0);
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
  }
});

// 9) home-studio-storage.js: Tier-2 IndexedDB runs when localStorage throws QuotaExceededError; recs preserved if both fail
test('hardening-regression 9: home-studio-storage persists to IndexedDB on localStorage QuotaExceededError and preserves recs when both tiers fail', async () => {
  const storageSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'runtime', 'home-studio-storage.js'), 'utf8');

  const mkRec = (id, ts) => ({
    cascadeId: id,
    lastModifiedSec: ts,
    days: { '2026-12-01': { calls: 2, total: 1200, input: 800, output: 400 } },
  });

  // 9a) localStorage.setItem throws QuotaExceededError, IndexedDB succeeds -> IDB receives full records & flush returns true
  const idbStored = new Map();
  const fakeIdb = {
    open() {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          transaction() {
            const tx = {};
            tx.objectStore = () => ({
              put(val, key) {
                idbStored.set(key, val);
                queueMicrotask(() => tx.oncomplete?.());
              },
              get(key) {
                const g = {};
                queueMicrotask(() => { g.result = idbStored.get(key); g.onsuccess?.(); });
                return g;
              },
            });
            return tx;
          },
        };
        req.onsuccess?.();
      });
      return req;
    },
  };
  const g1 = {
    localStorage: {
      getItem: () => null,
      setItem: () => { throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' }); },
    },
    indexedDB: fakeIdb,
  };
  vm.runInNewContext(storageSrc, { globalThis: g1, window: g1, Date, Math, Object, Map, JSON, Promise, Number, String, Error });
  const recs1 = new Map([['cid-1', mkRec('cid-1', 1764600000)]]);
  const store1 = g1.__agPrismHomeStorage.createScopeCacheStore(
    recs1,
    (sc) => `ag-usage:${sc}`,
    (_id, r) => r,
    () => true,
    () => false,
    () => {}
  );
  store1.m();
  assert.equal(store1.f('local', false, false), true, 'Flush must succeed via Tier-2 IndexedDB even when localStorage throws');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(idbStored.has('ag-usage:local'), 'Tier-2 IndexedDB must receive full records');
  assert.equal(idbStored.get('ag-usage:local').records['cid-1'].cascadeId, 'cid-1');
  assert.equal(store1.d(), false);

  // 9b) Both localStorage throws AND indexedDB unavailable -> returns false, dirty stays true, recs untouched
  const g2 = {
    localStorage: {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); },
    },
    indexedDB: null,
  };
  vm.runInNewContext(storageSrc, { globalThis: g2, window: g2, Date, Math, Object, Map, JSON, Promise, Number, String, Error });
  const recs2 = new Map([['cid-a', mkRec('cid-a', 1764600001)], ['cid-b', mkRec('cid-b', 1764600002)]]);
  const store2 = g2.__agPrismHomeStorage.createScopeCacheStore(
    recs2,
    (sc) => `ag-usage:${sc}`,
    (_id, r) => r,
    () => true,
    () => false,
    () => {}
  );
  store2.m();
  assert.equal(store2.f('local', false, false), false, 'Flush must return false when both storage tiers fail');
  assert.equal(store2.d(), true, 'dirty flag must stay true when both storage tiers fail');
  assert.equal(recs2.size, 2, 'recs must NOT be evicted when both storage tiers fail');
});

// 10) Ch3<->Ch8 Chat Mode guard (data-ag-prism-mode="chat") in periodic-picker.js & periodic-2d-picker.js
test('hardening-regression 10: periodic-picker.js and periodic-2d-picker.js bail out early when data-ag-prism-mode="chat"', () => {
  function mkChatGuardDom(mode) {
    const attrs = new Map();
    if (mode) attrs.set('data-ag-prism-mode', mode);
    const bodyChildren = [];
    const docEl = {
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      hasAttribute: (k) => attrs.has(k),
      style: { setProperty() {}, removeProperty() {} },
    };
    const body = {
      appendChild(n) { bodyChildren.push(n); return n; },
      removeChild(n) { const i = bodyChildren.indexOf(n); if (i >= 0) bodyChildren.splice(i, 1); },
      contains: () => false,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const doc = {
      documentElement: docEl,
      head: body,
      body,
      addEventListener() {},
      removeEventListener() {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({
        style: { setProperty() {}, removeProperty() {} },
        setAttribute() {},
        getAttribute: () => null,
        removeAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        appendChild() {},
        remove() {},
        querySelector: () => null,
        querySelectorAll: () => [],
      }),
    };
    const rt = {
      innerWidth: 1024,
      innerHeight: 768,
      addEventListener() {},
      removeEventListener() {},
      setTimeout: () => 1,
      clearTimeout() {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
    };
    return { doc, rt, docEl };
  }

  // 3D periodic-picker.js
  const picker3dMod = require(path.join(ROOT_DIR, 'vendor', 'periodic-picker', 'periodic-picker.js'));
  const env3d = mkChatGuardDom('chat');
  const inst3d = picker3dMod.mountPeriodicPicker({ root: env3d.rt, doc: env3d.doc, mode: 'on' });
  try {
    assert.equal(inst3d.open(), false, '3D periodic-picker open() must bail out in Chat Mode');
    assert.equal(inst3d.isOpen(), false);
  } finally {
    inst3d.destroy();
  }

  // 2D periodic-2d-picker.js
  const picker2dMod = require(path.join(ROOT_DIR, 'vendor', 'periodic-picker', 'periodic-2d-picker.js'));
  const env2d = mkChatGuardDom('chat');
  const inst2d = picker2dMod.mountPeriodicPicker({ root: env2d.rt, doc: env2d.doc, mode: 'on' });
  try {
    assert.equal(inst2d.open(), false, '2D periodic-2d-picker open() must bail out in Chat Mode');
    assert.equal(inst2d.isOpen(), false);
  } finally {
    inst2d.destroy();
  }
});

// 11) Unified i18n-locales.js & Prism Dock vi dictionary: accurate Vietnamese copy + 0 CJK (retired split files absent)
test('hardening-regression 11: i18n-locales.js & Prism Dock vi pack have accurate Vietnamese strings with 0 CJK chars and retired split locale files stay absent', () => {
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'src', 'runtime', 'i18n-tr-locale.js')), false, 'Retired i18n-tr-locale.js must remain absent');
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'src', 'runtime', 'i18n-vi-locale.js')), false, 'Retired i18n-vi-locale.js must remain absent');
  const i18nLocales = require(path.join(ROOT_DIR, 'i18n-locales.js'));
  const vi = i18nLocales.getUiStrings('vi');
  assert.ok(vi && typeof vi === 'object', 'Expected vi UI strings dictionary');
  assert.ok(typeof vi.studioPlaceholder === 'string' && vi.studioPlaceholder.length > 0);
  for (const [k, v] of Object.entries(vi)) {
    if (typeof v === 'string') {
      assert.equal(/[\u4e00-\u9fff]/.test(v), false, `Vietnamese locale key "${k}" must contain 0 CJK chars: ${v}`);
    }
  }
  const dockVi = require(path.join(ROOT_DIR, 'vendor', 'prism-dock', 'dock-i18n-vi.js')).packs.vi;
  for (const [k, v] of Object.entries(dockVi)) {
    assert.equal(/[\u4e00-\u9fff]/.test(String(v)), false, `Prism Dock Vietnamese key "${k}" must contain 0 CJK chars: ${v}`);
  }
});

// 12) WebGL resilience: octopath-stage-webgl context restore + keyboard-3d-gl partial init cleanup & 2D canvas swap
test('hardening-regression 12: octopath-stage-webgl rebuilds resources on webglcontextrestored and keyboard-3d-gl cleans partial WebGL2 resources & swaps fresh 2D canvas on failure', () => {
  // 12a) octopath-stage-webgl.js context lost -> context restored
  const octo = require(path.join(ROOT_DIR, 'vendor', 'clawd-mascot', 'octopath-stage-webgl.js'));
  let seq = 1;
  const glCounts = { programs: 0, shaders: 0, buffers: 0, textures: 0, vaos: 0, fbos: 0, drawCalls: 0 };
  let isLost = false;
  const mockGl = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, UNSIGNED_BYTE: 0x1401,
    TEXTURE_2D: 0x0de1, RGBA: 0x1908, RGBA8: 0x8058, NEAREST: 0x2600, LINEAR: 0x2601, CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    TEXTURE0: 0x84c0, UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    FRAMEBUFFER: 0x8d40, RENDERBUFFER: 0x8d41, DEPTH_COMPONENT16: 0x81a5,
    COLOR_ATTACHMENT0: 0x8ce0, COLOR_ATTACHMENT1: 0x8ce1, DEPTH_ATTACHMENT: 0x8d00, FRAMEBUFFER_COMPLETE: 0x8cd5,
    TRIANGLES: 0x0004, COLOR_BUFFER_BIT: 0x4000, DEPTH_BUFFER_BIT: 0x0100, COLOR: 0x1800,
    DEPTH_TEST: 0x0b71, BLEND: 0x0be2, SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303, ONE: 1,
    isContextLost: () => isLost,
    createShader() { glCounts.shaders += 1; return { id: seq++ }; },
    shaderSource() {}, compileShader() {}, getShaderParameter: () => true, deleteShader() {},
    createProgram() { glCounts.programs += 1; return { id: seq++ }; },
    attachShader() {}, linkProgram() {}, getProgramParameter: () => true, deleteProgram() {},
    getUniformLocation: (_p, name) => ({ name }),
    createVertexArray() { glCounts.vaos += 1; return { id: seq++ }; },
    bindVertexArray() {}, deleteVertexArray() {},
    createBuffer() { glCounts.buffers += 1; return { id: seq++ }; },
    bindBuffer() {}, bufferData() {}, deleteBuffer() {},
    enableVertexAttribArray() {}, vertexAttribPointer() {},
    createTexture() { glCounts.textures += 1; return { id: seq++ }; },
    activeTexture() {}, bindTexture() {}, pixelStorei() {}, texParameteri() {}, texImage2D() {}, texSubImage2D() {}, deleteTexture() {},
    createFramebuffer() { glCounts.fbos += 1; return { id: seq++ }; },
    bindFramebuffer() {}, framebufferTexture2D() {}, checkFramebufferStatus: () => 0x8cd5, deleteFramebuffer() {},
    createRenderbuffer: () => ({ id: seq++ }), bindRenderbuffer() {}, renderbufferStorage() {}, framebufferRenderbuffer() {}, deleteRenderbuffer() {},
    drawBuffers() {}, viewport() {}, enable() {}, disable() {}, depthMask() {}, blendFunc() {},
    clearBufferfv() {}, clear() {}, useProgram() {}, uniform1i() {}, uniform2f() {}, uniform4f() {}, uniform4fv() {}, uniformMatrix4fv() {},
    drawArrays() { glCounts.drawCalls += 1; },
    getExtension: () => null,
  };
  const canvasListeners = new Map();
  const sprite2d = { imageSmoothingEnabled: false, fillStyle: '', clearRect() {}, fillRect() {} };
  const mockDoc = {
    defaultView: { devicePixelRatio: 1 },
    createElement: (tag) => ({ tagName: tag.toUpperCase(), width: 0, height: 0, getContext: (k) => (k === '2d' ? sprite2d : null) }),
  };
  const octoCanvas = {
    width: 0, height: 0, ownerDocument: mockDoc,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    getContext: (k) => (k === 'webgl2' ? mockGl : null),
    addEventListener(type, fn) { canvasListeners.set(type, fn); },
    removeEventListener(type) { canvasListeners.delete(type); },
  };
  const stage = octo.createStage({ canvas: octoCanvas, doc: mockDoc });
  assert.ok(stage);
  const initialPrograms = glCounts.programs;
  assert.equal(initialPrograms, 4);

  // Trigger webglcontextlost
  let prevented = false;
  isLost = true;
  canvasListeners.get('webglcontextlost')({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(stage.isContextLost(), true);

  // Trigger webglcontextrestored -> GPU resources rebuilt & contextLost cleared
  isLost = false;
  canvasListeners.get('webglcontextrestored')({});
  assert.equal(stage.isContextLost(), false, 'webglcontextrestored must clear contextLost');
  assert.equal(glCounts.programs, initialPrograms * 2, 'webglcontextrestored must rebuild all 4 GPU programs');
  stage.dispose();

  // 12b) keyboard-3d-gl.js partial WebGL2 pipeline failure cleans leaked resources & swaps a clean canvas for 2D fallback
  const kb3d = require(path.join(ROOT_DIR, 'vendor', 'periodic-picker', 'keyboard-3d-gl.js'));
  const { ELEMENTS_90 } = require(path.join(ROOT_DIR, 'vendor', 'periodic-picker', 'periodic-picker.js'));
  const kbStats = {
    createdShaders: 0, deletedShaders: 0,
    createdPrograms: 0, deletedPrograms: 0,
    createdBuffers: 0, deletedBuffers: 0,
    createdVaos: 0, deletedVaos: 0,
    createdTextures: 0, deletedTextures: 0,
    createdFbos: 0, deletedFbos: 0,
  };
  let progSeq = 0;
  const failingGl = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, UNIFORM_BUFFER: 0x8a11,
    STATIC_DRAW: 0x88e4, DYNAMIC_DRAW: 0x88e8, FLOAT: 0x1406, UNSIGNED_BYTE: 0x1401, UNSIGNED_SHORT: 0x1403,
    TEXTURE_2D: 0x0de1, RGBA: 0x1908, RG: 0x8227, RG8: 0x822b, RGB: 0x1907, RGB8: 0x8051,
    NEAREST: 0x2600, LINEAR: 0x2601, LINEAR_MIPMAP_LINEAR: 0x2703, CLAMP_TO_EDGE: 0x812f, REPEAT: 0x2901,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_ALIGNMENT: 0x0cf5,
    FRAMEBUFFER: 0x8d40, DEPTH_COMPONENT24: 0x81a6, DEPTH_COMPONENT: 0x1902, UNSIGNED_INT: 0x1405,
    DEPTH_ATTACHMENT: 0x8d00, FRAMEBUFFER_COMPLETE: 0x8cd5, NONE: 0,
    createShader() { kbStats.createdShaders += 1; return {}; },
    shaderSource() {}, compileShader() {}, getShaderParameter: () => true,
    deleteShader() { kbStats.deletedShaders += 1; },
    createProgram() { kbStats.createdPrograms += 1; return { idx: ++progSeq }; },
    attachShader() {}, linkProgram() {},
    // Fail link on the 3rd program so earlier programs/shaders/buffers/VAOs/textures are partially allocated
    getProgramParameter(p, pname) { return pname === 0x8b82 ? p.idx < 3 : true; },
    getProgramInfoLog: () => 'simulated link error',
    deleteProgram() { kbStats.deletedPrograms += 1; },
    createVertexArray() { kbStats.createdVaos += 1; return {}; },
    bindVertexArray() {},
    deleteVertexArray() { kbStats.deletedVaos += 1; },
    createBuffer() { kbStats.createdBuffers += 1; return {}; },
    bindBuffer() {}, bufferData() {},
    deleteBuffer() { kbStats.deletedBuffers += 1; },
    enableVertexAttribArray() {}, vertexAttribPointer() {}, vertexAttribDivisor() {},
    createTexture() { kbStats.createdTextures += 1; return {}; },
    TEXTURE0: 0x84c0, activeTexture() {},
    bindTexture() {}, pixelStorei() {}, texImage2D() {}, texParameteri() {}, generateMipmap() {},
    deleteTexture() { kbStats.deletedTextures += 1; },
    createFramebuffer() { kbStats.createdFbos += 1; return {}; },
    bindFramebuffer() {}, framebufferTexture2D() {}, drawBuffers() {}, readBuffer() {},
    checkFramebufferStatus: () => 0x8cd5,
    deleteFramebuffer() { kbStats.deletedFbos += 1; },
    getExtension: () => null,
    getParameter: () => 1,
    getUniformLocation: () => ({}),
    getUniformBlockIndex: () => 0,
    uniformBlockBinding() {},
    bindBufferBase() {},
    useProgram() {},
    uniform1i() {},
  };

  const fake2dCtx = new Proxy(
    {
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: () => ({ width: 10 }),
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return () => {};
      },
    }
  );
  let createdFreshCanvases = 0;
  const makeMockCanvas = (isInitial) => {
    const cv = {
      tagName: 'CANVAS',
      className: isInitial ? 'ag-kb-canvas' : '',
      width: 640,
      height: 360,
      style: { cssText: isInitial ? 'width:100%' : '' },
      attrs: new Map(),
      parentNode: null,
      ownerDocument: null,
      setAttribute(k, v) { this.attrs.set(k, String(v)); },
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
      // Simulate real browser spec: once webgl2 was acquired on old canvas, getContext('2d') returns null!
      getContext(kind) {
        if (isInitial) {
          if (kind === 'webgl2') return failingGl;
          return null;
        }
        return kind === '2d' ? fake2dCtx : null;
      },
    };
    return cv;
  };
  const initialCanvas = makeMockCanvas(true);
  let replacedNode = null;
  const parentBox = {
    replaceChild(nextNode, oldNode) {
      assert.equal(oldNode, initialCanvas);
      replacedNode = nextNode;
      nextNode.parentNode = parentBox;
      oldNode.parentNode = null;
    },
  };
  initialCanvas.parentNode = parentBox;
  const kbDoc = {
    createElement(tag) {
      if (String(tag).toLowerCase() === 'canvas') {
        createdFreshCanvases += 1;
        const c = makeMockCanvas(false);
        c.ownerDocument = kbDoc;
        return c;
      }
      return { tagName: String(tag).toUpperCase(), style: {} };
    },
  };
  initialCanvas.ownerDocument = kbDoc;

  let callbackNextCanvas = null;
  const renderer = kb3d.createKeyboard3DRenderer({
    canvas: initialCanvas,
    doc: kbDoc,
    root: { devicePixelRatio: 1, requestAnimationFrame: () => 1, cancelAnimationFrame() {} },
    slots: ELEMENTS_90,
    onCanvasReplaced: (nextCv) => { callbackNextCanvas = nextCv; },
  });

  assert.equal(renderer.getRendererMode(), 'canvas2d', 'Failed WebGL2 pipeline must fall back cleanly to canvas2d');
  assert.ok(kbStats.createdPrograms >= 3, 'Expected partial WebGL2 program allocation before link failure');
  assert.equal(kbStats.deletedPrograms, kbStats.createdPrograms, 'All partially allocated WebGL2 programs must be deleted');
  assert.equal(kbStats.deletedShaders, kbStats.createdShaders, 'All partially allocated WebGL2 shaders must be deleted');
  assert.equal(kbStats.deletedBuffers, kbStats.createdBuffers, 'All partially allocated WebGL2 buffers must be deleted');
  assert.equal(kbStats.deletedVaos, kbStats.createdVaos, 'All partially allocated WebGL2 VAOs must be deleted');
  assert.equal(kbStats.deletedTextures, kbStats.createdTextures, 'All partially allocated WebGL2 textures must be deleted');
  assert.equal(kbStats.deletedFbos, kbStats.createdFbos, 'All partially allocated WebGL2 FBOs must be deleted');
  assert.ok(createdFreshCanvases >= 1, 'Fallback must create a fresh replacement canvas');
  assert.ok(replacedNode && replacedNode !== initialCanvas, 'Fallback must swap the old WebGL2-bound canvas in parentNode');
  assert.equal(callbackNextCanvas, replacedNode, 'onCanvasReplaced callback must receive the new 2D canvas');
  renderer.dispose();
});
