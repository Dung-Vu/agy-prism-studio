import test from 'node:test';
import assert from 'node:assert/strict';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
const {
  DAEMON_SHUTDOWN_SIGNALS,
  registerDaemonShutdownSignals,
} = await import('../sidecars/daemon/main.mjs');

test('Daemon SIGHUP shutdown hook triggers stop(false) with re-entrancy guard', async () => {
  assert.ok(DAEMON_SHUTDOWN_SIGNALS.includes('SIGHUP'));
  assert.ok(DAEMON_SHUTDOWN_SIGNALS.includes('SIGTERM'));
  assert.ok(DAEMON_SHUTDOWN_SIGNALS.includes('SIGINT'));

  const fakeProc = new EventEmitter();
  const stopCalls = [];
  const exitCodes = [];
  let releaseStop;
  const fakeDaemon = {
    stop(flag) {
      stopCalls.push(flag);
      return new Promise((resolve) => {
        releaseStop = resolve;
      });
    },
  };

  const reg = registerDaemonShutdownSignals(fakeDaemon, {
    proc: fakeProc,
    exit: (code) => exitCodes.push(code),
  });

  try {
    fakeProc.emit('SIGHUP');
    fakeProc.emit('SIGTERM');
    fakeProc.emit('SIGINT');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(stopCalls, [false]);
    releaseStop();
    await reg.shutdown();
    assert.deepEqual(stopCalls, [false]);
    assert.deepEqual(exitCodes, [0]);
  } finally {
    reg.dispose();
  }
});

test('style.css Antigravity 2.29.1 selectors, zero :has(), ASCII-only, Ch1 budget < 550,000 B, and UTF-8 LF hygiene', () => {
  const cssPath = path.join(ROOT_DIR, 'style.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  assert.equal(css.includes(':has('), false, 'style.css must never contain :has(');
  assert.equal(/[^\x00-\x7F]/.test(css), false, 'style.css must remain strictly ASCII');
  assert.ok(css.includes('.agy-sheet'), 'style.css must cover non-Home .agy-sheet');
  assert.match(
    css,
    /\.agy-shell :is\(div,aside\)\.bg-sidebar\{background-color:var\(--sidebar\)\s*!important;?\}/,
    'style.css must cover Antigravity 2.29.1 .bg-sidebar'
  );

  const ch1Expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  assert.ok(
    ch1Expr.length < 550000,
    `Channel 1 bundle size ${ch1Expr.length} must stay below 550,000 B`
  );

  // Verify UTF-8 no-BOM and pure LF across core runtime files
  const filesToCheck = [
    'style.css',
    'cdp.js',
    'sidecars/daemon/main.mjs',
    'sidecars/daemon/conversation-archive.mjs',
    'tools/install-plugin.cjs',
    '.github/workflows/release.yml',
    'test/daemon-shutdown-and-style-hygiene.test.mjs',
  ];
  for (const rel of filesToCheck) {
    const buf = fs.readFileSync(path.join(ROOT_DIR, ...rel.split('/')));
    assert.equal(
      buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf,
      false,
      `${rel} must not have UTF-8 BOM`
    );
    assert.equal(buf.includes(0x0d), false, `${rel} must use pure LF line endings`);
  }
});
