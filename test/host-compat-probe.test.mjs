// Antigravity host resilient selector registry and read-only compatibility probe regression tests
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  parseHtmlToReadonlyDoc,
  runSnapshotProbe,
  formatCompatReport,
} from '../scripts/probe-host-compat.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const selectorsMod = require(path.join(ROOT_DIR, 'src', 'compat', 'host-selectors.cjs'));

const REQUIRED_CONTRACT_IDS = [
  'sidebarSplit',
  'hoverCardPortal',
  'modelSelectorTrigger',
  'modelSelectorPanel',
  'composerFooter',
  'composerEditor',
  'conversationView',
  'autoscrollViewport',
  'overviewPanelHost',
  'chatBackdropChain',
  'stepPlan',
  'sideQuestionButton',
  'mainContentBody',
];

function buildFullPrimarySnapshotHtml() {
  return `<!doctype html>
<html>
<head><title>Antigravity Workspace</title></head>
<body class="theme-standalone">
  <div class="agy-shell">
    <div data-testid="sidebar-split"></div>
    <div data-testid="pane-titlebar-toolbar"></div>
    <main data-testid="main-content-body">
      <div data-testid="conversation-view">
        <div data-testid="autoscroll-viewport">
          <div data-testid="step-plan-chip"></div>
        </div>
        <div data-testid="agent-input-box">
          <div class="agy-composer-footer">
            <button data-testid="model-selector-trigger">Model</button>
            <button data-testid="side-question-toolbar-button">/btw</button>
          </div>
        </div>
      </div>
    </main>
    <aside data-testid="overview-panel-host"></aside>
  </div>
  <div data-radix-popper-content-wrapper>
    <div data-testid="model-selector-panel"></div>
  </div>
</body>
</html>`;
}

test('HOST_SELECTOR_CONTRACTS registry completeness: covers all 13 core contracts and 3-tier metadata schema', () => {
  const contracts = selectorsMod.HOST_SELECTOR_CONTRACTS;
  assert.ok(Array.isArray(contracts) && contracts.length >= REQUIRED_CONTRACT_IDS.length);

  const byId = new Map();
  for (const c of contracts) {
    assert.equal(typeof c.id, 'string');
    assert.ok(c.id.length > 0 && !byId.has(c.id), `Duplicate or empty contract id: ${c.id}`);
    byId.set(c.id, c);

    assert.ok(['critical', 'major', 'optional'].includes(c.tier), `Invalid tier on ${c.id}: ${c.tier}`);
    assert.ok(['shell', 'conversation', 'overlay'].includes(c.scope), `Invalid scope on ${c.id}: ${c.scope}`);
    assert.ok(Array.isArray(c.affectedModules) && c.affectedModules.length > 0, `${c.id} missing affectedModules`);
    assert.equal(typeof c.primary?.selector, 'string');
    assert.ok(c.primary.selector.length > 0, `${c.id} missing primary selector`);
    assert.equal(typeof c.fallback?.selector, 'string');
    assert.ok(c.fallback.selector.length > 0, `${c.id} missing fallback selector`);
    assert.equal(typeof c.structural?.selector, 'string');
    assert.ok(c.structural.selector.length > 0, `${c.id} missing structural selector`);
    assert.equal(c.structural.fragile, true, `${c.id} structural fallback must be flagged fragile: true`);
    assert.match(c.sinceHostVersion, /^\d+\.\d+\.\d+$/, `${c.id} invalid sinceHostVersion`);
  }

  for (const id of REQUIRED_CONTRACT_IDS) {
    assert.ok(byId.has(id), `HOST_SELECTOR_CONTRACTS missing required contract: ${id}`);
  }
});

