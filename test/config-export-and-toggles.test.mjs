// Regression tests for safe JSON config export (#326), Inline-Diff UI toggle (#296), and Telemetry Speed Card toggle
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { exportSanitizedConfigFile } from '../src/daemon/config-export.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));

test('exportSanitizedConfigFile writes atomic JSON with 4-hex suffix and falls back when Downloads is symlinked', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-export-test-'));
  try {
    const dlDir = path.join(tmp, 'dl');
    const baseDir = path.join(tmp, 'base');
    fs.mkdirSync(dlDir, { recursive: true });
    fs.mkdirSync(baseDir, { recursive: true });

    const r1 = exportSanitizedConfigFile({
      baseDir,
      downloadsDir: dlDir,
      isTestRuntime: true,
      version: '1.0.9-beta.2',
      rawSettings: { palette: 'warm', inlineDiffModule: 'off', telemetrySpeedCard: true, unknownJunk: 'x' },
    });
    assert.equal(r1.ok, true);
    assert.match(r1.fileName, /^agy-prism-studio-config-\d{8}-\d{6}-[0-9a-f]{4}\.json$/);
    assert.equal(path.dirname(r1.exportedPath), dlDir);
    const parsed = JSON.parse(fs.readFileSync(r1.exportedPath, 'utf8'));
    assert.equal(parsed.schema, 'agy-prism-studio-config-v1');
    assert.equal(parsed.settings.palette, 'warm');
    assert.equal(parsed.settings.inlineDiffModule, 'off');
    assert.equal(parsed.settings.telemetrySpeedCard, true);
    assert.equal('unknownJunk' in parsed.settings, false);

    // Symlinked Downloads directory must be rejected and safely fall back to <baseDir>/backups/exports
    const targetOutside = path.join(tmp, 'outside');
    fs.mkdirSync(targetOutside, { recursive: true });
    const symDl = path.join(tmp, 'sym-dl');
    fs.symlinkSync(targetOutside, symDl);
    const r2 = exportSanitizedConfigFile({
      baseDir,
      downloadsDir: symDl,
      isTestRuntime: true,
      version: '1.0.9-beta.2',
    });
    assert.equal(r2.ok, true);
    assert.equal(path.dirname(r2.exportedPath), path.join(baseDir, 'backups', 'exports'));
    assert.equal(fs.readdirSync(targetOutside).length, 0, 'symlinked Downloads must never receive exported config');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('inlineDiffModule gating disables Ch6 bundle and configRefresh tears down InlineDiff when off', () => {
  assert.equal(cdp.buildInlineDiffInjectExpression({ ...cdp.DEFAULT_CONFIG, inlineDiffModule: 'off' }), '');
  const onExpr = cdp.buildInlineDiffInjectExpression({ ...cdp.DEFAULT_CONFIG, inlineDiffModule: 'on' });
  assert.ok(onExpr.length > 500, 'inlineDiffModule=on must compile Ch6 expression');
  const refreshOff = cdp.buildConfigRefreshExpression({ ...cdp.DEFAULT_CONFIG, inlineDiffModule: 'off' });
  assert.ok(Buffer.byteLength(refreshOff, 'utf8') < 4096, 'configRefresh must stay under 4096 B');
  const codeHash = cdp.resolveCurrentBundleCodeHash();
  assert.ok(codeHash, 'must resolve bundle codeHash');
  let destroyed = 0;
  let synced = 0;
  let liveCfg = { ...cdp.DEFAULT_CONFIG };
  const sb = {
    window: null,
    globalThis: null,
    document: { documentElement: { setAttribute() {}, removeAttribute() {} }, querySelectorAll: () => [] },
  };
  sb.window = sb;
  sb.globalThis = sb;
  sb.__agPrism = {
    version: cdp.VERSION || require(path.join(ROOT, 'package.json')).version,
    codeHash,
    refreshConfig: (next) => { liveCfg = { ...liveCfg, ...next }; return true; },
    getState: () => ({ cfg: liveCfg }),
  };
  sb.__agPrismInlineDiff = {
    destroy: () => { destroyed += 1; },
    sync: () => { synced += 1; },
  };
  const vm = require('node:vm');
  const res = vm.runInNewContext(refreshOff, sb);
  assert.equal(res.refreshed, true);
  assert.equal(destroyed, 1, 'configRefresh with inlineDiffModule=off must call __agPrismInlineDiff.destroy()');
  assert.equal(synced, 0);
});
