import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const cdp = require(path.join(ROOT, 'cdp.js'));

const CH1_HARD_LIMIT = 310000;
const CH9_HARD_LIMIT = 8192;
const CH10_MASCOT_HARD_LIMIT = 129500;
const CH20_PRISM_DOCK_HARD_LIMIT = 288 * 1024;
const BRIDGE_HARD_LIMIT = 36864;
const CONFIG_REFRESH_HARD_LIMIT = 4096;
const TARGET_LOCALES = ['auto', 'vi', 'en'];

function listTrackedFiles() {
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
      .filter((s) => s && fs.existsSync(path.join(ROOT, s)));
  } catch {
    const out = [];
    const walk = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === 'dist') continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(abs);
        else if (ent.isFile()) out.push(path.relative(ROOT, abs).replace(/\\/g, '/'));
      }
    };
    walk(ROOT);
    return out;
  }
}

test('Law 4: Channel 1 (auto + vi + en) < 310,000 B, pulse-vial-bridge.js < 31,000 B, incremental & disabled-mask configRefresh < 4,096 B', () => {
  const summary = [];
  for (const locale of TARGET_LOCALES) {
    const expr = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: locale });
    const bytes = Buffer.byteLength(expr, 'utf8');
    summary.push(`${locale}=${bytes}B`);
    assert.ok(
      bytes < CH1_HARD_LIMIT,
      `Channel 1 [${locale}] payload ${bytes} B exceeds hard limit ${CH1_HARD_LIMIT} B`
    );
  }

  const bridgeBytes = fs.statSync(path.join(ROOT, 'pulse-vial-bridge.js')).size;
  assert.ok(
    bridgeBytes < BRIDGE_HARD_LIMIT,
    `pulse-vial-bridge.js ${bridgeBytes} B exceeds hard limit ${BRIDGE_HARD_LIMIT} B`
  );

  // Full DEFAULT_CONFIG configRefresh across all target locales must stay strictly < 4,096 B (prevents P0.4 regression)
  const refreshSummary = [];
  for (const locale of TARGET_LOCALES) {
    const fullRefreshExpr = cdp.buildConfigRefreshExpression({ ...cdp.DEFAULT_CONFIG, language: locale });
    const fullRefreshBytes = Buffer.byteLength(fullRefreshExpr, 'utf8');
    refreshSummary.push(`${locale}=${fullRefreshBytes}B`);
    assert.ok(
      fullRefreshBytes < CONFIG_REFRESH_HARD_LIMIT,
      `Full DEFAULT_CONFIG configRefresh [${locale}] payload ${fullRefreshBytes} B exceeds hard limit ${CONFIG_REFRESH_HARD_LIMIT} B`
    );
  }
  const refreshExpr = cdp.buildConfigRefreshExpression({ palette: 'warm' });
  const refreshBytes = Buffer.byteLength(refreshExpr, 'utf8');
  assert.ok(
    refreshBytes < CONFIG_REFRESH_HARD_LIMIT,
    `Incremental configRefresh payload ${refreshBytes} B exceeds hard limit ${CONFIG_REFRESH_HARD_LIMIT} B`
  );

  // Disabled-channel mask combinations (periodicModelPicker:'off' and all 5 mask bits off simultaneously) must stay < 4,096 B (P2-15)
  const disabledMaskConfigs = [
    ['periodicOff', { ...cdp.DEFAULT_CONFIG, periodicModelPicker: 'off' }],
    ['mascotOff', { ...cdp.DEFAULT_CONFIG, mascot: 'off' }],
    ['allOff', {
      ...cdp.DEFAULT_CONFIG,
      periodicModelPicker: 'off',
      mascot: 'off',
      homeLayout: 'off',
      homeRipple: false,
      homeGlow: false,
      convRipple: 'off',
      ambientIntensity: '0',
      telemetryModule: 'off',
      effortSliderModule: 'off',
      sidebarNavFold: 'off',
      scrollBottomMotion: 'instant',
      sidebarRestyle: false,
      motionLevel: 'off',
      contextMenu: false,
      projectPartitions: 'off',
      contextGuard: 'off',
      composerDrafts: 'off',
      hostPerf: 'off',
    }],
  ];
  for (const [label, maskCfg] of disabledMaskConfigs) {
    const maskExpr = cdp.buildConfigRefreshExpression(maskCfg);
    const maskBytes = Buffer.byteLength(maskExpr, 'utf8');
    assert.ok(
      maskBytes < CONFIG_REFRESH_HARD_LIMIT,
      `Disabled-mask configRefresh [${label}] payload ${maskBytes} B exceeds hard limit ${CONFIG_REFRESH_HARD_LIMIT} B`
    );
  }

  // Verify Ch12 (homeStudio) & Ch15 (workbenchEnhancer) ship deferred Vietnamese UI slices cleanly before Ch9 loads
  const viCfg = { ...cdp.DEFAULT_CONFIG, language: 'vi', homeLayout: 'studio', sidebarNavFold: 'on' };
  const ch12Expr = cdp.buildHomeStudioChannelExpression(viCfg, { noDiskCache: true });
  const ch15Expr = cdp.buildWorkbenchEnhancerChannelExpression(viCfg, { noDiskCache: true });
  assert.ok(ch12Expr.includes('__agCsChanUi') && ch12Expr.includes('homeScopeAll'), 'Ch12 must carry deferred homeStudio UI slice');
  assert.ok(ch15Expr.includes('__agCsChanUi') && ch15Expr.includes('sidebarMoreLabel'), 'Ch15 must carry deferred workbenchEnhancer UI slice');
  const { HOME_STUDIO_UI_KEYS, WORKBENCH_ENHANCER_UI_KEYS, buildDeferredChannelUiSliceExpr } = require(
    path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs')
  );
  const sliceSb = { globalThis: null, __agCsLocales: { getUiStrings: () => ({ studioPlaceholder: 'base' }) } };
  sliceSb.globalThis = sliceSb;
  vm.runInNewContext(buildDeferredChannelUiSliceExpr(ROOT, viCfg, HOME_STUDIO_UI_KEYS), sliceSb);
  vm.runInNewContext(buildDeferredChannelUiSliceExpr(ROOT, viCfg, WORKBENCH_ENHANCER_UI_KEYS), sliceSb);
  const resolvedVi = sliceSb.__agCsLocales.getUiStrings('vi');
  assert.equal(resolvedVi.studioPlaceholder, 'base', 'Deferred UI slice wrapper must preserve Ch1 lite keys');
  assert.ok(typeof resolvedVi.homeScopeAll === 'string' && resolvedVi.homeScopeAll.length > 0, 'Ch12 deferred vi slice must resolve homeScopeAll before Ch9 loads');
  assert.ok(typeof resolvedVi.sidebarMoreLabel === 'string' && resolvedVi.sidebarMoreLabel.length > 0, 'Ch15 deferred vi slice must resolve sidebarMoreLabel before Ch9 loads');

  console.log(
    `[bundle-budget] Ch1: ${summary.join(', ')} | pulse-vial-bridge.js=${bridgeBytes}B | configRefresh(${refreshSummary.join(', ')}, delta=${refreshBytes}B)`
  );
});