test('evaluateSelectorsInDoc distinguishes OK / FALLBACK_ONLY / BROKEN_CRITICAL accurately', () => {
  // 1) All primary anchors hit -> OK
  const okDoc = parseHtmlToReadonlyDoc(buildFullPrimarySnapshotHtml());
  const okReport = selectorsMod.evaluateSelectorsInDoc(okDoc);
  assert.equal(okReport.overallStatus, 'OK');
  assert.equal(okReport.counts.primary, selectorsMod.HOST_SELECTOR_CONTRACTS.length);
  assert.equal(okReport.counts.brokenCritical, 0);

  // 2) Primary anchor missing but fallback or structural (critical/major) hits -> FALLBACK_ONLY
  const fallbackHtml = buildFullPrimarySnapshotHtml()
    .replace('data-testid="model-selector-trigger"', 'aria-haspopup="listbox" aria-label="Select Model"')
    .replace('data-testid="autoscroll-viewport"', 'class="overflow-y-auto"');
  const fbDoc = parseHtmlToReadonlyDoc(fallbackHtml);
  const fbReport = selectorsMod.evaluateSelectorsInDoc(fbDoc);
  assert.equal(fbReport.overallStatus, 'FALLBACK_ONLY');
  assert.equal(fbReport.counts.brokenCritical, 0);
  const triggerRow = fbReport.results.find((r) => r.id === 'modelSelectorTrigger');
  assert.equal(triggerRow.status, 'FALLBACK_ONLY');
  assert.equal(triggerRow.matchedLayer, 'fallback');
  assert.equal(triggerRow.fragile, false);
  const scrollRow = fbReport.results.find((r) => r.id === 'autoscrollViewport');
  assert.equal(scrollRow.status, 'FALLBACK_ONLY');
  assert.equal(scrollRow.matchedLayer, 'structural');
  assert.equal(scrollRow.fragile, true);

  // 3) Critical contract (conversationView) loses all 3 tiers -> BROKEN_CRITICAL
  const brokenHtml = buildFullPrimarySnapshotHtml()
    .replace('data-testid="conversation-view"', 'data-unrelated="1"');
  const brDoc = parseHtmlToReadonlyDoc(brokenHtml);
  const brReport = selectorsMod.evaluateSelectorsInDoc(brDoc);
  assert.equal(brReport.overallStatus, 'BROKEN_CRITICAL');
  assert.ok(brReport.counts.brokenCritical >= 1);
  const convRow = brReport.results.find((r) => r.id === 'conversationView');
  assert.equal(convRow.status, 'BROKEN_CRITICAL');
  assert.equal(convRow.matchedLayer, 'none');
});

test('2.43 home defers the absent overview despite aux-pane-split, conversations still report fallback', () => {
  const conversation = buildFullPrimarySnapshotHtml().replace('overview-panel-host', 'aux-pane-split');
  const home = conversation.replace('data-testid="conversation-view"', 'class="agy-home" data-cascade-id="sidebar"');
  for (const [html, expected, overall] of [
    [home, 'DEFERRED_DYNAMIC', 'OK'],
    [conversation, 'FALLBACK_ONLY', 'FALLBACK_ONLY'],
  ]) {
    const document = parseHtmlToReadonlyDoc(html);
    const live = vm.runInNewContext(selectorsMod.buildLiveProbeExpression(), { document, location: {} });
    for (const report of [selectorsMod.evaluateSelectorsInDoc(document), live]) {
      const row = report.results.find((r) => r.id === 'overviewPanelHost');
      assert.equal(row.status, expected);
      assert.equal(row.scope, 'conversation');
      assert.equal(report.overallStatus, overall);
    }
  }
});

test('buildLiveProbeExpression has valid syntax and strictly performs zero writes, clicks, or side effects', () => {
  const expr = selectorsMod.buildLiveProbeExpression();
  assert.equal(typeof expr, 'string');
  assert.ok(expr.length > 200);
  assert.doesNotThrow(() => new vm.Script(expr), 'buildLiveProbeExpression() must compile cleanly');

  // Static assertions: zero DOM write / zero interactive API calls
  for (const forbidden of [
    '.click(',
    '.focus(',
    '.dispatchEvent(',
    '.setAttribute(',
    '.removeAttribute(',
    '.appendChild(',
    '.remove(',
    'innerHTML',
    'outerHTML',
    'insertAdjacentHTML',
  ]) {
    assert.equal(expr.includes(forbidden), false, `Live probe expression must not contain side-effect call: ${forbidden}`);
  }

  // Run in isolated sandbox to verify read-only calls and bounding-box collection
  let writeAttempts = 0;
  const fakeEl = {
    getBoundingClientRect() {
      return { x: 12.4, y: 24.6, width: 320.2, height: 48.8 };
    },
    click() { writeAttempts += 1; },
    setAttribute() { writeAttempts += 1; },
  };
  const sandbox = {
    document: {
      title: 'Antigravity - Main',
      documentElement: { getAttribute: () => '1.0.8-beta.3', setAttribute: () => { writeAttempts += 1; } },
      querySelectorAll(sel) {
        return sel.includes('data-testid') || sel.includes('.agy-shell') || sel.includes('.agy-composer-footer') || sel.includes('data-radix-popper') ? [fakeEl] : [];
      },
    },
    location: { protocol: 'vscode-file:' },
    navigator: { userAgent: 'Mozilla/5.0 Antigravity/2.35.1 Electron/34.0' },
  };
  const liveRes = vm.runInNewContext(expr, sandbox);
  assert.equal(writeAttempts, 0, 'Live probe must cause 0 DOM mutations or clicks');
  assert.equal(liveRes.overallStatus, 'OK');
  assert.equal(liveRes.total, selectorsMod.HOST_SELECTOR_CONTRACTS.length);
  assert.equal(liveRes.host.userAgent, 'Mozilla/5.0 Antigravity/2.35.1 Electron/34.0');
  assert.deepEqual({ ...liveRes.results[0].sampleRect }, { x: 12, y: 25, width: 320, height: 49 });
  assert.equal(liveRes.results[0].visibleCount, 1);
});

test('scripts/probe-host-compat.mjs CLI exit-code contract on valid and broken static snapshots', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-compat-probe-'));
  try {
    // 1) Minimal valid Antigravity shell snapshot should hit primary anchors (exit 0, OK)
    const validPath = path.join(tmpDir, 'valid-shell.html');
    fs.writeFileSync(
      validPath,
      '<!doctype html><html><body class="theme-standalone"><div class="agy-shell">' +
        '<div data-testid="sidebar-split"></div>' +
        '<div data-testid="main-content-body">' +
        '<div data-testid="conversation-view"><div data-testid="autoscroll-viewport"></div></div>' +
        '<div data-testid="agent-input-box"><div contenteditable="true"></div>' +
        '<div class="agy-composer-footer"><button data-testid="model-selector-trigger"></button></div></div>' +
        '</div><div data-testid="overview-panel-host"></div></div></body></html>\n',
      'utf8'
    );
    const rep = runSnapshotProbe(validPath);
    assert.equal(rep.overallStatus, 'OK', `valid snapshot expected OK, got:\n${formatCompatReport(rep)}`);
    assert.ok(rep.counts.primary >= 4, 'valid snapshot must hit primary anchors for shell contracts');
    assert.equal(rep.counts.brokenCritical, 0);

    // 2) CLI --json mode on valid snapshot (exit 0)
    const stdout = execFileSync(
      process.execPath,
      [path.join(ROOT_DIR, 'scripts', 'probe-host-compat.mjs'), '--snapshot', validPath, '--json'],
      { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true }
    );
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.overallStatus, 'OK');
    assert.equal(parsed.source, 'snapshot');
    assert.equal(parsed.results.length, selectorsMod.HOST_SELECTOR_CONTRACTS.length);

    // 3) Broken snapshot (missing critical shell anchors) must return exit code 2 + BROKEN_CRITICAL
    const brokenPath = path.join(tmpDir, 'broken.html');
    fs.writeFileSync(brokenPath, '<!doctype html><html><body><div>empty</div></body></html>\n', 'utf8');
    let exitCode = 0;
    let capturedOut = '';
    try {
      execFileSync(
        process.execPath,
        [path.join(ROOT_DIR, 'scripts', 'probe-host-compat.mjs'), '--snapshot', brokenPath, '--json'],
        { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true }
      );
    } catch (err) {
      exitCode = err.status;
      capturedOut = String(err.stdout || '');
    }
    assert.equal(exitCode, 2, 'BROKEN_CRITICAL snapshot must exit with code 2');
    const brokenJson = JSON.parse(capturedOut);
    assert.equal(brokenJson.overallStatus, 'BROKEN_CRITICAL');
    assert.ok(brokenJson.counts.brokenCritical >= 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4) package.json registers compat:probe and docs/host-compat/matrix.md documents v2.33/v2.34/v2.35
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['compat:probe'], 'node scripts/probe-host-compat.mjs');
  const matrixDoc = fs.readFileSync(path.join(ROOT_DIR, 'docs', 'host-compat', 'matrix.md'), 'utf8');
  assert.ok(matrixDoc.includes('v2.33') && matrixDoc.includes('v2.34') && matrixDoc.includes('v2.35'));
  assert.ok(matrixDoc.includes('v2.41.1'));
  assert.ok(matrixDoc.includes('v2.42.0'));
  assert.ok(matrixDoc.includes('v2.43.x'));
  assert.ok(matrixDoc.includes('N-2'));
});