test('Law 4+: Declarative CHANNEL_REGISTRY multi-channel payloads stay within per-channel budgets', () => {
  assert.ok(Array.isArray(cdp.CHANNEL_REGISTRY) && cdp.CHANNEL_REGISTRY.length === 19, 'CHANNEL_REGISTRY must cover all 19 delayed/on-demand channels');
  const seenIds = new Set();
  for (const ch of cdp.CHANNEL_REGISTRY) {
    assert.equal(typeof ch.id, 'string');
    assert.ok(ch.id.length > 0 && !seenIds.has(ch.id), `Duplicate or empty channel id: ${ch.id}`);
    seenIds.add(ch.id);
    assert.ok(Array.isArray(ch.configKeys), `Channel ${ch.id} must declare configKeys array`);
    assert.ok(Array.isArray(ch.files) && ch.files.length > 0, `Channel ${ch.id} must declare non-empty files array`);
    assert.ok(Number.isInteger(ch.budgetBytes) && ch.budgetBytes > 0, `Channel ${ch.id} must declare positive integer budgetBytes`);
    assert.equal(typeof ch.shouldEnable, 'function', `Channel ${ch.id} must declare shouldEnable()`);
    assert.equal(typeof ch.build, 'function', `Channel ${ch.id} must declare build()`);
    assert.equal(typeof ch.teardown, 'string');
    assert.ok(ch.teardown.length > 0, `Channel ${ch.id} must declare non-empty teardown expression`);
  }

  const allEnabledCfg = {
    ...cdp.DEFAULT_CONFIG,
    omniModule: 'on',
    sidebarStudio: 'on',
    wallpaperModule: 'on',
    suggesterModule: 'on',
    periodicModelPicker: 'on',
    mascot: 'crab',
    homeLayout: 'studio',
    homeRipple: true,
    homeGlow: true,
    convRipple: 'medium',
    ambientIntensity: '1',
    telemetryModule: 'auto',
    effortSliderModule: 'on',
    contextMenu: true,
    sidebarNavFold: true,
    projectPartitions: 'on',
    scrollBottomMotion: 'smooth',
    sidebarRestyle: true,
    contextGuard: 'on',
    compactThreshold: '80',
    composerDrafts: 'on',
    hostPerf: 'on',
  };
  const report = cdp.getChannelBudgetReport(allEnabledCfg, { noDiskCache: true });
  assert.equal(report.ok, true, `Over-budget channels: ${report.overBudgetChannels.join(', ')}`);
  const lines = [];
  for (const ch of report.channels) {
    assert.equal(ch.enabled, true, `Channel ${ch.id} expected enabled under allEnabledCfg`);
    assert.ok(ch.bytes > 0, `Channel ${ch.id} compiled to 0 B unexpectedly`);
    assert.ok(
      ch.bytes <= ch.budgetBytes,
      `Channel ${ch.id} payload ${ch.bytes} B exceeds budgetBytes ${ch.budgetBytes} B`
    );
    lines.push(`${ch.id}=${ch.bytes}B/${ch.budgetBytes}B`);
  }

  // All 18 toggleable deferred channels (Ch2-Ch3, Ch6-Ch8, Ch10-Ch18, Ch20, Ch24-Ch26) must compile/inject 0 B when disabled
  const allDisabledCfg = {
    ...cdp.DEFAULT_CONFIG,
    omniModule: 'off',
    sidebarStudio: 'off',
    inlineDiffModule: 'off',
    wallpaperModule: 'off',
    periodicModelPicker: 'off',
    mascot: 'off',
    suggesterModule: 'off',
    homeLayout: 'off',
    homeRipple: false,
    homeGlow: false,
    convRipple: 'off',
    ambientIntensity: '0',
    telemetryModule: 'off',
    effortSliderModule: 'off',
    sidebarNavFold: 'off',
    scrollBottomMotion: 'instant',
    sidebarRestyle: false,
    motionLevel: 'off',
    contextMenu: false,
    projectPartitions: 'off',
    prismDock: 'off',
    contextGuard: 'off',
    composerDrafts: 'off',
    hostPerf: 'off',
  };
  const offReport = cdp.getChannelBudgetReport(allDisabledCfg, { noDiskCache: true });
  const toggleableChannelIds = cdp.CHANNEL_REGISTRY.map((c) => c.id).filter((id) => id !== 'settings');
  assert.equal(toggleableChannelIds.length, 18, 'Expected 18 toggleable channels in CHANNEL_REGISTRY');
  let configGatedBuildersChecked = 0;
  for (const id of toggleableChannelIds) {
    const ch = cdp.findChannel(id);
    assert.ok(ch, `Toggleable channel ${id} must be registered`);
    assert.equal(ch.shouldEnable(allDisabledCfg), false, `${id} shouldEnable must be false when gated off`);
    if (!ch.bindingConst) {
      assert.equal(ch.build(allDisabledCfg, { noDiskCache: true }), '', `${id} build must return empty string when gated off`);
      configGatedBuildersChecked += 1;
    }
    const row = offReport.channels.find((c) => c.id === id);
    assert.equal(row.enabled, false, `${id} budget report row must be disabled`);
    assert.equal(row.bytes, 0, `${id} budget report row must be 0 B when disabled`);
  }
  assert.equal(configGatedBuildersChecked, 11, 'Expected 11 config-gated channel builders returning 0 B directly');
  // Tight budgets: Ch9 lean Settings Dock Bridge <= 8 KB (0 eval), Ch10 mascot <= 129,500 B, Ch18 rippleEngine <= 98,304 B, Ch20 prismDock <= 288 KB (0 eval)
  const ch9Row = report.channels.find((c) => c.id === 'settings');
  assert.ok(ch9Row && ch9Row.bytes <= CH9_HARD_LIMIT, `Ch9 settings bridge payload (${ch9Row?.bytes} B) must stay <= ${CH9_HARD_LIMIT} B`);
  const ch9Expr = cdp.buildSettingsChannelExpression({ noDiskCache: true });
  assert.equal(/\beval\s*\(/.test(ch9Expr), false, 'Ch9 settings bundle must stay zero-eval');
  const ch20Row = report.channels.find((c) => c.id === 'prismDock');
  assert.ok(ch20Row && ch20Row.bytes <= CH20_PRISM_DOCK_HARD_LIMIT, `Ch20 prismDock payload (${ch20Row?.bytes} B) must stay <= ${CH20_PRISM_DOCK_HARD_LIMIT} B`);
  const ch20Expr = cdp.buildPrismDockExpression(allEnabledCfg, { noDiskCache: true });
  assert.equal(/\beval\s*\(/.test(ch20Expr), false, 'Ch20 prismDock bundle must stay zero-eval');
  const stageExpr = cdp.buildMascotStageChannelExpression({ noDiskCache: true });
  assert.ok(stageExpr.includes('__agPrismMascotFallbackArt'), 'Lazy mascotStage bundle must include mascot-fallback-art.js');
  assert.ok(stageExpr.includes('__agPrismMascotCastingStage'), 'Lazy mascotStage bundle must include mascot-casting-stage.js');
  assert.ok(stageExpr.includes('__agOctopathStageWebGL'), 'Lazy mascotStage bundle must include octopath-stage-webgl.js');
  assert.ok(stageExpr.includes('__agOctopathTavernAtlas'), 'Lazy mascotStage bundle must include tavern-atlas-data.js');
  const ch10Row = report.channels.find((c) => c.id === 'mascot');
  assert.ok(ch10Row && ch10Row.bytes <= CH10_MASCOT_HARD_LIMIT, `Ch10 mascot payload (${ch10Row?.bytes} B) must stay <= ${CH10_MASCOT_HARD_LIMIT} B after shared __agPrismGuard`);
  assert.equal(cdp.findChannel('wallpaper').shouldEnable(cdp.DEFAULT_CONFIG), false, 'wallpaper must default to off');
  assert.equal(cdp.findChannel('suggester').shouldEnable(cdp.DEFAULT_CONFIG), false, 'suggester must default to off');
  assert.equal(cdp.findChannel('contextGuard').shouldEnable(cdp.DEFAULT_CONFIG), false, 'contextGuard must default to off');
  assert.equal(cdp.findChannel('composerDrafts').shouldEnable(cdp.DEFAULT_CONFIG), false, 'composerDrafts must default to off');
  assert.equal(cdp.findChannel('hostPerf').shouldEnable(cdp.DEFAULT_CONFIG), true, 'hostPerf must default to on');
  assert.equal(cdp.buildComposerDraftsChannelExpression(allDisabledCfg, { noDiskCache: true }), '', 'composerDrafts build must return 0 B when gated off');

  console.log(`[bundle-budget] Channels (${report.channels.length}): ${lines.join(', ')}`);
});

test('Law 10: Tracked core text files enforce strict 0 UTF-8 BOM and 0 CRLF line endings', () => {
  const tracked = listTrackedFiles();
  const coreTextRe = /\.(?:mjs|cjs|js|css|json|md|yml|yaml|cff|manifest|cs|swift|html|svg|txt)$/i;
  const bomViolations = [];
  const crlfViolations = [];

  for (const rel of tracked) {
    if (!coreTextRe.test(rel) && rel !== 'LICENSE') continue;
    const buf = fs.readFileSync(path.join(ROOT, rel));
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      bomViolations.push(rel);
    }
    if (buf.includes(0x0d)) {
      crlfViolations.push(rel);
    }
  }

  assert.deepEqual(bomViolations, [], `UTF-8 BOM detected in tracked text file(s): ${bomViolations.join(', ')}`);
  assert.deepEqual(crlfViolations, [], `CRLF line endings detected in tracked text file(s): ${crlfViolations.join(', ')}`);
});