test('Antigravity v2.41.1: sideQuestionButton fallback excludes model-selector-trigger mentioning /btw in aria-label', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-compat-v241-'));
  try {
    const modelOnlyPath = path.join(tmpDir, 'v241-model-only.html');
    fs.writeFileSync(
      modelOnlyPath,
      [
        '<!doctype html><html><body>',
        '<div data-testid="agent-input-box">',
        '<button data-testid="model-selector-trigger" aria-label="Select model, current: Example Model Medium. Applies to /btw and messages sent after this turn">Example</button>',
        '</div>',
        '</body></html>',
      ].join(''),
      'utf8'
    );
    const modelOnlyRep = runSnapshotProbe(modelOnlyPath);
    const sqMissing = modelOnlyRep.results.find((r) => r.id === 'sideQuestionButton');
    assert.ok(sqMissing, 'sideQuestionButton contract result must exist');
    assert.equal(sqMissing.matchedLayer, 'none', 'model-selector-trigger must not falsely match sideQuestionButton fallback');
    assert.equal(sqMissing.status, 'MISSING');

    const withBtwPath = path.join(tmpDir, 'v241-with-btw.html');
    fs.writeFileSync(
      withBtwPath,
      [
        '<!doctype html><html><body>',
        '<div data-testid="agent-input-box">',
        '<button data-testid="model-selector-trigger" aria-label="Select model, current: Example Model Medium. Applies to /btw and messages sent after this turn">Example</button>',
        '<button aria-label="Ask a /btw side question">BTW</button>',
        '</div>',
        '</body></html>',
      ].join(''),
      'utf8'
    );
    const withBtwRep = runSnapshotProbe(withBtwPath);
    const sqMatched = withBtwRep.results.find((r) => r.id === 'sideQuestionButton');
    assert.equal(sqMatched.matchedLayer, 'fallback', 'real /btw button must still match sideQuestionButton fallback');
    assert.equal(sqMatched.count, 1, 'only the real /btw button should match');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Issue #500: Antigravity 2.42.0 custom schemes are rejected across all JS host guards and N-2 aliases resolve via fallback', async () => {
  const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
  const { CHANNEL_OMNI_SIDEBAR_HOST_GUARD, CHANNEL_MAIN_FRAME_HOST_GUARD } = require(path.join(ROOT_DIR, 'src', 'channels', 'host-guard.cjs'));
  const { getRendererRpcCandidates } = await import('../src/daemon/telemetry-scope.mjs');
  const blockedUrls = [
    'agy-mcp-app://server/tool.html',
    'agy-browser-stream://tab/1',
    'agy-favicon://icon/host',
    'AGY-MCP-APP://UPPER/VIEW',
  ];

  // 1) CDP target filter (src/cdp/transport.cjs)
  for (const url of blockedUrls) {
    assert.equal(
      cdp.isEligibleTarget({ type: 'page', title: 'Antigravity', url, webSocketDebuggerUrl: 'ws://127.0.0.1:9222/x' }),
      false,
      `CDP isEligibleTarget must reject ${url}`
    );
  }

  // 2) Ch1 injected host guard (src/compiler/ch1-templates.cjs)
  const injectExpr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  for (const url of blockedUrls) {
    const sb = {
      location: { href: url },
      document: {
        title: 'Antigravity',
        readyState: 'complete',
        documentElement: { removeAttribute() {}, style: { removeProperty() {} } },
        body: { classList: { contains: () => false } },
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: () => null,
        addEventListener() {},
      },
      addEventListener() {},
      removeEventListener() {},
      setTimeout: () => 1,
      clearTimeout() {},
    };
    sb.window = sb;
    sb.globalThis = sb;
    const res = vm.runInNewContext(injectExpr, sb);
    assert.equal(res?.status, 'skipped-non-host', `Ch1 must skip ${url}`);
  }

  // 3) Shared subchannel host guards (src/channels/host-guard.cjs)
  for (const [label, guard] of [['omni-sidebar', CHANNEL_OMNI_SIDEBAR_HOST_GUARD], ['main-frame', CHANNEL_MAIN_FRAME_HOST_GUARD]]) {
    for (const url of blockedUrls) {
      const sb = {
        location: { href: url },
        document: { title: 'Antigravity', readyState: 'complete', body: { classList: { contains: () => false } }, querySelector: () => null },
      };
      sb.window = sb;
      sb.self = sb;
      sb.top = sb;
      const res = vm.runInNewContext(`(() => { ${guard}\n return { ok: true, status: 'ok' }; })()`, sb);
      assert.equal(res?.status, 'skipped-non-host', `${label} guard must skip ${url}`);
    }
  }

  // 4) conversation-archive.mjs target guard parity (local home of isAntigravityCdpTarget)
  const archiveSrc = fs.readFileSync(path.join(ROOT_DIR, 'sidecars', 'daemon', 'conversation-archive.mjs'), 'utf8');
  assert.ok(archiveSrc.includes('agy-(?:mcp-app|browser-stream|favicon)'), 'conversation-archive.mjs must block 2.42.0 custom schemes');

  // 5) telemetry-scope.mjs RPC candidate exclusion
  const fakeTel = { _getSessions: () => new Map(blockedUrls.map((url, idx) => [`k${idx}`, { url, session: { closed: false } }])) };
  assert.equal(getRendererRpcCandidates(fakeTel).length, 0, 'telemetry-scope must exclude 2.42.0 custom schemes');
  assert.equal(
    getRendererRpcCandidates(fakeTel, { preferredEntry: { url: blockedUrls[0], session: { closed: false } }, strictEntry: true }).length,
    0,
    'telemetry-scope strictEntry must exclude 2.42.0 custom schemes'
  );

  // 6) N-2 retired v2.35/v2.36 aliases resolve strictly via fallback (not primary)
  const legacyHtml = buildFullPrimarySnapshotHtml()
    .replace('data-testid="step-plan-chip"', 'data-testid="step-plan"')
    .replace('class="agy-composer-footer"', 'data-testid="composer-footer"')
    .replace('data-testid="side-question-toolbar-button"', 'data-testid="side-question-button"');
  const legRep = selectorsMod.evaluateSelectorsInDoc(parseHtmlToReadonlyDoc(legacyHtml));
  assert.equal(legRep.overallStatus, 'FALLBACK_ONLY');
  assert.equal(legRep.counts.brokenCritical, 0);
  for (const id of ['composerFooter', 'stepPlan', 'sideQuestionButton']) {
    const row = legRep.results.find((r) => r.id === id);
    assert.equal(row?.matchedLayer, 'fallback', `${id} legacy v2.35/v2.36 alias must match fallback after N-2 retirement`);
  }

  // 6) v2.42.0 HOST_INTERACTION_SELECTORS updates + preserved local WIP selectors
  const inter = selectorsMod.HOST_INTERACTION_SELECTORS;
  assert.ok(inter.permissionsGlobalSettingsOption.includes('permissions-use-global-settings'));
  assert.ok(inter.rightClusterFade.includes('right-full') && inter.rightClusterFade.includes('right-cluster-fade'));
  assert.ok(inter.sideQuestionConversation.includes('side-question-tab-conversation'));
  assert.equal(inter.projectHeader, 'button[data-testid="project-header"]');
  assert.equal(inter.projectHeaderMachine, '[data-testid="project-header-machine"]');
});

test('Antigravity v2.42.0: native C#/Swift host guards, cross-platform bootstrap token redaction, V8 heap caps, and titlebar-overlay wcvBrowser.setThemeColor sync', async () => {
  const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
  const { sanitizeSecretText } = await import('../sidecars/daemon/redact.mjs');
  const v242Schemes = ['agy-mcp-app', 'agy-browser-stream', 'agy-favicon'];
  const csharpSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const swiftSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'CdpClient.swift'), 'utf8');
  const setupCs = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'setup', 'Program.cs'), 'utf8');
  const setupSwift = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Setup', 'main.swift'), 'utf8');
  const installPluginSrc = fs.readFileSync(path.join(ROOT_DIR, 'tools', 'install-plugin.cjs'), 'utf8');
  const runTestsSrc = fs.readFileSync(path.join(ROOT_DIR, 'scripts', 'run-tests.mjs'), 'utf8');

  for (const scheme of v242Schemes) {
    assert.equal(
      csharpSrc.split(scheme).length - 1,
      4,
      `installer/common/CdpClient.cs must guard ${scheme}: across all 4 filter/guard locations`
    );
    assert.equal(
      swiftSrc.split(scheme).length - 1,
      4,
      `installer/macos/Common/CdpClient.swift must guard ${scheme}: across all 4 filter/guard locations`
    );
  }

  // V8 heap caps across launchers and test runner
  assert.ok(csharpSrc.includes('--max-old-space-size=768'), 'CdpClient.cs must cap daemon V8 heap at 768 MB');
  assert.ok(swiftSrc.includes('"--max-old-space-size=768"'), 'CdpClient.swift must cap daemon V8 heap at 768 MB');
  assert.ok(installPluginSrc.includes('"--max-old-space-size=768"'), 'tools/install-plugin.cjs must cap daemon V8 heap at 768 MB');
  assert.ok(runTestsSrc.includes("'--max-old-space-size=1536'"), 'scripts/run-tests.mjs must cap test runner V8 heap at 1536 MB');

  // Cross-platform bootstrap token redaction (csrf, _workstationAccessToken, _cloudshellAccessToken, #t= / &t=)
  const leaked =
    'plugin://swarm--swarm_board-4808/?token=PLAIN_SECRET_TOKEN_XYZ&auth=AUTH123&signature=SIG456&key=K789&secret=S000&conversationId=conv-42&csrf=CSRF999&_workstationAccessToken=WAT888&_cloudshellAccessToken=CAT777&tab=file.md#view=chat&t=BOOT_FRAG_SECRET';
  for (const out of [cdp.redactSensitiveUrl(leaked), sanitizeSecretText(leaked)]) {
    for (const raw of ['PLAIN_SECRET_TOKEN_XYZ', 'AUTH123', 'SIG456', 'K789', 'S000', 'CSRF999', 'WAT888', 'CAT777', 'BOOT_FRAG_SECRET']) {
      assert.equal(out.includes(raw), false, `Must redact ${raw}`);
    }
    assert.ok(out.includes('csrf=<REDACTED>'));
    assert.ok(out.includes('_workstationAccessToken=<REDACTED>'));
    assert.ok(out.includes('_cloudshellAccessToken=<REDACTED>'));
    assert.ok(out.includes('#view=chat&t=<REDACTED>'));
    assert.ok(out.includes('conversationId=conv-42'));
    assert.ok(out.includes('tab=file.md'));
  }
  const plainQueryT = 'http://127.0.0.1:41234/?tab=file.md&t=123';
  assert.equal(cdp.redactSensitiveUrl(plainQueryT), plainQueryT, 'Non-fragment query param t= must stay untouched');
  assert.equal(sanitizeSecretText(plainQueryT), plainQueryT, 'Non-fragment query param t= must stay untouched');
  assert.equal(cdp.redactSensitiveUrl('http://127.0.0.1:41234/#t=ONLY_BOOT_SECRET'), 'http://127.0.0.1:41234/#t=<REDACTED>');
  assert.equal(sanitizeSecretText('http://127.0.0.1:41234/#t=ONLY_BOOT_SECRET'), 'http://127.0.0.1:41234/#t=<REDACTED>');

  // Native C#/Swift setup redactors cover v2.42.0 bootstrap params + fragment t=
  assert.ok(setupCs.includes('_workstationAccessToken') && setupCs.includes('_cloudshellAccessToken') && setupCs.includes('BootstrapFragmentParamRegex'));
  assert.ok(setupSwift.includes('_workstationAccessToken') && setupSwift.includes('_cloudshellAccessToken') && setupSwift.includes('fragRe'));

  // titlebar-overlay.js pushes --background to wcvBrowser.setThemeColor (deduped + teardown restore)
  const wcvColors = [];
  const attrs = new Map();
  const props = new Map();
  const html = {
    setAttribute(k, v) { attrs.set(String(k), String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(String(k)); },
    style: {
      setProperty(k, v) { props.set(String(k), String(v)); },
      getPropertyValue(k) { return props.get(String(k)) || ''; },
      removeProperty(k) { props.delete(String(k)); },
    },
  };
  let curBg = '#121318';
  const doc = {
    documentElement: html,
    body: { classList: { contains: () => false } },
    getElementById: (id) => (id === 'ag-prism-css' ? { sheet: {} } : null),
  };
  const sb = {
    document: doc,
    electronNative: {
      customWindowControls: true,
      wcvBrowser: { setThemeColor: (hex) => { wcvColors.push(hex); return Promise.resolve(); } },
    },
    addEventListener() {},
    removeEventListener() {},
    setTimeout() { return 1; },
    clearTimeout() {},
    getComputedStyle: () => ({ getPropertyValue: (k) => (k === '--background' ? curBg : '') }),
    Set, Map, Array, Object, Number, Math, String, Boolean, Promise,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT_DIR, 'src', 'runtime', 'titlebar-overlay.js'), 'utf8'), sb);
  const helper = sb.__agPrismTitleBarOverlay;

  // 1) Initial sync pushes uppercase --background hex and dedupes repeats
  helper.syncTitleBarOverlay({ doc, win: sb, palette: 'obsidian', isDark: true });
  helper.syncTitleBarOverlay({ doc, win: sb, palette: 'obsidian', isDark: true });
  assert.deepEqual(wcvColors, ['#121318']);
  assert.equal(html.getAttribute('data-ag-custom-win-controls'), '1');

  // 2) Switching theme updates wcvBrowser backing color immediately
  curBg = '#fafbfd';
  helper.syncTitleBarOverlay({ doc, win: sb, palette: 'obsidian', lightPreset: 'crystal', isDark: false });
  assert.deepEqual(wcvColors, ['#121318', '#FAFBFD']);

  // 3) Teardown clears custom-win-controls attr and restores host --background
  curBg = '#131313';
  helper.dispose(doc, sb);
  assert.equal(html.getAttribute('data-ag-custom-win-controls'), null);
  assert.deepEqual(wcvColors, ['#121318', '#FAFBFD', '#131313']);
});
